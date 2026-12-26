// Static figures for sandbox entries whose page had no image to swap. Each one is
// the entry's start state, drawn from the scene's model as a flat SVG in the
// stage's blueprint colours: what a reader sees before the sandbox loads, and
// what a reader without WebGL keeps. Run from the repo root:
//   node tools/sandbox-posters.mjs      writes content/visuals/sandbox-<id>.svg for every such entry
// It reads sandboxes.json directly, not through the validating loader, because the
// files it writes are what the loader checks for. Same input, same bytes.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BLUEPRINT, ACCENT } from './template/sandbox/kit.js';
import * as shardLoad from './template/sandbox/scenes/shard-load.model.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FONT = 'IBM Plex Sans, Arial, sans-serif';
const escape = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const at = n => String(Math.round(n * 10) / 10);
const text = (x, y, size, words, { weight = 400, anchor = 'start', fill = BLUEPRINT.line } = {}) =>
  `<text x="${at(x)}" y="${at(y)}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${fill}">${escape(words)}</text>`;
const rect = (x, y, w, h, fill, extra = '') => `<rect x="${at(x)}" y="${at(y)}" width="${at(w)}" height="${at(h)}" fill="${fill}"${extra}/>`;

// The model's start sentences, less the last, which asks the reader to use the controls.
const withoutPrompt = rest => rest.replace(/ ?Change the key and watch the stacks\.$/, '');

// Sentences packed into lines of at most `width` characters, a sentence never split.
function lines(sentences, width) {
  const out = [];
  for (const sentence of sentences) {
    if (out.length && `${out.at(-1)} ${sentence}`.length <= width) out[out.length - 1] += ` ${sentence}`;
    else out.push(sentence);
  }
  return out;
}

// Requests per shard as bars: the hot key's share of each bar in the accent, the rest
// in the line colour, the count and share above and the shard's name below. Drawn at
// 720 wide with large type, because a page column shows it at about 440 pixels.
function shardLoadPoster(entry) {
  const s = shardLoad.create(entry.preset), said = shardLoad.describe(s), rows = shardLoad.tallyRows(s).map(row => row.text);
  const { capital, plural } = shardLoad;
  const counts = s.counts(), hot = s.hotCounts(), most = Math.max(1, ...counts);
  const Items = capital(plural(s.item)), Unit = capital(s.unit), key = s.labels[s.strategy];
  const summary = lines([said.strong, ...withoutPrompt(said.rest).split(/(?<=\.) /)], 66);
  const W = 720, base = 372, tall = 200, left = 40, slot = (W - 2 * left) / s.shards, bar = Math.min(120, slot * 0.64);
  const H = 494 + 28 * (summary.length - 1) + 30;
  const id = `poster-${entry.id}`;
  const parts = [
    `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="16" fill="${BLUEPRINT.stage}" stroke="${BLUEPRINT.line}" stroke-opacity="0.35" stroke-width="2"/>`,
    text(36, 50, 28, `${Items} per ${s.unit}`, { weight: 600 }),
    text(36, 84, 20, `${Unit} key: ${key}`),
    `<path d="M${left} ${base}H${W - left}" stroke="${BLUEPRINT.grid}" stroke-width="2"/>`,
  ];
  counts.forEach((count, i) => {
    const x = left + slot * i + (slot - bar) / 2, cx = left + slot * (i + 0.5);
    const h = tall * count / most, hotH = tall * hot[i] / most;
    if (h - hotH > 0) parts.push(rect(x, base - h + hotH, bar, h - hotH, BLUEPRINT.line));
    if (hotH > 0) parts.push(rect(x, base - h, bar, hotH, ACCENT, h - hotH > 0 ? ` stroke="${BLUEPRINT.stage}" stroke-width="2"` : ''));
    parts.push(text(cx, base - h - 36, 26, String(count), { weight: 600, anchor: 'middle' }),
      text(cx, base - h - 12, 18, rows[i].match(/\d+%$/)[0], { anchor: 'middle' }),   // the share as the tally rounds it
      text(cx, base + 32, 19, `${Unit} ${i + 1}`, { weight: 600, anchor: 'middle' }));
  });
  const legend = [[BLUEPRINT.line, `${Items} for every other key`]];
  if (s.hotShare) legend.unshift([ACCENT, `${Items} for the one hot key`]);
  legend.forEach(([colour, words], i) => {
    const x = 36 + i * 340;
    parts.push(`<rect x="${x}" y="428" width="20" height="20" rx="3" fill="${colour}"/>`, text(x + 30, 445, 18, words));
  });
  summary.forEach((line, i) => parts.push(text(36, 494 + 28 * i, 18, line)));
  const desc = [...rows.map(row => `${row}.`), withoutPrompt(said.rest),
    s.hotShare ? `The yellow part of each bar is the ${plural(s.item)} for the one hot key.` : ''].filter(Boolean).join(' ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="${id}-title ${id}-desc">`
    + `<title id="${id}-title">${escape(`${Items} per ${s.unit} with ${key}`)}</title><desc id="${id}-desc">${escape(desc)}</desc>`
    + `<g font-family="${FONT}">${parts.join('')}</g></svg>\n`;
}

export const POSTERS = { 'shard-load': shardLoadPoster };

// The SVG for an entry that needs a generated figure, else null.
export function posterFor(entry) {
  if (entry.asset !== `content/visuals/sandbox-${entry.id}.svg`) return null;
  const draw = POSTERS[entry.scene];
  if (!draw) throw new Error(`${entry.id}: no poster for scene ${entry.scene}; add one to POSTERS in tools/sandbox-posters.mjs`);
  return draw(entry);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const entries = JSON.parse(fs.readFileSync(path.join(REPO, 'content/visuals/sandboxes.json'), 'utf8'));
  for (const entry of entries) {
    const svg = posterFor(entry);
    if (svg === null) continue;
    fs.writeFileSync(path.join(REPO, entry.asset), svg);
    console.log(`wrote ${entry.asset}`);
  }
}
