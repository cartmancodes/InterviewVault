// Rules of the lsm sandbox: a log-structured merge tree the reader fills with writes, its
// memtable flushed to level 0 and compacted down the levels. Bloom filters are not modelled.
// No DOM and no three.js: the scene draws this state, and the tests and the calibration
// script import it directly.
import { COLORS, ACCENT } from '../kit.js';
import { stream } from '../seeded.js';
import { counted, capital, within, checkPreset } from '../model.js';

export const LIMITS = { memtableStops: [4, 8, 16], batch: 20, maxWrites: 400, keys: 60, fanIn: 4 };
// Chosen to be typical, not flattering: `node tools/calibrate-sandbox.mjs lsm` measures the
// mean places a read checks at the default start state for seed-0 to seed-999 and picks the
// lowest seed inside the middle half. It ran from 2.66 to 4, with [Q1, Q3] = [3.07, 3.78];
// seed-0 gives 3.81 and seed-7 gives 3.63. With compaction off it ran from 2.94 to 4.8, with
// [Q1, Q3] = [3.79, 4.38], and seed-7 gives 4.29, so it is typical there too.
export const SEED = 'seed-7';

const PRESET_FIELDS = ['memtable', 'compaction', 'writes', 'seed'];
const MEMTABLE = -1;
const SETTINGS = LIMITS.memtableStops.length * 2;

const checkSwitch = on => { if (typeof on !== 'boolean') throw new RangeError('compaction must be on (true) or off (false)'); };

