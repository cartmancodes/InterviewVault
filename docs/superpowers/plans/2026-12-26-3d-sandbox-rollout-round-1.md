# 3D Sandbox Rollout, Round 1 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the sandbox gates and kit work for any scene, put the existing hash ring on four more pages, and ship three new scenes (`shard-load`, `count-min`, `hnsw`) on eight pages.

**Architecture:** Nothing about the build, the loader or the registry changes shape. Each scene is a module pair under `tools/template/sandbox/scenes/` (`<name>.js` draws, `<name>.model.js` holds the rules and runs in Node) plus a gate-only driver under `tools/sandbox-drivers/`. `tools/check-sandbox.mjs` stops knowing about the ring and asks the driver what to press. A page shows a sandbox through one entry in `content/visuals/sandboxes.json`, pointing either at an image the page already has or at a generated static figure added with one image line.

**Tech Stack:** Node 20+ ES modules, `node:test`, three.js 0.187 through the existing `THREE` argument, Puppeteer's bundled Chrome, esbuild (already present). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-26-3d-sandbox-rollout-design.md`. It builds on `docs/superpowers/specs/2026-12-24-3d-sandbox-figures-design.md`, whose Anti-goals, Loading, Accessibility and motion, Theme and Honest numbers sections still bind. `ARCHITECTURE.md` §11 describes the code as it stands.

## Global Constraints

- Never edit `site/`. It is build output.
- Browser code is `javascript`. Modules use three.js only as `THREE.Name`, and every name used must be in `tools/sandbox-three-entry.mjs`, which must hold no unused name.
- No existing prose, mermaid block or image on any page is changed or removed. The only markdown edit allowed is one added image line per new figure. Read `.claude/skills/onboard-doc/SKILL.md` before editing any file under `LLD/**`.
- Budgets, gzip: `loader.js` ≤ 3,072; `kit.js` + `sandbox.css` + `seeded.js` ≤ 10,240; each scene with its model ≤ 12,288; three.js as built ≤ 204,800; a page with no sandbox gains 0 bytes.
- Every number a sandbox shows is computed from the live model. No result text is hard-coded. A seed is chosen only by the calibration rule (middle half over at least 1,000 seeds) and never to flatter a result. If a pinned expectation in this plan turns out false for the calibrated seed, report it; do not change the seed or the rule to make it true.
- Stage `#1C4C86`, line and labels `#EAF3FF`. `ACCENT` is `#FFD808` and in the new scenes it marks only the thing to watch; it is never a series colour there. Ordinary items in new scenes are the line colour. The ring keeps its six colours and its fourth database stays yellow.
- Nothing moves on its own. Motion follows a reader's action and stops. `prefers-reduced-motion` makes changes jump.
- Controls are native elements with visible labels. The status line is a polite live region. Nothing relies on colour alone.
- A scene shows no control and no number its host page does not discuss.
- The ring's limits (`maxServers: 6`), its `KEY_SEED` and the two shipped ring entries and their pinned tests do not change.
- All eight gates in `CLAUDE.md` pass at the end of every task. Commit new files promptly; `git status --porcelain` is empty when a task is done.
- Commit messages end with the model's own `Co-Authored-By` trailer. Do not push.

## Review Focus

