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
import * as countMin from './template/sandbox/scenes/count-min.model.js';
import * as geoCells from './template/sandbox/scenes/geo-cells.model.js';
import * as lsm from './template/sandbox/scenes/lsm.model.js';
import { counted } from './template/sandbox/model.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FONT = 'IBM Plex Sans, Arial, sans-serif';
const escape = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const at = n => String(Math.round(n * 10) / 10);
const text = (x, y, size, words, { weight = 400, anchor = 'start', fill = BLUEPRINT.line } = {}) =>
  `<text x="${at(x)}" y="${at(y)}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${fill}">${escape(words)}</text>`;
const rect = (x, y, w, h, fill, extra = '') => `<rect x="${at(x)}" y="${at(y)}" width="${at(w)}" height="${at(h)}" fill="${fill}"${extra}/>`;

// The model's start sentences, less exactly the model's own prompt, the closing sentence
// that asks the reader to use the controls: a figure cannot be used.
function unprompted(model, start) {
  const { rest } = model.describe(start), ask = model.prompt(start);
  if (!rest.endsWith(ask)) throw new Error(`the start sentences do not end with the prompt "${ask}"`);
  return rest.slice(0, rest.length - ask.length).trimEnd();
}

// A sentence longer than a line, cut into pieces of at most `width` characters: after a
// comma where one falls in the second half of the line, else at the last space that fits,
// else, for a word longer than the line, at `width` itself.
export function wrap(sentence, width) {
  const out = [];
  let rest = sentence;
  while (rest.length > width) {
    const comma = rest.lastIndexOf(', ', width - 1), cut = comma > width / 2 ? comma + 1 : rest.lastIndexOf(' ', width);
    if (cut > 0) {
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut + 1);
    } else {
      out.push(rest.slice(0, width));
      rest = rest.slice(width);
    }
  }
  return [...out, rest];
}

// Sentences packed into lines of at most `width` characters. A sentence is split only when
// it is longer than a line by itself.
function lines(sentences, width) {
  const out = [];
  for (const sentence of sentences.flatMap(one => wrap(one, width))) {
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
  const still = unprompted(shardLoad, s);
  const { capital, plural } = shardLoad;
  const counts = s.counts(), hot = s.hotCounts(), most = Math.max(1, ...counts);
  const Items = capital(plural(s.item)), Unit = capital(s.unit), key = s.labels[s.strategy];
  const summary = lines([said.strong, ...still.split(/(?<=\.) /)], 66);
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
      text(cx, base - h - 12, 18, rows[i].match(/(under 1|\d+)%$/)[0], { anchor: 'middle' }),   // the share as the tally shows it
      text(cx, base + 32, 19, `${Unit} ${i + 1}`, { weight: 600, anchor: 'middle' }));
  });
  const legend = [[BLUEPRINT.line, `${Items} for every other key`]];
  if (s.hotShare) legend.unshift([ACCENT, `${Items} for the one hot key`]);
  legend.forEach(([colour, words], i) => {
    const x = 36 + i * 340;
    parts.push(`<rect x="${x}" y="428" width="20" height="20" rx="3" fill="${colour}"/>`, text(x + 30, 445, 18, words));
  });
  summary.forEach((line, i) => parts.push(text(36, 494 + 28 * i, 18, line)));
  const desc = [...rows.map(row => `${row}.`), still,
    s.hotShare ? `The yellow part of each bar is the ${plural(s.item)} for the one hot key.` : ''].filter(Boolean).join(' ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="${id}-title ${id}-desc">`
    + `<title id="${id}-title">${escape(`${Items} per ${s.unit} with ${key}`)}</title><desc id="${id}-desc">${escape(desc)}</desc>`
    + `<g font-family="${FONT}">${parts.join('')}</g></svg>\n`;
}

