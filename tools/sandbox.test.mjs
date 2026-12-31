import test from 'node:test';
import assert from 'node:assert/strict';
import { createRing, ringFrom, hash32, positionOf, describe, tallyRows, percentages,
  LIMITS, VNODE_STOPS, COLORS, KEY_SEED } from './template/sandbox/scenes/hash-ring.model.js';
import { chooseSeed, calibrate, removalCounts } from './calibrate-hash-ring.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const two = () => ringFrom({
  servers: [{ id: 'DB1', positions: [10, 60] }, { id: 'DB2', positions: [30, 80] }],
  keys: [[5, 1], [20, 3], [50, 5], [70, 2], [90, 4]].map(([pos, hash], i) => ({ id: `k${i}`, pos, hash })),
});

test('a key belongs to the first virtual node at or after it, wrapping past the end', () => {
  const ring = two();
  assert.equal(ring.ownerOf(10).pos, 10);
  assert.equal(ring.ownerOf(10.01).pos, 30);
  assert.equal(ring.ownerOf(90).pos, 10);
  assert.deepEqual([...ring.counts()], [['DB1', 3], ['DB2', 2]]);
  assert.deepEqual([...ring.assignment()].map(([id, a]) => [id, a.vnode.pos, a.slot]),
    [['k0', 10, 0], ['k1', 30, 0], ['k2', 60, 0], ['k3', 80, 0], ['k4', 10, 1]]);
});

test('shares come from arc lengths and sum to 1', () => {
  const ring = two();
  near(ring.shares().get('DB1'), 0.6);
  near(ring.shares().get('DB2'), 0.4);
  near(ring.spread(), 20);
  near([...createRing().shares().values()].reduce((a, b) => a + b, 0), 1);
});

test('removing a database moves only its keys, and modulo hashing is counted on the same keys', () => {
  const ring = two();
  const report = ring.removeServer('DB2');
  assert.deepEqual({ ...report, transfers: [...report.transfers] },
    { kind: 'remove', serverId: 'DB2', total: 5, moved: 2, movedModulo: 3, transfers: [['DB1', 2]] });
  assert.equal(ring.last, report);
  for (const id of ['DB1', 'DB2', 'DB3']) {
    const hashed = createRing();
    const held = hashed.counts().get(id);
    assert.equal(hashed.removeServer(id).moved, held);
  }
});

test('adding a database only pulls keys onto the new database', () => {
  const ring = createRing();
  const before = new Map([...ring.assignment()].map(([id, a]) => [id, a.vnode.serverId]));
  const report = ring.addServer();
  assert.equal(report.serverId, 'DB4');
  const changed = [...ring.assignment()].filter(([id, a]) => a.vnode.serverId !== before.get(id));
  assert.ok(changed.every(([, a]) => a.vnode.serverId === 'DB4'));
  assert.equal(report.moved, changed.length);
  assert.equal([...report.transfers.values()].reduce((a, b) => a + b, 0), report.moved);
  assert.equal(ring.servers.at(-1).color, COLORS[3]);
});

test('the lowest free database name is reused', () => {
  const ring = createRing();
  ring.removeServer('DB2');
  assert.equal(ring.addServer().serverId, 'DB2');
});

test('limits hold and are reported as null, not thrown', () => {
  const ring = createRing();
  while (ring.servers.length < LIMITS.maxServers) assert.ok(ring.addServer());
  assert.equal(ring.addServer(), null);
  while (ring.keys.length < LIMITS.maxKeys) assert.equal(ring.addKeys().added, LIMITS.keyBatch);
  assert.equal(ring.addKeys(), null);
  while (ring.servers.length > LIMITS.minServers) assert.ok(ring.removeServer(ring.servers[0].id));
  assert.equal(ring.removeServer(ring.servers[0].id), null);
  assert.equal(ring.removeServer('DB9'), null);
  assert.throws(() => ring.setVirtualNodes(5), RangeError);
});

test('positions are hashed, named DBn-vnK, deterministic and inside the ring', () => {
  const a = createRing(), b = createRing();
  assert.deepEqual(a.servers, b.servers);
  assert.deepEqual(a.keys, b.keys);
  assert.equal(a.servers[0].positions[0], positionOf('DB1-vn1'));
  assert.equal(a.keys[0].hash, hash32(`${KEY_SEED}0`));
  for (const stop of VNODE_STOPS) {
    const report = a.setVirtualNodes(stop);
    assert.equal(report.virtualNodes, stop);
    assert.ok(a.servers.every(s => s.positions.length === stop));
    assert.ok(a.vnodes().every(v => v.pos >= 0 && v.pos < 100 && Math.abs(v.pos * 100 - Math.round(v.pos * 100)) < 1e-6));
  }
});

test('changing virtual nodes reports the spread before and after', () => {
  const ring = createRing();
  const previous = ring.spread();
  const report = ring.setVirtualNodes(8);
  near(report.previousSpread, previous);
  near(report.spread, ring.spread());
});

test('every change raises the version, and reset restores the start', () => {
  const ring = createRing({ servers: 4 });
  const fresh = JSON.stringify([ring.servers, ring.keys, ring.virtualNodes]);
  let version = ring.version;
  for (const change of [() => ring.addServer(), () => ring.removeServer('DB1'), () => ring.addKeys(),
    () => ring.setVirtualNodes(16), () => ring.reset()]) {
    change();
    assert.ok(ring.version > version);
    version = ring.version;
  }
  assert.equal(JSON.stringify([ring.servers, ring.keys, ring.virtualNodes]), fresh);
  assert.equal(ring.last.kind, 'reset');
});

test('sentences are built from the report', () => {
  const ring = two();
  assert.deepEqual(describe(ring), { strong: '5 keys on 2 databases.', rest: 'Remove a database and watch which stacks move.' });
  assert.deepEqual(tallyRows(ring).map(r => [r.text, r.color]),
    [['DB1 owns 60% of the ring, holds 3', COLORS[0]], ['DB2 owns 40% of the ring, holds 2', COLORS[1]]]);
  near(tallyRows(ring)[1].fraction, 2 / 3);
  ring.removeServer('DB2');
  assert.deepEqual(describe(ring), { strong: 'Removing DB2 moved 2 of 5 keys.',
    rest: "With hash mod N, the same change would have moved 3 of 5. DB2's keys went to DB1 (2)." });
  assert.equal(describe(ringFrom({ servers: [{ id: 'DB1', positions: [10] }], keys: [] })).strong, '0 keys on 1 database.');
  const hashed = createRing();
  hashed.addKeys();
  assert.deepEqual(describe(hashed), { strong: '10 more keys, 40 in all.',
    rest: 'Each one walked clockwise to the first virtual node after its position.' });
  // Shares before 34.55, 43.7, 21.75 (shown 34, 44, 22) and after 40.63, 43.5, 15.87 (shown 41, 43, 16).
  hashed.setVirtualNodes(1);
  assert.deepEqual(describe(hashed), { strong: '1 virtual node per database.',
    rest: 'Shares now run from 16% to 43%, a spread of 27 points. Before, the spread was 22 points.' });
  const added = hashed.addServer();
  assert.match(describe(hashed).strong, new RegExp(`^Adding DB4 moved ${added.moved} of 40 keys\\.$`));
  assert.match(describe(hashed).rest, added.moved ? /DB4 took keys from DB\d \(\d+\)/ : /DB4 took no keys\.$/);
});

test('a ring outside the limits, or between virtual-node stops, is refused', () => {
  for (const preset of [{ servers: 0 }, { servers: 7 }, { servers: 9, virtualNodes: 5 }, { servers: 2.5 }, { servers: '3' },
    { virtualNodes: 5 }, { virtualNodes: 0 }, { virtualNodes: 128 }]) {
    assert.throws(() => createRing(preset), RangeError, JSON.stringify(preset));
  }
  for (let servers = LIMITS.minServers; servers <= LIMITS.maxServers; servers++) {
    for (const virtualNodes of VNODE_STOPS) assert.equal(createRing({ servers, virtualNodes }).vnodes().length, servers * virtualNodes);
  }
});

test('shown percentages are whole and sum to 100, the largest remainders taking what is left', () => {
  assert.deepEqual(percentages([0.3546, 0.4402, 0.2052]), [35, 44, 21]);
  assert.deepEqual(percentages([1 / 3, 1 / 3, 1 / 3]), [34, 33, 33]);
  assert.deepEqual(percentages([0.6, 0.4]), [60, 40]);
  assert.deepEqual(percentages([1]), [100]);
});

