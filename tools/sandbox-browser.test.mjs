import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness, ALT } from './sandbox-dev.mjs';
import { launchBrowser, openPage, showFigure, waitState, waitSettled, settling, settlesWithin, jumps, JUMP_FRAMES } from './sandbox-browser.mjs';

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser.close(); });

const probe = (preset = {}) => ({ scene: 'probe', preset });
async function harness(figures, run, options) {
  const server = await startHarness({ figures, fixtures: true });
  const page = await openPage(browser, server.url, options);
  try { await run(page); if (options?.problems !== false) assert.deepEqual(page.problems, []); }
  finally { await page.close(); await server.close(); }
}
const state = (page, i = 0) => page.$$eval('figure[data-sandbox]', (f, i) => f[i].dataset.sandboxState, i);
const visible = (page, selector) => page.$eval(selector, el => !el.hidden && el.getClientRects().length > 0);
const countFrames = page => page.evaluateOnNewDocument(() => {
  window.__frames = 0;
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = fn => raf(t => { window.__frames++; fn(t); });
});

test('nothing loads until the figure is near, then the sandbox takes the diagram\'s place', () =>
  harness([probe()], async page => {
    const requested = [];
    page.on('request', r => requested.push(r.url()));
    await new Promise(r => setTimeout(r, 400));
    assert.ok(!requested.some(u => u.includes('/assets/vendor/')));
    assert.ok(await visible(page, '.figure-viewport'));
    await showFigure(page);
    await waitState(page, 'ready');
    assert.ok(!(await visible(page, '.figure-viewport')));
    assert.ok(await visible(page, '.sandbox-host canvas'));
    assert.ok(!(await visible(page, '.figure-expand')));
    assert.equal(await page.$eval('.sandbox-toggle', b => b.textContent), 'Show the diagram');
    assert.equal(await page.$eval('.sandbox-stage canvas', c => c.getAttribute('aria-hidden')), 'true');
  }));

test('the toggle swaps diagram and sandbox, and full size is only offered for the diagram', () =>
  harness([probe()], async page => {
    await showFigure(page); await waitState(page, 'ready');
    await page.click('.sandbox-toggle');
    assert.ok(await visible(page, '.figure-viewport'));
    assert.ok(await visible(page, '.figure-expand'));
    // The label says what a press does, so the button carries no pressed state as well.
    assert.equal(await page.$eval('.sandbox-toggle', b => `${b.textContent}|${b.getAttribute('aria-pressed')}`), 'Show the sandbox|null');
    await page.click('.figure-expand');
    assert.ok(!(await visible(page, '.figure-dialog .sandbox-toggle')));
    await page.click('.figure-dialog [data-close]');
    await page.click('.sandbox-toggle');
    assert.ok(await visible(page, '.sandbox-host canvas'));
  }));

test('the heading and caption are the diagram\'s own unless the sandbox is showing', () =>
  harness([probe()], async page => {
    const sandbox = ['Sandbox 1: probe', 'The probe scene, mounted by the dev harness.'];
    assert.deepEqual(await words(page), DIAGRAM_WORDS);
    assert.equal(await page.$eval('.figure-kind', el => el.textContent), 'Interactive sandbox');
    await showFigure(page); await waitState(page, 'ready');
    assert.deepEqual(await words(page), sandbox);
    await page.click('.sandbox-toggle');
    assert.deepEqual(await words(page), DIAGRAM_WORDS);
    await page.click('.sandbox-toggle');
    assert.deepEqual(await words(page), sandbox);
  }));

// A browser fires beforeprint before it lays the page out for paper, and afterprint once it is done.
const printing = (page, on) => page.evaluate(type => { window.dispatchEvent(new Event(type)); }, on ? 'beforeprint' : 'afterprint');

test('printing shows the diagram under its own heading and caption, and the sandbox\'s words return after', () =>
  harness([probe()], async page => {
    const sandbox = ['Sandbox 1: probe', 'The probe scene, mounted by the dev harness.'];
    await showFigure(page); await waitState(page, 'ready');
    assert.deepEqual(await words(page), sandbox);
    await printing(page, true);
    assert.deepEqual(await words(page), DIAGRAM_WORDS);
    await page.emulateMediaType('print');
    const display = selector => page.$eval(selector, el => getComputedStyle(el).display);
    assert.notEqual(await display('.figure-viewport'), 'none', 'the diagram is not printed');
    assert.deepEqual([await display('.sandbox-host'), await display('.sandbox-toggle')], ['none', 'none'], 'the sandbox is printed');
    await page.emulateMediaType('screen');
    await printing(page, false);
    assert.deepEqual(await words(page), sandbox);
    // With the diagram showing, printing changes nothing, before or after.
    await page.click('.sandbox-toggle');
    await printing(page, true);
    assert.deepEqual(await words(page), DIAGRAM_WORDS);
    await printing(page, false);
    assert.deepEqual(await words(page), DIAGRAM_WORDS);
    await page.click('.sandbox-toggle');
    assert.deepEqual(await words(page), sandbox);
  }));

test('a figure that fell back to the diagram keeps the diagram\'s words after printing', () =>
  harness([probe()], async page => {
    await showFigure(page); await waitState(page, 'ready');
    await page.evaluate(() => document.querySelector('.sandbox-host').dispatchEvent(new CustomEvent('sandbox:lost', { bubbles: true })));
    assert.equal(await state(page), 'failed');
    await printing(page, true);
    await printing(page, false);
    assert.deepEqual(await words(page), DIAGRAM_WORDS);
  }, { problems: false }));

// Hold three.js back until the test lets it through.
const holdThree = page => {
  page.held = [];
  page.release = () => page.held.splice(0).forEach(r => r.continue());
  return page.setRequestInterception(true).then(() => page.on('request', r => {
    if (r.url().includes('/assets/vendor/')) page.held.push(r); else r.continue();
  }));
};

test('opening full size during a slow load keeps the diagram in the dialog, and the sandbox can be shown after', () =>
  harness([probe()], async page => {
    await showFigure(page); await waitState(page, 'loading');
    await page.click('.figure-expand');
    assert.ok(await page.$eval('figure[data-sandbox]', f => !!f.closest('dialog[open]')));
    page.release();
    await waitState(page, 'ready');
    assert.ok(await page.$eval('figure[data-sandbox]', f => !!f.closest('dialog[open]')));
    assert.ok(await visible(page, '.figure-dialog .figure-viewport'));
    assert.ok(!(await visible(page, '.figure-dialog .sandbox-host')));
    assert.deepEqual(await words(page), DIAGRAM_WORDS);
    await page.click('.figure-dialog [data-close]');
    await page.waitForFunction(() => !document.querySelector('figure[data-sandbox]').closest('dialog'));
    assert.equal(await page.$eval('.sandbox-toggle', b => b.textContent), 'Show the sandbox');
    await page.click('.sandbox-toggle');
    assert.ok(await visible(page, '.sandbox-host canvas'));
    assert.ok(!(await visible(page, '.figure-viewport')));
    assert.deepEqual(await words(page), ['Sandbox 1: probe', 'The probe scene, mounted by the dev harness.']);
  }, { before: holdThree }));

test('without WebGL the figure stays exactly as built', () =>
  harness([probe()], async page => {
    await showFigure(page); await waitState(page, 'static');
    assert.equal(await page.$('.sandbox-host, .sandbox-note, .sandbox-toggle'), null);
    assert.ok(await visible(page, '.figure-viewport'));
    assert.deepEqual(await words(page), DIAGRAM_WORDS);
  }, { before: page => page.evaluateOnNewDocument(() => { HTMLCanvasElement.prototype.getContext = () => null; }) }));

test('with Save-Data the reader chooses to load', () =>
  harness([probe()], async page => {
    const vendor = []; page.on('request', r => { if (r.url().includes('/assets/vendor/')) vendor.push(r.url()); });
    await showFigure(page); await waitState(page, 'waiting');
    await new Promise(r => setTimeout(r, 400));
    assert.deepEqual(vendor, []);
    await page.click('.sandbox-load');
    await waitState(page, 'ready');
    assert.equal(await page.$('.sandbox-load'), null);
    assert.equal(await page.evaluate(() => document.activeElement?.className), 'sandbox-toggle');
  }, { before: page => page.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } })) }));

const FAILED = 'The 3D sandbox could not load. The diagram above still shows the idea.';
const words = (page, i = 0) => page.$$eval('figure[data-sandbox]', (f, i) =>
  [f[i].querySelector('.figure-heading strong').textContent, f[i].querySelector('figcaption').textContent], i);
const DIAGRAM_WORDS = ['Harness figure 1: probe', ALT];
const assertFailed = async page => {
  await waitState(page, 'failed');
  assert.ok(await visible(page, '.figure-viewport'));
  assert.ok(await visible(page, '.figure-expand'));
  assert.equal(await page.$('.sandbox-host, .sandbox-toggle'), null);
  assert.deepEqual(await page.$$eval('p.sandbox-note', ps => ps.map(p => p.textContent)), [FAILED]);
  const [heading, caption] = await words(page);
  assert.match(heading, /^Harness figure 1: /);
  assert.equal(caption, ALT);
};

test('a scene that cannot be fetched leaves the diagram and says so', async () => {
  const server = await startHarness({ figures: [{ scene: 'missing', preset: {} }], fixtures: true });
  const page = await openPage(browser, server.url);
  try { await showFigure(page); await assertFailed(page); } finally { await page.close(); await server.close(); }
});

test('a scene that throws while mounting leaves the diagram and says so, and warns why', async () => {
  const server = await startHarness({ figures: [probe({ throw: true })], fixtures: true });
  const warnings = [];
  const page = await openPage(browser, server.url, { before: page => page.on('console', m => { if (m.type() === 'warn') warnings.push(m.text()); }) });
  try {
    await showFigure(page); await assertFailed(page);
    assert.ok(warnings.some(w => w.includes('harness-0') && w.includes('probe: told to throw')), warnings.join('\n'));
  } finally { await page.close(); await server.close(); }
});

