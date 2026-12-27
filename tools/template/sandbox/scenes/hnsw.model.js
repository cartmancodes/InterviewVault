// Rules of the hnsw sandbox: a real, small HNSW index (hierarchical navigable small world)
// over seeded points in the unit square, searched for the five vectors nearest a query
// point. No DOM and no three.js: the scene reads this state and draws it, and the tests
// and the calibration script import it directly.
import { COLORS } from '../kit.js';
import { stream } from '../seeded.js';

export const LIMITS = { breadthStops: [1, 2, 4, 8, 16], batch: 40, minVectors: 40, maxVectors: 200, links: 4, buildBreadth: 8, nearest: 5, queries: 20, topLayer: 3 };
// Chosen to be typical, not flattering: `node tools/calibrate-sandbox.mjs hnsw` measures
// the mean recall over the 20 averaged queries at the default start state for seed-0 to
// seed-999 and picks the lowest seed inside the middle half. Over the 1,000 seeds recall
// ran from 0.45 to 1, with [Q1, median, Q3] = [0.94, 0.97, 0.99]; seed-0 gives 1, seed-1
// gives 0.99 (99 of the 100 true neighbours over the 20 queries, 22.2 vectors checked each).
export const SEED = 'seed-1';

const PRESET_FIELDS = ['vectors', 'breadth', 'upperLayers', 'seed'];
const cap = layer => layer ? LIMITS.links : 2 * LIMITS.links;
// Squared distance: the same order as the distance, without the root.
const gap = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
// Nearest `to` first, ties by the lower id.
const nearestTo = (all, to) => (a, b) => gap(all[a], to) - gap(all[b], to) || a - b;

const within = (stops, value, name) => {
  if (!stops.includes(value)) throw new RangeError(`${name} must be one of ${stops.join(', ')}`);
};
const plain = value => value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value));

// Every vector the index can hold, drawn once for the seed in insertion order: x, y, then
// the roll for its top layer. Adding vectors inserts the next of these into the same index.
function vectorsFor(seed) {
  const next = stream(seed);
  return Array.from({ length: LIMITS.maxVectors }, (_, id) => {
    const x = next(), y = next();
    return { id, x, y, top: Math.min(LIMITS.topLayer, Math.floor(-Math.log(next()) / Math.log(LIMITS.links))) };
  });
}

const pointsFrom = next => () => ({ x: next(), y: next() });

// Greedy on one layer: move to the neighbour nearest the target while it is nearer than
// where the walk stands. Returns every vector stood on, the start first.
function greedy(links, at, order, check) {
  const steps = [at];
  for (;;) {
    let best = at;
    for (const n of links[at]) { check(n); if (order(n, best) < 0) best = n; }
    if (best === at) return steps;
    steps.push(at = best);
  }
}

// Best-first on one layer: keep the `breadth` nearest found so far and expand the nearest
// unexpanded one until it is farther than all of them. `from` maps every vector whose
// distance was computed on this layer to the one it was reached from (-1 for a start).
function bestFirst(links, starts, breadth, order, check) {
  const from = new Map(starts.map(s => [s, -1])), todo = [...starts];
  starts.forEach(check);
  const kept = [...starts].sort(order).slice(0, breadth);
  while (todo.length) {
    todo.sort(order);
    const c = todo.shift();
    if (order(c, kept.at(-1)) > 0) break;
    for (const n of links[c]) {
      if (from.has(n)) continue;
      from.set(n, c);
      check(n);
      if (kept.length < breadth || order(n, kept.at(-1)) < 0) {
        todo.push(n);
        kept.push(n);
        kept.sort(order);
        if (kept.length > breadth) kept.pop();
      }
    }
  }
  return { kept, from };
}

const emptyIndex = () => ({ count: 0, entry: -1, top: -1, links: Array.from({ length: LIMITS.topLayer + 1 }, () => []) });

// Inserts the next vectors until the index holds `count`, as the HNSW paper does: each
// link is added both ways, and a list over its cap keeps its nearest, so a link the far end
// trimmed runs one way only. Every list is kept nearest first, so a search expands
// neighbours in the same order however the index was built.
function grow(index, all, count) {
  const none = () => {};
  for (const v of all.slice(index.count, count)) {
    const order = nearestTo(all, v);
    for (let l = 0; l <= v.top; l++) index.links[l][v.id] = [];
    if (index.entry < 0) { Object.assign(index, { entry: v.id, top: v.top }); continue; }
    let at = index.entry;
    for (let l = index.top; l > v.top; l--) at = greedy(index.links[l], at, order, none).at(-1);
    let starts = [at];
    for (let l = Math.min(v.top, index.top); l >= 0; l--) {
      const links = index.links[l], { kept } = bestFirst(links, starts, LIMITS.buildBreadth, order, none);
      for (const n of kept.slice(0, LIMITS.links)) {
        links[v.id].push(n);
        links[n].push(v.id);
        links[n].sort(nearestTo(all, all[n]));
        links[n].splice(cap(l));
      }
      links[v.id].sort(order);
      starts = kept;
    }
    if (v.top > index.top) Object.assign(index, { entry: v.id, top: v.top });
  }
  index.count = count;
  return index;
}

