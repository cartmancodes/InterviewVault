# 3D Sandbox Rollout — Design

Date: 2026-12-26
Builds on: `docs/superpowers/specs/2026-12-24-3d-sandbox-figures-design.md` (the first
sandbox, the hash ring). That document's Anti-goals, Loading, Accessibility and motion,
Theme and Honest numbers sections stay in force and are not repeated here. Where this
document says "the first design", it means that file. `ARCHITECTURE.md` §11 describes
what was built.

Branch: `feature/3d-sandboxes-rollout`, cut from `feature/3d-sandbox-figures` (PR #8,
still open when this was written). Each round below opens its own pull request.

## Intent and the why

The hash ring showed that a reader learns more from changing a system than from one
frozen diagram. The owner asked for the same evaluation across every article, and for a
sandbox wherever it helps. "Helps" is held to the test the ring passed: the reader has
something to change, and the third axis measures something real. A page that fails the
test keeps its diagrams.

## What the survey found

All 127 articles under `LLD/**` and `DSA/**` were surveyed against five tests: knobs the
article itself discusses, a quantity for the third axis, a lesson that only shows when
something changes, numbers a small simulation can compute, and a real section on the
mechanism. The full result is in the appendix.

- 64 articles: no. Request flows, architectures, step sequences, tables.
- 7 mechanisms pass and get a new scene (below).
- 4 more pages teach the hash ring with a ring figure and can reuse the existing scene.
- 5 mechanisms the survey rated strong are **not** built, because their third axis is a
  bar chart's value axis and nothing else (designer's call): HyperLogLog registers, the
  news feed fan-out threshold, metrics rollup tiers, Slack's bounded queue, Discord's
  request coalescing. See "Not in this project".
- Quorum reads and writes, first on the first design's "After this project" list, is
  dropped. No page teaches it in more than a paragraph. Kafka partitions, second on that
  list, becomes a preset of the shard load scene.

## Goals

1. Seven new scenes and four more hash ring figures ship in three rounds, each round a
   reviewable pull request that leaves every gate green.
2. A new scene needs one scene module, one model, one test driver, its model tests and
   its registry entries. After round 1's shared changes, it needs no change to the
   build, the loader or the gates.
3. Every scene obeys the first design's anti-goals. In particular each scene states what
   height measures, and every number shown is computed from the live model.
4. A page with no sandbox still downloads nothing new. A page with a sandbox downloads
   only the scene it shows.
5. Existing diagrams stay where they are. A sandbox either takes the place of an image
   that already shows the same thing, or sits in one new figure added below what is
   there.

## Non-goals

- The five overruled mechanisms, quorum, a Bloom filter scene, and any scene not listed
  under "The scenes".
- Any 2D interactive or new step walkthrough. The survey's walkthrough suggestions are
  recorded in the appendix for a later project.
- Rewriting prose, or changing or removing any existing mermaid block or image, on any
  page. The only markdown edit allowed is adding one image line per new figure (see
  "Where a sandbox sits").
- Fixing page text the sandbox contradicts. As in the first design, it is appended to
  `docs/superpowers/specs/2026-12-22-body-errata-found-during-question-review.md` under a
  new dated heading.
- Everything the first design lists as a non-goal: other looks, a look switcher, saved
  state, physics, textures, WebGPU, 3D on the landing page, a third-party three.js skill.

## Anti-goals

The first design's six anti-goals apply unchanged. Two more for a rollout:

- **Scenes drift apart.** A reader who has used one sandbox must find the next one
  familiar: same stage, same panel under it, same kinds of control, same tally and status
  line, same hint. A scene does not invent its own chrome.
- **A scene teaches more than its page.** A control or a number the host page never
  discusses is out, even if it is true and interesting.

## Constraints

- Everything under "Constraints" in the first design.
- The registry keys a sandbox by the repository path of one image. A mermaid block has no
  path, and many host sections have only mermaid blocks or no figure.
- `tools/check-sandbox.mjs` is written around the ring's own controls
  (`[data-remove]`, `[data-action="add"]`, `[data-control="vnodes"]`) and the ring's
  colours. It cannot check a second scene as it stands.
- `tools/sandbox.test.mjs` budgets "kit, scene, model and stylesheet together" at
  20,480 bytes gzip. Today that sum is 15,225 with one scene, so a second scene breaks
  the test as written.
- Measured today, gzip: `kit.js` 4,622; `sandbox.css` 1,636; `loader.js` 2,137;
  `hash-ring.js` 5,133; `hash-ring.model.js` 3,834; three.js about 136,200.
- `tools/sandbox-three-entry.mjs` exports only the three.js names in use, and a test
  holds the list to exactly the names the modules use.
- Editing a document under `LLD/**` means reading `.claude/skills/onboard-doc/SKILL.md`
  first.