1. **A registry preset the model rejects** (a stop that does not exist, a strategy the page's list lacks). Expected: `node --test tools/sandbox.test.mjs` fails naming the entry. Test: Task 1, "every shipped preset is accepted by its model".
2. **A control at its limit** (600 requests, 2,000 events, 200 vectors). Expected: the model returns `null`, changes nothing, and the button is disabled. Tests: Tasks 4, 6, 8 (model) and 5, 7, 9 (browser).
3. **Degenerate knob combinations**: hot share 0% with split 8; split sub-keys that all hash to one shard; width 4 with depth 1; breadth 1 with the upper layers off. Expected: sentences stay true and grammatical, with correct singulars and no "0 of 0". Tests: Tasks 4, 6, 8.
4. **Fast repeated input and reduced motion.** Expected: the picture ends on the model's state and the stage reports settled within two seconds, at once under reduced motion. Tests: Tasks 5, 7, 9.
5. **A 360 px phone.** Expected: no sideways scroll, radio groups wrap, the hint is below the stage. Tests: Task 2 (kit controls) and Tasks 5, 7, 9.

---

### Task 1: Gates and tests that work for any scene

**Files:**
- Create: `tools/template/sandbox/seeded.js`
- Create: `tools/sandbox-drivers/hash-ring.mjs`
- Modify: `tools/check-sandbox.mjs`, `tools/sandbox-browser.mjs`, `tools/sandbox.test.mjs`
- Modify: `tools/template/sandbox/kit.js` (exports only), `tools/template/sandbox/scenes/hash-ring.model.js` (imports and re-exports only)

**Interfaces:**
- Produces, `tools/template/sandbox/seeded.js` (no DOM, no three.js):
  - `hash32(text: string): number` — moved unchanged from `hash-ring.model.js`, which re-exports it.
  - `stream(seed: string): () => number` — a repeatable sequence in `[0, 1)`, a mulberry32 generator seeded with `hash32(seed)`.
  - `pick(next: () => number, weights: number[]): number` — an index chosen in proportion to `weights`.
- Produces, `tools/template/sandbox/kit.js`: `export const COLORS` (the six colours, moved from `hash-ring.model.js`, which re-exports it) and `export const ACCENT = '#FFD808'`.
- Produces, every model: `export function create(preset = {})`. The ring model adds `export { createRing as create }`.
- Produces, driver contract, `tools/sandbox-drivers/<scene>.mjs`:
  - `drawn(preset): { line: string, colours: string[] }` in the form `notDrawn` takes.
  - `steps: Array<{ name: string, act(figure: ElementHandle, page: Page): Promise<void> }>`, at least three.
- Produces, `tools/sandbox-browser.mjs` helpers for drivers: `press(figure, selector)`, `setStop(figure, name, index)` where `index` may be `'max'`, `choose(figure, name, value)`, `setSwitch(figure, name, checked)`. Each throws `Error('no <selector>')` when the control is missing.

- [ ] **Step 1: Write the failing tests** in `tools/sandbox.test.mjs`:
  - `seeded: the same seed gives the same sequence, different seeds differ, and values stay in [0, 1)`.
  - `seeded: pick follows the weights` — 10,000 draws over `[3, 1]` land on index 0 between 7,300 and 7,700 times.
  - `the ring model still exports hash32 and COLORS, and they are the shared ones` — strict equality with the `seeded.js` and `kit.js` exports.
  - `every scene has a model, a driver and a registry entry` — for each `scenes/*.js` not ending `.model.js`.
  - `a model or helper file cannot be named as a scene` — `validateSandboxes` refuses `scene: 'hash-ring.model'`.
  - `every shipped preset is accepted by its model` — for each registry entry, `(await import(model)).create(entry.preset)` does not throw; a copy with `servers: 99` does, and the failure message names the entry id.
  - `every driver names what a drawn stage holds and at least three steps`.
  - Replace `kit, scene, model and stylesheet together stay within budget` with `kit, stylesheet and seeded stay within budget` (≤ 10,240) and `each scene with its model stays within budget` (≤ 12,288 each).
- [ ] **Step 2: Run** `node --test tools/sandbox.test.mjs`. Expected: the new tests fail (missing files and exports).
- [ ] **Step 3: Implement** `seeded.js`, the `kit.js` exports, the ring model's re-exports and `create` alias, the four helpers in `sandbox-browser.mjs`, and `tools/sandbox-drivers/hash-ring.mjs`. The ring driver's `drawn` returns what `RING_DRAWN` holds today, and its steps are today's three: remove a database, add a database, move the virtual nodes control to its last stop.
- [ ] **Step 4: Rewrite `useFigure` in `tools/check-sandbox.mjs`** to read the figure's entry from its `.figure-sandbox` JSON, import `./sandbox-drivers/<scene>.mjs` (a missing driver is a reported problem, not a crash), check the stage with `driver.drawn(entry.preset)`, and run `driver.steps` through the existing `step` wrapper. The toggle, heading and caption, final-state and `--shots` code stays as it is. No ring import remains in the file.
- [ ] **Step 5: Run all eight gates.** Expected: unit tests pass; `sandboxes OK — 2 figures on 2 pages`.
- [ ] **Step 6: Break-it check.** Temporarily make the ring driver's first step press a selector that does not exist; `node tools/check-sandbox.mjs` must fail naming the figure and the step. Restore.
- [ ] **Step 7: Commit** `Sandbox gates: any scene, through a driver`.

### Task 2: Kit controls for a choice and a switch, a square floor, and a harness that takes a preset

**Files:**
- Modify: `tools/template/sandbox/kit.js`, `tools/template/sandbox/sandbox.css`, `tools/sandbox-three-entry.mjs`, `tools/sandbox-dev.mjs`
- Modify: `tools/sandbox-fixtures/scenes/probe.js` or add `tools/sandbox-fixtures/scenes/controls.js`
- Test: `tools/sandbox-browser.test.mjs`, `tools/sandbox.test.mjs`

**Interfaces:**
- Produces, on the object `kit.controls(host)` returns:
  - `choice({ name, label, options: Array<{ value: string, label: string }>, value }): { inputs: HTMLInputElement[], value: string, set(value), onChange(fn: (value) => void), disable(values: string[]) }` — a `<fieldset class="sandbox-choice" data-control="<name>">` with a `<legend>` and one native radio per option, the radios sharing a unique `name`.
  - `toggle({ name, label, checked }): { input: HTMLInputElement, checked: boolean, set(checked), onChange(fn: (checked) => void) }` — a `<label class="sandbox-switch">` wrapping a native checkbox with `data-control="<name>"`. The class is not `sandbox-toggle`, which the loader's diagram button already uses.
  - `stops` gains `disable(disabled: boolean)`.
- Produces: `kit.stage(host, { label, radius, floor = 'polar' })`. `floor: 'grid'` draws a square `THREE.GridHelper` of side `2 * (radius + 3)` in the same grid colours. The ring passes nothing and is unchanged.
- Produces: `node sandbox-dev.mjs <scene> [entry-id]`. With an entry id the preset comes from `content/visuals/sandboxes.json`; without one it is `{}`.
- Consumes: Task 1's `choose` and `setSwitch` helpers.

- [ ] **Step 1: Write the failing browser tests**, against a fixture scene that makes one `choice`, one `toggle` and one `stops`:
  - `a choice is a named group of radios, moves with the arrow keys, and reports its value`.
  - `a switch is a labelled checkbox and reports its state`.
  - `disabled options and stops cannot be chosen and say so to assistive technology` (`disabled` is set).
  - `choice and switch fit a 360 px phone without sideways scroll, in both themes`.
  - `the square floor is drawn` — the grid colour is present on a `floor: 'grid'` stage.
- [ ] **Step 2: Run** `node --test tools/sandbox-browser.test.mjs`. Expected: the five fail.
- [ ] **Step 3: Implement** the two controls and `disable` in `kit.js`, their styles in `sandbox.css` (site tokens, both themes, a visible focus ring, wrapping at narrow widths), the `floor` option, `GridHelper` in the export list, and the harness argument.
- [ ] **Step 4: Run all eight gates.** Expected: pass. Report the new gzip size of `kit.js` + `sandbox.css` + `seeded.js`.
- [ ] **Step 5: Commit** `Sandbox kit: choice, switch and a square floor`.

### Task 3: The hash ring on four more pages

**Files:**
- Modify: `content/visuals/sandboxes.json`, `tools/template/sandbox/scenes/hash-ring.js`, `tools/template/sandbox/scenes/hash-ring.model.js`, `tools/calibrate-hash-ring.mjs`
- Test: `tools/sandbox.test.mjs`, `tools/sandbox-browser.test.mjs`

**Interfaces:**
- Produces: ring preset field `noun` (default `'database'`). It replaces the word "database" in the stage label, the Add and Remove buttons, the slider label and value text, and every `describe` and `tallyRows` sentence. Server ids stay `DB1…` when the noun is `database`, and become `N1…` for `node` and `S1…` for `server`.
- Produces: `calibrate(preset)` in `tools/calibrate-hash-ring.mjs`, generalised from today's fixed presets, and `node calibrate-hash-ring.mjs <servers> <virtualNodes>` printing the distribution and whether `KEY_SEED` falls in the middle half.

Entries to add, in this order after the two that exist. `title` and `description` are the same as the existing ring entries with the noun swapped.

| id | asset | preset |
|---|---|---|
| `hash-ring-cassandra` | `LLD/SystemDesign/DeepDives/assets/966P2zaW4ldT.2yom9v91yc_d5.svg` | `{ "servers": 4, "virtualNodes": 2, "noun": "node" }` |
| `hash-ring-distributed-cache` | `LLD/SystemDesign/ProblemBreakdowns/assets/O2JPawRuBW2q.2eft6pgi1k-f7.svg` | `{ "servers": 6, "virtualNodes": 1, "noun": "node" }` |
| `hash-ring-in-a-hurry` | `LLD/SystemDesign/InaHurry/assets/eN_rt81ikr1T.3to257-6wyo2m.svg` | `{ "servers": 4, "virtualNodes": 1 }` |
| `hash-ring-real-time-updates` | `LLD/SystemDesign/Patterns/assets/2jOtJNVfE2KJ.0hepasbhg3q8l.svg` | `{ "servers": 6, "virtualNodes": 1, "noun": "server" }` |

- [ ] **Step 1: Write the failing tests:**
  - `the noun runs through every ring sentence, with correct singulars` — `describe` and `tallyRows` for `noun: 'node'` contain no "database" and read "1 node" and "2 nodes".
  - `a ring with the default noun reads exactly as before` — the existing sentence tests still pass unchanged.
  - `each new ring start state is typical` — for each new preset, the entry's seed (`preset.keySeed ?? KEY_SEED`) falls in the middle half of `calibrate(preset)`.
  - Update `the shipped registry is valid…` to expect six ring entries in order.
  - Browser: `the ring's buttons and labels use the preset's noun`.
- [ ] **Step 2: Run** the unit tests. Expected: fail.
- [ ] **Step 3: Implement** the noun and the generalised calibration. Run the calibration for each of the four presets; where `KEY_SEED` is outside the middle half, add a `keySeed` to that entry chosen by the same rule, and record the measurement in a comment beside `KEY_SEED`.
- [ ] **Step 4: Add the four entries. Run all eight gates.** Expected: `sandboxes OK — 6 figures on 6 pages`.
- [ ] **Step 5: Read each of the four page sections** against its sandbox. Append any sentence the sandbox contradicts to `docs/superpowers/specs/2026-12-22-body-errata-found-during-question-review.md` under a heading `## 2026-12-26: found while rolling out sandboxes`. Do not edit the pages.
- [ ] **Step 6: Commit** `Hash ring: four more pages, with the page's own noun`.

### Task 4: `shard-load` model

**Files:**
- Create: `tools/template/sandbox/scenes/shard-load.model.js`, `tools/calibrate-sandbox.mjs`
- Test: `tools/sandbox-shard-load.test.mjs`, imported by `tools/sandbox.test.mjs` (`import './sandbox-shard-load.test.mjs'`), so the eight gate commands and `.github/workflows/deploy.yml` stay as they are.

**Interfaces:**
- Consumes: `hash32`, `stream`, `pick` from `../seeded.js`; `COLORS`, `ACCENT` from `../kit.js`.
- Produces:
  - `LIMITS = { shardStops: [2, 3, 4, 6, 8], hotStops: [0, 10, 25, 50], splitStops: [1, 2, 4, 8], batch: 100, startRequests: 200, maxRequests: 600, keys: 200 }`
  - `STRATEGIES = ['hash', 'time', 'category', 'none']`
  - `CATEGORY_WEIGHTS = [40, 20, 12, 10, 8, 5, 3, 2]`
  - `SEED: string`
  - `create(preset = {})`, preset fields and defaults: `strategy: 'hash'`, `strategies: ['hash', 'time', 'category']`, `shards: 4`, `hotShare: 25`, `split: 1`, `unit: 'shard'`, `item: 'request'`, `labels: { hash: 'Hashed id', time: 'Time-ordered key', category: 'Category', none: 'No key' }`, `seed: SEED`. Throws `RangeError` for a value outside the stops, a strategy outside `strategies`, or a `strategies` entry outside `STRATEGIES`.
  - The returned state has: `strategy`, `strategies`, `shards`, `hotShare`, `split`, `unit`, `item`, `labels`, `total`, `version`, `last`; methods `setStrategy(s)`, `setShards(n)`, `setHotShare(percent)`, `setSplit(k)`, `send()` (returns `null` at `maxRequests`), `reset()`; readers `counts(): number[]`, `hotCounts(): number[]`, `busiest(): { shard: number, count: number, share: number }`, `fanout(): { subKeys: number, shards: number }`, `placements(): Array<{ id: number, shard: number, slot: number, hot: boolean }>`.
  - `describe(state): { strong: string, rest: string }`, `tallyRows(state): Array<{ id, color, text, fraction }>` with `color: COLORS[0]`.
- Produces, `tools/calibrate-sandbox.mjs`: `calibrate(scene: string): { seed, value, low, high, seeds }` and `chooseSeed(scene)`, reading each model's exported `headline(seed): number`; CLI `node calibrate-sandbox.mjs <scene>`.

**Rules the tests pin:**
- The request list is generated once per seed: request `i` has a key drawn evenly from `keys` ordinary keys, a category drawn by `CATEGORY_WEIGHTS`, and a roll in `[0, 1)`. It is hot when `roll < hotShare / 100`. Changing a knob re-routes the same requests.
- `hash`: an ordinary request goes to `hash32(key) % shards`. A hot request goes to `hash32('hot-' + j) % shards`, where `j` is its turn among hot requests modulo `split`, and to `hash32('hot') % shards` when `split` is 1.
- `time`: every request goes to the last shard. `category`: to `category % shards`. `none`: request `i` goes to `i % shards`.
- `split` applies only under `hash`. Under any other strategy `fanout()` is `{ subKeys: 1, shards: 1 }` and `setSplit` is refused with `null`.
- `headline(seed)` is the busiest shard's share at the default start state.

- [ ] **Step 1: Write the failing tests:**
  - `counts sum to the total for every strategy, shard count, hot share and split`.
  - `the same seed gives the same counts, and reset restores the start`.
  - `time order sends everything to the last shard; no key spreads within one request of even`.
  - `more shards do not cool a hot key` — at hot share 50, `hotCounts()` has a single non-zero shard at every shard stop when `split` is 1.
  - `splitting the hot key divides it across at most k shards, and fanout reports the distinct shards` — including a case, found by scanning seeds or shard counts, where two sub-keys share a shard and `fanout().shards < split`.
  - `limits: send returns null at 600 and changes nothing; out-of-range presets throw RangeError`.
  - `sentences: hot share 0 never mentions a hot key; singulars are right at 1 sub-key and 1 shard; the unit and item words follow the preset` (`partition`, `record`).
  - `every number in describe and tallyRows equals the model's own` — parse the digits out and compare, across all stops.
  - `the seed is typical` — `SEED === chooseSeed('shard-load')`.
  - `the start state reads as pinned` — `assert.deepEqual` on `tallyRows(create()).map(r => r.text)` and `describe(create())`, with the values the calibrated model prints. Write this last.
- [ ] **Step 2: Run** `node --test tools/sandbox.test.mjs`. Expected: fail.
- [ ] **Step 3: Implement** the model and `tools/calibrate-sandbox.mjs`. Choose `SEED` by running the calibration, and record the distribution in a comment beside it.
- [ ] **Step 4: Run all eight gates.** Expected: pass (the scene-completeness test from Task 1 does not see a model without a scene file).
- [ ] **Step 5: Commit** `shard-load: the model`.

### Task 5: `shard-load` scene on five figures

**Files:**
- Create: `tools/template/sandbox/scenes/shard-load.js`, `tools/sandbox-drivers/shard-load.mjs`, `tools/sandbox-posters.mjs`
- Create: `content/visuals/sandbox-shard-load-deep-notes.svg`, `content/visuals/sandbox-shard-load-kafka.svg` (written by the script)
- Modify: `content/visuals/sandboxes.json`, `LLD/CoreConcepts/Sharding.md`, `LLD/SystemDesign/DeepDives/Kafka.md`, `tools/sandbox-three-entry.mjs` if a new name is used
- Test: `tools/sandbox.test.mjs`, `tools/sandbox-browser.test.mjs`

**Interfaces:**
- Consumes: Task 4's model; Task 2's `choice`, `stops.disable` and `floor: 'grid'`; Task 1's driver contract.
- Produces: `mount(host, { kit, THREE, preset })` returning `{ dispose() }`.
- Produces, `tools/sandbox-posters.mjs`: `posterFor(entry): string | null` (the SVG text for an entry whose asset is `content/visuals/sandbox-<id>.svg`, else `null`), `POSTERS: Record<scene, (entry) => string>`, and a CLI that writes every such file. It reads `sandboxes.json` directly, not through the validating loader, because the files it writes are what the loader checks for.

**What the reader sees.** Shards are lanes side by side on a square floor, each with a label "Shard 1" (or "Partition 1"). Each request is a coin that drops onto its shard's stack, so height is requests on that shard. Hot-key coins are `ACCENT`, the rest the line colour. Controls, in this order: **Send 100 more requests** (`data-action="send"`, primary), **Reset** (`data-action="reset"`), a `choice` named `strategy` labelled "Shard key" with the preset's `strategies` and `labels`, `stops` named `shards`, `stops` named `hot` labelled "Share of traffic on one key", `stops` named `split` labelled "Split that key into" (disabled unless the strategy is `hash` and the hot share is above 0), the tally, the status, and a note: "A made-up sample of requests. Sub-keys are placed by a real hash, so two can land on the same shard."

Entries:

| id | asset | preset |
|---|---|---|
| `shard-load-core-concepts` | `LLD/SystemDesign/CoreConcepts/assets/yGa07BWkF-vk.1vvt68f120_0m.svg` | `{ "labels": { "hash": "Hash of user_id", "time": "Range on created_at", "category": "Country" } }` |
| `shard-load-scaling-writes-key` | `LLD/SystemDesign/Patterns/assets/9k8uhxCPdLNu.1g-ybku-ecjw5.svg` | `{ "strategy": "category", "hotShare": 0, "strategies": ["category", "hash"], "labels": { "hash": "Hash of userId", "category": "Country" }, "item": "write" }` |
| `shard-load-scaling-writes-hot` | `LLD/SystemDesign/Patterns/assets/x7p_1dnLgbCm.1kfgq_fxwq8u4.svg` | `{ "hotShare": 50, "strategies": ["hash"], "labels": { "hash": "Hash of postId" }, "item": "write" }` |
| `shard-load-deep-notes` | `content/visuals/sandbox-shard-load-deep-notes.svg` | same as `shard-load-core-concepts` |
| `shard-load-kafka` | `content/visuals/sandbox-shard-load-kafka.svg` | `{ "hotShare": 50, "strategies": ["hash", "none"], "labels": { "hash": "Ad id as the key", "none": "No key" }, "unit": "partition", "item": "record" }` |

All five use `title: "Change the shard key yourself"` (Kafka: "Change the partition key yourself") and `description: "Pick a key, change the number of shards, make one key hot, and split it."` with the unit word swapped for Kafka. With a single strategy the `choice` is not shown. With `strategy: 'none'` the status says that records for one key no longer arrive in order.

Markdown, one line each, nothing else touched:
- `LLD/CoreConcepts/Sharding.md`: directly after the closing fence of the mermaid block that follows the heading "1️⃣ Hot Spots and Load Imbalance". Line: `![Requests per shard when one key takes a quarter of the traffic: a hashed key spreads the rest evenly, but the hot key keeps one shard tall.](../../content/visuals/sandbox-shard-load-deep-notes.svg)`
- `LLD/SystemDesign/DeepDives/Kafka.md`: directly after item 4 ("Back pressure") of the list under "How can we handle hot partitions?". Line: `![Records per partition when one ad id takes half the traffic: every record with that key lands on one partition.](../../../content/visuals/sandbox-shard-load-kafka.svg)`

- [ ] **Step 1: Write the failing tests:**
  - Unit: `every generated figure matches its model` — for each entry with a `content/visuals/sandbox-<id>.svg` asset, the file equals `posterFor(entry)`, has a `<title>`, a `<desc>` and at least one `<text>`, and every number in its text equals the model's start state.
  - Unit: update the registry order test to include the five entries.
  - Browser (dev harness, each of the three distinct presets): `shard-load mounts, is drawn, and stops moving`; `sending requests to the limit disables the button`; `split is disabled until a hashed key has a hot key`; `a single strategy hides the choice`; `fast repeated input ends on the model's state and settles within two seconds, at once under reduced motion`; `shard-load fits a 360 px phone`; `controls have names and the status is announced`.
- [ ] **Step 2: Run** both test files. Expected: fail.
- [ ] **Step 3: Implement** the scene after the pattern of `scenes/hash-ring.js` (controls change only the model; the frame callback reads the model and eases toward it; `change()` refreshes tally, status, disabled states and the stage label), the driver, and the figure script. Driver steps: press `[data-action="send"]`; `setStop` `shards` to `'max'`; `setStop` `hot` to `'max'`; `choose` the last enabled `strategy` option that is not checked, skipped when the figure has no `strategy` control. `drawn` returns the line colour and `ACCENT` when the preset's hot share is above 0, otherwise the line colour alone.
- [ ] **Step 4: Run** `node tools/sandbox-posters.mjs`, add the five entries and the two markdown lines.
- [ ] **Step 5: Run all eight gates.** Expected: `sandboxes OK — 11 figures on 10 pages`.
- [ ] **Step 6: Take screenshots** with `node tools/check-sandbox.mjs --shots <the task's shots folder>` and look at every new figure in light, dark and 390 px. Fix what reads badly (overlapping labels, a stack leaving the stage, a hint over the scene).
- [ ] **Step 7: Read the five page sections** against the sandbox and append contradictions to the errata file under the Task 3 heading.
- [ ] **Step 8: Commit** `shard-load: the scene, on both Sharding pages, Scaling Writes and Kafka`.

### Task 6: `count-min` model

**Files:**
- Create: `tools/template/sandbox/scenes/count-min.model.js`
- Test: `tools/sandbox-count-min.test.mjs`, imported by `tools/sandbox.test.mjs`

**Interfaces:**
- Produces:
  - `LIMITS = { widthStops: [4, 8, 16, 32, 64], depthStops: [1, 2, 3, 4, 5], batch: 200, maxEvents: 2000, items: 100, top: 5 }`
  - `SEED`, `headline(seed)` (the probed item's overcount at the default start state).
  - `create(preset = {})`, fields and defaults: `width: 8`, `depth: 2`, `events: 200`, `noun: 'item'`, `seed: SEED`. `events` must be a positive multiple of `batch` up to `maxEvents`.
  - State: `width`, `depth`, `events`, `noun`, `probed`, `version`, `last`; methods `setWidth(w)`, `setDepth(d)`, `probe(id)`, `count()` (`null` at the limit), `reset()`; readers `cells(): number[][]` (`depth` rows of `width`), `cellsOf(id): number[]` (the column in each row), `trueCount(id)`, `estimate(id)`, `top(): Array<{ id, name, count, estimate, over }>` (the five truly most frequent, ties by lower id), `estimatedTop(): number[]`, `recovered(): number`, `distinct(): number`.
  - `describe(state)`, `tallyRows(state)` (one row per `top()` item, `color: ACCENT` for the probed row and `COLORS[0]` otherwise).

**Rules the tests pin:**
- Item `i` (0 to 99) has weight `1 / (i + 1)`. Event `n` is `pick(next, weights)` from `stream(seed)`. The name is `` `${noun} ${i + 1}` ``.
- Row `r` puts an item in column `hash32(i + ':' + r) % width`. `estimate` is the minimum over rows. Changing `width` or `depth` rebuilds the sketch from the same events.
- `probed` starts as `top()[0].id`. `probe` accepts only an id in `top()`.

- [ ] **Step 1: Write the failing tests:**
  - `no estimate is ever below the true count`, across every width and depth stop and every event count.
  - `every row's counters sum to the events counted`.
  - `width equal to or above the items seen with no collisions gives exact counts for the probed item` — or, if the hash collides at 64, the test states the overcount the model reports; it must not assume zero.
  - `the same seed gives the same sketch; reset restores the start`.
  - `limits: count returns null at 2,000; bad presets throw RangeError; probe refuses an id outside the top five`.
  - `sentences: an exact estimate says so; an overcount of 1 is singular; width 4 with depth 1 still reads correctly; the noun follows the preset`.
  - `every number in describe and tallyRows equals the model's own`.
  - `the seed is typical` and `the start state reads as pinned` (written last).
- [ ] **Step 2: Run.** Expected: fail.
- [ ] **Step 3: Implement** the model and choose `SEED` by calibration.
- [ ] **Step 4: Run all eight gates.** Expected: pass.
- [ ] **Step 5: Commit** `count-min: the model`.

### Task 7: `count-min` scene on three figures

**Files:**
- Create: `tools/template/sandbox/scenes/count-min.js`, `tools/sandbox-drivers/count-min.mjs`
- Create: `content/visuals/sandbox-count-min-top-k-answer.svg`, `content/visuals/sandbox-count-min-top-k-breakdown.svg`
- Modify: `tools/sandbox-posters.mjs`, `content/visuals/sandboxes.json`, `LLD/questions/Design YouTube Top K.md`, `LLD/SystemDesign/ProblemBreakdowns/YoutubeTopK.md`
- Test: `tools/sandbox.test.mjs`, `tools/sandbox-browser.test.mjs`

**What the reader sees.** A grid of `depth` rows by `width` columns on a square floor. Each cell is a bar whose height is its counter. The probed item's cell in each row is `ACCENT`, and the lowest of them carries a label "estimate". Rows are labelled "hash 1" to "hash d". At width 64 the bars thin and per-cell value labels are dropped. Controls: **Count 200 more events** (`data-action="count"`, primary), **Reset**, `stops` named `width` labelled "Width (columns)", `stops` named `depth` labelled "Depth (hash rows)", a `choice` named `probe` labelled "Estimate the count of" listing the five `top()` names, the tally, the status, and a note: "A made-up stream of 100 items, a few of them very popular. The sketch never undercounts."

Entries:

| id | asset | preset |
|---|---|---|
| `count-min-big-data` | `LLD/SystemDesign/DeepDives/assets/09H8zT1Jwoa9.1yt31jt7-1knp.svg` | `{}` |
| `count-min-top-k-answer` | `content/visuals/sandbox-count-min-top-k-answer.svg` | `{ "width": 16, "depth": 4, "events": 400, "noun": "video" }` |
| `count-min-top-k-breakdown` | `content/visuals/sandbox-count-min-top-k-breakdown.svg` | `{ "width": 16, "depth": 4, "events": 400, "noun": "video" }` |

`title: "Size the sketch yourself"`, `description: "Change the width and depth, count more events, and compare each estimate with the true count."`

Markdown, one line each:
- `LLD/questions/Design YouTube Top K.md`: as the last line of the section "### 1. Count-Min Sketch (CMS)", before the heading "### 2. Heavy Hitters and Space-Saving". Line: `![A count-min sketch of video views: each estimate is the lowest of the video's counters, and a narrow sketch pushes every estimate up.](../../content/visuals/sandbox-count-min-top-k-answer.svg)`
- `LLD/SystemDesign/ProblemBreakdowns/YoutubeTopK.md`: directly after the closing fence of the mermaid block that begins `V["View event"] --> ADD[...]` in section "5) Can we make use of approximations to improve performance?". Same alt text, path `../../../content/visuals/sandbox-count-min-top-k-breakdown.svg`.

- [ ] **Step 1: Write the failing tests:** the registry order test with three more entries; the figure test covers the two new files automatically; browser tests as in Task 5 Step 1 for this scene's two distinct presets, with `the probe choice lists the true top five and moves the accent`, `the fullest grid (64 by 5, 2,000 events) mounts and settles`, and the limit test on **Count**.
- [ ] **Step 2: Run.** Expected: fail.
- [ ] **Step 3: Implement** the scene, the driver (steps: press `[data-action="count"]`; `setStop` `width` to `'max'`; `setStop` `depth` to `'max'`; `choose` `probe` its second option; `drawn` returns the line colour and `ACCENT`), and the `count-min` figure function.
- [ ] **Step 4: Run** the figure script, add the entries and the two markdown lines.
- [ ] **Step 5: Run all eight gates.** Expected: `sandboxes OK — 14 figures on 13 pages`.
- [ ] **Step 6: Screenshots**, as Task 5 Step 6.
- [ ] **Step 7: Errata**, as Task 5 Step 7, for the three sections.
- [ ] **Step 8: Commit** `count-min: the scene, on Data Structures for Big Data and both Top K pages`.

### Task 8: `hnsw` model

**Files:**
- Create: `tools/template/sandbox/scenes/hnsw.model.js`
- Test: `tools/sandbox-hnsw.test.mjs`, imported by `tools/sandbox.test.mjs`

**Interfaces:**
- Produces:
  - `LIMITS = { breadthStops: [1, 2, 4, 8, 16], batch: 40, minVectors: 40, maxVectors: 200, links: 4, buildBreadth: 8, nearest: 5, queries: 20, topLayer: 3 }`
  - `SEED`, `headline(seed)` (average recall over the 20 queries at the default start state).
  - `create(preset = {})`, fields and defaults: `vectors: 80`, `breadth: 4`, `upperLayers: true`, `seed: SEED`. `vectors` must be a multiple of `batch` within the limits.
  - State: `breadth`, `upperLayers`, `version`, `last`; methods `setBreadth(n)`, `setUpperLayers(on)`, `addVectors()` (`null` at 200), `nextQuery()`, `reset()`; readers `points(): Array<{ id, x, y, top }>` (`top` is the highest layer the vector is on), `edges(layer): Array<[number, number]>`, `layerSizes(): number[]`, `entry(): number`, `query(): { x, y }`, `search(): { path: Array<{ layer, id }>, visitedByLayer: number[], visited: number, found: number[], truth: number[], hits: number }`, `average(): { visited: number, hits: number }` (means over the fixed 20 queries, to one decimal).
  - `describe(state)`, `tallyRows(state)` (one row per layer, top first: vectors on it and vectors visited there).

**Rules the tests pin:**
- Points are seeded and lie in the unit square. A new vector's top layer is `min(topLayer, floor(-ln(u) / ln(links)))` with `u` from the stream. It is on every layer from 0 to its top.
- Insertion is standard HNSW: descend greedily from the entry point to the vector's top layer, then on each layer from there down find `buildBreadth` candidates by best-first search, link to the nearest `links` both ways, and trim any neighbour list over `links` (over `2 * links` on layer 0) to its nearest. The entry point is the first vector to reach the highest layer.
- Search: greedy on each upper layer, then best-first with `breadth` candidates on layer 0, returning the nearest `nearest`. With `upperLayers` off it starts at the same entry point on layer 0. `visited` counts distinct vectors whose distance was computed.
- `truth` is a brute-force scan. `hits` is the size of the overlap.
- The 20 averaged queries come from their own seeded stream and do not change when the reader presses **Try another query**; `nextQuery` steps through a separate seeded list.

- [ ] **Step 1: Write the failing tests:**
  - `layer 0 holds every vector, and a vector on a layer is on every layer below`.
  - `no neighbour list exceeds its cap, and every edge joins two vectors on that layer, in both directions`.
  - `truth is the five nearest by a full scan`.
  - `visited never exceeds the number of vectors, and found has five entries once there are five vectors`.
  - `the same seed builds the same graph; reset restores the start; adding vectors keeps the earlier ones where they were`.
  - `limits: addVectors returns null at 200; bad presets throw RangeError`.
  - `at the start state, average hits at breadth 16 are at least those at breadth 1, and average visited is higher` — a pinned fact about the calibrated graph. If it is false, stop and report; do not change the seed.
  - `sentences: 1 of 5 and 5 of 5 read correctly; breadth 1 with the upper layers off still reads correctly; the average sentence is always present`.
  - `every number in describe and tallyRows equals the model's own`.
  - `the seed is typical` and `the start state reads as pinned` (written last).
- [ ] **Step 2: Run.** Expected: fail.
- [ ] **Step 3: Implement** the model and choose `SEED` by calibration.
- [ ] **Step 4: Run all eight gates.** Expected: pass.
- [ ] **Step 5: Commit** `hnsw: the model`.

### Task 9: `hnsw` scene on Vector Databases

**Files:**
- Create: `tools/template/sandbox/scenes/hnsw.js`, `tools/sandbox-drivers/hnsw.mjs`
- Modify: `content/visuals/sandboxes.json`, `tools/sandbox-three-entry.mjs` if a new name is used
- Test: `tools/sandbox.test.mjs`, `tools/sandbox-browser.test.mjs`

**What the reader sees.** One flat plane per layer, stacked with clear space between them, layer 0 at the bottom, so height is the graph layer. Each plane shows that layer's vectors as small markers and its edges as line segments in the line colour. Planes are labelled "Layer 0" upward. The query is an `ACCENT` marker repeated on every plane. The search path (entry point, each hop, each drop between layers, and the five found on layer 0) is `ACCENT`; the true nearest that were missed are ringed in the line colour and named in the status. With the upper layers switched off, the upper planes dim and the path starts on layer 0. Controls: **Try another query** (`data-action="query"`, primary), **Add 40 more vectors** (`data-action="add"`), **Reset**, `stops` named `breadth` labelled "Search breadth on layer 0", a `toggle` named `upper` labelled "Use the upper layers", the tally, the status, and a note: "Drawn in two dimensions so it can be seen. Real vectors have hundreds. The second sentence averages the same 20 queries, so one lucky query cannot stand for the index."

Entry: `id: "hnsw-vector-databases"`, `asset: "LLD/SystemDesign/DeepDives/assets/JqaHLdNkHTqE.43lcocqfv44v7.svg"`, `preset: {}`, `title: "Search the layers yourself"`, `description: "Change how widely the search looks, switch the upper layers off, add vectors, and see how many true neighbours each search finds."`

- [ ] **Step 1: Write the failing tests:** the registry order test with one more entry; browser tests as in Task 5 Step 1, with `switching the upper layers off dims them and the path starts on layer 0`, `the fullest index (200 vectors) mounts and settles`, and the limit test on **Add 40 more vectors**.
- [ ] **Step 2: Run.** Expected: fail.
- [ ] **Step 3: Implement** the scene and the driver (steps: press `[data-action="add"]`; `setStop` `breadth` to `'max'`; `setSwitch` `upper` off; press `[data-action="query"]`; `drawn` returns the line colour and `ACCENT`).
- [ ] **Step 4: Add the entry. Run all eight gates.** Expected: `sandboxes OK — 15 figures on 14 pages`.
- [ ] **Step 5: Screenshots**, as Task 5 Step 6. Check in particular that the planes do not hide each other at the home view and on a 390 px screen.
- [ ] **Step 6: Errata** for the HNSW section.
- [ ] **Step 7: Commit** `hnsw: the scene, on Vector Databases`.

### Task 10: Documentation and the round's evidence

**Files:**
- Modify: `ARCHITECTURE.md` (§11), `.claude/skills/onboard-doc/SKILL.md`, `README.md` only if it states something this round made false

- [ ] **Step 1: Update `ARCHITECTURE.md` §11:** the driver contract and that `check-sandbox.mjs` is scene-agnostic; the three budgets and what each counts; `choice`, `toggle`, `stops.disable`, `floor`, `COLORS`, `ACCENT`; `seeded.js`; the generated static figures and the test that holds them to the model; `calibrate-sandbox.mjs`; the dev harness's entry-id argument; and a numbered "Adding a scene" list (model and tests, calibrate, scene, driver, figure function if needed, registry entry, one image line if needed, gates, screenshots).
- [ ] **Step 2: Add a "Sandbox figures" section to `.claude/skills/onboard-doc/SKILL.md`** (the owner approved this edit with the design), between "Links and images" and "Practice challenges": what a sandbox figure is in two sentences; that a page gets one through an entry in `content/visuals/sandboxes.json` and never by hand-written HTML; swap an image that already shows the same thing, otherwise add one image line to a generated figure and change nothing else; an asset is in `sandboxes.json` or `walkthroughs.json`, never both; `ARCHITECTURE.md` §11 has the rest. Renumber the later sections.
- [ ] **Step 3: Run all eight gates** and record each result line.
- [ ] **Step 4: Measure** gzip sizes against the five budgets and record them.
- [ ] **Step 5: Regenerate every screenshot** with `--shots` at the final commit.
- [ ] **Step 6: Commit** `Sandbox docs: adding a scene, and how a page gets one`.