test('a lost WebGL context falls back to the diagram', () =>
  harness([probe()], async page => {
    await showFigure(page); await waitState(page, 'ready');
    await page.$eval('.sandbox-stage canvas', c => c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
    await assertFailed(page);
    assert.equal(await page.evaluate(() => window.__probe.disposed), 1);
  }, { problems: false }));

test('mounting above the viewport does not move what the reader is reading', () =>
  harness([probe()], async page => {
    const markerTop = () => page.$eval('#after', el => el.getBoundingClientRect().top);
    await page.evaluate(() => window.scrollTo(0, document.querySelector('#after').offsetTop + 1200));
    assert.equal(await state(page), undefined);
    await page.evaluate(() => window.scrollTo(0, document.querySelector('#after').offsetTop + 150));
    const before = await markerTop();
    await waitState(page, 'ready');
    await new Promise(r => setTimeout(r, 200));
    assert.ok(Math.abs(await markerTop() - before) <= 2);
  }));

test('nothing moves on its own, and the loop stops when the figure leaves the screen', () =>
  harness([probe()], async page => {
    await showFigure(page); await waitState(page, 'ready'); await waitSettled(page);
    const idle = await page.evaluate(() => window.__frames);
    await new Promise(r => setTimeout(r, 1000));
    assert.equal(await page.evaluate(() => window.__frames), idle);
    await page.click('[data-action="go"]');
    await page.evaluate(() => window.scrollTo(0, 0));
    await new Promise(r => setTimeout(r, 300));
    const away = await page.evaluate(() => window.__frames);
    await new Promise(r => setTimeout(r, 600));
    assert.equal(await page.evaluate(() => window.__frames), away);
  }, { before: countFrames }));

test('the view turns from the keyboard and Home puts it back', () =>
  harness([probe()], async page => {
    await showFigure(page); await waitState(page, 'ready'); await waitSettled(page);
    const where = () => page.$eval('.sandbox-labels > *', el => el.getBoundingClientRect().left);
    const start = await where();
    await page.focus('.sandbox-stage');
    await page.keyboard.press('ArrowLeft'); await waitSettled(page);
    assert.ok(Math.abs(await where() - start) > 3);
    await page.keyboard.press('Home'); await waitSettled(page);
    assert.ok(Math.abs(await where() - start) <= 1);
    assert.ok(await page.$eval('.sandbox-stage', el => document.getElementById(el.getAttribute('aria-describedby')).textContent.includes('arrow keys')));
  }));

test('a stage can start from its own home view, and Home returns there', () =>
  harness([probe({ home: { yaw: 0, pitch: 0.4 } })], async page => {
    await showFigure(page); await waitState(page, 'ready'); await waitSettled(page);
    // Seen from straight ahead, the probe's label at (2, 0, 0) on a stage of radius 3 sits half
    // way from the middle to the right edge, at mid height, whatever the pitch.
    const where = () => page.$eval('.sandbox-stage', stage => {
      const s = stage.getBoundingClientRect(), r = stage.querySelector('.probe-label').getBoundingClientRect();
      return [(r.left + r.width / 2 - s.left) / s.width, (r.top + r.height / 2 - s.top) / s.height];
    });
    const home = ([x, y]) => Math.abs(x - 0.75) < 0.01 && Math.abs(y - 0.5) < 0.01;
    assert.ok(home(await where()), `the label is at ${await where()}`);
    await page.focus('.sandbox-stage');
    await page.keyboard.press('ArrowLeft'); await waitSettled(page);
    assert.ok(!home(await where()), 'the view did not turn');
    await page.keyboard.press('Home'); await waitSettled(page);
    assert.ok(home(await where()), `Home left the label at ${await where()}`);
  }));

test('a stage can turn about its own centre, which then stays in the middle from every side', () =>
  harness([probe({ center: [2, 0, 0] })], async page => {
    await showFigure(page); await waitState(page, 'ready'); await waitSettled(page);
    // The probe's label is at (2, 0, 0), the point the camera turns about.
    const where = () => page.$eval('.sandbox-stage', stage => {
      const s = stage.getBoundingClientRect(), r = stage.querySelector('.probe-label').getBoundingClientRect();
      return [(r.left + r.width / 2 - s.left) / s.width, (r.top + r.height / 2 - s.top) / s.height];
    });
    const middle = ([x, y]) => Math.abs(x - 0.5) < 0.01 && Math.abs(y - 0.5) < 0.01;
    assert.ok(middle(await where()), `at home the label is at ${await where()}`);
    await page.focus('.sandbox-stage');
    for (const [key, presses] of [['ArrowLeft', 16], ['ArrowLeft', 16], ['ArrowUp', 8], ['ArrowDown', 20], ['Home', 1]]) {
      for (let i = 0; i < presses; i++) await page.keyboard.press(key);
      await waitSettled(page);
      assert.ok(middle(await where()), `after ${presses} ${key} the label is at ${await where()}`);
    }
  }));

test('after many turns, Home takes the short way back', () =>
  harness([probe()], async page => {
    await showFigure(page); await waitState(page, 'ready'); await waitSettled(page);
    const where = () => page.$eval('.sandbox-labels > *', el => el.getBoundingClientRect().left);
    const start = await where();
    await page.focus('.sandbox-stage');
    // 63 steps of 0.1 is one full turn and a hair more: the view is almost home.
    for (let i = 0; i < 63; i++) await page.keyboard.press('ArrowLeft');
    await waitSettled(page);
    const off = Math.abs(await where() - start);
    await page.evaluate(() => {
      const label = document.querySelector('.sandbox-labels > *');
      window.__lefts = [];
      const sample = () => { window.__lefts.push(label.getBoundingClientRect().left); if (window.__lefts.length < 90) requestAnimationFrame(sample); };
      requestAnimationFrame(sample);
    });
    await page.keyboard.press('Home'); await waitSettled(page);
    await page.waitForFunction(() => window.__lefts.length >= 90);
    const lefts = await page.evaluate(() => window.__lefts);
    const worst = Math.max(...lefts.map(left => Math.abs(left - start)));
    assert.ok(worst <= off + 2, `the label started ${off.toFixed(1)} px from home and strayed ${worst.toFixed(1)} px on the way`);
  }));

test('only a primary-button drag turns the view, and a lost capture ends it', () =>
  harness([probe()], async page => {
    await showFigure(page); await waitState(page, 'ready'); await waitSettled(page);
    await page.$eval('.sandbox-stage canvas', c => c.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const box = await (await page.$('.sandbox-stage canvas')).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    assert.equal((await settling(page, () => page.mouse.down({ button: 'right' }))).frames, 0, 'a right-button press drew frames');
    await page.mouse.up({ button: 'right' });
    await page.$eval('.sandbox-stage canvas', canvas => canvas.addEventListener('gotpointercapture', () => { window.__captured = true; }));
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 4, box.y + box.height / 2);   // capture takes effect at the next pointer event
    await page.waitForFunction(() => window.__captured && document.querySelector('.sandbox-stage').dataset.settled === 'false', { timeout: 3000 });
    await page.$eval('.sandbox-stage canvas', canvas => canvas.releasePointerCapture(1));
    await page.mouse.move(box.x + box.width / 2 + 8, box.y + box.height / 2);
    await waitSettled(page);   // the drag has ended, or the stage would keep drawing
    await page.mouse.up();
  }));

test('reduced motion switched on while open makes the next change jump', () =>
  harness([probe()], async page => {
    await showFigure(page); await waitState(page, 'ready'); await waitSettled(page);
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await jumps(page, () => page.click('[data-action="go"]'));
    assert.equal(await page.$eval('.sandbox-status', el => el.textContent), 'moved 1');
  }));

test('switching the site theme restyles the controls and leaves the stage blue', () =>
  harness([probe()], async page => {
    await showFigure(page); await waitState(page, 'ready');
    const look = () => page.evaluate(() => [getComputedStyle(document.querySelector('.sandbox-controls')).backgroundColor,
      getComputedStyle(document.querySelector('.sandbox-stage')).backgroundColor]);
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    const light = await look();
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    const dark = await look();
    assert.notEqual(dark[0], light[0]);
    assert.deepEqual([light[1], dark[1]], ['rgb(28, 76, 134)', 'rgb(28, 76, 134)']);
  }));

test('two sandboxes on one page both mount without sharing ids', () =>
  harness([probe(), probe()], async page => {
    await showFigure(page, 0); await waitState(page, 'ready', 0);
    await showFigure(page, 1); await waitState(page, 'ready', 1);
    const ids = await page.$$eval('[id]', els => els.map(el => el.id));
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(await page.evaluate(() => window.__probe.mounts), 2);
  }));

test('on a 360 px phone the page does not scroll sideways and the stage is 4:3', () =>
  harness([probe()], async page => {
    await showFigure(page); await waitState(page, 'ready');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    const box = await page.$eval('.sandbox-stage', el => { const r = el.getBoundingClientRect(); return r.width / r.height; });
    assert.ok(Math.abs(box - 4 / 3) < 0.02);
  }, { width: 360, height: 740 }));

test('a frame callback that asks for frames still gets one frame per display frame, and none after dispose', () =>
  harness([probe({ spin: true })], async page => {
    await showFigure(page); await waitState(page, 'ready'); await waitSettled(page);
    await page.evaluate(() => {
      window.__display = 0;
      const tick = () => { window.__display++; if (!window.__probe.spun) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    await page.click('[data-action="spin"]');
    await page.waitForFunction(() => window.__probe.spun === 1, { timeout: 60000 });   // a hang guard: the spin is 0.3 s of animation time
    const { ticks, display } = await page.evaluate(() => ({ ticks: window.__probe.ticks, display: window.__display }));
    assert.ok(ticks > 0 && ticks <= display + 1, `${ticks} frame callbacks in ${display} display frames`);
    await page.click('[data-action="spin"]');
    await new Promise(r => setTimeout(r, 100));
    const before = await page.evaluate(() => { document.querySelector('[data-action="dispose"]').click(); return window.__frames; });
    await new Promise(r => setTimeout(r, 300));
    assert.equal(await page.evaluate(() => window.__frames), before);
    assert.equal(await page.$('.sandbox-stage'), null);
    assert.equal(await state(page), 'ready');
    assert.equal(await page.$('p.sandbox-note'), null);
    assert.deepEqual(await page.evaluate(() => window.__probe.canvases.map(c => c.getContext('webgl2').isContextLost())), [true]);
  }, { before: countFrames }));

const trackVisibility = page => page.evaluateOnNewDocument(() => {
  const listeners = window.__visibility = new Set();
  const add = document.addEventListener.bind(document), remove = document.removeEventListener.bind(document);
  document.addEventListener = (type, fn, ...rest) => { if (type === 'visibilitychange') listeners.add(fn); return add(type, fn, ...rest); };
  document.removeEventListener = (type, fn, ...rest) => { if (type === 'visibilitychange') listeners.delete(fn); return remove(type, fn, ...rest); };
});

test('a scene that throws after making its stage leaves nothing running', () =>
  harness([probe({ throwAfterStage: true })], async page => {
    const listening = () => page.evaluate(() => window.__visibility.size);
    const baseline = await listening();
    await showFigure(page); await assertFailed(page);
    assert.equal(await page.$('canvas'), null);
    assert.equal(await listening(), baseline);
    assert.deepEqual(await page.evaluate(() => window.__probe.canvases.map(c => c.getContext('webgl2').isContextLost())), [true]);
  }, { before: trackVisibility }));

import { createRing, describe as say, tallyRows, VNODE_STOPS } from './template/sandbox/scenes/hash-ring.model.js';

const ring = preset => [{ scene: 'hash-ring', preset }];
async function ringPage(preset, run, options) {
  const server = await startHarness({ figures: ring(preset) });
  const page = await openPage(browser, server.url, options);
  try { await showFigure(page); await waitState(page, 'ready'); await run(page); assert.deepEqual(page.problems, []); }
  finally { await page.close(); await server.close(); }
}
const shown = page => page.evaluate(() => ({
  strong: document.querySelector('.sandbox-status strong').textContent,
  rest: [...document.querySelector('.sandbox-status').childNodes].filter(n => n.nodeName !== 'STRONG').map(n => n.textContent).join('').trim(),
  tally: [...document.querySelectorAll('.sandbox-tally-row')].map(r => r.textContent.trim()),
}));
const expected = model => ({ ...say(model), tally: tallyRows(model).map(r => r.text) });
const setStop = (page, stop) => page.$eval('[data-control="vnodes"]', (input, index) => {
  input.value = String(index); input.dispatchEvent(new Event('input', { bubbles: true }));
}, VNODE_STOPS.indexOf(stop));

for (const preset of [{ servers: 3, virtualNodes: 3 }, { servers: 4, virtualNodes: 3 }]) {
  test(`every control reports what the model computes (${preset.servers} databases)`, () => ringPage(preset, async page => {
    const model = createRing(preset);
    assert.deepEqual(await shown(page), expected(model));
    const steps = [
      [() => page.click('[data-remove="DB2"]'), () => model.removeServer('DB2')],
      [() => page.click('[data-action="add"]'), () => model.addServer()],
      [() => page.click('[data-action="keys"]'), () => model.addKeys()],
      ...VNODE_STOPS.map(stop => [() => setStop(page, stop), () => model.setVirtualNodes(stop)]),
      [() => page.click('[data-action="reset"]'), () => model.reset()],
    ];
    for (const [act, mirror] of steps) { await act(); mirror(); assert.deepEqual(await shown(page), expected(model)); }
  }));
}

test('controls are disabled at the limits', () => ringPage({ servers: 3, virtualNodes: 3 }, async page => {
  const disabled = selector => page.$$eval(selector, els => els.map(el => el.disabled));
  for (let i = 0; i < 3; i++) await page.click('[data-action="add"]');
  assert.deepEqual(await disabled('[data-action="add"]'), [true]);
  for (let i = 0; i < 3; i++) await page.click('[data-action="keys"]');
  assert.deepEqual(await disabled('[data-action="keys"]'), [true]);
  for (let i = 0; i < 5; i++) await page.click('[data-remove]');
  assert.deepEqual(await disabled('[data-remove]'), [true]);
}));

test('a change settles within two seconds, and at once under reduced motion', () => ringPage({ servers: 3, virtualNodes: 3 }, async page => {
  await settlesWithin(page, () => page.click('[data-remove="DB1"]'), 2);
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await jumps(page, () => page.click('[data-action="add"]'));
}));

test('fast repeated input ends on the model\'s state and still settles within two seconds', () => ringPage({ servers: 3, virtualNodes: 3 }, async page => {
  const model = createRing({ servers: 3, virtualNodes: 3 });
  await settlesWithin(page, () => page.evaluate(count => {
    const slider = document.querySelector('[data-control="vnodes"]');
    for (let i = 0; i < count; i++) { slider.value = String(i); slider.dispatchEvent(new Event('input', { bubbles: true })); }
    document.querySelector('[data-action="add"]').click();
    document.querySelector('[data-remove="DB1"]').click();
    document.querySelector('[data-action="keys"]').click();
  }, VNODE_STOPS.length), 2);
  for (const stop of VNODE_STOPS) model.setVirtualNodes(stop);
  model.addServer(); model.removeServer('DB1'); model.addKeys();
  assert.deepEqual(await shown(page), expected(model));
}));

test('the fullest ring still mounts, hides per-node labels and settles', () => ringPage({ servers: 3, virtualNodes: 3 }, async page => {
  for (let i = 0; i < 3; i++) { await page.click('[data-action="add"]'); await page.click('[data-action="keys"]'); }
  await settlesWithin(page, () => setStop(page, 64), 2);
  assert.ok(await page.$eval('.sandbox-stage', el => el.classList.contains('is-crowded')));
}));

test('the controls have names, and the status is announced', () => ringPage({ servers: 3, virtualNodes: 3 }, async page => {
  assert.equal(await page.$eval('.sandbox-status', el => `${el.getAttribute('aria-live')}|${el.getAttribute('aria-atomic')}`), 'polite|true');
  assert.equal(await page.$eval('[data-control="vnodes"]', el => `${el.labels[0].textContent.includes('Virtual nodes per database')}|${el.getAttribute('aria-valuetext')}`), 'true|3 virtual nodes per database');
  assert.deepEqual(await page.$$eval('[data-remove]', els => els.map(el => el.textContent.trim())), ['Remove DB1', 'Remove DB2', 'Remove DB3']);
  assert.match(await page.$eval('.sandbox-stage', el => el.getAttribute('aria-label')), /^Hash ring with 3 databases\./);
  assert.match(await page.$eval('.sandbox-host .sandbox-note', el => el.textContent), /^Positions here come from a real hash/);
}));

for (const [noun, prefix, slider] of [['node', 'N', 'Virtual nodes on each node'], ['server', 'S', 'Virtual nodes per server']]) {
  test(`the ring's buttons and labels use the preset's noun (${noun})`, () => ringPage({ servers: 2, virtualNodes: 2, noun }, async page => {
    const words = () => page.evaluate(() => ({
      add: document.querySelector('[data-action="add"]').textContent.trim(),
      group: document.querySelector('.sandbox-group').getAttribute('aria-label'),
      remove: [...document.querySelectorAll('[data-remove]')].map(el => el.textContent.trim()),
      label: document.querySelector('[data-control="vnodes"]').labels[0].textContent,
      valueText: document.querySelector('[data-control="vnodes"]').getAttribute('aria-valuetext'),
      stage: document.querySelector('.sandbox-stage').getAttribute('aria-label'),
      text: document.querySelector('.sandbox-host').textContent,
    }));
    const first = await words();
    assert.equal(first.add, `Add a ${noun}`);
    assert.equal(first.group, `Remove a ${noun}`);
    assert.deepEqual(first.remove, [`Remove ${prefix}1`, `Remove ${prefix}2`]);
    assert.equal(first.label, slider);
    assert.equal(first.valueText, `2 virtual nodes ${slider.slice('Virtual nodes '.length)}`);
    assert.equal(first.stage.slice(0, `Hash ring with 2 ${noun}s.`.length), `Hash ring with 2 ${noun}s.`);
    await page.click(`[data-remove="${prefix}1"]`);
    assert.equal((await words()).stage.slice(0, `Hash ring with 1 ${noun}.`.length), `Hash ring with 1 ${noun}.`);
    assert.equal((await shown(page)).strong, `Removing ${prefix}1 moved ${createRing({ servers: 2, virtualNodes: 2, noun }).removeServer(`${prefix}1`).moved} of 30 keys.`);
    assert.doesNotMatch((await words()).text, /database|DB\d/i);
  }));
}

test('a ring button that reaches its limit hands the keyboard to Reset', () => ringPage({ servers: 3, virtualNodes: 3 }, async page => {
  const active = () => page.evaluate(() => document.activeElement.dataset.action ?? document.activeElement.tagName);
  for (const [action, presses] of [['add', 3], ['keys', 3]]) {
    await page.focus(`[data-action="${action}"]`);
    for (let i = 0; i < presses; i++) {
      assert.equal(await active(), action, `before press ${i + 1}`);
      await page.keyboard.press('Enter');
    }
    assert.deepEqual(await page.$eval(`[data-action="${action}"]`, b => b.disabled), true);
    assert.equal(await active(), 'reset', `after "${action}" reached its limit`);
  }
}));

// Every key on one database: the review's case, and then the most keys there can be.
for (const width of [1200, 360]) {
  test(`the tallest stack and its label stay inside the ring's stage from every side (${width} px)`, () => ringPage({ servers: 4, virtualNodes: 1 }, async page => {
    const label = () => page.$eval('.sandbox-stage', stage => {
      const s = stage.getBoundingClientRect(), r = stage.querySelector('.ring-node').getBoundingClientRect();
      return { name: stage.querySelector('.ring-node').textContent, count: stage.querySelectorAll('.ring-node').length,
        fits: r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom, top: Math.round(r.top - s.top) };
    });
    const fits = async when => {
      await page.$eval('.sandbox-stage', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await waitSettled(page);
      const at = await label();
      assert.equal(at.count, 1);
      assert.ok(at.fits, `${when}: the label of ${at.name} leaves the stage (its top is at ${at.top} px)`);
      // The stack reaches no higher than its label, so nothing drawn touches the top edge.
      const { width: w, rgba } = await stagePixels(page);
      const band = { width: w, height: 3, rgba: rgba.subarray(0, 3 * w * 4) };
      assert.deepEqual(countColours(band, [BLUEPRINT.line], { tolerance: 24, margin: 0 }), [0], `${when}: the stack reaches the top edge`);
    };
    for (const id of ['DB1', 'DB3', 'DB4']) await page.click(`[data-remove="${id}"]`);
    await fits('30 keys on one database');
    for (let i = 0; i < 3; i++) await page.click('[data-action="keys"]');
    assert.deepEqual((await shown(page)).tally, ['DB2 owns 100% of the ring, holds 60']);
    await page.focus('.sandbox-stage');
    for (let turn = 0; turn < 4; turn++) {
      await fits(`60 keys, ${turn} quarter turns`);
      for (let i = 0; i < 16; i++) await page.keyboard.press('ArrowLeft');
    }
  }, { width, height: 1000 }));
}

test('the ring fits a 360 px phone, with the hint in full below the stage', () => ringPage({ servers: 4, virtualNodes: 3 }, async page => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const { stage, hint, text, clipped, touch } = await page.$eval('.sandbox-stage', el => {
    const hint = document.getElementById(el.getAttribute('aria-describedby'));
    const rect = node => { const r = node.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; };
    return { stage: rect(el), hint: rect(hint), text: hint.textContent, clipped: hint.scrollHeight > hint.clientHeight + 1, touch: getComputedStyle(el).touchAction };
  });
  assert.ok(hint.top >= stage.bottom - 0.5, `the hint starts at ${hint.top}, above the stage's bottom edge at ${stage.bottom}`);
  assert.ok(hint.height > 0 && !clipped);
  assert.match(text, /arrow keys/);
  assert.match(text, /double-click or double-tap/i);
  assert.equal(touch, 'pan-y pinch-zoom');
}, { width: 360, height: 740 }));

test('ring labels use the blueprint label colour', () => ringPage({ servers: 3, virtualNodes: 3 }, async page => {
  await waitSettled(page);
  const colours = await page.$$eval('.ring-tick, .ring-node', els => [...new Set(els.map(el => `${el.className.split(' ').pop()} ${getComputedStyle(el).color}`))].sort());
  assert.deepEqual(colours, ['ring-node rgb(234, 243, 255)', 'ring-tick rgb(234, 243, 255)']);
}));

import { stagePixels, notDrawn, blend, countColours, decodePng } from './sandbox-browser.mjs';
import { BLUEPRINT } from './template/sandbox/kit.js';
import { BAND_OPACITY } from './template/sandbox/scenes/hash-ring.js';
import { COLORS } from './template/sandbox/scenes/hash-ring.model.js';

const RING_DRAWN = { line: BLUEPRINT.line, colours: COLORS.map(color => blend(color, BLUEPRINT.stage, BAND_OPACITY)) };

test('the ring is really drawn on the stage, and again after the toggle', () => ringPage({ servers: 3, virtualNodes: 3 }, async page => {
  await waitSettled(page);
  assert.equal(notDrawn(await stagePixels(page), RING_DRAWN), null);
  await page.click('.sandbox-toggle');
  await page.click('.sandbox-toggle');
  await waitSettled(page);
  assert.equal(notDrawn(await stagePixels(page), RING_DRAWN), null);
}));

// ---- the choice and the switch, on a fixture scene with a square floor ----------

import { choose, setSwitch, setStop as stopAt } from './sandbox-browser.mjs';

const controlsPage = (run, options) => harness([{ scene: 'controls', preset: {} }], async page => {
  await showFigure(page); await waitState(page, 'ready'); await waitSettled(page);
  await run(page, (await page.$$('figure[data-sandbox]'))[0]);
}, options);
const status = page => page.$eval('.sandbox-status', el => el.textContent);

test('a choice is a named group of radios, moves with the arrow keys, and reports its value', () => controlsPage(async (page, figure) => {
  const shape = await page.$eval('fieldset.sandbox-choice[data-control="mode"]', el => ({
    legend: el.querySelector('legend').textContent,
    radios: [...el.querySelectorAll('input')].map(i => `${i.type}:${i.value}:${i.checked}:${i.labels[0].textContent}`),
    names: new Set([...el.querySelectorAll('input')].map(i => i.name)).size,
    name: el.querySelector('input').name,
  }));
  assert.equal(shape.legend, 'Placement mode');
  assert.deepEqual(shape.radios, ['radio:ring:true:Ring', 'radio:mod:false:Modulo', 'radio:jump:false:Jump hash']);
  assert.equal(shape.names, 1);
  assert.ok(shape.name);
  assert.equal(await page.evaluate(() => window.__controls.mode.value), 'ring');

  await choose(figure, 'mode', 'jump');
  assert.equal(await page.evaluate(() => window.__controls.mode.value), 'jump');
  assert.match(await status(page), /^jump \/ no labels/);

  await page.focus('[data-control="mode"] input:checked');
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => window.__controls.mode.value), 'mod');
  assert.match(await status(page), /^mod \//);
  assert.equal(await page.$eval('[data-control="mode"] input[value="mod"]', i => i.checked), true);

  // Setting it from the scene moves the radios without reporting a change.
  await page.evaluate(() => window.__controls.mode.set('ring'));
  assert.equal(await page.$eval('[data-control="mode"] input[value="ring"]', i => i.checked), true);
  assert.match(await status(page), /^mod \//);
  await assert.rejects(choose(figure, 'mode', 'nope'), { message: 'no option "nope" in [data-control="mode"]' });
}));

test('a choice can be given new options, keeping its group, its listeners and the keyboard', () => controlsPage(async (page, figure) => {
  const group = () => page.$eval('[data-control="mode"]', el => ({
    legend: el.querySelector('legend').textContent,
    radios: [...el.querySelectorAll('input')].map(i => `${i.value}:${i.checked}:${i.labels[0].textContent}`),
    names: [...new Set([...el.querySelectorAll('input')].map(i => i.name))],
    focused: document.activeElement?.value ?? null,
  }));
  const before = await group();
  await page.evaluate(() => { window.__mode = document.querySelector('[data-control="mode"]'); });
  // Focus outside the group stays where it is.
  await page.focus('[data-control="level"]');
  await page.evaluate(() => window.__controls.mode.replace([{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }, { value: 'c', label: 'Gamma' }], 'b'));
  const after = await group();
  assert.equal(after.legend, before.legend);
  assert.deepEqual(after.radios, ['a:false:Alpha', 'b:true:Beta', 'c:false:Gamma']);
  assert.deepEqual(after.names, before.names, 'the radios keep their group name');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.control), 'level');
  assert.ok(await page.evaluate(() => window.__mode === document.querySelector('[data-control="mode"]')), 'the fieldset is the same element');
  assert.equal(await page.evaluate(() => window.__controls.mode.value), 'b');
  assert.deepEqual(await page.evaluate(() => window.__controls.mode.inputs.map(i => i.value)), ['a', 'b', 'c']);
  // The listener registered before the change hears the new options.
  await choose(figure, 'mode', 'c');
  assert.match(await status(page), /^c \//);
  // With focus on a radio, focus moves to the checked radio of the new options, and the arrow keys still work.
  await page.focus('[data-control="mode"] input:checked');
  await page.evaluate(() => window.__controls.mode.replace([{ value: 'x', label: 'Ex' }, { value: 'c', label: 'Gamma' }, { value: 'y', label: 'Why' }], 'c'));
  assert.equal((await group()).focused, 'c');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => window.__controls.mode.value), 'y');
  assert.match(await status(page), /^y \//);
  assert.equal((await page.$$('[data-control="mode"] input')).length, 3, 'the old radios are gone');
  // Focus on a radio the new options drop: it lands on the new checked radio, and the group still reports and moves.
  assert.equal((await group()).focused, 'y');
  await page.evaluate(() => window.__controls.mode.replace([{ value: 'm', label: 'Em' }, { value: 'n', label: 'En' }], 'n'));
  assert.equal((await group()).focused, 'n');
  assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-control]')?.dataset.control), 'mode');
  assert.equal(await page.evaluate(() => window.__controls.mode.value), 'n');
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => window.__controls.mode.value), 'm');
  assert.match(await status(page), /^m \//);
  // An unknown value checks the first option.
  await page.evaluate(() => window.__controls.mode.replace([{ value: 'p', label: 'P' }, { value: 'q', label: 'Q' }], 'nope'));
  assert.deepEqual((await group()).radios, ['p:true:P', 'q:false:Q']);
}));

test('a switch is a labelled checkbox and reports its state', () => controlsPage(async (page, figure) => {
  const shape = await page.$eval('label.sandbox-switch', el => ({
    box: el.querySelector('input').type, control: el.querySelector('input').dataset.control,
    text: el.textContent, labelled: el.querySelector('input').labels[0] === el, toggleClass: el.classList.contains('sandbox-toggle'),
  }));
  assert.deepEqual(shape, { box: 'checkbox', control: 'labels', text: 'Show every label on the stage', labelled: true, toggleClass: false });
  assert.equal(await page.evaluate(() => window.__controls.labels.checked), false);
  await setSwitch(figure, 'labels', true);
  assert.equal(await page.evaluate(() => window.__controls.labels.checked), true);
  assert.match(await status(page), /^ring \/ labels/);
  await setSwitch(figure, 'labels', true);   // already on: no change
  assert.equal(await page.evaluate(() => window.__controls.labels.checked), true);
  await setSwitch(figure, 'labels', false);
  assert.match(await status(page), /^ring \/ no labels/);
  await page.evaluate(() => window.__controls.labels.set(true));
  assert.equal(await page.$eval('[data-control="labels"]', i => i.checked), true);
}));

test('disabled options and stops cannot be chosen and say so to assistive technology', () => controlsPage(async (page, figure) => {
  await page.evaluate(() => { window.__controls.mode.disable(['mod', 'jump']); window.__controls.level.disable(true); });
  const state = () => page.$eval('[data-control="mode"]', el => [...el.querySelectorAll('input')].map(i => `${i.value}:${i.disabled}`));
  assert.deepEqual(await state(), ['ring:false', 'mod:true', 'jump:true']);
  assert.equal(await page.$eval('[data-control="level"]', i => i.disabled), true);
  // A disabled radio does not take a click, and the arrow keys skip it.
  await (await figure.$('[data-control="mode"] input[value="mod"]')).click().catch(() => {});
  await page.focus('[data-control="mode"] input:checked');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => window.__controls.mode.value), 'ring');
  assert.match(await status(page), /^ring \/ no labels level 2/);
  // Disabling names exactly the listed values: the rest are enabled again, and the chosen value is kept.
  await page.evaluate(() => { window.__controls.mode.disable(['ring']); window.__controls.level.disable(false); });
  assert.deepEqual(await state(), ['ring:true', 'mod:false', 'jump:false']);
  assert.equal(await page.evaluate(() => window.__controls.mode.value), 'ring');
  assert.equal(await page.$eval('[data-control="level"]', i => i.disabled), false);
  await stopAt(figure, 'level', 'max');
  assert.match(await status(page), /level 4$/);
}));