test('every number the reader sees agrees with the others, at every size and stop', () => {
  const sentence = /^Shares now run from (\d+)% to (\d+)%, a spread of (\d+) (points?)\. Before, the spread was (\d+) (points?)\.$/;
  const tally = ring => tallyRows(ring).map(row => Number(row.text.match(/ owns (\d+)% of the ring/)[1]));
  const sum = values => values.reduce((a, b) => a + b, 0);
  const word = n => (n === 1 ? 'point' : 'points');
  for (let servers = LIMITS.minServers; servers <= LIMITS.maxServers; servers++) {
    for (const from of VNODE_STOPS) {
      const before = tally(createRing({ servers, virtualNodes: from }));
      assert.equal(sum(before), 100, `${servers} databases at ${from}: ${before}`);
      for (const to of VNODE_STOPS) {
        const ring = createRing({ servers, virtualNodes: from });
        ring.setVirtualNodes(to);
        const now = tally(ring), where = `${servers} databases, ${from} to ${to}`;
        assert.equal(sum(now), 100, `${where}: ${now}`);
        const [, low, high, spread, unit, previous, previousUnit] = describe(ring).rest.match(sentence) ?? assert.fail(`${where}: ${describe(ring).rest}`);
        assert.deepEqual([Number(low), Number(high)], [Math.min(...now), Math.max(...now)], where);
        assert.equal(Number(spread), high - low, where);
        assert.equal(Number(previous), Math.max(...before) - Math.min(...before), where);
        assert.equal(unit, word(Number(spread)), where);
        assert.equal(previousUnit, word(Number(previous)), where);
      }
    }
  }
  // No preset reaches a spread of exactly 1, so check the singular on a ring built for it.
  const even = ringFrom({ servers: [{ id: 'DB1', positions: [10] }, { id: 'DB2', positions: [60] }], keys: [] });
  even.last = { kind: 'vnodes', virtualNodes: 1, previousShares: [0.334, 0.333, 0.333] };
  assert.equal(describe(even).rest, 'Shares now run from 50% to 50%, a spread of 0 points. Before, the spread was 1 point.');
});

test('the starting key set is typical, not flattering', () => {
  assert.equal(KEY_SEED, chooseSeed());
});

test('the noun runs through every ring sentence, with correct singulars', () => {
  for (const [noun, one, many, prefix] of [['node', 'node', 'nodes', 'N'], ['server', 'server', 'servers', 'S']]) {
    const sentences = ring => [...Object.values(describe(ring)), ...tallyRows(ring).map(r => r.text)].join(' | ');
    const single = createRing({ servers: 1, virtualNodes: 2, noun }), pair = createRing({ servers: 2, virtualNodes: 2, noun });
    assert.equal(describe(single).strong, `30 keys on 1 ${one}.`);
    assert.equal(describe(pair).strong, `30 keys on 2 ${many}.`);
    assert.equal(describe(pair).rest, `Remove a ${one} and watch which stacks move.`);
    assert.deepEqual(pair.servers.map(s => s.id), [`${prefix}1`, `${prefix}2`]);
    assert.equal(pair.addServer().serverId, `${prefix}3`);
    const lines = [sentences(single), sentences(pair)];
    pair.setVirtualNodes(1);
    lines.push(sentences(pair));
    pair.removeServer(`${prefix}1`);
    lines.push(sentences(pair));
    pair.addServer();
    lines.push(sentences(pair));
    pair.addKeys();
    lines.push(sentences(pair));
    for (const line of lines) assert.doesNotMatch(line, /database|DB\d/i, line);
    assert.match(describe(createRing({ servers: 2, virtualNodes: 1, noun })).strong, /^30 keys on 2 /);
  }
  const vnodes = noun => { const ring = createRing({ servers: 2, noun }); ring.setVirtualNodes(1); const one = describe(ring).strong; ring.setVirtualNodes(2); return [one, describe(ring).strong]; };
  assert.deepEqual(vnodes('server'), ['1 virtual node per server.', '2 virtual nodes per server.']);
  assert.deepEqual(vnodes('node'), ['1 virtual node on each node.', '2 virtual nodes on each node.']);
  assert.deepEqual(vnodes('database'), ['1 virtual node per database.', '2 virtual nodes per database.']);
});

test('a ring with the default noun reads exactly as before', () => {
  const ring = createRing({ servers: 2, virtualNodes: 3, noun: 'database' });
  assert.equal(JSON.stringify([ring.servers, ring.keys]), JSON.stringify([createRing({ servers: 2, virtualNodes: 3 }).servers, createRing({ servers: 2 }).keys]));
  assert.equal(describe(ring).strong, '30 keys on 2 databases.');
  assert.equal(describe(createRing({ servers: 1 })).strong, '30 keys on 1 database.');
  assert.equal(describe(ring).rest, 'Remove a database and watch which stacks move.');
  assert.deepEqual(ring.servers.map(s => s.id), ['DB1', 'DB2']);
});

test('a ring preset with an unknown field or noun is refused, naming it', () => {
  assert.throws(() => createRing({ servers: 3, virtualNode: 3 }), error => error instanceof RangeError && /virtualNode/.test(error.message));
  assert.throws(() => createRing({ nouns: 'node' }), error => error instanceof RangeError && /nouns/.test(error.message));
  assert.throws(() => createRing({ noun: 'machine' }), error => error instanceof RangeError && /noun/.test(error.message) && /machine/.test(error.message));
  assert.throws(() => createRing({ noun: 'nodes' }), RangeError);
  for (const noun of ['database', 'node', 'server']) assert.ok(createRing({ noun }));
});

test('calibrate takes one preset or a list, and without one keeps the two shipped cases', () => {
  const one = calibrate({ servers: 2, virtualNodes: 2, noun: 'node' });
  assert.equal(one.counts.length, 2);
  assert.equal(one.stats.length, 2);
  assert.deepEqual(removalCounts('key-4-', { servers: 2, virtualNodes: 2, noun: 'node' }), [
    createRing({ servers: 2, virtualNodes: 2, noun: 'node', keySeed: 'key-4-' }).removeServer('N1').moved,
    createRing({ servers: 2, virtualNodes: 2, noun: 'node', keySeed: 'key-4-' }).removeServer('N2').moved,
  ]);
  assert.equal(calibrate().counts.length, 7);
});

test('each new ring start state is typical', () => {
  const entries = [...loadSandboxes(fileURLToPath(new URL('..', import.meta.url))).values()].filter(e => e.scene === 'hash-ring');
  assert.equal(entries.length, 6);
  for (const { id, preset } of entries) {
    const { keySeed, ...rest } = preset;
    const seed = keySeed ?? KEY_SEED;
    const { stats } = calibrate(rest);
    const counts = removalCounts(seed, rest);
    counts.forEach((n, i) => assert.ok(n >= stats[i][0] && n <= stats[i][2],
      `${id}: removing server ${i + 1} moves ${n} keys with ${seed}, outside the middle half [${stats[i][0]}, ${stats[i][2]}]`));
    // An entry's own key seed is the one the rule picks for the rest of its preset, never a hand-picked one that happens to be typical.
    if (keySeed !== undefined) assert.equal(keySeed, chooseSeed(rest), `${id} carries a key seed the rule does not pick`);
  }
});

import { validateSandboxes } from './sandbox-registry.mjs';
import { renderFigure } from './figure-markup.mjs';

const entry = (over = {}) => ({ id: 'ring-a', scene: 'hash-ring', asset: 'content/visuals/a.svg',
  title: 'Change the ring', description: 'Add or remove a database.', preset: { servers: 3 }, ...over });
const checks = (over = {}) => ({ walkthroughAssets: new Set(), sceneExists: () => true, assetExists: () => true, ...over });

test('a valid registry is keyed by asset', () => {
  const map = validateSandboxes([entry()], checks());
  assert.equal(map.get('content/visuals/a.svg').scene, 'hash-ring');
});

test('the registry rejects entries the build could not honour', () => {
  const bad = [
    [[entry({ title: '' })], checks(), /ring-a.*title/],
    [[entry({ id: 'Ring A' })], checks(), /Ring A.*id/],
    [[entry(), entry({ asset: 'content/visuals/b.svg' })], checks(), /ring-a.*duplicate id/],
    [[entry(), entry({ id: 'ring-b' })], checks(), /ring-b.*duplicate asset/],
    [[entry()], checks({ walkthroughAssets: new Set(['content/visuals/a.svg']) }), /ring-a.*walkthrough/],
    [[entry()], checks({ sceneExists: () => false }), /ring-a.*scene hash-ring/],
    [[entry()], checks({ assetExists: () => false }), /ring-a.*asset/],
  ];
  for (const [entries, options, message] of bad) {
    assert.throws(() => validateSandboxes(entries, options), err => err.message.startsWith('sandboxes.json: ') && message.test(err.message));
  }
});

