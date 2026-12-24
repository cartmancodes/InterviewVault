# 3D Sandbox Figures — Design

**Date:** 2026-12-24
**Status:** Approved by the owner on 2026-12-24, including the `CLAUDE.md` gate-list
edit and the two new dependencies. The owner asked for three.js to "explain all concepts
in a much more user intuitive manner", was shown four live prototypes, and chose
**Sandbox in 3D**. Everything below that the owner did not say is the designer's call
and is marked "(designer's call)".

## Intent and the why

Today a page explains a concept with prose, a static diagram and, on four figures, a
scripted step walkthrough. All three show one case the author picked. A sandbox lets the
reader change the system and see what follows: remove a database and watch which keys
move, add virtual nodes and watch the shares even out. The reader tests their own "what
if" and the page answers with a picture and a number.

3D is used because it gives the scene a spare axis for a quantity. In the first sandbox,
height is load: a taller stack of keys means a busier node.

## What the owner saw and chose

The prototype is a private artifact, "3D explainer options", option 3. Its source is in
the session scratchpad and is a **throwaway spike**: it is a reference for behaviour and
look, and none of its code is assumed to be kept. What option 3 does:

- A hash ring drawn in the Blueprint look: a blue stage (`#1C4C86`), pale line work
  (`#EAF3FF`), a polar grid, an orthographic camera looking down at an angle.
- One pedestal per virtual node, coloured by its database. A coloured band on the ring
  shows the arc each virtual node owns.
- One coin per key. A new coin drops above its own hash position, walks clockwise to the
  first virtual node and joins that node's stack. When ownership changes, only the
  affected coins walk to their new owner.
- Controls under the stage: **Add a database**, **Drop 10 more keys**, a **Virtual nodes
  per database** slider, and one **Remove DBn** button per database.
