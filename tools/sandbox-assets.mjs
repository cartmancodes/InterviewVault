// Browser-side sandbox assets: content-named copies of tools/template/sandbox
// and a single minified three.js module. Nothing is fetched at build time.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildSync, version as esbuildVersion } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SANDBOX_SOURCE = path.join(here, 'template', 'sandbox');
const ENTRY = path.join(here, 'sandbox-three-entry.mjs');
const THREE_PACKAGE = path.join(here, 'node_modules', 'three', 'package.json');

const sha1 = parts => {
  const hash = crypto.createHash('sha1');
  for (const part of parts) hash.update(part);
  return hash.digest('hex');
};

// Everything about the three.js build except where it reads from and writes to.
// The same object is hashed into the file name and passed to esbuild.
export const THREE_BUILD_OPTIONS = { bundle: true, minify: true, format: 'esm', target: 'es2020', legalComments: 'eof' };

// The exact text behind the three.js file name: anything that can change the
// built file is in it, so the URL changes whenever the file would.
export function threeHashInput({ threeVersion, entrySource, options = THREE_BUILD_OPTIONS }) {
  const settings = Object.entries(options).sort(([a], [b]) => a < b ? -1 : 1)
    .map(([name, value]) => `${name}=${JSON.stringify(value)}`);
  return [`three ${threeVersion}`, `esbuild ${esbuildVersion}`, ...settings, entrySource].join('\0');
}

// Relative paths (forward slashes, sorted) of every .js and .css file under dir.
function shippedFiles(dir) {
  const found = [];
  const walk = sub => {
    for (const entry of fs.readdirSync(path.join(dir, sub), { withFileTypes: true })) {
      const rel = sub ? `${sub}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(rel);
      else if (/\.(js|css)$/.test(entry.name)) found.push(rel);
    }
  };
  walk('');
  return found.sort();
}

export function sandboxUrls({ sourceDir = SANDBOX_SOURCE } = {}) {
  const parts = [];
  for (const rel of shippedFiles(sourceDir)) parts.push(rel + '\0', fs.readFileSync(path.join(sourceDir, rel)));
  const base = `/assets/sandbox/${sha1(parts).slice(0, 10)}/`;
  const { version } = JSON.parse(fs.readFileSync(THREE_PACKAGE, 'utf8'));
  const h2 = sha1([threeHashInput({ threeVersion: version, entrySource: fs.readFileSync(ENTRY, 'utf8') })]).slice(0, 8);
  return { base, loader: base + 'loader.js', css: base + 'sandbox.css', three: `/assets/vendor/three-${version}.${h2}.min.js` };
}

export function buildSandboxAssets(siteDir, { sourceDir = SANDBOX_SOURCE } = {}) {
  const urls = sandboxUrls({ sourceDir });
  fs.rmSync(path.join(siteDir, 'assets', 'sandbox'), { recursive: true, force: true });
  fs.rmSync(path.join(siteDir, 'assets', 'vendor'), { recursive: true, force: true });
  const files = [];
  for (const rel of shippedFiles(sourceDir)) {
    const target = path.join(siteDir, urls.base, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(sourceDir, rel), target);
    files.push(urls.base.slice(1) + rel);
  }
  const outfile = path.join(siteDir, urls.three);
  fs.mkdirSync(path.dirname(outfile), { recursive: true });
  buildSync({ ...THREE_BUILD_OPTIONS, entryPoints: [ENTRY], outfile });
  files.push(urls.three.slice(1));
  return { ...urls, files };
}

export const sandboxHead = urls => `<link rel="stylesheet" href="${urls.css}">`;

export const sandboxScript = urls =>
  `<script type="module" src="${urls.loader}" data-sandbox-loader data-three="${urls.three}"></script>`;