test('registry errors name the file and the entry, and a scene name must be a plain id', () => {
  const says = text => err => err.message === text;
  assert.throws(() => validateSandboxes({ id: 'ring-a' }, checks()), says('sandboxes.json: expected a list of entries'));
  assert.throws(() => validateSandboxes([entry(), null], checks()), says('sandboxes.json: entry 2: missing id'));
  assert.throws(() => validateSandboxes([entry(), entry({ id: 'ring-b', title: '' })], checks()), says('sandboxes.json: entry 2 (ring-b): missing title'));
  for (const scene of ['../x', 'Hash-Ring', 'a/b', 'x.js', 'x?y']) {
    assert.throws(() => validateSandboxes([entry({ scene })], checks()),
      says('sandboxes.json: entry 1 (ring-a): scene must use lowercase letters, digits and hyphens'), scene);
  }
  const root = tmp();
  fs.mkdirSync(path.join(root, 'content/visuals'), { recursive: true });
  fs.writeFileSync(path.join(root, 'content/visuals/walkthroughs.json'), '[]');
  fs.writeFileSync(path.join(root, 'content/visuals/sandboxes.json'), '[{ not json');
  assert.throws(() => loadSandboxes(root), err => err.message.startsWith('content/visuals/sandboxes.json: invalid JSON: '));
  fs.writeFileSync(path.join(root, 'content/visuals/sandboxes.json'), '{ "id": "ring-a" }');
  assert.throws(() => loadSandboxes(root), says('sandboxes.json: expected a list of entries'));
  fs.writeFileSync(path.join(root, 'content/visuals/sandboxes.json'), '[]');
  assert.equal(loadSandboxes(root).size, 0);
});

test('a sandbox figure is the static figure plus a mount point and its entry', () => {
  const markup = renderFigure({ id: 'f1', title: 'A ring diagram', src: '/a.svg', alt: 'A ring', kind: 'Interactive sandbox',
    labels: ['DB1'], sandbox: entry({ description: 'Add </script> a database' }) });
  assert.match(markup, /<figure class="content-figure has-sandbox" id="f1" data-sandbox="ring-a"/);
  assert.match(markup, /<img src="\/a\.svg" alt="A ring"/);
  // The built heading and caption are the diagram's own. The loader shows the entry's only with the sandbox.
  assert.match(markup, /<span class="figure-kind">Interactive sandbox<\/span><strong id="f1-title">A ring diagram<\/strong>/);
  assert.match(markup, /<figcaption id="f1-caption">A ring<\/figcaption>/);
  assert.equal(markup.replace(/<script[\s\S]*?<\/script>/g, '').includes('a database'), false);
  assert.match(markup, /Read diagram labels/);
  const json = markup.match(/<script type="application\/json" class="figure-sandbox">([\s\S]*?)<\/script>/)[1];
  assert.deepEqual(JSON.parse(json), { id: 'ring-a', scene: 'hash-ring', title: 'Change the ring',
    description: 'Add </script> a database', preset: { servers: 3 } });
  assert.equal((markup.match(/<\/script>/g) || []).length, 1);
  assert.throws(() => renderFigure({ id: 'f2', title: 't', src: '/a.svg', sandbox: entry(), walkthrough: { steps: [] } }));
});

test('figures without a sandbox are unchanged', () => {
  const markup = renderFigure({ id: 'f3', title: 'Plain', src: '/a.svg', alt: 'A' });
  assert.match(markup, /<figure class="content-figure" id="f3" aria-labelledby="f3-title">/);
  assert.ok(!markup.includes('data-sandbox') && !markup.includes('figure-sandbox'));
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { transformSync } from 'esbuild';
import { sandboxUrls, buildSandboxAssets, sandboxHead, sandboxScript } from './sandbox-assets.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sandbox-'));
const gz = file => gzipSync(fs.readFileSync(file), { level: 9 }).length;

