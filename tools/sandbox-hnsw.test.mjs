import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { create, describe, tallyRows, headline, LIMITS, SEED } from './template/sandbox/scenes/hnsw.model.js';
import { stream } from './template/sandbox/seeded.js';
import { COLORS } from './template/sandbox/kit.js';
import { chooseSeed, calibrate } from './calibrate-sandbox.mjs';

const VECTOR_STOPS = [40, 80, 120, 160, 200];
const K = LIMITS.nearest;
const sum = list => list.reduce((a, b) => a + b, 0);
// Digits as the reader sees them, a decimal point included: "23.4" is one number.
const numbers = text => (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
const said = s => { const { strong, rest } = describe(s); return `${strong} ${rest}`; };
const gap = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const capOf = layer => layer ? LIMITS.links : 2 * LIMITS.links;
const seeds = n => Array.from({ length: n }, (_, i) => `seed-${i}`);
// Every vector count, breadth and switch setting the model can reach.
const settings = () => VECTOR_STOPS.flatMap(vectors => LIMITS.breadthStops.flatMap(breadth =>
  [true, false].map(upperLayers => ({ vectors, breadth, upperLayers }))));

// The points as the brief pins them: x, y, then the roll for the top layer, one vector after another.
function pointsFor(seed, count) {
  const next = stream(seed);
  return Array.from({ length: count }, (_, id) => {
    const x = next(), y = next();
    return { id, x, y, top: Math.min(LIMITS.topLayer, Math.floor(-Math.log(next()) / Math.log(LIMITS.links))) };
  });
}

// The brief's insertion rules written out again, with neighbour lists as Sets: greedy down to
// the new vector's top layer, best-first with `buildBreadth` on each layer from there, link to
// the nearest `links` both ways, trim any list over its cap to its nearest. As in the HNSW
// paper, trimming a list drops only that list's link, so a trimmed link runs one way.
// Neighbours are expanded nearest first, ties by the lower id.
const built = new Map();
const referenceGraph = (seed, count) => {
  const key = `${seed} ${count}`;
  if (!built.has(key)) built.set(key, buildReference(seed, count));
  return built.get(key);
};
function buildReference(seed, count) {
  const pts = pointsFor(seed, count);
  const lists = Array.from({ length: LIMITS.topLayer + 1 }, () => new Map());
  const order = q => (a, b) => gap(pts[a], pts[q]) - gap(pts[b], pts[q]) || a - b;
  let entry = -1, top = -1;
  for (const v of pts) {
    for (let l = 0; l <= v.top; l++) lists[l].set(v.id, new Set());
    if (entry < 0) { entry = v.id; top = v.top; continue; }
    const near = order(v.id);
    let at = entry;
    for (let l = top; l > v.top; l--) {
      for (;;) {
        const best = [at, ...lists[l].get(at)].sort(near)[0];
        if (best === at) break;
        at = best;
      }
    }
    let starts = [at];
    for (let l = Math.min(v.top, top); l >= 0; l--) {
      const seen = new Set(starts), todo = [...starts];
      let kept = [...starts].sort(near).slice(0, LIMITS.buildBreadth);
      while (todo.length) {
        todo.sort(near);
        const c = todo.shift();
        if (near(c, kept.at(-1)) > 0) break;
        for (const n of [...lists[l].get(c)].sort(order(c))) {
          if (seen.has(n)) continue;
          seen.add(n);
          if (kept.length < LIMITS.buildBreadth || near(n, kept.at(-1)) < 0) {
            todo.push(n);
            kept = [...kept, n].sort(near).slice(0, LIMITS.buildBreadth);
          }
        }
      }
      for (const n of kept.slice(0, LIMITS.links)) {
        lists[l].get(v.id).add(n);
        lists[l].get(n).add(v.id);
        for (const drop of [...lists[l].get(n)].sort(order(n)).slice(capOf(l))) lists[l].get(n).delete(drop);
      }
      starts = kept;
    }
    if (v.top > top) { entry = v.id; top = v.top; }
  }
  // each linked pair once, lower id first, whichever way the link runs
  const edges = lists.slice(0, top + 1).map(map => [...new Set([...map].flatMap(([a, set]) => [...set].map(b => `${Math.min(a, b)},${Math.max(a, b)}`)))]
    .map(k => k.split(',').map(Number)).sort((p, q) => p[0] - q[0] || p[1] - q[1]));
  return { entry, top, lists, edges, order };
}

// Everything a reader of the state can see.
const observe = s => ({
  breadth: s.breadth, upperLayers: s.upperLayers, points: s.points(), layerSizes: s.layerSizes(), entry: s.entry(),
  edges: Array.from({ length: LIMITS.topLayer + 1 }, (_, l) => s.edges(l)), query: s.query(), search: s.search(),
  average: s.average(), words: describe(s), rows: tallyRows(s),
});

test('the limits are the pinned ones', () => {
  assert.deepEqual(LIMITS, { breadthStops: [1, 2, 4, 8, 16], batch: 40, minVectors: 40, maxVectors: 200, links: 4, buildBreadth: 8, nearest: 5, queries: 20, topLayer: 3 });
});

test('layer 0 holds every vector, and a vector on a layer is on every layer below', () => {
  for (const seed of seeds(100)) for (const vectors of VECTOR_STOPS) {
    const s = create({ vectors, seed });
    const pts = s.points();
    assert.deepEqual(pts, pointsFor(seed, vectors), `${seed} ${vectors}: the pinned stream and layer rule`);
    pts.forEach(p => assert.ok(p.x >= 0 && p.x < 1 && p.y >= 0 && p.y < 1 && Number.isInteger(p.top) && p.top >= 0 && p.top <= LIMITS.topLayer));
    const sizes = s.layerSizes(), highest = Math.max(...pts.map(p => p.top));
    assert.equal(sizes[0], vectors);
    assert.equal(sizes.length, highest + 1, 'one size per layer that holds a vector');
    sizes.forEach((n, l) => assert.equal(n, pts.filter(p => p.top >= l).length, `${seed} ${vectors} layer ${l}`));
    sizes.slice(1).forEach((n, l) => assert.ok(n <= sizes[l]));
    for (let l = 0; l <= highest; l++) for (const [a, b] of s.edges(l)) assert.ok(pts[a].top >= l && pts[b].top >= l);
    assert.equal(s.entry(), pts.findIndex(p => p.top === highest), 'the entry point is the first vector to reach the highest layer');
  }
});

test('no neighbour list exceeds its cap, every link joins two vectors on its layer, and a link runs one way only where the far list was full and kept nearer ones', () => {
  // Every link is added both ways when a vector is inserted. A list over its cap keeps its
  // nearest and drops only its own link, so the far end may still list the dropped vector.
  let oneWay = 0;
  for (const seed of seeds(40)) for (const vectors of VECTOR_STOPS) {
    const s = create({ vectors, seed }), pts = s.points(), ref = referenceGraph(seed, vectors);
    assert.equal(s.entry(), ref.entry, `${seed} ${vectors} entry`);
    assert.equal(s.layerSizes().length, ref.top + 1);
    for (let l = 0; l <= LIMITS.topLayer; l++) {
      const edges = s.edges(l), where = `${seed} ${vectors} layer ${l}`;
      if (l > ref.top) { assert.deepEqual(edges, [], `layer ${l} holds no vector`); continue; }
      assert.deepEqual(edges, ref.edges[l], `${where} is the graph the brief's rules build`);
      for (const [a, b] of edges) {
        assert.ok(a < b, 'each edge is listed once, lower id first');
        assert.ok(pts[a].top >= l && pts[b].top >= l, `${a}-${b} is not on layer ${l}`);
      }
      assert.equal(new Set(edges.map(e => e.join())).size, edges.length, 'no edge twice');
      for (const [id, list] of ref.lists[l]) {
        assert.ok(list.size <= capOf(l), `${where}: vector ${id} lists ${list.size} neighbours`);
        if (l === 0 && vectors > LIMITS.links) assert.ok(list.size >= LIMITS.links, `${where}: vector ${id} lists only ${list.size}`);
        for (const n of list) {
          const back = ref.lists[l].get(n);
          if (back.has(id)) continue;
          oneWay++;
          assert.equal(back.size, capOf(l), `${where}: ${n} dropped ${id} without being full`);
          assert.ok([...back].every(m => ref.order(n)(m, id) < 0), `${where}: ${n} dropped ${id} but kept a farther one`);
        }
      }
    }
  }
  assert.ok(oneWay > 0, 'some list overflowed and was trimmed');
});

test('truth is the five nearest by a full scan', () => {
  for (const seed of seeds(20)) for (const p of settings()) {
    const s = create({ ...p, seed });
    for (let i = 0; i < 3; i++, s.nextQuery()) {
      const q = s.query(), pts = s.points();
      const scan = pts.map(v => v.id).sort((a, b) => gap(pts[a], q) - gap(pts[b], q) || a - b).slice(0, K);
      assert.deepEqual(s.search().truth, scan, `${seed} ${JSON.stringify(p)} query ${i}`);
      assert.ok(q.x >= 0 && q.x < 1 && q.y >= 0 && q.y < 1);
    }
  }
});

test('visited never exceeds the number of vectors, and found has five entries once there are five vectors', () => {
  for (const seed of seeds(30)) for (const p of settings()) {
    const s = create({ ...p, seed });
    const pts = s.points(), sizes = s.layerSizes(), top = sizes.length - 1;
    const { lists } = referenceGraph(seed, p.vectors), near = (layer, id) => [...lists[layer].get(id)];
    for (let i = 0; i < 4; i++, s.nextQuery()) {
      const where = `${seed} ${JSON.stringify(p)} query ${i}`;
      const r = s.search(), q = s.query();
      assert.ok(r.visited <= pts.length && r.visited >= 1, where);
      assert.equal(r.visitedByLayer.length, sizes.length, where);
      assert.equal(sum(r.visitedByLayer), r.visited, `${where}: each vector is counted once, on the layer it was first checked`);
      r.visitedByLayer.forEach((n, l) => assert.ok(n <= sizes[l], where));
      if (!p.upperLayers) assert.ok(r.visitedByLayer.slice(1).every(n => n === 0), `${where}: no upper layer is searched`);
      assert.equal(r.found.length, K, where);
      assert.equal(new Set(r.found).size, K, where);
      const d = id => gap(pts[id], q);
      r.found.slice(1).forEach((id, j) => assert.ok(d(r.found[j]) <= d(id), `${where}: found is nearest first`));
      assert.equal(r.hits, r.found.filter(id => r.truth.includes(id)).length, where);
      assert.deepEqual(r.path[0], { layer: p.upperLayers ? top : 0, id: s.entry() }, `${where}: the path starts at the entry point`);
      assert.deepEqual(r.path.at(-1), { layer: 0, id: r.found[0] }, `${where}: the path ends at the nearest vector found`);
      r.path.slice(1).forEach((step, j) => {
        const before = r.path[j];
        assert.ok(pts[step.id].top >= step.layer, where);
        if (step.layer === before.layer) assert.ok(near(step.layer, before.id).includes(step.id), `${where}: ${before.id} links to ${step.id} on layer ${step.layer}`);
        else {
          assert.deepEqual(step, { layer: before.layer - 1, id: before.id }, `${where}: the path drops one layer at a time, from where it stood`);
          // greedy on an upper layer stops only where no neighbour there is nearer the query
          assert.ok(near(before.layer, before.id).every(n => d(n) > d(before.id)), `${where}: greedy stopped early`);
        }
      });
      if (p.breadth >= K) assert.ok(r.visited >= K, where);
    }
  }
});

test('the same seed builds the same graph; reset restores the start; adding vectors keeps the earlier ones where they were', () => {
  assert.deepEqual(observe(create({ seed: 'seed-7' })), observe(create({ seed: 'seed-7' })));
  assert.notDeepEqual(create({ seed: 'seed-7' }).points(), create({ seed: 'seed-8' }).points());
  assert.deepEqual(observe(create()), observe(create({})));
  for (const seed of seeds(30)) {
    const grown = create({ seed }), straight = create({ vectors: 120, seed });
    const before = grown.points();
    grown.addVectors();
    assert.deepEqual(grown.points().slice(0, 80), before, `${seed}: the first 80 have not moved`);
    const graph = s => ({ points: s.points(), sizes: s.layerSizes(), entry: s.entry(), edges: [0, 1, 2, 3].map(l => s.edges(l)), search: s.search(), average: s.average() });
    assert.deepEqual(graph(grown), graph(straight), `${seed}: 80 plus 40 is the same index as 120 from the start`);
    while (grown.addVectors());
    assert.deepEqual(graph(grown), graph(create({ vectors: 200, seed })), `${seed}: grown to 200`);
  }
  const s = create(), start = observe(s);
  s.setBreadth(16); s.setUpperLayers(false); s.addVectors(); s.nextQuery();
  assert.notDeepEqual(observe(s), start);
  const version = s.version;
  s.reset();
  assert.ok(s.version > version);
  assert.deepEqual(observe(s), start);
});

test('a mixed run of reads and changes, then reset, gives back exactly the start, over 200 seeds', () => {
  for (const seed of seeds(200)) {
    const s = create({ seed });
    observe(s);
    while (s.addVectors()) s.search();
    observe(s);
    s.setBreadth(1); s.average();
    s.setUpperLayers(false); s.search();
    for (let i = 0; i < 3; i++) { s.nextQuery(); s.search(); s.average(); }
    s.setBreadth(16); s.setUpperLayers(true);
    observe(s);
    s.reset();
    assert.deepEqual(observe(s), observe(create({ seed })), seed);
  }
});

test('limits: addVectors returns null at 200; bad presets throw RangeError', () => {
  const s = create();
  const totals = [];
  for (let r = s.addVectors(); r; r = s.addVectors()) totals.push(r.vectors);
  assert.deepEqual(totals, [120, 160, 200]);
  const { version, last } = s, at200 = observe(s);
  assert.equal(s.addVectors(), null);
  assert.equal(s.version, version);
  assert.equal(s.last, last);
  assert.deepEqual(observe(s), at200);
  assert.equal(create({ vectors: 200 }).addVectors(), null);
  for (const bad of [{ vectors: 0 }, { vectors: 20 }, { vectors: 60 }, { vectors: 240 }, { vectors: -40 }, { vectors: '80' }, { vectors: 80.5 },
    { breadth: 3 }, { breadth: 0 }, { breadth: 32 }, { breadth: '4' }, { upperLayers: 1 }, { upperLayers: 'yes' }, { seed: 7 }]) {
    assert.throws(() => create(bad), RangeError, JSON.stringify(bad));
  }
  assert.throws(() => create({ links: 8 }), error => error instanceof RangeError && /links/.test(error.message));
  for (const bad of [null, 'wide', 3, [], new Date(0)]) assert.throws(() => create(bad), error => error instanceof RangeError && /preset/.test(error.message), String(bad));
  const t = create();
  for (const call of [t => t.setBreadth(3), t => t.setBreadth('4'), t => t.setUpperLayers(1), t => t.setUpperLayers('on'),
    t => t.edges(-1), t => t.edges(LIMITS.topLayer + 1), t => t.edges(1.5)]) {
    const v = t.version;
    assert.throws(() => call(t), RangeError);
    assert.equal(t.version, v);
  }
  assert.deepEqual({ breadth: t.breadth, upperLayers: t.upperLayers, version: t.version, last: t.last, vectors: t.points().length },
    { breadth: 4, upperLayers: true, version: 0, last: null, vectors: 80 });
});

test('the state shows only its interface', () => {
  const s = create();
  assert.deepEqual(Object.keys(s).sort(), ['addVectors', 'average', 'breadth', 'edges', 'entry', 'last', 'layerSizes', 'nextQuery', 'points',
    'query', 'reset', 'search', 'setBreadth', 'setUpperLayers', 'upperLayers', 'version'].sort());
  // handing out a copy: changing what a reader returned changes nothing in the model
  const r = s.search(); r.found.length = 0; r.path.length = 0;
  s.points()[0].x = 9; s.layerSizes()[0] = 0; s.edges(0).length = 0; s.query().x = 9;
  assert.deepEqual(observe(s), observe(create()));
});

test('every change raises the version and is the last action', () => {
  const s = create();
  const kinds = [];
  for (const act of [s => s.setBreadth(8), s => s.setUpperLayers(false), s => s.addVectors(), s => s.nextQuery(), s => s.reset()]) {
    const version = s.version;
    assert.equal(act(s), s.last);
    assert.ok(s.version > version);
    kinds.push(s.last.kind);
  }
  assert.deepEqual(kinds, ['breadth', 'upper', 'add', 'query', 'reset']);
});

test('a returned report cannot change what describe says', () => {
  for (const act of [s => s.setBreadth(8), s => s.setUpperLayers(false), s => s.addVectors(), s => s.nextQuery(), s => s.reset()]) {
    const s = create(), report = act(s), words = describe(s), copy = { ...report };
    assert.ok(Object.isFrozen(report) && report === s.last);
    for (const field of ['kind', 'added', 'vectors', 'query']) assert.throws(() => { report[field] = 99; }, TypeError);
    assert.throws(() => { s.last.kind = 'add'; }, TypeError);
    assert.deepEqual({ ...s.last }, copy);
    assert.deepEqual(describe(s), words);
  }
});

test('the averaged queries stay put when the reader tries another query, which steps through its own list', () => {
  for (const seed of seeds(20)) {
    const s = create({ seed }), average = s.average(), asked = [s.query()];
    for (let i = 0; i < 5; i++) { s.nextQuery(); asked.push(s.query()); assert.deepEqual(s.average(), average, seed); }
    assert.equal(new Set(asked.map(q => `${q.x},${q.y}`)).size, asked.length, 'each query is a new point');
    const again = create({ seed });
    for (let i = 0; i < 5; i++) again.nextQuery();
    assert.deepEqual(again.query(), asked[5], 'the list is seeded');
    s.reset();
    assert.deepEqual(s.query(), asked[0]);
    const a = s.average();
    assert.ok(a.visited * 10 === Math.round(a.visited * 10) && a.hits * 10 === Math.round(a.hits * 10), 'to one decimal');
    assert.ok(a.hits >= 0 && a.hits <= K && a.visited <= 80);
  }
});

test('at the start state, average hits at breadth 16 are at least those at breadth 1, and average visited is higher', () => {
  const narrow = create({ breadth: 1 }).average(), wide = create({ breadth: 16 }).average();
  assert.ok(wide.hits >= narrow.hits, `breadth 16 finds ${wide.hits}, breadth 1 finds ${narrow.hits}`);
  assert.ok(wide.visited > narrow.visited, `breadth 16 checks ${wide.visited}, breadth 1 checks ${narrow.visited}`);
});

// The facts every status carries, as numbers in reading order, from the readers.
const factsOf = s => {
  const { visited, hits } = s.search(), n = s.points().length, avg = s.average();
  const found = hits === K || hits === 0 ? [K] : [hits, K, K - hits];
  return [visited, n, n, ...found, LIMITS.queries, avg.visited, avg.totalHits, avg.totalNearest];
};
const leadOf = s => {
  const top = s.layerSizes().length - 1;
  return {
    reset: [s.points().length, s.layerSizes().length],
    breadth: s.breadth === 1 ? [1, K] : [s.breadth, s.breadth, K],
    upper: s.upperLayers ? [top] : [0],
    add: [LIMITS.batch, s.points().length],
    query: [s.last?.query],
  }[s.last?.kind ?? 'reset'];
};

test('sentences: 1 of 5 and 5 of 5 read correctly; breadth 1 with the upper layers off still reads correctly; the average sentence is always present', () => {
  const seen = new Map();
  for (const seed of seeds(200)) {
    const s = create({ seed, breadth: 1, upperLayers: false });
    for (let i = 0; i < 5; i++, s.nextQuery()) if (!seen.has(s.search().hits)) seen.set(s.search().hits, said(s));
  }
  assert.ok(seen.has(1) && seen.has(K), `hits seen: ${[...seen.keys()]}`);
  assert.match(seen.get(1), /It found 1 of the 5 true nearest neighbours and missed 4\./);
  assert.match(seen.get(K), /It found all 5 true nearest neighbours\./);
  assert.doesNotMatch(seen.get(K), /missed/);
  if (seen.has(0)) assert.match(seen.get(0), /It found none of the 5 true nearest neighbours\./);
  for (const [hits, text] of seen) if (hits > 0 && hits < K) assert.match(text, new RegExp(`It found ${hits} of the 5 true nearest neighbours and missed ${K - hits}\\.`));
  const small = create({ breadth: 1, upperLayers: false });
  for (const act of [s => s.reset(), s => s.setBreadth(1), s => s.setUpperLayers(false), s => s.nextQuery(), s => s.addVectors()]) {
    act(small);
    const text = said(small);
    assert.doesNotMatch(text, /\b1 candidates|\b1 vectors|\b1 layers|undefined|NaN/, text);
    assert.match(text, /This query checked \d+ of the \d+ vectors; a full scan checks all \d+\./, text);
    tallyRows(small).forEach((row, i, rows) => assert.match(row.text, i === rows.length - 1 ? /^Layer 0: \d+ vectors, \d+ first checked here$/ : /^Layer [1-3]: \d+ vectors?, skipped$/, row.text));
  }
  small.setBreadth(1);
  assert.equal(describe(small).strong, 'Breadth 1: on the bottom layer the search walks on from its single nearest candidate; the answer is the 5 nearest of the vectors it checked on the bottom layer.');
  small.setBreadth(8);
  assert.equal(describe(small).strong, 'Breadth 8: on the bottom layer the search walks on from up to 8 nearest candidates; the answer is the 5 nearest of the vectors it checked on the bottom layer.');
  // The answer is drawn from every vector checked, not from the candidates followed, so no
  // breadth sentence may suggest the search holds fewer than five answers.
  for (const breadth of LIMITS.breadthStops) {
    const b = create();
    b.setBreadth(breadth);
    const { strong } = describe(b);
    assert.doesNotMatch(strong, /keeps only|keeps at most/, strong);
    assert.match(strong, /the answer is the 5 nearest of the vectors it checked on the bottom layer\.$/, strong);
    assert.match(strong, breadth === 1 ? /its single nearest candidate;/ : new RegExp(`up to ${breadth} nearest candidates;`), strong);
  }
  // A layer the search ran on but where everything it reached was already checked says so in words.
  let none = null;
  for (const seed of seeds(300)) {
    const s = create({ seed });
    for (let i = 0; i < 10 && !none; i++, s.nextQuery()) none = tallyRows(s).find(r => r.text.endsWith('none new checked here')) ?? null;
    if (none) break;
  }
  assert.ok(none, 'no upper-layer row with nothing new checked');
  assert.match(none.text, /^Layer [0-3]: \d+ vectors?, none new checked here$/);
  assert.equal(none.fraction, 0);
  assert.ok(tallyRows(create()).concat(...seeds(50).map(seed => tallyRows(create({ seed })))).every(r => !/\b0 first checked/.test(r.text)));
  small.setUpperLayers(false);
  assert.equal(describe(small).strong, 'Upper layers off: the search starts at the same entry point, on layer 0.');
  const average = /Over 20 fixed queries: \d+\.\d vectors checked on average, and \d+ of the 100 true nearest found\./;
  for (const seed of seeds(5)) for (const p of settings()) {
    const s = create({ ...p, seed });
    for (const act of [s => s, s => s.setBreadth(p.breadth), s => s.setUpperLayers(p.upperLayers), s => s.nextQuery(), s => s.addVectors(), s => s.reset()]) {
      act(s);
      assert.match(describe(s).rest, average, said(s));
    }
  }
});

test('the average line counts what was found, so it says every neighbour was found only when every one was', () => {
  let short = 0;
  for (const seed of seeds(20)) for (const p of settings()) {
    const s = create({ ...p, seed }), { totalHits, totalNearest, hits } = s.average();
    assert.equal(totalNearest, LIMITS.queries * K);
    assert.ok(Number.isInteger(totalHits) && totalHits >= 0 && totalHits <= totalNearest);
    assert.ok(Math.abs(hits * LIMITS.queries - totalHits) <= LIMITS.queries * 0.05 + 1e-9, 'the mean is the total over the queries');
    const line = describe(s).rest.match(/Over 20 fixed queries: [^.]*\.\d[^.]*\./)[0];
    assert.equal(line, `Over 20 fixed queries: ${s.average().visited.toFixed(1)} vectors checked on average, and ${totalHits} of the ${totalNearest} true nearest found.`);
    if (totalHits < totalNearest) { short++; assert.doesNotMatch(line, new RegExp(`\\b(${totalNearest}|all) of the`), line); }
  }
  assert.ok(short > 0, 'no setting missed a neighbour');
  // The start state: 99 of 100, which a mean to one decimal would round to 5.0 of 5.
  assert.match(describe(create()).rest, /, and 99 of the 100 true nearest found\./);
});

test('every breadth sentence says the answer comes from the bottom layer, where the five are taken from', () => {
  for (const seed of seeds(10)) for (const p of settings()) {
    const s = create({ ...p, seed });
    s.setBreadth(p.breadth);
    assert.match(describe(s).strong, /the answer is the 5 nearest of the vectors it checked on the bottom layer\.$/);
    assert.doesNotMatch(describe(s).strong, /of all the vectors/);
  }
});

test('the sentence follows the last action, even when no number changes', () => {
  const s = create(), start = describe(s);
  const seen = new Set([JSON.stringify(start)]);
  for (const act of [s => s.setBreadth(4), s => s.setUpperLayers(true), s => s.nextQuery(), s => s.nextQuery(), s => s.addVectors()]) {
    act(s);
    seen.add(JSON.stringify(describe(s)));
  }
  assert.equal(seen.size, 6, 'breadth, upper layers, each query, add and the start each have their own sentence');
  s.reset();
  assert.deepEqual(describe(s), start, 'after reset it reads as the start does');
  assert.equal(describe(create({ vectors: 160 })).strong, `160 vectors on ${create({ vectors: 160 }).layerSizes().length} layers.`);
  assert.match(describe(create()).rest, /switch off the upper layers/);
  assert.match(describe(create({ upperLayers: false })).rest, /switch on the upper layers/);
});

test('every number in describe and tallyRows equals the model\'s own', () => {
  let noneRows = 0;
  const checkRows = s => {
    const rows = tallyRows(s), sizes = s.layerSizes(), { visitedByLayer } = s.search(), n = s.points().length;
    assert.deepEqual(rows.map(r => r.id), sizes.map((_, l) => `layer-${l}`).reverse(), 'one row per layer, top first');
    rows.forEach(row => {
      const l = Number(row.id.slice(6)), skipped = l > 0 && !s.upperLayers, none = !skipped && visitedByLayer[l] === 0;
      // a row with no number for the checked count still accounts for it, in words
      assert.deepEqual(numbers(row.text), skipped || none ? [l, sizes[l]] : [l, sizes[l], visitedByLayer[l]], row.text);
      assert.equal(/skipped$/.test(row.text), skipped, row.text);
      assert.equal(/none new checked here$/.test(row.text), none, row.text);
      if (none) noneRows++;
      assert.equal(row.color, COLORS[0]);
      assert.equal(row.fraction, visitedByLayer[l] / n, 'every bar is the vectors first checked on that layer over all the vectors');
    });
    assert.ok(sum(rows.map(r => r.fraction)) <= 1 + 1e-12);
  };
  const acts = { reset: s => s.reset(), breadth: s => s.setBreadth(s.breadth), upper: s => s.setUpperLayers(s.upperLayers), query: s => s.nextQuery(), start: s => s };
  for (const seed of seeds(8)) for (const p of settings()) {
    const states = Object.values(acts).map(act => { const s = create({ ...p, seed }); act(s); return s; });
    if (p.vectors > LIMITS.minVectors) { const s = create({ ...p, vectors: p.vectors - LIMITS.batch, seed }); s.addVectors(); states.push(s); }
    const twice = create({ ...p, seed }); twice.nextQuery(); twice.nextQuery(); twice.nextQuery(); states.push(twice);
    for (const s of states) {
      const { strong, rest } = describe(s), where = `${seed} ${JSON.stringify(p)} ${s.last?.kind}: ${strong} ${rest}`;
      assert.deepEqual(numbers(strong), leadOf(s), where);
      assert.deepEqual(numbers(rest), factsOf(s), where);
      if (s.last?.kind === 'query') assert.equal(s.last.query, s === twice ? 4 : 2);
      checkRows(s);
    }
  }
  // more queries at the start settings, so the sweep meets rows where nothing new was checked
  for (const seed of seeds(300)) {
    const s = create({ seed });
    for (let i = 0; i < 10; i++, s.nextQuery()) checkRows(s);
  }
  assert.ok(noneRows > 0, 'the sweep met a row where nothing new was checked');
});

test('headline is the mean recall over the 20 averaged queries at a preset\'s start state', () => {
  for (const seed of seeds(20)) {
    const recall = headline(seed);
    assert.ok(Math.abs(recall * K - create({ seed }).average().hits) <= 0.05 + 1e-9, seed);
    assert.ok(Math.abs(headline(seed, { breadth: 16 }) * K - create({ seed, breadth: 16 }).average().hits) <= 0.05 + 1e-9, seed);
    const hits = recall * LIMITS.queries * K;
    assert.ok(Math.abs(hits - Math.round(hits)) < 1e-9, 'a whole number of hits over 100 lookups');
  }
  assert.ok(seeds(50).some(seed => headline(seed) !== headline('seed-0')), 'the headline varies with the seed');
});

test('calibration over 1,000 seeds takes seconds and picks a seed in the middle half', async () => {
  const started = Date.now();
  const result = await calibrate('hnsw');
  assert.ok(Date.now() - started < 30000, `calibration took ${Date.now() - started} ms`);
  assert.equal(result.seeds, 1000);
  assert.ok(result.low <= result.value && result.value <= result.high);
  assert.equal(headline(result.seed), result.value);
});

test('the seed is typical', async () => {
  assert.equal(SEED, await chooseSeed('hnsw'));
});

test('each hnsw entry\'s start state is typical', async () => {
  const entries = JSON.parse(fs.readFileSync(new URL('../content/visuals/sandboxes.json', import.meta.url), 'utf8')).filter(e => e.scene === 'hnsw');
  assert.ok(entries.length > 0);
  for (const { id, preset } of entries) {
    const { seed, ...rest } = preset;
    const { low, high } = await calibrate('hnsw', rest);
    const value = headline(seed ?? SEED, rest);
    assert.ok(value >= low && value <= high, `${id}: ${value} is outside [${low}, ${high}]`);
    // an entry carries its own seed only where the scene's is not typical, and then the one the rule picks
    if (seed !== undefined) {
      const shared = headline(SEED, rest);
      assert.ok(shared < low || shared > high, `${id} carries a seed it does not need`);
      assert.equal(seed, await chooseSeed('hnsw', rest), id);
    }
  }
});

test('the start state reads as pinned', () => {
  const s = create();
  assert.deepEqual(s.layerSizes(), [80, 17, 2, 1]);
  assert.equal(s.entry(), 21);
  assert.deepEqual(s.search(), {
    path: [{ layer: 3, id: 21 }, { layer: 2, id: 21 }, { layer: 2, id: 20 }, { layer: 1, id: 20 }, { layer: 0, id: 20 }, { layer: 0, id: 29 }],
    visitedByLayer: [9, 4, 1, 1], visited: 15, found: [29, 20, 68, 16, 32], truth: [29, 20, 68, 16, 32], hits: 5,
  });
  assert.deepEqual(s.average(), { visited: 22.2, hits: 5, totalHits: 99, totalNearest: 100 });
  assert.deepEqual(tallyRows(s).map(r => [r.text, r.fraction]), [
    ['Layer 3: 1 vector, 1 first checked here', 1 / 80],
    ['Layer 2: 2 vectors, 1 first checked here', 1 / 80],
    ['Layer 1: 17 vectors, 4 first checked here', 4 / 80],
    ['Layer 0: 80 vectors, 9 first checked here', 9 / 80],
  ]);
  assert.deepEqual(describe(s), {
    strong: '80 vectors on 4 layers.',
    rest: 'This query checked 15 of the 80 vectors; a full scan checks all 80. It found all 5 true nearest neighbours. Over 20 fixed queries: 22.2 vectors checked on average, and 99 of the 100 true nearest found. Change the breadth or switch off the upper layers, and compare the counts.',
  });
  assert.equal(headline(SEED), 0.99);
});
