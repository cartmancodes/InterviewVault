// Rules of the count-min sandbox: a grid of counters that estimates how often each
// item turned up, and only ever overcounts. No DOM and no three.js: the scene reads
// this state and draws it, and the tests and the calibration script import it directly.
import { COLORS, ACCENT } from '../kit.js';
import { hash32, stream, pick } from '../seeded.js';

export const LIMITS = { widthStops: [4, 8, 16, 32, 64], depthStops: [1, 2, 3, 4, 5], batch: 200, maxEvents: 2000, items: 100, top: 5 };
// Chosen to be typical, not flattering: `node tools/calibrate-sandbox.mjs count-min`
// measures the probed item's overcount at the default start state for seed-0 to
// seed-999 and picks the lowest seed inside the middle half. Over the 1,000 seeds the
// overcount ran from 13 to 39, with [Q1, median, Q3] = [22, 25, 28]; seed-0 gives 27
// (item 1 seen 32 times, estimated 59). The registry's second entry (16 columns, 4 rows,
// 400 events, videos) has [Q1, median, Q3] = [7, 9, 11] and seed-0 gives 8, so it is
// typical there too and needs no seed of its own; if a preset ever stops being typical
// under this seed, that entry carries its own, chosen the same way:
// `node tools/calibrate-sandbox.mjs count-min <entry-id>`.
export const SEED = 'seed-0';
// Full height for drawing the counters moves only in doublings, so counting never makes a
// bar shorter unless the whole scale steps. A counter holds at most every event, so the last
// step covers any state; the largest any shipped start reaches is 859 (4 columns, 5 rows, 2,000 events).
export const SCALE_STEPS = [50, 100, 200, 400, 800, 1600, 3200];

const PRESET_FIELDS = ['width', 'depth', 'events', 'noun', 'seed'];
// Item i turns up in proportion to 1 / (i + 1): a few items are common, most are rare.
const WEIGHTS = Array.from({ length: LIMITS.items }, (_, i) => 1 / (i + 1));

const within = (stops, value, name) => {
  if (!stops.includes(value)) throw new RangeError(`${name} must be one of ${stops.join(', ')}`);
};

// The events for a seed, generated once: one weighted draw each, for the longest run.
// Counting more events reveals later ones; changing the grid re-reads the same events.
const eventsFor = seed => {
  const next = stream(seed);
  return Array.from({ length: LIMITS.maxEvents }, () => pick(next, WEIGHTS));
};

class Sketch {
  constructor(start, seed) {
    this.initial = { ...start };
    this.seed = seed;
    this.noun = start.noun;
    this.stream = eventsFor(seed);
    this.version = 0;
    this.restore();
    this.last = null;
  }

  restore() {
    const { width, depth, events } = this.initial;
    Object.assign(this, { width, depth, events });
    this.probed = this.top()[0].id;
  }

  changed(report) {
    this.version++;
    this.last = report;
    return report;
  }

  // The counters and the exact counts, rebuilt from the events so far whenever the grid or
  // the number of events differs from the last build. Keyed on those three numbers, not on
  // `version`, so a reader that runs between an assignment and `changed()` is never stale.
  built() {
    const key = `${this.width}:${this.depth}:${this.events}`;
    if (this.cacheKey !== key) {
      const { width, depth } = this;
      const cells = Array.from({ length: depth }, () => Array(width).fill(0));
      const counts = Array(LIMITS.items).fill(0);
      for (const id of this.stream.slice(0, this.events)) {
        counts[id]++;
        for (let r = 0; r < depth; r++) cells[r][this.column(id, r)]++;
      }
      this.cache = { cells, counts };
      this.cacheKey = key;
    }
    return this.cache;
  }

  column(id, row) { return hash32(`${id}:${row}`) % this.width; }

  cells() { return this.built().cells.map(row => [...row]); }

  cellsOf(id) { return Array.from({ length: this.depth }, (_, r) => this.column(id, r)); }

  trueCount(id) { return this.built().counts[id]; }

  // The lowest counter the item reaches: never below its true count.
  estimate(id) {
    const { cells } = this.built();
    return Math.min(...this.cellsOf(id).map((c, r) => cells[r][c]));
  }

  ranked(score) {
    return Array.from({ length: LIMITS.items }, (_, i) => i).sort((a, b) => score(b) - score(a) || a - b).slice(0, LIMITS.top);
  }

  top() {
    return this.ranked(id => this.trueCount(id)).map(id => ({
      id, name: `${this.noun} ${id + 1}`, count: this.trueCount(id), estimate: this.estimate(id), over: this.estimate(id) - this.trueCount(id),
    }));
  }

  // The items sure to be among the five highest estimates however ties fall: each one turned
  // up, and fewer than five others that turned up are estimated at or above it. Items never
  // seen are not ranked, and an item tied with one outside the five is left out with it.
  estimatedTop() {
    const seen = Array.from({ length: LIMITS.items }, (_, i) => i).filter(id => this.trueCount(id) > 0);
    const at = seen.map(id => this.estimate(id));
    return seen.filter((id, i) => at.filter((e, j) => j !== i && e >= at[i]).length < LIMITS.top)
      .sort((a, b) => this.estimate(b) - this.estimate(a) || a - b);
  }

  // How many of the truly most frequent items are in the estimated top five.
  recovered() {
    const truth = this.top().map(t => t.id);
    return this.estimatedTop().filter(id => truth.includes(id)).length;
  }

  distinct() { return this.built().counts.filter(n => n > 0).length; }

