// Picks the key-name prefix the hash ring starts with. The starting keys are
// fixed so every visit shows the same numbers, so the prefix should be typical
// of the long run, not a lucky one. Run: node tools/calibrate-hash-ring.mjs
import { pathToFileURL } from 'node:url';
import { createRing } from './template/sandbox/scenes/hash-ring.model.js';

export const SEEDS = Array.from({ length: 1000 }, (_, i) => `key-${i}-`);

// Keys that move when each database is removed in turn: three numbers for a
// three-database ring, then four for a four-database ring.
export function removalCounts(keySeed) {
  const counts = [];
  for (const servers of [3, 4]) {
    for (let i = 1; i <= servers; i++) {
      counts.push(createRing({ servers, virtualNodes: 3, keySeed }).removeServer(`DB${i}`).moved);
    }
  }
  return counts;
}

function quantile(sorted, q) {
  const at = (sorted.length - 1) * q, low = Math.floor(at);
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (at - low);
}

export function calibrate() {
  const table = SEEDS.map(removalCounts);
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

export const chooseSeed = () => calibrate().seed;

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { seed, counts, stats } = calibrate();
  console.log(`seed: ${seed}`);
  console.log(`counts: ${counts.join(', ')}`);
  console.log('[Q1, median, Q3] per case:');
  stats.forEach((s, i) => console.log(`  ${i < 3 ? `3 databases, remove DB${i + 1}` : `4 databases, remove DB${i - 2}`}: [${s.join(', ')}]`));
}
