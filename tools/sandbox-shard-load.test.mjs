import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { create, describe, tallyRows, note, headline, LIMITS, STRATEGIES, CATEGORY_WEIGHTS, SEED } from './template/sandbox/scenes/shard-load.model.js';
import { hash32, stream, pick } from './template/sandbox/seeded.js';
import { COLORS, ACCENT } from './template/sandbox/kit.js';
import { chooseSeed, calibrate } from './calibrate-sandbox.mjs';

const make = (preset = {}) => create({ strategies: STRATEGIES, ...preset });
const sum = list => list.reduce((a, b) => a + b, 0);
const numbers = text => (text.match(/\d+/g) ?? []).map(Number);
// The share a tally shows for a count: the count as a whole percent of the total, rounded on
// its own, except that a shard holding anything never reads 0%.
const shareText = (count, total) => {
  const whole = Math.round(100 * count / total);
  return whole === 0 && count > 0 ? 'under 1%' : `${whole}%`;
};
const shares = s => s.counts().map(n => Math.round(100 * n / s.total));
const ENTRIES = JSON.parse(fs.readFileSync(new URL('../content/visuals/sandboxes.json', import.meta.url), 'utf8')).filter(e => e.scene === 'shard-load');
// Every state a registered entry's figure can reach, after each control a reader can use there:
// the entry's own keys, every stop of every slider, and every number of requests.
function* reachable() {
  for (const entry of ENTRIES) {
    const start = create(entry.preset);
    yield { s: start, where: `${entry.id} at the start` };
    for (const strategy of start.strategies) for (const shards of LIMITS.shardStops) for (const hotShare of LIMITS.hotStops) for (const split of LIMITS.splitStops) {
      for (let total = LIMITS.startRequests; total <= LIMITS.maxRequests; total += LIMITS.batch) {
        const acts = { strategy: s => s.setStrategy(strategy), shards: s => s.setShards(shards), hot: s => s.setHotShare(hotShare), split: s => s.setSplit(split), send: s => s.send() };
        for (const [kind, act] of Object.entries(acts)) {
          const s = create({ ...entry.preset, strategy, shards, hotShare, split });
          while (s.total < total - (kind === 'send' ? LIMITS.batch : 0)) s.send();
          if (kind === 'send' && total === LIMITS.startRequests) continue;
          if (!act(s)) continue;
          yield { s, where: `${entry.id}: ${strategy} on ${shards}, ${hotShare}% hot, split ${split}, ${s.total} after ${kind}` };
        }
      }
    }
  }
}
const said = s => { const { strong, rest } = describe(s); return `${strong} ${rest}`; };

test('the limits and the category weights are the pinned ones', () => {
  assert.deepEqual(LIMITS, { shardStops: [2, 3, 4, 6, 8], hotStops: [0, 10, 25, 50], splitStops: [1, 2, 4, 8],
    batch: 100, startRequests: 200, maxRequests: 600, keys: 20000 });
  assert.deepEqual(STRATEGIES, ['hash', 'time', 'category', 'none']);
  assert.deepEqual(CATEGORY_WEIGHTS, [40, 20, 12, 10, 8, 5, 3, 2]);
});

test('counts sum to the total for every strategy, shard count, hot share and split', () => {
  for (const strategy of STRATEGIES) for (const shards of LIMITS.shardStops) {
    for (const hotShare of LIMITS.hotStops) for (const split of LIMITS.splitStops) {
      const s = make({ strategy, shards, hotShare, split });
      for (;;) {
        const where = `${strategy} ${shards} ${hotShare} ${split} at ${s.total}`;
        assert.equal(s.counts().length, shards, where);
        assert.equal(sum(s.counts()), s.total, where);
        assert.ok(s.hotCounts().every((n, i) => n <= s.counts()[i]), where);
        assert.equal(s.placements().length, s.total, where);
        assert.equal(sum(s.placements().map(p => p.hot ? 1 : 0)), sum(s.hotCounts()), where);
        const { count, shard, share } = s.busiest();
        assert.equal(count, Math.max(...s.counts()), where);
        assert.equal(s.counts()[shard], count, where);
        assert.equal(share, count / s.total, where);
        if (!s.send()) break;
      }
    }
  }
});

test('the same seed gives the same counts, and reset restores the start', () => {
  const a = make({ seed: 'seed-7' }), b = make({ seed: 'seed-7' }), c = make({ seed: 'seed-8' });
  assert.deepEqual(a.counts(), b.counts());
  assert.notDeepEqual(a.counts(), c.counts());
  const start = { counts: a.counts(), words: describe(a), rows: tallyRows(a), placements: a.placements() };
  a.setStrategy('time'); a.setShards(8); a.setHotShare(50); a.setSplit(1); a.send();
  assert.notDeepEqual(a.counts(), start.counts);
  const before = a.version;
  a.reset();
  assert.ok(a.version > before);
  assert.deepEqual({ strategy: a.strategy, shards: a.shards, hotShare: a.hotShare, split: a.split, total: a.total },
    { strategy: 'hash', shards: 4, hotShare: 25, split: 1, total: 200 });
  assert.deepEqual(a.counts(), start.counts);
  assert.deepEqual(describe(a), start.words);
  assert.deepEqual(tallyRows(a), start.rows);
  assert.deepEqual(a.placements(), start.placements);
});