## Approaches

**How to roll out** (the owner chose 1):

1. **Rounds.** One design for the whole list, built in three rounds with a pull request
   each, so the look can be steered after the first three scenes.
2. All seven in one run and one pull request. No pauses, but the largest review and no
   chance to adjust.
3. Ring reuse plus one scene, then decide.

**Where a sandbox sits when the section has no matching image** (designer's call, told
to the owner before the rollout was chosen):

1. **Add one image line to the page (chosen).** A static figure of the sandbox's start
   state is committed under `content/visuals/` and embedded with an ordinary image line,
   the way `virtual-node-ring.svg` already is. The registry, the build and the loader
   work unchanged, the markdown stays the source of truth, and a reader without script
   or WebGL gets a real figure. Cost: a one-line edit to each such page.
2. Teach the registry to attach to a mermaid block by page and heading. No markdown
   edit, but it replaces a flow diagram with a scene that shows something different, and
   it adds a second, fragile way to key an entry (headings get renamed).
3. Only build where an image already exists. Leaves out half the strong hosts, including
   both rate limiter pages and the Deep Notes pages.

**How scenes are written** (designer's call):

1. **One module per mechanism, with presets (chosen).** Same as the ring. Pages that
   teach the same mechanism share a scene and differ by preset.
2. One generic "bars on a floor" engine driven by JSON. Rejected for the first design's
   reason: the scenes differ in their rules, not their bars.

## Design

### Where a sandbox sits

Two cases, decided per page in the scene tables below:

- **Swap.** The section already has an image that shows the scene's subject (a hot
  shard, a counter grid, a layered graph). A registry entry names that image. No
  markdown changes. This is how the ring works today.
- **New figure.** Otherwise a static figure is added and one image line is inserted in
  the markdown at the place the scene's table names: after the last figure of the
  passage that teaches the mechanism, or after the paragraph that states the lesson when
  that passage has no figure. The existing figures are left alone. An image is never swapped when it shows something else (for example the
  Token Bucket drawing is not replaced by a three-algorithm comparison).

**Static figures.** One SVG per registry entry that needs one, at
`content/visuals/sandbox-<entry id>.svg`, showing that entry's start state with the same
numbers the sandbox shows on load. They are written by a script from the scene's model
(`tools/sandbox-posters.mjs`, one function per scene) and committed. A unit test
regenerates each one and fails when the committed file differs, so a figure cannot go
stale against its model. They follow the conventions of the existing
`content/visuals/*.svg` files: a `<title>` and `<desc>`, real `<text>` labels (the build
turns them into the "Read diagram labels" list), a white card, readable in both themes.
The image line's alt text states the lesson in a sentence, because the build uses the alt
text as the figure's caption.

A page links to it the way existing pages do:
`![alt](../../content/visuals/sandbox-<id>.svg)` with the right number of `../`.

### Shared changes (first task of round 1)

**Test drivers.** Each scene gets `tools/sandbox-drivers/<scene>.mjs`, used only by the
gates. It exports:

- `drawn(preset)`: the colours a drawn stage must contain, as
  `{ line, colours }` in the form `notDrawn` already takes.
- `steps`: an ordered list of `{ name, act(figure, page) }`, each a reader action on
  that scene's controls. At least three steps, and at least one of each control kind the
  scene has.

`tools/check-sandbox.mjs` drops its ring-specific code and, for each figure, loads the
driver named by the entry's scene, checks the stage is drawn, runs every step, and fails
if the status line did not change after a step, exactly as it does for the ring today.
Everything else it checks stays: page errors, the `ready` state, the toggle, the heading
and caption swap, a drawn canvas after returning from the diagram. The ring's present
checks move into `tools/sandbox-drivers/hash-ring.mjs` unchanged in substance.

`tools/template/sandbox/scenes/` holds only scenes and their models. A unit test fails
if any `scenes/<name>.js` that is not a `.model.js` lacks a `<name>.model.js`, a driver,
or a registry entry that uses it. The registry's scene check is tightened the same way,
so a model or helper file cannot be named as a scene.

**Budgets**, gzip. The loader and three.js budgets are already tested and do not
change. The single "kit, scene, model and stylesheet together" test of 20,480 is
replaced by the two middle rows:

| Item | Budget | Today |
|---|---|---|
| Added to a page with no sandbox | 0 | 0 |
| `loader.js` | 3,072 | 2,137 |
| `kit.js` + `sandbox.css` | 10,240 | 6,258 |
| Each scene with its model | 12,288 | 8,967 (ring) |
| three.js as built | 204,800 | about 136,200 |

A page loads the kit, the stylesheet and only the scenes its figures name, each when
that figure nears the screen. One page in this project carries two different scenes
(`LLD/SystemDesign/CoreConcepts/DatabaseIndexing.md`, round 2); every other page carries
one.

