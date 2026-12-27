// Rules of the shard-load sandbox: where each request lands under a shard key.
// No DOM and no three.js: the scene reads this state and draws it, and the tests
// and the calibration script import it directly.
import { COLORS, ACCENT } from '../kit.js';
import { hash32, stream, pick } from '../seeded.js';

// `keys` is the id pool: large enough that hashing it puts about a quarter of the ids
// on each of four shards, so what is left uneven is the sample, as at real scale.
export const LIMITS = { shardStops: [2, 3, 4, 6, 8], hotStops: [0, 10, 25, 50], splitStops: [1, 2, 4, 8],
  batch: 100, startRequests: 200, maxRequests: 600, keys: 20000 };
export const STRATEGIES = ['hash', 'time', 'category', 'none'];
// How often each of the eight categories turns up, in percent.
export const CATEGORY_WEIGHTS = [40, 20, 12, 10, 8, 5, 3, 2];
// Chosen to be typical, not flattering: `node tools/calibrate-sandbox.mjs shard-load`
// measures the busiest shard's share at the default start state for seed-0 to
// seed-999 and picks the lowest seed inside the middle half. Over the 1,000 seeds
// the share ran from 0.33 to 0.55, with [Q1, median, Q3] = [0.415, 0.435, 0.46];
// seed-1 gives 0.445 (89 of 200 requests on one of four shards). A registry entry
// whose own preset this seed is not typical for carries its own `seed`, chosen
// the same way: `node tools/calibrate-sandbox.mjs shard-load <entry-id>`.
export const SEED = 'seed-1';

const LABELS = { hash: 'Hashed id', time: 'Time-ordered key', category: 'Category', none: 'No key' };
const PRESET_FIELDS = ['strategy', 'strategies', 'shards', 'hotShare', 'split', 'unit', 'item', 'labels', 'seed'];

const within = (stops, value, name) => {
  if (!stops.includes(value)) throw new RangeError(`${name} must be one of ${stops.join(', ')}`);
};

// The request list for a seed, generated once: a key, a category and a roll for
// each of the longest run's requests, after the one hot category. Changing a
// knob re-routes these same requests.
function requestsFor(seed) {
  const next = stream(seed);
  const hotCategory = pick(next, CATEGORY_WEIGHTS);
  const list = Array.from({ length: LIMITS.maxRequests }, () => ({
    key: Math.floor(next() * LIMITS.keys), category: pick(next, CATEGORY_WEIGHTS), roll: next(),
  }));
  return { hotCategory, list };
}

// The shard a hot key (or one of its sub-keys) hashes to.
const subKeyShard = (j, split, shards) => hash32(split === 1 ? 'hot' : `hot-${j}`) % shards;

class Load {
  constructor(start, seed) {
    this.initial = { ...start };
    this.seed = seed;
    Object.assign(this, { strategies: start.strategies, unit: start.unit, item: start.item, labels: start.labels });
    const { hotCategory, list } = requestsFor(seed);
    this.hotCategory = hotCategory;
    this.requests = list;
    this.version = 0;
    this.restore();
    this.last = null;
  }

  restore() {
    const { strategy, shards, hotShare, split } = this.initial;
    Object.assign(this, { strategy, shards, hotShare, split, total: LIMITS.startRequests });
  }

  changed(report) {
    this.version++;
    this.last = report;
    return report;
  }

  // Where each of the requests so far lands, with its height in that shard's stack.
  placements() {
    if (this.cacheVersion !== this.version) {
      const { strategy, shards, hotShare, split } = this;
      const height = Array(shards).fill(0);
      let hotTurn = 0;
      this.cache = this.requests.slice(0, this.total).map((r, id) => {
        const hot = r.roll < hotShare / 100;
        let shard;
        if (strategy === 'hash') shard = hot ? subKeyShard(hotTurn++ % split, split, shards) : hash32(`key-${r.key}`) % shards;
        else if (strategy === 'time') shard = shards - 1;
        else if (strategy === 'category') shard = (hot ? this.hotCategory : r.category) % shards;
        else shard = id % shards;
        return { id, shard, slot: height[shard]++, hot };
      });
      this.cacheVersion = this.version;
    }
    return this.cache.map(p => ({ ...p }));
  }