test('choice and switch fit a 360 px phone without sideways scroll, in both themes', () => controlsPage(async page => {
  const seen = {};
  for (const theme of ['light', 'dark']) {
    await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme);
    const fit = await page.evaluate(() => {
      const edge = document.querySelector('.sandbox-controls').getBoundingClientRect();
      const boxes = [...document.querySelectorAll('.sandbox-choice label, .sandbox-switch')].map(el => el.getBoundingClientRect());
      const box = document.querySelector('.sandbox-switch input');
      box.focus();
      return {
        sideways: document.documentElement.scrollWidth > window.innerWidth,
        inside: boxes.length === 4 && boxes.every(r => r.left >= edge.left - 0.5 && r.right <= edge.right + 0.5),
        touch: boxes.every(r => r.height >= 40),
        focus: getComputedStyle(box).outlineStyle !== 'none',
        ink: getComputedStyle(document.querySelector('.sandbox-switch')).color,
        paper: getComputedStyle(document.querySelector('.sandbox-switch')).backgroundColor,
      };
    });
    assert.deepEqual([fit.sideways, fit.inside, fit.touch, fit.focus], [false, true, true, true], theme);
    assert.notEqual(fit.ink, fit.paper, theme);
    seen[theme] = `${fit.ink}|${fit.paper}`;
  }
  assert.notEqual(seen.light, seen.dark, 'the controls follow the theme');
}, { width: 360, height: 740 }));

test('the square floor is drawn', () => controlsPage(async page => {
  // The fixture asked for floor: 'grid' with radius 3, so the stage holds one square grid of side 2 * (3 + 3).
  assert.deepEqual(await page.evaluate(() => window.__controls.floors()), [{ type: 'GridHelper', width: 12, depth: 12 }]);
  const [grid, minor] = countColours(await stagePixels(page), [BLUEPRINT.grid, BLUEPRINT.gridMinor]);
  assert.ok(grid >= 50 && minor >= 1000, `${grid} pixels of ${BLUEPRINT.grid} and ${minor} of ${BLUEPRINT.gridMinor}`);
}));

// ---- the shard-load scene, mounted with the presets its registry entries ship ----

import { figureFor } from './sandbox-dev.mjs';
import { create as createLoad, describe as sayLoad, tallyRows as loadRows, LIMITS as LOAD } from './template/sandbox/scenes/shard-load.model.js';
import { drawn as shardDrawn } from './sandbox-drivers/shard-load.mjs';
import { ACCENT } from './template/sandbox/kit.js';

const SHARD_ENTRIES = { core: 'shard-load-core-concepts', key: 'shard-load-scaling-writes-key', hot: 'shard-load-scaling-writes-hot', kafka: 'shard-load-kafka' };
const loadPreset = name => figureFor('shard-load', SHARD_ENTRIES[name]).preset;
async function loadPage(name, run, options) {
  const server = await startHarness({ figures: [{ scene: 'shard-load', preset: loadPreset(name) }] });
  const page = await openPage(browser, server.url, options);
  try {
    await showFigure(page); await waitState(page, 'ready');
    await run(page, (await page.$$('figure[data-sandbox]'))[0], createLoad(loadPreset(name)));
    assert.deepEqual(page.problems, []);
  } finally { await page.close(); await server.close(); }
}
const loadSaid = model => ({ ...sayLoad(model), tally: loadRows(model).map(r => r.text) });
const laneLabels = page => page.$$eval('.sandbox-stage .shard-lane', els => els.map(el => el.textContent));
const stopIndex = (stops, value) => stops.indexOf(value);

for (const name of Object.keys(SHARD_ENTRIES)) {
  test(`shard-load mounts, is drawn, and stops moving (${SHARD_ENTRIES[name]})`, () => loadPage(name, async (page, figure, model) => {
    await waitSettled(page);
    assert.deepEqual(await shown(page), loadSaid(model));
    assert.equal(notDrawn(await stagePixels(page), shardDrawn(loadPreset(name))), null);
    const word = model.unit[0].toUpperCase() + model.unit.slice(1);
    assert.deepEqual(await laneLabels(page), Array.from({ length: model.shards }, (_, i) => `${word} ${i + 1}`));
    const before = await page.evaluate(() => window.__frames);
    await new Promise(r => setTimeout(r, 600));
    assert.equal(await page.evaluate(() => window.__frames), before, 'frames were drawn with nothing to do');
  }, { before: countFrames }));
}

test('sending requests to the limit disables the button', () => loadPage('core', async (page, figure, model) => {
  const send = () => page.$eval('[data-action="send"]', b => b.disabled);
  for (let total = LOAD.startRequests; total < LOAD.maxRequests; total += LOAD.batch) {
    assert.equal(await send(), false, `at ${total}`);
    await page.click('[data-action="send"]');
    model.send();
    assert.deepEqual(await shown(page), loadSaid(model));
  }
  assert.equal(model.total, LOAD.maxRequests);
  assert.equal(await send(), true);
  // The pressed button went dead, so the keyboard is kept nearby, on Reset.
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.action), 'reset');
  await page.click('[data-action="reset"]');
  model.reset();
  assert.equal(await send(), false);
  assert.deepEqual(await shown(page), loadSaid(model));
}));

test('split is disabled until a hashed key has a hot key', () => loadPage('key', async (page, figure, model) => {
  const split = () => page.$eval('[data-control="split"]', i => i.disabled);
  const check = async (disabled, where) => {
    assert.equal(await split(), disabled, where);
    assert.deepEqual(await shown(page), loadSaid(model), where);
  };
  assert.equal(await split(), true, 'category key at the start');
  await choose(figure, 'strategy', 'hash'); model.setStrategy('hash');
  await check(true, 'hashed key with no hot key');
  await stopAt(figure, 'hot', stopIndex(LOAD.hotStops, 25)); model.setHotShare(25);
  await check(false, 'hashed key with a hot key');
  await stopAt(figure, 'split', stopIndex(LOAD.splitStops, 4)); model.setSplit(4);
  await check(false, 'split into four');
  await choose(figure, 'strategy', 'category'); model.setStrategy('category');
  await check(true, 'back to the category key');
  assert.equal(await page.$eval('[data-control="split"]', i => i.getAttribute('aria-valuetext')), '4 sub-keys', 'the split is kept');
  assert.equal(model.split, 4);
  await choose(figure, 'strategy', 'hash'); model.setStrategy('hash');
  await check(false, 'hashed again, still split');
  await stopAt(figure, 'hot', 0); model.setHotShare(0);
  await check(true, 'no hot key again');
}));

test('a single strategy hides the choice', () => loadPage('hot', async page => {
  assert.equal(await page.$('[data-control="strategy"]'), null);
  assert.equal(await page.$('.sandbox-host fieldset'), null);
  assert.deepEqual(await page.$$eval('.sandbox-controls > *', els => els.map(el => el.dataset.action ?? el.querySelector('[data-control]')?.dataset.control ?? el.className)),
    ['send', 'reset', 'shards', 'hot', 'split', 'sandbox-tally', 'sandbox-status', 'sandbox-note']);
}));

test('fast repeated input ends on the model\'s state and settles within two seconds, at once under reduced motion', () => loadPage('core', async (page, figure, model) => {
  await settlesWithin(page, () => page.evaluate(() => {
    const slide = (name, index) => {
      const input = document.querySelector(`[data-control="${name}"]`);
      input.value = String(index); input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const pick = value => document.querySelector(`[data-control="strategy"] input[value="${value}"]`).click();
    for (let i = 0; i < 5; i++) slide('shards', i);
    for (let i = 0; i < 4; i++) slide('hot', i);
    for (let i = 0; i < 4; i++) slide('split', i);
    document.querySelector('[data-action="send"]').click();
    pick('time'); pick('category');
    document.querySelector('[data-action="send"]').click();
    pick('hash');
    slide('shards', 2);
  }), 2);
  for (const n of LOAD.shardStops) model.setShards(n);
  for (const n of LOAD.hotStops) model.setHotShare(n);
  for (const n of LOAD.splitStops) model.setSplit(n);
  model.send(); model.setStrategy('time'); model.setStrategy('category'); model.send(); model.setStrategy('hash');
  model.setShards(4);
  assert.deepEqual(await shown(page), loadSaid(model));
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await jumps(page, () => page.click('[data-action="send"]'));
  model.send();
  assert.deepEqual(await shown(page), loadSaid(model));
}));

// The stage photographed whole, for a check of its edges. stagePixels photographs only what the
// window shows, and a stage the window cuts off has an edge through the middle of the drawing:
// whether that cut lands on a line then depends on the stage's width to the pixel, which a
// scroll bar is enough to change. So a cut-off stage fails here, by name, and a test that checks
// edges opens a window the stage fits in.
// A window tall enough for a stage 1,200 px wide (887 px tall) below the room the page keeps
// for its header when it scrolls to something.
const WHOLE = { width: 1200, height: 1000 };
async function wholeStage(page) {
  const pixels = await stagePixels(page);
  const [width, height] = await page.$eval('.sandbox-stage canvas', c => { const r = c.getBoundingClientRect(); return [r.width, r.height]; });
  assert.ok(Math.abs(pixels.width - width) <= 1 && Math.abs(pixels.height - height) <= 1,
    `the window cuts the stage off, so its edges cannot be checked: ${pixels.width} by ${pixels.height} photographed of ${Math.round(width)} by ${Math.round(height)}`);
  return pixels;
}

// Pixels of a coin colour in a band along each edge of the canvas: none means
// every stack is inside the stage.
const atEdges = ({ width, height, rgba }, colours, band = 3, tolerance = 24) => {
  const wanted = colours.map(hex => hex.slice(1).match(/../g).map(c => parseInt(c, 16)));
  let found = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (y >= band && y < height - band && x >= band && x < width - band) continue;
    const o = (y * width + x) * 4;
    if (wanted.some(([r, g, b]) => Math.abs(rgba[o] - r) <= tolerance && Math.abs(rgba[o + 1] - g) <= tolerance && Math.abs(rgba[o + 2] - b) <= tolerance)) found++;
  }
  return found;
};

test('shard-load fits a 360 px phone', () => loadPage('core', async (page, figure) => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const ratio = await page.$eval('.sandbox-stage', el => { const r = el.getBoundingClientRect(); return r.width / r.height; });
  assert.ok(Math.abs(ratio - 4 / 3) < 0.02);
  // The most lanes there can be, and every request on one of them.
  await stopAt(figure, 'shards', 'max');
  await choose(figure, 'strategy', 'time');
  for (let i = 0; i < 4; i++) await page.click('[data-action="send"]');
  assert.equal(await page.$eval('[data-action="send"]', b => b.disabled), true);
  await waitSettled(page);
  const labels = await page.$eval('.sandbox-stage', stage => {
    const edge = stage.getBoundingClientRect();
    return { edge: { left: edge.left, right: edge.right, top: edge.top, bottom: edge.bottom },
      boxes: [...stage.querySelectorAll('.shard-lane')].map(el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, text: el.textContent }; }) };
  });
  assert.equal(labels.boxes.length, 8);
  for (const box of labels.boxes) {
    assert.ok(box.left >= labels.edge.left && box.right <= labels.edge.right && box.top >= labels.edge.top && box.bottom <= labels.edge.bottom, `${box.text} leaves the stage`);
  }
  labels.boxes.forEach((a, i) => labels.boxes.slice(i + 1).forEach(b => {
    assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `"${a.text}" overlaps "${b.text}"`);
  }));
  assert.equal(atEdges(await wholeStage(page), [BLUEPRINT.line, ACCENT]), 0, 'a stack reaches the edge of the stage');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
}, { width: 360, height: 740 }));

test('shard-load controls have names and the status is announced', () => loadPage('kafka', async (page, figure, model) => {
  assert.equal(await page.$eval('.sandbox-status', el => `${el.getAttribute('aria-live')}|${el.getAttribute('aria-atomic')}`), 'polite|true');
  const words = await page.evaluate(() => {
    const host = document.querySelector('.sandbox-host');
    const stops = name => { const i = host.querySelector(`[data-control="${name}"]`); return `${i.labels[0].textContent}|${i.getAttribute('aria-valuetext')}|${i.parentElement.querySelector('output').textContent}`; };
    const choice = host.querySelector('[data-control="strategy"]');
    return {
      buttons: [...host.querySelectorAll('button[data-action]')].map(b => `${b.dataset.action}:${b.textContent}`),
      primary: host.querySelector('[data-action="send"]').classList.contains('is-primary'),
      legend: choice.querySelector('legend').textContent,
      radios: [...choice.querySelectorAll('input')].map(i => `${i.value}:${i.checked}:${i.labels[0].textContent}`),
      shards: stops('shards'), hot: stops('hot'), split: stops('split'),
      stage: host.querySelector('.sandbox-stage').getAttribute('aria-label'),
      note: host.querySelector('.sandbox-note').textContent,
      text: host.textContent,
    };
  });
  assert.deepEqual(words.buttons, ['send:Send 100 more records', 'reset:Reset']);
  assert.ok(words.primary);
  assert.equal(words.legend, 'Partition key');
  assert.deepEqual(words.radios, ['hash:true:Ad id as the key', 'none:false:No key']);
  assert.equal(words.shards, 'Partitions|4 partitions|4');
  assert.equal(words.hot, 'Share of traffic on one key|50% of traffic on one key|50%');
  assert.equal(words.split, 'Split that key into|1 sub-key|1');
  assert.match(words.stage, /^4 partitions side by side, each a stack with one coin per record\. /);
  assert.equal(words.note, 'A made-up sample of records. Only a hot key under “Ad id as the key” can be split, into sub-keys placed by a real hash, so two can land on the same partition. Yellow coins are records for the hot key.');
  assert.doesNotMatch(words.text, /shard|request/i);
  // The hot key's own row is last, and its swatch is the yellow of the hot coins.
  const rgb = hex => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
  const swatches = await page.$$eval('.sandbox-tally-row', rows => rows.map(r => [r.children[1].textContent, getComputedStyle(r.querySelector('.sandbox-swatch')).backgroundColor]));
  assert.deepEqual(swatches.at(-1), ['The hot key: 110 of 200 records, on Partition 3', rgb(ACCENT)]);
  assert.ok(swatches.slice(0, -1).every(([, colour]) => colour !== rgb(ACCENT)), 'a partition row is yellow');
  await choose(figure, 'strategy', 'none'); model.setStrategy('none');
  assert.deepEqual(await shown(page), loadSaid(model));
  assert.match((await shown(page)).rest, /order is no longer guaranteed/);
  await stopAt(figure, 'shards', 0); model.setShards(2);
  assert.match(await page.$eval('.sandbox-stage', el => el.getAttribute('aria-label')), /^2 partitions side by side/);
  assert.deepEqual(await shown(page), loadSaid(model));
  const hotOutput = () => page.$eval('[data-control="hot"]', i => i.parentElement.querySelector('output').textContent);
  await stopAt(figure, 'hot', 0);
  assert.equal(await hotOutput(), `${LOAD.hotStops[0]}%`);
  await page.click('[data-action="reset"]');
  assert.equal(await hotOutput(), '50%');
}));

// ---- the count-min scene, mounted with the presets its registry entries ship ----

import { create as createSketch, describe as saySketch, tallyRows as sketchRows, LIMITS as CM } from './template/sandbox/scenes/count-min.model.js';
import { drawn as sketchDrawn } from './sandbox-drivers/count-min.mjs';

const SKETCH_ENTRIES = { bigData: 'count-min-big-data', videos: 'count-min-top-k-answer' };
const FULLEST = { width: 64, depth: 5, events: 2000 };
const sketchPreset = name => (typeof name === 'string' ? figureFor('count-min', SKETCH_ENTRIES[name]).preset : name);
async function sketchPage(name, run, options) {
  const preset = sketchPreset(name);
  const server = await startHarness({ figures: [{ scene: 'count-min', preset }] });
  const page = await openPage(browser, server.url, options);
  try {
    await showFigure(page); await waitState(page, 'ready');
    await run(page, (await page.$$('figure[data-sandbox]'))[0], createSketch(preset));
    assert.deepEqual(page.problems, []);
  } finally { await page.close(); await server.close(); }
}
const sketchSaid = model => ({ ...saySketch(model), tally: sketchRows(model).map(r => r.text) });
const onStage = (page, kind) => page.$$eval(`.sandbox-stage .cm-${kind}`, els => els.map(el => el.textContent));
const shownValues = page => page.$$eval('.sandbox-stage .cm-value', els => els.filter(el => !el.classList.contains('is-hidden')).map(el => el.textContent));
const radios = page => page.$$eval('[data-control="probe"] input', inputs => inputs.map(i => `${i.value}:${i.checked}:${i.labels[0].textContent}`));
const topRadios = model => model.top().map(t => `${t.id}:${t.id === model.probed}:${t.name[0].toUpperCase()}${t.name.slice(1)}`);
const sorted = list => [...list].sort((a, b) => a.localeCompare(b));
// Every counter but the estimate's, whose cell carries the estimate label instead.
const valuesBut = model => {
  const cells = model.cells(), low = model.cellsOf(model.probed).findIndex((c, r) => cells[r][c] === model.estimate(model.probed));
  return cells.flatMap((row, r) => row.filter((_, c) => !(r === low && c === model.cellsOf(model.probed)[r]))).map(String);
};
// The middle of the pixels drawn in one colour.
const centre = ({ width, height, rgba }, hex) => {
  const [r, g, b] = hex.slice(1).match(/../g).map(c => parseInt(c, 16));
  let n = 0, x = 0, y = 0;
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const o = (j * width + i) * 4;
    if (Math.abs(rgba[o] - r) <= 6 && Math.abs(rgba[o + 1] - g) <= 6 && Math.abs(rgba[o + 2] - b) <= 6) { n++; x += i; y += j; }
  }
  return { n, x: x / n, y: y / n };
};
// Labels on the stage that a reader can see: inside it, and none over another. A label marked
// is-hidden is not counted, so it must really be hidden: a label, and drawn at no opacity.
async function labelsFit(page, where) {
  const { edge, boxes, shows } = await page.$eval('.sandbox-stage', stage => {
    const e = stage.getBoundingClientRect();
    return { edge: { left: e.left, right: e.right, top: e.top, bottom: e.bottom },
      shows: [...stage.querySelectorAll('.is-hidden')].filter(el => !el.classList.contains('sandbox-label') || getComputedStyle(el).opacity !== '0')
        .map(el => `"${el.textContent}" (${el.className}, opacity ${getComputedStyle(el).opacity})`),
      boxes: [...stage.querySelectorAll('.sandbox-label')].filter(el => !el.classList.contains('is-hidden') && el.style.visibility !== 'hidden')
        .map(el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, text: el.textContent }; }) };
  });
  assert.deepEqual(shows, [], `${where}: marked hidden, but not a hidden label`);
  assert.ok(boxes.length > 0, `${where}: no labels`);
  for (const box of boxes) {
    assert.ok(box.left >= edge.left && box.right <= edge.right && box.top >= edge.top && box.bottom <= edge.bottom, `${where}: "${box.text}" leaves the stage`);
  }
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b => {
    assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `${where}: "${a.text}" overlaps "${b.text}"`);
  }));
}

