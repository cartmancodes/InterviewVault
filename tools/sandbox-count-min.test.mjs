import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { create, describe, tallyRows, headline, LIMITS, SEED, SCALE_STEPS } from './template/sandbox/scenes/count-min.model.js';
import { hash32, stream, pick } from './template/sandbox/seeded.js';
import { COLORS, ACCENT } from './template/sandbox/kit.js';
import { chooseSeed, calibrate } from './calibrate-sandbox.mjs';

const VIDEOS = { width: 16, depth: 4, events: 400, noun: 'video' };
const sum = list => list.reduce((a, b) => a + b, 0);
const numbers = text => (text.match(/\d+/g) ?? []).map(Number);
const said = s => { const { strong, rest } = describe(s); return `${strong} ${rest}`; };
// Every width, depth and event count the model can reach, with the state at each.
function* states(preset = {}) {
  for (const width of LIMITS.widthStops) for (const depth of LIMITS.depthStops) {
    const s = create({ ...preset, width, depth });
    for (;;) { yield s; if (!s.count()) break; }
  }
}
const copy = s => create({ width: s.width, depth: s.depth, events: s.events, noun: s.noun, seed: s.seed });
const PRESETS = [{}, VIDEOS];
// The stream as the brief pins it: one weighted draw per event.
const draws = seed => {
  const next = stream(seed), weights = Array.from({ length: LIMITS.items }, (_, i) => 1 / (i + 1));
  return Array.from({ length: LIMITS.maxEvents }, () => pick(next, weights));
};

test('the limits are the pinned ones', () => {
  assert.deepEqual(LIMITS, { widthStops: [4, 8, 16, 32, 64], depthStops: [1, 2, 3, 4, 5], batch: 200, maxEvents: 2000, items: 100, top: 5 });
});

test('no estimate is ever below the true count', () => {
  for (const s of states()) {
    for (let id = 0; id < LIMITS.items; id++) {
      assert.ok(s.estimate(id) >= s.trueCount(id), `${s.width} ${s.depth} ${s.events} item ${id}`);
    }
    s.top().forEach(t => assert.ok(t.over >= 0 && t.over === t.estimate - t.count));
  }
});

test("every row's counters sum to the events counted", () => {
  for (const s of states()) {
    const cells = s.cells();
    assert.equal(cells.length, s.depth);
    cells.forEach(row => { assert.equal(row.length, s.width); assert.equal(sum(row), s.events, `${s.width} ${s.depth} ${s.events}`); });
    assert.equal(sum(Array.from({ length: LIMITS.items }, (_, i) => s.trueCount(i))), s.events);
  }
});

test('counters follow the pinned stream, weights and hashes', () => {
  const events = draws(SEED);
  const s = create({ width: 16, depth: 3, events: 400 });
  for (let i = 0; i < LIMITS.items; i++) assert.equal(s.trueCount(i), events.slice(0, 400).filter(e => e === i).length);
  const cells = Array.from({ length: 3 }, () => Array(16).fill(0));
  for (const id of events.slice(0, 400)) for (let r = 0; r < 3; r++) cells[r][hash32(`${id}:${r}`) % 16]++;
  assert.equal(s.events, 400);
  const t = create({ width: 16, depth: 3, events: 400, seed: SEED });
  assert.deepEqual(t.cells(), cells);
  for (let i = 0; i < LIMITS.items; i++) {
    assert.deepEqual(t.cellsOf(i), [0, 1, 2].map(r => hash32(`${i}:${r}`) % 16));
    assert.equal(t.estimate(i), Math.min(...t.cellsOf(i).map((c, r) => cells[r][c])));
  }
  assert.ok(t.trueCount(0) > t.trueCount(9), 'item 1 is the most frequent');
});