test('three.js is built into one minified module under a versioned path, within budget', () => {
  const site = tmp();
  const out = buildSandboxAssets(site);
  assert.match(out.three, /^\/assets\/vendor\/three-0\.187\.0\.[0-9a-f]{8}\.min\.js$/);
  const file = path.join(site, out.three);
  const text = fs.readFileSync(file, 'utf8');
  transformSync(text, { format: 'esm' });
  assert.match(text, /\bWebGLRenderer\b/);
  assert.doesNotMatch(text, /from\s*["']three["']/);
  assert.match(text, /@license/);
  assert.ok(gz(file) <= 204800, `three.js is ${gz(file)} bytes gzip`);
});

test('sandbox files are copied under a folder named for their content', () => {
  const source = tmp(), site = tmp();
  fs.mkdirSync(path.join(source, 'scenes'));
  fs.writeFileSync(path.join(source, 'loader.js'), 'export const a = 1;');
  fs.writeFileSync(path.join(source, 'scenes', 'x.js'), 'export const b = 2;');
  fs.writeFileSync(path.join(source, 'README.md'), 'not shipped');
  const first = sandboxUrls({ sourceDir: source });
  assert.match(first.base, /^\/assets\/sandbox\/[0-9a-f]{10}\/$/);
  const out = buildSandboxAssets(site, { sourceDir: source });
  assert.deepEqual({ base: out.base, loader: out.loader, css: out.css, three: out.three }, first);
  assert.ok(fs.existsSync(path.join(site, first.base, 'scenes', 'x.js')));
  assert.ok(!fs.existsSync(path.join(site, first.base, 'README.md')));
  fs.writeFileSync(path.join(source, 'scenes', 'x.js'), 'export const b = 3;');
  const second = sandboxUrls({ sourceDir: source });
  assert.notEqual(second.base, first.base);
  assert.equal(second.three, first.three);
  buildSandboxAssets(site, { sourceDir: source });
  assert.deepEqual(fs.readdirSync(path.join(site, 'assets', 'sandbox')), [second.base.split('/')[3]]);
});

test('the page tags carry the three.js URL to the loader', () => {
  const urls = { base: '/assets/sandbox/abc/', loader: '/assets/sandbox/abc/loader.js', css: '/assets/sandbox/abc/sandbox.css', three: '/assets/vendor/three-1.min.js' };
  assert.equal(sandboxHead(urls), '<link rel="stylesheet" href="/assets/sandbox/abc/sandbox.css">');
  assert.equal(sandboxScript(urls), '<script type="module" src="/assets/sandbox/abc/loader.js" data-sandbox-loader data-three="/assets/vendor/three-1.min.js"></script>');
});

import { BLUEPRINT } from './template/sandbox/kit.js';
import { BAND_OPACITY } from './template/sandbox/scenes/hash-ring.js';
import { SANDBOX_SOURCE } from './sandbox-assets.mjs';

const luminance = hex => { const [r, g, b] = hex.slice(1).match(/../g).map(c => parseInt(c, 16) / 255)
  .map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const sandboxFiles = (dir = SANDBOX_SOURCE) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? sandboxFiles(path.join(dir, e.name)) : /\.(js|css)$/.test(e.name) ? [path.join(dir, e.name)] : []);

// The arc bands are see-through, so what the reader sees is the colour blended
// over the stage (WebGL blends the sRGB values), and that is what must reach 3:1.
const over = (hex, under, opacity) => '#' + [0, 1, 2].map(i => Math.round(parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) * opacity
  + parseInt(under.slice(1 + i * 2, 3 + i * 2), 16) * (1 - opacity)).toString(16).padStart(2, '0')).join('');

test('labels and database colours are readable on the blue stage', () => {
  assert.equal(BLUEPRINT.stage, '#1C4C86');
  assert.ok(contrast(BLUEPRINT.line, BLUEPRINT.stage) >= 4.5);
  for (const color of COLORS) assert.ok(contrast(color, BLUEPRINT.stage) >= 3, color);
  for (const color of COLORS) {
    const drawn = over(color, BLUEPRINT.stage, BAND_OPACITY);
    assert.ok(contrast(drawn, BLUEPRINT.stage) >= 3, `${color} drawn at ${BAND_OPACITY} is ${drawn}, ${contrast(drawn, BLUEPRINT.stage).toFixed(2)}:1`);
  }
});

test('sandbox modules reach three.js only through THREE, and only names in the export list', () => {
  const exported = new Set(fs.readFileSync(new URL('./sandbox-three-entry.mjs', import.meta.url), 'utf8')
    .match(/export\s*\{([^}]*)\}/)[1].split(',').map(s => s.trim()).filter(Boolean));
  for (const file of sandboxFiles().filter(f => f.endsWith('.js'))) {
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /from\s*['"]three['"]|import\(\s*['"]three['"]/, file);
    for (const [, name] of text.matchAll(/\bTHREE\.([A-Z]\w*)/g)) assert.ok(exported.has(name), `${path.basename(file)} uses THREE.${name}`);
  }
});

test('the loader stays within its budget', () => {
  assert.ok(gz(path.join(SANDBOX_SOURCE, 'loader.js')) <= 3072);
});

import { fileURLToPath } from 'node:url';
import { loadSandboxes } from './sandbox-registry.mjs';

const VIDEOS = { width: 16, depth: 4, events: 400, noun: 'video' };
const CORE_SHARDS = { labels: { hash: 'Hash of user_id', time: 'Range on created_at', category: 'Country' } };
// At 1 km the border spot misses about half the places inside the radius; the scene's seed is
// not typical there, so the entries carry the one the rule picks.
const BORDER = { neighbours: false, spot: 'border', radius: 1, seed: 'seed-1' };

test('the shipped registry is valid and names its figures, in order', () => {
  const map = loadSandboxes(fileURLToPath(new URL('..', import.meta.url)));
  assert.deepEqual([...map.values()].map(e => [e.id, e.scene, e.preset]), [
    ['hash-ring-deep-notes', 'hash-ring', { servers: 3, virtualNodes: 3 }],
    ['hash-ring-core-concepts', 'hash-ring', { servers: 4, virtualNodes: 3 }],
    ['hash-ring-cassandra', 'hash-ring', { servers: 4, virtualNodes: 2, noun: 'node', keySeed: 'key-9-' }],
    ['hash-ring-distributed-cache', 'hash-ring', { servers: 6, virtualNodes: 1, noun: 'node' }],
    ['hash-ring-in-a-hurry', 'hash-ring', { servers: 4, virtualNodes: 1 }],
    ['hash-ring-real-time-updates', 'hash-ring', { servers: 6, virtualNodes: 1, noun: 'server', keySeed: 'key-13-' }],
    ['shard-load-core-concepts', 'shard-load', CORE_SHARDS],
    ['shard-load-scaling-writes-key', 'shard-load', { strategy: 'category', hotShare: 0, strategies: ['category', 'hash'],
      labels: { hash: 'Hash of userId', category: 'Country' }, item: 'write', seed: 'seed-2' }],
    ['shard-load-scaling-writes-hot', 'shard-load', { hotShare: 50, strategies: ['hash'], labels: { hash: 'Hash of postId' }, item: 'write' }],
    ['shard-load-deep-notes', 'shard-load', CORE_SHARDS],
    ['shard-load-kafka', 'shard-load', { hotShare: 50, strategies: ['hash', 'none'], labels: { hash: 'Ad id as the key', none: 'No key' },
      unit: 'partition', item: 'record' }],
    ['count-min-big-data', 'count-min', {}],
    ['count-min-top-k-answer', 'count-min', VIDEOS],
    ['count-min-top-k-breakdown', 'count-min', VIDEOS],
    ['hnsw-vector-databases', 'hnsw', {}],
    ['geo-cells-yelp', 'geo-cells', {}],
    ['geo-cells-proximity-search', 'geo-cells', BORDER],
    ['geo-cells-database-indexing', 'geo-cells', BORDER],
    ['lsm-deep-notes', 'lsm', {}],
    ['lsm-database-indexing', 'lsm', { compaction: false }],
  ]);
  const words = Object.fromEntries([...map.values()].map(e => [e.id, [e.title, e.description]]));
  // That figure has one key, so it offers no choice of key.
  assert.deepEqual(words['shard-load-scaling-writes-hot'], ['Make one key hot, then split it', 'Change the number of shards, make one key hot, and split it.']);
  for (const id of ['shard-load-core-concepts', 'shard-load-scaling-writes-key', 'shard-load-deep-notes']) {
    assert.deepEqual(words[id], ['Change the shard key yourself', 'Pick a key, change the number of shards, make one key hot, and split it.'], id);
  }
  assert.deepEqual(words['shard-load-kafka'], ['Change the partition key yourself', 'Pick a key, change the number of partitions, make one key hot, and split it.']);
  assert.deepEqual([...map.values()].filter(e => e.scene === 'shard-load').map(e => e.asset), [
    'LLD/SystemDesign/CoreConcepts/assets/yGa07BWkF-vk.1vvt68f120_0m.svg',
    'LLD/SystemDesign/Patterns/assets/9k8uhxCPdLNu.1g-ybku-ecjw5.svg',
    'LLD/SystemDesign/Patterns/assets/x7p_1dnLgbCm.1kfgq_fxwq8u4.svg',
    'content/visuals/sandbox-shard-load-deep-notes.svg',
    'content/visuals/sandbox-shard-load-kafka.svg',
  ]);
  // Every count-min entry offers every control, so one title and description fit all three.
  for (const id of ['count-min-big-data', 'count-min-top-k-answer', 'count-min-top-k-breakdown']) {
    assert.deepEqual(words[id], ['Size the sketch yourself', 'Change the width and depth, count more events, and compare each estimate with the true count.'], id);
  }
  assert.deepEqual([...map.values()].filter(e => e.scene === 'count-min').map(e => e.asset), [
    'content/visuals/sandbox-count-min-big-data.svg',
    'content/visuals/sandbox-count-min-top-k-answer.svg',
    'content/visuals/sandbox-count-min-top-k-breakdown.svg',
  ]);
  // A swap of the page's own search figure: no generated figure, no markdown line.
  assert.deepEqual(words['hnsw-vector-databases'], ['Search the layers yourself',
    'Change how widely the search looks, switch the upper layers off, add vectors, and see how many true neighbours each search finds.']);
  assert.deepEqual([...map.values()].filter(e => e.scene === 'hnsw').map(e => e.asset), ['LLD/SystemDesign/DeepDives/assets/JqaHLdNkHTqE.43lcocqfv44v7.svg']);
  // A caption offers a switch the other way from where the entry's start state has it, never the
  // way it already is.
  const startOf = id => [...map.values()].find(e => e.id === id).preset;
  // Each page's geohash image shows how a geohash is built, so each gets a generated figure.
  for (const id of ['geo-cells-yelp', 'geo-cells-proximity-search', 'geo-cells-database-indexing']) {
    const on = createTown(startOf(id)).neighbours;
    assert.deepEqual(words[id], ['Search the cells yourself', `Change the cell size and the radius, switch the neighbouring cells ${on ? 'off' : 'on'}, and move the search point.`], id);
    assert.equal(map.get(`content/visuals/sandbox-${id}.svg`)?.id, id, `${id} is a generated figure`);
  }
  assert.deepEqual(['geo-cells-yelp', 'geo-cells-proximity-search'].map(id => words[id][1].match(/cells (on|off),/)[1]), ['off', 'on']);
  // Data Indexing has no image of the tree's files, so it gets a generated figure; Database
  // Indexing's own LSM image shows a memtable flushed to SSTables, so it is swapped.
  for (const id of ['lsm-deep-notes', 'lsm-database-indexing']) {
    const on = createTree(startOf(id)).compaction;
    assert.deepEqual(words[id], ['Fill the tree yourself', `Write keys, read one back, change the memtable size and switch compaction ${on ? 'off' : 'on'}.`], id);
  }
  assert.deepEqual(['lsm-deep-notes', 'lsm-database-indexing'].map(id => words[id][1].match(/compaction (on|off)\./)[1]), ['off', 'on']);
  assert.deepEqual([...map.values()].filter(e => e.scene === 'lsm').map(e => e.asset),
    ['content/visuals/sandbox-lsm-deep-notes.svg', 'LLD/SystemDesign/CoreConcepts/assets/jrlp5dG9G_Yx.2y5dforf83vye.svg']);
});

import { version as esbuildVersion } from 'esbuild';
import { threeHashInput, THREE_BUILD_OPTIONS } from './sandbox-assets.mjs';

test('the three.js file name depends on esbuild and the build options as well as three', () => {
  const input = threeHashInput({ threeVersion: '0.0.1', entrySource: 'export {}' });
  assert.ok(input.includes(`esbuild ${esbuildVersion}`), 'the esbuild version is hashed');
  assert.ok(input.includes('0.0.1') && input.includes('export {}'), 'three and the entry file are hashed');
  for (const [name, value] of Object.entries(THREE_BUILD_OPTIONS)) {
    assert.ok(input.includes(`${name}=${JSON.stringify(value)}`), `option ${name} is hashed`);
  }
  assert.notEqual(input, threeHashInput({ threeVersion: '0.0.1', entrySource: 'export {}', options: { ...THREE_BUILD_OPTIONS, minify: false } }));
  assert.ok(!('entryPoints' in THREE_BUILD_OPTIONS) && !('outfile' in THREE_BUILD_OPTIONS));
});

test('the export list holds no three.js name the sandbox does not use', () => {
  const exported = fs.readFileSync(new URL('./sandbox-three-entry.mjs', import.meta.url), 'utf8')
    .match(/export\s*\{([^}]*)\}/)[1].split(',').map(s => s.trim()).filter(Boolean);
  const used = new Set(sandboxFiles().filter(f => f.endsWith('.js'))
    .flatMap(f => [...fs.readFileSync(f, 'utf8').matchAll(/\bTHREE\.([A-Z]\w*)/g)].map(m => m[1])));
  assert.deepEqual(exported.filter(name => !used.has(name)), []);
});

