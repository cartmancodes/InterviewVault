// Opens the built pages that carry a 3D sandbox in headless Chrome and uses each
// one the way a reader would, checking that its stage is really drawn. Run after
// build-site.mjs:
//   node check-sandbox.mjs                  check every sandbox figure
//   node check-sandbox.mjs --shots <dir>    also write <id>-light/-dark/-phone.png
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSandboxes } from './sandbox-registry.mjs';
import { launchBrowser, openPage, showFigure, waitState, waitSettled, serveDir, stagePixels, notDrawn, blend } from './sandbox-browser.mjs';
import { BLUEPRINT } from './template/sandbox/kit.js';
import { BAND_OPACITY } from './template/sandbox/scenes/hash-ring.js';
import { COLORS } from './template/sandbox/scenes/hash-ring.model.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(REPO, 'site');
const FIGURES = 'figure[data-sandbox]';
const SETTLE_MS = 8000;

function pagesWithSandboxes(dir, found = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) pagesWithSandboxes(file, found);
    else if (entry.name === 'index.html' && fs.readFileSync(file, 'utf8').includes('data-sandbox="')) {
      found.push('/' + path.relative(SITE, path.dirname(file)).split(path.sep).filter(Boolean).join('/'));
    }
  }
  return found.sort().map(route => (route === '/' ? route : route + '/'));
}

// What a drawn ring has on its canvas: the line colour, and the arc bands in the
// database colours as they land on the stage.
const RING_DRAWN = { line: BLUEPRINT.line, colours: COLORS.map(color => blend(color, BLUEPRINT.stage, BAND_OPACITY)) };

const statusOf = figure => figure.$eval('.sandbox-status', node => node.textContent.trim()).catch(() => null);

async function useFigure(page, index, label, problems) {
  const fail = message => problems.push(`${label}: ${message}`);
  await showFigure(page, index);
  try {
    await waitState(page, 'ready', index);
    await waitSettled(page, index, SETTLE_MS);
  } catch (error) {
    return fail(error.message);
  }
  const figure = (await page.$$(FIGURES))[index];
  const drawn = async when => {
    try {
      const problem = notDrawn(await stagePixels(page, index), RING_DRAWN);
      if (problem) fail(`${when}, ${problem}`);
    } catch (error) { fail(`${when}, could not read the stage: ${error.message}`); }
  };
  await drawn('once settled');
  let status = await statusOf(figure);
  if (!status) return fail('no status line to read');

  const step = async (name, act) => {
    try { await act(); await waitSettled(page, index, SETTLE_MS); } catch (error) { return fail(`${name}: ${error.message}`); }
    const next = await statusOf(figure);
    if (next === status) fail(`status did not change after ${name} (still "${status}")`);
    status = next;
  };

  const remove = await figure.$('[data-remove]');
  if (!remove) fail('no [data-remove] button');
  else await step('removing a database', () => remove.click());

  const add = await figure.$('[data-action="add"]');
  if (!add) fail('no [data-action="add"] button');
  else await step('adding a database', () => add.click());

  const slider = await figure.$('[data-control="vnodes"]');
  if (!slider) fail('no [data-control="vnodes"] control');
  else {
    await step('moving the virtual nodes control', () => slider.evaluate(input => {
      input.value = input.max;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }));
  }

  const toggle = await figure.$('.sandbox-toggle');
  if (!toggle) fail('no .sandbox-toggle button');
  else {
    // The heading and caption are the entry's while the sandbox shows, and the
    // diagram's own while the diagram does.
    const entryWords = () => figure.evaluate(f => {
      const entry = JSON.parse(f.querySelector('.figure-sandbox').textContent);
      return f.querySelector('.figure-heading strong').textContent === entry.title
        && f.querySelector('figcaption').textContent === entry.description;
    });
    try {
      if (!(await entryWords())) fail('the sandbox is showing without its own title and description');
      await toggle.click();
      if (await entryWords()) fail('the diagram is showing with the sandbox\'s title and description');
      await toggle.click();
      if (!(await entryWords())) fail('the sandbox is showing again without its own title and description');
      await waitSettled(page, index, SETTLE_MS);
      await drawn('after toggling back to the sandbox');
    } catch (error) { fail(`toggle: ${error.message}`); }
  }

  const final = await page.$$eval(FIGURES, (figures, i) => figures[i].dataset.sandboxState, index);
  if (final !== 'ready') fail(`state is "${final}" after use, expected "ready"`);
}

async function takeShots(browser, base, routes, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const written = [];
  const looks = [
    ['light', { width: 1200 }, page => page.evaluateOnNewDocument(() => localStorage.setItem('iv-theme', 'light'))],
    ['dark', { width: 1200 }, page => page.evaluateOnNewDocument(() => localStorage.setItem('iv-theme', 'dark'))],
    ['phone', { width: 390, height: 844 }, page => page.evaluateOnNewDocument(() => localStorage.setItem('iv-theme', 'light'))],
  ];
  for (const route of routes) {
    for (const [name, size, before] of looks) {
      const page = await openPage(browser, base + route.slice(1), { ...size, before });
      try {
        const ids = await page.$$eval(FIGURES, figures => figures.map(figure => figure.dataset.sandbox));
        for (const [index, id] of ids.entries()) {
          await showFigure(page, index);
          await waitState(page, 'ready', index);
          await waitSettled(page, index, SETTLE_MS);
          const file = path.join(dir, `${id}-${name}.png`);
          await (await page.$$(FIGURES))[index].screenshot({ path: file });
          written.push(file);
        }
      } finally { await page.close(); }
    }
  }
  return written;
}

const shotsAt = process.argv.indexOf('--shots');
const shotsDir = shotsAt > 0 ? process.argv[shotsAt + 1] : null;
if (shotsAt > 0 && !shotsDir) {
  console.error('--shots needs a folder');
  process.exit(2);
}

const expected = loadSandboxes(REPO).size;
const routes = fs.existsSync(SITE) ? pagesWithSandboxes(SITE) : [];
const problems = [];
let figures = 0;
let shots = [];
const server = await serveDir(SITE);
const browser = await launchBrowser();
try {
  for (const route of routes) {
    const page = await openPage(browser, server.url + route.slice(1), { width: 1200 });
    try {
      const count = await page.$$eval(FIGURES, found => found.length);
      figures += count;
      for (let index = 0; index < count; index++) await useFigure(page, index, `${route} figure ${index + 1}`, problems);
      for (const problem of page.problems) problems.push(`${route}: page error: ${problem}`);
    } finally { await page.close(); }
  }
  if (figures !== expected) problems.push(`expected ${expected} sandbox figures, found ${figures}`);
  if (shotsDir && !problems.length) shots = await takeShots(browser, server.url, routes, shotsDir);
} finally {
  await browser.close();
  await server.close();
}

if (problems.length) {
  console.error(`${problems.length} sandbox problem(s):`);
  for (const problem of problems) console.error('  ' + problem);
  process.exit(1);
}
console.log(`sandboxes OK — ${figures} figures on ${routes.length} pages`);
for (const file of shots) console.log(`  wrote ${file}`);
