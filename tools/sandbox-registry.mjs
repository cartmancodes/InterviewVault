import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const FIELDS = ['id', 'scene', 'asset', 'title', 'description'];

export function validateSandboxes(entries, { walkthroughAssets, sceneExists, assetExists }) {
  const byAsset = new Map();
  const ids = new Set();
  entries.forEach((entry, index) => {
    const name = typeof entry?.id === 'string' && entry.id ? entry.id : `entry ${index + 1}`;
    const fail = reason => { throw new Error(`sandboxes.json: ${name}: ${reason}`); };
    for (const field of FIELDS) {
      if (typeof entry?.[field] !== 'string' || !entry[field].trim()) fail(`missing ${field}`);
    }
    if (!/^[a-z0-9-]+$/.test(entry.id)) fail('id must use lowercase letters, digits and hyphens');
    if (ids.has(entry.id)) fail('duplicate id');
    if (byAsset.has(entry.asset)) fail(`duplicate asset ${entry.asset}`);
    if (walkthroughAssets.has(entry.asset)) fail(`asset ${entry.asset} is already a walkthrough`);
    if (!sceneExists(entry.scene)) fail(`scene ${entry.scene} does not exist`);
    if (!assetExists(entry.asset)) fail(`asset ${entry.asset} does not exist`);
    ids.add(entry.id);
    byAsset.set(entry.asset, entry);
  });
  return byAsset;
}

export function loadSandboxes(repoRoot) {
  const visuals = path.join(repoRoot, 'content/visuals');
  const read = name => JSON.parse(readFileSync(path.join(visuals, name), 'utf8'));
  const file = path.join(visuals, 'sandboxes.json');
  const entries = existsSync(file) ? read('sandboxes.json') : [];
  return validateSandboxes(entries, {
    walkthroughAssets: new Set(read('walkthroughs.json').map(item => item.asset)),
    sceneExists: scene => existsSync(path.join(repoRoot, 'tools/template/sandbox/scenes', `${scene}.js`)),
    assetExists: asset => existsSync(path.join(repoRoot, asset)),
  });
}