test('kit, stylesheet, seeded and model stay within budget', () => {
  const shared = sandboxFiles().filter(f => path.dirname(f) === SANDBOX_SOURCE && path.basename(f) !== 'loader.js');
  assert.deepEqual(shared.map(f => path.basename(f)).sort(), ['kit.js', 'model.js', 'sandbox.css', 'seeded.js']);
  const total = shared.reduce((sum, f) => sum + gz(f), 0);
  assert.ok(total <= 10240, `${total} bytes gzip`);
});

const SCENES = path.join(SANDBOX_SOURCE, 'scenes');
const sceneNames = () => fs.readdirSync(SCENES).filter(f => f.endsWith('.js') && !f.endsWith('.model.js')).map(f => f.slice(0, -3)).sort();

test('a :has() selector has a rule of its own, so a browser without :has() keeps the rest', () => {
  const css = fs.readFileSync(new URL('./template/sandbox/sandbox.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const lists = [...css.matchAll(/([^{}]+)\{/g)].map(m => m[1].trim()).filter(list => list.includes(':has('));
  assert.ok(lists.length > 0, 'the stylesheet has no :has() rule to check');
  // Split on the commas between selectors, not those inside :is() or :has().
  const selectors = list => { const out = []; let depth = 0, at = 0; [...list].forEach((c, i) => { depth += c === '(' ? 1 : c === ')' ? -1 : 0; if (c === ',' && !depth) { out.push(list.slice(at, i)); at = i + 1; } }); return [...out, list.slice(at)]; };
  for (const list of lists) {
    const without = selectors(list).filter(one => !one.includes(':has('));
    assert.deepEqual(without, [], `"${list}" puts selectors without :has() in a rule a browser without :has() drops whole`);
  }
});

test('the browser helpers measure frames with the kit\'s own frame cap', async () => {
  const kit = await import('./template/sandbox/kit.js');
  assert.equal(kit.MAX_DT, 0.1);
  const helpers = fs.readFileSync(new URL('./sandbox-browser.mjs', import.meta.url), 'utf8');
  assert.match(helpers, /import \{[^}]*\bMAX_DT\b[^}]*\} from '\.\/template\/sandbox\/kit\.js'/);
  assert.doesNotMatch(helpers, /const MAX_DT\s*=/, 'the helpers keep a copy of the cap that can drift');
  assert.match(fs.readFileSync(new URL('./template/sandbox/kit.js', import.meta.url), 'utf8'), /Math\.min\(MAX_DT,/, 'the kit does not cap dt with MAX_DT');
});

test('a stage that is not drawn is reported in words that fit every scene', () => {
  const blank = { width: 10, height: 10, rgba: new Uint8ClampedArray(400) };
  const said = notDrawn(blank, { line: '#EAF3FF', colours: ['#FFD808'] });
  assert.match(said, /^the stage is not drawn: 0 pixels of #EAF3FF and 0 of the most-drawn of #FFD808, need 200 of each$/);
  assert.doesNotMatch(said, /database/);
});

test('each scene with its model stays within budget', () => {
  for (const scene of sceneNames()) {
    const total = gz(path.join(SCENES, `${scene}.js`)) + gz(path.join(SCENES, `${scene}.model.js`));
    assert.ok(total <= 12288, `${scene} is ${total} bytes gzip`);
  }
});

import { hash32 as sharedHash32, stream, pick } from './template/sandbox/seeded.js';
import { COLORS as KIT_COLORS, ACCENT } from './template/sandbox/kit.js';

test('seeded: the same seed gives the same sequence, different seeds differ, and values stay in [0, 1)', () => {
  const draw = (seed, n = 1000) => { const next = stream(seed); return Array.from({ length: n }, next); };
  assert.deepEqual(draw('a'), draw('a'));
  assert.notDeepEqual(draw('a', 10), draw('b', 10));
  assert.ok(draw('a', 5000).every(v => v >= 0 && v < 1));
  assert.ok(new Set(draw('a')).size > 990, 'the values repeat too often');
});

test('seeded: pick follows the weights', () => {
  const next = stream('weights');
  let zeroth = 0;
  for (let i = 0; i < 10000; i++) if (pick(next, [3, 1]) === 0) zeroth++;
  assert.ok(zeroth >= 7300 && zeroth <= 7700, `index 0 was drawn ${zeroth} times`);
  const never = stream('zero');
  assert.ok(Array.from({ length: 500 }, () => pick(never, [0, 1, 0])).every(i => i === 1));
});

test('the ring model still exports hash32 and COLORS, and they are the shared ones', () => {
  assert.equal(hash32, sharedHash32);
  assert.equal(COLORS, KIT_COLORS);
  assert.equal(ACCENT, '#FFD808');
  assert.equal(COLORS.length, 6);
});

test('every scene has a model, a driver and a registry entry', () => {
  const registered = new Set([...loadSandboxes(fileURLToPath(new URL('..', import.meta.url))).values()].map(e => e.scene));
  const names = sceneNames();
  assert.ok(names.length > 0);
  assert.deepEqual(fs.readdirSync(SCENES).filter(f => !/\.js$/.test(f)), [], 'scenes/ holds only scripts');
  for (const scene of names) {
    assert.ok(fs.existsSync(path.join(SCENES, `${scene}.model.js`)), `${scene} has no model`);
    assert.ok(fs.existsSync(fileURLToPath(new URL(`./sandbox-drivers/${scene}.mjs`, import.meta.url))), `${scene} has no driver`);
    assert.ok(registered.has(scene), `${scene} has no registry entry`);
  }
});

test('a model or helper file cannot be named as a scene', () => {
  for (const scene of ['hash-ring.model', '../seeded']) {
    assert.throws(() => validateSandboxes([entry({ scene })], checks()),
      says => says.message === 'sandboxes.json: entry 1 (ring-a): scene must use lowercase letters, digits and hyphens', scene);
  }
  const root = tmp();
  fs.mkdirSync(path.join(root, 'content/visuals'), { recursive: true });
  fs.mkdirSync(path.join(root, 'tools/template/sandbox/scenes'), { recursive: true });
  fs.writeFileSync(path.join(root, 'content/visuals/walkthroughs.json'), '[]');
  fs.writeFileSync(path.join(root, 'content/visuals/a.svg'), '<svg/>');
  fs.writeFileSync(path.join(root, 'tools/template/sandbox/scenes/hash-ring.model.js'), '');
  fs.writeFileSync(path.join(root, 'content/visuals/sandboxes.json'), JSON.stringify([entry({ scene: 'kit', asset: 'content/visuals/a.svg' })]));
  assert.throws(() => loadSandboxes(root), /scene kit does not exist/);
});

// A shipped entry's preset must build its model, and a failure names the entry.
const accepts = async e => {
  const model = await import(`./template/sandbox/scenes/${e.scene}.model.js`);
  try { model.create(e.preset); } catch (error) { throw new Error(`${e.id}: ${error.message}`); }
};

test('every shipped preset is accepted by its model', async () => {
  const entries = [...loadSandboxes(fileURLToPath(new URL('..', import.meta.url))).values()];
  assert.ok(entries.length > 0);
  for (const e of entries) {
    await accepts(e);
    await assert.rejects(accepts({ ...e, preset: { ...e.preset, servers: 99 } }), error => error.message.startsWith(`${e.id}: `));
  }
});

test('every driver names what a drawn stage holds and at least three steps', async () => {
  const hex = /^#[0-9A-Fa-f]{6}$/;
  const registry = [...loadSandboxes(fileURLToPath(new URL('..', import.meta.url))).values()];
  for (const scene of sceneNames()) {
    const driver = await import(`./sandbox-drivers/${scene}.mjs`);
    const entries = registry.filter(e => e.scene === scene);
    assert.ok(entries.length > 0, `${scene} has no registry entry`);
    // What a drawn stage holds can depend on the preset, so every entry's preset is asked.
    for (const { id, preset } of entries) {
      const { line, colours } = driver.drawn(preset);
      assert.match(line, hex, id);
      assert.ok(colours.length > 0 && colours.every(c => hex.test(c)), `${id} colours`);
    }
    assert.ok(driver.steps.length >= 3, `${scene} has ${driver.steps.length} steps`);
    for (const step of driver.steps) assert.ok(step.name && typeof step.act === 'function', `${scene} step ${step.name}`);
  }
});

import { press, setStop, choose, setSwitch, notDrawn } from './sandbox-browser.mjs';

test('the shard-load driver skips the key choice only when the preset offers one key', async () => {
  const { steps } = await import('./sandbox-drivers/shard-load.mjs');
  const { act } = steps.find(step => /key/.test(step.name) && /choos/.test(step.name));
  const touched = [];
  const figure = { $: async selector => (touched.push(selector), null), $$eval: async selector => (touched.push(selector), []) };
  assert.equal(await act(figure, null, { strategies: ['hash'] }), false);
  assert.deepEqual(touched, [], 'a one-key figure was searched for a choice');
  // Two keys on offer and no choice to make is a broken control, not a skip.
  await assert.rejects(act(figure, null, { strategies: ['hash', 'none'] }), /strategy/);
  await assert.rejects(act(figure, null, {}), /strategy/);
});

test('the count-min driver estimates an item that is not already being estimated, wherever it sits in the list', async () => {
  const { steps } = await import('./sandbox-drivers/count-min.mjs');
  const { act } = steps.find(step => /estimating/.test(step.name));
  // A probe choice after counting: the item being estimated is no longer first.
  const fake = checked => {
    const clicked = [];
    const inputs = ['3', '0', '1', '2', '8'].map(value => ({ value, checked: value === checked, disabled: false, evaluate: async fn => fn({ value }), click: async () => clicked.push(value) }));
    const group = { $$: async () => inputs };
    return { clicked, figure: { $: async () => group, $$eval: async (selector, fn) => fn(inputs) } };
  };
  for (const checked of ['3', '0', '8']) {
    const { clicked, figure } = fake(checked);
    await act(figure);
    assert.equal(clicked.length, 1);
    assert.notEqual(clicked[0], checked, `with ${checked} checked it estimated ${clicked[0]} again`);
  }
  await assert.rejects(act({ $: async () => null, $$eval: async () => [] }), /probe/);
});

test('the driver helpers throw "no <selector>" when the control is missing', async () => {
  const missing = { $: async () => null };
  await assert.rejects(press(missing, '[data-remove]'), { message: 'no [data-remove]' });
  await assert.rejects(setStop(missing, 'vnodes', 'max'), { message: 'no [data-control="vnodes"]' });
  await assert.rejects(choose(missing, 'mode', 'x'), { message: 'no [data-control="mode"]' });
  await assert.rejects(setSwitch(missing, 'show', true), { message: 'no [data-control="show"]' });
});

import { spawnSync } from 'node:child_process';
import { figureFor } from './sandbox-dev.mjs';

test('the dev harness takes its preset from a named entry, and says which id it does not know', () => {
  const entries = [{ id: 'one', scene: 'hash-ring', preset: { servers: 4 } }];
  assert.deepEqual(figureFor('probe'), { scene: 'probe', preset: {} });
  assert.deepEqual(figureFor('hash-ring', 'one', entries), { scene: 'hash-ring', preset: { servers: 4 } });
  assert.throws(() => figureFor('hash-ring', 'two', entries), /no sandbox entry "two"/);
  assert.throws(() => figureFor('probe', 'one', entries), /"one" is for the hash-ring scene, not probe/);
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./sandbox-dev.mjs', import.meta.url)), 'hash-ring', 'no-such-entry'], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /no sandbox entry "no-such-entry"/);
});

import { posterFor, POSTERS } from './sandbox-posters.mjs';
import { LIMITS as geoLimits, create as createTown } from './template/sandbox/scenes/geo-cells.model.js';
import { create as createTree } from './template/sandbox/scenes/lsm.model.js';

const decode = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const digits = text => (text.match(/\d+/g) ?? []).map(Number);
// Text elements of one font size, in document order, with where they sit.
const textsAt = (svg, size) => [...svg.matchAll(new RegExp(`<text x="([\\d.]+)" y="([\\d.]+)" font-size="${size}"[^>]*>([^<]*)</text>`, 'g'))]
  .map(m => ({ x: Number(m[1]), y: Number(m[2]), words: decode(m[3]) }));
const rectsOf = svg => [...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="([^"]+)"([^>]*)\/>/g)]
  .map(m => ({ x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]), fill: m[5], extra: m[6] }));

