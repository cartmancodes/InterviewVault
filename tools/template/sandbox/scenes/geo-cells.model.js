// Rules of the geo-cells sandbox: a made-up town of seeded places on a square map cut into
// square cells, and a radius search that reads the cell holding the point and, optionally,
// the eight around it. No DOM and no three.js: the scene reads this state and draws it, and
// the tests and the calibration script import it directly. Distances are in kilometres from
// the map's corner.
import { COLORS, ACCENT } from '../kit.js';
import { stream } from '../seeded.js';
import { counted, within, checkPreset } from '../model.js';

export const LIMITS = { places: 300, side: 16, cellStops: [4, 2, 1, 0.5], radiusStops: [1, 2, 4], spots: ['centre', 'border', 'edge'] };
// `border` is 50 m east of x = 8, a cell border at every cell size.
export const SPOTS = { centre: { x: 9.25, y: 6.75 }, border: { x: 8.05, y: 6.75 }, edge: { x: 14.25, y: 2.75 } };
// Chosen to be typical, not flattering: `node tools/calibrate-sandbox.mjs geo-cells` measures
// the candidates the exact distance check drops at the default start state for seed-0 to
// seed-999 and picks the lowest seed inside the middle half. Over the 1,000 seeds it ran from
// 49 to 103 dropped, with [Q1, Q3] = [71, 82]; seed-0 drops 72. The border preset (neighbours
// off, the point on a border) measures places missed instead: 21 to 62, with [Q1, Q3] =
// [34, 42], and seed-0 misses 42, so it is typical there too. The shipped border entries start
// at a 1 km radius, where the border stands out: there seed-0 misses 11, outside [6, 9], so they
// carry seed-1, which misses 7, the seed the rule picks.
export const SEED = 'seed-0';

const PRESET_FIELDS = ['cell', 'radius', 'neighbours', 'spot', 'seed'];
const TOWN = 0.7, SPREAD = 0.9;
const WHERE = { centre: 'near the centre of town', border: 'just east of a cell border', edge: 'at the edge of town' };

// Each place draws once for town or not; a town place sits at the map's middle plus, on
// each axis, the mean of three draws less a half, scaled to 0.9 of the side, so it stays
// on the map; any other place is uniform over the map.
function placesFor(seed) {
  const next = stream(seed), { side } = LIMITS;
  const town = () => side / 2 + ((next() + next() + next()) / 3 - 0.5) * SPREAD * side;
  return Array.from({ length: LIMITS.places }, (_, id) => {
    if (next() < TOWN) { const x = town(), y = town(); return { id, x, y }; }
    const x = next() * side, y = next() * side;
    return { id, x, y };
  });
}

export function create(preset = {}) {
  checkPreset('geo-cells', preset, PRESET_FIELDS);
  const { cell: c = 2, radius: r = 2, neighbours: on = true, spot: at = 'centre', seed = SEED } = preset;
  const start = { cell: c, radius: r, neighbours: on, spot: at };
  within(LIMITS.cellStops, c, 'cell');
  within(LIMITS.radiusStops, r, 'radius');
  if (typeof on !== 'boolean') throw new RangeError('neighbours must be true or false');
  within(LIMITS.spots, at, 'spot');
  if (typeof seed !== 'string') throw new RangeError('seed must be a string');

  const all = placesFor(seed);
  let cell, radius, neighbours, spot, version = 0, last = null;
  const restore = () => { ({ cell, radius, neighbours, spot } = start); };
  restore();
  const perSide = () => LIMITS.side / cell;
  const cellOf = q => Math.floor(q.y / cell) * perSide() + Math.floor(q.x / cell);
  const counts = () => {
    const tally = Array(perSide() ** 2).fill(0);
    for (const q of all) tally[cellOf(q)]++;
    return tally;
  };
  // Row by row from the corner, so the indices come out ascending.
  const read = () => {
    const n = perSide(), p = SPOTS[spot], px = Math.floor(p.x / cell), py = Math.floor(p.y / cell), reach = neighbours ? 1 : 0, cells = [];
    for (let y = Math.max(0, py - reach); y <= Math.min(n - 1, py + reach); y++) {
      for (let x = Math.max(0, px - reach); x <= Math.min(n - 1, px + reach); x++) cells.push(y * n + x);
    }
    return cells;
  };
  const search = () => {
    const cells = new Set(read()), p = SPOTS[spot];
    const fetched = q => cells.has(cellOf(q)), near = q => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 <= radius ** 2;
    const ids = test => all.filter(test).map(q => q.id);
    const foundIds = ids(q => fetched(q) && near(q)), droppedIds = ids(q => fetched(q) && !near(q)), missedIds = ids(q => !fetched(q) && near(q));
    return {
      cellsRead: cells.size, candidates: foundIds.length + droppedIds.length, inside: foundIds.length + missedIds.length,
      found: foundIds.length, dropped: droppedIds.length, missed: missedIds.length, foundIds, droppedIds, missedIds,
    };
  };
  // A report is frozen, so nothing outside can change what `describe` reads from it.
  const changed = report => { version++; return last = Object.freeze(report); };

  const state = {
    get cell() { return cell; },
    get radius() { return radius; },
    get neighbours() { return neighbours; },
    get spot() { return spot; },
    get version() { return version; },
    get last() { return last; },
    setCell(km) {
      within(LIMITS.cellStops, km, 'cell');
      cell = km;
      return changed({ kind: 'cell', cell });
    },
    setRadius(km) {
      within(LIMITS.radiusStops, km, 'radius');
      radius = km;
      return changed({ kind: 'radius', radius });
    },
    setNeighbours(on) {
      if (typeof on !== 'boolean') throw new RangeError('neighbours must be on (true) or off (false)');
      neighbours = on;
      return changed({ kind: 'neighbours', neighbours });
    },
    // To the next spot, round again from the last.
    moveSpot() {
      spot = LIMITS.spots[(LIMITS.spots.indexOf(spot) + 1) % LIMITS.spots.length];
      return changed({ kind: 'move', spot });
    },
    reset() {
      restore();
      return changed({ kind: 'reset' });
    },
    places: () => all.map(q => ({ ...q })),
    perSide,
    counts,
    point: () => ({ ...SPOTS[spot] }),
    read,
    search,
    // The cells that hold a place the search missed, each with how many, in ascending cell order.
    missedCells() {
      const tally = new Map();
      for (const id of search().missedIds) { const c = cellOf(all[id]); tally.set(c, (tally.get(c) ?? 0) + 1); }
      return [...tally].sort((a, b) => a[0] - b[0]).map(([cell, missed]) => ({ cell, missed }));
    },
  };
  return state;
}

