# 3D Sandbox Figures Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A reader on either consistent hashing page can add and remove databases, add keys and change the virtual-node count in a live three.js hash ring that replaces the static diagram on demand, with every shown number computed from the live model.

**Architecture:** A registry (`content/visuals/sandboxes.json`) marks an ordinary markdown image as having a sandbox. The build wraps it in the existing figure frame with `data-sandbox` and, on those pages only, adds one stylesheet and one module script. The loader imports three.js, a shared kit and one scene module on demand, and swaps the scene in for the static figure. Each scene is a pure model (testable in Node) plus a view built on the kit.

**Tech Stack:** Node 22+ ES modules, `marked`, `puppeteer` (already present), `three@0.187.0`, `esbuild@0.28.2` (three.js minifier only), `node:test`, hand-written browser JavaScript and CSS. No framework and no bundling of the site's own code.

**Spec:** `docs/superpowers/specs/2026-12-24-3d-sandbox-figures-design.md`

## Global Constraints

- Work on branch `feature/3d-sandbox-figures`. Commit at the end of every task. Never push.
- Never edit `site/`. Never edit anything under `LLD/**` or `DSA/**`.
- Dependencies are exact pins in `tools/package.json`: `"three": "0.187.0"`, `"esbuild": "0.28.2"`. Nothing is fetched from a CDN at build time or run time.
- The site's own modules are not bundled. No sandbox module imports three.js by specifier. three.js arrives only as the `THREE` object the loader passes in, and is always written `THREE.Name` so the export list can be checked by text.
- Blueprint look: stage `#1C4C86`, line work and labels `#EAF3FF`, grid `#4C7FBE` and `#3767A6`. Database colours in order DB1 to DB6: `#79C3F0`, `#F29BB0`, `#6FCFA9`, `#FFD808`, `#B79CF0`, `#F5A65B`. No look switcher. The stage keeps these colours in both site themes.
- Hash ring limits: 1 to 6 databases, 30 keys at the start, 10 per "Drop 10 more keys", 60 at most. Virtual-node stops: `1, 2, 3, 4, 8, 16, 32, 64`.
- Positions run 0 to 99.99. Virtual nodes are named `DB1-vn1`, `DB1-vn2`, … Keys are named `<seed><index>`. Every position comes from the hash. The hash function and these names are never tuned to improve a result.
- Every number shown to the reader is computed from the current model. No result text is hard-coded.
- Nothing moves on its own. Motion follows a reader's action and settles within 2 seconds. The render loop draws only while something is moving or being dragged, and stops when the figure is off-screen or the tab is hidden. With `prefers-reduced-motion: reduce`, coins and camera jump to their end state.
- Budgets, gzip level 9: loader 3,072 bytes. Kit, scene, model and stylesheet together 20,480 bytes. three.js as built 204,800 bytes. A page with no sandbox references nothing under `/assets/sandbox/` or `/assets/vendor/`.
- Module URLs change when their content changes. Correct updates must not depend on cache headers.
- Reader-facing copy uses short plain sentences and no em dashes.
- Browser code is `javascript` (`.js`). Node tooling is `.mjs`.
- Before claiming the plan done, all of these pass, in this order:

  ```bash
  node tools/check-dsa.mjs
  python3 tools/check-python.py
  node tools/check-motion.mjs
  node --test tools/sandbox.test.mjs
  cd tools && node render-diagrams.mjs && node build-site.mjs && cd ..
  node tools/check-site.mjs
  node --test tools/sandbox-browser.test.mjs
  node tools/check-sandbox.mjs
  ```

## Review Focus

Each line names an input the spec implies and the behaviour a reader would expect. The test for each is in the task named in brackets.

1. **The WebGL context is lost after mounting** (GPU reset, long-backgrounded phone tab). The figure goes back to the static diagram with the "could not load" line, not a frozen or blank canvas. [Task 4]
2. **A 360 px wide phone.** No sideways page scroll, the stage keeps its 4:3 shape, the controls wrap. [Task 4, Task 5]
3. **Fast repeated input.** Dragging the slider across every stop and pressing Add and Remove before the last change has settled leaves the tally and status equal to the model, with no errors, and it still settles. [Task 5]
4. **More than one sandbox on a page, and a sandbox figure opened in the zoom dialog while showing its diagram.** Both mount, no element id is duplicated, and the sandbox toggle is not offered inside the dialog. [Task 4]
5. **A preference changes while the sandbox is open.** Reduced motion switched on mid-session makes the next change jump. Switching the site theme restyles the controls without a reload. [Task 4]

---

### Task 1: Hash ring model

**Files:**
- Create: `tools/template/sandbox/scenes/hash-ring.model.js`
- Create: `tools/calibrate-hash-ring.mjs`
- Test: `tools/sandbox.test.mjs` (create)