// The estimate label belongs to its bar: what the stage drew under the label is not another
// bar (other bars are the line colour), and the label's own bar is the accent, at or below it.
async function estimateOnItsBar(page, where) {
  const box = await page.$eval('.sandbox-stage', stage => {
    const e = stage.getBoundingClientRect(), r = stage.querySelector('.cm-estimate').getBoundingClientRect();
    return { left: r.left - e.left, top: r.top - e.top, right: r.right - e.left, bottom: r.bottom - e.top, width: e.width };
  });
  const pixels = await stagePixels(page), k = pixels.width / box.width;   // canvas pixels per CSS pixel
  const [ink, accent] = [BLUEPRINT.line, ACCENT].map(hex => hex.slice(1).match(/../g).map(c => parseInt(c, 16)));
  const near = (o, [r, g, b]) => Math.abs(pixels.rgba[o] - r) <= 6 && Math.abs(pixels.rgba[o + 1] - g) <= 6 && Math.abs(pixels.rgba[o + 2] - b) <= 6;
  let under = 0, area = 0, below = 0;
  for (let y = Math.round(box.top * k); y < Math.round(box.bottom * k); y++) for (let x = Math.round(box.left * k); x < Math.round(box.right * k); x++) {
    area++; if (near((y * pixels.width + x) * 4, ink)) under++;
  }
  // A column under the label's middle, down to the bottom of the stage, meets the accent.
  const mid = Math.round((box.left + box.right) / 2 * k);
  for (let y = Math.round(box.bottom * k); y < pixels.height; y++) if (near((y * pixels.width + mid) * 4, accent)) below++;
  assert.ok(under <= area * 0.1, `${where}: ${under} of ${area} pixels under the estimate label are another bar`);
  assert.ok(below > 0, `${where}: no accent below the estimate label`);
}
// Where each value label sits, keyed by the element, so a label can be followed across a change.
const markValues = page => page.$$eval('.sandbox-stage .cm-value', els => els.forEach(el => { el.__y = el.getBoundingClientRect().top; }));
const loweredValues = page => page.$$eval('.sandbox-stage .cm-value', els => els.filter(el => el.__y !== undefined && el.getBoundingClientRect().top > el.__y + 0.5).map(el => el.textContent));

for (const name of Object.keys(SKETCH_ENTRIES)) {
  test(`count-min mounts, is drawn, and stops moving (${SKETCH_ENTRIES[name]})`, () => sketchPage(name, async (page, figure, model) => {
    await waitSettled(page);
    assert.deepEqual(await shown(page), sketchSaid(model));
    assert.equal(notDrawn(await stagePixels(page), sketchDrawn(sketchPreset(name))), null);
    assert.deepEqual(await onStage(page, 'row'), Array.from({ length: model.depth }, (_, r) => `hash ${r + 1}`));
    assert.deepEqual(await onStage(page, 'estimate'), [`estimate ${model.estimate(model.probed)}`]);
    assert.deepEqual(await onStage(page, 'scale'), [`full height: ${model.scaleTop()}`]);
    await estimateOnItsBar(page, 'at the start');
    assert.deepEqual(sorted(await onStage(page, 'value')), sorted(valuesBut(model)), 'one value label per counter');
    assert.deepEqual(await radios(page), topRadios(model));
    await labelsFit(page, 'at the start');
    const before = await page.evaluate(() => window.__frames);
    await new Promise(r => setTimeout(r, 600));
    assert.equal(await page.evaluate(() => window.__frames), before, 'frames were drawn with nothing to do');
  }, { before: countFrames }));
}

// On a phone the scale's name and the estimate share little room at the back left corner.
// The harness page has no margins, so 330 px gives the stage a site page has at 390.
for (const name of Object.keys(SKETCH_ENTRIES)) for (const width of [390, 330]) {
  test(`on a ${width} px phone the count-min labels stay apart and the estimate sits on its bar (${SKETCH_ENTRIES[name]})`, () => sketchPage(name, async (page, figure, model) => {
    await waitSettled(page);
    await labelsFit(page, 'on a phone at the start');
    await estimateOnItsBar(page, 'on a phone at the start');
    while (model.events < CM.maxEvents) { await page.click('[data-action="count"]'); model.count(); }
    await waitSettled(page);
    assert.deepEqual(await onStage(page, 'scale'), [`full height: ${model.scaleTop()}`]);
    await labelsFit(page, `on a phone at ${model.events}`);
    await estimateOnItsBar(page, `on a phone at ${model.events}`);
  }, { width, height: 844 }));
}

// The probed item's counters carry a second sign besides the accent: a heavy outline in the
// stage blue, so bands of it cross the yellow bars. Counts the stage-blue pixels with a yellow
// bar's pixels (its top or its shaded sides) close on both sides, across or up and down.
function linesOnYellow({ width, height, rgba }, reach = 3) {
  const hex = h => h.slice(1).match(/../g).map(c => parseInt(c, 16));
  const is = (x, y, [r, g, b], t) => { const o = (y * width + x) * 4; return Math.abs(rgba[o] - r) <= t && Math.abs(rgba[o + 1] - g) <= t && Math.abs(rgba[o + 2] - b) <= t; };
  const yellow = (x, y) => { const o = (y * width + x) * 4; return x >= 0 && y >= 0 && x < width && y < height && rgba[o] - rgba[o + 2] > 120 && rgba[o + 1] - rgba[o + 2] > 100; };
  const blue = hex(BLUEPRINT.stage);
  let found = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!is(x, y, blue, 40)) continue;
    const near = (dx, dy) => Array.from({ length: reach }, (_, k) => yellow(x + dx * (k + 1), y + dy * (k + 1))).some(Boolean);
    if ((near(-1, 0) && near(1, 0)) || (near(0, -1) && near(0, 1))) found++;
  }
  return found;
}
for (const [name, at] of [['bigData', null], ['videos', null], ['videos', { width: 64, depth: 5 }]]) {
  test(`the estimated item's counters are outlined as well as yellow (${SKETCH_ENTRIES[name]}${at ? ', 64 by 5' : ''})`, () => sketchPage(name, async (page, figure, model) => {
    if (at) {
      await stopAt(figure, 'width', 'max'); model.setWidth(at.width);
      await stopAt(figure, 'depth', 'max'); model.setDepth(at.depth);
    }
    await waitSettled(page);
    const lines = linesOnYellow(await stagePixels(page));
    assert.ok(lines >= 12 * model.depth, `${lines} stage-blue pixels on the ${model.depth} yellow counters`);
    await labelsFit(page, 'with the outlines');
  }));
}

test('counting events to the limit disables the button', () => sketchPage('bigData', async (page, figure, model) => {
  const count = () => page.$eval('[data-action="count"]', b => b.disabled);
  while (model.events < CM.maxEvents) {
    assert.equal(await count(), false, `at ${model.events}`);
    await page.click('[data-action="count"]');
    model.count();
    assert.deepEqual(await shown(page), sketchSaid(model), `at ${model.events}`);
    assert.deepEqual(await radios(page), topRadios(model), `at ${model.events}`);
  }
  assert.equal(await count(), true);
  // The pressed button went dead, so the keyboard is kept nearby, on Reset.
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.action), 'reset');
  await page.click('[data-action="reset"]');
  model.reset();
  assert.equal(await count(), false);
  assert.deepEqual(await shown(page), sketchSaid(model));
  assert.deepEqual(await radios(page), topRadios(model));
}));

test('the probe choice lists the true top five and moves the accent', () => sketchPage('videos', async (page, figure, model) => {
  await waitSettled(page);
  assert.deepEqual(await radios(page), topRadios(model));
  const first = centre(await stagePixels(page), ACCENT);
  const second = model.top()[1].id;
  await choose(figure, 'probe', String(second)); model.probe(second);
  await waitSettled(page);
  assert.deepEqual(await shown(page), sketchSaid(model));
  assert.deepEqual(await radios(page), topRadios(model));
  assert.deepEqual(await onStage(page, 'estimate'), [`estimate ${model.estimate(second)}`]);
  const moved = centre(await stagePixels(page), ACCENT);
  assert.ok(first.n >= 200 && moved.n >= 200, `${first.n} and ${moved.n} accent pixels`);
  assert.ok(Math.hypot(moved.x - first.x, moved.y - first.y) > 10, 'the accent stayed where it was');
  // Estimating the fifth, and counting until it leaves the top five: the choice follows
  // the top five every time, and the item that takes over is the one checked.
  const fifth = model.top()[4].id;
  await choose(figure, 'probe', String(fifth)); model.probe(fifth);
  let left = false, changed = false;
  while (model.events < CM.maxEvents) {
    const options = model.top().map(t => t.id).join();
    await page.click('[data-action="count"]');
    const report = model.count();
    left ||= report.left !== undefined;
    changed ||= model.top().map(t => t.id).join() !== options;
    assert.deepEqual(await radios(page), topRadios(model), `at ${model.events}`);
    assert.deepEqual(await shown(page), sketchSaid(model), `at ${model.events}`);
  }
  assert.ok(left && changed, 'the top five never changed, or the probed item never left it, so this test did not see the choice follow them');
}));

test('the fullest grid (64 by 5, 2,000 events) mounts and settles', () => sketchPage(FULLEST, async (page, figure, model) => {
  await waitSettled(page);
  assert.deepEqual(await shown(page), sketchSaid(model));
  assert.equal(notDrawn(await stagePixels(page), sketchDrawn(FULLEST)), null);
  assert.deepEqual(await onStage(page, 'value'), [], 'per-counter labels are dropped at 64 columns');
  assert.deepEqual(await onStage(page, 'estimate'), [`estimate ${model.estimate(model.probed)}`]);
  assert.equal((await onStage(page, 'row')).length, 5);
  assert.equal(atEdges(await wholeStage(page), [BLUEPRINT.line, ACCENT]), 0, 'a bar reaches the edge of the stage');
  await labelsFit(page, 'the fullest grid');
  await estimateOnItsBar(page, 'the fullest grid');
  assert.deepEqual(await onStage(page, 'scale'), [`full height: ${model.scaleTop()}`]);
  await settlesWithin(page, () => choose(figure, 'probe', String(model.top()[1].id)), 2);
  model.probe(model.top()[1].id);
  await settlesWithin(page, () => stopAt(figure, 'width', 0), 2);
  model.setWidth(4);
  await settlesWithin(page, () => stopAt(figure, 'width', 'max'), 2);
  model.setWidth(64);
  assert.deepEqual(await shown(page), sketchSaid(model));
}, WHOLE));

test('counting grows every bar unless the scale steps, and a step shows the new scale', () => sketchPage('bigData', async (page, figure, model) => {
  await waitSettled(page);
  const scale = async () => (await onStage(page, 'scale'))[0];
  assert.equal(await scale(), `full height: ${model.scaleTop()}`);
  for (let n = 0; n < 4; n++) {
    const before = model.scaleTop();
    await markValues(page);
    await settlesWithin(page, () => page.click('[data-action="count"]'), 2);
    model.count();
    assert.equal(await scale(), `full height: ${model.scaleTop()}`, `after count ${n + 1}`);
    if (model.scaleTop() === before) assert.deepEqual(await loweredValues(page), [], `count ${n + 1} lowered bars without a change of scale`);
    else assert.equal(model.scaleTop(), before * 2, 'the scale steps by doubling');
  }
  // From the start the first count steps the scale (100 to 200) and the next ones do not.
  assert.deepEqual([model.scaleTop(), createSketch({}).scaleTop()], [400, 100]);
  assert.deepEqual(await shown(page), sketchSaid(model));
}));

test('fast repeated input on count-min ends on the model\'s state and settles within two seconds, at once under reduced motion', () => sketchPage('bigData', async (page, figure, model) => {
  await settlesWithin(page, () => page.evaluate(() => {
    const slide = (name, index) => {
      const input = document.querySelector(`[data-control="${name}"]`);
      input.value = String(index); input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    for (let i = 0; i < 5; i++) slide('width', i);
    for (let i = 0; i < 5; i++) slide('depth', i);
    document.querySelector('[data-action="count"]').click();
    document.querySelectorAll('[data-control="probe"] input')[1].click();
    document.querySelector('[data-action="count"]').click();
    slide('width', 1);
    slide('depth', 2);
  }), 2);
  for (const n of CM.widthStops) model.setWidth(n);
  for (const n of CM.depthStops) model.setDepth(n);
  model.count(); model.probe(model.top()[1].id); model.count();
  model.setWidth(8); model.setDepth(3);
  assert.deepEqual(await shown(page), sketchSaid(model));
  assert.deepEqual(await radios(page), topRadios(model));
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await jumps(page, () => page.click('[data-action="count"]'));
  model.count();
  assert.deepEqual(await shown(page), sketchSaid(model));
  await jumps(page, () => stopAt(figure, 'width', 'max'));
  model.setWidth(64);
  assert.deepEqual(await shown(page), sketchSaid(model));
}));

test('count-min fits a 360 px phone', () => sketchPage('bigData', async (page, figure) => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const ratio = await page.$eval('.sandbox-stage', el => { const r = el.getBoundingClientRect(); return r.width / r.height; });
  assert.ok(Math.abs(ratio - 4 / 3) < 0.02);
  // The tallest bars there can be: 4 columns, 5 rows, every event counted. Then the most columns.
  await stopAt(figure, 'width', 0);
  await stopAt(figure, 'depth', 'max');
  while (!(await page.$eval('[data-action="count"]', b => b.disabled))) await page.click('[data-action="count"]');
  for (const width of [0, 'max']) {
    await stopAt(figure, 'width', width);
    await waitSettled(page);
    assert.equal(atEdges(await wholeStage(page), [BLUEPRINT.line, ACCENT]), 0, `a bar reaches the edge of the stage at width stop ${width}`);
    await labelsFit(page, `width stop ${width}`);
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
}, { width: 360, height: 740 }));

test('count-min controls have names and the status is announced', () => sketchPage('videos', async (page, figure, model) => {
  assert.equal(await page.$eval('.sandbox-status', el => `${el.getAttribute('aria-live')}|${el.getAttribute('aria-atomic')}`), 'polite|true');
  const words = await page.evaluate(() => {
    const host = document.querySelector('.sandbox-host');
    const stops = name => { const i = host.querySelector(`[data-control="${name}"]`); return `${i.labels[0].textContent}|${i.getAttribute('aria-valuetext')}|${i.parentElement.querySelector('output').textContent}`; };
    return {
      order: [...host.querySelectorAll('.sandbox-controls > *')].map(el => el.dataset.action ?? el.dataset.control ?? el.querySelector('[data-control]')?.dataset.control ?? el.className),
      buttons: [...host.querySelectorAll('button[data-action]')].map(b => `${b.dataset.action}:${b.textContent}`),
      primary: host.querySelector('[data-action="count"]').classList.contains('is-primary'),
      legend: host.querySelector('[data-control="probe"] legend').textContent,
      width: stops('width'), depth: stops('depth'),
      stage: host.querySelector('.sandbox-stage').getAttribute('aria-label'),
      note: host.querySelector('.sandbox-note').textContent,
      text: host.textContent,
    };
  });
  assert.deepEqual(words.order, ['count', 'reset', 'width', 'depth', 'probe', 'sandbox-tally', 'sandbox-status', 'sandbox-note']);
  assert.deepEqual(words.buttons, ['count:Count 200 more events', 'reset:Reset']);
  assert.ok(words.primary);
  assert.equal(words.legend, 'Estimate the count of');
  assert.deepEqual(await radios(page), topRadios(model));
  assert.equal(words.width, 'Width (columns)|16 columns|16');
  assert.equal(words.depth, 'Depth (hash rows)|4 hash rows|4');
  assert.equal(words.stage, '4 rows of 16 counters. Each bar\'s height is its counter, on a scale where full height is 200. The controls and totals below describe it.');
  assert.equal(words.note, 'A made-up stream of 100 videos, a few of them very popular. The sketch never undercounts. Yellow bars with a dark outline are the counters of the video being estimated.');
  assert.doesNotMatch(words.text, /\bitems?\b/i);
  // The probed row is the yellow one, and says so in words.
  const rgb = hex => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
  const swatches = await page.$$eval('.sandbox-tally-row', rows => rows.map(r => [r.children[1].textContent, getComputedStyle(r.querySelector('.sandbox-swatch')).backgroundColor]));
  assert.deepEqual(swatches.filter(([, colour]) => colour === rgb(ACCENT)).map(([text]) => text), [sketchRows(model)[0].text]);
  assert.match(swatches[0][0], /the one being estimated$/);
  // The estimate label reads on the stage: its text against its own backing over the stage blue.
  const ink = await page.$eval('.cm-estimate', el => { const s = getComputedStyle(el); return [s.color, s.backgroundColor]; });
  const parts = text => text.match(/[\d.]+/g).map(Number);
  const [fg, bg] = ink.map(parts), stage = parts(rgb(BLUEPRINT.stage));
  const alpha = bg[3] ?? 1, under = bg.slice(0, 3).map((c, i) => c * alpha + stage[i] * (1 - alpha));
  const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  assert.ok(contrast(fg.slice(0, 3), under) >= 4.5, `estimate label contrast ${contrast(fg.slice(0, 3), under).toFixed(2)}`);
  assert.ok(contrast(fg.slice(0, 3), stage) >= 4.5, 'the estimate label reads on the bare stage too');
  // One row: the sentence says the estimate is that row's counter.
  await stopAt(figure, 'depth', 0); model.setDepth(1);
  assert.deepEqual(await shown(page), sketchSaid(model));
  assert.equal(await page.$eval('[data-control="depth"]', i => i.getAttribute('aria-valuetext')), '1 hash row');
  assert.match(await page.$eval('.sandbox-stage', el => el.getAttribute('aria-label')), new RegExp(`^1 row of 16 counters\\. .* full height is ${model.scaleTop()}\\.`));
  await page.click('[data-action="reset"]'); model.reset();
  assert.equal(await page.$eval('[data-control="depth"]', i => i.getAttribute('aria-valuetext')), '4 hash rows');
  assert.deepEqual(await shown(page), sketchSaid(model));
}));

// ---- the hnsw scene, mounted with the preset its registry entry ships ----

import { create as createIndex, describe as sayIndex, tallyRows as indexRows, LIMITS as HN } from './template/sandbox/scenes/hnsw.model.js';
import { drawn as indexDrawn } from './sandbox-drivers/hnsw.mjs';
import { PLANE, DIM } from './template/sandbox/scenes/hnsw.js';

const INDEX_ENTRY = 'hnsw-vector-databases';
const indexPreset = (preset = figureFor('hnsw', INDEX_ENTRY).preset) => preset;
async function indexPage(preset, run, options) {
  const server = await startHarness({ figures: [{ scene: 'hnsw', preset: indexPreset(preset) }] });
  const page = await openPage(browser, server.url, options);
  try {
    await showFigure(page); await waitState(page, 'ready');
    await run(page, (await page.$$('figure[data-sandbox]'))[0], createIndex(indexPreset(preset)));
    assert.deepEqual(page.problems, []);
  } finally { await page.close(); await server.close(); }
}
const indexSaid = model => ({ ...sayIndex(model), tally: indexRows(model).map(r => r.text) });
const layerNames = model => model.layerSizes().map((_, l) => `Layer ${l}`);
const tagged = (page, kind) => page.$$eval(`.sandbox-stage .hnsw-${kind}`, els => els.map(el => el.textContent));
// The middle of a stage label, from the top of the stage, in CSS pixels.
const labelY = (page, text) => page.$eval('.sandbox-stage', (stage, text) => {
  const el = [...stage.querySelectorAll('.sandbox-label')].find(e => e.textContent === text);
  const r = el.getBoundingClientRect();
  return r.top + r.height / 2 - stage.getBoundingClientRect().top;
}, text);
// The query pins on a skipped plane: the accent, dimmed toward the stage as the scene does it,
// in linear light, then written out as sRGB.
const toLinear = c => (c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const toSrgb = c => Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
const dimmed = (hex, share) => '#' + [1, 3, 5].map(i => toSrgb(toLinear(parseInt(hex.slice(i, i + 2), 16)) * share
  + toLinear(parseInt(BLUEPRINT.stage.slice(i, i + 2), 16)) * (1 - share)).toString(16).padStart(2, '0')).join('');
// What the stage drew above layer 0's plane (above the midpoint between the Layer 0 and Layer 1
// labels): pixels of the accent, of the dimmed accent the query pins take on a skipped plane,
// and of a plane's fill while the search uses it and while it skips it.
async function aboveLayer0(page) {
  const cut = ((await labelY(page, 'Layer 0')) + (await labelY(page, 'Layer 1'))) / 2;
  const width = await page.$eval('.sandbox-stage', el => el.getBoundingClientRect().width);
  const pixels = await stagePixels(page), rows = Math.round(cut * pixels.width / width);
  const top = { width: pixels.width, height: rows, rgba: pixels.rgba.subarray(0, rows * pixels.width * 4) };
  const [accent, dimPins, used, skipped] = countColours(top, [ACCENT, dimmed(ACCENT, DIM), blend('#FFFFFF', BLUEPRINT.stage, PLANE.used), blend('#FFFFFF', BLUEPRINT.stage, PLANE.skipped)]);
  return { accent, dimPins, used, skipped };
}

test('hnsw mounts, is drawn, and stops moving', () => indexPage(undefined, async (page, figure, model) => {
  await waitSettled(page);
  assert.deepEqual(await shown(page), indexSaid(model));
  assert.equal(notDrawn(await stagePixels(page), indexDrawn(indexPreset())), null);
  assert.deepEqual(await tagged(page, 'layer'), layerNames(model));
  assert.deepEqual(await tagged(page, 'tag'), ['entry', 'query']);
  await labelsFit(page, 'at the start');
  // Height is the layer: each plane's name sits above the one below it.
  const heights = [];
  for (const name of layerNames(model)) heights.push(await labelY(page, name));
  assert.ok(heights.every((y, l) => l === 0 || y < heights[l - 1] - 20), `layer labels at ${heights.map(Math.round)}`);
  const before = await page.evaluate(() => window.__frames);
  await new Promise(r => setTimeout(r, 600));
  assert.equal(await page.evaluate(() => window.__frames), before, 'frames were drawn with nothing to do');
}, { before: countFrames }));

test('adding vectors to the limit disables the button', () => indexPage(undefined, async (page, figure, model) => {
  const add = () => page.$eval('[data-action="add"]', b => b.disabled);
  while (model.points().length < HN.maxVectors) {
    assert.equal(await add(), false, `at ${model.points().length}`);
    await page.click('[data-action="add"]');
    model.addVectors();
    assert.deepEqual(await shown(page), indexSaid(model), `at ${model.points().length}`);
    assert.deepEqual(await tagged(page, 'layer'), layerNames(model), `at ${model.points().length}`);
  }
  assert.equal(await add(), true);
  // The pressed button went dead, so the keyboard is kept nearby, on Reset.
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.action), 'reset');
  await page.click('[data-action="reset"]');
  model.reset();
  assert.equal(await add(), false);
  assert.deepEqual(await shown(page), indexSaid(model));
}));

