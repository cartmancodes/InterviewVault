// Browser helpers shared by the sandbox tests and the built-site sandbox check:
// a headless Chrome with software WebGL, pages that record their own errors,
// waits on the loader's figure states, and a small static file server.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import puppeteer from 'puppeteer';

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

export const showFigure = (page, index = 0) => page.$$eval('figure[data-sandbox]',
  (figures, i) => figures[i].scrollIntoView({ block: 'center', behavior: 'instant' }), index);

const figureState = (page, index) => page.$$eval('figure[data-sandbox]', (figures, i) => figures[i]?.dataset.sandboxState, index);

// On timeout, say what the figure is doing instead, so a failed test names the state.
async function waitFor(page, check, args, timeout, describe) {
  try {
    await page.waitForFunction(check, { timeout }, ...args);
  } catch (error) {
    if (error?.name !== 'TimeoutError') throw error;
    throw new Error(`${describe} within ${timeout} ms (figure state: ${await figureState(page, args[0])})`);
  }
}

export const waitState = (page, state, index = 0, timeout = 15000) => waitFor(page,
  (i, s) => document.querySelectorAll('figure[data-sandbox]')[i]?.dataset.sandboxState === s,
  [index, state], timeout, `figure ${index} did not reach "${state}"`);

export const waitSettled = (page, index = 0, timeout = 4000) => waitFor(page,
  i => document.querySelectorAll('figure[data-sandbox]')[i]?.querySelector('.sandbox-stage')?.dataset.settled === 'true',
  [index], timeout, `figure ${index} did not settle`);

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