**Kit additions.** The scenes need two control kinds the ring did not:

- `choice({ name, label, options, value })`: pick one of a few named options (a
  strategy, a traffic pattern). Native radio inputs in a labelled group.
- `toggle({ name, label, checked })`: on or off. A native checkbox.

Both set `data-control="<name>"` like `stops` does, so drivers can find them. Anything
else a scene needs to draw (bars, lanes, a grid) it builds from `kit.solid`,
`kit.outline` and `THREE.*`. A helper moves into the kit only when a second scene would
otherwise copy it.

**Colours.** `COLORS` moves from `hash-ring.model.js` to `kit.js` and is re-exported, so
one list is shared. The ring is unchanged: it has no accent, and its fourth database
stays yellow. In the seven new scenes:

- `#FFD808` is reserved as the "watch this one" accent (`kit.ACCENT`): the hot key, the
  probed item, the search path, the query, the files a read checked. It is never used
  for a series.
- Ordinary items (other coins, other cells, other vectors, other files) are the
  blueprint line colour.
- Only `cache-eviction` and `rate-limit` colour a series, and they use the first three
  series colours for their three lanes. Shards, cells, layers and files are told apart
  by position and label, not colour.

A driver's `drawn()` names the line colour plus the colours its start state is certain
to draw (the accent, and the lane colours where there are lanes). Nothing relies on
colour alone, as before.

**Model contract.** As the ring: `<scene>.model.js` has no DOM and no three.js, exports
`LIMITS`, a `create…(preset)` that throws `RangeError` on a preset outside the limits,
`describe(state)` for the status sentence and `tallyRows(state)` for the tally. Every
preset field has a default, so `create…({})` returns a valid start state: the dev
harness mounts a scene that way, and a registry entry states only what differs. The same
seeded generator (`hash32` from the ring model, moved to a small shared
`tools/template/sandbox/seeded.js` with a `mulberry32`-style stream built on it) drives
every scene, so runs are repeatable and tests can pin exact numbers.

**Start states are typical.** The first design's rule, generalised: a scene's seed is
never tuned to flatter the lesson. For each scene the builder measures the headline
number over at least 1,000 seeds and picks a seed whose result falls in the middle half,
with the measurement recorded in a comment by the seed (the ring's
`tools/calibrate-hash-ring.mjs` is the pattern, generalised to
`tools/calibrate-sandbox.mjs <scene>`).

The rule covers the four new ring figures too. The ring's `KEY_SEED` was calibrated only
for its two shipped presets and does not change, so those figures and their pinned tests
stay as they are. For each new ring preset the builder runs the same measurement; where
the shipped seed falls outside the middle half, that registry entry carries its own
`keySeed` (which `createRing` already accepts), chosen and recorded the same way.

**Docs.** `ARCHITECTURE.md` §11 gains the driver contract, the new budgets, the two kit
controls, the static figure script and a short "adding a scene" list. The gate commands
in `CLAUDE.md` do not change. A "Sandbox figures" section is added to
`.claude/skills/onboard-doc/SKILL.md` saying how a page gets one (registry entry, swap or
new figure, never both registries). That edits a project skill, so it is called out here
for the owner's approval.

### Hash ring reuse (round 1)

Registry entries only; all four are swaps of an image that is already a ring.

| Page | Section | Asset | Preset |
|---|---|---|---|
| `LLD/SystemDesign/DeepDives/Cassandra.md` | "Partitioning" | `LLD/SystemDesign/DeepDives/assets/966P2zaW4ldT.2yom9v91yc_d5.svg` (8 token positions mapped to physical nodes) | 4 servers, 2 virtual nodes, noun "node" |
| `LLD/SystemDesign/ProblemBreakdowns/DistributedCache.md` | consistent hashing section | `LLD/SystemDesign/ProblemBreakdowns/assets/O2JPawRuBW2q.2eft6pgi1k-f7.svg` (8 nodes, no virtual nodes) | 6 servers, 1 virtual node, noun "node" |
| `LLD/SystemDesign/InaHurry/CoreConcepts.md` | "Consistent Hashing" | `LLD/SystemDesign/InaHurry/assets/eN_rt81ikr1T.3to257-6wyo2m.svg` (DB1 to DB4) | 4 servers, 1 virtual node |
| `LLD/SystemDesign/Patterns/Real-TimeUpdates.md` | "Pushing via Consistent Hashes" | `LLD/SystemDesign/Patterns/assets/2jOtJNVfE2KJ.0hepasbhg3q8l.svg` (8 nodes, no virtual nodes) | 6 servers, 1 virtual node, noun "server" |

