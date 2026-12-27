// Browser helpers shared by the sandbox tests and the built-site sandbox check:
// a headless Chrome with software WebGL, pages that record their own errors,
// a stand-in for the font host, waits on the loader's figure states, a check of the pixels a stage drew, the
// controls a scene's driver uses, and a small static file server.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import puppeteer from 'puppeteer';
import { MAX_DT } from './template/sandbox/kit.js';

const WEBGL_ARGS = ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

export function launchBrowser() {
  const chrome = process.env.CHROME_PATH;
  return puppeteer.launch({
    executablePath: chrome && fs.existsSync(chrome) ? chrome : undefined,
    args: WEBGL_ARGS,
  });
}

export async function openPage(browser, url, { width = 1200, height = 900, before } = {}) {
  const page = await browser.newPage();
  page.problems = [];
  page.on('pageerror', error => page.problems.push(String(error?.message ?? error)));
  page.on('console', message => { if (message.type() === 'error') page.problems.push(message.text()); });
  await page.setViewport({ width, height });
  if (before) await before(page);
  await page.goto(url, { waitUntil: 'load' });
  return page;
}

// The built pages ask Google Fonts for their typefaces. A check of the site must not pass or
// fail by whether that host answers, so it answers those requests itself, with an empty
// stylesheet, and no request leaves the machine. Every other request goes through as it is, so
// a missing local file or a script that fails is still reported. Pass it as openPage's `before`.
// It takes over the page's request interception, so a test that holds requests back itself
// cannot use both.
export const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
export async function stubFonts(page) {
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (request.isInterceptResolutionHandled()) return;
    let host = '';
    try { host = new URL(request.url()).hostname; } catch { /* Not a URL with a host: let it through. */ }
    if (FONT_HOSTS.includes(host)) {
      request.respond({ status: 200, contentType: 'text/css', headers: { 'access-control-allow-origin': '*', 'x-sandbox-stub': 'font' }, body: '' });
    } else request.continue();
  });
}

export const showFigure = (page, index = 0) => page.$$eval('figure[data-sandbox]',
  (figures, i) => figures[i].scrollIntoView({ block: 'center', behavior: 'instant' }), index);

const figureState = (page, index) => page.$$eval('figure[data-sandbox]', (figures, i) => figures[i]?.dataset.sandboxState, index);

// On timeout, say what the figure is doing instead, so a failed test names the state.
// Reading it needs the page's main thread, which may still be busy with the work
// that made the wait time out, so the message says how late the reading came.
async function waitFor(page, check, args, timeout, describe) {
  let found;
  try {
    found = await page.waitForFunction(check, { timeout }, ...args);
  } catch (error) {
    if (error?.name !== 'TimeoutError') throw error;
    const late = Date.now();
    const state = await figureState(page, args[0]);
    throw new Error(`${describe} within ${timeout} ms (figure state: ${state}, read ${Date.now() - late} ms after the timeout)`);
  }
  try { return await found.jsonValue(); } finally { await found.dispose(); }
}

// A figure in one of these states never leaves it, so waiting on it is over.
const FINAL = ['failed', 'static'];

// Software WebGL does the GPU's work on the CPU, and the page's first WebGL
// context alone can block it for over ten seconds on a busy machine, so the
// budget is wide. A figure that fails ends the wait at once, so the budget
// costs time only when a figure hangs.
export async function waitState(page, state, index = 0, timeout = 60000) {
  const reached = await waitFor(page, (i, s, final) => {
    const now = document.querySelectorAll('figure[data-sandbox]')[i]?.dataset.sandboxState;
    return (now === s || final.includes(now)) && now;
  }, [index, state, FINAL], timeout, `figure ${index} did not reach "${state}"`);
  if (reached !== state) throw new Error(`figure ${index} is "${reached}", so it will not reach "${state}"`);
}

