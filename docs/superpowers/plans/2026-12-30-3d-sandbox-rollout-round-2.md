# 3D Sandbox Rollout, Round 2 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship two new scenes, `geo-cells` on three pages and `lsm` on two, after lifting into the shared modules what the first four scenes copy from each other.

**Architecture:** Unchanged from round 1. A scene is `tools/template/sandbox/scenes/<name>.js` (draws) with `<name>.model.js` (rules, runs in Node), a gate-only driver under `tools/sandbox-drivers/`, and one entry per figure in `content/visuals/sandboxes.json`. A page with no image of the same thing gets a generated figure under `content/visuals/` and one image line. Task 1 moves helpers the scenes copy into `kit.js` and a new no-DOM `model.js`, so the two new scenes start from them.

**Tech Stack:** Node 20+ ES modules, `node:test`, three.js 0.187 through the `THREE` argument, Puppeteer's bundled Chrome, esbuild (already present). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-26-3d-sandbox-rollout-design.md` (sections "4. `geo-cells`", "5. `lsm`", "Rounds", "Gates and tests"). It builds on `docs/superpowers/specs/2026-12-24-3d-sandbox-figures-design.md`. `ARCHITECTURE.md` §11 describes the code as it stands and has the "Adding a scene" list every scene task follows.

## Changes from the design, made in this plan

1. **Both Geohash figures are generated figures with an image line, not swaps.** The design swaps `Qhm__K-jUKko.0bwsmur9-4sou.svg` on Proximity Search and on Database Indexing. That image shows how a geohash is built (cells labelled 0–3, 00–33, 000–333), and on Database Indexing the next paragraph reads those labels off it. The scene shows something else: cell load, the radius and the cells a search reads. The design's own rule ("an image is never swapped when it shows something else") and `ARCHITECTURE.md` §11 ("or its prose reads specific values off the image it has") both say generated figure. Round 1 made the same correction for `count-min-big-data`. So round 2 adds four image lines, not two.
2. **The LSM image on Database Indexing is still swapped**, as designed: it shows a memtable flushed to SSTables, which is the scene's subject, and the prose beside it reads no value off it. The image also draws the write-ahead log, which the scene does not, so the scene's note says so.
3. **Four precision stops have no middle.** The design's "middle precision" is the 2 km cell (the second of four), chosen so the start state with neighbours on misses nothing and one step finer does.

## Global Constraints

- Never edit `site/`. It is build output.
- Modules under `tools/template/sandbox/` use three.js only as `THREE.Name`, and every name used must be in `tools/sandbox-three-entry.mjs`, which must hold no unused name.
- No existing prose, mermaid block or image on any page is changed or removed. The only markdown edit allowed is one added image line per generated figure. Read `.claude/skills/onboard-doc/SKILL.md` before editing any file under `LLD/**`.
- Budgets, gzip level 9: `loader.js` ≤ 3,072; shared (`kit.js` + `sandbox.css` + `seeded.js` + `model.js`) ≤ 10,240; each scene with its model ≤ 12,288; three.js as built ≤ 204,800; a page with no sandbox gains 0 bytes.
- Every number a sandbox shows is computed from the live model. No result text is hard-coded. A seed is chosen only by the calibration rule (lowest seed in the middle half over 1,000 seeds) and never to flatter a result. If a pinned expectation in this plan turns out false for the calibrated seed, report it; do not change the seed or the rule to make it true.
- Stage `#1C4C86`, line and labels `#EAF3FF`. `ACCENT` (`#FFD808`) marks only the thing to watch and is never a series colour. Ordinary items are the line colour. Cells, levels and files are told apart by position and label, not colour.
- Nothing moves on its own. Motion follows a reader's action and stops. `prefers-reduced-motion` makes changes jump.
- Controls are native elements with visible labels, made by the kit. The status line is a polite live region. Nothing relies on colour alone.
- A scene shows no control and no number its host page does not discuss. A scene does not invent its own chrome.
- New models follow the `hnsw` model's style: a closure, private state, getters, frozen reports in `last`, a `version` that rises on every change. No class with public mutable fields.
- The four shipped scenes look and behave as they do today. Their registry entries, seeds, sentences and generated figures do not change; their existing tests pass unchanged except where a task says a test moves.
- All eight gates in `CLAUDE.md` pass at the end of every task. Commit new files promptly; `git status --porcelain` is empty when a task is done.
- Commit messages end with the model's own `Co-Authored-By` trailer. Do not push.