// What each scene's figure must show, position by position, checked against the
// model's start state. Each returns the texts it has placed, so that the general
// rule (every other number appears in the model's sentences) covers the rest.
const FIGURE_CHECKS = {
  'shard-load'(e, svg, start, rows, desc, { capital }) {
    // The shard rows, then the hot key's own row, whose sentence the description carries.
    assert.equal(rows.length, start.shards + (start.hotShare ? 1 : 0), `${e.id}: tally rows`);
    if (start.hotShare) assert.ok(desc.includes(`${rows.at(-1)}.`), `${e.id}: the description lacks the hot key's row`);
    const said_ = rows.slice(0, start.shards).map((row, i) => { const [shard, count, , share] = digits(row); return { shard, count, share, hot: start.hotCounts()[i] }; });
    const [counts, shares, names] = [textsAt(svg, 26), textsAt(svg, 18).filter(t => /^\d+%$/.test(t.words)), textsAt(svg, 19)];
    // Each bar, left to right, says what its tally row says, and stands in proportion.
    assert.deepEqual(counts.map(t => t.words), said_.map(r => String(r.count)), `${e.id}: bar counts`);
    assert.deepEqual(shares.map(t => t.words), said_.map(r => `${r.share}%`), `${e.id}: bar shares`);
    assert.deepEqual(names.map(t => t.words), said_.map(r => `${capital(start.unit)} ${r.shard}`), `${e.id}: bar names`);
    for (const list of [counts, shares, names]) assert.deepEqual(list.map(t => t.x), [...list.map(t => t.x)].sort((a, b) => a - b), `${e.id}: bars out of order`);
    const bars = rectsOf(svg).filter(r => r.fill === BLUEPRINT.line || r.fill === ACCENT);
    const xs = [...new Set(bars.map(b => b.x))].sort((a, b) => a - b);
    assert.equal(xs.length, said_.length, `${e.id}: one bar per row`);
    const columns = xs.map(x => {
      const own = bars.filter(b => b.x === x), height = list => list.reduce((sum, b) => sum + b.h, 0);
      return { all: height(own), hot: height(own.filter(b => b.fill === ACCENT)) };
    });
    const scale = columns[said_.findIndex(r => r.count === Math.max(...said_.map(c => c.count)))].all / Math.max(...said_.map(r => r.count));
    said_.forEach((r, i) => {
      assert.ok(Math.abs(columns[i].all - r.count * scale) <= 0.2, `${e.id}: bar ${i + 1} is ${columns[i].all} tall for ${r.count}`);
      assert.ok(Math.abs(columns[i].hot - r.hot * scale) <= 0.2, `${e.id}: bar ${i + 1}'s hot part is ${columns[i].hot} tall for ${r.hot}`);
    });
    return [...counts, ...shares, ...names];
  },
  'count-min'(e, svg, start, rows) {
    const cells = start.cells(), probed = start.cellsOf(start.probed), estimate = start.estimate(start.probed);
    // Every counter, row by row and left to right, in a cell of its own.
    const values = textsAt(svg, 16);
    assert.equal(values.length, start.depth * start.width, `${e.id}: one number per counter`);
    const ys = [...new Set(values.map(t => t.y))].sort((a, b) => a - b);
    assert.equal(ys.length, start.depth, `${e.id}: rows of counters`);
    const grid = ys.map(y => values.filter(t => t.y === y));
    grid.forEach((row, r) => {
      assert.deepEqual(row.map(t => t.x), [...row.map(t => t.x)].sort((a, b) => a - b), `${e.id}: row ${r + 1} out of order`);
      assert.deepEqual(row.map(t => Number(t.words)), cells[r], `${e.id}: row ${r + 1} counters`);
    });
    const xs = grid[0].map(t => t.x);
    grid.forEach((row, r) => assert.deepEqual(row.map(t => t.x), xs, `${e.id}: row ${r + 1} columns`));
    // The probed item's counters, and only they, are yellow: one in each row, in its hashed column.
    const yellow = rectsOf(svg).filter(c => c.fill === ACCENT && c.h > 30);
    assert.deepEqual(yellow.map(c => {
      const r = ys.findIndex(y => y > c.y && y < c.y + c.h), col = xs.findIndex(x => x > c.x && x < c.x + c.w);
      return [r, col];
    }), probed.map((col, r) => [r, col]), `${e.id}: yellow cells`);
    assert.ok(yellow.every(c => /stroke-width="3"/.test(c.extra)), `${e.id}: the probed cells are marked by a heavy border as well as yellow`);
    // The lowest of them, the estimate, is labelled just above its cell.
    const low = probed.findIndex((col, r) => cells[r][col] === estimate);
    const labels = textsAt(svg, 15).filter(t => t.words === 'estimate');
    assert.equal(labels.length, 1, `${e.id}: one estimate label`);
    assert.equal(labels[0].x, xs[probed[low]], `${e.id}: the estimate label's column`);
    assert.ok(labels[0].y < ys[low] && labels[0].y > (ys[low - 1] ?? 0), `${e.id}: the estimate label sits above row ${low + 1}`);
    // Rows are named hash 1 to hash d, beside their counters.
    const names = textsAt(svg, 18).filter(t => /^hash \d+$/.test(t.words));
    assert.deepEqual(names.map(t => t.words), ys.map((_, r) => `hash ${r + 1}`), `${e.id}: row names`);
    names.forEach((t, r) => assert.ok(Math.abs(t.y - ys[r]) <= 1, `${e.id}: hash ${r + 1} is beside its row`));
    // The true top five with each one's true count and estimate, as the tally says them.
    const top = textsAt(svg, 17);
    assert.deepEqual(top.map(t => t.words), rows, `${e.id}: the top five`);
    return [...values, ...labels, ...names, ...top];
  },
  'geo-cells'(e, svg, start, rows, desc) {
    const n = start.perSide(), counts = start.counts(), most = Math.max(...counts), p = start.point();
    // The map: one square per cell, row by row from the corner, each shaded by its count.
    const squares = rectsOf(svg).filter(r => r.fill === BLUEPRINT.line && /fill-opacity/.test(r.extra));
    assert.equal(squares.length, n * n, `${e.id}: one square per cell`);
    const [left, top] = [squares[0].x, squares[0].y], side = squares[0].w, k = side * n / geoLimits.side;   // pixels per km
    squares.forEach((r, i) => {
      assert.deepEqual([r.x, r.y, r.w, r.h].map(v => Math.round(v)), [left + (i % n) * side, top + Math.floor(i / n) * side, side, side].map(v => Math.round(v)), `${e.id}: cell ${i} out of place`);
      const shade = Number(r.extra.match(/fill-opacity="([\d.]+)"/)[1]);
      assert.ok(Math.abs(shade - 0.2 * counts[i] / most) < 0.001, `${e.id}: cell ${i} is shaded ${shade} for ${counts[i]} places`);
    });
    // Each cell's count, inside its own square.
    const values = textsAt(svg, 17);
    assert.equal(values.length, n * n, `${e.id}: one number per cell`);
    values.forEach((t, i) => {
      const col = Math.floor((t.x - left) / side), row = Math.floor((t.y - top) / side);
      assert.equal(row * n + col, i, `${e.id}: "${t.words}" sits in the wrong cell`);
      assert.equal(Number(t.words), counts[i], `${e.id}: cell ${i}'s count`);
    });
    // The cells the search reads, and only they, are outlined in the accent (not only tinted).
    const cellOf = r => Math.floor((r.y - top) / side) * n + Math.floor((r.x - left) / side);
    const accent = rectsOf(svg).filter(r => /stroke="#FFD808"/.test(r.extra) && r.x >= left && r.y >= top && r.x < left + side * n && r.y < top + side * n);
    const outlined = accent.filter(r => !/stroke-dasharray/.test(r.extra));
    assert.deepEqual(outlined.map(cellOf), start.read(), `${e.id}: the cells read`);
    assert.ok(outlined.every(r => r.fill === 'none' && /stroke-width="4"/.test(r.extra)), `${e.id}: the cells read are outlined`);
    // The cells holding places the search missed, and only they, are outlined with a dashed line,
    // so they read without colour, and each says how many it missed.
    const dashed = accent.filter(r => /stroke-dasharray/.test(r.extra)), missed = start.missedCells();
    assert.deepEqual(dashed.map(cellOf), missed.map(c => c.cell), `${e.id}: the cells holding missed places`);
    assert.ok(dashed.every(r => r.fill === 'none'), `${e.id}: the missed cells are outlined, not filled`);
    const misses = textsAt(svg, 13);
    assert.deepEqual(misses.map(t => [Math.floor((t.y - top) / side) * n + Math.floor((t.x - left) / side), t.words]), missed.map(c => [c.cell, `${c.missed} missed`]), `${e.id}: each missed cell's label, in its cell`);
    if (missed.length) assert.ok(/dashed yellow/.test(desc), `${e.id}: the description names the dashed cells`);
    // The search point, and the radius round it, where the model puts them.
    const circles = [...svg.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"([^>]*)\/>/g)].map(m => ({ x: Number(m[1]), y: Number(m[2]), r: Number(m[3]), extra: m[4] }));
    const near = (a, b) => Math.abs(a - b) <= 0.1;
    const point = circles.filter(c => /fill="#FFD808"/.test(c.extra) && near(c.x, left + p.x * k) && near(c.y, top + p.y * k));
    assert.equal(point.length, 1, `${e.id}: the search point`);
    const rings = circles.filter(c => /fill="none"/.test(c.extra) && near(c.x, point[0].x) && near(c.y, point[0].y));
    assert.ok(rings.length > 0 && rings.every(c => near(c.r, start.radius * k)), `${e.id}: the ${start.radius} km radius round the point`);
    assert.ok(rings.some(c => /stroke-dasharray/.test(c.extra)), `${e.id}: the radius is dashed, not only coloured`);
    return [...values, ...misses];
  },
  lsm(e, svg, start) {
    const levels = start.levels(), held = start.memtableKeys().length, full = Math.max(start.memtable, ...levels.flat().map(f => f.keys));
    // One row for the memtable, then one per level, level 0 first, each named at its baseline.
    const names = textsAt(svg, 19);
    assert.deepEqual(names.map(t => t.words), ['Memtable', ...levels.map((_, l) => `Level ${l}`)], `${e.id}: row names`);
    assert.deepEqual(names.map(t => t.y), [...names.map(t => t.y)].sort((a, b) => a - b), `${e.id}: rows out of order`);
    const near = (a, b) => Math.abs(a - b) <= 0.2;
    const rowOf = r => names.findIndex(n => near(r.y + r.h, n.y));
    // The memtable: an outline as tall as the keys it flushes at, a bar inside it as tall as the keys it holds.
    const outlines = rectsOf(svg).filter(r => r.fill === 'none');
    assert.equal(outlines.length, 1, `${e.id}: one outline, the memtable's`);
    const [outline] = outlines, unit = outline.h / start.memtable;
    assert.equal(rowOf(outline), 0, `${e.id}: the outline stands on the memtable's row`);
    const bars = rectsOf(svg).filter(r => r.fill === BLUEPRINT.line && rowOf(r) >= 0);
    const inRow = k => bars.filter(b => rowOf(b) === k).sort((a, b) => a.x - b.x);
    const memBars = inRow(0);
    assert.deepEqual(memBars.map(b => Math.round(b.h / unit * 10) / 10), held ? [held] : [], `${e.id}: the memtable's bar`);
    for (const b of memBars) assert.ok(b.x >= outline.x && b.x + b.w <= outline.x + outline.w, `${e.id}: the memtable's bar is inside its outline`);
    // Each level's files, oldest on the left, as tall as their keys on the memtable's scale, each
    // with its count just above its own bar.
    const counts = textsAt(svg, 16), placed = [];
    const over = b => counts.filter(t => t.x > b.x && t.x < b.x + b.w && t.y < b.y && t.y > b.y - 30);
    levels.forEach((files, l) => {
      const row = inRow(l + 1);
      assert.deepEqual(row.map(b => Math.round(b.h / unit * 10) / 10), files.map(f => f.keys), `${e.id}: level ${l}'s bars`);
      row.forEach((b, i) => {
        const said_ = over(b);
        assert.deepEqual(said_.map(t => t.words), [String(files[i].keys)], `${e.id}: level ${l} file ${i + 1}'s count`);
        placed.push(...said_);
      });
    });
    assert.equal(placed.length, counts.length - 1, `${e.id}: a count that sits on no file`);
    // The memtable says what it holds and when it flushes, above its outline.
    const memText = counts.filter(t => !placed.includes(t));
    assert.deepEqual(memText.map(t => t.words), [`${held} of ${start.memtable} keys`], `${e.id}: the memtable's words`);
    assert.ok(memText[0].x >= outline.x && memText[0].x <= outline.x + outline.w && memText[0].y < outline.y, `${e.id}: the memtable's words sit above its outline`);
    // One scale for every bar, and the figure says what full height is.
    const tallest = Math.max(outline.h, ...bars.map(b => b.h));
    assert.ok(near(tallest, full * unit), `${e.id}: the tallest mark is ${tallest} for ${full} keys`);
    const scale = textsAt(svg, 17);
    assert.deepEqual(scale.map(t => t.words), [`Each bar is as tall as the keys it holds, on one scale: full height is ${full} keys.`], `${e.id}: the scale`);
    return [...names, ...placed, ...memText, ...scale];
  },
};

// A figure that stands in for a sandbox where the page had no image: written by
// tools/sandbox-posters.mjs from the model, so it cannot drift from the start state.
test('every generated figure matches its model', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const entries = JSON.parse(fs.readFileSync(path.join(root, 'content/visuals/sandboxes.json'), 'utf8'));
  const generated = entries.filter(e => e.asset === `content/visuals/sandbox-${e.id}.svg`);
  assert.deepEqual(generated.map(e => e.id), ['shard-load-deep-notes', 'shard-load-kafka', 'count-min-big-data', 'count-min-top-k-answer', 'count-min-top-k-breakdown',
    'geo-cells-yelp', 'geo-cells-proximity-search', 'geo-cells-database-indexing', 'lsm-deep-notes']);
  assert.deepEqual(fs.readdirSync(path.join(root, 'content/visuals')).filter(f => f.startsWith('sandbox-')).sort(),
    generated.map(e => `sandbox-${e.id}.svg`).sort(), 'every sandbox-*.svg belongs to an entry');
  for (const e of generated) {
    const svg = fs.readFileSync(path.join(root, e.asset), 'utf8');
    assert.equal(svg, posterFor(e), `${e.asset} is stale: run node tools/sandbox-posters.mjs`);
    assert.equal(posterFor(e), posterFor(structuredClone(e)), 'the same entry gives the same bytes');
    const words = tag => [...svg.matchAll(new RegExp(`<${tag}\\b[^>]*>([^<]*)</${tag}>`, 'g'))].map(m => decode(m[1]));
    const [title, desc, texts] = [words('title'), words('desc'), words('text')];
    assert.equal(title.length, 1, `${e.id} title`);
    assert.equal(desc.length, 1, `${e.id} desc`);
    assert.ok(texts.length > 0, `${e.id} has no <text>`);
    const model = await import(`./template/sandbox/scenes/${e.scene}.model.js`);
    const start = model.create(e.preset), said = model.describe(start), rows = model.tallyRows(start).map(r => r.text);
    for (const row of rows) assert.ok(desc[0].includes(row), `${e.id}: the description lacks "${row}"`);
    assert.ok(FIGURE_CHECKS[e.scene], `${e.id}: no position check for scene ${e.scene}`);
    const placed = FIGURE_CHECKS[e.scene](e, svg, start, rows, desc[0], model).map(t => t.words);
    // The status, under the bars or the grid, is packed into lines that fit the 720-wide figure.
    for (const line of textsAt(svg, 18).filter(t => t.x === 36)) assert.ok(line.words.length <= 66, `${e.id}: "${line.words}" is too long for a line`);
    const known = new Set(digits([said.strong, said.rest, ...rows].join(' ')));
    const rest = [...texts];
    for (const words of placed) rest.splice(rest.indexOf(words), 1);
    for (const text of [...title, ...desc, ...rest]) {
      for (const n of digits(text)) assert.ok(known.has(n), `${e.id}: ${n} in "${text}" is not in the model's start state`);
    }
  }
  assert.equal(posterFor({ ...generated[0], asset: 'LLD/SystemDesign/CoreConcepts/assets/yGa07BWkF-vk.1vvt68f120_0m.svg' }), null);
  assert.deepEqual(Object.keys(POSTERS), ['shard-load', 'count-min', 'geo-cells', 'lsm']);
  assert.throws(() => posterFor({ id: 'x', scene: 'no-such-scene', asset: 'content/visuals/sandbox-x.svg', preset: {} }), /no-such-scene/);
});