// Waits for the stage to stop drawing. The budget only guards against a stage that
// never settles: how long settling takes is asserted with settlesWithin and jumps.
export const waitSettled = (page, index = 0, timeout = 60000) => waitFor(page,
  i => document.querySelectorAll('figure[data-sandbox]')[i]?.querySelector('.sandbox-stage')?.dataset.settled === 'true',
  [index], timeout, `figure ${index} did not settle`);

// ---- how long a change takes to settle, on the animation's own clock ----------
// Scenes do not ease over a fixed number of frames. Each frame, they ease by the dt
// that the kit passes them: the time since the last frame, capped at MAX_DT (exported
// by kit.js and imported here, so the two cannot drift). How far an animation has got is
// therefore the sum of those dts, whatever the frame rate. That sum is the honest measure of "settles within two
// seconds". At 60 frames a second it is wall time. On a busy machine with software
// WebGL, it is the time the animation lived through, while the wall clock runs on.
// "At once" under reduced motion is a jump, which takes no time, so it is counted in
// frames.
//
// A scene's tests assert settling with these two helpers, never with a waitSettled
// budget:
//   await settlesWithin(page, () => page.click('[data-action="add"]'), 2);
//   await jumps(page, () => page.click('[data-action="add"]'));   // with reduced motion on
// A jump draws its end state on the first frame. One more frame is allowed, for a
// scene whose first frame adds a label (which asks for another frame) and then stops.
export const JUMP_FRAMES = 2;

// In the page: count the frames the kit draws on one stage, and add up the dt it
// passes, from begin() until end(). A kit frame is a frame callback that writes the
// stage's data-settled, which frame() does every time. Nothing else that runs in a
// frame callback writes it. The meter wraps whatever requestAnimationFrame is there,
// so a test's own frame counter keeps working. The kit looks requestAnimationFrame up
// on every call, so installing the meter after the page has loaded is enough.
function installMeter(maxDt) {
  if (window.__settle) return;
  const writes = new MutationObserver(() => {});
  writes.observe(document, { subtree: true, attributes: true, attributeFilter: ['data-settled'] });
  const meter = window.__settle = {
    stage: null, last: 0, frames: 0, seconds: 0,
    begin(index) {
      writes.takeRecords();
      Object.assign(meter, { stage: document.querySelectorAll('figure[data-sandbox]')[index]?.querySelector('.sandbox-stage') ?? null, last: performance.now(), frames: 0, seconds: 0 });
      return !!meter.stage;
    },
    end() {
      const { frames, seconds } = meter;
      meter.stage = null;
      return { frames, seconds };
    },
  };
  const raf = window.requestAnimationFrame;
  window.requestAnimationFrame = callback => raf.call(window, now => {
    writes.takeRecords();
    callback(now);
    if (!meter.stage || !writes.takeRecords().some(record => record.target === meter.stage)) return;
    meter.frames++;
    meter.seconds += Math.min(maxDt, Math.max(0, (now - meter.last) / 1000));
    meter.last = now;
  });
}

// Run act (a reader's action) on a stage that has stopped drawing. Wait until the stage
// settles again, and return { frames, seconds }: the frames drawn and the animation time
// that passed. The first frame's dt is counted from just before act, so seconds can
// be at most one capped frame more than the kit's own count.
export async function settling(page, act, { index = 0, timeout = 60000 } = {}) {
  await waitSettled(page, index, timeout);
  await page.evaluate(installMeter, MAX_DT);
  if (!(await page.evaluate(i => window.__settle.begin(i), index))) throw new Error(`figure ${index} has no stage`);
  let took;
  try {
    await act();
    await waitSettled(page, index, timeout);
  } finally {
    took = await page.evaluate(() => window.__settle.end());
  }
  return took;
}

const said = ({ frames, seconds }) => `${frames} frames and ${seconds.toFixed(2)} s of animation time`;