// The estimated top five, stated on its own terms: rank the items that turned up by estimate,
// and put each item after every item it ties with, its worst place. An item is in the estimated
// top five only if even that place is one of the first five, so a tie never counts in its favour.
const surelyTop = s => {
  const seen = Array.from({ length: LIMITS.items }, (_, i) => i).filter(i => s.trueCount(i) > 0);
  const est = Array.from({ length: LIMITS.items }, (_, i) => s.estimate(i));
  const worstPlace = id => [...seen].sort((a, b) => est[b] - est[a] || (a === id) - (b === id)).indexOf(id);
  return seen.filter(id => worstPlace(id) < LIMITS.top).sort((a, b) => est[b] - est[a] || a - b);
};

test('the estimated top five holds only items that turned up, and none that only ties its way in', () => {
  let tiedOut = 0;
  for (const s of states()) {
    const listed = s.estimatedTop();
    assert.ok(listed.length <= LIMITS.top);
    assert.ok(listed.every(id => s.trueCount(id) > 0), 'an item never seen is ranked');
    for (const t of s.top()) {
      const above = Array.from({ length: LIMITS.items }, (_, j) => j).filter(j => j !== t.id && s.trueCount(j) > 0 && s.estimate(j) >= t.estimate).length;
      assert.equal(listed.includes(t.id), above < LIMITS.top, `${s.width} ${s.depth} ${s.events} ${t.name}`);
      const higher = Array.from({ length: LIMITS.items }, (_, j) => j).filter(j => s.trueCount(j) > 0 && s.estimate(j) > t.estimate).length;
      if (higher < LIMITS.top && above >= LIMITS.top) tiedOut++;
    }
  }
  assert.ok(tiedOut > 0, 'the sweep met no true top item tied across fifth place');
  // On the shallow start of the Big Data figure every frequent item ties with others outside the five.
  assert.equal(create().recovered(), 0);
});

for (const entry of JSON.parse(fs.readFileSync(new URL('../content/visuals/sandboxes.json', import.meta.url), 'utf8')).filter(e => e.scene === 'count-min')) {
  test(`more depth or more width never recovers fewer of the true top five (${entry.id})`, () => {
    // Every stop the figure offers, at every number of events it can count to, from the entry's own seed.
    const at = (width, depth, events) => create({ ...entry.preset, width, depth, events }).recovered();
    for (let events = LIMITS.batch; events <= LIMITS.maxEvents; events += LIMITS.batch) {
      for (const width of LIMITS.widthStops) {
        const series = LIMITS.depthStops.map(depth => at(width, depth, events));
        assert.ok(series.every((n, i) => i === 0 || n >= series[i - 1]), `${events} events, width ${width}, depth 1 to 5: ${series.join(' ')}`);
      }
      for (const depth of LIMITS.depthStops) {
        const series = LIMITS.widthStops.map(width => at(width, depth, events));
        assert.ok(series.every((n, i) => i === 0 || n >= series[i - 1]), `${events} events, depth ${depth}, width 4 to 64: ${series.join(' ')}`);
      }
    }
  });
}

test('the recovered count says how a tie is treated, in the noun of the page', () => {
  for (const preset of PRESETS) {
    const s = create(preset), a = /^[aeiou]/.test(s.noun) ? 'an' : 'a';
    for (const act of [s => s.reset(), s => s.setWidth(64), s => s.setDepth(1), s => s.probe(s.top()[1].id), s => s.count()]) {
      act(s);
      assert.ok(said(s).includes(`The estimated top 5 holds ${s.recovered()} of the true top 5, counting a tie with ${a} ${s.noun} outside it as a miss.`), said(s));
    }
  }
});

test('top is the five truly most frequent, ties by lower id, named and measured', () => {
  for (const s of states({ noun: 'video' })) {
    const top = s.top();
    assert.equal(top.length, LIMITS.top);
    const order = Array.from({ length: LIMITS.items }, (_, i) => i).sort((a, b) => s.trueCount(b) - s.trueCount(a) || a - b).slice(0, 5);
    assert.deepEqual(top.map(t => t.id), order);
    top.forEach(t => assert.deepEqual(t, { id: t.id, name: `video ${t.id + 1}`, count: s.trueCount(t.id), estimate: s.estimate(t.id), over: s.estimate(t.id) - s.trueCount(t.id) }));
    assert.deepEqual(s.estimatedTop(), surelyTop(s), `${s.width} ${s.depth} ${s.events}`);
    assert.equal(s.recovered(), surelyTop(s).filter(id => order.includes(id)).length);
    assert.equal(s.distinct(), Array.from({ length: LIMITS.items }, (_, i) => s.trueCount(i)).filter(n => n > 0).length);
  }
});