  // The smallest scale step at or above the largest counter.
  scaleTop() {
    const most = Math.max(...this.built().cells.flat());
    return SCALE_STEPS.find(n => n >= most);
  }

  setWidth(w) {
    within(LIMITS.widthStops, w, 'width');
    this.width = w;
    return this.changed({ kind: 'width' });
  }

  setDepth(d) {
    within(LIMITS.depthStops, d, 'depth');
    this.depth = d;
    return this.changed({ kind: 'depth' });
  }

  probe(id) {
    if (!this.top().some(t => t.id === id)) throw new RangeError(`probe must be one of the ${LIMITS.top} most frequent ${this.noun}s`);
    this.probed = id;
    return this.changed({ kind: 'probe' });
  }

  // Counts a batch of events. The item being estimated stays the item being estimated
  // unless it drops out of the true top five; then the most frequent takes its place.
  count() {
    const added = Math.min(LIMITS.batch, LIMITS.maxEvents - this.events);
    if (added <= 0) return null;
    this.events += added;
    const left = this.top().some(t => t.id === this.probed) ? undefined : this.probed;
    if (left !== undefined) this.probed = this.top()[0].id;
    return this.changed({ kind: 'count', added, events: this.events, ...(left === undefined ? {} : { left }) });
  }

  reset() {
    this.restore();
    return this.changed({ kind: 'reset' });
  }
}

export function create(preset = {}) {
  if (preset === null || typeof preset !== 'object' || Array.isArray(preset)) throw new RangeError('count-min preset must be an object');
  const unknown = Object.keys(preset).filter(field => !PRESET_FIELDS.includes(field));
  if (unknown.length) throw new RangeError(`unknown count-min preset field: ${unknown.join(', ')}`);
  const { width = 8, depth = 2, events = 200, noun = 'item', seed = SEED } = preset;
  within(LIMITS.widthStops, width, 'width');
  within(LIMITS.depthStops, depth, 'depth');
  if (!Number.isInteger(events) || events <= 0 || events % LIMITS.batch || events > LIMITS.maxEvents) {
    throw new RangeError(`events must be a multiple of ${LIMITS.batch} from ${LIMITS.batch} to ${LIMITS.maxEvents}`);
  }
  if (typeof noun !== 'string' || !noun) throw new RangeError('noun must be a word');
  if (typeof seed !== 'string') throw new RangeError('seed must be a string');
  return new Sketch({ width, depth, events, noun }, seed);
}

// The probed item's overcount at a preset's start state (the default preset if none):
// what calibration measures.
export const headline = (seed, preset = {}) => create({ ...preset, seed }).top()[0].over;

// ---- reader-facing sentences -------------------------------------------------

const counted = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const capital = word => word[0].toUpperCase() + word.slice(1);
const name = (s, id) => `${capital(s.noun)} ${id + 1}`;
const howWrong = over => over === 0 ? 'exactly right' : `${over} too many`;

// The probed item: how often it turned up, and what the sketch says.
const estimateLine = s => {
  const { count, estimate, over } = s.top().find(t => t.id === s.probed);
  return `${name(s, s.probed)} was seen ${counted(count, 'time')} and the sketch estimates ${estimate}, ${howWrong(over)}.`;
};

const article = word => /^[aeiou]/i.test(word) ? 'an' : 'a';
const recoveredLine = s => `The estimated top ${LIMITS.top} holds ${s.recovered()} of the true top ${LIMITS.top}, counting a tie with ${article(s.noun)} ${s.noun} outside it as a miss.`;

const countersLine = s => `${s.depth} × ${s.width} = ${s.depth * s.width} counters for ${counted(s.distinct(), `different ${s.noun}`)}.`;

// The three facts every status carries, after the line that says what just happened.
const facts = s => [estimateLine(s), recoveredLine(s), countersLine(s)];

export function describe(s) {
  const kind = s.last?.kind ?? 'reset';
  const sentence = (strong, ...rest) => ({ strong, rest: rest.filter(Boolean).join(' ') });
  if (kind === 'count') {
    const gone = s.last.left === undefined ? null
      : `${name(s, s.last.left)} left the top ${LIMITS.top}, so ${name(s, s.probed)} is now the one being estimated.`;
    return sentence(`${s.last.added} more events, ${s.events} in all.`, gone, ...facts(s));
  }
  if (kind === 'width') return sentence(`${s.width} columns in each row.`, ...facts(s));
  if (kind === 'depth') {
    return sentence(s.depth === 1 ? `1 row: the estimate is that row's counter.` : `${s.depth} rows: the estimate is the lowest of ${s.depth} counters.`, ...facts(s));
  }
  if (kind === 'probe') return sentence(`Estimating ${name(s, s.probed)}.`, ...facts(s));
  return sentence(`${counted(s.events, 'event')} counted.`, ...facts(s), 'Change the width or depth and watch the estimate.');
}

// One row per truly frequent item. Every bar is its estimate over the largest estimate
// of the five, and the item being estimated says so in words as well as in the accent.
export function tallyRows(s) {
  const top = s.top(), biggest = Math.max(...top.map(t => t.estimate));
  return top.map(t => ({
    id: `top-${t.id + 1}`, color: t.id === s.probed ? ACCENT : COLORS[0],
    text: `${capital(t.name)}: seen ${counted(t.count, 'time')}, estimated ${t.estimate}, ${t.over === 0 ? 'exact' : `${t.over} too many`}${t.id === s.probed ? ', the one being estimated' : ''}`,
    fraction: t.estimate / biggest,
  }));
}
