// Opens the built pages that carry a 3D sandbox in headless Chrome and uses each
// one the way a reader would, checking that its stage is really drawn. Run after
// build-site.mjs:
//   node check-sandbox.mjs                  check every sandbox figure
//   node check-sandbox.mjs --shots <dir>    also write <id>-light/-dark/-phone.png
// What a drawn stage holds and what a reader does come from each scene's driver,
// sandbox-drivers/<scene>.mjs: drawn(preset) -> { line, colours } and steps ->
// [{ name, act(figure, page, preset) }], where preset is the entry's own. Each step
// must change the status line, unless its act returns false to say the entry's preset
// leaves that control out. An act decides that from the preset, never from what the
// page shows, so a control the preset asks for and the page lacks fails. At least two
// steps must run. The stage must also still be drawn after a quarter turn of the view,
// so a scene that sits off the point its camera turns about cannot pass.
// The pages' requests to Google Fonts are answered here, by stubFonts, so the check
// does not depend on that host.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSandboxes } from './sandbox-registry.mjs';
import { launchBrowser, openPage, showFigure, waitState, waitSettled, serveDir, stagePixels, notDrawn, stubFonts } from './sandbox-browser.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(REPO, 'site');
const FIGURES = 'figure[data-sandbox]';
// A change animates over a fixed number of frames, and under software WebGL on a
// busy machine each frame can take a second, so settling took up to 6 s when measured.
const SETTLE_MS = 20000;
// Presses of ArrowLeft, 0.1 radians each, that turn the view a quarter of the way round.
const QUARTER_TURN = 16;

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

const drivers = new Map();
async function driverFor(scene) {
  if (!drivers.has(scene)) {
    drivers.set(scene, await import(`./sandbox-drivers/${scene}.mjs`).catch(error => {
      if (error?.code === 'ERR_MODULE_NOT_FOUND' && error.message.includes(`sandbox-drivers/${scene}.mjs`)) return null;
      throw error;
    }));
  }
  return drivers.get(scene);
}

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
  const entry = await figure.$eval('.figure-sandbox', node => JSON.parse(node.textContent));
  const driver = await driverFor(entry.scene);
  if (!driver) return fail(`no driver for scene ${entry.scene}: add tools/sandbox-drivers/${entry.scene}.mjs`);
  const drawn = async when => {
    try {
      const problem = notDrawn(await stagePixels(page, index), driver.drawn(entry.preset));
      if (problem) fail(`${when}, ${problem}`);
    } catch (error) { fail(`${when}, could not read the stage: ${error.message}`); }
  };
  await drawn('once settled');
  let status = await statusOf(figure);
  if (!status) return fail('no status line to read');

  // An act that returns false was told by the preset that this figure leaves the
  // control out, so there is no change to look for. At least two steps must
  // really run, so a figure cannot pass by skipping its controls.
  let ran = 0;
  const step = async (name, act) => {
    try {
      if ((await act()) === false) return;
      ran++;
      await waitSettled(page, index, SETTLE_MS);
    } catch (error) { return fail(`${name}: ${error.message}`); }
    const next = await statusOf(figure);
    if (next === status) fail(`status did not change after ${name} (still "${status}")`);
    status = next;
  };

  for (const { name, act } of driver.steps) await step(name, () => act(figure, page, entry.preset));
  if (ran < 2) fail(`only ${ran} of ${driver.steps.length} steps ran: a figure needs at least two controls a reader can use`);

  // Seen from the side, the scene is still on the stage, and Home brings the view back.
  try {
    await (await figure.$('.sandbox-stage')).focus();
    for (let i = 0; i < QUARTER_TURN; i++) await page.keyboard.press('ArrowLeft');
    await waitSettled(page, index, SETTLE_MS);
    await drawn('after a quarter turn of the view');
    await page.keyboard.press('Home');
    await waitSettled(page, index, SETTLE_MS);
    await drawn('after Home');
  } catch (error) { fail(`turning the view: ${error.message}`); }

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
      // Turning the view left the page scrolled to the stage, with the toggle at the window's top
      // edge, where the site's header covers it. Bring it to the middle, so the click lands on it.
      await toggle.evaluate(button => button.scrollIntoView({ block: 'center', behavior: 'instant' }));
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
    // The check answers the font host itself: whether Google Fonts is up says nothing about the site.
    const page = await openPage(browser, server.url + route.slice(1), { width: 1200, before: stubFonts });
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