test('width equal to or above the items seen gives the probed item exactly its count, or the overcount the model reports', () => {
  // With 64 columns a few of the 100 items still share a column, so the test does not assume zero:
  // the overcount is exactly the other items that share a counter with the probed one in every row.
  const sharing = (s, id) => Math.min(...s.cellsOf(id).map((c, r) => sum(Array.from({ length: LIMITS.items }, (_, j) => j !== id && s.cellsOf(j)[r] === c ? s.trueCount(j) : 0))));
  for (const s of states()) s.top().forEach(t => assert.equal(t.over, sharing(s, t.id), `${s.width} ${s.depth} ${s.events} item ${t.id + 1}`));
  const wide = create({ width: 64, depth: 5 }), narrow = create({ width: 4, depth: 1 });
  assert.ok(sum(wide.top().map(t => t.over)) < sum(narrow.top().map(t => t.over)), 'a wider, deeper sketch is closer');
  assert.ok(wide.top().some(t => t.over === 0), 'at 64 by 5 some frequent item is counted exactly');
});

test('the same seed gives the same sketch; reset restores the start', () => {
  const a = create({ seed: 'seed-7' }), b = create({ seed: 'seed-7' }), c = create({ seed: 'seed-8' });
  assert.deepEqual(a.cells(), b.cells());
  assert.notDeepEqual(a.cells(), c.cells());
  const start = { cells: a.cells(), words: describe(a), rows: tallyRows(a), top: a.top(), probed: a.probed };
  a.setWidth(64); a.setDepth(5); a.count(); a.count();
  a.probe(a.top()[2].id);
  assert.notDeepEqual(a.cells(), start.cells);
  const before = a.version;
  a.reset();
  assert.ok(a.version > before);
  assert.deepEqual({ width: a.width, depth: a.depth, events: a.events, noun: a.noun }, { width: 8, depth: 2, events: 200, noun: 'item' });
  assert.deepEqual(a.cells(), start.cells);
  assert.equal(a.probed, start.probed);
  assert.deepEqual(a.top(), start.top);
  assert.deepEqual(describe(a), start.words);
  assert.deepEqual(tallyRows(a), start.rows);
});

test('changing width or depth rebuilds the sketch from the same events', () => {
  const s = create();
  const truth = Array.from({ length: LIMITS.items }, (_, i) => s.trueCount(i));
  s.setWidth(32); s.setDepth(4);
  assert.deepEqual(Array.from({ length: LIMITS.items }, (_, i) => s.trueCount(i)), truth);
  assert.equal(s.cells().length, 4);
  assert.equal(s.cells()[0].length, 32);
  s.setWidth(8); s.setDepth(2);
  assert.deepEqual(s.cells(), create().cells());
  const copy = s.cells(); copy[0][0] = -1;
  assert.notEqual(s.cells()[0][0], -1, 'cells() hands out a copy');
});

test('create({}) and create() are the same, and the start is the pinned one', () => {
  const a = create(), b = create({});
  assert.deepEqual(a.cells(), b.cells());
  assert.deepEqual(describe(a), describe(b));
  assert.equal(a.seed, SEED);
  assert.deepEqual({ width: a.width, depth: a.depth, events: a.events, noun: a.noun, probed: a.probed, version: a.version, last: a.last },
    { width: 8, depth: 2, events: 200, noun: 'item', probed: a.top()[0].id, version: 0, last: null });
});