// At a preset's start state (the default preset if none): the places inside the radius the
// search missed when the neighbouring cells are off, else the candidates the exact distance
// check dropped. What calibration measures.
export function headline(seed, preset = {}) {
  const s = create({ ...preset, seed }), r = s.search();
  return s.neighbours ? r.dropped : r.missed;
}

// ---- reader-facing sentences -------------------------------------------------

const readLine = ({ cellsRead, candidates }) =>
  `The search read ${counted(cellsRead, 'cell')} and fetched ${candidates ? counted(candidates, 'candidate') : 'no candidates'}.`;

function checkLine({ candidates, found, dropped }, r) {
  if (!candidates) return 'With no candidates, the exact distance check had nothing to drop.';
  const them = candidates === 1 ? 'it lies' : 'they all lie';
  if (!dropped) return `The exact distance check dropped none: ${them} inside the ${r} km radius.`;
  if (!found) return `The exact distance check dropped ${candidates === 1 ? 'it' : candidates === 2 ? 'both' : `all ${candidates}`}: ${them} outside the ${r} km radius.`;
  return `The exact distance check dropped ${dropped} of them, outside the ${r} km radius, and kept ${found}.`;
}

function missLine({ inside, missed }, r) {
  if (!inside) return `No place lies inside the ${r} km radius, so there was nothing to miss.`;
  if (!missed) return `Nothing was missed: ${counted(inside, 'place')} ${inside === 1 ? 'lies' : 'lie'} inside the radius, and the search found ${inside === 1 ? 'it' : 'every one'}.`;
  const where = missed === 1 ? 'it lies in a cell' : 'they lie in cells';
  const which = missed < inside ? `${missed} of the ${inside} places` : inside === 1 ? 'the only place' : inside === 2 ? 'both places' : `all ${inside} places`;
  return `It missed ${which} inside the radius: ${where} the search did not read.`;
}

function lead(s) {
  const kind = s.last?.kind ?? 'reset', counts = s.counts();
  if (kind === 'cell') {
    const empty = counts.filter(n => n === 0).length;
    return `Cell size ${s.cell} km: ${counted(counts.length, 'cell')}; the fullest holds ${counted(Math.max(...counts), 'place')}, and ${empty ? `${empty} ${empty === 1 ? 'is' : 'are'}` : 'none is'} empty.`;
  }
  if (kind === 'radius') return `Radius set to ${s.radius} km.`;
  if (kind === 'neighbours') {
    return s.neighbours ? `Neighbouring cells on: the search reads the point's cell and the ${counted(s.read().length - 1, 'cell')} around it.`
      : 'Neighbouring cells off: the search reads only the cell holding the point.';
  }
  if (kind === 'move') return `Search point moved: it is now ${WHERE[s.spot]}.`;
  return `${LIMITS.places} places on a ${LIMITS.side} km square, in ${counted(counts.length, 'cell')} of ${s.cell} km; the search point is ${WHERE[s.spot]}.`;
}

// The closing sentence that asks the reader to use the controls: only the start state has it.
export const prompt = s => (s.last?.kind ?? 'reset') === 'reset'
  ? `Switch ${s.neighbours ? 'off' : 'on'} the neighbouring cells, change the cell size or the radius, or move the search point, and compare the counts.` : '';

export function describe(s) {
  const r = s.search();
  return { strong: lead(s), rest: [readLine(r), checkLine(r, s.radius), missLine(r, s.radius), prompt(s)].filter(Boolean).join(' ') };
}

const share = (n, of) => `${n ? n : 'none'} of the ${of} places`;

// Cells read (of all cells), candidates fetched and places inside the radius (each of all
// places). The cells read are the thing to watch, as on the map.
export function tallyRows(s) {
  const r = s.search(), cells = s.counts().length, n = LIMITS.places;
  return [
    { id: 'cells', color: ACCENT, text: `Cells read: ${r.cellsRead} of ${cells}`, fraction: r.cellsRead / cells },
    { id: 'candidates', color: COLORS[0], text: `Candidates fetched: ${share(r.candidates, n)}`, fraction: r.candidates / n },
    { id: 'inside', color: COLORS[0], text: `Inside the radius: ${share(r.inside, n)}`, fraction: r.inside / n },
  ];
}
