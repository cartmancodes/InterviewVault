// Rules of the consistent-hashing ring. No DOM and no three.js: the scene reads
// this state and draws it, and the tests and the calibration script import it
// directly.
import { COLORS } from '../kit.js';
import { hash32 } from '../seeded.js';

export { COLORS, hash32 };

export const LIMITS = { minServers: 1, maxServers: 6, startKeys: 30, keyBatch: 10, maxKeys: 60 };
export const VNODE_STOPS = [1, 2, 3, 4, 8, 16, 32, 64];
// The word a page uses for one machine on the ring, and the prefix of its ids.
export const NOUNS = { database: 'DB', node: 'N', server: 'S' };
const PRESET_FIELDS = ['servers', 'virtualNodes', 'keySeed', 'noun'];
export const counted = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
// "per database", but "per node" would read as "virtual nodes per node".
export const perEach = noun => noun === 'node' ? 'on each node' : `per ${noun}`;
// Chosen to be typical, not flattering: `node tools/calibrate-hash-ring.mjs`
// tries key-0- to key-999- and picks the lowest whose seven removal counts all
// sit inside the inter-quartile range across seeds. Its counts were 9, 14, 7
// (three databases) and 7, 8, 7, 8 (four databases). The [Q1, median, Q3]
// triples were [9, 10, 12], [11, 13, 15], [5, 6, 8] and, for four databases,
// [7, 9, 10], [7, 8, 10], [5, 6, 8], [5, 6, 8].
// The four rings added later (4 nodes at 2 virtual nodes, 6 nodes at 1, 4
// databases at 1 and 6 servers at 1) were measured the same way with
// `node tools/calibrate-hash-ring.mjs <servers> <virtualNodes> [noun]`. KEY_SEED
// is in the middle half for the 6-node and the 4-database ring. For the 4-node
// ring (it moved 18, 1, 7, 4 against [14, 18], [2, 4], [6, 9], [3, 5]) and the
// 6-server ring (5, 0, 4, 9, 12, 0 against [2, 4], [0, 0], [3, 6], [6, 9], [10, 13],
// [2, 4]) it is outside, so those two entries in content/visuals/sandboxes.json
// carry their own keySeed, chosen by the same rule: key-9- and key-13-.
export const KEY_SEED = 'key-4-';

// A place on the ring: 0 to 99.99 in steps of 0.01.
export const positionOf = name => Math.floor(hash32(name) / 4294967296 * 10000) / 100;

const vnodePositions = (id, count) => Array.from({ length: count }, (_, i) => positionOf(`${id}-vn${i + 1}`));
const makeKey = (seed, index) => {
  const id = seed + index;
  return { id, hash: hash32(id), pos: positionOf(id) };
};
const clone = value => JSON.parse(JSON.stringify(value));

class Ring {
  constructor(initial, keySeed, noun = 'database') {
    this.keySeed = keySeed;
    this.noun = noun;
    this.initial = clone(initial);
    this.version = 0;
    this.last = null;
    this.restore();
  }

  restore() {
    const start = clone(this.initial);
    this.servers = start.servers;
    this.keys = start.keys;
    this.virtualNodes = start.virtualNodes;
  }

  changed(report) {
    this.version++;
    this.last = report;
    return report;
  }

  vnodes() {
    if (this.cacheVersion !== this.version) {
      this.cache = this.servers
        .flatMap(s => s.positions.map((pos, i) => ({ id: `${s.id}-vn${i + 1}`, serverId: s.id, color: s.color, pos })))
        .sort((a, b) => a.pos - b.pos);
      this.cacheVersion = this.version;
    }
    return this.cache;
  }

  ownerOf(pos) {
    const nodes = this.vnodes();
    return nodes.find(v => v.pos >= pos) ?? nodes[0] ?? null;
  }

  assignment() {
    const out = new Map(), height = new Map();
    for (const key of this.keys) {
      const vnode = this.ownerOf(key.pos);
      if (!vnode) continue;
      const slot = height.get(vnode.id) ?? 0;
      height.set(vnode.id, slot + 1);
      out.set(key.id, { vnode, slot });
    }
    return out;
  }