test('limits: count returns null at 2,000 and changes nothing; bad presets throw RangeError; probe refuses an id outside the top five', () => {
  const s = create();
  const totals = [];
  for (let r = s.count(); r; r = s.count()) totals.push(r.events);
  assert.deepEqual(totals, [400, 600, 800, 1000, 1200, 1400, 1600, 1800, 2000]);
  const { version, last, cells } = { version: s.version, last: s.last, cells: s.cells() };
  assert.equal(s.count(), null);
  assert.deepEqual({ version: s.version, last: s.last, cells: s.cells(), events: s.events }, { version, last, cells, events: 2000 });
  for (const bad of [{ width: 5 }, { width: 128 }, { depth: 0 }, { depth: 6 }, { events: 0 }, { events: 100 }, { events: 250 }, { events: 2200 }, { events: -200 },
    { noun: '' }, { noun: 3 }, { seed: 7 }, { bogus: 1 }]) {
    assert.throws(() => create(bad), RangeError, JSON.stringify(bad));
  }
  assert.throws(() => create({ colour: 'red' }), error => error instanceof RangeError && /colour/.test(error.message));
  for (const bad of [null, 'wide', 3, []]) assert.throws(() => create(bad), error => error instanceof RangeError && /preset/.test(error.message));
  for (const call of [s => s.setWidth(5), s => s.setWidth('8'), s => s.setDepth(0), s => s.setDepth(6)]) assert.throws(() => call(create()), RangeError);
  const p = create();
  const outside = Array.from({ length: LIMITS.items }, (_, i) => i).find(i => !p.top().some(t => t.id === i));
  for (const id of [outside, -1, 100, 1.5, '3']) assert.throws(() => p.probe(id), RangeError, String(id));
  const version2 = p.version;
  assert.throws(() => p.probe(outside), RangeError);
  assert.equal(p.version, version2);
  const pick2 = p.top()[3].id;
  assert.equal(p.probe(pick2).kind, 'probe');
  assert.equal(p.probed, pick2);
  assert.equal(create().probed, create().top()[0].id);
});

test('every change raises the version and is the last action', () => {
  const s = create();
  const kinds = [];
  for (const act of [s => s.setWidth(16), s => s.setDepth(3), s => s.probe(s.top()[1].id), s => s.count(), s => s.reset()]) {
    const version = s.version;
    act(s);
    assert.ok(s.version > version);
    kinds.push(s.last.kind);
  }
  assert.deepEqual(kinds, ['width', 'depth', 'probe', 'count', 'reset']);
});

test('a probed item that leaves the top five is replaced by the leader, and the status says so', () => {
  let found = null;
  for (let i = 0; i < 200 && !found; i++) {
    const s = create({ seed: `seed-${i}` });
    s.probe(s.top()[4].id);
    const was = s.probed;
    while (!found && s.count()) if (s.top().every(t => t.id !== was)) found = { s, was };
  }
  assert.ok(found, 'no seed lets the fifth item fall out of the top five');
  const { s, was } = found;
  assert.ok(s.top().some(t => t.id === s.probed), 'the probed item is always in the top five');
  assert.equal(s.probed, s.top()[0].id);
  assert.equal(s.last.left, was);
  const { est, rec, cnt } = (t => ({ est: [t.id + 1, t.count, t.estimate, ...(t.over ? [t.over] : [])], rec: [5, s.recovered(), 5], cnt: [s.depth, s.width, s.depth * s.width, s.distinct()] }))(s.top()[0]);
  assert.deepEqual(numbers(describe(s).rest), [was + 1, 5, s.probed + 1, ...est, ...rec, ...cnt]);
  assert.match(said(s), new RegExp(`Item ${was + 1} left the top 5, so Item ${s.probed + 1} is now the one being estimated\\.`));
  s.probe(s.top()[1].id);
  assert.doesNotMatch(said(s), /left the top/);
});

