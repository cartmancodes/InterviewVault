// Local page for building and testing sandbox scenes against the real loader,
// figure chrome and theme. Run directly: node tools/sandbox-dev.mjs [scene [entry-id]]
// An entry id takes the preset from content/visuals/sandboxes.json; without one it is {}.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { renderFigure } from './figure-markup.mjs';
import { SANDBOX_SOURCE, buildSandboxAssets, sandboxHead, sandboxScript } from './sandbox-assets.mjs';
import { listen, fileIn } from './sandbox-browser.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE = path.join(here, 'template');
const FIXTURES = path.join(here, 'sandbox-fixtures');
const VISUALS = path.join(here, '..', 'content', 'visuals');
const POSTER = '/content/visuals/virtual-node-ring.svg';
const BASE = '/assets/sandbox/dev/';
export const ALT = 'A hash ring with three databases, each placed at several virtual node positions.';

// three.js takes a few seconds to build, so each process builds it once.
let built = null;
function three() {
  if (!built) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sandbox-dev-'));
    process.once('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
    const { three: url } = buildSandboxAssets(dir);
    built = { url, file: path.join(dir, url) };
  }
  return built;
}

function page(figures, urls) {
  const markup = figures.map(({ scene, preset }, i) => renderFigure({
    id: `harness-${i}`, title: `Harness figure ${i + 1}: ${scene}`, src: POSTER, kind: 'Interactive sandbox',
    alt: ALT,
    sandbox: { id: `harness-${i}`, scene, title: `Sandbox ${i + 1}: ${scene}`, description: `The ${scene} scene, mounted by the dev harness.`, preset },
  })).join('\n');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sandbox harness</title>
<link rel="icon" href="data:,">
<script src="/assets/theme.js"></script>
<link rel="stylesheet" href="/assets/figures.css">
<link rel="stylesheet" href="/assets/theme.css">
${sandboxHead(urls)}
</head>
<body>
<main>
<h1>Sandbox harness</h1>
<div style="height: 1400px"></div>
${markup}
<p id="after">The text after the figures.</p>
<div style="height: 2400px"></div>
</main>
<script src="/assets/figures.js" defer></script>
${sandboxScript(urls)}
</body>
</html>
`;
}

export async function startHarness({ figures = [{ scene: 'hash-ring', preset: { servers: 3, virtualNodes: 3 } }], fixtures = false, port = 0 } = {}) {
  const { url: threeUrl, file: threeFile } = three();
  const urls = { base: BASE, loader: BASE + 'loader.js', css: BASE + 'sandbox.css', three: threeUrl };
  const html = page(figures, urls);
  const sources = fixtures ? [FIXTURES, SANDBOX_SOURCE] : [SANDBOX_SOURCE];
  return listen(pathname => {
    if (pathname === '/') return { body: html, type: 'text/html; charset=utf-8' };
    if (pathname === threeUrl) return threeFile;
    if (pathname.startsWith(BASE)) {
      const rel = pathname.slice(BASE.length - 1);
      return sources.map(dir => fileIn(dir, rel)).find(file => file && fs.existsSync(file)) || null;
    }
    if (/^\/assets\/(theme\.js|theme\.css|figures\.js|figures\.css)$/.test(pathname)) return path.join(TEMPLATE, path.basename(pathname));
    if (pathname.startsWith('/content/visuals/')) return fileIn(VISUALS, pathname.slice('/content/visuals'.length));
    return null;
  }, port);
}

// The figure the command line asks for. An unknown entry id is an error naming the id.
export function figureFor(scene, entryId, entries = JSON.parse(fs.readFileSync(path.join(VISUALS, 'sandboxes.json'), 'utf8'))) {
  if (!entryId) return { scene, preset: {} };
  const entry = entries.find(e => e.id === entryId);
  if (!entry) throw new Error(`no sandbox entry "${entryId}" in content/visuals/sandboxes.json`);
  if (entry.scene !== scene) throw new Error(`sandbox entry "${entryId}" is for the ${entry.scene} scene, not ${scene}`);
  return { scene, preset: entry.preset ?? {} };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [scene, entryId] = process.argv.slice(2);
  let figures;
  try {
    if (entryId) figures = [figureFor(scene, entryId)];
    else if (scene && scene !== 'hash-ring') figures = [figureFor(scene)];
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  const fixtures = !!scene && fs.existsSync(path.join(FIXTURES, 'scenes', `${scene}.js`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(0));   // so the temp folder is removed
  const { url } = await startHarness({ figures, fixtures, port: 8900 });
  console.log(`Sandbox harness: ${url}`);
}