// One search for the `nearest` vectors to `q`: greedy on each upper layer, then best-first
// with `breadth` at layer 0, answering with the nearest of the vectors it checked there.
function searchFor(index, all, q, breadth, upper) {
  const order = nearestTo(all, q), first = new Map(), top = upper ? index.top : 0;
  const checking = layer => id => { if (!first.has(id)) first.set(id, layer); };
  const path = [];
  let at = index.entry;
  checking(top)(at);
  for (let l = top; l > 0; l--) {
    const steps = greedy(index.links[l], at, order, checking(l));
    steps.forEach(id => path.push({ layer: l, id }));
    at = steps.at(-1);
  }
  const { from } = bestFirst(index.links[0], [at], breadth, order, checking(0));
  const found = [...from.keys()].sort(order).slice(0, LIMITS.nearest), tail = [];
  for (let id = found[0]; id >= 0; id = from.get(id)) tail.unshift({ layer: 0, id });
  const truth = all.slice(0, index.count).map(v => v.id).sort(order).slice(0, LIMITS.nearest);
  const visitedByLayer = Array(index.top + 1).fill(0);
  for (const layer of first.values()) visitedByLayer[layer]++;
  return { path: [...path, ...tail], visitedByLayer, visited: first.size, found, truth, hits: found.filter(id => truth.includes(id)).length };
}

function make(preset = {}) {
  if (!plain(preset)) throw new RangeError('hnsw preset must be a plain object');
  const unknown = Object.keys(preset).filter(field => !PRESET_FIELDS.includes(field));
  if (unknown.length) throw new RangeError(`unknown hnsw preset field: ${unknown.join(', ')}`);
  const { vectors: n = 80, breadth: b = 4, upperLayers: on = true, seed = SEED } = preset, start = { vectors: n, breadth: b, upperLayers: on };
  if (!Number.isInteger(n) || n % LIMITS.batch || n < LIMITS.minVectors || n > LIMITS.maxVectors) {
    throw new RangeError(`vectors must be a multiple of ${LIMITS.batch} from ${LIMITS.minVectors} to ${LIMITS.maxVectors}`);
  }
  within(LIMITS.breadthStops, b, 'breadth');
  if (typeof on !== 'boolean') throw new RangeError('upperLayers must be true or false');
  if (typeof seed !== 'string') throw new RangeError('seed must be a string');

  const all = vectorsFor(seed);
  const averaged = Array.from({ length: LIMITS.queries }, pointsFrom(stream(`${seed}/average`)));
  const draw = pointsFrom(stream(`${seed}/query`)), asked = [];
  const queryAt = i => { while (asked.length <= i) asked.push(draw()); return asked[i]; };
  let vectors, breadth, upper, shown, version = 0, last = null, index = emptyIndex();
  // Caches keyed on the inputs that decide them, never on the version.
  let searchKey, searchCache, sumsKey, sumsCache;
  const restore = () => { ({ vectors, breadth, upperLayers: upper } = start); shown = 0; };
  restore();
  const built = () => grow(index.count > vectors ? (index = emptyIndex()) : index, all, vectors);
  const run = q => searchFor(built(), all, q, breadth, upper);
  const current = () => {
    const key = `${vectors} ${breadth} ${upper} ${shown}`;
    if (searchKey !== key) { searchCache = run(queryAt(shown)); searchKey = key; }
    return searchCache;
  };
  // Totals over the fixed queries, unrounded: what calibration reads.
  const sums = () => {
    const key = `${vectors} ${breadth} ${upper}`;
    if (sumsKey !== key) {
      const runs = averaged.map(run);
      sumsCache = { visited: runs.reduce((t, r) => t + r.visited, 0), hits: runs.reduce((t, r) => t + r.hits, 0) };
      sumsKey = key;
    }
    return sumsCache;
  };
  // A report is frozen, so nothing outside can change what `describe` reads from it.
  const changed = report => { version++; return last = Object.freeze(report); };
  const mean = total => Math.round(total * 10 / LIMITS.queries) / 10;

  const state = {
    get breadth() { return breadth; },
    get upperLayers() { return upper; },
    get version() { return version; },
    get last() { return last; },
    setBreadth(b) {
      within(LIMITS.breadthStops, b, 'breadth');
      breadth = b;
      return changed({ kind: 'breadth' });
    },
    setUpperLayers(on) {
      if (typeof on !== 'boolean') throw new RangeError('upper layers must be on (true) or off (false)');
      upper = on;
      return changed({ kind: 'upper' });
    },
    addVectors() {
      if (vectors >= LIMITS.maxVectors) return null;
      vectors += LIMITS.batch;
      return changed({ kind: 'add', added: LIMITS.batch, vectors });
    },
    // `query` is the number of the query now shown, the first being 1.
    nextQuery() {
      shown++;
      return changed({ kind: 'query', query: shown + 1 });
    },
    reset() {
      restore();
      return changed({ kind: 'reset' });
    },
    points: () => all.slice(0, vectors).map(v => ({ ...v })),
    edges(layer) {
      if (!Number.isInteger(layer) || layer < 0 || layer > LIMITS.topLayer) throw new RangeError(`layer must be a whole number from 0 to ${LIMITS.topLayer}`);
      // each linked pair once, lower id first, whichever way the link runs
      const pairs = new Set(), base = LIMITS.maxVectors;
      built().links[layer].forEach((near, a) => near.forEach(b => pairs.add(Math.min(a, b) * base + Math.max(a, b))));
      return [...pairs].sort((p, q) => p - q).map(k => [Math.floor(k / base), k % base]);
    },
    layerSizes: () => Array.from({ length: built().top + 1 }, (_, l) => all.slice(0, vectors).filter(v => v.top >= l).length),
    entry: () => built().entry,
    query: () => ({ ...queryAt(shown) }),
    search() {
      const r = current();
      return { ...r, path: r.path.map(p => ({ ...p })), visitedByLayer: [...r.visitedByLayer], found: [...r.found], truth: [...r.truth] };
    },
    // Means to one decimal, and the true nearest found in all, out of all there were to find.
    average() {
      const { visited, hits } = sums();
      return { visited: mean(visited), hits: mean(hits), totalHits: hits, totalNearest: LIMITS.queries * LIMITS.nearest };
    },
  };
  return { state, sums };
}