test('changing a knob re-routes the same requests', () => {
  const s = make();
  const before = s.placements();
  s.setShards(8);
  const after = s.placements();
  assert.equal(after.length, before.length);
  assert.deepEqual(after.map(p => p.id), before.map(p => p.id));
  assert.deepEqual(after.map(p => p.hot), before.map(p => p.hot));
  s.setShards(4);
  assert.deepEqual(s.placements(), before);
  s.setHotShare(50);
  assert.ok(s.placements().filter(p => p.hot).length > before.filter(p => p.hot).length);
});

test('create({}) and create() are the same', () => {
  const a = create(), b = create({});
  assert.deepEqual(a.counts(), b.counts());
  assert.deepEqual(describe(a), describe(b));
  assert.equal(a.seed, SEED);
});

test('hash puts an ordinary request on hash32(key) and a hot one on its sub-key', () => {
  // The model's request list, drawn the way the brief pins it: the hot category, then key, category and roll per request.
  const requests = seed => {
    const next = stream(seed);
    pick(next, CATEGORY_WEIGHTS);
    return Array.from({ length: LIMITS.maxRequests }, () => ({ key: Math.floor(next() * LIMITS.keys), category: pick(next, CATEGORY_WEIGHTS), roll: next() }));
  };
  for (const seed of [SEED, 'seed-9']) for (const shards of LIMITS.shardStops) {
    const list = requests(seed);
    const s = make({ shards, hotShare: 25, split: 1, seed });
    s.placements().forEach((p, i) => {
      assert.equal(p.hot, list[i].roll < 0.25, `${seed} ${i}`);
      assert.equal(p.shard, (p.hot ? hash32('hot') : hash32(`key-${list[i].key}`)) % shards, `${seed} ${shards} ${i}`);
    });
  }
  const split = make({ hotShare: 25, split: 4 });
  const hot = split.placements().filter(p => p.hot);
  assert.ok(hot.length > 8);
  hot.forEach((p, turn) => assert.equal(p.shard, hash32(`hot-${turn % 4}`) % 4));
});

test('time order sends everything to the last shard; no key spreads within one request of even', () => {
  for (const shards of LIMITS.shardStops) for (const hotShare of LIMITS.hotStops) {
    const time = make({ strategy: 'time', shards, hotShare });
    for (;;) {
      assert.deepEqual(time.counts(), [...Array(shards - 1).fill(0), time.total]);
      assert.ok(time.placements().every(p => p.shard === shards - 1));
      if (!time.send()) break;
    }
    const none = make({ strategy: 'none', shards, hotShare });
    for (;;) {
      const counts = none.counts();
      assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, `${shards} ${none.total}`);
      none.placements().forEach((p, i) => assert.equal(p.shard, i % shards));
      if (!none.send()) break;
    }
  }
});

test('category sends a request to its category modulo the shard count, a hot one to one drawn category', () => {
  const s = make({ strategy: 'category', hotShare: 50 });
  const hot = new Set(s.placements().filter(p => p.hot).map(p => p.shard));
  assert.equal(hot.size, 1);
  assert.ok(s.placements().filter(p => !p.hot).some(p => p.shard !== [...hot][0]));
  // the drawn category is typical of the seed, not fixed to the largest: it varies across seeds
  const drawn = new Set(Array.from({ length: 40 }, (_, i) =>
    make({ strategy: 'category', hotShare: 50, shards: 8, seed: `seed-${i}` }).placements().find(p => p.hot).shard));
  assert.ok(drawn.size > 1, 'the hot category never changes with the seed');
});

test('more shards do not cool a hot key', () => {
  for (const strategy of ['hash', 'time', 'category']) for (const shards of LIMITS.shardStops) {
    const s = make({ strategy, shards, hotShare: 50, split: 1 });
    assert.equal(s.hotCounts().filter(n => n > 0).length, 1, `${strategy} ${shards}`);
    assert.ok(sum(s.hotCounts()) > 0);
  }
});

test('splitting the hot key divides it across at most k shards, and fanout reports the distinct shards', () => {
  for (const shards of LIMITS.shardStops) for (const split of LIMITS.splitStops) {
    const s = make({ shards, split, hotShare: 50 });
    const distinct = new Set(Array.from({ length: split }, (_, j) => hash32(split === 1 ? 'hot' : `hot-${j}`) % shards));
    assert.deepEqual(s.fanout(), { subKeys: split, shards: distinct.size }, `${shards} ${split}`);
    assert.equal(s.hotCounts().filter(n => n > 0).length, distinct.size, `${shards} ${split}`);
    assert.ok(s.fanout().shards <= Math.min(split, shards));
  }
  const collides = [];
  for (const shards of LIMITS.shardStops) for (const split of LIMITS.splitStops) {
    if (make({ shards, split }).fanout().shards < split) collides.push([shards, split]);
  }
  assert.ok(collides.length > 0, 'no shard count and split makes two sub-keys share a shard');
  const [shards, split] = collides[0];
  const s = make({ shards, split, hotShare: 50 });
  assert.ok(s.fanout().shards < split);
  assert.equal(s.setSplit(split).kind, 'split');
});