Two of the images draw eight plain nodes. The ring's limit stays at six databases and
six colours (raising it would change the shipped figures, the palette and every
contrast check for no new lesson), so those two start at six. The ring already tells
the reader that its positions come from a real hash and differ from the hand-placed
diagram. A preset of one virtual node is used where the page draws a plain ring; the
slider still lets the reader add them. The ring says "database" in its labels today:
the builder adds an optional `noun` to the ring preset, defaulting to "database", so the
words match each page.

The Whatsapp pages and the Deep Notes summary page mention the ring in a bullet or a
short option and are left alone. So do the Online Chess and Google Docs breakdowns,
which the appendix lists under their main verdict.

### The scenes

Each scene below lists its lesson, what the floor and height show, its controls, the
numbers it reports, and its pages. Control wording follows the host page's own terms and
is set per page through the preset. Every scene also has **Reset**, the standard hint,
and a one-line note saying the data is a small made-up sample.

#### 1. `shard-load` (round 1)

**Lesson.** A hashed key spreads many keys evenly, but it cannot spread one hot key. More
shards do not help. Splitting the hot key does, and the price is a wider read. A key that
follows time or a lopsided category piles onto one shard however many there are.

**Floor.** Shards side by side as lanes. Each request is a coin dropped on the shard its
key routes to. **Height: requests on that shard.** Coins for the hot key are the accent
colour, so the reader sees whose coins make the tall stack.

**Controls.** Shard key (`choice`: a hashed id, a time-ordered key, a lopsided category);
Shards (`stops` 2, 3, 4, 6, 8); Hot key share of traffic (`stops` 0%, 10%, 25%, 50%);
Split the hot key into (`stops` 1, 2, 4, 8 sub-keys); **Send 100 more requests**.

**Numbers.** Tally row per shard: requests and share. Status: the busiest shard's share
against an even split, and when the hot key is split, how many sub-keys a read of that
key's total must touch and how many distinct shards they landed on. Sub-keys are routed
by the real hash, so two can land on the same shard, and the sentence says what happened.

**Model.** A seeded stream of requests over 200 keys, each with a sequence number and
one of eight categories with fixed, stated weights. Hashed id: `hash32(key) mod shards`.
Time-ordered: shards own consecutive time ranges, so new requests land on the newest.
Category: each category maps to one shard. Split: the hot key's requests take a suffix
`0…k-1` in turn and route by `hash32(key + '-' + suffix)`. Limits: at most 600 requests.

| Page | Section | Sits | Start |
|---|---|---|---|
| `LLD/SystemDesign/CoreConcepts/Sharding.md` | "Hot Spots and Load Imbalance" | swap `assets/yGa07BWkF-vk.1vvt68f120_0m.svg` | hashed `user_id`, 4 shards, hot key 25% |
| `LLD/SystemDesign/Patterns/ScalingWrites.md` | "Horizontal Sharding" | swap `assets/9k8uhxCPdLNu.1g-ybku-ecjw5.svg` | category key ("country"), 4 shards, no hot key |
| `LLD/SystemDesign/Patterns/ScalingWrites.md` | hot key deep dive, "Split All Keys" | swap `assets/x7p_1dnLgbCm.1kfgq_fxwq8u4.svg` | hashed id, 4 shards, hot key 50%, split 1 |
| `LLD/CoreConcepts/Sharding.md` | "Hot Spots and Load Imbalance" | new figure after the mermaid block | hashed `user_id`, 4 shards, hot key 25% |
| `LLD/SystemDesign/DeepDives/Kafka.md` | "Scalability", after the hot partition strategies list | new figure | "ad id" key, 4 partitions, hot key 50%; words say "partition" and "records", and the key choice adds "No key" (spread in turn, with the note that per-key order is lost) |

Consumer groups are not modelled. The Kafka page's hot partition passage is about the
key, and a consumer count would be a second lesson.

#### 2. `count-min` (round 1)

**Lesson.** With too few columns, unrelated items share counters and every estimate
inflates, never deflates. More columns cut the error. More rows make the minimum tighter.

**Floor.** A grid of `d` rows by `w` columns. **Height: the counter in each cell.** The
probed item's cell in each row is the accent colour and the lowest of them is marked as
the estimate.

**Controls.** Width `w` (`stops` 4, 8, 16, 32, 64); Depth `d` (`stops` 1, 2, 3, 4, 5);
Item to estimate (`choice` among the five truly most frequent items); **Count 200 more
events**.