test('switching the upper layers off dims them and the path starts on layer 0', () => indexPage(undefined, async (page, figure, model) => {
  await waitSettled(page);
  const top = `Layer ${model.layerSizes().length - 1}`, below = `Layer ${model.layerSizes().length - 2}`;
  const on = await aboveLayer0(page);
  assert.ok(on.used > 1000 && on.skipped < on.used / 10, `upper planes: ${on.used} pixels drawn as used, ${on.skipped} as skipped`);
  assert.ok(await labelY(page, 'entry') < await labelY(page, below), 'the entry point is not on the top layer');
  await setSwitch(figure, 'upper', false); model.setUpperLayers(false);
  await waitSettled(page);
  assert.deepEqual(await shown(page), indexSaid(model));
  assert.equal(model.search().path[0].layer, 0);
  const off = await aboveLayer0(page);
  assert.equal(off.accent, 0, 'with the upper layers off, part of the path is still above layer 0');
  // With the layers off, the query pins above layer 0 are all that is left there in a yellow, so
  // their dimmed pixels measure what the pins alone cover. With the layers on, the path's hops,
  // drops and the vectors it reached must add clearly more accent than that.
  const pinsAlone = off.dimPins;
  assert.ok(pinsAlone > 100, `the query pins above layer 0 drew ${pinsAlone} pixels with the layers off`);
  assert.ok(on.accent > pinsAlone * 1.5, `with the upper layers on, ${on.accent} accent pixels above layer 0 against the query pins' ${pinsAlone}: no path is drawn on the upper planes`);
  assert.ok(off.skipped > 1000 && off.used < off.skipped / 10, `upper planes: ${off.used} pixels drawn as used, ${off.skipped} as skipped (they must dim, not vanish)`);
  assert.ok(await labelY(page, 'entry') > await labelY(page, 'Layer 1'), 'the entry point is not on layer 0');
  assert.deepEqual(await tagged(page, 'layer'), layerNames(model), 'every plane is still named');
  await setSwitch(figure, 'upper', true); model.setUpperLayers(true);
  await waitSettled(page);
  assert.deepEqual(await shown(page), indexSaid(model));
  const again = await aboveLayer0(page);
  assert.ok(again.accent > pinsAlone * 1.5 && again.used > 1000, `switching them on again did not bring them back: ${again.accent} accent pixels against the pins' ${pinsAlone}`);
  assert.ok(await labelY(page, 'entry') < await labelY(page, below), `the entry point is not back on ${top}`);
}));

test('the fullest index (200 vectors) mounts and settles', () => indexPage({ vectors: HN.maxVectors }, async (page, figure, model) => {
  await waitSettled(page);
  assert.deepEqual(await shown(page), indexSaid(model));
  assert.equal(notDrawn(await stagePixels(page), indexDrawn({ vectors: HN.maxVectors })), null);
  assert.equal(await page.$eval('[data-action="add"]', b => b.disabled), true);
  assert.deepEqual(await tagged(page, 'layer'), layerNames(model));
  assert.equal(atEdges(await wholeStage(page), [BLUEPRINT.line, ACCENT]), 0, 'the index reaches the edge of the stage');
  await labelsFit(page, 'the fullest index');
  await settlesWithin(page, () => page.click('[data-action="query"]'), 2);
  model.nextQuery();
  await settlesWithin(page, () => stopAt(figure, 'breadth', 'max'), 2);
  model.setBreadth(HN.breadthStops.at(-1));
  await settlesWithin(page, () => setSwitch(figure, 'upper', false), 2);
  model.setUpperLayers(false);
  assert.deepEqual(await shown(page), indexSaid(model));
  await labelsFit(page, 'the fullest index, upper layers off');
}, WHOLE));

test('fast repeated input on hnsw ends on the model\'s state and settles within two seconds, at once under reduced motion', () => indexPage(undefined, async (page, figure, model) => {
  await settlesWithin(page, () => page.evaluate(() => {
    const slide = index => {
      const input = document.querySelector('[data-control="breadth"]');
      input.value = String(index); input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const press = action => document.querySelector(`[data-action="${action}"]`).click();
    const flip = () => document.querySelector('[data-control="upper"]').click();
    for (let i = 0; i < 5; i++) slide(i);
    press('query'); press('add'); flip(); press('query'); slide(0); flip(); press('add'); press('query'); slide(2);
  }), 2);
  for (const n of HN.breadthStops) model.setBreadth(n);
  model.nextQuery(); model.addVectors(); model.setUpperLayers(false); model.nextQuery(); model.setBreadth(1);
  model.setUpperLayers(true); model.addVectors(); model.nextQuery(); model.setBreadth(4);
  assert.deepEqual(await shown(page), indexSaid(model));
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await jumps(page, () => page.click('[data-action="query"]'));
  model.nextQuery();
  assert.deepEqual(await shown(page), indexSaid(model));
  await jumps(page, () => setSwitch(figure, 'upper', false));
  model.setUpperLayers(false);
  assert.deepEqual(await shown(page), indexSaid(model));
  await jumps(page, () => page.click('[data-action="add"]'));
  model.addVectors();
  assert.deepEqual(await shown(page), indexSaid(model));
}));

// The stack is the thing the view turns about, so no turn or tilt can carry it off the stage.
for (const width of [1200, 360]) {
  test(`the hnsw planes stay in view from every side and at both ends of the tilt (${width} px)`, () => indexPage(undefined, async (page, figure, model) => {
    // The stage is read without the keyboard on it: its focus ring is the accent, at the edge.
    const inView = async when => {
      await page.$eval('.sandbox-stage', el => { el.blur(); el.scrollIntoView({ block: 'center', behavior: 'instant' }); });
      await waitSettled(page);
      const pixels = await wholeStage(page);
      assert.equal(notDrawn(pixels, indexDrawn(indexPreset())), null, when);
      assert.equal(atEdges(pixels, [BLUEPRINT.line, ACCENT]), 0, `${when}: the index reaches the edge of the stage`);
      const names = await page.$eval('.sandbox-stage', stage => {
        const s = stage.getBoundingClientRect();
        return [...stage.querySelectorAll('.hnsw-layer')].filter(el => el.style.visibility !== 'hidden').filter(el => {
          const r = el.getBoundingClientRect();
          return r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom;
        }).map(el => el.textContent);
      });
      assert.deepEqual(names, layerNames(model), `${when}: a plane's name leaves the stage`);
    };
    const press = async (key, times) => {
      await page.focus('.sandbox-stage');
      for (let i = 0; i < times; i++) await page.keyboard.press(key);
    };
    await inView('at home');
    for (let turn = 1; turn <= 4; turn++) {
      await press('ArrowLeft', 16);
      await inView(`after ${turn} quarter turns`);
    }
    for (const [key, name] of [['ArrowUp', 'the lowest tilt'], ['ArrowDown', 'the steepest tilt']]) {
      await press(key, 20);
      await inView(`at ${name}`);
    }
    await press('Home', 1);
    await inView('home again');
  }, { width, height: 1000 }));
}

test('hnsw fits a 360 px phone', () => indexPage(undefined, async page => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const ratio = await page.$eval('.sandbox-stage', el => { const r = el.getBoundingClientRect(); return r.width / r.height; });
  assert.ok(Math.abs(ratio - 4 / 3) < 0.02);
  await waitSettled(page);
  await labelsFit(page, 'at the start');
  // The fullest index there can be.
  while (!(await page.$eval('[data-action="add"]', b => b.disabled))) await page.click('[data-action="add"]');
  await waitSettled(page);
  assert.equal(atEdges(await wholeStage(page), [BLUEPRINT.line, ACCENT]), 0, 'the index reaches the edge of the stage');
  await labelsFit(page, 'at 200 vectors');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
}, { width: 360, height: 740 }));

test('hnsw controls have names and the status is announced', () => indexPage(undefined, async (page, figure, model) => {
  assert.equal(await page.$eval('.sandbox-status', el => `${el.getAttribute('aria-live')}|${el.getAttribute('aria-atomic')}`), 'polite|true');
  const read = () => page.evaluate(() => {
    const host = document.querySelector('.sandbox-host');
    const breadth = host.querySelector('[data-control="breadth"]'), upper = host.querySelector('[data-control="upper"]');
    return {
      order: [...host.querySelectorAll('.sandbox-controls > *')].map(el => el.dataset.action ?? el.dataset.control ?? el.querySelector('[data-control]')?.dataset.control ?? el.className),
      buttons: [...host.querySelectorAll('button[data-action]')].map(b => `${b.dataset.action}:${b.textContent}`),
      primary: host.querySelector('[data-action="query"]').classList.contains('is-primary'),
      breadth: `${breadth.labels[0].textContent}|${breadth.getAttribute('aria-valuetext')}|${breadth.parentElement.querySelector('output').textContent}`,
      upper: `${upper.type}|${upper.labels[0].textContent}|${upper.checked}`,
      stage: host.querySelector('.sandbox-stage').getAttribute('aria-label'),
      note: host.querySelector('.sandbox-note').textContent,
    };
  });
  const words = await read();
  assert.deepEqual(words.order, ['query', 'add', 'reset', 'breadth', 'upper', 'sandbox-tally', 'sandbox-status', 'sandbox-note']);
  assert.deepEqual(words.buttons, ['query:Try another query', 'add:Add 40 more vectors', 'reset:Reset']);
  assert.ok(words.primary);
  assert.equal(words.breadth, 'Search breadth on layer 0|breadth 4|4');
  assert.equal(words.upper, 'checkbox|Use the upper layers|true');
  assert.equal(words.stage, '80 vectors on 4 layers, one flat plane per layer with layer 0 at the bottom. The search path runs from the entry point to the nearest vector it found. The controls and totals below describe it.');
  assert.equal(words.note, 'Drawn in two dimensions so it can be seen. Real vectors have hundreds. The average in the status is over the same 20 queries every time, so one lucky query cannot stand for the index. The heavy yellow path is the search: from the entry point it follows links, dropping a layer where it can get no closer. The 5 vectors it found are drawn larger, and rings mark true nearest neighbours it missed.');
  // For the one query on screen the upper layers do not always mean less work, so nothing the scene writes says they save any.
  assert.doesNotMatch(`${words.stage} ${words.note} ${words.buttons}`, /sav(e|es|ing)|fewer|faster|cheap|less work/i);
  // The status says in words which case the reader is in, and every number in it is the model's.
  await setSwitch(figure, 'upper', false); model.setUpperLayers(false);
  assert.deepEqual(await shown(page), indexSaid(model));
  await stopAt(figure, 'breadth', 0); model.setBreadth(1);
  assert.deepEqual(await shown(page), indexSaid(model));
  assert.equal(await page.$eval('[data-control="breadth"]', i => i.getAttribute('aria-valuetext')), 'breadth 1');
  await page.click('[data-action="add"]'); model.addVectors();
  assert.match(await page.$eval('.sandbox-stage', el => el.getAttribute('aria-label')), /^120 vectors on \d layers?, /);
  await page.click('[data-action="reset"]'); model.reset();
  assert.deepEqual(await shown(page), indexSaid(model));
  assert.deepEqual(await read(), words, 'reset did not put the controls back');
}));

// ---- the geo-cells scene, mounted with the presets its registry entries ship ----

import { create as createTown, describe as sayTown, tallyRows as townRows, LIMITS as GEO } from './template/sandbox/scenes/geo-cells.model.js';
import { drawn as townDrawn } from './sandbox-drivers/geo-cells.mjs';
import { counted } from './template/sandbox/model.js';
import { HOME as TOWN_HOME, RADIUS as TOWN_RADIUS, SIDE as TOWN_SIDE, TALL as TOWN_TALL, FILL as TOWN_FILL, CENTER as TOWN_CENTER, TOP as TOWN_TOP, HEAD as TOWN_HEAD } from './template/sandbox/scenes/geo-cells.js';

// The two distinct presets: the default, and the border spot with the neighbouring cells off.
const TOWN_ENTRIES = { yelp: 'geo-cells-yelp', border: 'geo-cells-proximity-search' };
const FINEST = { cell: GEO.cellStops.at(-1), radius: GEO.radiusStops.at(-1), spot: 'edge' };
const townPreset = name => (typeof name === 'string' ? figureFor('geo-cells', TOWN_ENTRIES[name]).preset : name);
async function townPage(name, run, options) {
  const preset = townPreset(name);
  const server = await startHarness({ figures: [{ scene: 'geo-cells', preset }] });
  const page = await openPage(browser, server.url, options);
  try {
    await showFigure(page); await waitState(page, 'ready');
    await run(page, (await page.$$('figure[data-sandbox]'))[0], createTown(preset));
    assert.deepEqual(page.problems, []);
  } finally { await page.close(); await server.close(); }
}
const townSaid = model => ({ ...sayTown(model), tally: townRows(model).map(r => r.text) });
const onMap = (page, kind) => page.$$eval(`.sandbox-stage .geo-${kind}`, els => els.filter(el => !el.classList.contains('is-hidden')).map(el => el.textContent));
// The controls as the page shows them, and as the model says they should be.
const townControls = page => page.evaluate(() => {
  const host = document.querySelector('.sandbox-host');
  const stops = name => { const i = host.querySelector(`[data-control="${name}"]`); return `${i.labels[0].textContent}|${i.getAttribute('aria-valuetext')}|${i.parentElement.querySelector('output').textContent}`; };
  const box = host.querySelector('[data-control="neighbours"]');
  return { cell: stops('cell'), radius: stops('radius'), neighbours: `${box.type}|${box.labels[0].textContent}|${box.checked}` };
});
const townExpected = model => ({
  cell: `Precision (cell size)|${model.cell} km cells|${model.cell} km cells`,
  radius: `Search radius|${model.radius} km|${model.radius} km`,
  neighbours: `checkbox|Read the 8 neighbouring cells|${model.neighbours}`,
});
const fullHeight = model => `full height: ${counted(Math.max(...model.counts()), 'place')}`;

// Where a point of the map lands on the canvas at the home view, worked out here from the scene's
// constants: the stage's camera is orthographic, looks at CENTER from the home yaw and pitch, and
// frames RADIUS above and below the middle.
function townView(width, height) {
  const { yaw, pitch } = TOWN_HOME, px = width / (TOWN_RADIUS * 8 / 3);
  const right = [Math.cos(yaw), 0, -Math.sin(yaw)], up = [-Math.sin(pitch) * Math.sin(yaw), Math.cos(pitch), -Math.sin(pitch) * Math.cos(yaw)];
  const dot = (a, b) => a.reduce((sum, v, k) => sum + v * b[k], 0);
  const at = (x, y, z) => { const d = [x - TOWN_CENTER[0], y - TOWN_CENTER[1], z - TOWN_CENTER[2]]; return [width / 2 + px * dot(d, right), height / 2 - px * dot(d, up)]; };
  return { px, at, right, up };
}
const onFloor = q => (q / GEO.side - 0.5) * TOWN_SIDE;
// Each cell's bar as the settled scene stands it: an empty cell is a flat tile.
function townBars(model) {
  const n = model.perSide(), counts = model.counts(), full = Math.max(...counts), step = TOWN_SIDE / n;
  return counts.map((count, i) => ({ i, count, step, w: step * TOWN_FILL, h: count ? count / full * TOWN_TALL : 0.03,
    x: onFloor(((i % n) + 0.5) * model.cell), z: onFloor((Math.floor(i / n) + 0.5) * model.cell) }));
}
// The box on the canvas round a bar, or round the cell's whole square for a cell read (its pad).
function barBox({ at }, bar, pad) {
  const e = (pad ? bar.step : bar.w) / 2, corners = [];
  for (const dx of [-e, e]) for (const dz of [-e, e]) for (const y of [0, bar.h]) corners.push(at(bar.x + dx, y, bar.z + dz));
  const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
  return { left: Math.min(...xs) - 3, right: Math.max(...xs) + 3, top: Math.min(...ys) - 3, bottom: Math.max(...ys) + 3 };
}
const inBox = (b, x, y) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
const rgbOf = hex => hex.slice(1).match(/../g).map(c => parseInt(c, 16));
const isColour = ({ rgba, width }, x, y, hex, tolerance = 24) => {
  const o = (y * width + x) * 4, [r, g, b] = rgbOf(hex);
  return Math.abs(rgba[o] - r) <= tolerance && Math.abs(rgba[o + 1] - g) <= tolerance && Math.abs(rgba[o + 2] - b) <= tolerance;
};
const nearColour = (pixels, x, y, hex, reach) => {
  for (let dy = -1; dy <= 1; dy++) for (let dx = -reach; dx <= reach; dx++) {
    const px = Math.round(x) + dx, py = Math.round(y) + dy;
    if (px >= 0 && py >= 0 && px < pixels.width && py < pixels.height && isColour(pixels, px, py, hex)) return true;
  }
  return false;
};

