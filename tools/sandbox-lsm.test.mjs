import test from 'node:test';
import assert from 'node:assert/strict';
import { create, describe, tallyRows, prompt, headline, LIMITS, SEED } from './template/sandbox/scenes/lsm.model.js';
import { stream } from './template/sandbox/seeded.js';
import { COLORS, ACCENT } from './template/sandbox/kit.js';
import { chooseSeed, calibrate } from './calibrate-sandbox.mjs';
import { entriesAreTypical } from './sandbox-typical.mjs';

const sum = list => list.reduce((a, b) => a + b, 0);
// Digits as the reader sees them, a decimal point included: "1.5" is one number.
const numbers = text => (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
const seeds = n => Array.from({ length: n }, (_, i) => `seed-${i}`);
// Every memtable size and switch setting the model can reach, and every write count.
const settings = () => LIMITS.memtableStops.flatMap(memtable => [true, false].map(compaction => ({ memtable, compaction })));
const batches = () => Array.from({ length: LIMITS.maxWrites / LIMITS.batch + 1 }, (_, i) => i * LIMITS.batch);
// A mean or a ratio as the sentences show it: to one decimal.
const shown = x => Math.round(x * 10) / 10;
const MEMTABLE = -1;

// The tree as the brief pins it, written out again from the stream alone. `newest` is a
// plain map of each key to its newest version, kept apart from the tree, so a key the tree
// loses or a stale version it returns shows up against it. A merge keeps the highest
// version of each key, whatever order its files come in.
function reference(seed, { memtable, compaction }, writes) {
  const next = stream(seed), newest = new Map(), mem = new Map(), levels = [], written = [];
  let flushes = 0, merges = 0;
  for (let n = 1; n <= writes; n++) {
    const key = Math.floor(next() * LIMITS.keys);
    newest.set(key, n);
    mem.set(key, n);
    if (mem.size < memtable) continue;
    const flushed = new Map(mem);
    mem.clear();
    flushes++;
    (levels[0] ??= []).push(flushed);
    written.push({ data: flushed, merged: 0 });
    for (let l; compaction && (l = levels.findIndex(files => files.length >= LIMITS.fanIn)) >= 0;) {
      const merged = new Map();
      for (const file of levels[l]) for (const [k, v] of file) if (!merged.has(k) || merged.get(k) < v) merged.set(k, v);
      written.push({ data: merged, merged: sum(levels[l].map(file => file.size)) });
      levels[l] = [];
      (levels[l + 1] ??= []).push(merged);
      merges++;
    }
  }
  // The places a read checks, in order: the memtable, then each level's files newest first.
  const places = [{ level: MEMTABLE, data: mem }, ...levels.flatMap((files, level) => files.map((data, at) => ({ level, at, data })).reverse())];
  const read = key => {
    const at = places.findIndex(p => p.data.has(key));
    return { checked: places.slice(0, at + 1).map(({ level, at }) => (level === MEMTABLE ? { level } : { level, at })), version: places[at]?.data.get(key) };
  };
  return { newest, mem, levels, written, flushes, merges, read };
}

// A model's place, with the file named by where it sits in its level rather than its id.
const where = (s, p) => (p.level === MEMTABLE ? { level: MEMTABLE } : { level: p.level, at: s.levels()[p.level].findIndex(f => f.id === p.id) });
const shape = s => s.levels().map(files => files.map(f => f.keys));

// Everything a reader of the state can see but the words.
const observe = s => ({
  memtable: s.memtable, compaction: s.compaction, writes: s.writes, memtableKeys: s.memtableKeys(), levels: s.levels(), lastRead: s.lastRead(), stats: s.stats(),
});

// Every state a model reaches from no writes to the limit, one batch at a time.
function* grown(seed, p) {
  const s = create({ ...p, writes: 0, seed });
  do yield s; while (s.write());
}

test('the limits are the pinned ones, and the defaults', () => {
  assert.deepEqual(LIMITS, { memtableStops: [4, 8, 16], batch: 20, maxWrites: 400, keys: 60, fanIn: 4 });
  const s = create();
  assert.deepEqual({ memtable: s.memtable, compaction: s.compaction, writes: s.writes, version: s.version, last: s.last, lastRead: s.lastRead() },
    { memtable: 8, compaction: true, writes: 60, version: 0, last: null, lastRead: null });
  assert.deepEqual(observe(create({ seed: SEED })), observe(s));
});

test('no live key is ever lost, and a read returns its newest version', () => {
  for (const p of settings()) {
    const read = new Set();
    for (const s of grown(SEED, p)) {
      const ref = reference(SEED, p, s.writes), at = `${JSON.stringify(p)} at ${s.writes} writes`;
      assert.equal(s.stats().live, ref.newest.size, at);
      assert.deepEqual(s.memtableKeys(), [...ref.mem.keys()].sort((a, b) => a - b), at);
      assert.deepEqual(shape(s), ref.levels.map(files => files.map(f => f.size)), `${at}: files and their keys`);
      // the pinned rules: the first place holding a key holds its newest version
      for (const [key, version] of ref.newest) assert.equal(ref.read(key).version, version, `${at}: key ${key}`);
      const checked = [...ref.newest.keys()].map(key => ref.read(key).checked.length);
      assert.equal(s.stats().meanChecked, checked.length ? sum(checked) / checked.length : 0, at);
      // every read, of every live key, checks the places the reference does and stops where the newest version is
      const asked = new Set();
      const live = ref.newest.size;
      for (let i = 0; s.writes && asked.size < live && i < 4000; i++) {
        const report = s.read(), r = s.lastRead();
        assert.equal(report.key, r.key);
        assert.ok(ref.newest.has(r.key), `${at}: read ${r.key}, which was never written`);
        const expected = ref.read(r.key).checked;
        assert.deepEqual(r.checked.map(q => where(s, q)), expected, `${at}: the places a read of key ${r.key} checks`);
        assert.deepEqual(r.found, r.checked.at(-1));
        assert.equal(r.version, ref.newest.get(r.key), `${at}: a read of key ${r.key} returned version ${r.version}`);
        asked.add(r.key);
        read.add(r.key);
      }
      assert.deepEqual([...asked].sort((a, b) => a - b), s.writes ? [...ref.newest.keys()].sort((a, b) => a - b) : [], `${at}: the reads reached every live key`);
    }
    assert.ok(read.size > 0);
  }
});

test('with compaction off, every file is on level 0 and the files equal the flushes', () => {
  for (const seed of seeds(10)) for (const p of settings().filter(p => !p.compaction)) for (const s of grown(seed, p)) {
    const ref = reference(seed, p, s.writes), { flushes, merges } = s.stats(), at = `${seed} ${JSON.stringify(p)} at ${s.writes} writes`;
    assert.ok(s.levels().length <= 1, at);
    assert.equal(s.levels()[0]?.length ?? 0, flushes, at);
    assert.deepEqual([flushes, merges], [ref.flushes, 0], at);
  }
});

test('with compaction on, no level ever holds fanIn files after a write', () => {
  let deep = 0;
  for (const seed of seeds(10)) for (const p of settings().filter(p => p.compaction)) for (const s of grown(seed, p)) {
    const ref = reference(seed, p, s.writes), at = `${seed} ${JSON.stringify(p)} at ${s.writes} writes`;
    assert.ok(s.levels().every(files => files.length < LIMITS.fanIn), `${at}: ${JSON.stringify(shape(s))}`);
    assert.deepEqual([s.stats().flushes, s.stats().merges], [ref.flushes, ref.merges], at);
    if (s.levels().length > 2) deep++;
  }
  assert.ok(deep > 0, 'no state merged down to level 2');
});

test('a merged file holds each key once', () => {
  let squeezed = 0;
  for (const seed of seeds(10)) for (const p of settings().filter(p => p.compaction)) for (const s of grown(seed, p)) {
    const ref = reference(seed, p, s.writes), at = `${seed} ${JSON.stringify(p)} at ${s.writes} writes`;
    for (const file of s.levels().flat()) assert.ok(file.keys <= LIMITS.keys, `${at}: a file of ${file.keys} keys`);
    // a merged file on a lower level has as many keys as the distinct keys it was merged from
    s.levels().forEach((files, level) => level && files.forEach((file, i) => assert.equal(file.keys, ref.levels[level][i].size, `${at}: level ${level}`)));
    squeezed += ref.written.filter(w => w.merged && w.data.size < w.merged).length;
  }
  assert.ok(squeezed > 0, 'no merge dropped an overwritten version');
});

test('diskKeys equals the keys of every file ever written', () => {
  let rewritten = 0;
  for (const seed of seeds(10)) for (const p of settings()) for (const s of grown(seed, p)) {
    const ref = reference(seed, p, s.writes), { diskKeys, amplification } = s.stats(), at = `${seed} ${JSON.stringify(p)} at ${s.writes} writes`;
    assert.equal(diskKeys, sum(ref.written.map(w => w.data.size)), at);
    assert.equal(amplification, s.writes ? diskKeys / s.writes : 0, at);
    const held = sum(s.levels().flat().map(f => f.keys));
    assert.ok(held <= diskKeys, at);
    if (held < diskKeys) rewritten++;
  }
  assert.ok(rewritten > 0, 'no state rewrote a key');
});

test('compaction lowers meanChecked and raises amplification', () => {
  // The model's own numbers at 400 writes from the calibrated seed, measured first: the
  // direction holds at every memtable size, and the numbers are pinned beside it.
  const measured = { 4: [3.1, 13, 2.6, 1], 8: [4.4, 6.7, 1.9, 0.9], 16: [3.1, 3.9, 1.5, 0.9] };
  for (const memtable of LIMITS.memtableStops) {
    const on = create({ memtable, writes: 400 }).stats(), off = create({ memtable, compaction: false, writes: 400 }).stats();
    assert.deepEqual([on.meanChecked, off.meanChecked, on.amplification, off.amplification].map(shown), measured[memtable], `memtable ${memtable}`);
    assert.ok(on.meanChecked < off.meanChecked, `memtable ${memtable}: ${on.meanChecked} with compaction, ${off.meanChecked} without`);
    assert.ok(on.amplification > off.amplification, `memtable ${memtable}: ${on.amplification} with compaction, ${off.amplification} without`);
  }
});

test('changing the memtable size or the switch replays the same writes', () => {
  for (const start of settings()) for (const writes of [0, 20, 60, 200, 400]) for (const to of settings()) {
    const fresh = () => create({ ...to, writes }), at = `${JSON.stringify(start)} to ${JSON.stringify(to)} at ${writes} writes`;
    for (const change of [s => { s.setMemtable(to.memtable); s.setCompaction(to.compaction); }, s => { s.setCompaction(to.compaction); s.setMemtable(to.memtable); }]) {
      const s = create({ ...start, writes });
      if (writes) { s.read(); s.read(); }
      change(s);
      assert.equal(s.lastRead(), null, at);
      assert.deepEqual(observe(s), observe(fresh()), at);
      // and it goes on as the fresh model does: the same reads, and the same next batch
      const f = fresh();
      for (let i = 0; i < 3; i++) assert.deepEqual([s.read(), s.lastRead()], [f.read(), f.lastRead()], at);
      assert.deepEqual([s.write(), observe(s)], [f.write(), observe(f)], at);
    }
  }
  // the writes are the same ones: a different memtable size keeps the keys written
  const s = create({ writes: 200 }), live = s.stats().live;
  s.setMemtable(16);
  assert.equal(s.stats().live, live);
  s.setCompaction(false);
  assert.equal(s.stats().live, live);
});

test('the same seed gives the same tree; reset restores the start and clears the last read', () => {
  assert.deepEqual(observe(create({ seed: 'seed-7' })), observe(create({ seed: 'seed-7' })));
  assert.notDeepEqual(shape(create({ seed: 'seed-7', writes: 200 })), shape(create({ seed: 'seed-8', writes: 200 })));
  assert.deepEqual(observe(create()), observe(create({})));
  for (const preset of [{}, { compaction: false }, { memtable: 4, writes: 0 }, { memtable: 16, writes: 400 }]) {
    const s = create(preset), start = observe(s), words = describe(s), first = create(preset);
    if (s.writes) s.read();
    s.write(); s.read(); s.setMemtable(s.memtable === 4 ? 8 : 4); s.write(); s.setCompaction(!s.compaction); s.read();
    assert.notDeepEqual(observe(s), start);
    const version = s.version;
    s.reset();
    assert.ok(s.version > version);
    assert.equal(s.lastRead(), null);
    assert.deepEqual(observe(s), start, JSON.stringify(preset));
    assert.deepEqual(describe(s), words, JSON.stringify(preset));
    // the reads start again too
    assert.deepEqual([s.read(), s.lastRead()], [first.read(), first.lastRead()], JSON.stringify(preset));
  }
});

test('a file\'s id is never reused, so a file can be followed across changes', () => {
  // over one model's life, through every kind of change, an id always names the same file
  const s = create({ memtable: 4, writes: 0 }), files = new Map(), check = () => {
    const now = s.levels().flatMap((list, level) => list.map(f => ({ ...f, level })));
    assert.equal(new Set(now.map(f => f.id)).size, now.length, 'two files share an id');
    for (const f of now) {
      if (!files.has(f.id)) files.set(f.id, { level: f.level, keys: f.keys });
      assert.deepEqual({ level: f.level, keys: f.keys }, files.get(f.id), `file ${f.id}`);
    }
  };
  for (const memtable of LIMITS.memtableStops) for (const on of [true, false]) {
    s.setMemtable(memtable); check();
    s.setCompaction(on); check();
    // with the settings fixed, a file merged away never comes back
    const gone = new Set();
    let before = s.levels().flat().map(f => f.id);
    while (s.write()) {
      s.read();
      check();
      const after = s.levels().flat().map(f => f.id);
      for (const id of before) if (!after.includes(id)) gone.add(id);
      assert.ok(after.every(id => !gone.has(id)), 'a merged file came back');
      before = after;
    }
    s.reset(); check();
  }
  assert.ok(files.size > 100);
});

test('limits: write returns null at 400 and changes nothing; read returns null with no writes; bad presets throw RangeError', () => {
  const full = create({ writes: 380 });
  assert.ok(full.write());
  full.read();
  const was = observe(full), version = full.version, last = full.last;
  assert.equal(full.writes, 400);
  assert.equal(full.write(), null);
  assert.deepEqual([observe(full), full.version, full.last], [was, version, last]);
  assert.equal(create({ writes: 400 }).write(), null);

  const empty = create({ writes: 0 });
  assert.equal(empty.read(), null);
  assert.deepEqual([empty.version, empty.last, empty.lastRead(), empty.stats()], [0, null, null, { live: 0, flushes: 0, merges: 0, diskKeys: 0, amplification: 0, meanChecked: 0 }]);
  assert.deepEqual([empty.memtableKeys(), empty.levels()], [[], []]);

  for (const bad of [{ memtable: 5 }, { memtable: 32 }, { memtable: 0 }, { memtable: '8' }, { compaction: 1 }, { compaction: 'on' }, { compaction: null },
    { writes: 10 }, { writes: -20 }, { writes: 420 }, { writes: 20.5 }, { writes: '60' }, { writes: NaN }, { seed: 7 }]) {
    assert.throws(() => create(bad), RangeError, JSON.stringify(bad));
  }
  assert.throws(() => create({ levels: 3 }), error => error instanceof RangeError && /unknown lsm preset field: levels/.test(error.message));
  for (const bad of [null, 'small', 3, [], new Date(0)]) assert.throws(() => create(bad), error => error instanceof RangeError && /preset/.test(error.message), String(bad));
  const t = create(), start = observe(t);
  for (const call of [t => t.setMemtable(5), t => t.setMemtable('8'), t => t.setCompaction(1), t => t.setCompaction('off')]) {
    const v = t.version;
    assert.throws(() => call(t), RangeError);
    assert.equal(t.version, v);
  }
  assert.deepEqual(observe(t), start);
});

test('the state shows only its interface', () => {
  const s = create();
  assert.deepEqual(Object.keys(s).sort(), ['compaction', 'last', 'lastRead', 'levels', 'memtable', 'memtableKeys', 'read', 'reset', 'setCompaction',
    'setMemtable', 'stats', 'version', 'write', 'writes'].sort());
  // handing out a copy: changing what a reader returned changes nothing in the model
  const t = create();
  t.read();
  const r = t.lastRead();
  r.checked.push({ level: 9 }); r.checked[0].level = 9; r.found.level = 9; r.key = 99; r.version = 0;
  t.memtableKeys().push(99); t.levels()[0]?.push({ id: 99, keys: 99 }); t.levels().push([]); t.levels()[1][0].keys = 99;
  t.stats().live = 99;
  const u = create();
  u.read();
  assert.deepEqual(observe(t), observe(u));
});

test('every change raises the version and is the last action', () => {
  const s = create(), kinds = [];
  for (const act of [s => s.write(), s => s.read(), s => s.setMemtable(4), s => s.setCompaction(false), s => s.reset()]) {
    const version = s.version;
    assert.equal(act(s), s.last);
    assert.ok(s.version > version);
    kinds.push(s.last.kind);
  }
  assert.deepEqual(kinds, ['write', 'read', 'memtable', 'compaction', 'reset']);
  // a write's report says how many writes there are now and what the batch flushed and merged
  for (const p of settings()) {
    const t = create({ ...p, writes: 0 });
    let { flushes, merges } = t.stats(), report;
    while ((report = t.write())) {
      assert.deepEqual({ ...report }, { kind: 'write', writes: t.writes, flushed: t.stats().flushes - flushes, merged: t.stats().merges - merges });
      assert.equal(t.lastRead(), null, 'a write clears the last read');
      ({ flushes, merges } = t.stats());
      t.read();
    }
  }
});

test('a returned report cannot change what describe says', () => {
  for (const act of [s => s.write(), s => s.read(), s => s.setMemtable(4), s => s.setCompaction(false), s => s.reset()]) {
    const s = create(), report = act(s), words = describe(s), copy = { ...report };
    assert.ok(Object.isFrozen(report) && report === s.last);
    for (const field of ['kind', 'writes', 'flushed', 'merged', 'key', 'memtable', 'compaction']) assert.throws(() => { report[field] = 99; }, TypeError);
    assert.deepEqual({ ...s.last }, copy);
    assert.deepEqual(describe(s), words);
  }
});

// The numbers each sentence carries, in order, from the model's own state.
function leadOf(s) {
  const kind = s.last?.kind ?? 'reset', w = s.writes;
  if (kind === 'write') return [LIMITS.batch, w];
  if (kind === 'memtable') return w ? [s.memtable, w] : [s.memtable];
  if (kind === 'compaction') return w ? [w] : [];
  if (kind === 'read') {
    const { key, checked, found } = s.lastRead();
    return found.level === MEMTABLE ? [key, 1] : [key, found.level, checked.length, checked.length - 1];
  }
  return w ? [w, LIMITS.keys, s.memtable] : [s.memtable];
}
function factsOf(s) {
  const { live, diskKeys, amplification, meanChecked } = s.stats(), l = s.last;
  const wrote = l?.kind !== 'write' ? [] : l.flushed ? [l.flushed, ...(s.compaction && l.merged ? [l.merged] : [])] : [];
  const held = s.memtableKeys().length, short = diskKeys && diskKeys < s.writes;
  // "just under 1, because", or "of 0.9. It is under 1 because"
  const ratio = !short ? [shown(amplification)] : shown(amplification) >= 1 ? [1] : [shown(amplification), 1];
  return [...wrote, ...(diskKeys ? [diskKeys, s.writes, ...ratio, ...(short && held > 1 ? [held] : [])] : []), ...(live ? [live, shown(meanChecked)] : []), ...(prompt(s) && s.writes < LIMITS.maxWrites ? [LIMITS.batch] : [])];
}
function rowsOf(s) {
  const mem = s.memtableKeys().length;
  return [mem ? [mem, s.memtable] : [s.memtable], ...s.levels().map((files, level) => (files.length ? [level, files.length, sum(files.map(f => f.keys))] : [level]))];
}

// Every state the sweep reaches: each setting at every write count, at its start, after
// a reset and after each kind of change.
function* states(seedList) {
  for (const seed of seedList) for (const p of settings()) for (const writes of batches()) {
    const preset = { ...p, writes, seed };
    yield create(preset);
    const z = create(preset); z.reset(); yield z;
    const r = create(preset); r.read(); yield r;
    if (writes) { const w = create({ ...preset, writes: writes - LIMITS.batch }); w.write(); yield w; w.read(); yield w; }
    const m = create(preset); m.setMemtable(p.memtable); yield m;
    const c = create(preset); c.setCompaction(p.compaction); yield c;
  }
}

test('sentences', () => {
  const met = { memtableRead: 0, fileRead: 0, oneFileRead: 0, nothingOnDisk: 0, noWrites: 0, oneFile: 0, oneKey: 0, oneFlush: 0, oneMerge: 0, noMerge: 0, noFlush: 0, emptyMemtable: 0, emptyLevel: 0, singleFlush: 0 };
  for (const s of states(seeds(6))) {
    const { strong, rest } = describe(s), rows = tallyRows(s), stats = s.stats(), text = `${strong} ${rest}`;
    const all = [text, ...rows.map(row => row.text)].join(' | ');
    assert.doesNotMatch(all, /NaN|undefined|null|Infinity|0 of 0/, all);
    assert.doesNotMatch(all, /(^|[^\d.])1 (writes|keys|files|places|flushes|merges)\b/, `a plural after 1: ${all}`);
    assert.doesNotMatch(all, /\b(1 flushs|flushs)\b/, all);
    assert.doesNotMatch(all, / [-–—] /, `a dash as punctuation: ${all}`);
    assert.match(strong, s.last?.kind === 'write' ? /^\d+ more writes: \d+ in all\.$/ : /^[A-Z].*\.$/, strong);
    const r = s.lastRead();
    if (r?.found.level === MEMTABLE) { met.memtableRead++; assert.match(strong, /^Read key \d+: found in the memtable after checking 1 place\.$/, strong); }
    if (r && r.found.level !== MEMTABLE) {
      met.fileRead++;
      assert.match(strong, new RegExp(`^Read key ${r.key}: found in a file on level ${r.found.level} after checking ${r.checked.length} places, the memtable and ${r.checked.length - 1} files?\\.$`), strong);
      if (r.checked.length === 2) { met.oneFileRead++; assert.match(strong, /the memtable and 1 file\.$/); }
    }
    if (!stats.diskKeys) {
      met.nothingOnDisk++;
      assert.match(rest, /Nothing is on disk yet/, text);
      assert.doesNotMatch(text, /amplification|ratio/, `no ratio before a flush: ${text}`);
      if (s.writes) assert.match(rest, /Nothing is on disk yet: every key written so far is still in the memtable\./, text);
    }
    if (!s.writes) {
      met.noWrites++;
      assert.match(rest, /^(Nothing is on disk yet\.)/, text);
      assert.doesNotMatch(rest, /on average/, text);
    }
    if (stats.diskKeys >= s.writes && stats.diskKeys) {
      assert.match(rest, new RegExp(`written ${stats.diskKeys} keys to disk for ${s.writes} writes, a write amplification of ${shown(stats.amplification)}\\.`), text);
      assert.doesNotMatch(rest, /under 1/, text);
    }
    if (stats.flushes === 1 && !stats.merges) { met.singleFlush++; assert.match(rest, /A single flush has written/, text); }
    if (stats.live) assert.match(rest, new RegExp(`Over the ${stats.live} distinct keys written so far, a read checks ${shown(stats.meanChecked)} places? on average\\.`), text);
    if (s.last?.kind === 'write') {
      const { flushed, merged } = s.last;
      if (!flushed) { met.noFlush++; assert.match(rest, /^They did not fill the memtable, so nothing flushed\./, text); }
      if (flushed === 1) met.oneFlush++;
      if (flushed && s.compaction && !merged) { met.noMerge++; assert.match(rest, /^They caused \d+ flush(es)? and no merge\./, text); }
      if (merged === 1) { met.oneMerge++; assert.match(rest, /^They caused \d+ flush(es)? and 1 merge\./, text); }
      if (flushed && !s.compaction) assert.match(rest, /^They caused \d+ flush(es)?\./, text);
    }
    if (!s.memtableKeys().length) { met.emptyMemtable++; assert.equal(rows[0].text, `Memtable: empty, flushes at ${s.memtable}`); }
    if (rows.some(row => /^Level \d+: no files$/.test(row.text))) met.emptyLevel++;
    if (rows.some(row => /: 1 file,/.test(row.text))) met.oneFile++;
    if (rows[0].text.startsWith('Memtable: 1 key,')) met.oneKey++;
  }
  for (const [what, count] of Object.entries(met)) assert.ok(count > 0, `the sweep met no state with ${what}`);
});

// Fewer keys on disk than writes is not what "amplification" leads a learner to expect, so
// the status says why, giving only the reasons true of the state: a key written again while
// it is still in the memtable reaches disk once, and the keys in the memtable are not on disk.
const AGAIN = 'a key written again while it is still in the memtable reaches disk once';
const waiting = n => (n === 1 ? 'the key now in the memtable is not on disk yet' : `the ${n} keys now in the memtable are not on disk yet`);
test('a write amplification under 1 says why, and its ratio agrees with its counts', () => {
  const met = { short: 0, again: 0, waiting: 0, both: 0, oneWaiting: 0, roundsToOne: 0, atLeastOne: 0 };
  for (const seed of seeds(6)) for (const p of settings()) for (const s of grown(seed, p)) {
    const { diskKeys } = s.stats(), w = s.writes, rest = describe(s).rest, at = `${seed} ${JSON.stringify(p)} at ${w} writes: ${rest}`;
    if (!diskKeys) continue;
    const ratio = rest.match(/a write amplification (?:of (\d+(?:\.\d+)?)\.|(just under 1),)/);
    assert.ok(ratio, at);
    if (diskKeys >= w) {
      met.atLeastOne++;
      assert.ok(Number(ratio[1]) >= 1, at);
      assert.doesNotMatch(rest, /under 1/, at);
      continue;
    }
    met.short++;
    // the ratio never reads as 1 or more beside counts that say less
    assert.ok(ratio[2] || Number(ratio[1]) < 1, at);
    if (ratio[2]) met.roundsToOne++;
    // the reasons that hold, from the reference: writes the flushes took in beyond the keys
    // they wrote, or beyond what the memtable holds now, were overwrites in the memtable
    const ref = reference(seed, p, w), flushed = sum(ref.written.filter(f => !f.merged).map(f => f.data.size)), held = ref.mem.size;
    assert.equal(held, s.memtableKeys().length, at);
    const expected = [...(w > flushed + held ? [AGAIN] : []), ...(held ? [waiting(held)] : [])];
    assert.ok(expected.length, `${at}: no reason holds`);
    // "of 0.9. It is under 1 because …", or "just under 1, because …", which says "under 1" once
    const said = rest.match(ratio[2] ? /just under 1, because (.+?)\.(?: |$)/ : / It is under 1 because (.+?)\.(?: |$)/);
    assert.ok(said, `${at}: the shortfall is not explained`);
    assert.equal(rest.match(/under 1/g).length, 1, `${at}: "under 1" is said again`);
    assert.deepEqual(said[1].split(', and '), expected, at);
    if (expected.includes(AGAIN)) met.again++;
    if (held) met.waiting++;
    if (expected.length === 2) met.both++;
    if (held === 1) met.oneWaiting++;
  }
  for (const [what, count] of Object.entries(met)) assert.ok(count > 0, `the sweep met no state with ${what}`);
});

test('the status leads with what the reader just did', () => {
  const s = create({ writes: 0 });
  assert.equal(describe(s).strong, 'No writes yet; the memtable flushes at 8 keys and compaction is on.');
  assert.equal(describe(s).rest, `Nothing is on disk yet. ${prompt(s)}`);
  assert.equal(prompt(s), 'Write 20 more keys, change the memtable size or switch compaction off, and watch the files a read checks.', 'no read offered with nothing to read');
  s.write();
  assert.equal(describe(s).strong, '20 more writes: 20 in all.');
  s.setMemtable(16);
  assert.equal(describe(s).strong, 'Memtable size set to 16 keys: the 20 writes replayed from the first.');
  s.setCompaction(false);
  assert.equal(describe(s).strong, 'Compaction switched off: the 20 writes replayed from the first.');
  const t = create({ writes: 0 });
  t.setMemtable(4);
  assert.equal(describe(t).strong, 'Memtable size set to 4 keys.');
  t.setCompaction(false);
  assert.equal(describe(t).strong, 'Compaction switched off.');
  // once the reader has changed something, the status no longer asks them to
  assert.equal(prompt(t), '');
  t.reset();
  assert.ok(describe(t).rest.endsWith(` ${prompt(t)}`) && prompt(t));
  assert.equal(prompt(create({ writes: 400, compaction: false })), 'Read a key, change the memtable size or switch compaction on, and watch the files a read checks.', 'no write offered at the limit');
  assert.equal(prompt(create()), 'Write 20 more keys, read a key, change the memtable size or switch compaction off, and watch the files a read checks.');
});

test('every number in describe and tallyRows equals the model\'s own, across every stop, both settings and every batch', () => {
  for (const s of states(seeds(4))) {
    const { strong, rest } = describe(s), at = `${s.last?.kind}: ${strong} ${rest}`;
    assert.deepEqual(numbers(strong), leadOf(s), at);
    assert.deepEqual(numbers(rest), factsOf(s), at);
    const rows = tallyRows(s), levels = s.levels(), mem = s.memtableKeys().length;
    assert.deepEqual(rows.map(row => row.id), ['memtable', ...levels.map((_, l) => `level-${l}`)]);
    assert.deepEqual(rows.map(row => numbers(row.text)), rowsOf(s), at);
    const held = [mem, ...levels.map(files => sum(files.map(f => f.keys)))], total = sum(held);
    assert.deepEqual(rows.map(row => row.fraction), held.map(n => (total ? n / total : 0)), at);
    // the places the last read checked are the thing to watch, as on the floor
    const checked = new Set((s.lastRead()?.checked ?? []).map(p => p.level));
    assert.deepEqual(rows.map(row => row.color), [MEMTABLE, ...levels.keys()].map(l => (checked.has(l) ? ACCENT : COLORS[0])), at);
  }
});

test('headline is the mean places a read checks at the start state', () => {
  for (const seed of seeds(20)) {
    assert.equal(headline(seed), create({ seed }).stats().meanChecked, seed);
    assert.equal(headline(seed, { compaction: false }), create({ compaction: false, seed }).stats().meanChecked, seed);
    assert.equal(headline(seed, { memtable: 4, writes: 400 }), create({ memtable: 4, writes: 400, seed }).stats().meanChecked, seed);
  }
  assert.ok(seeds(50).some(seed => headline(seed) !== headline('seed-0')), 'the headline varies with the seed');
  assert.ok(seeds(50).some(seed => headline(seed, { compaction: false }) !== headline('seed-0', { compaction: false })));
});

test('calibration over 1,000 seeds takes seconds and picks a seed in the middle half', async () => {
  const started = Date.now();
  const result = await calibrate('lsm');
  assert.ok(Date.now() - started < 30000, `calibration took ${Date.now() - started} ms`);
  assert.equal(result.seeds, 1000);
  assert.ok(result.low <= result.value && result.value <= result.high);
  assert.equal(headline(result.seed), result.value);
});

test('the seed is typical', async () => {
  assert.equal(SEED, await chooseSeed('lsm'));
});

test('each lsm entry\'s start state is typical', () => entriesAreTypical('lsm', { headline, SEED }));

test('the start state reads as pinned', () => {
  const s = create();
  assert.deepEqual(s.memtableKeys(), [43, 50]);
  assert.deepEqual(shape(s), [[8, 8, 8], [26]]);
  assert.deepEqual(s.stats(), { live: 35, flushes: 7, merges: 1, diskKeys: 82, amplification: 82 / 60, meanChecked: 127 / 35 });
  assert.deepEqual(tallyRows(s).map(r => [r.text, r.fraction]), [
    ['Memtable: 2 keys, flushes at 8', 2 / 52],
    ['Level 0: 3 files, 24 keys', 24 / 52],
    ['Level 1: 1 file, 26 keys', 26 / 52],
  ]);
  assert.deepEqual(describe(s), {
    strong: 'There have been 60 writes so far, each to one of 60 keys; the memtable flushes at 8 keys and compaction is on.',
    rest: 'Flushes and merges have written 82 keys to disk for 60 writes, a write amplification of 1.4. Over the 35 distinct keys written so far, a read checks 3.6 places on average. Write 20 more keys, read a key, change the memtable size or switch compaction off, and watch the files a read checks.',
  });
  assert.equal(headline(SEED), 127 / 35);
  // the first read goes past the memtable and two newer files to the oldest file on level 0
  s.read();
  assert.deepEqual(where(s, s.lastRead().found), { level: 0, at: 0 });
  assert.equal(describe(s).strong, 'Read key 6: found in a file on level 0 after checking 4 places, the memtable and 3 files.');
  assert.deepEqual(tallyRows(s).map(r => r.color), [ACCENT, ACCENT, COLORS[0]]);

  const off = create({ compaction: false });
  assert.deepEqual(shape(off), [[8, 8, 8, 8, 8, 8, 8]]);
  assert.deepEqual(off.stats(), { live: 35, flushes: 7, merges: 0, diskKeys: 56, amplification: 56 / 60, meanChecked: 150 / 35 });
  assert.deepEqual(tallyRows(off).map(r => [r.text, r.fraction]), [['Memtable: 2 keys, flushes at 8', 2 / 58], ['Level 0: 7 files, 56 keys', 56 / 58]]);
  assert.deepEqual(describe(off), {
    strong: 'There have been 60 writes so far, each to one of 60 keys; the memtable flushes at 8 keys and compaction is off.',
    rest: 'Flushes have written 56 keys to disk for 60 writes, a write amplification of 0.9. It is under 1 because a key written again while it is still in the memtable reaches disk once, and the 2 keys now in the memtable are not on disk yet. Over the 35 distinct keys written so far, a read checks 4.3 places on average. Write 20 more keys, read a key, change the memtable size or switch compaction on, and watch the files a read checks.',
  });
  assert.equal(headline(SEED, { compaction: false }), 150 / 35);
});