**Numbers.** Tally: for each of the true top five, true count, estimate and overcount.
Status: the probed item's estimate against its true count, how many of the true top five
are in the estimated top five, and counters used against distinct items seen ("4 × 16 =
64 counters for 100 items").

**Model.** A seeded stream over 100 items with skewed weights, and exact counts kept
beside the sketch for comparison only. Row `r` uses `hash32(item + ':' + r) mod w`.
Changing `w` or `d` rebuilds the sketch from the same stream. A model test asserts no
estimate is ever below the true count. Limits: at most 2,000 events.

| Page | Section | Sits | Start |
|---|---|---|---|
| `LLD/SystemDesign/DeepDives/DataStructuresForBigData.md` | Count-Min Sketch, "How It Works" | swap `assets/09H8zT1Jwoa9.1yt31jt7-1knp.svg` | `w` 8, `d` 2, 200 events |
| `LLD/questions/Design YouTube Top K.md` | "1. Count-Min Sketch (CMS)" | new figure at the end of the section | `w` 16, `d` 4, 400 events, items called videos |
| `LLD/SystemDesign/ProblemBreakdowns/YoutubeTopK.md` | "5) Can we make use of approximations to improve performance?" | new figure after the sketch pipeline mermaid block, before the passage on windows and the Redis image | `w` 16, `d` 4, 400 events, items called videos |

The sliding-window generations and Space-Saving on the Top K answer page are not
modelled.

#### 3. `hnsw` (round 1)

**Lesson.** The upper layers make long jumps cheaply and the bottom layer finishes the
job. A narrow search visits few vectors but starts missing true neighbours. That is the
recall-for-work trade the page states in prose.

**Floor.** Vectors as points on a flat plane. The same plane is repeated upward once per
layer, with only that layer's vectors and edges on it. **Height: the graph layer.** The
search path, entry point to result, is the accent colour, with its drops between layers.

**Controls.** Search breadth at the bottom layer (`stops` 1, 2, 4, 8, 16); Use the upper
layers (`toggle`); **Add 40 more vectors**; **Try another query**.

**Numbers.** Tally: vectors per layer and vectors visited per layer for this query.
Status: vectors visited against a full scan, and how many of the five true nearest were
found. A second sentence reports the average over the same 20 seeded queries, so one
lucky or unlucky query cannot stand for the index.

**Model.** A real, small HNSW: seeded 2D points; each new point draws its top layer from
the usual geometric rule with a fixed seed, is linked to its `M = 4` nearest found by
the same greedy search; search is greedy per layer and best-first with the chosen breadth
at layer 0. The entry point is the model's, not hand-picked. True neighbours come from a
brute-force scan. With "Use the upper layers" off, the search starts at the same entry
point on layer 0. Limits: 40 to 200 vectors.

The page warns that real embeddings have many dimensions. The scene's note says the same:
"Drawn in two dimensions so it can be seen. Real vectors have hundreds."

| Page | Section | Sits | Start |
|---|---|---|---|
| `LLD/SystemDesign/DeepDives/VectorDatabases.md` | "HNSW (Hierarchical Navigable Small World)" | swap `assets/JqaHLdNkHTqE.43lcocqfv44v7.svg` (the search figure) | 80 vectors, breadth 4, upper layers on |

#### 4. `geo-cells` (round 2)

**Lesson.** One cell size cannot suit a dense centre and a sparse edge, and a search that
reads only its own cell misses places just across the cell border.

**Floor.** A square map of seeded places, dense in the middle and thin at the edge, cut
into a grid that halves each cell side per precision step. **Height: places in each
cell.** The query point and radius are drawn on the floor, and the cells read are the
accent colour.

**Controls.** Precision (`stops`, four steps from coarse to fine); Radius (`stops`,
three sizes); Read the 8 neighbouring cells (`toggle`); **Move the search point** (steps
through centre, a cell border, the edge of town).

**Numbers.** Tally: cells read, candidates fetched, places truly inside the radius.
Status: candidates dropped by the exact distance check, and places inside the radius that
were missed.

**Model.** 300 seeded points; grid arithmetic; exact distance for the truth. The scene's
note says the grid is square for clarity and that real geohash cells are rectangles
whose size depends on latitude. Quadtrees, S2 and H3 are not modelled.

| Page | Section | Sits | Start |
|---|---|---|---|
| `LLD/questions/Design Yelp.md` | "1. Geospatial Search by Radius" | new figure after the mermaid block | middle precision, middle radius, neighbours on |
| `LLD/SystemDesign/DeepDives/ProximitySearch.md` | "Geohash" | swap `assets/Qhm__K-jUKko.0bwsmur9-4sou.svg` | middle precision, neighbours off, point on a border |
| `LLD/SystemDesign/CoreConcepts/DatabaseIndexing.md` | "Geohash" | swap `assets/Qhm__K-jUKko.0bwsmur9-4sou.svg` (that folder's copy) | as Proximity Search |

#### 5. `lsm` (round 2)

**Lesson.** A write only fills the memtable, so it is cheap. Every flush adds a file a
read may have to check. Compaction buys back the reads by rewriting data.

**Floor.** The memtable at the front, then one row per level going back. Each file is a
block. **Height: keys in that file.** The files the last read checked are the accent
colour.

**Controls.** **Write 20 keys**; Memtable size (`stops` 4, 8, 16 keys); Compaction
(`toggle`); **Read a key**.

**Numbers.** Tally: files and keys per level. Status after a read: places checked to find
the key. Status after writes: write amplification so far (keys written to disk divided
by keys the reader wrote), and the average places checked per read across all live keys.

**Model.** Writes draw from 60 keys so overwrites happen. A full memtable flushes to a
new level 0 file. With compaction on, a level that reaches four files merges them into
one file on the next level, dropping overwritten versions. A read checks the memtable,
then files newest first. Bloom filters are not modelled, and the note says real engines
use them to skip most files. Limits: 400 writes.

| Page | Section | Sits | Start |
|---|---|---|---|
| `LLD/CoreConcepts/DataIndexing.md` | "LSM Trees (Log-Structured Merge Trees)" | new figure after the "Compaction Process" mermaid block | memtable 8, compaction on, 60 writes |
| `LLD/SystemDesign/CoreConcepts/DatabaseIndexing.md` | "How LSM Trees Work" | swap `assets/jrlp5dG9G_Yx.2y5dforf83vye.svg` | memtable 8, compaction off, 60 writes |

#### 6. `cache-eviction` (round 3)

**Lesson.** No policy wins everywhere. A one-off scan empties an LRU cache, an LFU cache
holds on to yesterday's favourites, and the winner changes with the traffic.

**Floor.** One lane per policy (LRU, LFU, FIFO), each a row of cache slots fed the same
request stream. **Height: hits served by the key in that slot.**

**Controls.** Cache size (`stops` 4, 8, 16 slots); Traffic (`choice`: steady favourites,
one full scan, a shift to new favourites); **Send 50 more requests**.

**Numbers.** Tally row per policy: hit rate on this stream and the key it evicted last.
Status: the three hit rates side by side and what the last 50 requests did to each.

**Model.** One seeded stream over 60 keys per traffic pattern, replayed through three
exact policies. TTL, sampled LRU and scan-resistant variants are not modelled. Limits:
1,000 requests.

| Page | Section | Sits | Start |
|---|---|---|---|
| `LLD/CoreConcepts/Caching.md` | "Cache Eviction Policies" | new figure after the policy chooser mermaid block | 8 slots, steady favourites |
| `LLD/questions/Design Distributed Cache.md` | "2. Eviction Policies: LRU, LFU, TTL, FIFO" | new figure at the end of the section | 8 slots, one full scan |
| `LLD/CoreConcepts/Redis.md` | "Eviction Policies and Memory Management" | new figure after the policy table | 8 slots, steady favourites |

The Distributed Cache breakdown teaches how an LRU list is built, not which policy wins,
and its "Simple LRU Cache" image shows the linked list. It is left alone (a change from
the list first given to the owner).

#### 7. `rate-limit` (round 3)

**Lesson.** A fixed window lets a client send about twice the limit across a window
boundary. A sliding window counter closes that gap. A token bucket allows a burst up to
its size on purpose and then holds the refill rate.

**Floor.** Time runs left to right in small slots, with window boundaries drawn on the
floor. One lane per algorithm (fixed window counter, sliding window counter, token
bucket), all fed the same requests. **Height: requests let through in that slot**, with
rejected requests as outlines above.

**Controls.** Limit per window (`stops` 5, 10, 20); Traffic (`choice`: steady, a burst
across a window boundary, one spike); **Send the next two windows**.

**Numbers.** Tally row per algorithm: let through and rejected, and the most let through
in any span one window long. Status: that worst span for each algorithm against the
limit.

**Model.** Seeded request times; three exact algorithms, the sliding counter using the
weighted formula the answer page gives; the bucket's size and refill both follow the
limit. The sliding window log is described on the pages but not given a lane, because its
decisions match a perfect limiter and the lane would only repeat the limit.

| Page | Section | Sits | Start |
|---|---|---|---|
| `LLD/questions/Design Distributed Rate Limiter.md` | "1. Algorithm Choice: Token Bucket vs Sliding Window" | new figure at the end of the section | limit 10, burst across a boundary |
| `LLD/SystemDesign/ProblemBreakdowns/RateLimiter.md` | "2) The system should limit requests based on configurable rules" | new figure after the Token Bucket subsection | limit 10, burst across a boundary |

### Rounds

| Round | Contains | Pages touched |
|---|---|---|
| 1 | Shared changes; hash ring reuse (4 figures); `shard-load`, `count-min`, `hnsw` | 12 pages gain a sandbox (13 figures); 4 get an image line |
| 2 | `geo-cells`, `lsm` | 4 pages (5 figures); 2 get an image line |
| 3 | `cache-eviction`, `rate-limit` | 5 pages (5 figures); all 5 get an image line |

Each round ends with all eight gates green, screenshots of every new figure (light, dark
and 390 px wide) in the pull request, and the measured sizes against the budgets. The
next round starts after the owner has looked at the round before it. A correction the
owner makes to one round's look applies to the later rounds.

**Plans.** Only round 1 is planned in detail now. Rounds 2 and 3 each get their own
implementation plan when they start, written from this design plus whatever the owner
changed after the round before.

**Screenshots.** `node tools/check-sandbox.mjs --shots <dir>` writes them. They are not
committed to the feature branch. As was done for PR #8 at the owner's request, they are
pushed to a separate `pr-assets/<pr number>-…` branch that is outside the pull request's
diff, and linked from the pull request description.

Round 1's pull request is opened against `feature/3d-sandbox-figures` if PR #8 is still
open, or against `master` once it has merged.

### Gates and tests

For every new scene:

- **Model tests** in `tools/sandbox.test.mjs` (or a file beside it per scene): the
  limits, determinism, the scene's invariant (for example no count-min estimate below
  the true count; shard requests sum to the total; LSM never loses a live key; rate
  limiter lanes never exceed their own rule), exact pinned numbers for the start state,
  and that `describe` and `tallyRows` agree with the state.
- **Static figure test**: regenerated output equals the committed SVG.
- **Driver**, run by `tools/check-sandbox.mjs` on every built page that carries the
  scene, as described under "Shared changes".
- **Browser test**: `tools/sandbox-browser.test.mjs` already covers the loader. Each new
  scene adds one test that it mounts in the dev harness, is drawn, and stops moving.
- The three.js export list test keeps holding: a new name is added to the list only
  with its first use.

The eight gate commands are unchanged.

### Acceptance by the owner

As in the first design: headless Chrome cannot judge feel. Before each round merges, the
owner opens its pages locally (`cd site && python3 -m http.server 8899`) on a laptop and
a phone.

## Left to the builder

- Names inside modules, how each scene draws its bars, coins or edges, and when to use
  instancing, within the budgets.
- The exact stops, within the ranges given, when a measured start state reads badly.
- The eight category weights for `shard-load` and the skew for `count-min`, fixed before
  calibration and stated in the scene's note.
- The wording of status sentences, tally rows and alt text, within "Honest numbers" and
  each page's own terms.
- Whether a scene's model tests live in `tools/sandbox.test.mjs` or a file per scene.
- How the static figures are drawn, within the conventions above.

## Not in this project

- **Overruled as bar charts:** HyperLogLog registers; fan-out threshold for celebrity
  accounts; rollup tiers and the percentile trap; Slack's bounded Redis queue; Discord's
  request coalescing. Each is a good interactive, and a flat one. They are candidates for
  a 2D interactive figure, which the site does not have yet.
- **Thin on the page:** quorum; Bloom filter sizing; cache stampede and TTL jitter;
  watermarks and late events; quadtree depth; B-tree fan-out; the rest of the survey's
  "possible" list in the appendix.
- **Satellite pages** that could take an existing scene later with one registry entry:
  the Redis and Distributed Cache hot key sections and the News Feed viral post section
  (`shard-load`); Elasticsearch segments and the time-series LSM section (`lsm`); Uber
  and Tinder geospatial sections (`geo-cells`).

## Appendix: every article

**Gets a sandbox in this project (21 pages, 23 figures).**

| Page | Scene | Round |
|---|---|---|
| `LLD/SystemDesign/DeepDives/Cassandra.md` | hash-ring | 1 |
| `LLD/SystemDesign/ProblemBreakdowns/DistributedCache.md` | hash-ring | 1 |
| `LLD/SystemDesign/InaHurry/CoreConcepts.md` | hash-ring | 1 |
| `LLD/SystemDesign/Patterns/Real-TimeUpdates.md` | hash-ring | 1 |
| `LLD/SystemDesign/CoreConcepts/Sharding.md` | shard-load | 1 |
| `LLD/CoreConcepts/Sharding.md` | shard-load | 1 |
| `LLD/SystemDesign/Patterns/ScalingWrites.md` | shard-load (two figures) | 1 |
| `LLD/SystemDesign/DeepDives/Kafka.md` | shard-load | 1 |
| `LLD/SystemDesign/DeepDives/DataStructuresForBigData.md` | count-min | 1 |
| `LLD/questions/Design YouTube Top K.md` | count-min | 1 |
| `LLD/SystemDesign/ProblemBreakdowns/YoutubeTopK.md` | count-min | 1 |
| `LLD/SystemDesign/DeepDives/VectorDatabases.md` | hnsw | 1 |
| `LLD/questions/Design Yelp.md` | geo-cells | 2 |
| `LLD/SystemDesign/DeepDives/ProximitySearch.md` | geo-cells | 2 |
| `LLD/SystemDesign/CoreConcepts/DatabaseIndexing.md` | geo-cells and lsm (two figures) | 2 |
| `LLD/CoreConcepts/DataIndexing.md` | lsm | 2 |
| `LLD/CoreConcepts/Caching.md` | cache-eviction | 3 |
| `LLD/questions/Design Distributed Cache.md` | cache-eviction | 3 |
| `LLD/CoreConcepts/Redis.md` | cache-eviction | 3 |
| `LLD/questions/Design Distributed Rate Limiter.md` | rate-limit | 3 |
| `LLD/SystemDesign/ProblemBreakdowns/RateLimiter.md` | rate-limit | 3 |

**Already has the ring:** `LLD/CoreConcepts/ConsistentHashing.md`,
`LLD/SystemDesign/CoreConcepts/ConsistentHashing.md`.

**Considered and not built** (survey verdict in brackets; reason under "Not in this
project"):

- Overruled (strong): `LLD/SystemDesign/IntheWild/HowDiscordMovedTrillionsOfMessagesToScylladb.md`,
  `LLD/SystemDesign/IntheWild/HowSlackPutKafkaInFrontOfItsRedisJobQueue.md`,
  `LLD/questions/Design Facebook News Feed.md`,
  `LLD/SystemDesign/ProblemBreakdowns/FbNewsFeed.md`,
  `LLD/questions/Design Metrics Monitoring.md`,
  `LLD/SystemDesign/ProblemBreakdowns/MetricsMonitoring.md`; and the HyperLogLog section
  of `DataStructuresForBigData.md`.
- Ring mentioned only briefly (reuse): `LLD/CoreConcepts/CoreConcepts.md`,
  `LLD/questions/Design Whatsapp.md`, `LLD/SystemDesign/ProblemBreakdowns/Whatsapp.md`.
- Possible, thin or flat: `DSA/DSU.md`; In the Wild: Shopify reservations, Spark on
  Kubernetes, Two-Tier Cache; `LLD/SystemDesign/CoreConcepts/Caching.md`; Deep dives:
  Elasticsearch, Flink, Redis; `LLD/SystemDesign/Patterns/ScalingReads.md`; Breakdowns:
  Bitly, Chatgpt, FbPostSearch, Instagram, JobScheduler, Leetcode, OnlineChess,
  PriceTrackingService, Ticketmaster; Answers: Ad Click Aggregator, Bitly, Dropbox, FB
  Live Comments, Instagram, Job Scheduler, Local Delivery Service, Price Tracking
  Service, Robinhood, Ticketmaster, Tinder, Web Crawler, YouTube.

**No (64):**

- `DSA/`: BFS, Heap, LRUCache, LinkedLists, SegmentTree, TernarySearch, Trie.
- `LLD/CoreConcepts/`: DataModelling, DistributedLocking, Networking.
- `LLD/SystemDesign/CoreConcepts/`: ApiDesign, CapTheorem, DataModeling,
  NetworkingEssentials, NumbersToKnow.
- `LLD/SystemDesign/DeepDives/`: ApiGateway, Dynamodb, Postgresql, TimeSeriesDatabases,
  Zookeeper.
- `LLD/SystemDesign/InaHurry/`: BreakdownsOfPopularSystemDesignQuestions, CommonPatterns,
  DeliveryFramework, HowToPrepareForSystemDesignInterviews, Introduction,
  KeyTechnologies, VoteForWhatWeBreakDownNext.
- `LLD/SystemDesign/IntheWild/`: HowNetflixBuiltGenRecForLlmNativeRecommendation,
  HowWeBuiltTheFirmwideLlmGateway, WhyOurEksPodsKeptGettingOomKilled.
- `LLD/SystemDesign/Patterns/`: DealingWithContention, HandlingLargeBlobs,
  ManagingLongRunningTasks, Multi-StepProcesses.
- `LLD/SystemDesign/Patterns/QuickReference/`: all seven (summaries of the pattern pages).
- `LLD/SystemDesign/ProblemBreakdowns/`: AdClickAggregator, Dropbox, FbLiveComments,
  GoogleDocs, LocalDeliveryService, NewsAggregator, OnlineAuction, PaymentSystem,
  Robinhood, Strava, Tinder, Uber, WebCrawler, Yelp, Youtube.
- `LLD/questions/`: FB Post Search, Google Docs, LeetCode, News Aggregator, Online
  Auction, Payment System, Strava, Uber.

**2D step walkthrough suggestions from the survey** (not built here) include: Kafka offset
replay beyond the existing figure, ZooKeeper leader election, Flink checkpoint barriers,
Cassandra write and read path, distributed lock acquisition and expiry, circuit breaker
states, Redis slot migration, Postgres isolation levels, Google Docs operational
transform, Dropbox conflict resolution, cache single-flight, auction closing, payment
idempotency.