test('split applies only under hash; elsewhere fanout is one and setSplit is refused', () => {
  for (const strategy of ['time', 'category', 'none']) {
    const s = make({ strategy, split: 4 });
    assert.deepEqual(s.fanout(), { subKeys: 1, shards: 1 });
    const version = s.version, counts = s.counts();
    assert.equal(s.setSplit(2), null);
    assert.equal(s.version, version);
    assert.deepEqual(s.counts(), counts);
  }
  const s = make({ split: 4 });
  s.setStrategy('time'); s.setStrategy('hash');
  assert.equal(s.split, 4);
  assert.throws(() => s.setSplit(3), RangeError);
});

test('limits: send returns null at 600 and changes nothing; out-of-range presets throw RangeError', () => {
  const s = make();
  const totals = [];
  for (let r = s.send(); r; r = s.send()) totals.push(r.total);
  assert.deepEqual(totals, [300, 400, 500, 600]);
  const { version, last, counts } = { version: s.version, last: s.last, counts: s.counts() };
  assert.equal(s.send(), null);
  assert.deepEqual({ version: s.version, last: s.last, counts: s.counts(), total: s.total }, { version, last, counts, total: 600 });
  for (const bad of [{ shards: 5 }, { shards: 1 }, { hotShare: 30 }, { split: 3 }, { strategy: 'range' },
    { strategies: ['hash', 'range'] }, { strategies: ['time'] }, { bogus: 1 }]) {
    assert.throws(() => create(bad), RangeError, JSON.stringify(bad));
  }
  for (const bad of [{ strategies: 'hash' }, { strategies: null }, { strategies: 3 }, { strategies: [] }]) {
    assert.throws(() => create(bad), error => error instanceof RangeError && /strategies/.test(error.message), JSON.stringify(bad));
  }
  for (const bad of [null, 'hash', 3, []]) assert.throws(() => create(bad), error => error instanceof RangeError && /preset/.test(error.message));
  assert.throws(() => create({ colour: 'red' }), error => error instanceof RangeError && /colour/.test(error.message));
  for (const call of [s => s.setShards(5), s => s.setHotShare(30), s => s.setSplit(3), s => s.setStrategy('range')]) {
    assert.throws(() => call(make()), RangeError);
  }
  assert.throws(() => make({ strategies: ['hash', 'time'] }).setStrategy('category'), RangeError);
});

test('every change raises the version and is the last action', () => {
  const s = make();
  const kinds = [];
  for (const act of [s => s.setStrategy('time'), s => s.setShards(6), s => s.setHotShare(10), s => s.setStrategy('hash'),
    s => s.setSplit(2), s => s.send(), s => s.reset()]) {
    const version = s.version;
    act(s);
    assert.ok(s.version > version);
    kinds.push(s.last.kind);
  }
  assert.deepEqual(kinds, ['strategy', 'shards', 'hot', 'strategy', 'split', 'send', 'reset']);
});

test('sentences: hot share 0 never mentions a hot key; singulars are right at 1 sub-key and 1 shard; the unit and item words follow the preset', () => {
  for (const strategy of STRATEGIES) {
    const s = make({ strategy, hotShare: 0 });
    const acts = [s => s.reset(), s => s.setStrategy(strategy), s => s.setShards(3), s => s.setHotShare(0), s => s.setSplit(2), s => s.send()];
    for (const act of acts) {
      act(s);
      const { strong, rest } = describe(s);
      assert.doesNotMatch(`${strong} ${rest}`, /hot|sub-key/i, `${strategy} ${s.last.kind}`);
    }
  }
  const one = make({ hotShare: 25, split: 1 });
  one.setSplit(1);
  assert.match(describe(one).strong, /^1 sub-key\b/);
  assert.match(describe(one).rest, /\b1 shard\b/);
  assert.doesNotMatch(describe(one).rest, /1 shards|1 sub-keys/);
  const two = make({ hotShare: 25 });
  two.setSplit(2);
  assert.match(describe(two).strong, /^2 sub-keys\b/);
  const words = make({ unit: 'partition', item: 'record', hotShare: 25 });
  assert.match(describe(words).strong, /^200 records on 4 partitions\./);
  assert.match(describe(words).rest, /Partition \d is busiest/);
  words.setSplit(1);
  assert.match(describe(words).rest, /\b1 partition\b/);
  words.send();
  assert.match(describe(words).strong, /^100 more records, 300 in all\./);
  assert.deepEqual(tallyRows(words).map(r => r.text.split(' ')[0]), [...Array(4).fill('Partition'), 'The']);
  const [shardRows, hotRow] = [tallyRows(words).slice(0, 4), tallyRows(words)[4]];
  assert.ok(shardRows.every(r => /^Partition \d holds \d+ of 300 records, \d+%$/.test(r.text)));
  assert.match(hotRow.text, /^The hot key: \d+ of 300 records, on (Partition \d|Partitions [\d, ]+ and \d|all 4 partitions)$/);
  assert.doesNotMatch(JSON.stringify([describe(words), tallyRows(words)]), /shard|request/i);
});