// A figure cannot be used, so it never carries the prompt that asks the reader to use the
// controls, whatever that prompt says for the entry's preset (swapped entries included), and
// it keeps every other start sentence.
test('a generated figure drops exactly its model\'s prompt', async () => {
  const entries = JSON.parse(fs.readFileSync(new URL('../content/visuals/sandboxes.json', import.meta.url), 'utf8'));
  for (const e of entries.filter(x => POSTERS[x.scene])) {
    const model = await import(`./template/sandbox/scenes/${e.scene}.model.js`);
    const start = model.create(e.preset), { rest } = model.describe(start), ask = model.prompt(start);
    assert.ok(ask, `${e.id}: the start state has no prompt`);
    assert.ok(rest.endsWith(ask), `${e.id}: the start sentences do not end with "${ask}"`);
    const svg = decode(POSTERS[e.scene](e)), desc = svg.match(/<desc\b[^>]*>([^<]*)<\/desc>/)[1];
    assert.ok(!desc.includes(ask) && !svg.includes(ask), `${e.id}: the figure keeps the prompt "${ask}"`);
    assert.ok(desc.includes(rest.slice(0, -ask.length).trimEnd()), `${e.id}: the description lacks the start sentences before the prompt`);
  }
});

// The prompt closes the start sentences and only those: once the reader has changed
// something, the status no longer asks them to.
test('every contract model\'s prompt closes its start sentences, and only those', async () => {
  const act = { 'shard-load': s => s.send(), 'count-min': s => s.count(), hnsw: s => s.nextQuery(), 'geo-cells': s => s.moveSpot(), lsm: s => s.write() };
  for (const [scene, change] of Object.entries(act)) {
    const model = await import(`./template/sandbox/scenes/${scene}.model.js`);
    const s = model.create();
    assert.ok(model.prompt(s), `${scene}: no prompt at the start`);
    assert.ok(model.describe(s).rest.endsWith(` ${model.prompt(s)}`), `${scene}: the start sentences do not end with the prompt`);
    change(s);
    assert.equal(model.prompt(s), '', `${scene}: a prompt after a change`);
    s.reset();
    assert.ok(model.describe(s).rest.endsWith(` ${model.prompt(s)}`) && model.prompt(s), `${scene}: no prompt after reset`);
  }
});

