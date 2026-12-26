// Picks the key-name prefix the hash ring starts with. The starting keys are
// fixed so every visit shows the same numbers, so the prefix should be typical
// of the long run, not a lucky one. Run: node tools/calibrate-hash-ring.mjs
import { pathToFileURL } from 'node:url';
import { createRing, KEY_SEED } from './template/sandbox/scenes/hash-ring.model.js';

export const SEEDS = Array.from({ length: 1000 }, (_, i) => `key-${i}-`);

// The cases the shared start key set was chosen over: a three-database and a
// four-database ring at three virtual nodes each.
const SHIPPED = [{ servers: 3, virtualNodes: 3 }, { servers: 4, virtualNodes: 3 }];
const asList = presets => Array.isArray(presets) ? presets : [presets];

// Keys that move when each server is removed in turn, for each preset in turn.
export function removalCounts(keySeed, presets = SHIPPED) {
  return asList(presets).flatMap(preset => {
    const { servers, virtualNodes, noun } = preset;
    const first = createRing({ servers, virtualNodes, noun, keySeed });
    return first.servers.map(({ id }) => createRing({ servers, virtualNodes, noun, keySeed }).removeServer(id).moved);
  });
}

function quantile(sorted, q) {
  const at = (sorted.length - 1) * q, low = Math.floor(at);
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (at - low);
}

export function calibrate(presets = SHIPPED) {
  const table = SEEDS.map(seed => removalCounts(seed, presets));
  const stats = table[0].map((_, c) => {
    const sorted = table.map(row => row[c]).sort((a, b) => a - b);
    return [quantile(sorted, 0.25), quantile(sorted, 0.5), quantile(sorted, 0.75)];
  });
  const inside = row => row.every((n, c) => n >= stats[c][0] && n <= stats[c][2]);
  const worst = row => Math.max(...row.map((n, c) => Math.abs(n - stats[c][1]) / Math.max(1, stats[c][2] - stats[c][0])));
  let index = table.findIndex(inside);
  if (index < 0) index = table.reduce((best, row, i) => worst(row) < worst(table[best]) ? i : best, 0);
  return { seed: SEEDS[index], counts: table[index], stats };
}

export const chooseSeed = presets => calibrate(presets).seed;

// Run with no arguments for the shipped cases. With `<servers> <virtualNodes> [noun]`
// it measures one ring and says whether KEY_SEED falls in the middle half.
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [servers, virtualNodes, noun] = process.argv.slice(2);
  if (servers === undefined) {
    const { seed, counts, stats } = calibrate();
    console.log(`seed: ${seed}`);
    console.log(`counts: ${counts.join(', ')}`);
    console.log('[Q1, median, Q3] per case:');
    stats.forEach((s, i) => console.log(`  ${i < 3 ? `3 databases, remove DB${i + 1}` : `4 databases, remove DB${i - 2}`}: [${s.join(', ')}]`));
  } else {
    const preset = { servers: Number(servers), virtualNodes: Number(virtualNodes), ...(noun && { noun }) };
    const { seed, counts, stats } = calibrate(preset);
    const mine = removalCounts(KEY_SEED, preset);
    console.log(`${JSON.stringify(preset)}: rule picks ${seed} with counts ${counts.join(', ')}`);
    console.log('[Q1, median, Q3] per removed server, then the count under KEY_SEED:');
    stats.forEach((s, i) => console.log(`  remove ${createRing(preset).servers[i].id}: [${s.join(', ')}]  ${KEY_SEED} -> ${mine[i]}`));
    console.log(`${KEY_SEED} ${mine.every((n, i) => n >= stats[i][0] && n <= stats[i][2]) ? 'falls in' : 'is OUTSIDE'} the middle half`);
  }
}