test('a shard with one request still reads in the total\'s noun', () => {
  let found = null;
  for (const shards of LIMITS.shardStops) for (const strategy of STRATEGIES) for (const hotShare of LIMITS.hotStops) {
    const s = make({ strategy, shards, hotShare });
    s.counts().forEach((n, i) => { if (n === 1) found ??= { s, i }; });
  }
  assert.ok(found, 'no state leaves a shard with one request');
  assert.equal(tallyRows(found.s)[found.i].text, `Shard ${found.i + 1} holds 1 of 200 requests, 1%`);
});

test('each strategy\'s sentences are true of it, with and without a hot key', () => {
  const said = (strategy, hotShare, act) => {
    const s = make({ strategy, hotShare, unit: 'partition', item: 'record' });
    act(s);
    const { strong, rest } = describe(s);
    return `${strong} ${rest}`;
  };
  for (const hotShare of LIMITS.hotStops) {
    const none = [said('none', hotShare, s => s.setHotShare(hotShare)), said('none', hotShare, s => s.setStrategy('none'))].join(' ');
    assert.match(none, /With no key, records are spread evenly over the partitions/);
    assert.doesNotMatch(none, /ordinary key|ignores/);
    const time = [said('time', hotShare, s => s.setHotShare(hotShare)), said('time', hotShare, s => s.setStrategy('time'))].join(' ');
    assert.match(time, /newest partition/);
    assert.doesNotMatch(time, /ordinary key|ignores|spread/);
    const hash = said('hash', hotShare, s => s.setStrategy('hash'));
    assert.match(hash, hotShare ? /The other ids are hashed, so those records spread/ : /Each id is hashed, so records spread/);
  }
  assert.match(said('none', 25, s => s.setStrategy('none')), /spread evenly over the partitions in total, regardless of what each one is for\./);
  assert.doesNotMatch(said('none', 0, s => s.setStrategy('none')), /in total|regardless/);
  assert.match(said('hash', 25, s => s.setStrategy('hash')), /The hot key stays on one partition/);
  assert.match(said('time', 25, s => s.setHotShare(25)), /hot key or not/);
});

// With no key the whole stream is balanced, but one key's items fall wherever their turn comes. The
// review's case: 6 partitions and 10% hot traffic put the hot key's 20 records on 7, 2, 0, 3, 2 and 6.
test('with no key, no sentence says the hot key is spread evenly, or that anything arrived out of order', () => {
  const s = make({ strategy: 'hash', strategies: ['hash', 'none'], hotShare: 50, unit: 'partition', item: 'record' });
  s.setStrategy('none'); s.setShards(6); s.setHotShare(10);
  assert.deepEqual(s.hotCounts(), [7, 2, 0, 3, 2, 6]);
  assert.deepEqual(s.counts(), [34, 34, 33, 33, 33, 33]);
  for (const shards of LIMITS.shardStops) for (const hotShare of LIMITS.hotStops) {
    const t = make({ strategy: 'none', shards, hotShare, unit: 'partition', item: 'record' });
    for (const act of [t => t.reset(), t => t.setStrategy('none'), t => t.setShards(shards), t => t.setHotShare(hotShare), t => t.send(), t => t.send()]) {
      act(t);
      const text = `${describe(t).strong} ${describe(t).rest}`, where = `${shards} ${hotShare} ${t.last?.kind}`;
      assert.doesNotMatch(text, /even those|arrive/, where);
      // "Evenly" is said of the whole stream, and the whole stream is even: no two partitions differ by more than one.
      if (/spread evenly/.test(text)) assert.ok(Math.max(...t.counts()) - Math.min(...t.counts()) <= 1, where);
      if (hotShare && /spread evenly/.test(text)) assert.match(text, /in total, regardless of what each one is for/, where);
    }
  }
});