**Interfaces:**
- Consumes: nothing.
- Produces, all exported from `hash-ring.model.js`, with no DOM and no three.js:
  - `LIMITS = { minServers: 1, maxServers: 6, startKeys: 30, keyBatch: 10, maxKeys: 60 }`
  - `VNODE_STOPS = [1, 2, 3, 4, 8, 16, 32, 64]`
  - `COLORS`: the six database colours, in order.
  - `KEY_SEED`: string, chosen in Step 5.
  - `hash32(text: string) → number`: unsigned 32-bit. FNV-1a over UTF-16 code units, then the murmur3 finaliser (`h ^= h>>>16; h = imul(h, 0x85ebca6b); h ^= h>>>13; h = imul(h, 0xc2b2ae35); h ^= h>>>16`).
  - `positionOf(name: string) → number`: `Math.floor(hash32(name) / 4294967296 * 10000) / 100`.
  - `createRing({ servers = 3, virtualNodes = 3, keySeed = KEY_SEED } = {}) → Ring`: databases `DB1…DBn`, positions `positionOf('DBn-vnK')` for K from 1, `LIMITS.startKeys` keys named `keySeed + i` with `hash = hash32(name)` and `pos = positionOf(name)`.
  - `ringFrom({ servers: [{ id, positions }], keys: [{ id, hash, pos }] }) → Ring`: explicit state, for tests. Colours are assigned by list order.
  - `Ring` members:
    - `servers: [{ id, color, positions: number[] }]` in insertion order. `keys: [{ id, hash, pos }]`. `virtualNodes: number`. `version: number`, raised by every change. `last: Report | null`.
    - `vnodes() → [{ id, serverId, color, pos }]` sorted by `pos`.
    - `ownerOf(pos) → vnode | null`: the first virtual node with `vnode.pos >= pos`, else the first one.
    - `assignment() → Map<keyId, { vnode, slot }>`: `slot` is the key's height in that node's stack, in key order.
    - `counts() → Map<serverId, number>`. `shares() → Map<serverId, number>` from arc lengths, summing to 1. `spread() → number`: largest share minus smallest, in percentage points.
    - `addServer() → Report | null`: adds the lowest unused `DBn` with colour `COLORS[n-1]` and hashed positions. `null` at six.
    - `removeServer(id) → Report | null`: `null` when one database is left or the id is unknown.
    - `addKeys() → Report | null`: adds up to `LIMITS.keyBatch` keys, never past `maxKeys`. `null` at the maximum.
    - `setVirtualNodes(n) → Report`: throws `RangeError` unless `n` is in `VNODE_STOPS`. Re-derives every position.
    - `reset() → Report`: back to the state `createRing` was called with.
  - `Report` shapes:
    - `{ kind: 'add' | 'remove', serverId, total, moved, movedModulo, transfers: Map<serverId, number> }`. `moved` counts keys whose owning database changed. `movedModulo` counts keys whose `servers[key.hash % servers.length].id` changed across the same change. `transfers` is, for `remove`, how many keys each remaining database received and, for `add`, how many the new database took from each. Zero entries are omitted. Order follows `servers`.
    - `{ kind: 'keys', added, total }`, `{ kind: 'vnodes', virtualNodes, spread, previousSpread }`, `{ kind: 'reset' }`.
  - `describe(ring) → { strong: string, rest: string }` and `tallyRows(ring) → [{ id, color, text, fraction }]`: the reader-facing sentences. Exact copy:

    | `ring.last` | `strong` | `rest` |
    |---|---|---|
    | `null` or `reset` | `30 keys on 3 databases.` (`1 database.` when one) | `Remove a database and watch which stacks move.` |
    | `remove` | `Removing DB2 moved 9 of 30 keys.` | `With hash mod N, the same change would have moved 19 of 30. DB2's keys went to DB1 (6) and DB3 (3).` With no keys moved the second sentence is `DB2 held no keys.` |
    | `add` | `Adding DB4 moved 6 of 30 keys.` | `With hash mod N, the same change would have moved 22 of 30. DB4 took keys from DB1 (3), DB2 (2) and DB3 (1).` With none: `DB4 took no keys.` |
    | `keys` | `10 more keys, 40 in all.` | `Each one walked clockwise to the first virtual node after its position.` |
    | `vnodes` | `8 virtual nodes per database.` (`1 virtual node per database.`) | `Shares now run from 21% to 44%, a spread of 23 points. Before, the spread was 31 points.` |

    Lists join as `A (6)`, `A (6) and B (3)`, `A (6), B (2) and C (1)`. Percentages and points are `Math.round`ed. A tally row's `text` is `DB1 owns 31% of the ring, holds 9` and its `fraction` is that database's key count divided by the largest count (at least 1).
- Produces, from `tools/calibrate-hash-ring.mjs`:
  - `SEEDS`: `'key-0-'` … `'key-999-'`.
  - `removalCounts(keySeed) → number[7]`: `moved` when each database is removed in turn from a fresh `createRing({ servers: 3, virtualNodes: 3, keySeed })` (three numbers) and from `createRing({ servers: 4, virtualNodes: 3, keySeed })` (four numbers).
  - `chooseSeed() → string`: computes `removalCounts` for every seed and, per case, the quartiles Q1 and Q3 across seeds. Returns the lowest-numbered seed whose seven counts all lie within `[Q1, Q3]`. If there is none, returns the seed with the smallest worst-case `|count − median| / max(1, Q3 − Q1)`.
  - Run directly (`node tools/calibrate-hash-ring.mjs`), it prints the chosen seed, its seven counts and the seven `[Q1, median, Q3]` triples.

- [ ] **Step 1: Write the failing tests**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRing, ringFrom, hash32, positionOf, describe, tallyRows,
  LIMITS, VNODE_STOPS, COLORS, KEY_SEED } from './template/sandbox/scenes/hash-ring.model.js';
import { chooseSeed } from './calibrate-hash-ring.mjs';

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
  const r = hashed.setVirtualNodes(1);
  const shares = [...hashed.shares().values()].map(s => Math.round(s * 100));
  assert.deepEqual(describe(hashed), { strong: '1 virtual node per database.',
    rest: `Shares now run from ${Math.min(...shares)}% to ${Math.max(...shares)}%, a spread of ${Math.round(r.spread)} points. Before, the spread was ${Math.round(r.previousSpread)} points.` });
  const added = hashed.addServer();
  assert.match(describe(hashed).strong, new RegExp(`^Adding DB4 moved ${added.moved} of 40 keys\\.$`));
  assert.match(describe(hashed).rest, added.moved ? /DB4 took keys from DB\d \(\d+\)/ : /DB4 took no keys\.$/);
});