// The change animates (it draws at least one frame) and settles within `limit`
// seconds of animation time.
//
// How settlesWithin and jumps measure, and what they cannot see:
// - `act` is one reader action (a click, a key, a slider move). Call them once per action;
//   several actions in one `act` are measured as one change.
// - Both throw when nothing is drawn after `act`: a change that should show must draw.
// - `options.index` picks the figure on the page (the nth figure[data-sandbox], 0 first);
//   `options.timeout` is how long to wait for it to settle, in wall-clock milliseconds.
// - jumps tests reduced motion, so emulate prefers-reduced-motion: reduce before calling it.
// - They see frames only through the stage's data-settled, which the kit's loop writes. Motion
//   outside that loop (CSS transitions, a scene's own timer) is not measured, and neither is a
//   stall between frames: the dt of a frame is capped at MAX_DT, as the kit caps it.
export async function settlesWithin(page, act, limit, options) {
  const took = await settling(page, act, options);
  if (took.frames < 1) throw new Error(`nothing was drawn after the change (${said(took)})`);
  if (took.seconds > limit) throw new Error(`the change took ${said(took)} to settle, more than ${limit} s`);
  return took;
}

// The change is drawn and settles at once: in at most JUMP_FRAMES frames. Needs reduced motion
// emulated first; see settlesWithin for what both measure.
export async function jumps(page, act, options) {
  const took = await settling(page, act, options);
  if (took.frames < 1) throw new Error(`nothing was drawn after the change (${said(took)})`);
  if (took.frames > JUMP_FRAMES) throw new Error(`the change animated instead of jumping: ${said(took)}, more than ${JUMP_FRAMES} frames`);
  return took;
}

// ---- what the stage really drew ----------------------------------------------

// Decode an 8-bit, non-interlaced RGB or RGBA PNG (what Chrome's screenshots are)
// into RGBA bytes, with node:zlib only.
export function decodePng(buffer) {
  if (buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not a PNG');
  let width = 0, height = 0, channels = 0;
  const parts = [];
  for (let at = 8; at < buffer.length;) {
    const length = buffer.readUInt32BE(at), type = buffer.toString('latin1', at + 4, at + 8);
    const data = buffer.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      channels = { 2: 3, 6: 4 }[data[9]];
      if (data[8] !== 8 || !channels || data[12] !== 0) throw new Error('unsupported PNG: only 8-bit, non-interlaced RGB or RGBA');
    } else if (type === 'IDAT') parts.push(data);
    else if (type === 'IEND') break;
    at += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(parts));
  const stride = width * channels, rgba = Buffer.alloc(width * height * 4);
  let previous = Buffer.alloc(stride), line = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1), filter = raw[start];
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? line[x - channels] : 0, b = previous[x], c = x >= channels ? previous[x - channels] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const predictor = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      if (predictor === undefined) throw new Error(`bad PNG filter ${filter}`);
      line[x] = (raw[start + 1 + x] + predictor) & 255;
    }
    for (let x = 0; x < width; x++) {
      for (let k = 0; k < channels; k++) rgba[(y * width + x) * 4 + k] = line[x * channels + k];
      if (channels === 3) rgba[(y * width + x) * 4 + 3] = 255;
    }
    [previous, line] = [line, previous];
  }
  return { width, height, rgba };
}

// Screenshot one figure's canvas as the reader sees it, with everything the stage
// lays over it (the HTML labels) hidden, so that only what WebGL drew is counted.
export async function stagePixels(page, index = 0) {
  const figure = (await page.$$('figure[data-sandbox]'))[index];
  const canvas = await figure.$('.sandbox-stage canvas');
  if (!canvas) throw new Error(`figure ${index} has no stage canvas`);
  const hide = on => figure.$$eval('.sandbox-stage > :not(canvas)', (layers, on) => layers.forEach(l => { l.style.opacity = on ? '0' : ''; }), on);
  await hide(true);
  try {
    return decodePng(Buffer.from(await canvas.screenshot({ captureBeyondViewport: false })));
  } finally { await hide(false); }
}