test('wrap ends on a word longer than the line', async () => {
  const { wrap } = await import('./sandbox-posters.mjs');
  const sentence = `a ${'x'.repeat(50)}`, pieces = wrap(sentence, 20);
  assert.ok(pieces.every(piece => piece.length <= 20), JSON.stringify(pieces));
  assert.equal(pieces.join('').replace(/ /g, ''), sentence.replace(/ /g, ''));
  // A sentence with room to break still breaks at a space.
  assert.deepEqual(wrap('one two three four', 9), ['one two', 'three', 'four']);
});

test('model helpers: counted, capital, within and checkPreset', async () => {
  const { counted, capital, within, checkPreset } = await import('./template/sandbox/model.js');
  assert.equal(counted(1, 'file'), '1 file');
  assert.equal(counted(3, 'file'), '3 files');
  assert.equal(counted(0, 'file'), '0 files');
  assert.equal(capital('shard'), 'Shard');
  within([1, 2, 4], 2, 'width');
  assert.throws(() => within([1, 2, 4], 3, 'width'), { name: 'RangeError', message: 'width must be one of 1, 2, 4' });
  checkPreset('lsm', {}, ['a']);
  checkPreset('lsm', { a: 1, b: 2 }, ['a', 'b']);
  checkPreset('lsm', Object.create(null), ['a']);
  for (const bad of [null, [], 'a', 3, new Date(0)]) {
    assert.throws(() => checkPreset('lsm', bad, ['a']), { name: 'RangeError', message: 'lsm preset must be a plain object' }, String(bad));
  }
  assert.throws(() => checkPreset('lsm', { a: 1, c: 2, d: 3 }, ['a', 'b']), { name: 'RangeError', message: 'unknown lsm preset field: c, d' });
});

test('every contract model takes its helpers from model.js', async () => {
  for (const scene of ['shard-load', 'count-min', 'hnsw', 'geo-cells', 'lsm']) {
    const source = fs.readFileSync(path.join(SCENES, `${scene}.model.js`), 'utf8');
    for (const copy of ['const counted', 'const capital', 'const within', 'const plain']) {
      assert.ok(!source.includes(copy), `${scene}.model.js keeps its own ${copy.slice(6)}`);
    }
    assert.match(source, /from '\.\.\/model\.js'/, `${scene}.model.js does not import model.js`);
  }
  // The ring still exports counted, and it is the shared one.
  const shared = await import('./template/sandbox/model.js');
  assert.equal((await import('./template/sandbox/scenes/hash-ring.model.js')).counted, shared.counted);
});

test('no scene keeps its own dispose list, easing or pixel scale', () => {
  for (const scene of sceneNames()) {
    const source = fs.readFileSync(path.join(SCENES, `${scene}.js`), 'utf8');
    for (const copy of ['const made', '(value - goal) * Math.exp(', 'clientWidth /']) {
      assert.ok(!source.includes(copy), `${scene}.js keeps "${copy}"`);
    }
  }
});

test('calibration is measured once per scene and preset', async () => {
  const sandbox = await import('./calibrate-sandbox.mjs');
  const first = await sandbox.calibrate('count-min', {}), again = await sandbox.calibrate('count-min', {});
  // The same result, handed out as a copy (see "calibrate measures a scene and preset once").
  assert.deepEqual(again, first);
  assert.equal(sandbox.quantile([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(sandbox.quantile([1, 2, 3, 4], 0.25), 1.75);
  const ring = fs.readFileSync(new URL('./calibrate-hash-ring.mjs', import.meta.url), 'utf8');
  assert.ok(!/function quantile/.test(ring), 'the ring calibration keeps its own quantile');
  assert.match(ring, /import \{[^}]*\bquantile\b[^}]*\} from '\.\/calibrate-sandbox\.mjs'/);
});

import './sandbox-shard-load.test.mjs';
import './sandbox-count-min.test.mjs';
import './sandbox-hnsw.test.mjs';
import './sandbox-geo-cells.test.mjs';
import './sandbox-lsm.test.mjs';