// The grid of counters as a table, row by row: every counter's value in its cell, the
// probed item's cell in each row yellow with a heavy border, and the lowest of them, its
// estimate, labelled above. Then the true top five as the tally says them, and the status.
function countMinPoster(entry) {
  const s = countMin.create(entry.preset), said = countMin.describe(s), rows = countMin.tallyRows(s).map(row => row.text);
  const cells = s.cells(), probed = s.cellsOf(s.probed), estimate = s.estimate(s.probed);
  const low = probed.findIndex((c, r) => cells[r][c] === estimate);
  const name = s.top().find(t => t.id === s.probed).name, Name = name[0].toUpperCase() + name.slice(1);
  const still = unprompted(countMin, s), summary = lines(still.split(/(?<=\.) /), 66);
  const W = 720, left = 104, pitch = (W - 36 - left) / s.width, top = 140, step = 68, cell = 42;
  const gridEnd = top + step * (s.depth - 1) + cell;
  const legend = gridEnd + 42, heading = legend + 54, tally = heading + 34, after = tally + 28 * rows.length + 18;
  const H = after + 28 * (summary.length - 1) + 30;
  const id = `poster-${entry.id}`;
  const parts = [
    `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="16" fill="${BLUEPRINT.stage}" stroke="${BLUEPRINT.line}" stroke-opacity="0.35" stroke-width="2"/>`,
    text(36, 50, 28, `Count-min sketch: ${s.depth} rows × ${s.width} columns`, { weight: 600 }),
    text(36, 84, 20, `${said.strong} Each ${s.noun} adds one to a counter in every row.`),
  ];
  cells.forEach((row, r) => {
    const y = top + step * r;
    parts.push(text(36, y + 27, 18, `hash ${r + 1}`, { weight: 600 }));
    row.forEach((value, c) => {
      const mine = probed[r] === c, x = left + pitch * c;
      parts.push(mine ? rect(x + 2, y, pitch - 4, cell, ACCENT, ` stroke="${BLUEPRINT.line}" stroke-width="3"`)
        : rect(x + 2, y, pitch - 4, cell, BLUEPRINT.line, ' fill-opacity="0.1" stroke="#EAF3FF" stroke-opacity="0.45"'),
      text(x + pitch / 2, y + 27, 16, String(value), { weight: 600, anchor: 'middle', fill: mine ? BLUEPRINT.stage : BLUEPRINT.line }));
    });
  });
  const cx = left + pitch * (probed[low] + 0.5), cy = top + step * low;   // a pointer from the label down to the estimate's cell
  parts.push(text(cx, cy - 13, 15, 'estimate', { weight: 600, anchor: 'middle' }),
    `<path d="M${at(cx - 6)} ${cy - 10}H${at(cx + 6)}L${at(cx)} ${cy - 3}Z" fill="${BLUEPRINT.line}"/>`,
    rect(36, legend - 17, 22, 22, ACCENT, ` stroke="${BLUEPRINT.line}" stroke-width="3"`),
    text(70, legend, 19, `${Name}'s counters, one in each row. The lowest is its estimate.`),
    text(36, heading, 22, `The true top ${countMin.LIMITS.top}`, { weight: 600 }));
  rows.forEach((row, i) => parts.push(text(36, tally + 28 * i, 17, row)));
  summary.forEach((line, i) => parts.push(text(36, after + 28 * i, 18, line)));
  const desc = `${rows.join('. ')}. ${still} The yellow cells are ${name}'s counters, one in each row, and its estimate is the lowest of them.`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="${id}-title ${id}-desc">`
    + `<title id="${id}-title">${escape(`A count-min sketch after ${s.events} events, ${s.depth} rows of ${s.width} counters`)}</title><desc id="${id}-desc">${escape(desc)}</desc>`
    + `<g font-family="${FONT}">${parts.join('')}</g></svg>\n`;
}

// The town seen from above, cut into its cells: each cell shaded by the places it holds, with
// the count in its corner; the cells the search reads outlined in yellow, and the cells holding
// places it missed outlined with a dashed yellow line and saying how many, so both read without
// colour; the search point, and the radius round it as a dashed circle. Then the status.
function geoCellsPoster(entry) {
  const s = geoCells.create(entry.preset), said = geoCells.describe(s), rows = geoCells.tallyRows(s).map(row => row.text);
  const still = unprompted(geoCells, s), summary = lines([said.strong, ...still.split(/(?<=\.) /)], 66);
  const n = s.perSide(), counts = s.counts(), most = Math.max(...counts), cellsRead = s.read(), missed = s.missedCells(), p = s.point();
  const W = 720, map = 576, left = (W - map) / 2, top = 112, side = map / n, k = map / geoCells.LIMITS.side;
  const legend = top + map + 44, after = legend + (missed.length ? 36 : 0) + 52, H = after + 28 * (summary.length - 1) + 30;
  const id = `poster-${entry.id}`, cx = left + p.x * k, cy = top + p.y * k, r = s.radius * k;
  const corner = i => [left + (i % n) * side, top + Math.floor(i / n) * side];
  const ring = (stroke, width, dash = '') => `<circle cx="${at(cx)}" cy="${at(cy)}" r="${at(r)}" fill="none" stroke="${stroke}" stroke-width="${width}"${dash} clip-path="url(#${id}-map)"/>`;
  const parts = [
    `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="16" fill="${BLUEPRINT.stage}" stroke="${BLUEPRINT.line}" stroke-opacity="0.35" stroke-width="2"/>`,
    `<clipPath id="${id}-map"><rect x="${left}" y="${top}" width="${map}" height="${map}"/></clipPath>`,
    text(36, 50, 28, `A ${s.radius} km radius search over ${s.cell} km cells`, { weight: 600 }),
    text(36, 84, 20, 'Each cell shows how many places it holds.'),
  ];
  counts.forEach((count, i) => {
    const [x, y] = corner(i);
    parts.push(rect(x, y, side, side, BLUEPRINT.line, ` fill-opacity="${(0.2 * count / most).toFixed(3)}" stroke="${BLUEPRINT.grid}"`));
  });
  for (const i of cellsRead) { const [x, y] = corner(i); parts.push(rect(x + 2, y + 2, side - 4, side - 4, 'none', ` stroke="${ACCENT}" stroke-width="4"`)); }
  for (const { cell } of missed) { const [x, y] = corner(cell); parts.push(rect(x + 3, y + 3, side - 6, side - 6, 'none', ` stroke="${ACCENT}" stroke-width="3" stroke-dasharray="8 5"`)); }
  parts.push(ring(BLUEPRINT.stage, 6), ring(BLUEPRINT.line, 2.5, ' stroke-dasharray="10 6"'),
    `<circle cx="${at(cx)}" cy="${at(cy)}" r="7" fill="${ACCENT}" stroke="${BLUEPRINT.stage}" stroke-width="3"/>`);
  // The counts last, each on a thin halo of the stage blue, so the circle never cuts one.
  parts.push(`<g stroke="${BLUEPRINT.stage}" stroke-width="4" stroke-linejoin="round" paint-order="stroke">`,
    ...counts.map((count, i) => { const [x, y] = corner(i); return text(x + side - 8, y + side - 10, 17, String(count), { weight: 600, anchor: 'end' }); }),
    ...missed.map(({ cell, missed: m }) => { const [x, y] = corner(cell); return text(x + 8, y + 22, 13, `${m} missed`, { weight: 600 }); }), '</g>');
  // The legend: an outlined square, a dashed line and a dot, each named.
  parts.push(`<path d="M36 ${legend - 18}h22v22h-22z" fill="none" stroke="${ACCENT}" stroke-width="4"/>`, text(68, legend, 18, 'Cells the search reads'),
    `<path d="M292 ${legend - 7}h28" stroke="${BLUEPRINT.line}" stroke-width="2.5" stroke-dasharray="10 6"/>`, text(330, legend, 18, `The ${s.radius} km radius`),
    `<circle cx="530" cy="${legend - 7}" r="7" fill="${ACCENT}" stroke="${BLUEPRINT.stage}" stroke-width="3"/>`, text(546, legend, 18, 'The search point'));
  if (missed.length) parts.push(`<path d="M37 ${legend + 19}h20v20h-20z" fill="none" stroke="${ACCENT}" stroke-width="3" stroke-dasharray="8 5"/>`, text(68, legend + 36, 18, 'Cells holding places the search missed'));
  summary.forEach((line, i) => parts.push(text(36, after + 28 * i, 18, line)));
  const dashedWords = missed.length ? ' The cells outlined with a dashed yellow line hold places inside the radius that the search missed, and each says how many.' : '';
  const desc = `${rows.join('. ')}. ${still} Each cell's number is the places it holds; the cells outlined in yellow are the ones the search reads, and the dashed circle is the radius round the search point.${dashedWords}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="${id}-title ${id}-desc">`
    + `<title id="${id}-title">${escape(`A ${s.radius} km radius search over ${s.cell} km cells that reads ${counted(cellsRead.length, 'cell')}`)}</title><desc id="${id}-desc">${escape(desc)}</desc>`
    + `<g font-family="${FONT}">${parts.join('')}</g></svg>\n`;
}