// The labels on the cells, each with its centre on the canvas. One marked hidden must not show.
async function townLabels(page) {
  const labels = await page.$$eval('.sandbox-stage .geo-value, .sandbox-stage .geo-missed', els => {
    const c = document.querySelector('.sandbox-stage canvas').getBoundingClientRect();
    return els.map(el => { const r = el.getBoundingClientRect(); return { kind: el.classList.contains('geo-value') ? 'value' : 'missed', text: el.textContent,
      hidden: el.classList.contains('is-hidden'), opacity: getComputedStyle(el).opacity, x: (r.left + r.right) / 2 - c.left, y: (r.top + r.bottom) / 2 - c.top, w: r.width, h: r.height }; });
  });
  for (const l of labels) assert.ok(!l.hidden || l.opacity === '0', `"${l.text}" is marked hidden but shows, at opacity ${l.opacity}`);
  return labels;
}
// A count only on each cell read that holds places, "N missed" only on each cell holding missed
// places, and each label just clear of its own bar's top on the page: 3 px above it, or 3 px to
// its left or right, level with the top's middle or its lowest corner.
async function cellLabelsMatch(page, model, where) {
  const view = townView(...await page.$eval('.sandbox-stage canvas', c => [c.getBoundingClientRect().width, c.getBoundingClientRect().height]));
  const bars = townBars(model), read = new Set(model.read()), missed = new Map(model.missedCells().map(c => [c.cell, c.missed]));
  const textOf = i => (read.has(i) ? (bars[i].count ? String(bars[i].count) : null) : missed.has(i) ? `${missed.get(i)} missed` : null);
  const labels = await townLabels(page);
  const expected = bars.filter(b => textOf(b.i)).map(b => `${read.has(b.i) ? 'value' : 'missed'}:${textOf(b.i)}`);
  assert.deepEqual(sorted(labels.map(l => `${l.kind}:${l.text}`)), sorted(expected), `${where}: the labels on the cells`);
  for (const label of labels) {
    const owner = bars.find(b => {
      const [x, y] = view.at(b.x, b.h, b.z), [hx, hy] = [view.right, view.up].map(axis => b.w / 2 * (Math.abs(axis[0]) + Math.abs(axis[2])) * view.px);
      const beside = hx + label.w / 2 + 3;
      return [[0, -(hy + label.h / 2 + 3)], [-beside, 0], [beside, 0], [-beside, hy], [beside, hy]]
        .some(([dx, dy]) => Math.abs(label.x - x - dx) <= 2 && Math.abs(label.y - y - dy) <= 2);
    });
    assert.ok(owner, `${where}: "${label.text}" is not beside any bar's top`);
    assert.equal(textOf(owner.i), label.text, `${where}: "${label.text}" is on cell ${owner.i}, which is ${read.has(owner.i) ? 'read' : missed.has(owner.i) ? 'missed' : 'neither read nor missed'}`);
    assert.equal(label.kind, read.has(owner.i) ? 'value' : 'missed', where);
  }
  return labels;
}
// Accent pixels on the canvas that lie outside every cell read: those inside a cell holding missed
// places, and any elsewhere.
async function accentOutsideRead(page, model) {
  const pixels = await wholeStage(page), view = townView(pixels.width, pixels.height), bars = townBars(model);
  const read = model.read().flatMap(i => [barBox(view, bars[i], true), barBox(view, bars[i], false)]);
  const missed = model.missedCells().map(c => ({ cell: c.cell, box: barBox(view, bars[c.cell], false), seen: 0 }));
  let stray = 0;
  for (let y = 0; y < pixels.height; y++) for (let x = 0; x < pixels.width; x++) {
    if (!isColour(pixels, x, y, ACCENT, 6) || read.some(b => inBox(b, x, y))) continue;
    const owner = missed.find(m => inBox(m.box, x, y));
    if (owner) owner.seen++; else stray++;
  }
  return { missed: missed.map(m => m.seen), stray };
}
// The pin at the model's point: along its stalk and at its head, the line colour within 2 px of
// where the point projects, with the stage colour of its edge just beside it, over whatever is behind.
// The stalk stops a little above the floor, so its marks start a quarter of the way up.
async function pinShows(page, model, where) {
  const pixels = await wholeStage(page), view = townView(pixels.width, pixels.height), p = model.point();
  const x = onFloor(p.x), z = onFloor(p.y), big = Math.max(TOWN_HEAD[0] / view.px, TOWN_HEAD[1]);
  const marks = [0.25, 0.4, 0.55, 0.7, 0.85].map(f => ['stalk', f * TOWN_TOP, 6]).concat([['head', TOWN_TOP + big / 2, big * 0.45 * view.px + 6]]);
  for (const [part, y, reach] of marks) {
    const [sx, sy] = view.at(x, y, z), when = `${where}: the pin's ${part} at ${y.toFixed(2)} high, (${sx.toFixed(0)}, ${sy.toFixed(0)}) on the canvas`;
    assert.ok(nearColour(pixels, sx, sy, BLUEPRINT.line, 2), `${when} is not the line colour`);
    assert.ok(nearColour(pixels, sx, sy, BLUEPRINT.stage, Math.round(reach)), `${when} has no dark edge`);
  }
}

for (const name of Object.keys(TOWN_ENTRIES)) {
  test(`geo-cells mounts, is drawn, and stops moving (${TOWN_ENTRIES[name]})`, () => townPage(name, async (page, figure, model) => {
    await waitSettled(page);
    assert.deepEqual(await shown(page), townSaid(model));
    assert.deepEqual(await townControls(page), townExpected(model));
    assert.equal(notDrawn(await stagePixels(page), townDrawn(townPreset(name))), null);
    assert.deepEqual(await onMap(page, 'scale'), [fullHeight(model)]);
    assert.deepEqual(await onMap(page, 'tag'), ['search point']);
    // Only the cells read carry a count, and only the cells holding missed places say so.
    await cellLabelsMatch(page, model, 'at the start');
    await labelsFit(page, 'at the start');
    const before = await page.evaluate(() => window.__frames);
    await new Promise(r => setTimeout(r, 600));
    assert.equal(await page.evaluate(() => window.__frames), before, 'frames were drawn with nothing to do');
  }, { before: countFrames }));
}

test('geo-cells outlines and labels the cells holding missed places, and drops both once the neighbouring cells are on', () => townPage('border', async (page, figure, model) => {
  await page.$eval('.sandbox-stage', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await waitSettled(page);
  assert.ok(model.missedCells().length > 0, 'the border preset misses places');
  const labels = await cellLabelsMatch(page, model, 'at the start');
  assert.deepEqual(sorted(labels.filter(l => l.kind === 'missed' && !l.hidden).map(l => l.text)), sorted(model.missedCells().map(c => `${c.missed} missed`)),
    'on a 1,200 px stage every missed cell shows its label');
  const before = await accentOutsideRead(page, model);
  assert.ok(before.missed.every(seen => seen >= 20), `each cell holding missed places is outlined in the accent: ${before.missed} pixels`);
  assert.ok(before.stray <= 10, `accent outside the cells read and missed: ${before.stray} pixels`);
  await setSwitch(figure, 'neighbours', true); model.setNeighbours(true);
  await waitSettled(page);
  assert.deepEqual(model.missedCells(), []);
  await cellLabelsMatch(page, model, 'neighbours on');
  assert.deepEqual(await page.$$eval('.sandbox-stage .geo-missed', els => els.length), 0, 'no "missed" label once nothing is missed');
  const after = await accentOutsideRead(page, model);
  assert.ok(after.stray <= 10, `no outline once nothing is missed: ${after.stray} accent pixels outside the cells read`);
  // The cells that held missed places are read now, so their old outlines would not show: move the
  // point away, and none may be left behind.
  await page.click('[data-action="move"]'); model.moveSpot();
  await waitSettled(page);
  assert.deepEqual(model.missedCells(), []);
  await cellLabelsMatch(page, model, 'moved with the neighbours on');
  const moved = await accentOutsideRead(page, model);
  assert.ok(moved.stray <= 10, `no outline left behind: ${moved.stray} accent pixels outside the cells read`);
}, WHOLE));

// A bar's top face on the canvas: its four corners, in order round the face.
const topFace = ({ at }, bar) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => at(bar.x + a * bar.w / 2, bar.h, bar.z + b * bar.w / 2));
// Do a convex polygon and a box overlap? No separating axis among their edges' normals.
function polygonMeetsBox(poly, box) {
  const rect = [[box.left, box.top], [box.right, box.top], [box.right, box.bottom], [box.left, box.bottom]];
  for (const shape of [poly, rect]) for (let k = 0; k < shape.length; k++) {
    const [x1, y1] = shape[k], [x2, y2] = shape[(k + 1) % shape.length], nx = y1 - y2, ny = x2 - x1;
    const a = poly.map(([x, y]) => x * nx + y * ny), b = rect.map(([x, y]) => x * nx + y * ny);
    if (Math.max(...a) <= Math.min(...b) || Math.max(...b) <= Math.min(...a)) return false;
  }
  return true;
}
const toSegment = ([x, y], [x1, y1], [x2, y2]) => {
  const dx = x2 - x1, dy = y2 - y1, t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - x1 - t * dx, y - y1 - t * dy);
};
// The accent pixels within 3 px of each missed cell's top-face edges, with the labels shown or
// hidden, and the length of those edges on the canvas. A whole outline is about 2.5 px wide.
async function outlinesSeen(page, model, labels) {
  const canvas = await page.$('.sandbox-stage canvas');
  const pixels = labels ? decodePng(Buffer.from(await canvas.screenshot({ captureBeyondViewport: false }))) : await stagePixels(page);
  const view = townView(pixels.width, pixels.height), bars = townBars(model);
  return model.missedCells().map(({ cell }) => {
    const face = topFace(view, bars[cell]), edges = face.map((c, k) => [c, face[(k + 1) % 4]]);
    const length = edges.reduce((sum, [a, b]) => sum + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);
    const xs = face.map(c => c[0]), ys = face.map(c => c[1]);
    let seen = 0;
    for (let y = Math.max(0, Math.floor(Math.min(...ys) - 4)); y <= Math.min(pixels.height - 1, Math.ceil(Math.max(...ys) + 4)); y++) {
      for (let x = Math.max(0, Math.floor(Math.min(...xs) - 4)); x <= Math.min(pixels.width - 1, Math.ceil(Math.max(...xs) + 4)); x++) {
        if (isColour(pixels, x, y, ACCENT, 6) && edges.some(([a, b]) => toSegment([x, y], a, b) <= 3)) seen++;
      }
    }
    return { cell, length, seen };
  });
}
// The visible cell labels that lie on a missed cell's top face or on the pin (its head and stalk).
async function labelsOnOutlinesOrPin(page, model) {
  const view = townView(...await page.$eval('.sandbox-stage canvas', c => [c.getBoundingClientRect().width, c.getBoundingClientRect().height]));
  const bars = townBars(model), p = model.point(), x = onFloor(p.x), z = onFloor(p.y), big = Math.max(TOWN_HEAD[0] / view.px, TOWN_HEAD[1]);
  const faces = model.missedCells().map(c => ({ name: `cell ${c.cell}'s outline`, poly: topFace(view, bars[c.cell]) }));
  const [hx, top] = view.at(x, TOWN_TOP + big, z), [, tip] = view.at(x, TOWN_TOP, z), [, low] = view.at(x, TOWN_TOP / 4, z), half = big * 0.45 * view.px + 2;
  const pin = [{ name: 'the pin\'s head', box: { left: hx - half, right: hx + half, top: top - half, bottom: tip } },
    { name: 'the pin\'s stalk', box: { left: hx - 4, right: hx + 4, top: tip, bottom: low } }];
  const hits = [];
  for (const l of (await townLabels(page)).filter(l => !l.hidden)) {
    const box = { left: l.x - l.w / 2 - 2, right: l.x + l.w / 2 + 2, top: l.y - l.h / 2 - 2, bottom: l.y + l.h / 2 + 2 };
    for (const f of faces) if (polygonMeetsBox(f.poly, box)) hits.push(`"${l.text}" on ${f.name}`);
    for (const q of pin) if (box.left < q.box.right && q.box.left < box.right && box.top < q.box.bottom && q.box.top < box.bottom) hits.push(`"${l.text}" on ${q.name}`);
  }
  return hits;
}