export function create(preset = {}) {
  checkPreset('lsm', preset, PRESET_FIELDS);
  const { memtable: m = 8, compaction: c = true, writes: w = 60, seed = SEED } = preset;
  within(LIMITS.memtableStops, m, 'memtable');
  checkSwitch(c);
  if (!Number.isInteger(w) || w < 0 || w > LIMITS.maxWrites || w % LIMITS.batch) throw new RangeError(`writes must be a multiple of ${LIMITS.batch} from 0 to ${LIMITS.maxWrites}`);
  if (typeof seed !== 'string') throw new RangeError('seed must be a string');

  // Write n sets key keyAt[n - 1] to version n: the same keys whatever the settings.
  const draw = stream(seed), keyAt = Array.from({ length: LIMITS.maxWrites }, () => Math.floor(draw() * LIMITS.keys));
  let memtable, compaction, writes, version = 0, last = null;
  // The tree: the memtable maps a key to its version; each level lists its files oldest first.
  let mem, levels, flushes, merges, diskKeys, made, tag, nextRead, seen;

  // A file's id counts the files made under these settings, with the settings folded in, so
  // an id always names the same file: never one merged away, nor one from another setting.
  const file = (level, data) => {
    (levels[level] ??= []).push({ id: made++ * SETTINGS + tag, data });
    diskKeys += data.size;
  };
  const writeOne = () => {
    writes++;
    mem.set(keyAt[writes - 1], writes);
    if (mem.size < memtable) return;
    file(0, mem);
    mem = new Map();
    flushes++;
    // A merge adds a file only to the next level, which the loop comes to next.
    for (let l = 0; compaction && l < levels.length; l++) {
      if (levels[l].length < LIMITS.fanIn) continue;
      const merged = new Map();
      // oldest first, so a newer version replaces an older one
      for (const f of levels[l]) for (const [k, v] of f.data) merged.set(k, v);
      levels[l] = [];
      file(l + 1, merged);
      merges++;
    }
  };
  // The tree again from the first write under the current settings, and the reads from the first.
  const replay = count => {
    mem = new Map(); levels = []; flushes = merges = diskKeys = made = writes = 0; seen = null;
    tag = LIMITS.memtableStops.indexOf(memtable) * 2 + Number(compaction);
    nextRead = stream(`${seed}/read`);
    while (writes < count) writeOne();
  };
  const restore = () => { memtable = m; compaction = c; replay(w); };
  restore();

  const liveKeys = () => [...new Set(keyAt.slice(0, writes))].sort((a, b) => a - b);
  // The places a read of `key` checks, in order, up to the first that holds it. Each level's
  // files are newer than the next level's, so that one holds the newest version.
  const checks = key => {
    const places = [{ level: MEMTABLE }];
    if (mem.has(key)) return places;
    for (let l = 0; l < levels.length; l++) {
      for (let i = levels[l].length - 1; i >= 0; i--) {
        places.push({ level: l, id: levels[l][i].id });
        if (levels[l][i].data.has(key)) return places;
      }
    }
    return places;
  };
  // A report is frozen, so nothing outside can change what `describe` reads from it.
  const changed = report => { version++; return last = Object.freeze(report); };

  return {
    get memtable() { return memtable; },
    get compaction() { return compaction; },
    get writes() { return writes; },
    get version() { return version; },
    get last() { return last; },
    write() {
      if (writes >= LIMITS.maxWrites) return null;
      const before = { flushes, merges };
      for (let i = 0; i < LIMITS.batch; i++) writeOne();
      // the files the last read checked may be merged away, so the read is no longer shown
      seen = null;
      return changed({ kind: 'write', writes, flushed: flushes - before.flushes, merged: merges - before.merges });
    },
    setMemtable(n) {
      within(LIMITS.memtableStops, n, 'memtable');
      memtable = n;
      replay(writes);
      return changed({ kind: 'memtable', memtable });
    },
    setCompaction(on) {
      checkSwitch(on);
      compaction = on;
      replay(writes);
      return changed({ kind: 'compaction', compaction });
    },
    // The next key of a seeded sequence over the keys written so far.
    read() {
      const keys = liveKeys();
      if (!keys.length) return null;
      const key = keys[Math.floor(nextRead() * keys.length)], checked = checks(key), found = checked.at(-1);
      seen = { key, version: (found.level === MEMTABLE ? mem : levels[found.level].find(f => f.id === found.id).data).get(key), checked };
      return changed({ kind: 'read', key, checked: checked.length });
    },
    reset() {
      restore();
      return changed({ kind: 'reset' });
    },
    memtableKeys: () => [...mem.keys()].sort((a, b) => a - b),
    levels: () => levels.map(files => files.map(f => ({ id: f.id, keys: f.data.size }))),
    lastRead: () => seen && { key: seen.key, version: seen.version, checked: seen.checked.map(p => ({ ...p })), found: { ...seen.checked.at(-1) } },
    stats() {
      const keys = liveKeys(), checked = keys.reduce((t, k) => t + checks(k).length, 0);
      return {
        live: keys.length, flushes, merges, diskKeys,
        amplification: writes ? diskKeys / writes : 0,
        meanChecked: keys.length ? checked / keys.length : 0,
      };
    },
  };
}

// The mean places a read checks over every live key, at a preset's start state (the default
// preset if none): what calibration measures.
export const headline = (seed, preset = {}) => create({ ...preset, seed }).stats().meanChecked;

// ---- reader-facing sentences -------------------------------------------------

const flushCount = n => (n === 1 ? '1 flush' : `${n} flushes`);
// A mean or a ratio, to one decimal.
const shown = x => Math.round(x * 10) / 10;
const setting = s => `the memtable flushes at ${s.memtable} keys and compaction is ${s.compaction ? 'on' : 'off'}`;

function lead(s) {
  const kind = s.last?.kind ?? 'reset', w = s.writes, replayed = w ? `: the ${w} writes replayed from the first` : '';
  if (kind === 'write') return `Wrote ${LIMITS.batch} more keys: ${w} writes in all.`;
  if (kind === 'memtable') return `Memtable size set to ${s.memtable} keys${replayed}.`;
  if (kind === 'compaction') return `Compaction switched ${s.compaction ? 'on' : 'off'}${replayed}.`;
  if (kind === 'read') {
    const { key, checked, found } = s.lastRead(), n = checked.length;
    return found.level === MEMTABLE ? `Read key ${key}: found in the memtable after checking 1 place.`
      : `Read key ${key}: found in a file on level ${found.level} after checking ${n} places, the memtable and ${counted(n - 1, 'file')}.`;
  }
  return w ? `There have been ${w} writes so far, each to one of ${LIMITS.keys} keys; ${setting(s)}.` : `No writes yet; ${setting(s)}.`;
}