## Review Focus

1. **A registry preset the model rejects** (a cell size or radius that is not a stop, an unknown spot, a memtable size that is not a stop). Expected: `node --test tools/sandbox.test.mjs` fails naming the entry. Covered by the existing "every shipped preset is accepted by its model"; Tasks 2 and 4 add each model's own refusal tests.
2. **A control at its limit** (400 writes; the finest cell with the largest radius at the map's corner). Expected: `write()` returns `null`, changes nothing, the button is disabled and focus moves to Reset; cells read are clipped to the map and the sentences stay true. Tests: Tasks 2, 4 (model) and 3, 5 (browser).
3. **Degenerate states.** A search that fetches no candidates; a radius with no place inside it; a read before any write has been flushed; a read when the memtable is empty; compaction switched on when no level holds four files. Expected: sentences stay true and grammatical, with correct singulars and no "0 of 0" or "NaN". Tests: Tasks 2, 4.
4. **Fast repeated input and reduced motion.** Expected: the picture ends on the model's state and the stage reports settled within two seconds, at once under reduced motion. Tests: Tasks 3, 5.
5. **A 360 px phone and the fullest state** (1,024 cells; 100 level-0 files with compaction off and memtable 4). Expected: no sideways scroll, nothing drawn at the stage's edge, labels inside the stage, the hint below it. Tests: Tasks 3, 5, each edge check through `wholeStage` in a window the stage fits in.

---

### Task 1: Lift what the scenes copy, and close the parked figure-script cases

A refactor: no reader-visible change. The proof is that every existing test passes with its assertions unchanged.

**Files:**
- Create: `tools/template/sandbox/model.js`, `tools/sandbox-typical.mjs`
- Modify: `tools/template/sandbox/kit.js`, `tools/template/sandbox/sandbox.css`, the four scenes and four models under `tools/template/sandbox/scenes/`, `tools/sandbox-posters.mjs`, `tools/calibrate-sandbox.mjs`, `tools/calibrate-hash-ring.mjs`
- Test: `tools/sandbox.test.mjs`, `tools/sandbox-shard-load.test.mjs`, `tools/sandbox-count-min.test.mjs`, `tools/sandbox-hnsw.test.mjs`, `tools/sandbox-browser.test.mjs`

**Interfaces:**
- Produces, `tools/template/sandbox/model.js` (no DOM, no three.js; counted in the shared budget):
  - `counted(n: number, word: string): string` — `"1 file"`, `"3 files"`.
  - `capital(word: string): string`.
  - `within(stops: any[], value: any, name: string): void` — throws `RangeError('<name> must be one of <stops joined by ", ">')`.
  - `checkPreset(scene: string, preset: unknown, fields: string[]): void` — throws `RangeError('<scene> preset must be a plain object')` for a non-plain value and `RangeError('unknown <scene> preset field: <names joined by ", ">')` for an unknown field.
  - The three contract models (`shard-load`, `count-min`, `hnsw`) import these and drop their own copies. A model whose present message differs from the ones above keeps its own check, and the report names it. The ring model keeps exporting `counted` (re-exported from `model.js`).
- Produces, `tools/template/sandbox/kit.js`:
  - `kit.own(resource)` — the kit's existing private `own`, made public: returns the resource, and `kit.dispose()` disposes it. Scenes drop their `made` lists.
  - `stage.perUnit(): number` — CSS pixels per world unit, `stage.el.clientWidth / (radius * 8 / 3)`.
  - `stage.easing(rate: number)` returns `{ begin(snap: boolean): void, to(value, goal, dt, near = 0.002): number, moving: boolean }` — `begin` is called at the top of a frame and clears `moving`; `to` returns `goal` when snapping or within `near`, else `goal + (value - goal) * Math.exp(-rate * dt)` and sets `moving`. Replaces the `toward` copies in `hash-ring.js`, `shard-load.js` and `count-min.js` (`hnsw.js` has an unrelated function of that name; rename it there).
  - `stage.pad({ opacity })` returns `{ fill, edge }` — a unit square on the floor (a mesh and its outline, added to the scene), which the scene scales and positions. One geometry per stage and one material per opacity. Replaces the pad code in `shard-load.js` and `count-min.js` and the plane code in `hnsw.js` where it is the same thing.
  - `controls.limit(button, full: boolean, fallback: HTMLElement): void` — sets `button.disabled = full`, first moving focus to `fallback` when `full` and `button` has it.
- Produces, `sandbox.css`: one rule `.sandbox-plate` for the label plate (`padding: 2px 4px; border-radius: 3px; background: rgb(28 76 134 / .85)`). The three scenes pass `'sandbox-plate <own class>'` to `stage.label`; their own class names stay, because scenes and tests find labels by them.
- Produces, a prompt every model with a generated figure exports: `prompt(state): string`, the closing sentence that asks the reader to use the controls, or `''`. `describe(state).rest` ends with it whenever it is not empty.
- Produces, `tools/sandbox-posters.mjs`: `withoutPrompt` is deleted; a figure function strips exactly `model.prompt(start)` from the end of `describe(start).rest`. `wrap(sentence, width)` cuts a word longer than `width` at `width` and always terminates. Export `wrap` for its test.
- Produces, `tools/calibrate-sandbox.mjs`: `export function quantile(sorted, q)`, imported by `calibrate-hash-ring.mjs`; `calibrate(scene, preset)` remembers its result per scene and `JSON.stringify(preset)` for the life of the process.
- Produces, `tools/sandbox-typical.mjs`: `export async function entriesAreTypical(scene: string, { headline, SEED }): Promise<void>` — the body the three "each <scene> entry's start state is typical" tests share (every entry of the scene: its headline under its seed lies in `[low, high]`; an entry's own seed is carried only where `SEED` is not typical, and is the seed `chooseSeed` picks). Each test file calls it.

- [ ] **Step 1: Record the baseline.** Run `node --test tools/sandbox.test.mjs` and `node --test tools/sandbox-browser.test.mjs`; note the counts (136 and 81 on master) and the wall time of the unit gate. Record the gzip size of every file under `tools/template/sandbox/`.
- [ ] **Step 2: Write the failing tests** in `tools/sandbox.test.mjs`:
  - `model helpers: counted, capital, within and checkPreset` — the outputs and the three `RangeError` messages above.
  - `every contract model takes its helpers from model.js` — the source of each of the three contract models contains no `const counted`, `const capital`, `const within` or `const plain`.
  - `no scene keeps its own dispose list, easing or pixel scale` — the source of each scene contains no `const made`, no `Math.exp(` and no `clientWidth /`.
  - `wrap ends on a word longer than the line` — `wrap('a ' + 'x'.repeat(50), 20)` returns pieces of at most 20 characters each, and the pieces joined with their spaces removed equal the input with its spaces removed.
  - `a generated figure drops exactly its model's prompt` — for every generated entry, `describe(start).rest.endsWith(prompt(start))`, the figure's `<desc>` does not contain the prompt and contains the rest. Replaces the assertions at the present `withoutPrompt` test; the committed SVGs must stay byte-identical.
  - `calibration is measured once per scene and preset` — two `calibrate('count-min', {})` calls return the same object.
  - Change the shared budget test to count `model.js`.
- [ ] **Step 3: Run.** Expected: the new tests fail (missing file and exports).
- [ ] **Step 4: Implement**, one helper at a time, running the unit gate after each.
- [ ] **Step 5: Run all eight gates.** Expected: unit tests 136 plus the new ones, all passing; browser 81 of 81 with no assertion changed; `sandboxes OK — 15 figures on 14 pages`; `git diff --stat content/visuals/` empty.
- [ ] **Step 6: Measure.** Report every file's gzip size before and after, the shared total against 10,240, and the unit gate's wall time before and after.
- [ ] **Step 7: Commit** `Sandboxes: shared helpers lifted out of the scenes`.

### Task 2: `geo-cells` model

**Files:**
- Create: `tools/template/sandbox/scenes/geo-cells.model.js`
- Test: `tools/sandbox-geo-cells.test.mjs`, imported by `tools/sandbox.test.mjs`

**Interfaces:**
- Consumes: `stream` from `seeded.js`; `counted`, `within`, `checkPreset` from `model.js`; `COLORS`, `ACCENT` from `kit.js`; `entriesAreTypical` from `tools/sandbox-typical.mjs`.
- Produces:
  - `LIMITS = { places: 300, side: 16, cellStops: [4, 2, 1, 0.5], radiusStops: [1, 2, 4], spots: ['centre', 'border', 'edge'] }` — kilometres; `cellStops` runs coarse to fine.
  - `SPOTS = { centre: { x: 9.25, y: 6.75 }, border: { x: 8.05, y: 6.75 }, edge: { x: 14.25, y: 2.75 } }` — kilometres from the map's corner. `border` is 50 m east of the line `x = 8`, which is a cell border at every cell size.
  - `SEED`, `headline(seed, preset = {})` — at the preset's start state: places missed when `neighbours` is off, else candidates dropped by the distance check.
  - `create(preset = {})`, fields and defaults: `cell: 2`, `radius: 2`, `neighbours: true`, `spot: 'centre'`, `seed: SEED`.
  - State getters: `cell`, `radius`, `neighbours`, `spot`, `version`, `last`. Methods, each returning a frozen report: `setCell(km)`, `setRadius(km)`, `setNeighbours(on)`, `moveSpot()` (to the next of `spots`, round again from the last), `reset()`.
  - Readers: `places(): Array<{ id, x, y }>`; `perSide(): number` (`side / cell`); `counts(): number[]` (places per cell, row by row from the corner, `perSide()²` long); `point(): { x, y }`; `read(): number[]` (indices into `counts()` of the cells the search reads, ascending); `search(): { cellsRead, candidates, inside, found, dropped, missed, foundIds, droppedIds, missedIds }` where the first six are counts.
  - `prompt(state)`, `describe(state)`, `tallyRows(state)` — three rows: cells read (of all cells), candidates fetched (of all places), places inside the radius (of all places).

**Rules the tests pin:**
- Place `i` is drawn from `stream(seed)`: with probability 0.7 it belongs to the town, at the map's middle plus, on each axis, `(mean of three draws − 0.5) × 0.9 × side`; otherwise it is uniform over the map. Every place lies inside the map.
- A place is in the cell `floor(x / cell), floor(y / cell)`. The search reads the cell holding the point and, with neighbours on, the up to eight cells around it, clipped to the map.
- `candidates` are the places in the cells read. `inside` are the places within `radius` of the point by exact distance. `found = candidates ∩ inside`, `dropped = candidates − found`, `missed = inside − found`.

- [ ] **Step 1: Write the failing tests:**
  - `every place is on the map, and the counts sum to the places` at every cell size.
  - `the search identities hold in every reachable state` (4 cell sizes × 3 radii × 2 × 3 spots): `found + dropped = candidates`, `found + missed = inside`, the id lists match the counts and are disjoint.
  - `with neighbours on and a radius no larger than the cell, nothing is missed`, in every such state.
  - `the border spot misses places with neighbours off and finds them with neighbours on` at the 2 km cell and 2 km radius — or, if the calibrated seed has no place across that border within the radius, the test states the model's own numbers; it must not assume a miss.
  - `cells read are clipped at the map's corner`: a model moved to `edge` at the 4 km cell reads fewer than nine cells.
  - `the same seed gives the same map; reset restores the start; moveSpot goes round`.
  - `limits: bad presets throw RangeError` (a cell or radius that is not a stop, an unknown spot, a non-boolean `neighbours`, an unknown field, a non-object).
  - `sentences`: none missed says so without "0"; one place, one cell and one candidate are singular; a search that fetches nothing and a radius holding nothing read correctly; no sentence contains "NaN" or "0 of 0"; every number in `describe` and `tallyRows` equals the model's own, across every reachable state.
  - `each geo-cells entry's start state is typical` (through `entriesAreTypical`; it passes vacuously until Task 3 adds entries, so also assert the default preset here), `the seed is typical`, and `the start state reads as pinned` (written last, from the calibrated seed).
- [ ] **Step 2: Run.** Expected: fail.
- [ ] **Step 3: Implement** the model; run `node tools/calibrate-sandbox.mjs geo-cells`, put the seed in `SEED` with the measurement in a comment by it, as `hnsw.model.js` does.
- [ ] **Step 4: Run all eight gates.** The "every scene has a model, a driver and a registry entry" test looks only at scenes that have a `<name>.js`, so a model alone passes. Expected: all pass.
- [ ] **Step 5: Commit** `geo-cells: the model`.

### Task 3: `geo-cells` scene on three figures

**Files:**
- Create: `tools/template/sandbox/scenes/geo-cells.js`, `tools/sandbox-drivers/geo-cells.mjs`
- Create: `content/visuals/sandbox-geo-cells-yelp.svg`, `content/visuals/sandbox-geo-cells-proximity-search.svg`, `content/visuals/sandbox-geo-cells-database-indexing.svg`
- Modify: `tools/sandbox-posters.mjs`, `content/visuals/sandboxes.json`, `tools/sandbox-three-entry.mjs` (only for a new name), `LLD/questions/Design Yelp.md`, `LLD/SystemDesign/DeepDives/ProximitySearch.md`, `LLD/SystemDesign/CoreConcepts/DatabaseIndexing.md`, `docs/superpowers/specs/2026-12-22-body-errata-found-during-question-review.md`
- Test: `tools/sandbox.test.mjs`, `tools/sandbox-browser.test.mjs`

**What the reader sees.** A square map on a grid floor, cut into `perSide()` by `perSide()` cells. Each cell holding places is a bar whose **height is the places in that cell**; an empty cell is flat. The cells the search reads are `ACCENT`, the rest the line colour. The search point is a pin and the radius a circle drawn on the floor. Once drawn, places inside the radius that the search missed are ringed, as `hnsw` rings the neighbours it missed. One scale label states what full height is. Per-cell value labels are shown only while they fit and are dropped at the finer cell sizes, as `count-min` drops them at 64 columns. Controls: **Move the search point** (`data-action="move"`, primary), **Reset**, `stops` named `cell` labelled "Precision (cell size)" with `valueText` and `format` of the form "2 km cells", `stops` named `radius` labelled "Search radius" ("2 km"), `toggle` named `neighbours` labelled "Read the 8 neighbouring cells", the tally, the status, and a note: "A made-up town of 300 places, 16 km across: most are in the centre and the rest are spread thin. The grid is square so it can be seen; real geohash cells are rectangles whose size depends on latitude."

Entries, all `scene: "geo-cells"`, `title: "Search the cells yourself"`, `description: "Change the cell size and the radius, switch the neighbouring cells off, and move the search point."`:

| id | asset | preset |
|---|---|---|
| `geo-cells-yelp` | `content/visuals/sandbox-geo-cells-yelp.svg` | `{}` |
| `geo-cells-proximity-search` | `content/visuals/sandbox-geo-cells-proximity-search.svg` | `{ "neighbours": false, "spot": "border" }` |
| `geo-cells-database-indexing` | `content/visuals/sandbox-geo-cells-database-indexing.svg` | `{ "neighbours": false, "spot": "border" }` |

An entry gains a `seed` only where `SEED` is not typical for its preset, and then the one `chooseSeed` picks.

Markdown, one line each. Alt text for the first: `A town cut into geohash-style cells: the search reads its own cell and the eight around it, then drops the candidates outside the radius.` For the other two: `A search on a cell border that reads only its own cell: places a few metres away in the next cell are missed.`
- `LLD/questions/Design Yelp.md`, section "### 1. Geospatial Search by Radius": directly after the closing fence of the mermaid block that begins `Q["Query<br/>(lat, lng, radius)"]`, before the numbered item "1. **Coarse filter via geohash cells.**". Path `../../content/visuals/sandbox-geo-cells-yelp.svg`.
- `LLD/SystemDesign/DeepDives/ProximitySearch.md`, section "### Geohash": directly after the paragraph that begins "The standard fix is the 3x3 trick.", before the heading "### S2". Path `../../../content/visuals/sandbox-geo-cells-proximity-search.svg`.
- `LLD/SystemDesign/CoreConcepts/DatabaseIndexing.md`, section "#### Geohash": directly after the paragraph that begins "The main limitation of geohash is that locations near each other", before the paragraph that begins "This elegance". Path `../../../content/visuals/sandbox-geo-cells-database-indexing.svg`.

Each line has a blank line before and after it. Nothing else on any page changes.

- [ ] **Step 1: Write the failing tests:**
  - `tools/sandbox.test.mjs`: the registry order test with three more entries after `hnsw-vector-databases`; `geo-cells` added to the pinned `Object.keys(POSTERS)` list and to `FIGURE_CHECKS` (the grid, the read cells and the radius sit where the model's start state puts them; every number in the figure's text is in the start state).
  - `tools/sandbox-browser.test.mjs`, for each of the two distinct presets: mounts, is drawn (`notDrawn` with the driver's `drawn`), the controls, tally and status match the model, and it stops moving. Then: `each geo-cells control changes the model and the status`; `the finest cells with the largest radius at the edge of town mount and settle` (through `wholeStage`, `WHOLE` window, nothing at the stage's edge, labels fit); `fast repeated input on geo-cells ends on the model's state and settles within two seconds, at once under reduced motion`; `the geo-cells map stays in view from every side and at both ends of the tilt` at 1200 and 360 px; `geo-cells fits a 360 px phone`; `geo-cells controls have names and the status is announced`; `geo-cells keeps the keyboard on an enabled control` (it has no limit button, so: Reset, pressed from the keyboard, keeps focus).
- [ ] **Step 2: Run.** Expected: fail.
- [ ] **Step 3: Implement** the scene with `kit.own`, `stage.perUnit`, `stage.easing`, `stage.pad` and `controls` from Task 1; bars and rings as instanced meshes; the driver (`drawn` returns the line colour and `ACCENT`; steps: press `[data-action="move"]`; `setStop` `cell` to `'max'`; `setStop` `radius` to `'max'`; `setSwitch` `neighbours` to the opposite of the preset's start); and the `geo-cells` figure function (the grid with each cell's count as a shade or number, the read cells outlined in the accent, the point and the radius circle).
- [ ] **Step 4: Add** the three entries, run `node tools/sandbox-posters.mjs`, add the three image lines.
- [ ] **Step 5: Run all eight gates.** Expected: `sandboxes OK — 18 figures on 17 pages`.
- [ ] **Step 6: Break-it check.** Move the scene's map half its side off the stage's `center`; `node tools/check-sandbox.mjs` must fail a `geo-cells` figure after the quarter turn. Restore.
- [ ] **Step 7: Screenshots.** `node tools/check-sandbox.mjs --shots <a folder outside the repository>`; look at the nine new images (light, dark, phone for each entry) and report what each shows. Do not commit them.
- [ ] **Step 8: Errata.** Read the three host sections against the live figure. Anything the sandbox contradicts is appended to `docs/superpowers/specs/2026-12-22-body-errata-found-during-question-review.md` under a new heading `## 2026-12-30: found while rolling out sandboxes, round 2`. If nothing is contradicted, add the heading with a line saying so for these three sections. Do not edit the pages.
- [ ] **Step 9: Commit** `geo-cells: the scene, on Yelp, Proximity Search and Database Indexing`.

### Task 4: `lsm` model

**Files:**
- Create: `tools/template/sandbox/scenes/lsm.model.js`
- Test: `tools/sandbox-lsm.test.mjs`, imported by `tools/sandbox.test.mjs`

**Interfaces:**
- Consumes: as Task 2.
- Produces:
  - `LIMITS = { memtableStops: [4, 8, 16], batch: 20, maxWrites: 400, keys: 60, fanIn: 4 }`.
  - `SEED`, `headline(seed, preset = {})` — the mean places checked per read over all live keys at the preset's start state.
  - `create(preset = {})`, fields and defaults: `memtable: 8`, `compaction: true`, `writes: 60`, `seed: SEED`. `writes` is a multiple of `batch` from 0 to `maxWrites`.
  - State getters: `memtable`, `compaction`, `writes`, `version`, `last`. Methods: `write()` (`batch` more writes; `null` at `maxWrites`, changing nothing), `setMemtable(n)`, `setCompaction(on)`, `read()` (reads the next key of a seeded sequence over the live keys; `null` when no key has been written), `reset()`.
  - Readers: `memtableKeys(): number[]`; `levels(): Array<Array<{ id: number, keys: number }>>` (level 0 first; in each level the oldest file first; `id` never reused, so a file can be followed across changes); `lastRead(): { key, checked: Array<{ level: -1 } | { level, id }>, found: { level: -1 } | { level, id } } | null` (`-1` is the memtable); `stats(): { live, flushes, merges, diskKeys, amplification, meanChecked }`.
  - `prompt(state)`, `describe(state)`, `tallyRows(state)` — one row for the memtable and one per level that has ever held a file: files and keys.

**Rules the tests pin:**
- Write `n` sets key `floor(next() × keys)` to version `n`, from `stream(seed)`. The memtable is a map, so a key written twice holds its newer version.
- When the memtable holds `memtable` keys it is flushed: its keys become one new file on level 0 and it empties.
- With compaction on, after a flush, while any level holds `fanIn` files, those files merge into one file on the next level that keeps each key's newest version. With compaction off no merge happens.
- A read checks the memtable, then level 0's files newest first, then level 1's newest first, and so on, and stops at the first place holding the key. That place always holds the key's newest version.
- `diskKeys` counts every key written by a flush or a merge. `amplification = diskKeys / writes` (0 when `writes` is 0). `meanChecked` is the mean, over live keys, of the places a read of that key checks.
- Changing the memtable size or the compaction switch replays the same writes from the first under the new setting. It clears `lastRead`.

- [ ] **Step 1: Write the failing tests:**
  - `no live key is ever lost, and a read returns its newest version`, after every batch, for every memtable stop and both compaction settings, to 400 writes.
  - `with compaction off, every file is on level 0 and the files equal the flushes`; `with compaction on, no level ever holds fanIn files after a write`.
  - `a merged file holds each key once`; `diskKeys equals the keys of every file ever written`.
  - `compaction lowers meanChecked and raises amplification` at 400 writes for every memtable stop — or, where it does not for the calibrated seed, the test states the model's numbers; it must not assume the direction.
  - `changing the memtable size or the switch replays the same writes`: the result equals a fresh model created with that setting and the same `writes`.
  - `the same seed gives the same tree; reset restores the start and clears the last read`.
  - `limits: write returns null at 400 and changes nothing; read returns null with no writes; bad presets throw RangeError`.
  - `sentences`: a read found in the memtable says one place; one file and one key are singular; before any flush the status says nothing is on disk and gives no ratio; no "NaN", no "0 of 0"; every number in `describe` and `tallyRows` equals the model's own, across every stop, both settings and every batch.
  - `each lsm entry's start state is typical` and the default preset's, `the seed is typical`, `the start state reads as pinned`.
- [ ] **Step 2: Run.** Expected: fail.
- [ ] **Step 3: Implement** and calibrate, as Task 2 Step 3.
- [ ] **Step 4: Run all eight gates.** Expected: pass.
- [ ] **Step 5: Commit** `lsm: the model`.

### Task 5: `lsm` scene on two figures, and two scenes on one page

**Files:**
- Create: `tools/template/sandbox/scenes/lsm.js`, `tools/sandbox-drivers/lsm.mjs`, `content/visuals/sandbox-lsm-deep-notes.svg`
- Modify: `tools/sandbox-posters.mjs`, `content/visuals/sandboxes.json`, `tools/sandbox-three-entry.mjs` (only for a new name), `LLD/CoreConcepts/DataIndexing.md`, the errata file
- Test: `tools/sandbox.test.mjs`, `tools/sandbox-browser.test.mjs`

**What the reader sees.** The memtable at the front of a grid floor: a block whose **height is the keys it holds**, inside an outline as tall as its size. Behind it one row per level, level 0 nearest. Each file is a block in its level's row, **height: keys in that file**, newest at one end. The places the last read checked are `ACCENT`; everything else is the line colour. Labels name "Memtable" and each "Level n", and one scale label states what full height is. When a row holds more files than fit at full width the blocks thin, as `count-min` thins at 64 columns. A flush and a merge are shown by the blocks moving to their new place, then stopping. Controls: **Write 20 keys** (`data-action="write"`, primary), **Read a key** (`data-action="read"`), **Reset**, `stops` named `memtable` labelled "Memtable size" ("8 keys"), `toggle` named `compaction` labelled "Compaction", the tally, the status, and a note: "Writes pick from 60 made-up keys, so some overwrite others. Real engines keep a write-ahead log and use Bloom filters to skip most files; neither is drawn."

Entries, `scene: "lsm"`, `title: "Fill the tree yourself"`, `description: "Write keys, read one back, change the memtable size and switch compaction off."`:

| id | asset | preset |
|---|---|---|
| `lsm-deep-notes` | `content/visuals/sandbox-lsm-deep-notes.svg` | `{}` |
| `lsm-database-indexing` | `LLD/SystemDesign/CoreConcepts/assets/jrlp5dG9G_Yx.2y5dforf83vye.svg` | `{ "compaction": false }` |

Markdown, one line: `LLD/CoreConcepts/DataIndexing.md`, section "#### Compaction Process": directly after the closing fence of its mermaid block, before the heading "#### LSM Tree Trade-offs". Line: `![An LSM tree after 60 writes: a memtable in memory and the files it has been flushed into, level by level. Every flush adds a file a read may have to check.](../../content/visuals/sandbox-lsm-deep-notes.svg)`. `LLD/SystemDesign/CoreConcepts/DatabaseIndexing.md` is not edited in this task: its LSM image is swapped by the registry.

- [ ] **Step 1: Write the failing tests:**
  - `tools/sandbox.test.mjs`: the registry order test with two more entries; `lsm` in the pinned `Object.keys(POSTERS)` list and `FIGURE_CHECKS`.
  - `tools/sandbox-browser.test.mjs`: for each of the two presets, mounts, is drawn, matches the model and stops moving; `each lsm control changes the model and the status`; `Write goes dead at 400 writes and the focus moves to Reset`; `a read marks the places it checked` (the accent is drawn after **Read a key**, and the status names how many places); `the fullest tree (memtable 4, compaction off, 400 writes) mounts and settles` (through `wholeStage`, `WHOLE` window); fast input and reduced motion; `the lsm rows stay in view from every side and at both ends of the tilt` at 1200 and 360 px; `lsm fits a 360 px phone`; `lsm controls have names and the status is announced`.
  - `two different scenes on one page each mount, answer their own controls and dispose alone` — a harness page with a `geo-cells` figure and an `lsm` figure: both reach `ready`; a control of one changes only that figure's status; toggling one back to its diagram leaves the other drawn; the page reports no problems.
- [ ] **Step 2: Run.** Expected: fail.
- [ ] **Step 3: Implement** the scene, the driver (`drawn` returns the line colour only, since a start state has no read yet; steps: press `[data-action="write"]`; press `[data-action="read"]`; `setStop` `memtable` to `'max'`; `setSwitch` `compaction` to the opposite of the preset's start), and the `lsm` figure function (the memtable and each level's files as bars with their key counts).
- [ ] **Step 4: Add** the two entries, run `node tools/sandbox-posters.mjs`, add the image line.
- [ ] **Step 5: Run all eight gates.** Expected: `sandboxes OK — 20 figures on 18 pages`. `LLD/SystemDesign/CoreConcepts/DatabaseIndexing.md` now carries two scenes.
- [ ] **Step 6: Break-it check.** Make the driver's read step press a selector that does not exist; `node tools/check-sandbox.mjs` must fail naming an `lsm` figure and the step. Restore.
- [ ] **Step 7: Screenshots**, as Task 3 Step 7, for the two entries, and one of the whole Database Indexing page section showing both figures.
- [ ] **Step 8: Errata**, as Task 3 Step 8, for the two LSM sections, under the same dated heading.
- [ ] **Step 9: Commit** `lsm: the scene, on both indexing pages`.

### Task 6: Documentation and the round's evidence

**Files:**
- Modify: `ARCHITECTURE.md` (§11), `README.md` only if it states something this round made false

- [ ] **Step 1: Update `ARCHITECTURE.md` §11:** the scene table (two more rows); `model.js` and what it exports; `kit.own`, `stage.perUnit`, `stage.easing`, `stage.pad`, `controls.limit` and `.sandbox-plate`; `prompt(state)` in the model contract and that a generated figure strips exactly it (replacing the "watch the <something>." rule in "Adding a scene" step 5); `tools/sandbox-typical.mjs`; the shared budget's new count; the five scene test files; that one page may carry two scenes and the test that holds it.
- [ ] **Step 2: Run all eight gates** and record each result line.
- [ ] **Step 3: Measure** gzip sizes against the budgets and record them: the loader, the shared total, and each of the six scenes with its model.
- [ ] **Step 4: Regenerate every screenshot** with `--shots` at the final commit, into a folder outside the repository, and report its path.
- [ ] **Step 5: Commit** `Sandbox docs: the shared helpers and two more scenes`.