  counts() {
    const counts = Array(this.shards).fill(0);
    for (const p of this.placements()) counts[p.shard]++;
    return counts;
  }

  hotCounts() {
    const counts = Array(this.shards).fill(0);
    for (const p of this.placements()) if (p.hot) counts[p.shard]++;
    return counts;
  }

  // The fullest shard, the first one on a tie, and its share of all requests.
  busiest() {
    const counts = this.counts();
    const count = Math.max(...counts);
    return { shard: counts.indexOf(count), count, share: count / this.total };
  }

  // What reading the hot key costs: how many sub-keys, on how many distinct shards.
  fanout() {
    if (this.strategy !== 'hash') return { subKeys: 1, shards: 1 };
    const where = new Set(Array.from({ length: this.split }, (_, j) => subKeyShard(j, this.split, this.shards)));
    return { subKeys: this.split, shards: where.size };
  }

  setStrategy(strategy) {
    if (!this.strategies.includes(strategy)) throw new RangeError(`strategy must be one of ${this.strategies.join(', ')}`);
    this.strategy = strategy;
    return this.changed({ kind: 'strategy' });
  }

  setShards(n) {
    within(LIMITS.shardStops, n, 'shards');
    this.shards = n;
    return this.changed({ kind: 'shards' });
  }

  setHotShare(percent) {
    within(LIMITS.hotStops, percent, 'hot share');
    this.hotShare = percent;
    return this.changed({ kind: 'hot' });
  }

  // Only the hash strategy can split a key; under any other it is refused.
  setSplit(k) {
    if (this.strategy !== 'hash') return null;
    within(LIMITS.splitStops, k, 'split');
    this.split = k;
    return this.changed({ kind: 'split' });
  }

  send() {
    const added = Math.min(LIMITS.batch, LIMITS.maxRequests - this.total);
    if (added <= 0) return null;
    this.total += added;
    return this.changed({ kind: 'send', added, total: this.total });
  }

  reset() {
    this.restore();
    return this.changed({ kind: 'reset' });
  }
}

export function create(preset = {}) {
  if (preset === null || typeof preset !== 'object' || Array.isArray(preset)) throw new RangeError('shard-load preset must be an object');
  const unknown = Object.keys(preset).filter(field => !PRESET_FIELDS.includes(field));
  if (unknown.length) throw new RangeError(`unknown shard-load preset field: ${unknown.join(', ')}`);
  const { strategy = 'hash', strategies = ['hash', 'time', 'category'], shards = 4, hotShare = 25, split = 1,
    unit = 'shard', item = 'request', labels = {}, seed = SEED } = preset;
  if (!Array.isArray(strategies) || !strategies.length) throw new RangeError(`strategies must be a list from ${STRATEGIES.join(', ')}`);
  const bad = strategies.filter(s => !STRATEGIES.includes(s));
  if (bad.length) throw new RangeError(`strategies must be a list from ${STRATEGIES.join(', ')}, not ${bad.join(', ')}`);
  if (!strategies.includes(strategy)) throw new RangeError(`strategy must be one of ${strategies.join(', ')}, not ${JSON.stringify(strategy)}`);
  within(LIMITS.shardStops, shards, 'shards');
  within(LIMITS.hotStops, hotShare, 'hot share');
  within(LIMITS.splitStops, split, 'split');
  return new Load({ strategy, strategies: [...strategies], shards, hotShare, split, unit, item, labels: { ...LABELS, ...labels } }, seed);
}

// The busiest shard's share at a preset's start state (the default preset if none):
// what calibration measures.
export const headline = (seed, preset = {}) => create({ ...preset, seed }).busiest().share;

// ---- reader-facing sentences -------------------------------------------------