function writeLine(s) {
  const { flushed, merged } = s.last;
  if (!flushed) return 'They did not fill the memtable, so nothing flushed.';
  return `They caused ${flushCount(flushed)}${s.compaction ? ` and ${merged ? counted(merged, 'merge') : 'no merge'}` : ''}.`;
}

function diskLine(s, { flushes, merges, diskKeys, amplification }) {
  const w = s.writes, held = s.memtableKeys().length, x = shown(amplification);
  if (!diskKeys) return `Nothing is on disk yet${w ? ': every key written so far is still in the memtable' : ''}.`;
  const who = merges ? 'Flushes and merges have' : flushes === 1 ? 'A single flush has' : 'Flushes have';
  if (diskKeys >= w) return `${who} written ${diskKeys} keys to disk for ${w} writes, a write amplification of ${x}.`;
  // Only the reasons that hold: a flush writes `memtable` keys, so any write beyond those and
  // the keys held now was an overwrite.
  const why = [w > flushes * s.memtable + held && 'a key written again while it is still in the memtable reaches disk once',
    held && (held === 1 ? 'the key now in the memtable is not on disk yet' : `the ${held} keys now in the memtable are not on disk yet`)].filter(Boolean);
  return `${who} written ${diskKeys} keys to disk for ${w} writes, a write amplification ${x < 1 ? `of ${x}` : 'just under 1'}. It is under 1 because ${why.join(', and ')}.`;
}

const meanLine = ({ live, meanChecked }, m = shown(meanChecked)) =>
  live ? `Over the ${live} distinct keys written so far, a read checks ${m} ${m === 1 ? 'place' : 'places'} on average.` : '';

// The closing sentence that asks the reader to use the controls: only the start state has
// it, and it offers only what the controls can do there.
export function prompt(s) {
  if ((s.last?.kind ?? 'reset') !== 'reset') return '';
  const acts = [s.writes < LIMITS.maxWrites && `write ${LIMITS.batch} more keys`, s.writes > 0 && 'read a key', 'change the memtable size',
    `switch compaction ${s.compaction ? 'off' : 'on'}`].filter(Boolean);
  return `${capital(`${acts.slice(0, -1).join(', ')} or ${acts.at(-1)}`)}, and watch the files a read checks.`;
}

export function describe(s) {
  const stats = s.stats();
  return { strong: lead(s), rest: [s.last?.kind === 'write' && writeLine(s), diskLine(s, stats), meanLine(stats), prompt(s)].filter(Boolean).join(' ') };
}

// The memtable, then each level that has ever held a file: its files and keys. A bar is a
// share of every key the tree holds, and the places the last read checked are the thing to
// watch, as on the floor.
export function tallyRows(s) {
  const mem = s.memtableKeys().length, levels = s.levels().map(files => ({ files: files.length, keys: files.reduce((t, f) => t + f.keys, 0) }));
  const total = levels.reduce((t, l) => t + l.keys, mem), checked = new Set((s.lastRead()?.checked ?? []).map(p => p.level));
  const row = (id, level, text, keys) => ({ id, color: checked.has(level) ? ACCENT : COLORS[0], text, fraction: total ? keys / total : 0 });
  return [
    row('memtable', MEMTABLE, `Memtable: ${mem ? counted(mem, 'key') : 'empty'}, flushes at ${s.memtable}`, mem),
    ...levels.map(({ files, keys }, l) => row(`level-${l}`, l, `Level ${l}: ${files ? `${counted(files, 'file')}, ${counted(keys, 'key')}` : 'no files'}`, keys)),
  ];
}