  counts() {
    const counts = new Map(this.servers.map(s => [s.id, 0]));
    for (const { vnode } of this.assignment().values()) counts.set(vnode.serverId, counts.get(vnode.serverId) + 1);
    return counts;
  }

  shares() {
    const nodes = this.vnodes();
    const arcs = nodes.map((v, i) => nodes.length === 1 ? 100 : (v.pos - nodes[(i - 1 + nodes.length) % nodes.length].pos + 100) % 100);
    if (nodes.length && arcs.every(a => a === 0)) arcs[0] = 100;
    const shares = new Map(this.servers.map(s => [s.id, 0]));
    nodes.forEach((v, i) => shares.set(v.serverId, shares.get(v.serverId) + arcs[i] / 100));
    return shares;
  }

  spread() {
    const values = [...this.shares().values()];
    return (Math.max(...values) - Math.min(...values)) * 100;
  }

  // Which server holds each key on the ring, and under plain hash mod N.
  owners() {
    const ring = new Map([...this.assignment()].map(([id, a]) => [id, a.vnode.serverId]));
    const modulo = new Map(this.keys.map(k => [k.id, this.servers[k.hash % this.servers.length]?.id]));
    return { ring, modulo };
  }

  // Run a membership change and report how many keys changed server.
  membership(kind, serverId, change) {
    const before = this.owners();
    change();
    const after = this.owners();
    const differs = (a, b) => this.keys.filter(k => a.get(k.id) !== b.get(k.id));
    const movedKeys = differs(before.ring, after.ring);
    // For a removal count who received the keys, for an addition who gave them up.
    const side = kind === 'remove' ? after.ring : before.ring;
    const tally = new Map();
    for (const k of movedKeys) tally.set(side.get(k.id), (tally.get(side.get(k.id)) ?? 0) + 1);
    const transfers = new Map(this.servers.filter(s => tally.has(s.id)).map(s => [s.id, tally.get(s.id)]));
    return this.changed({
      kind, serverId, total: this.keys.length, moved: movedKeys.length,
      movedModulo: differs(before.modulo, after.modulo).length, transfers,
    });
  }

  addServer() {
    if (this.servers.length >= LIMITS.maxServers) return null;
    const used = new Set(this.servers.map(s => s.id));
    let n = 1;
    const prefix = NOUNS[this.noun];
    while (used.has(`${prefix}${n}`)) n++;
    const id = `${prefix}${n}`;
    return this.membership('add', id, () => {
      this.servers.push({ id, color: COLORS[n - 1], positions: vnodePositions(id, this.virtualNodes) });
      this.version++;
    });
  }

  removeServer(id) {
    if (this.servers.length <= LIMITS.minServers || !this.servers.some(s => s.id === id)) return null;
    return this.membership('remove', id, () => {
      this.servers = this.servers.filter(s => s.id !== id);
      this.version++;
    });
  }

  addKeys() {
    const added = Math.min(LIMITS.keyBatch, LIMITS.maxKeys - this.keys.length);
    if (added <= 0) return null;
    const start = this.keys.length;
    for (let i = 0; i < added; i++) this.keys.push(makeKey(this.keySeed, start + i));
    return this.changed({ kind: 'keys', added, total: this.keys.length });
  }

  setVirtualNodes(n) {
    checkStop(n);
    const previousSpread = this.spread(), previousShares = [...this.shares().values()];
    this.virtualNodes = n;
    for (const s of this.servers) s.positions = vnodePositions(s.id, n);
    this.version++;
    return this.changed({ kind: 'vnodes', virtualNodes: n, spread: this.spread(), previousSpread, previousShares });
  }

  reset() {
    this.restore();
    return this.changed({ kind: 'reset' });
  }
}

export function ringFrom({ servers, keys, noun = 'database' }) {
  const list = servers.map((s, i) => ({ id: s.id, color: COLORS[i], positions: [...s.positions] }));
  return new Ring({ servers: list, keys: keys.map(k => ({ id: k.id, hash: k.hash, pos: k.pos })),
    virtualNodes: list[0]?.positions.length ?? 0 }, KEY_SEED, noun);
}

function checkStop(n) {
  if (!VNODE_STOPS.includes(n)) throw new RangeError(`virtual nodes must be one of ${VNODE_STOPS.join(', ')}`);
}

