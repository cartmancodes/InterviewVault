// Repeatable choices for sandbox models. No DOM and no three.js: the same text
// always gives the same numbers, so a scene starts the same way every visit.

// FNV-1a over UTF-16 code units, then the murmur3 finaliser so that names which
// differ by one character still land far apart.
export function hash32(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

// A repeatable sequence of numbers in [0, 1): mulberry32, seeded from the text.
export function stream(seed) {
  let a = hash32(seed);
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// An index chosen in proportion to the weights, drawing once from `next`.
export function pick(next, weights) {
  let left = next() * weights.reduce((sum, w) => sum + w, 0);
  for (let i = 0; i < weights.length; i++) {
    left -= weights[i];
    if (left < 0) return i;
  }
  return weights.findLastIndex(w => w > 0);
}

// Whole percentages that always sum to 100: round each down, then give the
// points left over to the largest remainders, ties to the first.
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
