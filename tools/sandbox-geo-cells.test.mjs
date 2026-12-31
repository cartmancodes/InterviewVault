import test from 'node:test';
import assert from 'node:assert/strict';
import { create, describe, tallyRows, prompt, headline, LIMITS, SPOTS, SEED } from './template/sandbox/scenes/geo-cells.model.js';
import { stream } from './template/sandbox/seeded.js';
import { COLORS, ACCENT } from './template/sandbox/kit.js';
import { chooseSeed, calibrate } from './calibrate-sandbox.mjs';
import { entriesAreTypical } from './sandbox-typical.mjs';
import * as TOWN from './template/sandbox/scenes/geo-cells.js';
import fs from 'node:fs';

const sum = list => list.reduce((a, b) => a + b, 0);
// Digits as the reader sees them, a decimal point included: "0.5" is one number.
const numbers = text => (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
const said = s => { const { strong, rest } = describe(s); return `${strong} ${rest}`; };
const seeds = n => Array.from({ length: n }, (_, i) => `seed-${i}`);
const BORDER = { neighbours: false, spot: 'border' };
// Every cell size, radius, switch setting and spot the model can reach.
const settings = () => LIMITS.cellStops.flatMap(cell => LIMITS.radiusStops.flatMap(radius =>
  [true, false].flatMap(neighbours => LIMITS.spots.map(spot => ({ cell, radius, neighbours, spot })))));

// The places as the brief pins them: one draw for town or not, then x and y, each from
// three draws in the town and one draw outside it.
function placesFor(seed) {
  const next = stream(seed), { side } = LIMITS;
  const town = () => side / 2 + ((next() + next() + next()) / 3 - 0.5) * 0.9 * side;
  return Array.from({ length: LIMITS.places }, (_, id) => {
    if (next() < 0.7) { const x = town(), y = town(); return { id, x, y }; }
    const x = next() * side, y = next() * side;
    return { id, x, y };
  });
}

// The search as the brief pins it, written out again from the places alone.
function referenceSearch(s) {
  const all = s.places(), c = s.cell, n = LIMITS.side / c, p = SPOTS[s.spot], reach = s.neighbours ? 1 : 0;
  const px = Math.floor(p.x / c), py = Math.floor(p.y / c), read = [];
  for (let y = py - reach; y <= py + reach; y++) for (let x = px - reach; x <= px + reach; x++) {
    if (x >= 0 && y >= 0 && x < n && y < n) read.push(y * n + x);
  }
  const cellOf = q => Math.floor(q.y / c) * n + Math.floor(q.x / c);
  const candidates = all.filter(q => read.includes(cellOf(q))).map(q => q.id);
  const inside = all.filter(q => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 <= s.radius ** 2).map(q => q.id);
  const foundIds = candidates.filter(id => inside.includes(id));
  return {
    read, candidates, inside, foundIds,
    droppedIds: candidates.filter(id => !inside.includes(id)), missedIds: inside.filter(id => !candidates.includes(id)),
  };
}

// Everything a reader of the state can see.
const observe = s => ({
  cell: s.cell, radius: s.radius, neighbours: s.neighbours, spot: s.spot, places: s.places(), perSide: s.perSide(),
  counts: s.counts(), point: s.point(), read: s.read(), search: s.search(), missedCells: s.missedCells(), words: describe(s), rows: tallyRows(s),
});

// A model at a setting, reached the way a reader reaches it: from the default start.
function at(p, seed = SEED) {
  const s = create({ seed });
  s.setCell(p.cell); s.setRadius(p.radius); s.setNeighbours(p.neighbours);
  while (s.spot !== p.spot) s.moveSpot();
  return s;
}

test('the limits and spots are the pinned ones', () => {
  assert.deepEqual(LIMITS, { places: 300, side: 16, cellStops: [4, 2, 1, 0.5], radiusStops: [1, 2, 4], spots: ['centre', 'border', 'edge'] });
  assert.deepEqual(SPOTS, { centre: { x: 9.25, y: 6.75 }, border: { x: 8.05, y: 6.75 }, edge: { x: 14.25, y: 2.75 } });
  for (const cell of LIMITS.cellStops) assert.equal(8 % cell, 0, `x = 8 is a cell border at ${cell} km`);
});

test('every place is on the map, and the counts sum to the places', () => {
  for (const seed of seeds(50)) {
    const s = create({ seed }), all = s.places();
    assert.deepEqual(all, placesFor(seed), `${seed}: the pinned stream and town rule`);
    for (const q of all) assert.ok(q.x >= 0 && q.x < LIMITS.side && q.y >= 0 && q.y < LIMITS.side, `${seed}: place ${q.id} is off the map`);
    for (const cell of LIMITS.cellStops) {
      s.setCell(cell);
      const n = LIMITS.side / cell, counts = s.counts();
      assert.equal(s.perSide(), n);
      assert.equal(counts.length, n * n);
      assert.equal(sum(counts), LIMITS.places, `${seed} ${cell} km`);
      const expected = Array(n * n).fill(0);
      for (const q of all) expected[Math.floor(q.y / cell) * n + Math.floor(q.x / cell)]++;
      assert.deepEqual(counts, expected, `${seed} ${cell} km: row by row from the corner`);
    }
  }
  // dense in the middle and thin at the edge: the middle quarter of the map holds more than
  // the outer three quarters, at the start seed
  const all = create().places(), middle = all.filter(q => [q.x, q.y].every(v => v >= 4 && v < 12)).length;
  assert.ok(middle > LIMITS.places / 2, `${middle} places in the middle quarter`);
});

test('the search identities hold in every reachable state', () => {
  for (const seed of seeds(10)) for (const p of settings()) {
    const s = at(p, seed), r = s.search(), ref = referenceSearch(s), where = `${seed} ${JSON.stringify(p)}`;
    assert.deepEqual(s.read(), ref.read, `${where}: cells read`);
    assert.deepEqual(s.read(), [...s.read()].sort((a, b) => a - b), `${where}: ascending`);
    assert.equal(r.cellsRead, ref.read.length, where);
    assert.equal(r.candidates, ref.candidates.length, where);
    assert.equal(r.inside, ref.inside.length, where);
    assert.deepEqual([r.foundIds, r.droppedIds, r.missedIds], [ref.foundIds, ref.droppedIds, ref.missedIds], where);
    assert.equal(r.found + r.dropped, r.candidates, where);
    assert.equal(r.found + r.missed, r.inside, where);
    assert.deepEqual([r.found, r.dropped, r.missed], [r.foundIds.length, r.droppedIds.length, r.missedIds.length], where);
    const ids = [...r.foundIds, ...r.droppedIds, ...r.missedIds];
    assert.equal(new Set(ids).size, ids.length, `${where}: the id lists are disjoint`);
    assert.equal(sum(s.read().map(i => s.counts()[i])), r.candidates, `${where}: candidates are the places in the cells read`);
    assert.deepEqual(s.point(), SPOTS[p.spot]);
  }
});

test('the cells read include empty ones', () => {
  // the scene marks every cell the search reads, so an empty one is listed too
  const empty = seeds(20).some(seed => {
    const s = at({ cell: 0.5, radius: 1, neighbours: true, spot: 'edge' }, seed);
    return s.read().length === 9 && s.read().some(i => s.counts()[i] === 0);
  });
  assert.ok(empty, 'no state met reads an empty cell');
});

test('with neighbours on and a radius no larger than the cell, nothing is missed', () => {
  let states = 0;
  for (const seed of seeds(30)) for (const p of settings().filter(p => p.neighbours && p.radius <= p.cell)) {
    assert.equal(at(p, seed).search().missed, 0, `${seed} ${JSON.stringify(p)}`);
    states++;
  }
  assert.ok(states > 0);
});

test('the border spot misses places with neighbours off and finds them with neighbours on', () => {
  // at the calibrated seed, the 2 km cell and the 2 km radius
  const off = create(BORDER), on = create({ ...BORDER, neighbours: true });
  const missed = off.search().missedIds;
  assert.equal(off.search().missed, 42, 'the model\'s own count at the calibrated seed');
  assert.ok(missed.every(id => on.search().foundIds.includes(id)), 'every place missed with neighbours off is found with them on');
  assert.equal(on.search().missed, 0);
  // The model's own numbers: the 2 km radius reaches past the point's cell on four sides, so
  // 34 of the 42 lie just across the border at x = 8 and the other 8 north or south of the cell.
  const west = missed.filter(id => off.places()[id].x < 8).length;
  assert.deepEqual([west, missed.length - west], [34, 8]);
  assert.ok(missed.every(id => !off.read().includes(Math.floor(off.places()[id].y / 2) * 8 + Math.floor(off.places()[id].x / 2))), 'each missed place is in a cell not read');
});

// The scene marks missed places by cell: an outline and "N missed" on each cell that holds one.
test('missedCells counts the missed places in each cell, in ascending cell order', () => {
  let some = 0;
  for (const seed of seeds(10)) for (const p of settings()) {
    const s = at(p, seed), all = s.places(), n = s.perSide(), where = `${seed} ${JSON.stringify(p)}`;
    const expected = new Map();
    for (const id of referenceSearch(s).missedIds) {
      const cell = Math.floor(all[id].y / s.cell) * n + Math.floor(all[id].x / s.cell);
      expected.set(cell, (expected.get(cell) ?? 0) + 1);
    }
    const cells = s.missedCells();
    assert.deepEqual(cells, [...expected].sort((a, b) => a[0] - b[0]).map(([cell, missed]) => ({ cell, missed })), where);
    assert.equal(sum(cells.map(c => c.missed)), s.search().missed, `${where}: they sum to the places missed`);
    assert.ok(cells.every(c => c.missed > 0 && !s.read().includes(c.cell) && c.missed <= s.counts()[c.cell]), `${where}: only unread cells, each holding its missed places`);
    if (cells.length) some++;
  }
  assert.ok(some > 0, 'no state misses a place');
  // The shipped border entries' start: 7 places missed, none once the neighbouring cells are on.
  const border = create({ ...BORDER, radius: 1, seed: 'seed-1' });
  assert.equal(sum(border.missedCells().map(c => c.missed)), 7);
  assert.deepEqual(create({ ...BORDER, radius: 1, seed: 'seed-1', neighbours: true }).missedCells(), []);
  assert.deepEqual(create().missedCells(), [], 'the default start misses nothing');
});

// The scene draws the outlines of the cells holding missed places from a fixed pool, sized to
// MISSABLE: the cells a circle of the largest radius can touch at the finest cell size. A missed
// place lies inside the radius, so its cell is one the circle's bounding square meets, whatever
// the seed; the sweep holds that, and the count, for the seeds the registry ships.
test('the cells holding missed places never outnumber the outlines the scene can draw', () => {
  const R = LIMITS.radiusStops.at(-1), fine = LIMITS.cellStops.at(-1), { MISSABLE } = TOWN;
  assert.equal(MISSABLE, (Math.ceil(2 * R / fine) + 1) ** 2);
  assert.ok(MISSABLE < (LIMITS.side / fine) ** 2, 'the bound is smaller than every cell of the finest cut');
  const registry = JSON.parse(fs.readFileSync(new URL('../content/visuals/sandboxes.json', import.meta.url), 'utf8'));
  const shipped = [...new Set(registry.filter(e => e.scene === 'geo-cells').map(e => e.preset.seed ?? SEED))];
  assert.deepEqual(shipped, [SEED, 'seed-1']);
  let most = 0;
  for (const seed of shipped) for (const p of settings()) {
    const s = at(p, seed), missed = s.missedCells(), n = s.perSide(), c = s.cell, q = s.point(), where = `${seed} ${JSON.stringify(p)}`;
    const span = v => [Math.max(0, Math.floor((v - s.radius) / c)), Math.min(n - 1, Math.floor((v + s.radius) / c))];
    const [x0, x1] = span(q.x), [y0, y1] = span(q.y);
    for (const { cell } of missed) {
      assert.ok(cell % n >= x0 && cell % n <= x1 && Math.floor(cell / n) >= y0 && Math.floor(cell / n) <= y1, `${where}: cell ${cell} is outside the radius's square`);
    }
    assert.ok(missed.length <= MISSABLE, `${where}: ${missed.length} cells hold missed places, more than ${MISSABLE}`);
    most = Math.max(most, missed.length);
  }
  assert.ok(most > 0, 'the sweep met no missed place');
});

test('cells read are clipped at the map\'s corner', () => {
  const s = create({ cell: 4, spot: 'edge' });
  assert.ok(s.read().length < 9);
  assert.equal(s.read().length, 4, 'the corner cell and the three beside it');
  // the finest cell with the largest radius at the edge is not clipped, and still reads true
  const fine = create({ cell: 0.5, radius: 4, spot: 'edge' });
  assert.equal(fine.read().length, 9);
  assert.ok(fine.search().missed > 0);
});

test('the same seed gives the same map; reset restores the start; moveSpot goes round', () => {
  assert.deepEqual(observe(create({ seed: 'seed-7' })), observe(create({ seed: 'seed-7' })));
  assert.notDeepEqual(create({ seed: 'seed-7' }).places(), create({ seed: 'seed-8' }).places());
  assert.deepEqual(observe(create()), observe(create({})));
  for (const preset of [{}, BORDER, { cell: 0.5, radius: 4, spot: 'edge' }]) {
    const s = create(preset), start = observe(s);
    s.setCell(1); s.setRadius(4); s.setNeighbours(!s.neighbours); s.moveSpot();
    assert.notDeepEqual(observe(s), start);
    const version = s.version;
    s.reset();
    assert.ok(s.version > version);
    assert.deepEqual(observe(s), start, JSON.stringify(preset));
  }
  const s = create({ spot: 'border' }), seen = [];
  for (let i = 0; i < 4; i++) { const report = s.moveSpot(); seen.push([s.spot, report.spot]); }
  assert.deepEqual(seen, [['edge', 'edge'], ['centre', 'centre'], ['border', 'border'], ['edge', 'edge']]);
});

test('limits: bad presets throw RangeError', () => {
  for (const bad of [{ cell: 3 }, { cell: 8 }, { cell: 0.25 }, { cell: '2' }, { radius: 0 }, { radius: 3 }, { radius: 8 }, { radius: '2' },
    { spot: 'north' }, { spot: 'Centre' }, { spot: 0 }, { neighbours: 1 }, { neighbours: 'yes' }, { neighbours: null }, { seed: 7 }]) {
    assert.throws(() => create(bad), RangeError, JSON.stringify(bad));
  }
  assert.throws(() => create({ zoom: 2 }), error => error instanceof RangeError && /unknown geo-cells preset field: zoom/.test(error.message));
  for (const bad of [null, 'fine', 3, [], new Date(0)]) assert.throws(() => create(bad), error => error instanceof RangeError && /preset/.test(error.message), String(bad));
  const t = create();
  for (const call of [t => t.setCell(3), t => t.setCell('2'), t => t.setRadius(0.5), t => t.setRadius('4'), t => t.setNeighbours(1), t => t.setNeighbours('on')]) {
    const v = t.version;
    assert.throws(() => call(t), RangeError);
    assert.equal(t.version, v);
  }
  assert.deepEqual({ cell: t.cell, radius: t.radius, neighbours: t.neighbours, spot: t.spot, version: t.version, last: t.last },
    { cell: 2, radius: 2, neighbours: true, spot: 'centre', version: 0, last: null });
});

test('the state shows only its interface', () => {
  const s = create();
  assert.deepEqual(Object.keys(s).sort(), ['cell', 'counts', 'last', 'missedCells', 'moveSpot', 'neighbours', 'perSide', 'places', 'point', 'radius',
    'read', 'reset', 'search', 'setCell', 'setNeighbours', 'setRadius', 'spot', 'version'].sort());
  // handing out a copy: changing what a reader returned changes nothing in the model
  s.places()[0].x = 99; s.counts()[0] = 99; s.point().x = 99; s.read().length = 0;
  const r = s.search(); r.foundIds.length = 0; r.droppedIds.push(1);
  const cells = s.missedCells(); cells.push({ cell: 0, missed: 9 });
  assert.deepEqual(observe(s), observe(create()));
});

test('every change raises the version and is the last action', () => {
  const s = create(), kinds = [];
  for (const act of [s => s.setCell(1), s => s.setRadius(4), s => s.setNeighbours(false), s => s.moveSpot(), s => s.reset()]) {
    const version = s.version;
    assert.equal(act(s), s.last);
    assert.ok(s.version > version);
    kinds.push(s.last.kind);
  }
  assert.deepEqual(kinds, ['cell', 'radius', 'neighbours', 'move', 'reset']);
});

test('a returned report cannot change what describe says', () => {
  for (const act of [s => s.setCell(1), s => s.setRadius(4), s => s.setNeighbours(false), s => s.moveSpot(), s => s.reset()]) {
    const s = create(), report = act(s), words = describe(s), copy = { ...report };
    assert.ok(Object.isFrozen(report) && report === s.last);
    for (const field of ['kind', 'cell', 'radius', 'neighbours', 'spot']) assert.throws(() => { report[field] = 99; }, TypeError);
    assert.deepEqual({ ...s.last }, copy);
    assert.deepEqual(describe(s), words);
  }
});

// The numbers each sentence carries, in order, from the model's own state. Where the search
// point is reads in words, with no number.
function leadOf(s) {
  const kind = s.last?.kind ?? 'reset', counts = s.counts(), cells = counts.length;
  if (kind === 'cell') {
    const empty = counts.filter(c => c === 0).length;
    return [s.cell, cells, Math.max(...counts), ...(empty ? [empty] : [])];
  }
  if (kind === 'radius') return [s.radius];
  if (kind === 'neighbours') return s.neighbours ? [s.read().length - 1] : [];
  if (kind === 'move') return [];
  return [LIMITS.places, LIMITS.side, cells, s.cell];
}
function factsOf(s) {
  const { cellsRead, candidates, inside, found, dropped, missed } = s.search(), r = s.radius;
  const read = candidates ? [cellsRead, candidates] : [cellsRead];
  const check = !candidates ? [] : !dropped ? [r] : !found ? [...(candidates > 2 ? [candidates] : []), r] : [dropped, r, found];
  const miss = !inside ? [r] : !missed ? [inside] : missed === inside ? (inside <= 2 ? [] : [inside]) : [missed, inside];
  return [...read, ...check, ...miss];
}

// Every state the sweep reaches: each setting at its start, and after each kind of change.
function* states(seedList) {
  for (const seed of seedList) for (const p of settings()) {
    yield create({ ...p, seed });
    const s = create({ ...p, seed }); s.reset(); yield s;
    yield at(p, seed);
    const c = create({ ...p, seed }); c.setCell(p.cell); yield c;
    const r = create({ ...p, seed }); r.setRadius(p.radius); yield r;
    const n = create({ ...p, seed }); n.setNeighbours(p.neighbours); yield n;
  }
}

test('sentences', () => {
  const met = { noCandidates: 0, noneInside: 0, oneCandidate: 0, onePlace: 0, oneCell: 0, noneMissed: 0, oneMissed: 0, allMissed: 0, bothMissed: 0 };
  for (const s of states(seeds(40))) {
    const { strong, rest } = describe(s), rows = tallyRows(s), r = s.search(), text = `${strong} ${rest}`;
    const all = [text, ...rows.map(row => row.text)].join(' | ');
    assert.doesNotMatch(all, /NaN|undefined|0 of 0/, all);
    assert.doesNotMatch(all, /(^|[^\d.])0(?![.\d])/, `a bare 0: ${all}`);
    assert.doesNotMatch(all, /(^|[^\d.])1 (cells|places|candidates)\b/, `a plural after 1: ${all}`);
    assert.doesNotMatch(all, /\bnone of the 1 /, all);
    if (!r.candidates) {
      met.noCandidates++;
      assert.match(rest, /fetched no candidates\. With no candidates, the exact distance check had nothing to drop\./, text);
    }
    if (!r.inside) {
      met.noneInside++;
      assert.match(rest, new RegExp(`No place lies inside the ${s.radius} km radius, so there was nothing to miss\\.`), text);
    }
    if (r.candidates === 1) { met.oneCandidate++; assert.match(rest, /fetched 1 candidate\./, text); }
    if (r.inside === 1 && !r.missed) { met.onePlace++; assert.match(rest, /Nothing was missed: 1 place lies inside the radius, and the search found it\./, text); }
    if (r.cellsRead === 1) { met.oneCell++; assert.match(rest, /read 1 cell and/, text); }
    if (r.inside && !r.missed) { met.noneMissed++; assert.match(rest, /Nothing was missed/, text); }
    if (r.missed === 1 && r.inside > 1) { met.oneMissed++; assert.match(rest, /missed 1 of the \d+ places inside the radius: it lies in a cell the search did not read\./, text); }
    if (r.missed && r.missed === r.inside) { met.allMissed++; assert.match(rest, /It missed (all \d+ places|both places|the only place) inside the radius: (they lie in cells|it lies in a cell) the search did not read\./, text); }
    if (r.missed === 2 && r.inside === 2) { met.bothMissed++; assert.match(rest, /It missed both places inside the radius: they lie in cells the search did not read\./, text); }
    if (r.missed > 2 && r.missed === r.inside) assert.match(rest, new RegExp(`It missed all ${r.missed} places inside the radius`), text);
    if (r.missed > 1 && r.missed < r.inside) assert.match(rest, new RegExp(`It missed ${r.missed} of the ${r.inside} places inside the radius: they lie in cells the search did not read\\.`), text);
  }
  for (const [what, count] of Object.entries(met)) assert.ok(count > 0, `the sweep met no state with ${what}`);
});

test('the status leads with what the reader just did', () => {
  const s = create();
  s.setCell(0.5);
  assert.match(describe(s).strong, /^Cell size 0\.5 km: 1024 cells; the fullest holds \d+ places, and \d+ are empty\.$/);
  s.setCell(4);
  assert.match(describe(s).strong, /^Cell size 4 km: 16 cells; the fullest holds \d+ places, and none is empty\.$/);
  s.setRadius(4);
  assert.equal(describe(s).strong, 'Radius set to 4 km.');
  s.setNeighbours(false);
  assert.equal(describe(s).strong, 'Neighbouring cells off: the search reads only the cell holding the point.');
  s.setNeighbours(true);
  assert.equal(describe(s).strong, 'Neighbouring cells on: the search reads the point\'s cell and the 8 cells around it.');
  s.moveSpot();
  assert.equal(describe(s).strong, 'Search point moved: it is now just east of a cell border.');
  s.moveSpot();
  assert.equal(describe(s).strong, 'Search point moved: it is now at the edge of town.');
  s.setNeighbours(true);
  assert.equal(describe(s).strong, 'Neighbouring cells on: the search reads the point\'s cell and the 3 cells around it.', 'clipped at the corner');
  s.moveSpot();
  assert.equal(describe(s).strong, 'Search point moved: it is now near the centre of town.');
  // once the reader has changed something, the status no longer asks them to
  assert.equal(prompt(s), '');
  s.reset();
  assert.ok(describe(s).rest.endsWith(` ${prompt(s)}`) && prompt(s));
  assert.match(prompt(create()), /^Switch off the neighbouring cells/);
  assert.match(prompt(create(BORDER)), /^Switch on the neighbouring cells/);
});

test('every number in describe and tallyRows equals the model\'s own, across every reachable state', () => {
  for (const s of states(seeds(10))) {
    const { strong, rest } = describe(s), where = `${s.last?.kind}: ${strong} ${rest}`;
    assert.deepEqual(numbers(strong), leadOf(s), where);
    assert.deepEqual(numbers(rest), factsOf(s), where);
    const rows = tallyRows(s), r = s.search(), cells = s.counts().length, n = LIMITS.places;
    assert.deepEqual(rows.map(row => row.id), ['cells', 'candidates', 'inside']);
    assert.deepEqual(rows.map(row => numbers(row.text)), [[r.cellsRead, cells], r.candidates ? [r.candidates, n] : [n], r.inside ? [r.inside, n] : [n]], where);
    assert.deepEqual(rows.map(row => row.fraction), [r.cellsRead / cells, r.candidates / n, r.inside / n]);
    assert.deepEqual(rows.map(row => row.color), [ACCENT, COLORS[0], COLORS[0]], 'the cells read are the thing to watch');
  }
});

test('headline is the count the start state is about', () => {
  for (const seed of seeds(20)) {
    assert.equal(headline(seed), create({ seed }).search().dropped, `${seed}: candidates dropped, neighbours on`);
    assert.equal(headline(seed, BORDER), create({ ...BORDER, seed }).search().missed, `${seed}: places missed, neighbours off`);
    assert.equal(headline(seed, { cell: 1 }), create({ cell: 1, seed }).search().dropped, seed);
  }
  assert.ok(seeds(50).some(seed => headline(seed) !== headline('seed-0')), 'the headline varies with the seed');
  assert.ok(seeds(50).some(seed => headline(seed, BORDER) !== headline('seed-0', BORDER)), 'the border headline varies with the seed');
});

test('calibration over 1,000 seeds takes seconds and picks a seed in the middle half', async () => {
  const started = Date.now();
  const result = await calibrate('geo-cells');
  assert.ok(Date.now() - started < 30000, `calibration took ${Date.now() - started} ms`);
  assert.equal(result.seeds, 1000);
  assert.ok(result.low <= result.value && result.value <= result.high);
  assert.equal(headline(result.seed), result.value);
});

test('the seed is typical', async () => {
  assert.equal(SEED, await chooseSeed('geo-cells'));
});

test('each geo-cells entry\'s start state is typical', () => entriesAreTypical('geo-cells', { headline, SEED }));

test('the start state reads as pinned', () => {
  const s = create();
  assert.deepEqual(s.read(), [19, 20, 21, 27, 28, 29, 35, 36, 37]);
  assert.deepEqual(s.counts(), [1, 2, 1, 3, 2, 0, 3, 0, 0, 2, 5, 5, 2, 1, 2, 2, 0, 2, 5, 6, 10, 12, 3, 1, 1, 2, 11, 28, 28, 12, 8, 1,
    1, 6, 12, 16, 14, 8, 3, 2, 0, 3, 8, 11, 10, 10, 2, 2, 2, 2, 5, 4, 4, 3, 3, 0, 0, 1, 0, 2, 2, 1, 1, 1]);
  const { foundIds, droppedIds, missedIds, ...counts } = s.search();
  assert.deepEqual(counts, { cellsRead: 9, candidates: 134, inside: 62, found: 62, dropped: 72, missed: 0 });
  assert.deepEqual(tallyRows(s).map(r => [r.text, r.fraction]), [
    ['Cells read: 9 of 64', 9 / 64],
    ['Candidates fetched: 134 of the 300 places', 134 / 300],
    ['Inside the radius: 62 of the 300 places', 62 / 300],
  ]);
  assert.deepEqual(describe(s), {
    strong: '300 places on a 16 km square, in 64 cells of 2 km; the search point is near the centre of town.',
    rest: 'The search read 9 cells and fetched 134 candidates. The exact distance check dropped 72 of them, outside the 2 km radius, and kept 62. Nothing was missed: 62 places lie inside the radius, and the search found every one. Switch off the neighbouring cells, change the cell size or the radius, or move the search point, and compare the counts.',
  });
  assert.equal(headline(SEED), 72);

  const b = create(BORDER), r = b.search();
  assert.deepEqual(b.read(), [28]);
  assert.deepEqual({ cellsRead: r.cellsRead, candidates: r.candidates, inside: r.inside, found: r.found, dropped: r.dropped, missed: r.missed },
    { cellsRead: 1, candidates: 28, inside: 68, found: 26, dropped: 2, missed: 42 });
  assert.deepEqual(tallyRows(b).map(r => [r.text, r.fraction]), [
    ['Cells read: 1 of 64', 1 / 64],
    ['Candidates fetched: 28 of the 300 places', 28 / 300],
    ['Inside the radius: 68 of the 300 places', 68 / 300],
  ]);
  assert.deepEqual(describe(b), {
    strong: '300 places on a 16 km square, in 64 cells of 2 km; the search point is just east of a cell border.',
    rest: 'The search read 1 cell and fetched 28 candidates. The exact distance check dropped 2 of them, outside the 2 km radius, and kept 26. It missed 42 of the 68 places inside the radius: they lie in cells the search did not read. Switch on the neighbouring cells, change the cell size or the radius, or move the search point, and compare the counts.',
  });
  assert.equal(headline(SEED, BORDER), 42);
});