// The border entries open on their misses: each missed cell's outline must show round its bar's
// top with every label in place, and no label may sit on it or on the pin. Where a label has no
// room beside its outline, the outline wins and the label is dropped.
for (const [width, height] of [[1200, 1000], [520, 900], [390, 844]]) {
  test(`geo-cells keeps every label off the missed cells' outlines and off the pin, in the border start (${width} px)`, () => townPage('border', async (page, figure, model, t) => {
    await page.$eval('.sandbox-stage', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await waitSettled(page);
    assert.deepEqual(await labelsOnOutlinesOrPin(page, model), [], 'labels on an outline or on the pin');
    // On the pixels: the labels take nothing from an outline, and each outline shows at least
    // two fifths of its whole length (the pin and the circle, drawn on top, cross some of it).
    const bare = await outlinesSeen(page, model, false), shown = await outlinesSeen(page, model, true);
    shown.forEach(({ cell, length, seen }, k) => {
      assert.ok(seen >= bare[k].seen - 4, `cell ${cell}'s outline: ${seen} accent pixels with the labels shown, ${bare[k].seen} without them`);
      assert.ok(seen >= length, `cell ${cell}'s outline shows ${seen} accent pixels along ${length.toFixed(0)} px of edges`);
    });
  }, { width, height }));
}

for (const [width, height] of [[1200, 1000], [360, 740]]) {
  test(`the geo-cells search point shows where the model puts it, over the accent, the bars and the floor (${width} px)`, async () => {
    for (const name of Object.keys(TOWN_ENTRIES)) {
      await townPage(name, async (page, figure, model) => {
        await page.$eval('.sandbox-stage', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await waitSettled(page);
        await pinShows(page, model, `${TOWN_ENTRIES[name]} at the start`);
        if (name !== 'yelp') return;
        for (let i = 0; i < GEO.spots.length; i++) {
          await page.click('[data-action="move"]'); model.moveSpot();
          await page.$eval('.sandbox-stage', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
          await waitSettled(page);
          await pinShows(page, model, `${TOWN_ENTRIES[name]} ${model.spot}`);
          await cellLabelsMatch(page, model, `${TOWN_ENTRIES[name]} ${model.spot}`);
        }
      }, { width, height });
    }
  });
}

test('each geo-cells control changes the model and the status', () => townPage('yelp', async (page, figure, model) => {
  let last = await shown(page);
  const check = async (act, change, where) => {
    await act(); change();
    const now = await shown(page);
    assert.deepEqual(now, townSaid(model), where);
    assert.notDeepEqual(now, last, `${where}: the status did not change`);
    assert.deepEqual(await townControls(page), townExpected(model), where);
    last = now;
  };
  for (let i = 0; i < GEO.spots.length; i++) await check(() => page.click('[data-action="move"]'), () => model.moveSpot(), `move ${i + 1}`);
  for (const [i, km] of GEO.cellStops.entries()) await check(() => stopAt(figure, 'cell', i), () => model.setCell(km), `${km} km cells`);
  for (const [i, km] of GEO.radiusStops.entries()) await check(() => stopAt(figure, 'radius', i), () => model.setRadius(km), `${km} km radius`);
  await check(() => setSwitch(figure, 'neighbours', false), () => model.setNeighbours(false), 'neighbours off');
  await check(() => setSwitch(figure, 'neighbours', true), () => model.setNeighbours(true), 'neighbours on');
  await check(() => page.click('[data-action="reset"]'), () => model.reset(), 'reset');
  await waitSettled(page);
  assert.deepEqual(await onMap(page, 'scale'), [fullHeight(model)]);
}));

test('the finest cells with the largest radius at the edge of town mount and settle', () => townPage(FINEST, async (page, figure, model) => {
  await waitSettled(page);
  assert.deepEqual(await shown(page), townSaid(model));
  assert.equal(notDrawn(await stagePixels(page), townDrawn(FINEST)), null);
  assert.equal(atEdges(await wholeStage(page), [BLUEPRINT.line, ACCENT]), 0, 'the map reaches the edge of the stage');
  assert.deepEqual(await page.$$eval('.sandbox-stage .geo-value', els => els.length), 0, 'per-cell labels are dropped at the finest cells');
  assert.deepEqual(await onMap(page, 'scale'), [fullHeight(model)]);
  await labelsFit(page, 'the finest cells');
  await settlesWithin(page, () => setSwitch(figure, 'neighbours', false), 2);
  model.setNeighbours(false);
  await settlesWithin(page, () => page.click('[data-action="move"]'), 2);
  model.moveSpot();
  await settlesWithin(page, () => stopAt(figure, 'cell', 0), 2);
  model.setCell(GEO.cellStops[0]);
  assert.deepEqual(await shown(page), townSaid(model));
  await labelsFit(page, 'back to the largest cells');
}, WHOLE));

test('fast repeated input on geo-cells ends on the model\'s state and settles within two seconds, at once under reduced motion', () => townPage('yelp', async (page, figure, model) => {
  await settlesWithin(page, () => page.evaluate(() => {
    const slide = (name, index) => {
      const input = document.querySelector(`[data-control="${name}"]`);
      input.value = String(index); input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const press = action => document.querySelector(`[data-action="${action}"]`).click();
    const flip = () => document.querySelector('[data-control="neighbours"]').click();
    for (let i = 0; i < 4; i++) slide('cell', i);
    for (let i = 0; i < 3; i++) slide('radius', i);
    press('move'); flip(); press('move'); slide('cell', 1); flip(); press('move'); press('move'); slide('radius', 0); flip();
  }), 2);
  for (const km of GEO.cellStops) model.setCell(km);
  for (const km of GEO.radiusStops) model.setRadius(km);
  model.moveSpot(); model.setNeighbours(false); model.moveSpot(); model.setCell(2); model.setNeighbours(true);
  model.moveSpot(); model.moveSpot(); model.setRadius(1); model.setNeighbours(false);
  assert.deepEqual(await shown(page), townSaid(model));
  assert.deepEqual(await townControls(page), townExpected(model));
  await cellLabelsMatch(page, model, 'after the burst');
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await jumps(page, () => page.click('[data-action="move"]'));
  model.moveSpot();
  assert.deepEqual(await shown(page), townSaid(model));
  await jumps(page, () => stopAt(figure, 'cell', 'max'));
  model.setCell(GEO.cellStops.at(-1));
  assert.deepEqual(await shown(page), townSaid(model));
  await jumps(page, () => setSwitch(figure, 'neighbours', true));
  model.setNeighbours(true);
  assert.deepEqual(await shown(page), townSaid(model));
}));

// The map is the thing the view turns about, so no turn or tilt can carry it off the stage.
for (const width of [1200, 360]) {
  test(`the geo-cells map stays in view from every side and at both ends of the tilt (${width} px)`, () => townPage('yelp', async page => {
    // The stage is read without the keyboard on it: its focus ring is the accent, at the edge.
    const inView = async when => {
      await page.$eval('.sandbox-stage', el => { el.blur(); el.scrollIntoView({ block: 'center', behavior: 'instant' }); });
      await waitSettled(page);
      const pixels = await wholeStage(page);
      assert.equal(notDrawn(pixels, townDrawn(townPreset('yelp'))), null, when);
      assert.equal(atEdges(pixels, [BLUEPRINT.line, ACCENT]), 0, `${when}: the map reaches the edge of the stage`);
      const out = await page.$eval('.sandbox-stage', stage => {
        const s = stage.getBoundingClientRect();
        return [...stage.querySelectorAll('.sandbox-label')].filter(el => el.style.visibility !== 'hidden' && !el.classList.contains('is-hidden')).filter(el => {
          const r = el.getBoundingClientRect();
          return r.left < s.left || r.right > s.right || r.top < s.top || r.bottom > s.bottom;
        }).map(el => el.textContent);
      });
      assert.deepEqual(out, [], `${when}: a label leaves the stage`);
    };
    const press = async (key, times) => {
      await page.focus('.sandbox-stage');
      for (let i = 0; i < times; i++) await page.keyboard.press(key);
    };
    await inView('at home');
    for (let turn = 1; turn <= 4; turn++) {
      await press('ArrowLeft', 16);
      await inView(`after ${turn} quarter turns`);
    }
    for (const [key, name] of [['ArrowUp', 'the lowest tilt'], ['ArrowDown', 'the steepest tilt']]) {
      await press(key, 20);
      await inView(`at ${name}`);
    }
    await press('Home', 1);
    await inView('home again');
  }, { width, height: 1000 }));
}

// Under reduced motion a turn of the view jumps in one frame, and the labels must still be sorted
// for the view it jumped to: one more frame of the same view (a resize away and back) moves,
// shows or hides none of them.
test('under reduced motion a geo-cells turn leaves its labels sorted for the new view', async () => {
  for (const name of Object.keys(TOWN_ENTRIES)) {
    await townPage(name, async page => {
      await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
      await page.$eval('.sandbox-stage', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await waitSettled(page);
      const layout = () => page.$$eval('.sandbox-stage .sandbox-label', els => {
        const c = document.querySelector('.sandbox-stage canvas').getBoundingClientRect();
        return els.filter(el => el.style.visibility !== 'hidden').map(el => {
          const r = el.getBoundingClientRect();
          return `${el.textContent}|${el.classList.contains('is-hidden') ? 'hidden' : 'shown'}|${Math.round((r.left + r.right) / 2 - c.left)},${Math.round((r.top + r.bottom) / 2 - c.top)}`;
        });
      });
      // The stage sees a resize a moment later, through its observer.
      const resized = async width => {
        await page.$eval('.sandbox-stage', (el, w) => { el.style.width = w; }, width);
        await new Promise(r => setTimeout(r, 300));
        await waitSettled(page);
      };
      const redraw = async () => {
        await resized(`${await page.$eval('.sandbox-stage', el => el.clientWidth - 40)}px`);
        await resized('');
      };
      for (let i = 1; i <= 8; i++) {
        await page.focus('.sandbox-stage');
        await page.keyboard.press('ArrowLeft');
        await waitSettled(page);
        const turned = await layout();
        await redraw();
        assert.deepEqual(await layout(), turned, `${TOWN_ENTRIES[name]}, ArrowLeft ${i}: one more frame of the same view changed the labels`);
      }
    }, WHOLE);
  }
});

test('geo-cells fits a 360 px phone', () => townPage('yelp', async (page, figure) => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const ratio = await page.$eval('.sandbox-stage', el => { const r = el.getBoundingClientRect(); return r.width / r.height; });
  assert.ok(Math.abs(ratio - 4 / 3) < 0.02);
  await waitSettled(page);
  await labelsFit(page, 'at the start');
  assert.equal(atEdges(await wholeStage(page), [BLUEPRINT.line, ACCENT]), 0, 'the map reaches the edge of the stage at the start');
  // The largest cells, which hold the tallest bars and the most labels that fit, then the finest
  // cells with the largest radius at the edge of town.
  await stopAt(figure, 'cell', 0);
  await waitSettled(page);
  await labelsFit(page, 'the largest cells');
  await stopAt(figure, 'cell', 'max');
  await stopAt(figure, 'radius', 'max');
  const edge = 'Search point moved: it is now at the edge of town.';
  for (let moves = 0, said; (said = await page.$eval('.sandbox-status strong', el => el.textContent)) !== edge; moves++) {
    assert.ok(moves < GEO.spots.length, `the search point did not reach the edge of town in ${moves} moves: the status last said "${said}"`);
    await page.click('[data-action="move"]');
  }
  await waitSettled(page);
  assert.equal(atEdges(await wholeStage(page), [BLUEPRINT.line, ACCENT]), 0, 'the map reaches the edge of the stage at the finest cells');
  await labelsFit(page, 'the finest cells');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
}, { width: 360, height: 740 }));

test('geo-cells controls have names and the status is announced', () => townPage('border', async (page, figure, model) => {
  assert.equal(await page.$eval('.sandbox-status', el => `${el.getAttribute('aria-live')}|${el.getAttribute('aria-atomic')}`), 'polite|true');
  const read = () => page.evaluate(() => {
    const host = document.querySelector('.sandbox-host');
    return {
      order: [...host.querySelectorAll('.sandbox-controls > *')].map(el => el.dataset.action ?? el.dataset.control ?? el.querySelector('[data-control]')?.dataset.control ?? el.className),
      buttons: [...host.querySelectorAll('button[data-action]')].map(b => `${b.dataset.action}:${b.textContent}`),
      primary: host.querySelector('[data-action="move"]').classList.contains('is-primary'),
      stage: host.querySelector('.sandbox-stage').getAttribute('aria-label'),
      note: host.querySelector('.sandbox-note').textContent,
    };
  });
  const words = await read();
  assert.deepEqual(words.order, ['move', 'reset', 'cell', 'radius', 'neighbours', 'sandbox-tally', 'sandbox-status', 'sandbox-note']);
  assert.deepEqual(words.buttons, ['move:Move the search point', 'reset:Reset']);
  assert.ok(words.primary);
  assert.deepEqual(await townControls(page), townExpected(model));
  assert.equal(await page.$eval('[data-control="neighbours"]', box => box.checked), false, 'the border preset starts with the neighbouring cells off');
  assert.equal(words.stage, `300 places on a 16 km square, cut into 64 cells of 2 km. Each bar's height is the places in its cell, on a scale where full height is ${counted(Math.max(...model.counts()), 'place')}. The cells the search reads are yellow, and a cell holding places it missed is outlined in yellow. The search point is a pin and its radius a circle on the floor. The controls and totals below describe it.`);
  assert.equal(words.note, 'A made-up town of 300 places, 16 km across: most are in the centre and the rest are spread thin. The grid is square so it can be seen; real geohash cells are rectangles whose size depends on latitude.');
  // The cells read are the yellow row, and say so in words.
  const rgb = hex => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
  const swatches = await page.$$eval('.sandbox-tally-row', rows => rows.map(r => [r.children[1].textContent, getComputedStyle(r.querySelector('.sandbox-swatch')).backgroundColor]));
  assert.deepEqual(swatches.filter(([, colour]) => colour === rgb(ACCENT)).map(([text]) => text), ['Cells read: 1 of 64']);
  await stopAt(figure, 'cell', 'max'); model.setCell(GEO.cellStops.at(-1));
  assert.equal(await page.$eval('[data-control="cell"]', i => i.getAttribute('aria-valuetext')), '0.5 km cells');
  assert.match(await page.$eval('.sandbox-stage', el => el.getAttribute('aria-label')), /, cut into 1024 cells of 0\.5 km\. /);
  assert.deepEqual(await shown(page), townSaid(model));
  await page.click('[data-action="reset"]'); model.reset();
  assert.deepEqual(await shown(page), townSaid(model));
  assert.deepEqual(await read(), words, 'reset did not put the controls back');
  assert.deepEqual(await townControls(page), townExpected(model));
}));

// No geo-cells control has a limit, so none goes dead: a control pressed from the keyboard keeps it.
test('geo-cells keeps the keyboard on an enabled control', () => townPage('yelp', async (page, figure, model) => {
  const focused = () => page.evaluate(() => { const el = document.activeElement; return `${el?.dataset.action ?? el?.dataset.control}:${el?.disabled}`; });
  await page.click('[data-action="move"]'); model.moveSpot();
  await page.focus('[data-action="reset"]');
  await page.keyboard.press('Enter'); model.reset();
  assert.equal(await focused(), 'reset:false');
  assert.deepEqual(await shown(page), townSaid(model));
  await page.keyboard.press('Space'); model.reset();
  assert.equal(await focused(), 'reset:false');
  await page.focus('[data-action="move"]');
  for (let i = 0; i < GEO.spots.length + 1; i++) { await page.keyboard.press('Enter'); model.moveSpot(); }
  assert.equal(await focused(), 'move:false');
  assert.deepEqual(await shown(page), townSaid(model));
  await page.focus('[data-control="neighbours"]');
  await page.keyboard.press('Space'); model.setNeighbours(!model.neighbours);
  assert.equal(await focused(), 'neighbours:false');
  assert.deepEqual(await shown(page), townSaid(model));
}));

// ---- the lsm scene, mounted with the presets its registry entries ship ----

import { create as createTree, describe as sayTree, tallyRows as treeRows, LIMITS as LSM } from './template/sandbox/scenes/lsm.model.js';
import { drawn as treeDrawn, steps as treeSteps } from './sandbox-drivers/lsm.mjs';
import * as TREE from './template/sandbox/scenes/lsm.js';

const TREE_ENTRIES = { notes: 'lsm-deep-notes', indexing: 'lsm-database-indexing' };
// The most files there can be on one level, and the most levels.
const FULLEST_TREE = { memtable: LSM.memtableStops[0], compaction: false, writes: LSM.maxWrites };
const DEEPEST_TREE = { memtable: LSM.memtableStops[0], writes: LSM.maxWrites };
const treePreset = name => (typeof name === 'string' ? figureFor('lsm', TREE_ENTRIES[name]).preset : name);
async function treePage(name, run, options) {
  const preset = treePreset(name);
  const server = await startHarness({ figures: [{ scene: 'lsm', preset }] });
  const page = await openPage(browser, server.url, options);
  try {
    await showFigure(page); await waitState(page, 'ready');
    await run(page, (await page.$$('figure[data-sandbox]'))[0], createTree(preset));
    assert.deepEqual(page.problems, []);
  } finally { await page.close(); await server.close(); }
}
const treeSaid = model => ({ ...sayTree(model), tally: treeRows(model).map(r => r.text) });
// The controls as the page shows them, and as the model says they should be.
const treeControls = page => page.evaluate(() => {
  const host = document.querySelector('.sandbox-host'), input = host.querySelector('[data-control="memtable"]'), box = host.querySelector('[data-control="compaction"]');
  return {
    memtable: `${input.labels[0].textContent}|${input.getAttribute('aria-valuetext')}|${input.parentElement.querySelector('output').textContent}`,
    compaction: `${box.type}|${box.labels[0].textContent}|${box.checked}`,
    dead: ['write', 'read'].filter(action => host.querySelector(`[data-action="${action}"]`).disabled),
  };
});
const treeExpected = model => ({
  memtable: `Memtable size|${model.memtable} keys|${model.memtable} keys`,
  compaction: `checkbox|Compaction|${model.compaction}`,
  dead: [model.writes >= LSM.maxWrites && 'write', model.writes === 0 && 'read'].filter(Boolean),
});
const treeNames = page => page.$$eval('.sandbox-stage .lsm-name, .sandbox-stage .lsm-scale', els => els
  .filter(el => !el.classList.contains('is-hidden') && el.style.visibility !== 'hidden').map(el => el.textContent));
const fullOf = model => Math.max(model.memtable, ...model.levels().flat().map(f => f.keys));
const scaleWords = model => `full height: ${counted(fullOf(model), 'key')}`;

// Where a point of the tree lands on the canvas at the home view, worked out here from the scene's
// constants: the camera is orthographic, looks at CENTER from the home yaw and pitch, and frames
// RADIUS above and below the middle.
function treeView(width, height) {
  const { yaw, pitch } = TREE.HOME, px = width / (TREE.RADIUS * 8 / 3);
  const right = [Math.cos(yaw), 0, -Math.sin(yaw)], up = [-Math.sin(pitch) * Math.sin(yaw), Math.cos(pitch), -Math.sin(pitch) * Math.cos(yaw)];
  const toward = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  const dot = (a, b) => a.reduce((sum, v, k) => sum + v * b[k], 0);
  const at = (x, y, z) => { const d = [x - TREE.CENTER[0], y - TREE.CENTER[1], z - TREE.CENTER[2]]; return [width / 2 + px * dot(d, right), height / 2 - px * dot(d, up)]; };
  return { px, at, toward };
}
// Every block as the settled scene stands it, from the model alone: the memtable at the front, then
// each level's files in a row, oldest on the left, thinned when the row is full. Heights share one
// scale, the keys of the fullest file or of the memtable when full. The places the last read
// checked are the accent.
function treeBlocks(model) {
  const full = fullOf(model), checked = new Set((model.lastRead()?.checked ?? []).map(p => p.id ?? 'memtable'));
  const blocks = [{ id: 'memtable', level: -1, x: 0, z: TREE.FRONT, w: TREE.STEP * TREE.FILL, h: model.memtableKeys().length / full * TREE.TALL, accent: checked.has('memtable') }];
  model.levels().forEach((files, level) => {
    const step = Math.min(TREE.STEP, TREE.ROW / files.length);
    files.forEach((f, i) => blocks.push({ id: f.id, level, x: -TREE.ROW / 2 + step * (i + 0.5), z: TREE.rowZ(level), w: step * TREE.FILL, h: f.keys / full * TREE.TALL, accent: checked.has(f.id) }));
  });
  return { blocks, full, outline: { x: 0, z: TREE.FRONT, w: TREE.STEP * TREE.FILL + 2 * TREE.RIM, d: TREE.DEEP + 2 * TREE.RIM, h: model.memtable / full * TREE.TALL } };
}
// Does a block stand between a point and the reader? The slab test for a box, along the line from
// the point toward the camera.
function hides(o, point, toward) {
  let near = 1e-6, far = Infinity;
  for (const [p, d, lo, hi] of [[point[0], toward[0], o.x - o.w / 2, o.x + o.w / 2], [point[1], toward[1], 0, o.h], [point[2], toward[2], o.z - TREE.DEEP / 2, o.z + TREE.DEEP / 2]]) {
    if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return false; continue; }
    const t1 = (lo - p) / d, t2 = (hi - p) / d;
    near = Math.max(near, Math.min(t1, t2)); far = Math.min(far, Math.max(t1, t2));
  }
  return near <= far;
}
// A box's corners on the canvas, and the rectangle round them.
const corners = ({ at }, { x, z, w, h, d = TREE.DEEP }) => [-1, 1].flatMap(a => [-1, 1].flatMap(b => [0, h].map(y => at(x + a * w / 2, y, z + b * d / 2))));
const around = points => ({ left: Math.min(...points.map(p => p[0])), right: Math.max(...points.map(p => p[0])), top: Math.min(...points.map(p => p[1])), bottom: Math.max(...points.map(p => p[1])) });

// Each block's top, sampled at its middle, is the colour the model gives it: the accent for a place
// the last read checked, else the line colour. A top hidden behind a nearer block is not sampled.
// The memtable's outline stands as tall as the keys it flushes at. Returns the tops sampled.
async function treeMatches(page, model, where) {
  const pixels = await wholeStage(page), view = treeView(pixels.width, pixels.height), { blocks, outline } = treeBlocks(model);
  let sampled = 0;
  for (const b of blocks) {
    if (b.h < 0.01) continue;
    const [x, y] = view.at(b.x, b.h, b.z);
    if (blocks.some(o => o !== b && hides(o, [b.x, b.h, b.z], view.toward))) continue;
    sampled++;
    const want = b.accent ? ACCENT : BLUEPRINT.line;
    // A top is drawn unshaded; the shaded front of a block is within 24 of it on every channel, so the tolerance is tight.
    assert.ok(isColour(pixels, Math.round(x), Math.round(y), want, 8), `${where}: the top of ${b.id === 'memtable' ? 'the memtable' : `file ${b.id} on level ${b.level}`} at (${x.toFixed(0)}, ${y.toFixed(0)}) is not ${want}`);
  }
  assert.ok(sampled >= blocks.filter(b => b.h >= 0.01).length / 2, `${where}: only ${sampled} of ${blocks.length} tops could be sampled`);
  // The outline's front edges, a line one pixel wide, are lit up both uprights to its height and
  // along its top: a shorter outline leaves the uprights dark near the top, and a taller one leaves
  // the middle of the top edge on its empty front. A point with a file behind it is not counted.
  const behind = blocks.filter(b => b.id !== 'memtable').map(b => around(corners(view, b)));
  const lit = ([x, y]) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (pixels.rgba[((Math.round(y) + dy) * pixels.width + Math.round(x) + dx) * 4] >= 120) return true; return false; };
  const edge = (a, y) => view.at(outline.x + a * outline.w / 2, y, outline.z + outline.d / 2);
  const on = [-1, 1].flatMap(a => [0.6, 0.75, 0.9].map(f => edge(a, f * outline.h))).concat([-0.3, 0, 0.3].map(a => edge(a, outline.h)));
  const seen = on.filter(point => !behind.some(b => inBox(b, point[0] + 4, point[1]) || inBox(b, point[0] - 4, point[1])));
  assert.ok(seen.length >= 3, `${where}: files hide the memtable's outline (${seen.length} points to check)`);
  assert.ok(seen.every(lit), `${where}: the memtable's outline is not ${outline.h.toFixed(2)} high`);
  return sampled;
}

// The labels on the stage a reader can see, each with its box on the canvas. One marked hidden
// must not show.
async function treeLabels(page) {
  const labels = await page.$$eval('.sandbox-stage .lsm-name, .sandbox-stage .lsm-scale', els => {
    const c = document.querySelector('.sandbox-stage canvas').getBoundingClientRect();
    return els.filter(el => el.style.visibility !== 'hidden').map(el => {
      const r = el.getBoundingClientRect();
      return { text: el.textContent, hidden: el.classList.contains('is-hidden'), opacity: getComputedStyle(el).opacity,
        left: r.left - c.left, right: r.right - c.left, top: r.top - c.top, bottom: r.bottom - c.top };
    });
  });
  for (const l of labels) assert.ok(!l.hidden || l.opacity === '0', `"${l.text}" is marked hidden but shows, at opacity ${l.opacity}`);
  return labels.filter(l => !l.hidden).map(({ hidden, opacity, ...box }) => box);
}
const meets = (a, k) => a.left < k.right && k.left < a.right && a.top < k.bottom && k.top < a.bottom;
// No label lies on a block or the memtable's outline, and each sits beside what it names: "Memtable"
// level with the middle of the outline just to one side of it, or just in front; "Level n" level
// with its row's floor just past one end of the row; the scale's words name the full height, and
// it sits just above the top of a post at a corner of the rows (inward, centred or outward), which
// no other label lies on. The post itself is not looked for on the canvas.
async function treeLabelsBeside(page, model, where) {
  const [width, height] = await page.$eval('.sandbox-stage canvas', c => [c.getBoundingClientRect().width, c.getBoundingClientRect().height]);
  const view = treeView(width, height), { blocks, outline } = treeBlocks(model);
  const marks = [...blocks.filter(b => b.h > 0).map(b => around(corners(view, b))), around(corners(view, outline))];
  const labels = await treeLabels(page);
  const back = TREE.rowZ(Math.max(model.levels().length, 1) - 1) - TREE.LANE / 2, edge = TREE.ROW / 2 + TREE.END, front = TREE.FRONT + TREE.DEEP / 2 + TREE.RIM;
  const posts = [[-edge, back], [edge, back], [-edge, front], [edge, front]].map(([x, z]) => [view.at(x, TREE.TALL, z), view.at(x, 0, z)]);
  for (const l of labels.filter(l => /^full height/.test(l.text))) {
    const ew = (l.right - l.left) / 2, eh = (l.bottom - l.top) / 2, x = l.left + ew, y = l.top + eh;
    const post = posts.find(([[px, py]]) => Math.abs(y - (py - eh - 3)) <= 2 && [-1, 0, 1].some(k => Math.abs(x - (px + k * (ew + 2))) <= 2));
    assert.ok(post, `${where}: "${l.text}" is not just above the top of a post`);
    const [[px, top], [, foot]] = post;
    for (const o of labels.filter(o => o !== l)) {
      assert.ok(!(o.left < px && px < o.right && o.top < foot && top < o.bottom), `${where}: "${o.text}" lies on the scale's post`);
    }
  }
  for (const l of labels) {
    assert.ok(!marks.some(m => meets(l, m)), `${where}: "${l.text}" lies on a block or the outline`);
    const mid = (l.top + l.bottom) / 2, beside = (box, gap = 10) => (l.right <= box.left && box.left - l.right <= gap) || (l.left >= box.right && l.left - box.right <= gap);
    if (l.text === 'Memtable') {
      const box = around(corners(view, outline));
      const level = Math.abs(mid - (box.top + box.bottom) / 2) <= 2 && beside(box);
      const front = l.top >= box.bottom && l.top - box.bottom <= 10 && Math.abs((l.left + l.right) / 2 - (box.left + box.right) / 2) <= 2;
      assert.ok(level || front, `${where}: "Memtable" is not beside the memtable`);
    } else if (/^Level \d+$/.test(l.text)) {
      const z = TREE.rowZ(Number(l.text.slice(6))), ends = [-1, 1].map(s => [-1, 1].map(b => view.at(s * (TREE.ROW / 2 + TREE.END), 0, z + b * TREE.LANE / 2)));
      assert.ok(ends.some(end => Math.abs(mid - (end[0][1] + end[1][1]) / 2) <= 2 && beside(around(end))), `${where}: "${l.text}" is not beside an end of its row`);
    } else {
      assert.equal(l.text, scaleWords(model), where);
    }
  }
  labels.forEach((a, i) => labels.slice(i + 1).forEach(b => assert.ok(!meets(a, b), `${where}: "${a.text}" overlaps "${b.text}"`)));
  return labels.map(l => l.text);
}

for (const name of Object.keys(TREE_ENTRIES)) {
  test(`lsm mounts, is drawn, matches the model and stops moving (${TREE_ENTRIES[name]})`, () => treePage(name, async (page, figure, model) => {
    await page.$eval('.sandbox-stage', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await waitSettled(page);
    assert.deepEqual(await shown(page), treeSaid(model));
    assert.deepEqual(await treeControls(page), treeExpected(model));
    assert.equal(notDrawn(await stagePixels(page), treeDrawn(treePreset(name))), null);
    await treeMatches(page, model, 'at the start');
    // At 1,200 px every name has room: the scale, the memtable and each level.
    assert.deepEqual(sorted(await treeLabelsBeside(page, model, 'at the start')), sorted([scaleWords(model), 'Memtable', ...model.levels().map((_, l) => `Level ${l}`)]));
    await labelsFit(page, 'at the start');
    const before = await page.evaluate(() => window.__frames);
    await new Promise(r => setTimeout(r, 600));
    assert.equal(await page.evaluate(() => window.__frames), before, 'frames were drawn with nothing to do');
  }, { ...WHOLE, before: countFrames }));
}

test('each lsm control changes the model and the status', () => treePage('notes', async (page, figure, model) => {
  let last = await shown(page);
  const check = async (act, change, where) => {
    await act(); change();
    const now = await shown(page);
    assert.deepEqual(now, treeSaid(model), where);
    assert.notDeepEqual(now, last, `${where}: the status did not change`);
    assert.deepEqual(await treeControls(page), treeExpected(model), where);
    last = now;
  };
  const drawnAs = async where => {
    await page.$eval('.sandbox-stage', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await waitSettled(page);
    await treeMatches(page, model, where);
  };
  // A write that flushes, then one that also merges: the blocks end where the model puts them.
  // With motion on, the flushed file moves to its place over many frames before it stops.
  await page.$eval('.sandbox-stage', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  let took;
  await check(async () => { took = await settlesWithin(page, () => page.click('[data-action="write"]'), 2); }, () => model.write(), 'write 1');
  assert.ok(model.last.flushed > 0, 'the first write flushed nothing');
  assert.ok(took.frames > JUMP_FRAMES, `the flush jumped instead of moving: ${took.frames} frames`);
  await drawnAs('after a flush');
  while (!model.last.merged) await check(() => page.click('[data-action="write"]'), () => model.write(), `write to ${model.writes + LSM.batch}`);
  await drawnAs('after a merge');
  await check(() => page.click('[data-action="read"]'), () => model.read(), 'read');
  await drawnAs('after a read');
  for (const [i, n] of LSM.memtableStops.entries()) await check(() => stopAt(figure, 'memtable', i), () => model.setMemtable(n), `memtable ${n}`);
  await drawnAs('at the largest memtable');
  await check(() => setSwitch(figure, 'compaction', false), () => model.setCompaction(false), 'compaction off');
  await drawnAs('with compaction off');
  await check(() => setSwitch(figure, 'compaction', true), () => model.setCompaction(true), 'compaction on');
  await check(() => page.click('[data-action="reset"]'), () => model.reset(), 'reset');
  await drawnAs('after reset');
  assert.deepEqual(await treeNames(page), [scaleWords(model), 'Memtable', ...model.levels().map((_, l) => `Level ${l}`)], 'the names after reset');
}, WHOLE));

test('Write goes dead at 400 writes and the focus moves to Reset', () => treePage('indexing', async (page, figure, model) => {
  await page.focus('[data-action="write"]');
  while (model.writes < LSM.maxWrites) {
    assert.deepEqual((await treeControls(page)).dead, [], `at ${model.writes}`);
    await page.keyboard.press('Enter'); model.write();
    assert.deepEqual(await shown(page), treeSaid(model), `at ${model.writes}`);
  }
  assert.equal(model.write(), null, 'the model takes no write past its limit');
  assert.deepEqual((await treeControls(page)).dead, ['write']);
  // The pressed button went dead, so the keyboard is kept nearby, on Reset.
  assert.equal(await page.evaluate(() => `${document.activeElement?.dataset.action}:${document.activeElement?.disabled}`), 'reset:false');
  await page.keyboard.press('Enter'); model.reset();
  assert.deepEqual(await treeControls(page), treeExpected(model));
  assert.deepEqual(await shown(page), treeSaid(model));
  // Read is pressed from the keyboard and keeps it.
  await page.focus('[data-action="read"]');
  await page.keyboard.press('Enter'); model.read();
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.action), 'read');
  assert.deepEqual(await shown(page), treeSaid(model));
}));

test('a read marks the places it checked', () => treePage('indexing', async (page, figure, model) => {
  await page.$eval('.sandbox-stage', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await waitSettled(page);
  const accent = async () => countColours(await wholeStage(page), [ACCENT])[0];
  assert.equal(await accent(), 0, 'accent on the stage before any read');
  await page.click('[data-action="read"]'); model.read();
  await waitSettled(page);
  const { checked } = model.lastRead();
  assert.ok(checked.length > 1, 'the first read is answered from the memtable, so it shows no file');
  // The status names how many places, and so does the stage: those tops, and only those, are the accent.
  assert.match((await shown(page)).strong, new RegExp(`after checking ${checked.length} places, the memtable and ${counted(checked.length - 1, 'file')}\\.$`));
  await treeMatches(page, model, 'after a read');
  assert.ok(await accent() >= 200 * checked.length, `${await accent()} accent pixels for ${checked.length} places`);
  // A write may merge the files away, so it clears the mark.
  await page.click('[data-action="write"]'); model.write();
  await waitSettled(page);
  await treeMatches(page, model, 'after a write');
  assert.equal(await accent(), 0, 'the read is still marked after a write');
}, WHOLE));

test('the fullest tree (memtable 4, compaction off, 400 writes) mounts and settles', () => treePage(FULLEST_TREE, async (page, figure, model) => {
  await page.$eval('.sandbox-stage', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await waitSettled(page);
  assert.deepEqual(await shown(page), treeSaid(model));
  assert.ok(model.levels()[0].length > 90, `${model.levels()[0].length} files on level 0`);
  const pixels = await wholeStage(page);
  assert.equal(notDrawn(pixels, treeDrawn(FULLEST_TREE)), null);
  assert.equal(atEdges(pixels, [BLUEPRINT.line, ACCENT]), 0, 'a block reaches the edge of the stage');
  await labelsFit(page, 'the fullest tree');
  await treeLabelsBeside(page, model, 'the fullest tree');
  assert.deepEqual((await treeControls(page)).dead, ['write']);
  // A read checks a run of thin files: each one checked is the accent, its unchecked neighbours are not.
  await settlesWithin(page, () => page.click('[data-action="read"]'), 2);
  model.read();
  assert.ok(model.lastRead().checked.length > 3, 'the read checked too few files to tell them apart');
  assert.equal(await treeMatches(page, model, 'the fullest tree after a read'), treeBlocks(model).blocks.length, 'every top was sampled');
  await settlesWithin(page, () => setSwitch(figure, 'compaction', true), 2);
  model.setCompaction(true);
  await settlesWithin(page, () => stopAt(figure, 'memtable', 'max'), 2);
  model.setMemtable(LSM.memtableStops.at(-1));
  assert.deepEqual(await shown(page), treeSaid(model));
  await treeMatches(page, model, 'back to the fewest files');
}, WHOLE));

test('fast repeated input on lsm ends on the model\'s state and settles within two seconds, at once under reduced motion', () => treePage('notes', async (page, figure, model) => {
  await settlesWithin(page, () => page.evaluate(() => {
    const slide = index => {
      const input = document.querySelector('[data-control="memtable"]');
      input.value = String(index); input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const press = action => document.querySelector(`[data-action="${action}"]`).click();
    const flip = () => document.querySelector('[data-control="compaction"]').click();
    for (let i = 0; i < 4; i++) press('write');
    press('read'); slide(0); press('write'); flip(); press('read'); slide(2); press('write'); flip(); slide(1); press('read');
  }), 2);
  for (let i = 0; i < 4; i++) model.write();
  model.read(); model.setMemtable(4); model.write(); model.setCompaction(false); model.read();
  model.setMemtable(16); model.write(); model.setCompaction(true); model.setMemtable(8); model.read();
  assert.deepEqual(await shown(page), treeSaid(model));
  assert.deepEqual(await treeControls(page), treeExpected(model));
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await jumps(page, () => page.click('[data-action="write"]'));
  model.write();
  assert.deepEqual(await shown(page), treeSaid(model));
  await jumps(page, () => page.click('[data-action="read"]'));
  model.read();
  assert.deepEqual(await shown(page), treeSaid(model));
  await jumps(page, () => stopAt(figure, 'memtable', 0));
  model.setMemtable(4);
  assert.deepEqual(await shown(page), treeSaid(model));
  await jumps(page, () => setSwitch(figure, 'compaction', false));
  model.setCompaction(false);
  assert.deepEqual(await shown(page), treeSaid(model));
}));

// The tree is the thing the view turns about, so no turn or tilt can carry it off the stage. The
// deepest tree has a row on every level there can be.
for (const width of [1200, 360]) {
  test(`the lsm rows stay in view from every side and at both ends of the tilt (${width} px)`, () => treePage(DEEPEST_TREE, async (page, figure, model) => {
    assert.equal(model.levels().length, 4, 'the deepest tree has four levels');
    // The stage is read without the keyboard on it: its focus ring is the accent, at the edge.
    const inView = async when => {
      await page.$eval('.sandbox-stage', el => { el.blur(); el.scrollIntoView({ block: 'center', behavior: 'instant' }); });
      await waitSettled(page);
      const pixels = await wholeStage(page);
      assert.equal(notDrawn(pixels, treeDrawn(DEEPEST_TREE)), null, when);
      assert.equal(atEdges(pixels, [BLUEPRINT.line, ACCENT]), 0, `${when}: the tree reaches the edge of the stage`);
      await labelsFit(page, when);
    };
    const press = async (key, times) => {
      await page.focus('.sandbox-stage');
      for (let i = 0; i < times; i++) await page.keyboard.press(key);
    };
    await inView('at home');
    for (let turn = 1; turn <= 4; turn++) {
      await press('ArrowLeft', 16);
      await inView(`after ${turn} quarter turns`);
    }
    for (const [key, name] of [['ArrowUp', 'the lowest tilt'], ['ArrowDown', 'the steepest tilt']]) {
      await press(key, 20);
      await inView(`at ${name}`);
    }
    await press('Home', 1);
    await inView('home again');
  }, { width, height: 1000 }));
}

// A label goes beside what it names and never on a block, whatever the width; where it has no room
// it is dropped, and the drawing stays.
for (const [width, height] of [[1200, 1000], [520, 900], [390, 844]]) {
  test(`the lsm labels sit beside what they name and never on a block (${width} px)`, async () => {
    for (const name of [...Object.keys(TREE_ENTRIES), DEEPEST_TREE, FULLEST_TREE]) {
      await treePage(name, async (page, figure, model) => {
        const where = typeof name === 'string' ? TREE_ENTRIES[name] : JSON.stringify(name);
        await page.$eval('.sandbox-stage', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await waitSettled(page);
        const names = await treeLabelsBeside(page, model, where);
        assert.ok(names.includes('Memtable') && names.includes('Level 0'), `${where}: the memtable and level 0 are not named: ${names}`);
        await labelsFit(page, where);
        if (model.writes < LSM.maxWrites) {
          await page.click('[data-action="write"]'); model.write();
          await waitSettled(page);
          await treeLabelsBeside(page, model, `${where} after a write`);
        }
      }, { width, height });
    }
  });
}

// What the built-site check does to each lsm figure leaves the stage drawn at every step, on a wide
// stage and on one as narrow as a 390 px phone gives it.
for (const width of [1200, 330]) {
  test(`every lsm driver step leaves the stage drawn (${width} px)`, async () => {
    for (const name of Object.keys(TREE_ENTRIES)) {
      await treePage(name, async (page, figure) => {
        const check = async when => {
          await page.$eval('.sandbox-stage', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
          await waitSettled(page);
          assert.equal(notDrawn(await stagePixels(page), treeDrawn(treePreset(name))), null, `${TREE_ENTRIES[name]} ${when}`);
        };
        await check('at the start');
        for (const { name: step, act } of treeSteps) {
          await act(figure, page, treePreset(name));
          await check(`after ${step}`);
        }
      }, { width, height: 1000 });
    }
  });
}

test('lsm fits a 360 px phone', () => treePage('notes', async (page, figure, model) => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const ratio = await page.$eval('.sandbox-stage', el => { const r = el.getBoundingClientRect(); return r.width / r.height; });
  assert.ok(Math.abs(ratio - 4 / 3) < 0.02);
  await waitSettled(page);
  await labelsFit(page, 'at the start');
  assert.equal(atEdges(await wholeStage(page), [BLUEPRINT.line, ACCENT]), 0, 'the tree reaches the edge of the stage at the start');
  // The deepest tree there can be, then the most files on one level.
  await stopAt(figure, 'memtable', 0);
  for (let writes = 0; !(await page.$eval('[data-action="write"]', b => b.disabled)); writes++) {
    assert.ok(writes < LSM.maxWrites / LSM.batch, `Write was still enabled after ${writes} presses: the status last said "${await page.$eval('.sandbox-status strong', el => el.textContent)}"`);
    await page.click('[data-action="write"]');
  }
  for (const on of [true, false]) {
    await setSwitch(figure, 'compaction', on);
    await waitSettled(page);
    assert.equal(atEdges(await wholeStage(page), [BLUEPRINT.line, ACCENT]), 0, `the tree reaches the edge of the stage with compaction ${on ? 'on' : 'off'}`);
    await labelsFit(page, `400 writes, compaction ${on ? 'on' : 'off'}`);
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
}, { width: 360, height: 740 }));

test('lsm controls have names and the status is announced', () => treePage('notes', async (page, figure, model) => {
  assert.equal(await page.$eval('.sandbox-status', el => `${el.getAttribute('aria-live')}|${el.getAttribute('aria-atomic')}`), 'polite|true');
  const read = () => page.evaluate(() => {
    const host = document.querySelector('.sandbox-host');
    return {
      order: [...host.querySelectorAll('.sandbox-controls > *')].map(el => el.dataset.action ?? el.dataset.control ?? el.querySelector('[data-control]')?.dataset.control ?? el.className),
      buttons: [...host.querySelectorAll('button[data-action]')].map(b => `${b.dataset.action}:${b.textContent}`),
      primary: [...host.querySelectorAll('button.is-primary')].map(b => b.dataset.action),
      stage: host.querySelector('.sandbox-stage').getAttribute('aria-label'),
      note: host.querySelector('.sandbox-note').textContent,
    };
  });
  const words = await read();
  assert.deepEqual(words.order, ['write', 'read', 'reset', 'memtable', 'compaction', 'sandbox-tally', 'sandbox-status', 'sandbox-note']);
  assert.deepEqual(words.buttons, ['write:Write 20 keys', 'read:Read a key', 'reset:Reset']);
  assert.deepEqual(words.primary, ['write']);
  assert.deepEqual(await treeControls(page), treeExpected(model));
  assert.equal(words.stage, 'An LSM tree. At the front, the memtable: a block as tall as the 2 keys it holds, inside an outline as tall as the 8 keys it flushes at. Behind it, one row of files per level, level 0 nearest, newest on the right: 3 files on level 0 and 1 on level 1. Each block\'s height is the keys it holds, on a scale where full height is 26 keys. The places the last read checked are yellow. The controls and totals below describe it.');
  assert.equal(words.note, 'Writes pick from 60 made-up keys, so some overwrite others. Real engines keep a write-ahead log and use Bloom filters to skip most files; neither is drawn.');
  // No read yet, so no row is the accent; after one, the rows it checked are, and say so in words.
  const rgb = hex => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
  const yellow = () => page.$$eval('.sandbox-tally-row', (rows, accent) => rows.filter(r => getComputedStyle(r.querySelector('.sandbox-swatch')).backgroundColor === accent).map(r => r.children[1].textContent), rgb(ACCENT));
  assert.deepEqual(await yellow(), []);
  await page.click('[data-action="read"]'); model.read();
  assert.deepEqual(await yellow(), treeRows(model).filter(r => r.color === ACCENT).map(r => r.text));
  assert.deepEqual(await shown(page), treeSaid(model));
  await stopAt(figure, 'memtable', 0); model.setMemtable(4);
  assert.equal(await page.$eval('[data-control="memtable"]', i => i.getAttribute('aria-valuetext')), '4 keys');
  assert.match(await page.$eval('.sandbox-stage', el => el.getAttribute('aria-label')), /inside an outline as tall as the 4 keys it flushes at\. /);
  await page.click('[data-action="reset"]'); model.reset();
  assert.deepEqual(await shown(page), treeSaid(model));
  assert.deepEqual(await read(), words, 'reset did not put the controls back');
  assert.deepEqual(await treeControls(page), treeExpected(model));
}));

// ---- two different scenes on one page ----

test('two different scenes on one page each mount, answer their own controls and dispose alone', async () => {
  const server = await startHarness({ figures: [{ scene: 'geo-cells', preset: {} }, { scene: 'lsm', preset: {} }] });
  const page = await openPage(browser, server.url, WHOLE);
  try {
    for (const i of [0, 1]) { await showFigure(page, i); await waitState(page, 'ready', i); }
    const [geo, lsm] = await page.$$('figure[data-sandbox]');
    const town = createTown({}), tree = createTree({});
    const status = figure => figure.$eval('.sandbox-status', el => el.textContent);
    const statuses = async () => [await status(geo), await status(lsm)];
    const words = async model => { const { strong, rest } = model === town ? sayTown(model) : sayTree(model); return [strong, rest].filter(Boolean).join(' '); };
    assert.deepEqual(await statuses(), [await words(town), await words(tree)]);
    const ids = await page.$$eval('[id]', els => els.map(el => el.id));
    assert.equal(new Set(ids).size, ids.length, 'two figures share an id');
    // A control of one changes only that figure's status.
    await (await lsm.$('[data-action="write"]')).click(); tree.write();
    assert.deepEqual(await statuses(), [await words(town), await words(tree)], 'after the lsm write');
    await (await geo.$('[data-action="move"]')).click(); town.moveSpot();
    assert.deepEqual(await statuses(), [await words(town), await words(tree)], 'after the geo-cells move');
    await setSwitch(lsm, 'compaction', false); tree.setCompaction(false);
    assert.deepEqual(await statuses(), [await words(town), await words(tree)], 'after the lsm switch');
    // Back to its diagram, the lsm figure leaves the other one drawn and working.
    await (await lsm.$('.sandbox-toggle')).click();
    assert.equal(await lsm.$eval('.sandbox-host', host => host.hidden), true);
    await showFigure(page, 0); await waitSettled(page, 0);
    assert.equal(notDrawn(await stagePixels(page, 0), townDrawn({})), null, 'geo-cells is not drawn with lsm showing its diagram');
    await (await geo.$('[data-action="move"]')).click(); town.moveSpot();
    assert.equal(await status(geo), await words(town));
    // When one figure's context is lost it is disposed and falls back alone.
    await (await lsm.$('.sandbox-toggle')).click();
    await lsm.$eval('.sandbox-stage canvas', c => c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
    await waitState(page, 'failed', 1);
    assert.equal(await lsm.$('.sandbox-host, .sandbox-stage'), null, 'the lost figure kept its stage');
    assert.equal(await state(page, 0), 'ready');
    await showFigure(page, 0); await waitSettled(page, 0);
    assert.equal(notDrawn(await stagePixels(page, 0), townDrawn({})), null, 'geo-cells is not drawn after the lsm figure was disposed');
    await (await geo.$('[data-action="move"]')).click(); town.moveSpot();
    assert.equal(await status(geo), await words(town));
    assert.deepEqual(page.problems, []);
  } finally { await page.close(); await server.close(); }
});

// ---- the page checks and the network ------------------------------------------

import { stubFonts, listen } from './sandbox-browser.mjs';

test('a page check answers the font host itself, and still reports a local file that is missing', async () => {
  const FONT = 'https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;600&display=swap';
  const server = await listen(pathname => pathname === '/' ? { type: 'text/html; charset=utf-8',
    body: `<!doctype html><title>t</title><link href="${FONT}" rel="stylesheet"><link href="missing.css" rel="stylesheet"><p>text</p>` } : null);
  const answers = [];
  const page = await openPage(browser, server.url, { before: async p => {
    await stubFonts(p);
    p.on('response', r => answers.push([r.url(), r.status(), r.headers()['x-sandbox-stub'] ?? null]));
  } });
  try {
    assert.deepEqual(answers.find(([url]) => url === FONT), [FONT, 200, 'font'], 'the font stylesheet came from the network');
    assert.equal(page.problems.length, 1, `problems: ${JSON.stringify(page.problems)}`);
    assert.match(page.problems[0], /404/);
  } finally { await page.close(); await server.close(); }
});
