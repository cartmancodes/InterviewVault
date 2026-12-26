// Picks the seed a sandbox model starts from, the same way for every scene: its
// headline number is measured over 1,000 named seeds and the lowest seed whose
// value sits in the middle half (first to third quartile) is chosen, so the
// start state is typical, never flattering. Run: node tools/calibrate-sandbox.mjs <scene>
// The model exports `headline(seed): number` and lives beside its scene.
import fs from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';

export const POOL = 1000;
export const seedName = i => `seed-${i}`;
const SCENES = fileURLToPath(new URL('./template/sandbox/scenes/', import.meta.url));

function quantile(sorted, q) {
  const at = (sorted.length - 1) * q, low = Math.floor(at);
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (at - low);
}

export async function calibrate(scene) {
  const file = `${SCENES}${scene}.model.js`;
  if (!/^[a-z0-9-]+$/.test(scene) || !fs.existsSync(file)) throw new Error(`unknown scene: ${scene}`);
  const { headline } = await import(pathToFileURL(file).href);
  if (typeof headline !== 'function') throw new Error(`${scene} model does not export headline(seed)`);
  const values = Array.from({ length: POOL }, (_, i) => headline(seedName(i)));
  const sorted = [...values].sort((a, b) => a - b);
  const low = quantile(sorted, 0.25), high = quantile(sorted, 0.75);
  const index = values.findIndex(v => v >= low && v <= high);
  return { seed: seedName(index), value: values[index], low, high, seeds: POOL };
}

export const chooseSeed = async scene => (await calibrate(scene)).seed;

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const scene = process.argv[2];
  if (!scene) { console.error('usage: node tools/calibrate-sandbox.mjs <scene>'); process.exit(1); }
  try {
    const { seed, value, low, high, seeds } = await calibrate(scene);
    console.log(`${scene}: ${seeds} seeds, middle half [${low}, ${high}]`);
    console.log(`seed: ${seed}`);
    console.log(`value: ${value}`);
    console.log(`low: ${low}`);
    console.log(`high: ${high}`);
    console.log(`seeds: ${seeds}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