test('with no key, the status says that one key\'s items lose their guaranteed order, and only when they are spread', () => {
  // Which shards each key's requests reached, from the request list as the brief pins it.
  const spreadKeys = s => {
    const next = stream(s.seed ?? SEED);
    pick(next, CATEGORY_WEIGHTS);
    const keys = Array.from({ length: LIMITS.maxRequests }, () => { const key = Math.floor(next() * LIMITS.keys); pick(next, CATEGORY_WEIGHTS); next(); return key; });
    const where = new Map();
    for (const p of s.placements()) {
      const key = p.hot ? 'hot' : keys[p.id];
      where.set(key, (where.get(key) ?? new Set()).add(p.shard));
    }
    return { hot: where.get('hot')?.size ?? 0, any: [...where.values()].some(set => set.size > 1) };
  };
  const hotLine = 'Records for the hot key land on more than one partition, so their order is no longer guaranteed.';
  const keyLine = 'Records that share a key land on different partitions, so their order is no longer guaranteed.';
  const acts = [s => s.reset(), s => s.setStrategy('none'), s => s.setShards(s.shards), s => s.setHotShare(s.hotShare), s => s.send()];
  for (const shards of LIMITS.shardStops) for (const hotShare of LIMITS.hotStops) {
    const s = make({ strategy: 'none', shards, hotShare, unit: 'partition', item: 'record' });
    for (const act of acts) {
      act(s);
      const text = `${describe(s).strong} ${describe(s).rest}`, where = `${shards} ${hotShare} ${s.last?.kind}`;
      const spread = spreadKeys(s);
      if (hotShare) {
        assert.ok(spread.hot > 1, `the hot key is on one partition at ${where}`);
        assert.ok(text.includes(hotLine), `${where}: ${text}`);
        assert.ok(!text.includes(keyLine), where);
      } else {
        assert.equal(text.includes(keyLine), spread.any, `${where}: ${text}`);
      }
      assert.equal(text.split('order is no longer guaranteed').length, spread.any || hotShare ? 2 : 1, `said at most once at ${where}`);
    }
  }
  // The words follow the preset, and no other strategy says it.
  const plain = make({ strategy: 'none' });
  plain.setStrategy('none');
  assert.match(describe(plain).rest, /Requests for the hot key land on more than one shard, so their order is no longer guaranteed\./);
  for (const strategy of ['hash', 'time', 'category']) for (const hotShare of LIMITS.hotStops) {
    const s = make({ strategy, hotShare });
    for (const act of [s => s.reset(), s => s.setStrategy(strategy), s => s.setHotShare(hotShare), s => s.send()]) {
      act(s);
      assert.doesNotMatch(`${describe(s).strong} ${describe(s).rest}`, /in order|order is/, `${strategy} ${hotShare}`);
    }
  }
});

test('the sentence follows the last action, even when the counts do not change', () => {
  const s = make({ strategy: 'time' });
  const seen = new Set();
  for (const hot of [10, 25, 50]) { s.setHotShare(hot); seen.add(JSON.stringify(describe(s))); }
  assert.equal(seen.size, 3);
});

// The numbers the status gives for the fullest shard: its number, count, the total and the
// share the tally shows, or, when shards tie, their numbers and the count each holds.
const tiedOnes = s => s.counts().flatMap((n, i) => n === Math.max(...s.counts()) ? [i + 1] : []);
const busiestNumbers = s => {
  const tied = tiedOnes(s), { count } = s.busiest();
  if (tied.length === 1) return [tied[0], count, s.total, shares(s)[tied[0] - 1]];
  return tied.length === s.shards ? [count, s.total] : [...tied, count, s.total];
};
const strategyNumbers = s => {
  const tied = tiedOnes(s);
  return tied.length === 1 ? [shares(s)[tied[0] - 1]] : busiestNumbers(s);
};

test('every number in describe and tallyRows equals the model\'s own', () => {
  for (const strategy of STRATEGIES) for (const shards of LIMITS.shardStops) {
    for (const hotShare of LIMITS.hotStops) for (const split of LIMITS.splitStops) {
      const s = make({ strategy, shards, hotShare, split });
      const busy = () => busiestNumbers(s);
      const all = tallyRows(s), rows = all.slice(0, shards);
      assert.equal(all.length, shards + (s.hotCounts().some(Boolean) ? 1 : 0));
      rows.forEach((row, i) => {
        assert.deepEqual(numbers(row.text), [i + 1, s.counts()[i], s.total, ...numbers(shareText(s.counts()[i], s.total))], row.text);
        assert.equal(row.color, COLORS[0]);
        assert.equal(row.fraction, s.counts()[i] / s.total, 'a bar is its share of the total, like the percentage beside it');
        assert.ok(row.id);
      });
      assert.equal(new Set(all.map(r => r.id)).size, all.length);
      s.reset();
      assert.deepEqual(numbers(describe(s).strong), [s.total, shards]);
      const split_ = () => s.strategy === 'hash' && s.hotShare && s.split > 1 ? [s.fanout().shards] : [];
      assert.deepEqual(numbers(describe(s).rest), [...split_(), ...busy()]);
      s.setStrategy(strategy);
      assert.deepEqual(numbers(describe(s).strong), strategyNumbers(s));
      assert.deepEqual(numbers(describe(s).rest), split_());
      s.setShards(shards);
      assert.deepEqual(numbers(describe(s).strong), [shards]);
      s.setHotShare(hotShare);
      assert.deepEqual(numbers(describe(s).strong), hotShare ? [sum(s.placements().map(p => p.hot ? 1 : 0)), s.total] : []);
      if (hotShare) assert.equal(numbers(describe(s).strong)[0], sum(s.hotCounts()));
      assert.deepEqual(numbers(describe(s).rest), [...split_(), ...busy()]);
      if (strategy === 'hash') {
        s.setSplit(split);
        assert.deepEqual(numbers(describe(s).strong), hotShare ? [split] : []);
        const rest = numbers(describe(s).rest);
        assert.deepEqual(rest, hotShare ? [s.fanout().shards, ...busy()] : busy());
      }
      const sent = s.send();
      assert.deepEqual(numbers(describe(s).strong), [sent.added, s.total]);
      assert.deepEqual(numbers(describe(s).rest), [...split_(), ...busy()]);
      assert.equal(sent.added, LIMITS.batch);
    }
  }
});

