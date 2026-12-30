// The check every contract scene's "each <scene> entry's start state is typical" test makes:
// each registry entry for the scene starts in the middle half its own preset calibrates to.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chooseSeed, calibrate } from './calibrate-sandbox.mjs';

export async function entriesAreTypical(scene, { headline, SEED }) {
  const entries = JSON.parse(fs.readFileSync(new URL('../content/visuals/sandboxes.json', import.meta.url), 'utf8')).filter(e => e.scene === scene);
  assert.ok(entries.length > 0);
  for (const { id, preset } of entries) {
    const { seed, ...rest } = preset;
    const { low, high } = await calibrate(scene, rest);
    const value = headline(seed ?? SEED, rest);
    assert.ok(value >= low && value <= high, `${id}: ${value} is outside [${low}, ${high}]`);
    // an entry carries its own seed only where the scene's is not typical, and then the one the rule picks
    if (seed !== undefined) {
      const shared = headline(SEED, rest);
      assert.ok(shared < low || shared > high, `${id} carries a seed it does not need`);
      assert.equal(seed, await chooseSeed(scene, rest), id);
    }
  }
}