test('the starting key set is typical, not flattering', () => {
  assert.equal(KEY_SEED, chooseSeed());
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tools/sandbox.test.mjs`
Expected: FAIL, cannot find module `hash-ring.model.js`.

- [ ] **Step 3: Implement `hash-ring.model.js`** to the Interfaces block, with `KEY_SEED = 'key-0-'` for now.

- [ ] **Step 4: Implement `tools/calibrate-hash-ring.mjs`** to the Interfaces block. Guard the printing with `import.meta.url === pathToFileURL(process.argv[1]).href` so importing it prints nothing.

- [ ] **Step 5: Choose the seed**

Run: `node tools/calibrate-hash-ring.mjs`
Set `KEY_SEED` to the printed seed. Above it, write a comment that records the command, the seven counts and the seven `[Q1, median, Q3]` triples it printed, and says the seed was chosen to be typical.

- [ ] **Step 6: Run the tests and see them pass**

Run: `node --test tools/sandbox.test.mjs`
Expected: PASS, 11 tests.

- [ ] **Step 7: Commit**

```bash
git add tools/template/sandbox/scenes/hash-ring.model.js tools/calibrate-hash-ring.mjs tools/sandbox.test.mjs
git commit -m "Sandbox: hash ring model with calibrated start keys"
```

---

### Task 2: Sandbox registry and figure markup

**Files:**
- Create: `tools/sandbox-registry.mjs`
- Modify: `tools/figure-markup.mjs` (`renderFigure`, lines 30-49)
- Test: `tools/sandbox.test.mjs`

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces:
  - `validateSandboxes(entries, { walkthroughAssets: Set<string>, sceneExists: (scene) => boolean, assetExists: (asset) => boolean }) → Map<asset, entry>`. Throws an `Error` whose message starts with `sandboxes.json: ` and names the entry id for: a missing or empty `id`, `scene`, `asset`, `title` or `description`; an `id` that does not match `/^[a-z0-9-]+$/`; a duplicate `id`; a duplicate `asset`; an asset that is also in `walkthroughAssets`; `sceneExists(scene)` false; `assetExists(asset)` false. `preset` is optional and passed through.
  - `loadSandboxes(repoRoot) → Map<asset, entry>`: reads `content/visuals/sandboxes.json` (an absent file means no entries) and `content/visuals/walkthroughs.json`. A scene exists when `tools/template/sandbox/scenes/<scene>.js` exists.
  - `renderFigure({ …, sandbox })`: when `sandbox` is given the `<figure>` has class `content-figure has-sandbox` and `data-sandbox="<id>"`, the caption is `sandbox.description`, and the entry is embedded after the transcript as `<script type="application/json" class="figure-sandbox">` holding `{ id, scene, title, description, preset }` with `<` written as `\u003c`. Passing both `walkthrough` and `sandbox` throws.

- [ ] **Step 1: Write the failing tests** (append to `tools/sandbox.test.mjs`)

```js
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

test('a sandbox figure is the static figure plus a mount point and its entry', () => {
  const markup = renderFigure({ id: 'f1', title: 'Change the ring', src: '/a.svg', alt: 'A ring', kind: 'Interactive sandbox',
    labels: ['DB1'], sandbox: entry({ description: 'Add </script> a database' }) });
  assert.match(markup, /<figure class="content-figure has-sandbox" id="f1" data-sandbox="ring-a"/);
  assert.match(markup, /<img src="\/a\.svg" alt="A ring"/);
  assert.match(markup, /<figcaption id="f1-caption">Add &lt;\/script&gt; a database<\/figcaption>/);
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
```

- [ ] **Step 2: Run and see them fail**

Run: `node --test tools/sandbox.test.mjs`
Expected: FAIL, cannot find module `sandbox-registry.mjs`.

- [ ] **Step 3: Implement `tools/sandbox-registry.mjs`** to the Interfaces block.

- [ ] **Step 4: Extend `renderFigure`** in `tools/figure-markup.mjs` to the Interfaces block. Output for calls without `sandbox` must stay byte-identical.

- [ ] **Step 5: Run and see them pass, and confirm the existing figure tests still pass**

Run: `node --test tools/sandbox.test.mjs tools/visuals.test.mjs`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add tools/sandbox-registry.mjs tools/figure-markup.mjs tools/sandbox.test.mjs
git commit -m "Sandbox: registry validation and figure markup"
```

---

### Task 3: three.js build and the sandbox asset pipeline

**Files:**
- Modify: `tools/package.json`, `tools/package-lock.json`
- Create: `tools/sandbox-three-entry.mjs`, `tools/sandbox-assets.mjs`
- Test: `tools/sandbox.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces, from `tools/sandbox-assets.mjs`:
  - `SANDBOX_SOURCE`: absolute path of `tools/template/sandbox`.
  - `sandboxUrls({ sourceDir = SANDBOX_SOURCE } = {}) → { base, loader, css, three }`. `base` is `/assets/sandbox/<h>/` where `<h>` is the first 10 hex characters of the SHA-1 over every `.js` and `.css` file under `sourceDir`, taken in sorted relative-path order as `path + '\0' + bytes`. `loader` is `base + 'loader.js'`, `css` is `base + 'sandbox.css'`. `three` is `/assets/vendor/three-<version>.<h2>.min.js`, where `<version>` is read from `tools/node_modules/three/package.json` and `<h2>` is the first 8 hex characters of the SHA-1 of `version + '\0' + bytes of sandbox-three-entry.mjs`.
  - `buildSandboxAssets(siteDir, { sourceDir = SANDBOX_SOURCE } = {}) → { base, loader, css, three, files: string[] }`. Synchronous. Deletes `<siteDir>/assets/sandbox` and `<siteDir>/assets/vendor`, copies every `.js` and `.css` under `sourceDir` to `<siteDir>` + `base` keeping subfolders, and writes the three.js module with `esbuild.buildSync({ entryPoints: [entry], bundle: true, minify: true, format: 'esm', target: 'es2020', legalComments: 'eof', outfile })`. `files` lists what it wrote, site-relative.
  - `sandboxHead(urls) → string`: `<link rel="stylesheet" href="${urls.css}">`.
  - `sandboxScript(urls) → string`: `<script type="module" src="${urls.loader}" data-sandbox-loader data-three="${urls.three}"></script>`.
- Produces, `tools/sandbox-three-entry.mjs`: one statement, `export { … } from 'three';`. Start with: `AmbientLight, BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry, DirectionalLight, DoubleSide, EdgesGeometry, Float32BufferAttribute, Group, InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, OrthographicCamera, PolarGridHelper, Scene, TorusGeometry, Vector3, WebGLRenderer`. Later tasks add and remove names.

- [ ] **Step 1: Add the dependencies**

Run: `cd tools && npm install --save-exact three@0.187.0 esbuild@0.28.2 && cd ..`
Expected: `tools/package.json` lists `"three": "0.187.0"` and `"esbuild": "0.28.2"` under `dependencies`.

- [ ] **Step 2: Write the failing tests** (append to `tools/sandbox.test.mjs`)

```js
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
```

- [ ] **Step 3: Run and see them fail**

Run: `node --test tools/sandbox.test.mjs`
Expected: FAIL, cannot find module `sandbox-assets.mjs`.

- [ ] **Step 4: Create `tools/sandbox-three-entry.mjs` and implement `tools/sandbox-assets.mjs`** to the Interfaces block.

- [ ] **Step 5: Run and see them pass**

Run: `node --test tools/sandbox.test.mjs`
Expected: PASS. Note the gzip size of the three.js file for the task report.

- [ ] **Step 6: Commit**

```bash
git add tools/package.json tools/package-lock.json tools/sandbox-three-entry.mjs tools/sandbox-assets.mjs tools/sandbox.test.mjs
git commit -m "Sandbox: pinned three.js build and content-versioned asset folder"
```

---

### Task 4: Loader, kit, stylesheet and the dev harness

**Files:**
- Create: `tools/template/sandbox/loader.js`, `tools/template/sandbox/kit.js`, `tools/template/sandbox/sandbox.css`
- Create: `tools/sandbox-dev.mjs`, `tools/sandbox-browser.mjs`, `tools/sandbox-fixtures/scenes/probe.js`
- Modify: `tools/sandbox-three-entry.mjs` (names the kit uses)
- Test: `tools/sandbox-browser.test.mjs` (create), `tools/sandbox.test.mjs`

**Interfaces:**
- Consumes: `renderFigure` with `sandbox` (Task 2); `buildSandboxAssets`, `sandboxHead`, `sandboxScript` (Task 3).
- Produces, **loader DOM contract** (`loader.js`, no exports):
  - It handles every `figure[data-sandbox]` and reads the entry from `.figure-sandbox`. The three.js URL comes from `script[data-sandbox-loader]`'s `data-three`. Scene and kit URLs are relative to `import.meta.url`: `./kit.js`, `./scenes/<scene>.js`.
  - `figure.dataset.sandboxState` is absent until the loader has decided something about that figure, and then is one of `static`, `waiting`, `loading`, `ready`, `failed`. A figure that is simply waiting to come near the viewport has no state yet.
  - No WebGL2 context: `static`. Nothing is added to the figure.
  - `navigator.connection?.saveData === true`: `waiting`. A `<div class="sandbox-note">` holding `<button type="button" class="sandbox-load">Load the 3D sandbox</button>` is added after the `figcaption`. Nothing is fetched until it is pressed.
  - Otherwise the figure loads when it comes within `300px` of the viewport (`IntersectionObserver`, `rootMargin: '300px'`).
  - Loading: `loading`, then `Promise.all` of the three imports, `kit = createKit(THREE)`, a `<div class="sandbox-host" hidden>` inserted after `.figure-viewport`, `await scene.mount(host, { kit, THREE, preset, reducedMotion })`, two animation frames, then: `.figure-viewport` hidden, host shown, `.figure-expand` hidden, a `<button type="button" class="sandbox-toggle" aria-pressed="false">Show the diagram</button>` inserted before `.figure-expand`, state `ready`.
  - The toggle swaps host and viewport. While the diagram shows, its text is `Show the sandbox`, `aria-pressed` is `true` and `.figure-expand` is visible again.
  - The swap must not move what the reader is looking at. The loader records the figure's bottom edge before the swap and again one frame after it. If that edge was above the top of the viewport and has moved, the loader scrolls by the difference.
  - Failure, meaning a rejected import, a `mount` that throws, or a `sandbox:lost` event from the host: the scene is disposed if mounted, host and toggle are removed, viewport and expand link are shown, state `failed`, and `<p class="sandbox-note" role="status">The 3D sandbox could not load. The diagram above still shows the idea.</p>` is added once after the `figcaption`.
- Produces, **kit** (`kit.js`):
  - `BLUEPRINT = { stage: '#1C4C86', line: '#EAF3FF', grid: '#4C7FBE', gridMinor: '#3767A6' }`. The module touches no DOM at import time, so Node can import it.
  - `createKit(THREE) → kit`.
  - `kit.stage(host, { label, radius }) → Stage`. Appends `<div class="sandbox-stage" tabindex="0" role="group" aria-label="${label}" aria-describedby="<hint id>">` holding the canvas (`aria-hidden="true"`), `<div class="sandbox-labels" aria-hidden="true">` and `<p class="sandbox-hint" id="<hint id>">Drag to turn the view. With the keyboard, focus the view and use the arrow keys. Home resets it.</p>`. The hint id is unique per stage.
    - `Stage.el`, `Stage.scene` (background `BLUEPRINT.stage`, an ambient and a directional light, a polar grid of `radius + 3` already added), `Stage.reducedMotion` (boolean, follows the media query live).
    - `Stage.label(text, className, getPosition: () => THREE.Vector3) → { el, remove() }`: an HTML label kept over that 3D point.
    - `Stage.onFrame(fn: (dt: number) => boolean) → () => void`: `fn` runs each drawn frame with `dt` in seconds, capped at 0.1, and returns `true` while it still needs frames. The return value unsubscribes.
    - `Stage.invalidate()`: ask for a frame. Starts the loop if it is idle.
    - `Stage.dispose()`: stops the loop, removes observers and listeners, disposes the renderer, removes the stage element.
    - Camera: orthographic, sized so a sphere of `radius` fits at any stage shape, yaw `-0.55`, pitch `0.62`. Pointer drag turns it. Arrow Left and Right change yaw by `0.1`, Up and Down change pitch by `0.06`, pitch clamped to `[0.25, 1.2]`, Home and double-click reset. Those keys call `preventDefault` only while the stage has focus.
    - Loop rules: draws only while a frame callback returned `true`, the camera is easing, or a drag is in progress. Stops when the stage is off-screen (`IntersectionObserver`) or `document.hidden`. `Stage.el.dataset.settled` is `"false"` while the loop runs and `"true"` when it is idle.
    - Pixel ratio capped at 2. A `ResizeObserver` keeps the canvas sized to the stage. On `webglcontextlost` the stage dispatches a bubbling `sandbox:lost` event on `host`.
  - `kit.solid(color) → THREE.Material` (Lambert, flat colour) and `kit.outline(geometry) → THREE.LineSegments` in `BLUEPRINT.line`.
  - `kit.controls(host) → Controls`. Appends `<div class="sandbox-controls">`.
    - `Controls.button(text, { action, primary = false }) → HTMLButtonElement` with `data-action="${action}"`.
    - `Controls.stops({ name, label, stops, value, valueText: (stop) => string }) → { input, value, set(stop), onChange(fn) }`: a native range input over stop indexes with `data-control="${name}"`, reporting changes on the `input` event, a visible `<label>` and `<output>`, and `aria-valuetext` from `valueText`. Its `id` is unique per page.
    - `Controls.group(label) → HTMLElement`: `role="group"` with that `aria-label`.
    - `Controls.tally() → { set(rows: [{ color, text, fraction }]) }`: one `.sandbox-tally-row` per row with a colour swatch, the text and a bar.
    - `Controls.status() → { set({ strong, rest }) }`: `<div class="sandbox-status" aria-live="polite" aria-atomic="true">` holding `<strong>` followed by the rest as text.
    - `Controls.note(text) → HTMLParagraphElement` with class `sandbox-note`.
- Produces, **stylesheet** (`sandbox.css`): `.sandbox-stage { aspect-ratio: 4 / 3; background: #1C4C86; }` at every width and in both themes; controls, tally, status and note styled from the site's tokens, with `html[data-theme="dark"]` rules beside them; visible focus on the stage; `.figure-dialog .sandbox-toggle { display: none; }`; `[hidden]` respected on `.figure-viewport`, `.sandbox-host` and `.figure-expand`.
- Produces, **scene contract**: a scene module exports `mount(host, { kit, THREE, preset, reducedMotion }) → { dispose() }` (it may return a promise).
- Produces, **dev harness** (`tools/sandbox-dev.mjs`):
  - `startHarness({ figures = [{ scene: 'hash-ring', preset: { servers: 3, virtualNodes: 3 } }], fixtures = false, port = 0 } = {}) → Promise<{ url, close() }>`. Serves one page: `theme.js`, `figures.css`, `theme.css`, `sandboxHead`, an `<h1>`, a 1,400 px tall spacer, one `renderFigure` sandbox figure per entry (ids `harness-0`, `harness-1`, …, poster `content/visuals/virtual-node-ring.svg`), a `<p id="after">` marker, a 2,400 px tall spacer, `figures.js`, `sandboxScript`. Sandbox files come from `tools/template/sandbox`, and from `tools/sandbox-fixtures` first when `fixtures` is true. three.js is built once into the OS temp folder.
  - Run directly (`node tools/sandbox-dev.mjs [scene]`), it listens on port 8900 and prints the URL.
- Produces, **browser helper** (`tools/sandbox-browser.mjs`):
  - `launchBrowser() → Promise<Browser>`: Puppeteer with `executablePath` taken from `CHROME_PATH` only if that file exists, and args `--no-sandbox --disable-dev-shm-usage --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`.
  - `openPage(browser, url, { width = 1200, height = 900, before } = {}) → Promise<Page>`: runs `before(page)` ahead of navigation, and collects uncaught errors and console errors on `page.problems: string[]`.
  - `showFigure(page, index = 0)`: scrolls that figure into view. `waitState(page, state, index = 0, timeout = 15000)`. `waitSettled(page, index = 0, timeout = 4000)`: resolves when that figure's `.sandbox-stage` has `data-settled="true"`.
  - `serveDir(dir) → Promise<{ url, close() }>`: static server that maps `/path/` to `/path/index.html`.
- Produces, **probe fixture** (`tools/sandbox-fixtures/scenes/probe.js`): a scene built only from kit members: a stage with one box and one label at `(2, 0, 0)`, and `kit.controls` with a status and a button `data-action="go"` that animates the box for 300 ms (instantly under reduced motion) and then sets the status to `moved N` with a counter. `preset.throw === true` makes `mount` throw. It sets `window.__probe = { mounts, disposed }` counts.

- [ ] **Step 1: Write the failing browser tests** (`tools/sandbox-browser.test.mjs`)

```js
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness } from './sandbox-dev.mjs';
import { launchBrowser, openPage, showFigure, waitState, waitSettled } from './sandbox-browser.mjs';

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
    assert.equal(await page.$eval('.sandbox-toggle', b => `${b.textContent}|${b.getAttribute('aria-pressed')}`), 'Show the sandbox|true');
    await page.click('.figure-expand');
    assert.ok(!(await visible(page, '.figure-dialog .sandbox-toggle')));
    await page.click('.figure-dialog [data-close]');
    await page.click('.sandbox-toggle');
    assert.ok(await visible(page, '.sandbox-host canvas'));
  }));

test('without WebGL the figure stays exactly as built', () =>
  harness([probe()], async page => {
    await showFigure(page); await waitState(page, 'static');
    assert.equal(await page.$('.sandbox-host, .sandbox-note, .sandbox-toggle'), null);
    assert.ok(await visible(page, '.figure-viewport'));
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
  }, { before: page => page.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } })) }));

const FAILED = 'The 3D sandbox could not load. The diagram above still shows the idea.';
const assertFailed = async page => {
  await waitState(page, 'failed');
  assert.ok(await visible(page, '.figure-viewport'));
  assert.ok(await visible(page, '.figure-expand'));
  assert.equal(await page.$('.sandbox-host, .sandbox-toggle'), null);
  assert.deepEqual(await page.$$eval('p.sandbox-note', ps => ps.map(p => p.textContent)), [FAILED]);
};

test('a scene that cannot be fetched leaves the diagram and says so', async () => {
  const server = await startHarness({ figures: [{ scene: 'missing', preset: {} }], fixtures: true });
  const page = await openPage(browser, server.url);
  try { await showFigure(page); await assertFailed(page); } finally { await page.close(); await server.close(); }
});

test('a scene that throws while mounting leaves the diagram and says so', async () => {
  const server = await startHarness({ figures: [probe({ throw: true })], fixtures: true });
  const page = await openPage(browser, server.url);
  try { await showFigure(page); await assertFailed(page); } finally { await page.close(); await server.close(); }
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

test('reduced motion switched on while open makes the next change jump', () =>
  harness([probe()], async page => {
    await showFigure(page); await waitState(page, 'ready'); await waitSettled(page);
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await page.click('[data-action="go"]');
    await waitSettled(page, 0, 150);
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
```

- [ ] **Step 2: Write the failing unit tests** (append to `tools/sandbox.test.mjs`)

```js
import { BLUEPRINT } from './template/sandbox/kit.js';
import { SANDBOX_SOURCE } from './sandbox-assets.mjs';

const luminance = hex => { const [r, g, b] = hex.slice(1).match(/../g).map(c => parseInt(c, 16) / 255)
  .map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const sandboxFiles = (dir = SANDBOX_SOURCE) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? sandboxFiles(path.join(dir, e.name)) : /\.(js|css)$/.test(e.name) ? [path.join(dir, e.name)] : []);

test('labels and database colours are readable on the blue stage', () => {
  assert.equal(BLUEPRINT.stage, '#1C4C86');
  assert.ok(contrast(BLUEPRINT.line, BLUEPRINT.stage) >= 4.5);
  for (const color of COLORS) assert.ok(contrast(color, BLUEPRINT.stage) >= 3, color);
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
```

- [ ] **Step 3: Run and see them fail**

Run: `node --test tools/sandbox.test.mjs tools/sandbox-browser.test.mjs`
Expected: FAIL, cannot find module `kit.js` and `sandbox-dev.mjs`.

- [ ] **Step 4: Implement `tools/sandbox-browser.mjs` and `tools/sandbox-dev.mjs`** to the Interfaces block.

- [ ] **Step 5: Implement `kit.js` and `sandbox.css`** to the Interfaces block. Add any three.js names the kit needs to `tools/sandbox-three-entry.mjs`.

- [ ] **Step 6: Implement `loader.js`** to the loader DOM contract.

- [ ] **Step 7: Implement `tools/sandbox-fixtures/scenes/probe.js`** to the Interfaces block.

- [ ] **Step 8: Run and see them pass**

Run: `node --test tools/sandbox.test.mjs tools/sandbox-browser.test.mjs`
Expected: PASS. If the browser tests report state `static` everywhere, software WebGL is not starting: fix the launch flags in `launchBrowser`, do not weaken the tests.

- [ ] **Step 9: Check the kit against two other scenes on paper**

For each `kit` member, write one line in the task report saying how a quorum-replication scene (replicas as columns, height is the version held) and a Kafka consumer-group scene (partitions as lanes, height is lag) would use it. Move any member neither would use into the scene that needs it (Task 5).

- [ ] **Step 10: Commit**

```bash
git add tools/template/sandbox/loader.js tools/template/sandbox/kit.js tools/template/sandbox/sandbox.css \
  tools/sandbox-dev.mjs tools/sandbox-browser.mjs tools/sandbox-fixtures tools/sandbox-three-entry.mjs \
  tools/sandbox.test.mjs tools/sandbox-browser.test.mjs
git commit -m "Sandbox: loader, shared kit, stylesheet and dev harness"
```

---

### Task 5: Hash ring scene

**Files:**
- Create: `tools/template/sandbox/scenes/hash-ring.js`
- Modify: `tools/template/sandbox/sandbox.css` (scene-specific rules only if needed), `tools/sandbox-three-entry.mjs`
- Test: `tools/sandbox-browser.test.mjs`

**Interfaces:**
- Consumes: the model (Task 1): `createRing`, `describe`, `tallyRows`, `LIMITS`, `VNODE_STOPS`. The kit and scene contract (Task 4).
- Produces: `mount(host, { kit, THREE, preset, reducedMotion }) → { dispose() }` with `preset = { servers, virtualNodes }`.
  - Stage label: `Hash ring with ${n} databases. The controls and totals below describe it.`
  - Picture, as in the spec's "What the owner saw": a ring track with ticks every 10 positions and clockwise arrows; a coloured arc band for the range each virtual node owns; one pedestal per virtual node in its database's colour; one coin per key. A stack's height is the number of keys that virtual node holds.
  - Motion: a new coin drops above its own position, walks the outer lane clockwise to its owner and joins the stack. A re-homed coin walks the shorter way round. Under reduced motion everything jumps.
  - Above 18 virtual nodes in total, `.sandbox-stage` gets class `is-crowded`, per-node labels are hidden and pedestals shrink.
  - Pedestals and coins are drawn with `THREE.InstancedMesh`.
  - Controls, in this order: `Add a database` (`data-action="add"`, primary), `Drop 10 more keys` (`data-action="keys"`), `Reset` (`data-action="reset"`), the `Virtual nodes per database` slider (`data-control="vnodes"`, stops `VNODE_STOPS`, `aria-valuetext` such as `8 virtual nodes per database`), a group labelled `Remove a database` with one `Remove DBn` button per database (`data-remove="DBn"`, with a colour swatch), the tally, the status, and the note: `Positions here come from a real hash, so they differ from the hand-placed diagram. More virtual nodes even out the shares on average, though one ring can get less even between two stops.`
  - Disabled states: Add at 6 databases, Drop at 60 keys, every Remove button when one database is left.
  - After every change the tally is `tallyRows(ring)` and the status is `describe(ring)`, and both, with the Remove buttons and disabled states, are updated synchronously in the handler. The view reads the model each frame and chases it, so a control only changes the model.

- [ ] **Step 1: Write the failing browser tests** (append to `tools/sandbox-browser.test.mjs`)

```js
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
  await waitSettled(page);
  await page.click('[data-remove="DB1"]');
  await waitSettled(page, 0, 2500);
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.click('[data-action="add"]');
  await waitSettled(page, 0, 150);
}));

test('fast repeated input ends on the model\'s state and still settles', () => ringPage({ servers: 3, virtualNodes: 3 }, async page => {
  const model = createRing({ servers: 3, virtualNodes: 3 });
  await page.evaluate(count => {
    const slider = document.querySelector('[data-control="vnodes"]');
    for (let i = 0; i < count; i++) { slider.value = String(i); slider.dispatchEvent(new Event('input', { bubbles: true })); }
    document.querySelector('[data-action="add"]').click();
    document.querySelector('[data-remove="DB1"]').click();
    document.querySelector('[data-action="keys"]').click();
  }, VNODE_STOPS.length);
  for (const stop of VNODE_STOPS) model.setVirtualNodes(stop);
  model.addServer(); model.removeServer('DB1'); model.addKeys();
  assert.deepEqual(await shown(page), expected(model));
  await waitSettled(page, 0, 4000);
}));

test('the fullest ring still mounts, hides per-node labels and settles', () => ringPage({ servers: 3, virtualNodes: 3 }, async page => {
  for (let i = 0; i < 3; i++) { await page.click('[data-action="add"]'); await page.click('[data-action="keys"]'); }
  await setStop(page, 64);
  await waitSettled(page, 0, 4000);
  assert.ok(await page.$eval('.sandbox-stage', el => el.classList.contains('is-crowded')));
}));

test('the controls have names, and the status is announced', () => ringPage({ servers: 3, virtualNodes: 3 }, async page => {
  assert.equal(await page.$eval('.sandbox-status', el => `${el.getAttribute('aria-live')}|${el.getAttribute('aria-atomic')}`), 'polite|true');
  assert.equal(await page.$eval('[data-control="vnodes"]', el => `${el.labels[0].textContent.includes('Virtual nodes per database')}|${el.getAttribute('aria-valuetext')}`), 'true|3 virtual nodes per database');
  assert.deepEqual(await page.$$eval('[data-remove]', els => els.map(el => el.textContent.trim())), ['Remove DB1', 'Remove DB2', 'Remove DB3']);
  assert.match(await page.$eval('.sandbox-stage', el => el.getAttribute('aria-label')), /^Hash ring with 3 databases\./);
  assert.match(await page.$eval('.sandbox-host .sandbox-note', el => el.textContent), /^Positions here come from a real hash/);
}));

test('the ring fits a 360 px phone', () => ringPage({ servers: 4, virtualNodes: 3 }, async page => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
}, { width: 360, height: 740 }));
```

- [ ] **Step 2: Run and see them fail**

Run: `node --test tools/sandbox-browser.test.mjs`
Expected: the Task 4 tests PASS, the new ones FAIL with state `failed` (no `hash-ring.js`).

- [ ] **Step 3: Implement `scenes/hash-ring.js`** to the Interfaces block. Add any three.js names it needs to `tools/sandbox-three-entry.mjs`.

- [ ] **Step 4: Run and see them pass**

Run: `node --test tools/sandbox.test.mjs tools/sandbox-browser.test.mjs`
Expected: PASS.

- [ ] **Step 5: Look at it**

Run: `node tools/sandbox-dev.mjs hash-ring`, open the printed URL, and compare the picture and motion with the spec's "What the owner saw and chose". Record in the task report: `renderer.info.render.calls` at 6 databases, 64 virtual nodes and 60 keys, and the spread of shares at each of the eight stops for both start rings (3 and 4 databases). Confirm the note's sentence about virtual nodes says no more than those numbers show.

- [ ] **Step 6: Commit**

```bash
git add tools/template/sandbox/scenes/hash-ring.js tools/template/sandbox/sandbox.css tools/sandbox-three-entry.mjs tools/sandbox-browser.test.mjs
git commit -m "Sandbox: hash ring scene"
```

---

### Task 6: Wire sandboxes into the site build and its gates

**Files:**
- Create: `content/visuals/sandboxes.json`, `tools/check-sandbox.mjs`
- Modify: `tools/build-site.mjs` (lines 10-19 imports and registry; `renderDoc` image handling at 192-207 and its return value; `page` at 309; `buildDocPage` at 349 and 411-419; `build` at 728-747)
- Modify: `tools/check-site.mjs` (page loop near 225-290; script check at 420-426)
- Test: `tools/sandbox.test.mjs`

**Interfaces:**
- Consumes: `loadSandboxes` (Task 2); `sandboxUrls`, `buildSandboxAssets`, `sandboxHead`, `sandboxScript` (Task 3); `launchBrowser`, `openPage`, `waitState`, `waitSettled`, `serveDir` (Task 4).
- Produces:
  - `content/visuals/sandboxes.json`, two entries, both `scene: "hash-ring"`, `title: "Change the ring yourself"`, `description: "Add or remove a database, add keys, and change how many virtual nodes each database gets."`:
    - `id: "hash-ring-deep-notes"`, `asset: "content/visuals/virtual-node-ring.svg"`, `preset: { "servers": 3, "virtualNodes": 3 }`
    - `id: "hash-ring-core-concepts"`, `asset: "LLD/SystemDesign/CoreConcepts/assets/c4QXQ-8FZC_W.3zu-s0zd1-05j.svg"`, `preset: { "servers": 4, "virtualNodes": 3 }`
  - Build behaviour: an image whose repo-relative path is a registry asset is rendered with `kind: 'Interactive sandbox'`, `title: sandbox.title`, `svg: null`, its labels, and `sandbox`. `renderDoc` returns `hasSandbox`. `page()` takes `head = ''` and emits it after the `theme.css` link. A page with a sandbox gets `sandboxHead(urls)` in the head and `sandboxScript(urls)` after the `figures.js` script. `build()` calls `buildSandboxAssets(SITE)` once.
  - `tools/check-site.mjs` additions:
    - every `.js` file under `site/assets/sandbox/` and `site/assets/vendor/` must parse as an ES module (`esbuild.transformSync(source, { format: 'esm' })`), reported as `assets/…: does not parse as a module — <message>`;
    - a page containing `data-sandbox="` must contain exactly one `data-sandbox-loader` script and one `sandbox.css` link, each `.figure-sandbox` payload must be valid JSON, and `<base>scenes/<scene>.js` must exist for it;
    - any other page must not contain `/assets/sandbox/` or `/assets/vendor/`;
    - each registry `id` must appear on exactly one built page;
    - the summary line gains ` · sandboxes N`.
  - `tools/check-sandbox.mjs`: serves `site/` with `serveDir`, opens every page that contains `data-sandbox="` at 1200 px wide, and for each sandbox figure: scrolls to it, waits for `ready`, presses the first `[data-remove]`, presses `[data-action="add"]`, moves `[data-control="vnodes"]` to its last stop, presses `.sandbox-toggle` twice, and waits for settle. It fails (exit 1, one line per problem) on any state other than `ready`, a status that did not change after a control, a page error, or a count of mounted figures different from the registry's. On success it prints `sandboxes OK — N figures on M pages`. With `--shots <dir>` it also writes `<id>-light.png`, `<id>-dark.png` and `<id>-phone.png` (390 px wide) of each figure.

- [ ] **Step 1: Write the failing test** (append to `tools/sandbox.test.mjs`)

```js
import { fileURLToPath } from 'node:url';
import { loadSandboxes } from './sandbox-registry.mjs';

test('the shipped registry is valid and names both consistent hashing figures', () => {
  const map = loadSandboxes(fileURLToPath(new URL('..', import.meta.url)));
  assert.deepEqual([...map.values()].map(e => [e.id, e.scene, e.preset]), [
    ['hash-ring-deep-notes', 'hash-ring', { servers: 3, virtualNodes: 3 }],
    ['hash-ring-core-concepts', 'hash-ring', { servers: 4, virtualNodes: 3 }],
  ]);
});
```

- [ ] **Step 2: Run and see it fail**

Run: `node --test tools/sandbox.test.mjs`
Expected: FAIL, the map is empty.

- [ ] **Step 3: Create `content/visuals/sandboxes.json`**, then run the test again.

Expected: PASS.

- [ ] **Step 4: Write `tools/check-sandbox.mjs`** to the Interfaces block, then run it against the current build to see it fail.

Run: `cd tools && node render-diagrams.mjs && node build-site.mjs && cd .. && node tools/check-sandbox.mjs`
Expected: FAIL, `expected 2 sandbox figures, found 0`.

- [ ] **Step 5: Extend `tools/check-site.mjs`** to the Interfaces block.

- [ ] **Step 6: Wire `tools/build-site.mjs`** to the Interfaces block.

- [ ] **Step 7: Build and run the gates**

Run:
```bash
cd tools && node build-site.mjs && cd ..
node tools/check-site.mjs
node tools/check-sandbox.mjs
grep -c 'data-sandbox="' site/notes/consistent-hashing/index.html site/concepts/consistent-hashing/index.html
grep -rL 'data-sandbox="' site --include=index.html | xargs grep -l '/assets/sandbox/\|/assets/vendor/' | wc -l
```
Expected: `site OK` with `sandboxes 2`; `sandboxes OK — 2 figures on 2 pages`; one match in each of the two pages; `0` for the last command.

- [ ] **Step 8: Prove the gates catch a broken sandbox**

Temporarily add a syntax error to `tools/template/sandbox/scenes/hash-ring.js`, rebuild, and confirm `node tools/check-site.mjs` exits 1 naming that file. Then make `mount` throw instead, rebuild, and confirm `node tools/check-sandbox.mjs` exits 1. Restore the file (`git checkout -- tools/template/sandbox/scenes/hash-ring.js`) and rebuild.

- [ ] **Step 9: Commit**

```bash
git add content/visuals/sandboxes.json tools/check-sandbox.mjs tools/build-site.mjs tools/check-site.mjs tools/sandbox.test.mjs
git commit -m "Sandbox: ship the hash ring on both consistent hashing pages, with gates"
```

---

### Task 7: CI, project docs, budgets and final verification

**Files:**
- Modify: `.github/workflows/deploy.yml`, `CLAUDE.md`, `ARCHITECTURE.md`, `tools/package.json`, `tools/sandbox-three-entry.mjs`
- Modify: `docs/superpowers/specs/2026-12-22-body-errata-found-during-question-review.md` (append only)
- Test: `tools/sandbox.test.mjs`

**Interfaces:**
- Consumes: everything above.
- Produces:
  - CI steps in the `build` job. After "Check portfolio motion is pausable": `Test sandbox models and build helpers`, `node --test tools/sandbox.test.mjs`. After "Check links, assets and anchors": `Test the sandbox loader in a browser`, `node --test tools/sandbox-browser.test.mjs`, then `Check sandboxes on built pages`, `node tools/check-sandbox.mjs`. Both browser steps come before "Upload site".
  - `CLAUDE.md`: in "Run the gates before claiming done", "the same six" becomes "the same eight" and the code block becomes the one in this plan's Global Constraints.
  - `tools/package.json` scripts: `"sandbox:dev": "node sandbox-dev.mjs"`, `"test:sandbox": "node --test sandbox.test.mjs sandbox-browser.test.mjs"`.
  - `ARCHITECTURE.md`: a new section, "Sandbox figures", covering the registry, what the build emits, the loader states, the scene contract, the kit's members, the dev harness command, the two gates, and a five-step "Adding a sandbox" list (scene model with tests, scene module, three.js names, registry entry, gates).

- [ ] **Step 1: Write the failing tests** (append to `tools/sandbox.test.mjs`)

```js
test('the export list holds no three.js name the sandbox does not use', () => {
  const exported = fs.readFileSync(new URL('./sandbox-three-entry.mjs', import.meta.url), 'utf8')
    .match(/export\s*\{([^}]*)\}/)[1].split(',').map(s => s.trim()).filter(Boolean);
  const used = new Set(sandboxFiles().filter(f => f.endsWith('.js'))
    .flatMap(f => [...fs.readFileSync(f, 'utf8').matchAll(/\bTHREE\.([A-Z]\w*)/g)].map(m => m[1])));
  assert.deepEqual(exported.filter(name => !used.has(name)), []);
});

test('kit, scene, model and stylesheet together stay within budget', () => {
  const total = sandboxFiles().filter(f => path.basename(f) !== 'loader.js').reduce((sum, f) => sum + gz(f), 0);
  assert.ok(total <= 20480, `${total} bytes gzip`);
});
```

- [ ] **Step 2: Run them**

Run: `node --test tools/sandbox.test.mjs`
Expected: the export-list test FAILS if any starting name went unused. Remove those names from `tools/sandbox-three-entry.mjs` and run again until both PASS. If the budget test fails, reduce the files; do not raise the number.

- [ ] **Step 3: Update `.github/workflows/deploy.yml`, `CLAUDE.md`, `tools/package.json` and `ARCHITECTURE.md`** to the Interfaces block.

- [ ] **Step 4: Check the two pages for sentences the sandbox contradicts**

Read the "Virtual Nodes" sections of `LLD/CoreConcepts/ConsistentHashing.md` and `LLD/SystemDesign/CoreConcepts/ConsistentHashing.md` beside the running sandbox. Append a heading `## 2026-12-24: found while building the hash ring sandbox` to the errata file, listing each conflict as file, line, what the page says and what the sandbox shows. It must include `LLD/CoreConcepts/ConsistentHashing.md` lines 538-562 (all three of DB2's ranges go to DB1, then "Load distributed evenly!"). Do not edit either page.

- [ ] **Step 5: Run every gate from a clean build**

Run the eight commands in Global Constraints, in order.
Expected: every one exits 0.

- [ ] **Step 6: Take the screenshots and record the sizes**

Run: `node tools/check-sandbox.mjs --shots <scratch directory outside the repo>`
Open the six images and check each shows a drawn ring with pedestals, coins and readable labels. In the task report, give the gzip size of the loader, of the kit, scene, model and stylesheet together, and of the three.js file.

- [ ] **Step 7: Commit**

```bash
git add .github/workflows/deploy.yml CLAUDE.md ARCHITECTURE.md tools/package.json tools/sandbox-three-entry.mjs \
  tools/sandbox.test.mjs docs/superpowers/specs/2026-12-22-body-errata-found-during-question-review.md
git commit -m "Sandbox: CI gates, project docs and budgets"
git status --porcelain
```
Expected: the last command prints nothing.

---

## After the last task

These are the owner's steps, from the spec's "Acceptance by the owner". They are not part of any task.

- The owner previews both pages on their own machine and phone (`cd site && python3 -m http.server 8899`, then `/notes/consistent-hashing/` and `/concepts/consistent-hashing/`) and judges the look, the frame rate and touch.
- The branch is pushed and a pull request opened only when the owner asks. Its description carries the screenshots and the three measured sizes.