// How many pixels, away from the edges (where a focus ring may sit), are within
// `tolerance` of each colour on every channel.
export function countColours({ width, height, rgba }, colours, { tolerance = 6, margin = 6 } = {}) {
  const wanted = colours.map(hex => hex.slice(1).match(/../g).map(c => parseInt(c, 16)));
  const counts = wanted.map(() => 0);
  for (let y = margin; y < height - margin; y++) {
    for (let x = margin; x < width - margin; x++) {
      const o = (y * width + x) * 4;
      wanted.forEach(([r, g, b], i) => {
        if (Math.abs(rgba[o] - r) <= tolerance && Math.abs(rgba[o + 1] - g) <= tolerance && Math.abs(rgba[o + 2] - b) <= tolerance) counts[i]++;
      });
    }
  }
  return counts;
}

// A colour drawn at `opacity` over `under`. WebGL blends the sRGB values the
// shader writes, so this is what lands on the canvas.
export const blend = (hex, under, opacity) => '#' + hex.slice(1).match(/../g)
  .map((c, i) => Math.round(parseInt(c, 16) * opacity + parseInt(under.slice(1 + i * 2, 3 + i * 2), 16) * (1 - opacity))
    .toString(16).padStart(2, '0')).join('');

// A problem sentence unless the canvas has `least` pixels of the line colour and
// `least` of at least one of `colours`; null when it is really drawn.
export function notDrawn(pixels, { line, colours, least = 200 }) {
  const [lines, ...each] = countColours(pixels, [line, ...colours]);
  const best = Math.max(0, ...each);
  return lines >= least && best >= least ? null
    : `the stage is not drawn: ${lines} pixels of ${line} and ${best} of the most-drawn of ${colours.join(', ')}, need ${least} of each`;
}

// ---- the controls a scene driver uses ----------------------------------------
// Each takes the figure's element handle and throws Error('no <selector>') when
// the control is not there, so a check names what a scene lost.

async function control(figure, selector) {
  return (await figure.$(selector)) ?? Promise.reject(new Error(`no ${selector}`));
}
const named = name => `[data-control="${name}"]`;

export async function press(figure, selector) {
  await (await control(figure, selector)).click();
}

// Move a range control to stop number `index` (or its last stop, for 'max').
export async function setStop(figure, name, index) {
  await (await control(figure, named(name))).evaluate((input, at) => {
    input.value = at === 'max' ? input.max : String(at);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, index);
}

// Pick an option of a choice (a fieldset of radios), by clicking its radio.
export async function choose(figure, name, value) {
  const group = await control(figure, named(name));
  let radio = null;
  for (const input of await group.$$('input')) if ((await input.evaluate(el => el.value)) === value) radio = input;
  if (!radio) throw new Error(`no option "${value}" in ${named(name)}`);
  await radio.click();
}

// Tick or untick a checkbox control, by clicking it only when it must change.
export async function setSwitch(figure, name, checked) {
  const box = await control(figure, named(name));
  if ((await box.evaluate(input => input.checked)) !== checked) await box.click();
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
};

// Serve on a free local port. route(pathname) returns { body, type } or a file path, or null for 404.
export function listen(route, port = 0) {
  const server = http.createServer((request, response) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(request.url, 'http://local').pathname); } catch { pathname = null; }
    const found = pathname && route(pathname);
    const file = typeof found === 'string' && fs.existsSync(found) && fs.statSync(found).isFile() ? found : null;
    if (!found || (typeof found === 'string' && !file)) {
      response.writeHead(404, { 'content-type': 'text/plain' });
      response.end('not found');
      return;
    }
    const body = file ? fs.readFileSync(file) : found.body;
    const type = file ? MIME[path.extname(file)] || 'application/octet-stream' : found.type;
    response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
    response.end(body);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${server.address().port}/`,
      close: () => new Promise(done => { server.closeAllConnections(); server.close(() => done()); }),
    }));
  });
}

// Inside dir only: a path that climbs out of it is a 404.
export function fileIn(dir, pathname) {
  const root = path.resolve(dir);
  const file = path.resolve(root, '.' + path.posix.normalize(pathname));
  return file === root || file.startsWith(root + path.sep) ? file : null;
}

export const serveDir = dir => listen(pathname => fileIn(dir, pathname.endsWith('/') ? pathname + 'index.html' : pathname));