export const counted = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const plural = word => `${word}s`;
export const capital = word => word[0].toUpperCase() + word.slice(1);
const name = (s, i) => `${capital(s.unit)} ${i + 1}`;
// A shard's share as the tally and every sentence show it: its own count as a whole percent of
// the total, so equal counts read the same. A shard that holds anything never reads 0%.
const share = (count, total) => {
  const whole = Math.round(100 * count / total);
  return whole === 0 && count > 0 ? 'under 1%' : `${whole}%`;
};
const listed = ns => ns.length === 1 ? `${ns[0]}` : `${ns.slice(0, -1).join(', ')} and ${ns.at(-1)}`;

// The fullest shards. One is named busiest, with the share the tally shows. Shards that tie
// are named together, by count alone.
const fullest = s => {
  const counts = s.counts(), most = Math.max(...counts), tied = counts.flatMap((n, i) => n === most ? [i + 1] : []);
  return { most, tied, all: tied.length === s.shards, share: share(most, s.total) };
};
const tieLine = (s, { most, tied, all }) => all
  ? `${s.shards === 2 ? `Both ${plural(s.unit)} hold` : `Every ${s.unit} holds`} ${most} of ${s.total}`
  : `${capital(plural(s.unit))} ${listed(tied)} tie for the most, with ${most} of ${s.total} each`;
const busyLine = s => {
  const f = fullest(s);
  return f.tied.length > 1 ? `${tieLine(s, f)}.` : `${name(s, f.tied[0] - 1)} is busiest with ${f.most} of ${s.total}, ${f.share}.`;
};
const lower = text => text[0].toLowerCase() + text.slice(1);
const mostLine = s => {
  const f = fullest(s);
  return f.tied.length > 1 ? lower(tieLine(s, f)) : `the busiest ${s.unit} takes ${f.share}`;
};

// The requests in the sample that are for the one hot key.
const hotTotal = s => s.hotCounts().reduce((a, b) => a + b, 0);

// With no key, a key's requests go wherever the turn falls, and order is kept only within a
// shard, so theirs is no longer guaranteed. The model places requests and does not deliver them,
// so it never says that any arrived out of order. Said only when the sample really puts one key
// on more than one shard.
const orderNote = s => {
  const where = new Map();
  for (const p of s.placements()) {
    const key = p.hot ? 'hot' : s.requests[p.id].key;
    where.set(key, (where.get(key) ?? new Set()).add(p.shard));
  }
  const items = capital(plural(s.item));
  if (s.hotShare) return where.get('hot')?.size > 1 ? `${items} for the hot key land on more than one ${s.unit}, so their order is no longer guaranteed.` : null;
  return [...where.values()].some(set => set.size > 1) ? `${items} that share a key land on different ${plural(s.unit)}, so their order is no longer guaranteed.` : null;
};

// What happens to the hot key, said only when there is one and the strategy sees it,
// and under no key, what happens to the order of one key's requests.
const hotNote = s => {
  if (s.strategy === 'none') return orderNote(s);
  if (!s.hotShare) return null;
  if (s.strategy === 'category') return `The hot key stays with its category, on one ${s.unit}.`;
  if (s.strategy !== 'hash') return null;
  return s.split === 1 ? `The hot key stays on one ${s.unit}.`
    : `The hot key is split over ${counted(s.fanout().shards, s.unit)}.`;
};

// How the strategy places a request. Each line is true with and without a hot key. With no key
// the whole stream is balanced, and one key's requests fall wherever their turn comes, so the
// line never says that the hot key's own requests are spread evenly.
const explain = s => ({
  hash: s.hotShare ? `The other ids are hashed, so those ${plural(s.item)} spread over the ${plural(s.unit)}.`
    : `Each id is hashed, so ${plural(s.item)} spread over the ${plural(s.unit)}.`,
  time: `Every ${s.item} carries the latest time, so it goes to the newest ${s.unit}${s.hotShare ? ', hot key or not' : ''}.`,
  category: `Each ${s.item} goes to the ${s.unit} for its category.`,
  none: `With no key, ${plural(s.item)} are spread evenly over the ${plural(s.unit)}${s.hotShare ? ' in total, regardless of what each one is for' : ''}.`,
})[s.strategy];