export function createRing(preset = {}) {
  const unknown = Object.keys(preset).filter(field => !PRESET_FIELDS.includes(field));
  if (unknown.length) throw new RangeError(`unknown ring preset field: ${unknown.join(', ')}`);
  const { servers = 3, virtualNodes = 3, keySeed = KEY_SEED, noun = 'database' } = preset;
  if (!Object.hasOwn(NOUNS, noun)) throw new RangeError(`noun must be one of ${Object.keys(NOUNS).join(', ')}, not ${JSON.stringify(noun)}`);
  if (!Number.isInteger(servers) || servers < LIMITS.minServers || servers > LIMITS.maxServers) {
    throw new RangeError(`${noun}s must be ${LIMITS.minServers} to ${LIMITS.maxServers}`);
  }
  checkStop(virtualNodes);
  const list = Array.from({ length: servers }, (_, i) => {
    const id = `${NOUNS[noun]}${i + 1}`;
    return { id, color: COLORS[i], positions: vnodePositions(id, virtualNodes) };
  });
  const keys = Array.from({ length: LIMITS.startKeys }, (_, i) => makeKey(keySeed, i));
  return new Ring({ servers: list, keys, virtualNodes }, keySeed, noun);
}

export { createRing as create };

// ---- reader-facing sentences -------------------------------------------------

const join = items => items.length < 2 ? items.join('')
  : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
const listOf = transfers => join([...transfers].map(([id, n]) => `${id} (${n})`));
const points = n => `${n} ${n === 1 ? 'point' : 'points'}`;

// Whole percentages that always sum to 100: round each down, then give the
// points left over to the largest remainders, ties to the first. Every
// percentage the reader sees goes through this.
export function percentages(fractions) {
  const exact = fractions.map(f => f * 100);
  const whole = exact.map(x => Math.floor(x + 1e-9));
  let left = 100 - whole.reduce((a, b) => a + b, 0);
  for (const [, i] of exact.map((x, i) => [x - whole[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1])) {
    if (left-- <= 0) break;
    whole[i]++;
  }
  return whole;
}
// The spread the reader sees: the largest shown share minus the smallest.
const shownRange = fractions => { const p = percentages(fractions); return [Math.min(...p), Math.max(...p)]; };

export function describe(ring) {
  const last = ring.last;
  if (!last || last.kind === 'reset') {
    return { strong: `${ring.keys.length} keys on ${counted(ring.servers.length, ring.noun)}.`,
      rest: `Remove a ${ring.noun} and watch which stacks move.` };
  }
  if (last.kind === 'keys') {
    return { strong: `${last.added} more keys, ${last.total} in all.`,
      rest: 'Each one walked clockwise to the first virtual node after its position.' };
  }
  if (last.kind === 'vnodes') {
    const [low, high] = shownRange([...ring.shares().values()]), [wasLow, wasHigh] = shownRange(last.previousShares);
    return {
      strong: `${counted(last.virtualNodes, 'virtual node')} ${perEach(ring.noun)}.`,
      rest: `Shares now run from ${low}% to ${high}%, a spread of ${points(high - low)}. Before, the spread was ${points(wasHigh - wasLow)}.`,
    };
  }
  const removing = last.kind === 'remove';
  const modulo = `With hash mod N, the same change would have moved ${last.movedModulo} of ${last.total}.`;
  const detail = removing
    ? (last.moved ? `${last.serverId}'s keys went to ${listOf(last.transfers)}.` : `${last.serverId} held no keys.`)
    : (last.moved ? `${last.serverId} took keys from ${listOf(last.transfers)}.` : `${last.serverId} took no keys.`);
  return {
    strong: `${removing ? 'Removing' : 'Adding'} ${last.serverId} moved ${last.moved} of ${last.total} keys.`,
    rest: `${modulo} ${detail}`,
  };
}

export function tallyRows(ring) {
  const counts = ring.counts(), shares = ring.shares();
  const most = Math.max(1, ...counts.values());
  const shown = percentages(ring.servers.map(s => shares.get(s.id)));
  return ring.servers.map((s, i) => ({
    id: s.id, color: s.color,
    text: `${s.id} owns ${shown[i]}% of the ring, holds ${counts.get(s.id)}`,
    fraction: counts.get(s.id) / most,
  }));
}