test('headline is the busiest share at a preset\'s start state, the default one without a preset', () => {
  assert.equal(headline('seed-3'), create({ seed: 'seed-3' }).busiest().share);
  const preset = { strategy: 'category', hotShare: 0, strategies: ['category', 'hash'] };
  assert.equal(headline('seed-1', preset), create({ ...preset, seed: 'seed-1' }).busiest().share);
  assert.notEqual(headline('seed-1', preset), headline('seed-1'), 'the preset changes the start state');
});

test('a hashed key with no hot key fills the shards about evenly, and more requests even it out', () => {
  const s = make({ hotShare: 0 });
  const spread = () => Math.max(...s.counts()) / s.total - 1 / s.shards;
  const start = spread();
  while (s.send());
  assert.ok(spread() < start, `${spread()} at 600, ${start} at 200`);
  assert.ok(spread() < 0.03, `the busiest shard is ${spread()} above even at 600`);
  // the id pool itself is even: every shard gets close to a quarter of the ids
  const ids = Array(4).fill(0);
  for (let k = 0; k < LIMITS.keys; k++) ids[hash32(`key-${k}`) % 4]++;
  assert.ok(ids.every(n => Math.abs(n / LIMITS.keys - 0.25) < 0.01), ids.join(', '));
});

test('each shard-load entry\'s start state is typical', async () => {
  const entries = JSON.parse(fs.readFileSync(new URL('../content/visuals/sandboxes.json', import.meta.url), 'utf8')).filter(e => e.scene === 'shard-load');
  assert.ok(entries.length > 0);
  for (const { id, preset } of entries) {
    const { seed, ...rest } = preset;
    const { low, high } = await calibrate('shard-load', rest);
    const value = headline(seed ?? SEED, rest);
    assert.ok(value >= low && value <= high, `${id}: ${value} is outside [${low}, ${high}]`);
    // an entry carries its own seed only where the scene's is not typical, and then the one the rule picks
    if (seed !== undefined) {
      const shared = headline(SEED, rest);
      assert.ok(shared < low || shared > high, `${id} carries a seed it does not need`);
      assert.equal(seed, await chooseSeed('shard-load', rest), id);
    }
  }
});