test('sentences: an exact estimate says so; an overcount of 1 is singular; width 4 with depth 1 still reads correctly; the noun follows the preset', () => {
  let exact = null, one = null, many = null;
  for (const s of states()) {
    const t = s.top().find(r => r.id === s.probed);
    if (t.over === 0) exact ??= said(s);
    if (t.over === 1) one ??= said(s);
    if (t.over > 1) many ??= said(s);
  }
  assert.match(exact, /sketch estimates \d+, exactly right\./);
  assert.doesNotMatch(exact, /too many/);
  assert.match(one, /, 1 too many\./);
  assert.match(many, /, \d+ too many\./);
  const small = create({ width: 4, depth: 1 });
  for (const act of [s => s.reset(), s => s.setWidth(4), s => s.setDepth(1), s => s.probe(s.probed), s => s.count()]) {
    act(small);
    const text = said(small);
    assert.match(text, /\b1 × 4 = 4 counters for \d+ different items\b/, text);
    assert.doesNotMatch(text, /\b1 rows|\b1 times|\b1 columns|\b1 counters/);
  }
  small.setDepth(1);
  assert.match(describe(small).strong, /^1 row: the estimate is that row's counter\.$/);
  small.setDepth(3);
  assert.match(describe(small).strong, /^3 rows: the estimate is the lowest of 3 counters\.$/);
  const videos = create(VIDEOS);
  for (const act of [s => s.reset(), s => s.setWidth(8), s => s.setDepth(5), s => s.probe(s.top()[2].id), s => s.count()]) {
    act(videos);
    assert.doesNotMatch(JSON.stringify([describe(videos), tallyRows(videos)]), /\bitem/i);
    assert.match(said(videos), /counters for \d+ different videos\b/);
  }
  assert.match(tallyRows(videos)[0].text, /^Video \d+: seen \d+ times?, estimated \d+, /);
  const solo = create({ width: 64, depth: 5, noun: 'video' });
  assert.match(describe(solo).strong, /^200 events counted\.$/);
});

test('the sentence follows the last action, even when no number changes', () => {
  const s = create();
  const seen = new Set();
  const same = create({ width: 8, depth: 2 });
  for (const act of [s => s.reset(), s => s.setWidth(8), s => s.setDepth(2), s => s.probe(s.probed)]) {
    act(same);
    seen.add(JSON.stringify(describe(same)));
  }
  assert.equal(seen.size, 4, 'width, depth, probe and reset each have their own sentence');
  s.count();
  assert.match(describe(s).strong, /^200 more events, 400 in all\.$/);
});

const factsOf = s => {
  const t = s.top().find(r => r.id === s.probed);
  return { est: [t.id + 1, t.count, t.estimate, ...(t.over ? [t.over] : [])], rec: [LIMITS.top, s.recovered(), LIMITS.top], cnt: [s.depth, s.width, s.depth * s.width, s.distinct()] };
};
// After count(): the strong line, and the rest with the "left the top 5" numbers when the probed item dropped out.
const checkCount = (c, added, before) => {
  const { est, rec, cnt } = factsOf(c);
  assert.deepEqual(numbers(describe(c).strong), [added.added, c.events]);
  const left = added.left === undefined ? [] : [added.left + 1, LIMITS.top, c.probed + 1];
  assert.deepEqual(numbers(describe(c).rest), [...left, ...est, ...rec, ...cnt], said(c));
  assert.equal(c.events, before + added.added);
  return added.left !== undefined;
};

for (const preset of PRESETS) test(`every number in describe and tallyRows equals the model's own (${JSON.stringify(preset)})`, () => {
  let lefts = 0;
  for (const s of states(preset)) {
    for (const act of [s => s.reset(), s => s.setWidth(s.width), s => s.setDepth(s.depth), s => s.probe(s.top()[s.top().length - 1].id), s => s.probe(s.top()[0].id)]) {
      const c = copy(s);
      act(c);
      const { est, rec, cnt } = factsOf(c);
      const { strong, rest } = describe(c);
      const kind = c.last.kind;
      const lead = { reset: [c.events], width: [c.width], depth: [c.depth, ...(c.depth > 1 ? [c.depth] : [])], probe: [c.probed + 1] }[kind];
      assert.deepEqual(numbers(strong), lead, `${kind}: ${strong}`);
      assert.deepEqual(numbers(rest), [...est, ...rec, ...cnt], `${kind}: ${rest}`);
    }
    // count from the leader, and from the fifth item, which is the one that can drop out
    for (const from of [0, LIMITS.top - 1]) {
      const more = copy(s);
      more.probe(more.top()[from].id);
      const added = more.count();
      if (added && checkCount(more, added, s.events)) lefts++;
    }
    const rows = tallyRows(s), top = s.top();
    assert.equal(rows.length, top.length);
    const biggest = Math.max(...top.map(t => t.estimate));
    rows.forEach((row, i) => {
      const t = top[i];
      assert.deepEqual(numbers(row.text), [t.id + 1, t.count, t.estimate, ...(t.over ? [t.over] : [])], row.text);
      assert.equal(row.color, t.id === s.probed ? ACCENT : COLORS[0]);
      assert.equal(row.fraction, t.estimate / biggest, 'every bar is an estimate over the largest estimate of the five');
      assert.equal(/the one being estimated$/.test(row.text), t.id === s.probed, row.text);
      assert.ok(row.id);
    });
    assert.equal(new Set(rows.map(r => r.id)).size, rows.length);
    assert.equal(rows.filter(r => r.color === ACCENT).length, 1);
  }
  // other seeds, so the sweep meets states where the probed item has just left the top five
  for (let i = 0; i < 300; i++) {
    const c = create({ ...preset, seed: `seed-${i}` });
    c.probe(c.top()[LIMITS.top - 1].id);
    for (let added = c.count(), before = c.events - LIMITS.batch; added; before = c.events, added = c.count()) {
      if (checkCount(c, added, before)) { lefts++; c.probe(c.top()[LIMITS.top - 1].id); }
    }
  }
  assert.ok(lefts > 0, 'no state in the sweep had the probed item leave the top five');
});

test('reset restores the whole start state, however the sketch was read and changed before', () => {
  const observe = s => ({ probed: s.probed, cells: s.cells(), top: s.top(), estimatedTop: s.estimatedTop(), recovered: s.recovered(), distinct: s.distinct(),
    width: s.width, depth: s.depth, events: s.events, words: describe(s), rows: tallyRows(s) });
  for (const preset of PRESETS) for (let i = 0; i < 400; i++) {
    const seed = `seed-${i}`, s = create({ ...preset, seed });
    observe(s);
    while (s.count());
    observe(s);
    s.setWidth(4); s.setDepth(5);
    observe(s);
    s.reset();
    const fresh = observe(create({ ...preset, seed }));
    assert.equal(s.probed, fresh.probed, `${JSON.stringify(preset)} ${seed}`);
    assert.deepEqual(observe(s), fresh, `${JSON.stringify(preset)} ${seed}`);
  }
});

test('a tally row reads count, estimate and overcount in words', () => {
  const s = create(VIDEOS);
  const top = s.top();
  tallyRows(s).forEach((row, i) => {
    const t = top[i];
    const over = t.over === 0 ? 'exact' : `${t.over} too many`;
    assert.equal(row.text, `Video ${t.id + 1}: seen ${t.count} time${t.count === 1 ? '' : 's'}, estimated ${t.estimate}, ${over}${i === 0 ? ', the one being estimated' : ''}`);
  });
});

test('headline is the probed item\'s overcount at a preset\'s start state, the default one without a preset', () => {
  assert.equal(headline('seed-3'), create({ seed: 'seed-3' }).top()[0].over);
  assert.equal(headline('seed-1', VIDEOS), create({ ...VIDEOS, seed: 'seed-1' }).top()[0].over);
  assert.ok(Array.from({ length: 50 }, (_, i) => headline(`seed-${i}`)).some(v => v !== headline('seed-0')), 'the headline varies with the seed');
});

test('calibrate names the middle half and the seed it picked for the preset it is given', async () => {
  const result = await calibrate('count-min');
  assert.equal(result.seeds, 1000);
  assert.ok(result.low <= result.value && result.value <= result.high);
  const values = Array.from({ length: 1000 }, (_, i) => headline(`seed-${i}`));
  assert.equal(values[Number(result.seed.slice(5))], result.value);
  assert.ok(values.slice(0, Number(result.seed.slice(5))).every(v => v < result.low || v > result.high));
  const videos = await calibrate('count-min', VIDEOS);
  assert.ok(videos.low <= videos.value && videos.value <= videos.high);
});

test('the seed is typical', async () => {
  assert.equal(SEED, await chooseSeed('count-min'));
});

test('the second registry preset is typical under the same seed', async () => {
  const { low, high } = await calibrate('count-min', VIDEOS);
  const value = headline(SEED, VIDEOS);
  assert.ok(value >= low && value <= high, `${value} is outside [${low}, ${high}]`);
});

test('the start state reads as pinned', () => {
  assert.deepEqual(tallyRows(create()).map(r => r.text), [
    'Item 1: seen 32 times, estimated 59, 27 too many, the one being estimated',
    'Item 2: seen 20 times, estimated 34, 14 too many',
    'Item 3: seen 17 times, estimated 32, 15 too many',
    'Item 4: seen 10 times, estimated 25, 15 too many',
    'Item 9: seen 8 times, estimated 18, 10 too many',
  ]);
  assert.deepEqual(describe(create()), {
    strong: '200 events counted.',
    rest: 'Item 1 was seen 32 times and the sketch estimates 59, 27 too many. The estimated top 5 holds 0 of the true top 5, counting a tie with an item outside it as a miss. 2 × 8 = 16 counters for 57 different items. Change the width or depth and watch the estimate.',
  });
  assert.equal(headline(SEED), 27);
});

test('each count-min entry\'s start state is typical', async () => {
  const entries = JSON.parse(fs.readFileSync(new URL('../content/visuals/sandboxes.json', import.meta.url), 'utf8')).filter(e => e.scene === 'count-min');
  assert.ok(entries.length > 0);
  for (const { id, preset } of entries) {
    const { seed, ...rest } = preset;
    const { low, high } = await calibrate('count-min', rest);
    const value = headline(seed ?? SEED, rest);
    assert.ok(value >= low && value <= high, `${id}: ${value} is outside [${low}, ${high}]`);
    // an entry carries its own seed only where the scene's is not typical, and then the one the rule picks
    if (seed !== undefined) {
      const shared = headline(SEED, rest);
      assert.ok(shared < low || shared > high, `${id} carries a seed it does not need`);
      assert.equal(seed, await chooseSeed('count-min', rest), id);
    }
  }
});

test('the drawing scale is the smallest step at or above the largest counter, and only moves in steps', () => {
  assert.deepEqual(SCALE_STEPS, [50, 100, 200, 400, 800, 1600, 3200]);
  // No counter can hold more than every event, so the last step covers every state there is.
  assert.ok(SCALE_STEPS.at(-1) >= LIMITS.maxEvents);
  let reached = 0;
  for (const preset of PRESETS) {
    for (const width of LIMITS.widthStops) for (const depth of LIMITS.depthStops) {
      const s = create({ ...preset, width, depth });
      let before = 0;
      for (;;) {
        const largest = Math.max(...s.cells().flat()), top = s.scaleTop();
        reached = Math.max(reached, largest);
        assert.ok(SCALE_STEPS.includes(top), `${top} is not a step`);
        assert.ok(top >= largest, `${top} is below the largest counter ${largest}`);
        assert.ok(largest < 25 ? top === 50 : top <= 2 * largest, `${top} is more than twice the largest counter ${largest}`);
        assert.ok(top >= before, `counting lowered the scale from ${before} to ${top}`);
        before = top;
        if (!s.count()) break;
      }
    }
  }
  // The largest counter any shipped start can reach: 4 columns, 5 rows, every event counted.
  assert.equal(reached, 859);
  assert.equal(create({ width: 4, depth: 5, events: 2000 }).scaleTop(), 1600);
  // The pinned start states.
  assert.equal(create().scaleTop(), 100);
  assert.equal(create(VIDEOS).scaleTop(), 200);
});
