// Picks the seed a sandbox model starts from, the same way for every scene: its
// headline number is measured over 1,000 named seeds and the lowest seed whose
// value sits in the middle half (first to third quartile) is chosen, so the
// start state is typical, never flattering. A registry entry is calibrated for its own
// preset, since a different preset is a different start state.
// Run: node tools/calibrate-sandbox.mjs <scene> [entry-id]
// The model exports `headline(seed, preset): number` and lives beside its scene.
import fs from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';

export const POOL = 1000;
export const seedName = i => `seed-${i}`;
const SCENES = fileURLToPath(new URL('./template/sandbox/scenes/', import.meta.url));

// The value a share q of the way through a sorted list, read between neighbours.
export function quantile(sorted, q) {
  const at = (sorted.length - 1) * q, low = Math.floor(at);
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (at - low);
}

// Each scene and preset is measured once per process: the unit gate asks for the same
// calibrations from several tests. Every caller gets its own copy of the result.
const measured = new Map();

export async function calibrate(scene, preset = {}) {
  const key = `${scene} ${JSON.stringify(preset)}`;
  if (!measured.has(key)) measured.set(key, measure(scene, preset));
  return { ...await measured.get(key) };
}

async function measure(scene, preset) {
  const file = `${SCENES}${scene}.model.js`;
  if (!/^[a-z0-9-]+$/.test(scene) || !fs.existsSync(file)) throw new Error(`unknown scene: ${scene}`);
  const { headline } = await import(pathToFileURL(file).href);
  if (typeof headline !== 'function') throw new Error(`${scene} model does not export headline(seed, preset)`);
  const values = Array.from({ length: POOL }, (_, i) => headline(seedName(i), preset));
  const sorted = [...values].sort((a, b) => a - b);
  const low = quantile(sorted, 0.25), high = quantile(sorted, 0.75);
  const index = values.findIndex(v => v >= low && v <= high);
  return { seed: seedName(index), value: values[index], low, high, seeds: POOL };
}

export const chooseSeed = async (scene, preset = {}) => (await calibrate(scene, preset)).seed;

// A registry entry's preset, less any seed it carries: the seed is what calibration picks.
export function entryPreset(scene, id) {
  const entries = JSON.parse(fs.readFileSync(new URL('../content/visuals/sandboxes.json', import.meta.url), 'utf8'));
  const entry = entries.find(e => e.id === id);
  if (!entry) throw new Error(`no sandbox entry "${id}" in content/visuals/sandboxes.json`);
  if (entry.scene !== scene) throw new Error(`sandbox entry "${id}" is for the ${entry.scene} scene, not ${scene}`);
  const { seed, ...preset } = entry.preset ?? {};
  return preset;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [scene, id] = process.argv.slice(2);
  if (!scene) { console.error('usage: node tools/calibrate-sandbox.mjs <scene> [entry-id]'); process.exit(1); }
  try {
    const { seed, value, low, high, seeds } = await calibrate(scene, id ? entryPreset(scene, id) : {});
    console.log(`${id ?? scene}: ${seeds} seeds, middle half [${low}, ${high}]`);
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