// The tree laid flat, one row to a line: the memtable first, an outline as tall as the keys it
// flushes at with a bar inside as tall as the keys it holds; then each level, level 0 first, its
// files as bars as tall as their keys, oldest on the left, each with its count above. Every bar is on
// one scale, which the figure states. Then the status.
function lsmPoster(entry) {
  const s = lsm.create(entry.preset), said = lsm.describe(s), rows = lsm.tallyRows(s).map(row => row.text);
  const still = unprompted(lsm, s), summary = lines([said.strong, ...still.split(/(?<=\.) /)], 66);
  const levels = s.levels(), held = s.memtableKeys().length, full = Math.max(s.memtable, ...levels.flat().map(f => f.keys));
  const W = 720, left = 150, span = W - 36 - left, tall = 100, lane = tall + 46, top = 112, unit = tall / full;
  const base = k => top + lane * k + tall + 30;   // the baseline of row k: the memtable's is 0
  const scaleAt = base(levels.length) + 46, after = scaleAt + 48, H = after + 28 * (summary.length - 1) + 30;
  const id = `poster-${entry.id}`, wide = 56;
  const parts = [
    `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="16" fill="${BLUEPRINT.stage}" stroke="${BLUEPRINT.line}" stroke-opacity="0.35" stroke-width="2"/>`,
    text(36, 50, 28, `An LSM tree after ${s.writes} writes`, { weight: 600 }),
    text(36, 84, 20, 'The memtable in memory, then the files on disk, level by level.'),
  ];
  const row = (k, name) => parts.push(`<path d="M${left} ${base(k)}H${W - 36}" stroke="${BLUEPRINT.grid}" stroke-width="2"/>`, text(36, base(k), 19, name, { weight: 600 }));
  row(0, 'Memtable');
  parts.push(rect(left, base(0) - s.memtable * unit, wide, s.memtable * unit, 'none', ` stroke="${BLUEPRINT.line}" stroke-width="2"`),
    text(left + wide / 2, base(0) - s.memtable * unit - 10, 16, `${held} of ${s.memtable} keys`, { weight: 600, anchor: 'middle' }));
  if (held) parts.push(rect(left + 6, base(0) - held * unit, wide - 12, held * unit, BLUEPRINT.line));
  levels.forEach((files, l) => {
    row(l + 1, `Level ${l}`);
    const slot = Math.min(64, span / Math.max(files.length, 1)), bar = slot * 0.7;
    if (!files.length) parts.push(text(left, base(l + 1) - 10, 15, 'no files'));
    files.forEach((f, i) => {
      const x = left + slot * i + (slot - bar) / 2, height = f.keys * unit;
      parts.push(rect(x, base(l + 1) - height, bar, height, BLUEPRINT.line),
        text(x + bar / 2, base(l + 1) - height - 10, 16, String(f.keys), { weight: 600, anchor: 'middle' }));
    });
  });
  parts.push(text(36, scaleAt, 17, `Each bar is as tall as the keys it holds, on one scale: full height is ${counted(full, 'key')}.`));
  summary.forEach((line, i) => parts.push(text(36, after + 28 * i, 18, line)));
  const desc = `${rows.join('. ')}. ${still} Each file is a bar as tall as the keys it holds, oldest on the left, and the memtable's outline is as tall as the keys it flushes at, all on one scale where full height is ${counted(full, 'key')}.`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="${id}-title ${id}-desc">`
    + `<title id="${id}-title">${escape(`An LSM tree after ${s.writes} writes: the memtable flushes at ${s.memtable} keys and compaction is ${s.compaction ? 'on' : 'off'}`)}</title><desc id="${id}-desc">${escape(desc)}</desc>`
    + `<g font-family="${FONT}">${parts.join('')}</g></svg>\n`;
}

export const POSTERS = { 'shard-load': shardLoadPoster, 'count-min': countMinPoster, 'geo-cells': geoCellsPoster, lsm: lsmPoster };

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