test('calibrate names the middle half and the seed it picked, and refuses an unknown scene', async () => {
  const result = await calibrate('shard-load');
  assert.equal(result.seeds, 1000);
  assert.ok(result.low <= result.value && result.value <= result.high);
  assert.match(result.seed, /^seed-\d+$/);
  const values = Array.from({ length: 1000 }, (_, i) => headline(`seed-${i}`));
  assert.equal(values[Number(result.seed.slice(5))], result.value);
  assert.ok(values.slice(0, Number(result.seed.slice(5))).every(v => v < result.low || v > result.high), 'a lower seed is also typical');
  await assert.rejects(calibrate('no-such-scene'), /no-such-scene/);
  await assert.rejects(calibrate('../seeded'), /unknown scene/);
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./calibrate-sandbox.mjs', import.meta.url)), 'no-such-scene'], { encoding: 'utf8' });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /no-such-scene/);
  const ok = spawnSync(process.execPath, [fileURLToPath(new URL('./calibrate-sandbox.mjs', import.meta.url)), 'shard-load'], { encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, new RegExp(`seed: ${result.seed}\\b`));
});

test('calibrate measures a scene and preset once, and hands out a copy of the same result', async () => {
  const preset = { shards: 6, hotShare: 10 };
  const timed = async () => { const at = performance.now(); return [await calibrate('shard-load', { ...preset }), performance.now() - at]; };
  const [first, measuring] = await timed(), [again, remembering] = await timed();
  assert.ok(remembering < measuring / 10, `the second calibration took ${remembering} ms against ${measuring} ms: it was measured again`);
  assert.deepEqual(again, first);
  again.seed = 'changed';
  assert.deepEqual(await calibrate('shard-load', preset), first, 'a caller changed the remembered result');
  assert.notDeepEqual(await calibrate('shard-load', { shards: 6, hotShare: 25 }), first, 'a different preset is a different start state');
  // The remembered result is the one the rule gives: the same seeds measured from scratch.
  const values = Array.from({ length: 1000 }, (_, i) => headline(`seed-${i}`, preset));
  assert.equal(values[Number(first.seed.slice(5))], first.value);
});

test('the hot key has its own tally row, saying how many requests it has and which shards hold them', () => {
  const list = ns => ns.length === 1 ? `${ns[0]}` : `${ns.slice(0, -1).join(', ')} and ${ns.at(-1)}`;
  const where = (s, hot) => {
    const on = hot.flatMap((n, i) => n ? [i + 1] : []);
    if (on.length === s.shards) return s.shards === 2 ? 'both shards' : `all ${s.shards} shards`;
    return `${on.length === 1 ? 'Shard' : 'Shards'} ${list(on)}`;
  };
  const seen = new Set();
  for (const strategy of STRATEGIES) for (const shards of LIMITS.shardStops) {
    for (const hotShare of LIMITS.hotStops) for (const split of LIMITS.splitStops) {
      const s = make({ strategy, shards, hotShare, split });
      for (let round = 0; round < 2; round++) {
        const hot = s.hotCounts(), total = hot.reduce((a, b) => a + b, 0), rows = tallyRows(s);
        rows.slice(0, shards).forEach((row, i) => {
          assert.doesNotMatch(row.text, /hot/, row.text);
          assert.equal(row.fraction, s.counts()[i] / s.total, `${row.text}: every bar is on one scale, a share of the total`);
        });
        if (hotShare === 0) assert.equal(total, 0);
        if (total === 0) assert.equal(rows.length, shards, 'a hot-key row with no hot requests');
        else {
          assert.equal(rows.length, shards + 1);
          const row = rows.at(-1), named = where(s, hot);
          assert.deepEqual({ id: row.id, color: row.color }, { id: 'hot', color: ACCENT });
          assert.equal(row.text, `The hot key: ${total} of ${s.total} requests, on ${named}`);
          assert.equal(row.fraction, total / s.total);
          seen.add(named.split(' ')[0]);
        }
        s.send();
      }
    }
  }
  assert.deepEqual([...seen].sort(), ['Shard', 'Shards', 'all', 'both'], 'the sweep missed a way of naming where the hot key is');
});

test('the seed is typical', async () => {
  assert.equal(SEED, await chooseSeed('shard-load'));
});

test('the start state reads as pinned', () => {
  assert.deepEqual(tallyRows(create()).map(r => r.text), [
    'Shard 1 holds 33 of 200 requests, 17%',
    'Shard 2 holds 36 of 200 requests, 18%',
    'Shard 3 holds 89 of 200 requests, 45%',
    'Shard 4 holds 42 of 200 requests, 21%',
    'The hot key: 55 of 200 requests, on Shard 3',
  ]);
  assert.deepEqual(describe(create()), {
    strong: '200 requests on 4 shards.',
    rest: 'The hot key stays on one shard. Shard 3 is busiest with 89 of 200, 45%. Change the key and watch the stacks.',
  });
});

test('each share is its own count rounded, never 0% for a shard that holds any, and the sentences say the same', () => {
  let states = 0, under = 0;
  for (const { s, where } of reachable()) {
    states++;
    const counts = s.counts(), rows = tallyRows(s).slice(0, s.shards);
    const shown = rows.map(r => r.text.match(/, (under 1%|\d+%)$/)?.[1]);
    rows.forEach((row, i) => {
      assert.equal(shown[i], shareText(counts[i], s.total), `${where}: ${row.text}`);
      if (counts[i] > 0) assert.notEqual(shown[i], '0%', `${where}: ${row.text}`);
      assert.equal(row.fraction, counts[i] / s.total, where);
    });
    counts.forEach((n, i) => counts.forEach((m, j) => { if (n === m) assert.equal(shown[i], shown[j], `${where}: ${counts.join('/')} shows ${shown.join(' ')}`); }));
    if (shown.includes('under 1%')) under++;
    const text = said(s), all = [...text.matchAll(/(under 1|\d+)%/g)].length;
    let checked = 0;
    for (const m of text.matchAll(/(Shard|Partition) (\d) is busiest with \d+ of \d+, (under 1%|\d+%)/g)) { checked++; assert.equal(m[3], shown[m[2] - 1], `${where}: ${text}`); }
    for (const m of text.matchAll(/the busiest (shard|partition) takes (under 1%|\d+%)/g)) { checked++; assert.equal(m[2], shown[s.busiest().shard], `${where}: ${text}`); }
    assert.equal(checked, all, `${where}: a percentage in "${text}" is not one the test knows`);
  }
  assert.ok(states > 10000, `only ${states} states`);
  console.log(`# ${under} of ${states} reachable states show a shard under 1%`);
  // No registered figure reaches a share that rounds to nothing, so the words for one are
  // checked on a state built for it: one request of 600 on a shard.
  const few = { counts: () => [1, 199, 200, 200], hotCounts: () => [0, 0, 0, 0], total: 600, shards: 4, unit: 'shard', item: 'request' };
  assert.deepEqual(tallyRows(few).map(r => r.text), ['Shard 1 holds 1 of 600 requests, under 1%', 'Shard 2 holds 199 of 600 requests, 33%',
    'Shard 3 holds 200 of 600 requests, 33%', 'Shard 4 holds 200 of 600 requests, 33%']);
  assert.equal(tallyRows(few)[0].fraction, 1 / 600, 'the bar keeps the true fraction');
});

test('no sentence calls one shard busiest when others hold as many', () => {
  const seen = new Set();
  for (const { s, where } of reachable()) {
    const counts = s.counts(), most = Math.max(...counts), tied = counts.flatMap((n, i) => n === most ? [i + 1] : []);
    const text = said(s), Unit = s.unit[0].toUpperCase() + s.unit.slice(1);
    if (tied.length === 1) {
      if (/busiest/.test(text)) seen.add('one');
      continue;
    }
    assert.doesNotMatch(text, /busiest/, `${where}: ${text}`);
    const list = tied.length === 2 ? tied.join(' and ') : `${tied.slice(0, -1).join(', ')} and ${tied.at(-1)}`;
    const line = tied.length === s.shards
      ? `${s.shards === 2 ? `Both ${s.unit}s hold` : `Every ${s.unit} holds`} ${most} of ${s.total}`
      : `${Unit}s ${list} tie for the most, with ${most} of ${s.total} each`;
    if (s.last?.kind === 'strategy') assert.equal(describe(s).strong, `${s.labels[s.strategy]}: ${line[0].toLowerCase()}${line.slice(1)}.`, where);
    else assert.ok(text.includes(`${line}.`), `${where}: ${text}`);
    seen.add(tied.length === s.shards ? (s.shards === 2 ? 'both' : 'every') : 'some');
  }
  // On the Kafka figure, one click on "No key" leaves four equal stacks.
  const kafka = create(ENTRIES.find(e => e.id === 'shard-load-kafka').preset);
  kafka.setStrategy('none');
  assert.equal(describe(kafka).strong, 'No key: every partition holds 50 of 200.');
  assert.deepEqual([...seen].sort(), ['both', 'every', 'one', 'some'], 'the sweep missed a kind of tie');
});

test('the opening prompt names only controls the figure shows, and the poster drops it', () => {
  for (const entry of ENTRIES) {
    const s = create(entry.preset), prompt = describe(s).rest.split(/(?<=\.) /).at(-1);
    const offersKeys = s.strategies.length > 1, canSplit = s.strategy === 'hash' && s.hotShare > 0;
    assert.match(prompt, /watch the stacks\.$/, entry.id);
    assert.equal(/\bkey and\b|Change the key/.test(prompt), offersKeys, `${entry.id}: "${prompt}"`);
    if (/split/.test(prompt)) assert.ok(canSplit && s.strategies.includes('hash'), `${entry.id}: "${prompt}" offers a split the figure has not enabled`);
    if (!offersKeys) assert.match(prompt, /hot key's share|one key hot/, `${entry.id}: "${prompt}" names no control the figure has`);
  }
  assert.equal(describe(create(ENTRIES.find(e => e.id === 'shard-load-scaling-writes-hot').preset)).rest,
    'The hot key stays on one shard. Shard 3 is busiest with 129 of 200, 65%. Change the hot key\'s share, or split it, and watch the stacks.');
  for (const preset of [{ strategies: ['hash'], hotShare: 0 }, { strategies: ['category'], strategy: 'category' }, { strategies: ['time'], strategy: 'time', hotShare: 0 }]) {
    const prompt = describe(create(preset)).rest.split(/(?<=\.) /).at(-1);
    assert.doesNotMatch(prompt, /split|Change the key/, `${JSON.stringify(preset)}: "${prompt}"`);
  }
});

test('the hot key under a category key is said to stay with its category', () => {
  for (const unit of ['shard', 'partition']) {
    const s = make({ strategy: 'category', hotShare: 25, unit });
    s.setShards(4);
    assert.match(describe(s).rest, new RegExp(`^The hot key stays with its category, on one ${unit}\\. `));
    assert.doesNotMatch(said(s), /hot category/);
  }
});

test('the note says when a key can be split, wherever the figure shows the split', () => {
  const sentence = s => note(s).split(/(?<=\.) /).find(x => /split/.test(x));
  for (const entry of ENTRIES) {
    const s = create(entry.preset), Unit = s.unit;
    assert.ok(s.strategies.includes('hash'), `${entry.id} shows the split`);
    const expected = s.strategies.length === 1 ? 'Only a hot key can be split'
      : `Only a hot key under “${s.labels.hash}” can be split`;
    assert.equal(sentence(s), `${expected}, into sub-keys placed by a real hash, so two can land on the same ${Unit}.`, entry.id);
    // True of the figure: the split works exactly when the key is hashed and hot.
    for (const strategy of s.strategies) for (const hotShare of LIMITS.hotStops) {
      const t = create({ ...entry.preset, strategy, hotShare });
      assert.equal(t.setSplit(2) !== null && t.hotShare > 0, strategy === 'hash' && hotShare > 0);
    }
  }
  assert.equal(sentence(create({ strategies: ['category'], strategy: 'category' })), undefined, 'a figure without the split says nothing of it');
  assert.equal(note(create(ENTRIES.find(e => e.id === 'shard-load-kafka').preset)),
    'A made-up sample of records. Only a hot key under “Ad id as the key” can be split, into sub-keys placed by a real hash, so two can land on the same partition. Yellow coins are records for the hot key.');
});