export function describe(s) {
  const kind = s.last?.kind ?? 'reset';
  const sentence = (strong, ...rest) => ({ strong, rest: rest.filter(Boolean).join(' ') });
  if (kind === 'send') {
    return sentence(`${s.last.added} more ${plural(s.item)}, ${s.total} in all.`, hotNote(s), busyLine(s));
  }
  if (kind === 'strategy') {
    return sentence(`${s.labels[s.strategy]}: ${mostLine(s)}.`, explain(s), hotNote(s));
  }
  if (kind === 'shards') return sentence(`${counted(s.shards, s.unit)}.`, hotNote(s), busyLine(s));
  if (kind === 'hot') {
    if (!s.hotShare) {
      return sentence(s.strategy === 'none' || s.strategy === 'time' ? explain(s) : `Every ${s.item} has an ordinary key.`, hotNote(s), busyLine(s));
    }
    const how = s.strategy === 'none' ? [explain(s), hotNote(s)] : [hotNote(s) ?? explain(s)];
    return sentence(`${hotTotal(s)} of ${counted(s.total, s.item)} are for one key.`, ...how, busyLine(s));
  }
  if (kind === 'split') {
    if (!s.hotShare) return sentence('Nothing to split yet.', `No ${s.item} is for one key.`, busyLine(s));
    const { subKeys, shards } = s.fanout();
    return sentence(`${counted(subKeys, 'sub-key')} for the hot key.`, `A read asks ${counted(shards, s.unit)}.`,
      shards < subKeys && `Some sub-keys share a ${s.unit}.`, busyLine(s));
  }
  return sentence(`${counted(s.total, s.item)} on ${counted(s.shards, s.unit)}.`, hotNote(s), busyLine(s), prompt(s));
}

// What to try first, naming only controls the figure has: the key choice when it offers
// more than one key, otherwise the hot key's share, and the split when it can be used.
const prompt = s => {
  if (s.strategies.length > 1) return 'Change the key and watch the stacks.';
  if (!s.hotShare) return 'Make one key hot and watch the stacks.';
  return s.strategy === 'hash' ? 'Change the hot key\'s share, or split it, and watch the stacks.' : 'Change the hot key\'s share and watch the stacks.';
};

// The note under the controls. A figure shows the split only when it offers the hashed key,
// and then says when splitting applies: only to a hot key, and only under that key.
export const showsSplit = s => s.strategies.includes('hash');
export function note(s) {
  const under = s.strategies.length > 1 ? ` under “${s.labels.hash}”` : '';
  const split = showsSplit(s) ? ` Only a hot key${under} can be split, into sub-keys placed by a real hash, so two can land on the same ${s.unit}.` : '';
  return `A made-up sample of ${plural(s.item)}.${split} Yellow coins are ${plural(s.item)} for the hot key.`;
}

// Where the hot key's requests are, in words: "Shard 3", "Shards 1, 3 and 4", "both
// shards" or "all 4 shards".
function hotPlaces(s, hot) {
  const on = hot.flatMap((n, i) => n ? [i + 1] : []);
  if (on.length === s.shards) return s.shards === 2 ? `both ${plural(s.unit)}` : `all ${counted(s.shards, s.unit)}`;
  const list = on.length === 1 ? `${on[0]}` : `${on.slice(0, -1).join(', ')} and ${on.at(-1)}`;
  return `${capital(on.length === 1 ? s.unit : plural(s.unit))} ${list}`;
}

// One row per shard, then, when there are any, one for the hot key in the accent: the
// words say where the yellow coins are, so the colour is never the only sign.
export function tallyRows(s) {
  const counts = s.counts();
  const rows = counts.map((count, i) => ({
    id: `${s.unit}-${i + 1}`, color: COLORS[0],
    text: `${name(s, i)} holds ${count} of ${counted(s.total, s.item)}, ${share(count, s.total)}`,
    fraction: count / s.total,   // every bar, the hot key's too, is a share of the total
  }));
  const hot = s.hotCounts(), hotCount = hot.reduce((a, b) => a + b, 0);
  if (hotCount) rows.push({ id: 'hot', color: ACCENT,
    text: `The hot key: ${hotCount} of ${counted(s.total, s.item)}, on ${hotPlaces(s, hot)}`, fraction: hotCount / s.total });
  return rows;
}