export const create = (preset = {}) => make(preset).state;

// The mean recall over the 20 averaged queries at a preset's start state (the default
// preset if none): what calibration measures.
export const headline = (seed, preset = {}) => make({ ...preset, seed }).sums().hits / (LIMITS.queries * LIMITS.nearest);

// ---- reader-facing sentences -------------------------------------------------

const counted = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const scanLine = s => {
  const n = s.points().length;
  return `This query checked ${s.search().visited} of the ${n} vectors; a full scan checks all ${n}.`;
};

const hitsLine = s => {
  const { hits } = s.search(), k = LIMITS.nearest;
  if (hits === k) return `It found all ${k} true nearest neighbours.`;
  if (hits === 0) return `It found none of the ${k} true nearest neighbours.`;
  return `It found ${hits} of the ${k} true nearest neighbours and missed ${k - hits}.`;
};

const averageLine = s => {
  // The found part is a count, not a mean: a mean to one decimal rounds 99 of 100 to "5.0 of 5".
  const { visited, totalHits, totalNearest } = s.average();
  return `Over ${LIMITS.queries} fixed queries: ${visited.toFixed(1)} vectors checked on average, and ${totalHits} of the ${totalNearest} true nearest found.`;
};

const facts = s => [scanLine(s), hitsLine(s), averageLine(s)];

function lead(s) {
  const kind = s.last?.kind ?? 'reset', layers = s.layerSizes().length;
  if (kind === 'breadth') {
    // The five are taken from what the bottom layer's search checked, not from the upper layers' checks.
    const answer = `the answer is the ${LIMITS.nearest} nearest of the vectors it checked on the bottom layer.`;
    return s.breadth === 1 ? `Breadth 1: on the bottom layer the search walks on from its single nearest candidate; ${answer}`
      : `Breadth ${s.breadth}: on the bottom layer the search walks on from up to ${s.breadth} nearest candidates; ${answer}`;
  }
  if (kind === 'upper') {
    if (!s.upperLayers) return 'Upper layers off: the search starts at the same entry point, on layer 0.';
    return layers > 1 ? `Upper layers on: the search starts on layer ${layers - 1} and drops one layer at a time.`
      : 'Upper layers on, but no vector is above layer 0 yet.';
  }
  if (kind === 'add') return `${s.last.added} more vectors, ${s.points().length} in all.`;
  if (kind === 'query') return `Query ${s.last.query}: a new point to search near.`;
  return `${counted(s.points().length, 'vector')} on ${counted(layers, 'layer')}.`;
}

export function describe(s) {
  const tail = (s.last?.kind ?? 'reset') === 'reset' ? [`Change the breadth or switch ${s.upperLayers ? 'off' : 'on'} the upper layers, and compare the counts.`] : [];
  return { strong: lead(s), rest: [...facts(s), ...tail].join(' ') };
}

// One row per layer, top first: the vectors on it and the vectors this query first checked
// there ("none new" when every vector it reached there was already checked, "skipped" when
// the upper layers are off). Every bar is that second number over all the vectors in the index, so the bars
// together are the search's share of a full scan.
export function tallyRows(s) {
  const { visitedByLayer } = s.search(), n = s.points().length;
  return s.layerSizes().map((size, layer, _, x = visitedByLayer[layer]) => ({
    id: `layer-${layer}`, color: COLORS[0],
    text: `Layer ${layer}: ${counted(size, 'vector')}, ${layer > 0 && !s.upperLayers ? 'skipped' : x ? `${x} first checked here` : 'none new checked here'}`,
    fraction: visitedByLayer[layer] / n,
  })).reverse();
}