- A tally row per database ("DB1 owns 31% of the ring, holds 9") and a status line that
  compares the change with modulo hashing ("That change moved 7 of 30 keys. With hash mod
  N, the same change would have moved 19 of 30.").
- Drag turns the view. Double-click resets it.

The owner did not name a look. Blueprint is assumed because option 3 opens in it
(designer's call, flagged to the owner).

## Goals

1. On a page with a sandbox, a reader can change the system with ordinary buttons and a
   slider, and the scene, the tally and the status line all respond.
2. The first sandbox, the hash ring, ships on both consistent hashing pages.
3. A second sandbox can be added later by writing one scene module and one registry
   entry, with no change to the build or the shared kit.
4. A page without a sandbox downloads nothing new. A page with one is complete and
   readable before the sandbox loads, and stays that way if it never loads.
5. Every number the sandbox shows is computed from its live state.
6. All existing gates stay green, and a sandbox that is broken fails CI.

## Non-goals

- Sandboxes for other concepts. Each is a later project with its own short design; the
  proposed order is under "After this project".
- The step player, the scroll story, and the Paper and Night looks from the prototype.
  No look switcher ships.
- Replacing mermaid diagrams or the four existing walkthrough figures.
- Editing the prose or diagrams of any page under `LLD/**` or `DSA/**`.
- WebGPU, physics, post-processing, loaded 3D models, textures, sound.
- Saving the reader's sandbox state, or tying it to practice progress.
- 3D on the landing page or the vault index.
- Installing a third-party three.js skill into `.claude/skills/`. The research found
  `CloudAI-X/threejs-skills` (MIT, 18 skills). Adding it puts third-party instructions
  into this repo, so it is the owner's decision and is not part of this work.

## Anti-goals

The work has failed, even if it runs, if any of these is true:

- **Depth is decoration.** Every scene must say what height (or depth) measures. If a
  concept has no quantity to put on the third axis, it does not get a 3D sandbox.
- **A number flatters the lesson.** No hard-coded results and no hand-picked sample that
  beats the average. See "Honest numbers".
- **The canvas is the only source of the lesson.** Someone using a screen reader, or a
  browser without WebGL, must be able to get the same lesson from the controls, the
  tally, the status line and the static figure.
- **Pages get heavier for readers who never see a sandbox.**
- **Something moves on its own.** No idle spin, pulse or drift. Motion happens only as a
  direct result of a reader's action and then stops.
- **`site/` is edited by hand.**

## Constraints

- The site has no bundler and no framework. Client code is hand-written files in
  `tools/template/`, copied to `site/assets/` by `tools/build-site.mjs`.
- `tools/check-site.mjs` parses every top-level `site/assets/*.js` with `new Function`,
  which rejects `import` and `export`. It does not look inside subfolders. So ES modules
  placed in a subfolder would pass unchecked today.
- `tools/template/_headers` marks `/assets/*` as immutable for a year and then lists
  short-lived exceptions by file name. The open PR #6 reports that `_headers` is not
  applied by the deploy's wrangler version. The design has to be right in both cases.
- The site has a light and a dark theme, set as `data-theme` on `<html>` by `theme.js`.
- WCAG 2.2.2 is already enforced for the landing page by `tools/check-motion.mjs`.
- Project rules in `CLAUDE.md`: never edit `site/`, browser code is `javascript`, run
  every gate before claiming done, commit new files promptly. Editing a document under
  `LLD/**` means reading `.claude/skills/onboard-doc/SKILL.md` first.
- three.js, classic WebGL build, measured for this design: r187 is about 195 KB with
  gzip when minified whole. The npm package ships unminified files only.

## Approaches

1. **A sandbox figure inside the lesson page (chosen, designer's call).** The page keeps
   its ordinary image. A registry marks that image as having a sandbox, the build wraps
   it in the existing figure frame, and a small loader swaps in the live scene when the
   reader scrolls near it. The sandbox sits beside the text it explains, readers without
   script or WebGL keep the diagram, and it reuses the frame, caption and transcript the
   site already renders. Cost: lesson pages that have a sandbox can pull about 200 KB
   more, on demand.
2. **A separate "Labs" collection.** Each sandbox is its own full page at `/labs/<slug>/`,
   linked from the lesson. Bigger canvas and no weight on lesson pages, but the reader
   must leave the explanation to try it, and it needs a new collection, nav entry and
   page template. Rejected: the point is to explain the concept where it is taught.
3. **React Three Fiber with a bundler.** Faster scene authoring through ready-made
   components, but it adds React, a bundler and a new CI build stage to a site that has
   none, and a larger download. Rejected: too much machinery for a handful of scenes.

A fourth idea, describing every sandbox as JSON read by one generic engine, was dropped
early. Sandboxes differ in their simulation rules, so the JSON would grow into a
programming language.

The owner picked the interaction (sandbox) and left the build approach to the designer.

## Design

### Authoring

Markdown does not change shape. A page shows a sandbox by embedding an ordinary image
whose asset is listed in a new registry, `content/visuals/sandboxes.json`, the same way
`content/visuals/walkthroughs.json` marks walkthrough figures today:

```json
[
  {
    "id": "hash-ring-deep-notes",
    "scene": "hash-ring",
    "asset": "content/visuals/virtual-node-ring.svg",
    "title": "Change the ring yourself",
    "description": "Add or remove a database, add keys, and change how many virtual nodes each database gets.",
    "preset": { "servers": 3, "virtualNodes": 3 }
  }
]
```

- `asset` is the static figure. It is what the page shows before the sandbox loads and
  whenever it cannot load.
- `scene` names a scene module. Several entries may use the same scene.
- `preset` is passed to the scene untouched. Its shape belongs to the scene.
- An asset may appear in `sandboxes.json` or `walkthroughs.json`, never both. The build
  fails if it is in both, or if `scene` names a module that does not exist.

Two entries ship:

| Page | Asset | Start state |
|---|---|---|
| `LLD/CoreConcepts/ConsistentHashing.md`, "Hash Ring with Virtual Nodes" | `content/visuals/virtual-node-ring.svg` (already embedded) | Three databases, three virtual nodes each |
| `LLD/SystemDesign/CoreConcepts/ConsistentHashing.md`, "Virtual Nodes" | `LLD/SystemDesign/CoreConcepts/assets/c4QXQ-8FZC_W.3zu-s0zd1-05j.svg` (already embedded) | Four databases, three virtual nodes each |

Every position comes from the hash on both pages (designer's call). The first page's
static figure places its nine virtual nodes by hand at 5, 15, 25 … 95, in a strict
DB2, DB1, DB3 order. That layout cannot be the sandbox's start state: it is far more
even than a hashed ring with three virtual nodes, and removing DB2 from it sends all of
DB2's keys to DB1. So the sandbox's ring differs from the static figure it replaces, and
the sandbox says so in one line: "Positions here come from a real hash, so they differ
from the hand-placed diagram."

Neither page's markdown changes in this project. See "Page text" under Honest numbers.

### What the build emits

For an image whose asset is in the registry, `renderFigure` produces the figure it
produces today (heading, static image, caption, "Read diagram labels" transcript, "Open
full size" link) with three differences:

- the kind label reads "Interactive sandbox";
- the `<figure>` carries `data-sandbox="<id>"`;
- the entry (scene, title, description, preset) is embedded as JSON in the figure, the
  way walkthrough steps are embedded now.

A page that contains at least one sandbox figure also gets one stylesheet link and one
`<script type="module">` for the loader. Pages without a sandbox get neither.

### Client files

Source lives in `tools/template/sandbox/` and is copied to `site/assets/sandbox/`.

| File | Responsibility |
|---|---|
| `loader.js` | Finds sandbox figures, decides whether to load, loads three.js, the kit and the scene on demand, mounts, and handles failure. Small enough to be cheap on its own. |
| `kit.js` | Everything a scene should not rewrite: the stage (renderer, resize, pixel-ratio cap of 2), the Blueprint look (colours, grid, line materials), the camera rig (drag, keys, reset), HTML labels placed over 3D points, the render loop, and helpers that build the controls, tally and status line. |
| `scenes/hash-ring.model.js` | The ring's rules with no DOM and no three.js: servers, virtual nodes, keys, ownership, shares, and how many keys a change moved under the ring and under modulo hashing. Importable by Node for tests. |
| `scenes/hash-ring.js` | The ring's picture and controls, built on the kit and the model. |
| `sandbox.css` | Stage, controls, tally and status styles, using the site's tokens. |

A scene module exports one function, `mount(host, { kit, THREE, preset, reducedMotion })`,
and returns `{ dispose() }`. That is the whole contract between the loader and a scene.

The split between kit and scene must not be shaped by the ring alone. While building the
kit, the builder checks each kit feature against two other scenes on paper, quorum
replication and Kafka consumer groups (see "After this project"): a feature that only
the ring would use belongs in the ring's scene.

### three.js

- Added to `tools/package.json` as an exact-pinned dependency, **`three@0.187.0`**, the
  version the prototype ran on (designer's call; r188 was three days old when this was
  written).
- The build produces one minified ES module from the npm package and writes it to a path
  that contains the version, for example `site/assets/vendor/three-0.187.0.min.js`.
  Because the version is in the path, the year-long cache on `/assets/*` is safe for it.
- `esbuild` is added to `tools/package.json` to do this one job (designer's call). The
  input is a small entry file that re-exports only the three.js names the kit and scenes
  use, so unused parts can be dropped. The site's own modules are **not** bundled.
- Nothing is fetched from a CDN at run time or at build time beyond `npm ci`.

### Loading

1. With no script, the page shows the static figure. Nothing else happens.
2. The loader checks for WebGL. Without it, the static figure stays and nothing is added.
3. If the browser reports `Save-Data`, the loader does not load on scroll. It adds a
   button under the figure, "Load the 3D sandbox", and loads only on a press
   (designer's call).
4. Otherwise it loads when the figure comes within about 300 px of the viewport.
5. The static figure stays visible until the scene has drawn its first frame, then the
   stage takes its place. The loader adds a toggle to the figure heading, "Show the
   diagram" / "Show the sandbox", that swaps the two in place (designer's call). The
   existing "Open full size" link, which `figures.js` turns into a zoom dialog holding
   the whole figure, is offered only while the static diagram is showing. The live
   sandbox is never moved into that dialog.
6. If any file fails to load or the scene throws while mounting, the static figure stays
   and one line appears under it: "The 3D sandbox could not load. The diagram above
   still shows the idea." (Reworded after approval: the loader is shared by every
   scene, and the sandbox's ring is no longer the diagram's ring.)
7. Mounting must not move what the reader is looking at. The stage keeps a fixed aspect
   ratio at every width.

An update to the kit or a scene must reach returning readers on their next visit, and
that must not depend on cache headers: `_headers` asks for an hour on `figures.js` and a
year on the rest of `/assets/*`, while PR #6 reports that production currently serves
every asset with `max-age=0`. So the URL of each module file changes when its content
changes. The mechanism is left to the builder.

### The hash ring sandbox

**Lesson.** (1) Changing the set of databases moves only the keys on the affected arcs,
where modulo hashing would move most of them. (2) More virtual nodes per database make
the shares of the ring more even.

**What height means.** A stack's height is the number of keys that virtual node holds.

**State and rules.**

- Positions run 0 to 99.99 around the ring, clockwise seen from above, 0 at the back.
  A key belongs to the first virtual node at or after its position, wrapping at the end.
- Key positions and virtual-node positions come from one deterministic 32-bit string
  hash (`"DB1-vn1"`, `"key-…"`), so every reader sees the same ring. A preset sets only
  how many databases and virtual nodes the sandbox starts with.
- Limits: 1 to 6 databases, up to 60 keys, 30 keys at the start.
- **Virtual nodes per database:** a slider with eight stops, 1, 2, 3, 4, 8, 16, 32, 64
  (designer's call; the prototype stopped at 16, where shares are still visibly uneven).
  Both shipped entries start at 3. Moving the slider re-derives every position from the
  hash. Above about 18 virtual nodes in total, per-node labels hide
  and pedestals shrink; the coloured arc bands and the tally carry the picture.
- **Add a database** adds the next free name (DB1 to DB6) with hashed positions. Other
  databases' virtual nodes do not move.
- **Remove DBn** removes that database. Disabled when one database is left.
- **Drop 10 more keys** adds ten keys. Disabled at 60.
- **Reset** returns to the start state (designer's call; not in the prototype).
- After every change the status line reports how many keys moved, and how many the same
  change would have moved under `hash mod N` for the same keys. After a slider move it
  reports the spread of shares instead, since no database was added or removed.
- The tally shows, per database, its share of the ring (from arc lengths) and the number
  of keys it holds.

**Motion.** A new coin drops above its position, walks the outer lane to its owner and
joins the stack. A re-homed coin walks the shorter way round. Each change settles within
about two seconds. With reduced motion on, coins and the camera jump to their end state.

### Honest numbers

- Every figure in the tally and status line is computed from the current model at the
  moment it is shown. No result text is hard-coded.
- The hash function and the naming scheme (`"DB1-vn1"`) are fixed first and are never
  tuned to make a result look better. In particular, the ring is not chosen so that the
  shares improve at every slider stop.
- The start state must be typical. The only thing chosen is the starting key set: the
  builder measures, over at least 1,000 key sets, how many keys move when one database is
  removed from the start ring, and picks a key set whose result falls in the middle half
  of that distribution. The measurement and the choice are recorded in a comment next to
  the seed.
- Any sentence the sandbox itself shows about what "usually" happens must match what the
  model produces. More virtual nodes make the shares more even on average, but one fixed
  ring can get less even between two stops. The hint is written after measuring the
  shares at every stop on both start rings, says "on average", and says no more than
  those numbers show.
- When a database is removed, the status line also says where its keys went, per
  remaining database, so the reader sees how evenly they spread.

**Page text.** This rule covers the sandbox's own words. The two pages' prose and
diagrams are not edited in this project (designer's call, matching the earlier practice
of recording body errors without fixing them). One conflict is known and goes to the
owner with this design: on the first page, the "Removing Server with Virtual Nodes"
diagram sends all three of DB2's ranges to DB1 and then says DB1 and DB3 each get about
33% and "Load distributed evenly!". The sandbox will not show an even split at three
virtual nodes. If the builder finds other page sentences the sandbox contradicts, they
are appended to `docs/superpowers/specs/2026-12-22-body-errata-found-during-question-review.md`
under a new dated heading, not fixed.

### Accessibility and motion

- The canvas is hidden from assistive technology. The stage has a text label that names
  the scene. The controls are native buttons and a native range input with visible
  labels.
- The status line is a polite live region, so each change is announced as a sentence.
- Turning the view works from the keyboard: the stage can take focus, the arrow keys
  turn it, and Home resets it. A short visible hint says so.
- Nothing relies on colour alone: every database is named in its label, its tally row
  and its remove button.
- Line work, labels and database colours meet 3:1 against the blue stage, and label text
  meets 4.5:1. The prototype's database colours (`#79C3F0`, `#F29BB0`, `#6FCFA9`,
  `#FFD808`, `#B79CF0`, `#F5A65B`) are a starting point, to be checked.
- No motion starts on its own, and none lasts past the settle. The render loop draws
  only while something is moving or being dragged, and stops when the figure is
  off-screen or the tab is hidden.
- `prefers-reduced-motion` is honoured as described under Motion, including when the
  preference changes while the page is open.

### Theme

The stage keeps the Blueprint blue in both themes (designer's call: it reads as a
diagram surface in either). The controls, tally and status line around it follow the
site's light and dark tokens. Switching the theme while a sandbox is open must not
require a reload.

### Budgets

| Item | Budget, gzip |
|---|---|
| Added to a page with no sandbox | 0 bytes |
| Loader | 3 KB |
| Kit, scene, model and stylesheet together | 20 KB |
| three.js as built | 200 KB, and the measured size is written in the PR |

On a mid-range laptop the scene should stay smooth with 6 databases, 64 virtual nodes
each and 60 keys. If it does not, the builder reduces draw calls (instancing) before
reducing the limits.

### Gates and tests

- **Model tests.** Node tests for `hash-ring.model.js`: ownership including wrap-around,
  shares summing to 1, the ring and modulo move counts for a known change, the limits,
  and determinism.
- **Build tests.** A registry entry produces a figure with `data-sandbox` and the
  embedded entry; a page with a sandbox gets the loader and stylesheet and a page
  without gets neither; an asset in both registries, or an unknown scene, fails.
- **Module syntax.** `tools/check-site.mjs` is extended so every file under
  `site/assets/sandbox/` is parsed as an ES module and a syntax error fails the gate.
- **Browser smoke test, a new gate** `tools/check-sandbox.mjs`: open each built page that
  has a sandbox in headless Chrome (Puppeteer is already a dependency; software WebGL),
  wait for the scene to mount, press Add a database and Remove, move the slider, switch
  to the diagram and back, and fail on any page error, a missing mount, or a status line
  that did not change.
- The model tests and the new gate run in CI (`.github/workflows`) before deploy, and
  the gate list in `CLAUDE.md` is updated to include them. This edits the project's
  standing instructions, so it is called out here for the owner's approval.

### Acceptance by the owner

Headless Chrome cannot judge how the sandbox feels. Before merge, the owner opens both
pages on their own machine and phone (local preview: `cd site && python3 -m http.server
8899`) and confirms the look, the frame rate and the touch behaviour. Screenshots from
the headless run go in the PR.

## Left to the builder

- File and function names inside the kit, and how the kit is split internally.
- How module URLs are made to change with their content, as "Loading" requires.
- How the gate parses ES modules, and how the model tests are wired into CI.
- Whether three.js is built from an export list or minified whole, within the budget.
- Instancing and other rendering choices, within the budgets.
- The exact wording of hints and status sentences, within "Honest numbers".

## After this project

Each of these is its own project with a short design of its own (what the controls are,
what the lesson is, what height measures). Proposed order (designer's call), by how many
pages lean on the concept and how naturally it has a quantity for the third axis:

1. **Quorum reads and writes.** Controls: replicas N, read quorum R, write quorum W, fail
   a replica. Height: the version each replica holds. Pages: CAP theorem, DynamoDB,
   Cassandra.
2. **Kafka partitions and consumer groups.** Controls: partitions, consumers, produce
   rate. Height: lag per partition. Page: Kafka.
3. **Token bucket rate limiter.** Controls: refill rate, burst size, traffic. Height:
   tokens in the bucket. Page: Design Distributed Rate Limiter.
4. **LRU cache.** Controls: capacity, access pattern. Height: recency. Pages: Caching,
   DSA LRU Cache.
5. **Bloom filter.** Controls: bits, hash functions, items. Height: how many items set
   each bit. Page: Data Structures for Big Data.
6. **LSM tree levels and compaction**, **geohash precision**, **HNSW layers**: candidates,
   not yet ordered.

Pages whose concept is a flow of steps between boxes keep their diagrams. A sandbox is
added only where a reader has something to change and a quantity to watch.
