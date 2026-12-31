# InterviewVault — Technical Architecture

How the repository turns a folder of markdown into a deployed static site with a
client-side practice layer. This is the reference for changing the *machinery*;
[README.md](README.md) covers the library itself and [DEPLOY.md](DEPLOY.md) covers
publishing.

---

## 1. The shape of the system

One-way data flow, no database, no server-rendered request path:

```
LLD/**.md  DSA/**.md                content/challenges/*.json
     │         │                              │
     │         ├──► check-dsa.mjs   (gate)    │
     ├─────────┤                              │
     ▼         ▼                              │
check-python.py   render-diagrams.mjs         │
  (gate)            │                         │
                    ▼                         │
          site/assets/diagrams/*.svg          │
                    │                         │
                    └────► build-site.mjs ◄───┴─── tools/template/*  tools/dsa-config.mjs
                                │
                                ▼
                             site/                 ← gitignored build output
                                │
                                ├──► check-site.mjs   (gate)
                                └──► Cloudflare Worker (static assets)
```

Three properties fall out of this shape and are worth preserving:

- **The markdown is the only source of truth.** `site/` is disposable; it is
  `.gitignore`d and rebuilt from scratch on every CI run.
- **Pages ship without render-time JavaScript.** Mermaid runs at *build* time in
  headless Chrome, so an article is readable with JS disabled. The only client
  scripts are progressive enhancements (search filter, TOC highlighter, practice
  sidecar, the front-page mini-game).
- **There is no registration step.** Dropping a `.md` file into a collection folder
  is the entire act of adding a document — the library, section nav, pager and
  sitemap all derive from a directory walk.

### Scale, as of this writing

| | |
|---|---|
| Documents | 127 across 10 collections |
| Pre-rendered diagrams | 636 unique |
| Authored challenge files | 42 (28 interview answers + 9 Deep Notes + 5 deep dives) |
| Build + client source | ~9,300 lines (`tools/` source files — `.mjs`, `.js`, `.css`, `.html`, `.py` — tests excluded) |
| Runtime dependencies | none — 5 build-time (`marked`, `mermaid`, `puppeteer`, `esbuild`, `three`) |

The document and diagram counts are the two the build prints on every run
(`built 123 pages`, `619 unique diagrams`), so they are worth re-reading off a
build rather than trusting this table.

---

## 2. Repository layout

```
LLD/                          the vault — system design source markdown
  CoreConcepts/               → /notes/     (sidecar when authored)
  questions/                  → /answers/   (sidecar on every document)
  SystemDesign/
    InaHurry/  CoreConcepts/  Patterns/  Patterns/QuickReference/
    DeepDives/  ProblemBreakdowns/  IntheWild/
DSA/                          → /dsa/   (an ordered C++ interview track)

content/challenges/<slug>.json    hand-authored practice checkpoints

tools/
  check-dsa.mjs               gate: DSA chapter contract, links, C++17 syntax
  check-dsa.test.mjs          unit tests for that gate
  check-python.py             gate: every ```python block parses, no JavaScript
  check-motion.mjs            gate: every looping landing-page animation binds
                              --amb, so the motion pause button is not a lie
  dsa-config.mjs              DSA study metadata: order, pattern, difficulty
  render-diagrams.mjs         mermaid → SVG, content-hashed
  build-site.mjs              the generator
  gen-challenges.mjs          checkpoint extraction + merge
  check-site.mjs              gate: links, anchors, script syntax, challenge
                              contract, DSA page assertions
  template/                   design system + client runtime, copied verbatim
    site.css  vault.js  progress.js  home.js  doc.js  game.js
    portfolio.html  portfolio.js  favicon.svg  cartman-typing.png  _headers  _redirects  robots.txt

site/                         build output — never hand-edit, never committed
.github/workflows/            build → validate → deploy
wrangler.toml                 Cloudflare Worker static-asset config
```

---

## 3. The build pipeline

CI runs the eight commands below, in this order (the sandbox ones are described in
§11). A non-zero exit at any step blocks the deploy.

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

### Stage 0a — `check-dsa.mjs`

The DSA collection is a *contract-checked* track, not free-form notes. For every
`DSA/*.md` the gate enforces:

- exactly one H1, and the H2 sequence must equal `REQUIRED_DSA_SECTIONS` from
  `dsa-config.mjs`, in order: At a Glance → Interview Method → How It Works →
  Reusable C++ Template → Worked Problems → Failure Modes → Recall Drill →
  Related Topics;
- a `dsa-config.mjs` entry exists for the slug, and no two chapters claim the
  same study-order position;
- every relative `.md` link resolves, and no code fence is untagged;
- every plain ` ```cpp ` block passes `c++ -std=c++17 -Wall -Wextra -pedantic
  -fsyntax-only`. Blocks tagged ` ```cpp legacy ` are preserved verbatim and
  skipped — they are the original notebook snippets, kept as written.

`node tools/check-dsa.mjs DSA/BFS.md` runs a focused check for one file;
`check-dsa.test.mjs` unit-tests the validator itself.

### Stage 0b — `check-python.py`

Walks `LLD/**` and `DSA/**`, extracts every ` ```python ` block with a regex, and
runs `ast.parse` on each. Reports `path:line` plus the offending source line on
failure. It is a syntax gate only — nothing is imported or executed.

It also fails on any fence tagged `javascript`, `js`, `jsx`, `typescript`, `ts`,
`tsx`, `node` or `mjs` in those folders, naming the file and line, and its summary
line counts them: `python blocks: 73 valid, 0 invalid, 0 JavaScript`.

This exists because the vault's explanation code is Python by convention, client
examples included, and a code block that does not parse is a doc bug that no other
gate would catch.

### Stage 0c — `check-motion.mjs`

The landing page animates forever, so WCAG 2.2.2 requires a mechanism to stop it.
That mechanism is a single custom property, `--amb`, which `portfolio.js` flips to
`paused` — and an animation obeys it only if its declaration binds it:

```css
animation: pf-idle 6s steps(1, end) infinite var(--amb, running);
```

The gate parses `tools/template/site.css`, walks every style rule from the
`portfolio landing page` marker to EOF (descending into `@media`, skipping
`@keyframes`), and fails if a rule mentions `infinite` without also mentioning
`var(--amb`. No browser, no dependencies — a regex and a brace walk.

It exists because two classes of breakage shipped undetected. Animations that
never carried the binding at all, and — the one no diff makes visible — rules that
set `animation-play-state: var(--amb)` as a lone longhand and were then reset by a
**later `animation:` shorthand at equal specificity**, since the shorthand resets
every `animation-*` longhand it does not name. Binding inside the shorthand is
what makes the rule robust: the binding travels with the declaration.

The terminal's typing effect uses `requestAnimationFrame`, so the pause handler
also finishes pending text and cancels its frame. Cartman's sprite, typing cursor,
and activity indicator use CSS animations bound to `--amb`. Reduced-motion settings
skip typing and animation; the motion and instant-text choices persist locally.

### Stage 1 — `render-diagrams.mjs`

Extracts every ` ```mermaid ` block from `DOC_ROOTS`, keys each by
`sha1(source).slice(0, 16)`, and renders the ones that have no SVG on disk yet
through a single headless Chrome session.

The **content hash is the cache key**, which gives three useful behaviours:

- Editing prose around a diagram re-renders nothing.
- Editing a diagram renders exactly that one.
- Identical diagrams reused across docs render once and share an SVG.

…and one sharp edge: **the hash covers the diagram source only, never the theme.**
Changing `themeVariables` or `themeCSS` invalidates nothing, so a re-theme must
`rm -rf site/assets/diagrams` and re-render all of them. The CI cache key in
`deploy.yml` therefore hashes `tools/render-diagrams.mjs` and
`tools/package-lock.json` alongside the markdown, and its `restore-keys` fallback
is scoped to the same renderer hash — otherwise a partial-hit restore would put
the pre-theme SVGs back and silently revert the change on the next deploy.

Each SVG is post-processed to add `preserveAspectRatio` and to rewrite mermaid's
`max-width` into `max-width:Npx;width:100%;height:auto`, so diagrams keep their
intrinsic size but scale down responsively.

Mermaid's theme is pinned to the site's construction-paper palette so diagrams
match the page rather than looking pasted in: `--acc-wash #FFF6C9` node fills,
`--paper` secondary fills, `--sky-wash #EAF5FD` subgraph clusters, `--ink
#0E1A2B` for every border, connector and label, and IBM Plex Sans. Mermaid has no
theme variable for stroke width, so a small `themeCSS` block takes node and
cluster outlines to the 2px cutout weight; mermaid emits it scoped to the
diagram's own `#m<hash>` id, so it cannot leak onto the vault map's `.node rect`.
Diagrams sit on the white article surface, never on a sky band, so labels stay
ink: 16.05:1 on the node fill, 15.80:1 on a cluster, 17.18:1 on the `.diagram`
inset.

**A diagram that fails to parse sets a non-zero exit code.** That is deliberate —
mermaid is stricter than it looks, and the two rules that cover nearly every
failure are: no `;` inside label or message text, and quote any label containing
brackets or parentheses.

> Chrome resolution: `CHROME_PATH`, else the macOS system Chrome path, else
> Puppeteer's bundled browser. CI installs the latter with
> `npx puppeteer browsers install chrome`.

### Stage 2 — `build-site.mjs`

The generator. Runs in three phases.

**Discovery.** For each entry in `COLLECTIONS`, `listMarkdown()` does a
*non-recursive* `readdirSync` of that one directory. Non-recursive matters:
`Patterns/` and `Patterns/QuickReference/` are separate collections, and a
recursive walk would double-count the latter. Each file yields a doc record —
`slug`, `title` (from the H1), `words`, `diagrams`, `images`, `col`, `url`, `out`.
A `byRel` map (repo-relative path → doc) is then built to resolve cross-links.

**Render.** `renderDoc()` runs a strictly ordered transform. The order is
load-bearing — several steps depend on an earlier one having already run:

| # | Step | Why it sits here |
|---|---|---|
| 1 | Strip the H1 | It becomes the page header; leaving it duplicates the title |
| 2 | Strip a hand-written "Table of Contents" section, and a stray `---` left behind | The right rail renders a live TOC instead |
| 3 | Extract mermaid blocks → `<div data-diagram=hash>` placeholders | Must happen **before** `marked.parse`, or the diagram source gets mangled as markdown |
| 4 | `marked.parse` (GFM) | |
| 5 | Add heading `id`s, collect the TOC | H2/H3 only; H4 gets an id but is excluded from the TOC. Duplicate slugs get a `-2` suffix |
| 6 | Rewrite `<img>` → copied asset under `/assets/docs/`, wrapped in `<figure>` with the alt text as `<figcaption>` | |
| 7 | Rewrite internal `.md` links → site URLs via `byRel`; fragments re-slugified | An unresolvable target is left as-is, and `check-site.mjs` then fails on it |
| 8 | Wrap `<table>` in `.tbl-wrap` | Gives wide tables their own horizontal scroll container |
| 9 | Inline the pre-rendered SVG at each placeholder | Inlined, not `<img src>`, so diagrams inherit page CSS and need no extra request |

Heading text is emoji-stripped and entity-decoded before slugifying, so
`## 🏗️ High-Level Design` becomes `#high-level-design` and the TOC shows clean
text.

**Emit.** Per-doc pages, the portfolio landing page, the vault home, the vault map,
then the template assets are copied verbatim and `sitemap.xml` is written from
`SITE_ORIGIN`.

### Stage 3 — `check-site.mjs`

Post-build validation over the emitted HTML. The original three checks:

- every root-relative `href`/`src` resolves to a real file on disk;
- every same-page `#anchor` has a matching `id` in that page;
- every `site/assets/*.js` parses (`new Function(src)`) — a syntax error in
  `vault.js` would otherwise silently kill the sidecar while the site looked fine.

Plus two contract sweeps added with the deep-dive challenges and the DSA track:

- **Authored-challenge contract.** Every `content/challenges/*.json` must contain
  exactly the four standard checkpoints with fixed ids, types, tiers and XP
  (`tradeoff`/duel/senior/80 · `capacity`/ladder/senior/70 ·
  `architecture`/builder/staff/100 · `bottleneck`/bottleneck/staff/90), each
  mechanic's payload is shape-checked (builder slots must accept palette members,
  bottleneck `wrong` keys must equal the non-answer cards, …), the filename must
  equal the inner slug, and the built target page must embed exactly one matching
  `iv-challenges` payload. A deep-dive page carrying a payload with no authored
  source is an error.
- **DSA page assertions.** Each configured chapter's page must exist, carry the
  `dsa-doc` body class, and render its study order, pattern and difficulty
  metadata.

---

## 4. Document model and routing

The folder decides everything — URL, section nav, and whether a sidecar is built.

| Source folder | Section key | URL | Sidecar |
|---|---|---|---|
| `LLD/SystemDesign/InaHurry/` | `in-a-hurry` | `/in-a-hurry/<slug>/` | — |
| `LLD/CoreConcepts/` | `notes` | `/notes/<slug>/` | if authored |
| `LLD/SystemDesign/CoreConcepts/` | `concepts` | `/concepts/<slug>/` | — |
| `LLD/SystemDesign/Patterns/QuickReference/` | `quickref` | `/patterns/quick-reference/<slug>/` | — |
| `LLD/SystemDesign/Patterns/` | `patterns` | `/patterns/<slug>/` | — |
| `LLD/SystemDesign/DeepDives/` | `deep-dives` | `/deep-dives/<slug>/` | if authored |
| `LLD/SystemDesign/ProblemBreakdowns/` | `breakdowns` | `/breakdowns/<slug>/` | — |
| `LLD/SystemDesign/IntheWild/` | `in-the-wild` | `/in-the-wild/<slug>/` | — |
| **`LLD/questions/`** | `answers` | `/answers/<slug>/` | **yes** |
| `DSA/` | `dsa` | `/dsa/<slug>/` | — |

Three pages come from no folder at all:

| URL | Built by | What it is |
|---|---|---|
| `/` | `buildPortfolio()` | The portfolio landing page — `body.portfolio`, its own nav and footer, no vault chrome |
| `/vault/` | `buildIndex()` | The vault home: hero, Packet Runner, architecture map, searchable library |
| `/progress/` | `buildProgressPage()` | The vault map — practice coverage, read from `localStorage` |

`/` is the front door and `/vault/` is the library, so **every "back to the library"
link routes through the `VAULT` constant** in `build-site.mjs` — the header brand,
the header nav, and the architecture-map nodes. Hard-coding `/` in any of them sends
the visitor to the portfolio instead.

`quickref` is deliberately excluded from the header nav — it is reachable from the
library and from Patterns, and listing it twice would clutter a nav that is already
nine items wide.

Sidecar rules differ by collection: an **answers** doc gets one whenever any
checkpoint exists (extracted or authored); a **deep-dives** doc gets one only when
an authored `content/challenges/<slug>.json` exists for it (currently cassandra,
flink, kafka, redis, zookeeper); a **notes** doc gets one from its scoped
`content/challenges/notes-<slug>.json`. The scoped slug also keys `localStorage`, so
`/notes/redis/` does not share completion state with `/deep-dives/redis/`.

### The DSA track

`DSA/` is not an alphabetical folder of notes — it is an ordered study track. The
per-chapter metadata lives in code, in `tools/dsa-config.mjs`:

```js
DSA_TOPICS = { 'linked-lists': { order: 1, pattern: 'Pointer invariants',
                                 difficulty: 'Beginner', reviewMinutes: 12 }, … }
```

The build fails on a `DSA/*.md` whose slug has no entry here, so adding a chapter
is a two-file change (markdown + config). From this metadata the build derives:

- **ordering** — `docsForCollection()` sorts the DSA collection by `order`, which
  drives the section list, the prev/next pager and the numbered "DSA study track"
  side nav (`01`–`08`), instead of the filename order every other collection uses;
- **the meta strip** — order `05 / 08`, pattern, difficulty and review minutes
  render under the article header (`.dsa-meta`);
- **section decoration** — `decorateDsaSections()` wraps four of the contract
  headings in styled `<section>` shells: At a Glance (`dsa-summary`), Interview
  Method (`dsa-method`, with `01`–`08` step counters), Failure Modes
  (`dsa-warning`, amber), Recall Drill (`dsa-recall`, dashed). The wrapper keys on
  the heading's slugified id, so renaming a heading silently drops its styling —
  except the rename would fail `check-dsa.mjs` first, which is the point of
  enforcing the H2 sequence in a gate.

DSA pages carry `body.doc.dsa-doc`; the extra class scopes the track styling.

### Slug derivation

`fileSlug()` drops a leading `Design `, splits camelCase, lowercases, and collapses
non-alphanumerics to single hyphens:

```
Design Bitly.md          → bitly              → /answers/bitly/
Design FB News Feed.md   → fb-news-feed       → /answers/fb-news-feed/
Multi-StepProcesses.md   → multi-step-processes
```

**Renaming a file changes its URL and breaks inbound links.** Grep for the old slug
first; `check-site.mjs` catches internal breakage but cannot see external links.

### Heading contracts

The build reads structure out of heading text. A doc that ignores these still
renders — it just silently loses a feature.

| Feature | Requires |
|---|---|
| Right-rail TOC | any `##` / `###` (H4 excluded) |
| Deep-dive level list | `## Deep Dives` with `###` children (first 10) |
| Win-conditions checkpoint | `## Insider Tips…` with H3s, **or** `## Key Takeaways` bullets — needs ≥3 |
| Requirements-triage checkpoint | `### Functional Requirements` with an in-scope and an out-of-scope label — needs ≥2 each side |

> The `onboard-doc` skill also lists `## Expected Depth by Level` as driving the
> tier tabs. It does not: nothing in `tools/` reads that heading. The Mid /
> Senior / Staff+ tabs come from the hardcoded `TIERS` array in `vault.js`, and a
> checkpoint's visibility comes from its own `tier` field. The heading is a useful
> authoring convention, not a build contract.

---

## 5. The challenge system

Every `/answers/` page, all nine `/notes/` pages, and the five deep dives with authored
files get a practice sidecar. Their checkpoints come from two sources, merged in
`gen-challenges.mjs` at build time.

### Source A — extracted from the markdown

Two mechanics are derived from prose the author already wrote, so they cost nothing
to maintain and exist for all 28 answer docs:

- **`triage`** — parses the `### Functional Requirements` section, splits it on
  whatever marks the below-the-line half (`**Out of scope**`, `#### Below the Line`,
  …), and turns each list item into a chip. Items are condensed to ~96 chars with
  leading filler stripped (`A user can submit…` → `Submit…`), then **interleaved**
  core/below so the answer pattern is not a giveaway. Bails out under 2 items a side.
- **`recall`** — pulls H3s from `## Insider Tips and Tricks`, falling back to bullets
  under `## Key Takeaways`. Bails out under 3 items.

Also extracted: `levels`, the first 10 H3s under `## Deep Dives`, shown as the
sidecar's collapsible list.

### Source B — hand-authored JSON

Four mechanics cannot be derived from headings and live in
`content/challenges/<slug>.json` — one file per doc, 42 files, each with all four.
Deep Notes use the scoped filename and inner slug `notes-<slug>`:

| Id | Type | Tier · XP | Shape | Scored on |
|---|---|---|---|---|
| `tradeoff` | `duel` | senior · 80 | two options with verdicts, plus a `defend` follow-up | picking the right option, then which costs you can name |
| `capacity` | `ladder` | senior · 70 | ordered rungs of multiple-choice capacity estimates | fraction of rungs correct |
| `architecture` | `builder` | staff · 100 | `palette` of components, `slots` with an `accept` each | fraction of slots filled correctly |
| `bottleneck` | `bottleneck` | staff · 90 | metric cards with `state`, one `answer`, per-card `wrong` explanations | correct on first pick |

The ids, types, tiers and XP values are a **fixed contract** — `check-site.mjs`
fails the build on a file with different ids, a fifth checkpoint, a builder slot
accepting something outside its palette, or `wrong` keys that don't match the
non-answer cards. Authoring a challenge file means filling in this exact shape.

### The merge rule

Checkpoints are keyed by `id`; **authored wins on collision**, then the set is
sorted by tier (`mid` → `senior` → `staff`). So a doc can override its
auto-extracted `requirements` checkpoint by authoring one with the same id.

Malformed JSON throws with the filename — it fails the build rather than silently
dropping a doc's challenges.

---

## 6. The client runtime

Three independent scripts, each guarded so a missing element is a no-op rather than
an error.

| Script | Loaded on | Job |
|---|---|---|
| `doc.js` | every doc page | IntersectionObserver highlights the TOC entry for the section on screen |
| `home.js` | index | text + collection-chip filtering, `/` to focus search, Esc to clear |
| `game.js` | index | Packet Runner, the hero's snake-style mini-game |
| `vault.js` | pages with checkpoints | the practice sidecar and all six mechanics |
| `progress.js` | `/progress/` | the vault map, reading the same blob `vault.js` writes |

`game.js` follows the same discipline as the rest: inert until an explicit START
(arrow keys scroll the page as normal), only capturing keys while a run is live,
and still under `prefers-reduced-motion` apart from that explicit opt-in. The
board is fluid below 440px — the script measures the cell size into a `--cell`
custom property rather than assuming the 400px design width.

### Storage

One `localStorage` key, versioned, no network:

```js
'iv.progress.v1' → {
  v: 1,
  xp: 0,
  tier: 'senior',                          // last selected tab
  docs: { '<slug>': { cp: { '<id>': { done: true, score: 0.8 } } } },
  streak: { last: '2026-07-26', n: 3 },
}
```

Scores only — no wrong-answer history. A `v` mismatch or a parse failure falls back
to a fresh object rather than throwing, and writes are wrapped in `try/catch` so
private-browsing mode degrades to a working-but-unsaved session.

**XP is only ever paid on improvement.** `award()` compares against the previous
score for that checkpoint and credits `xp * (new − old)`, so replaying a checkpoint
you already aced grants nothing and cannot be farmed.

Levels widen geometrically — 120 XP for L2, then ×1.35 per level, capped at L20.

### Mechanic contract

Each mechanic is a function `(cp, done) => HTMLElement` that calls
`done(scoreFraction)` exactly once when resolved. They are registered in one map:

```js
var MECHANICS = { triage, recall, duel, ladder, builder, bottleneck };
var WIDTH     = { builder: 'wide', bottleneck: 'wide' };
```

Adding a mechanic means writing that function, adding a key, and styling it — no
change to the sidecar or the scoring path.

### Why mechanics open in an overlay

The sidecar is a HUD: level, tier tabs, checkpoint list, streak. The mechanics
themselves open in a focused modal (`openMechanic`) because a pipeline builder laid
out left-to-right and a 4-card metrics grid cannot be read in a rail. `WIDTH` marks
those two as `wide` (1180px vs 780px). The overlay is a real dialog —
`role="dialog"`, `aria-modal`, focus moved in on open and returned to the triggering
button on close, Esc and backdrop-click to dismiss, `body.mech-open` locking scroll.

Below 1180px the rail is replaced by a bottom sheet driven by a floating **Practice**
button, and the mechanics' own responsive rules take over inside it.

---

## 7. The design system

A construction-paper identity: IBM Plex Sans (UI) / Serif (long-form prose) / Mono
(data, labels, counts), a single yellow accent, and a faint drafting grid on sky
bands. All of it is one hand-written stylesheet — no framework, no build step for
CSS.

The vault home opens on a split hero: copy and stats on the left, **Packet Runner**
on the right — a playable board in the same navy as the docs' code blocks, under the
theme "every doc travels as a packet". GitHub and LinkedIn icon buttons sit in the
shared header. DSA chapters add their own layer on top of the doc frame: a numbered
study-track side nav, a metadata strip, and the four decorated contract sections
from §4.

### The portfolio theme

`/` and the vault share the **construction paper** identity: sky blue, yellow,
white, navy outlines, hard offset shadows, and IBM Plex type. The landing page
adapts the two-column layout from
`https://cartman-codes-terminal.shubhchak.chatgpt.site`: an introduction and animated
Cartman sprite on the left, with an interactive terminal on the right. The terminal
has a navy title bar, sky-grid section navigation, a white output pane, and yellow
highlights. All landing-page CSS selectors are scoped to `body.portfolio`.

The landing page defaults to dark mode, with a header toggle for the original light
palette. `pf-theme` stores the choice locally. A small portfolio-only head script
applies the saved theme before CSS loads; without JavaScript or storage, dark is
the default. Dark tokens are scoped to the portfolio so vault pages stay light.

`tools/template/portfolio.html` holds the layout and command content. `buildPortfolio()`
injects the existing career/project data, technology stack, year, and live document
and diagram counts. Internal project and vault links remain local. The build emits
About content into the initial HTML and a full portfolio fallback in `noscript`.

`portfolio.js` handles section buttons, command aliases, completion, history, URL
hashes, typing, and motion controls. Commands only select local content; they never
execute shell commands. The sprite sheet is `tools/template/cartman-typing.png`,
copied to the generated assets directory during the build.

Four accessibility rules, each pinned by a measured contrast ratio, are why blue
survives only as a focus ring and nowhere else: yellow (`--acc`) on white is
1.39:1, so it is never text, only a fill behind ink; `--mut` on a sky band is
2.20:1, so muted text steps up to `--ink-2` on bands; white on a sky band is 1.93:1,
so the vault headline reads `--ink`, not white; and `--blue` on a sky band is
2.68:1 — under the 3:1 WCAG floor for a non-text indicator — so `:focus-visible`
switches to `--ink` on sky bands (9.05:1) and keeps `--blue` only on `--paper` /
`--sky-wash`, where it clears 3:1.

### Tokens

```css
--ink #0E1A2B       --ink-2 #3A4A61      --mut #4F5F79       --paper #FFFFFF
--soft #F2F5FB      --prose #16233A      --rule #CFE0EE
--acc #FFD808       --acc-wash #FFF6C9   --sky #79C3F0       --sky-wash #EAF5FD
--sky-grid #5AAFE0  --blue #2563EB       (focus ring only)
--cut 2px solid var(--ink)     --lift 4px 4px 0 var(--ink)
--lift-hi 6px 6px 0 var(--ink) (hover)
--amber #F59E0B     --good #10B981

--shell 1240px          site frame
--side-w / --rail-w / --doc-gap    doc-page columns
```

The portfolio uses a 1440px maximum shell and switches to a single column at
900px. At 600px and below, the introduction and character stack above the terminal,
with a shortcut to jump directly to it. Mobile controls have 44px touch targets;
the command shortcuts form a two-column grid, and the main tabs also switch to two
columns on the smallest phones. The terminal height follows the viewport with a
minimum reading area, while its output scrolls independently of the input. The
16px input avoids automatic text-field zoom and requests the mobile Go key.

Two token notes from the 2026-08-07 re-theme:

- `--rule` darkened `#E4EAF5` → `#CFE0EE`. The old hairline was tuned against a
  white page; on the new `--sky-wash` background it measured 1.09:1 and every
  divider, table rule and inset border would have all but disappeared. The
  darker value reaches 1.22:1 on `--sky-wash` and 1.35:1 on `--paper` — still a
  hairline on white, but visible on the band, so one token serves both surfaces.
- `--prose` (`#16233A`, 15.72:1 on `--paper`) moved out of `body.portfolio` and
  into `:root`. The vault's `.prose` had been hard-coding the same hex; both
  long-form serif surfaces now read the one token.

`--soft` (`#F2F5FB`) is the inset-surface fill — inline code, metadata pills,
table zebra. It is the one neutral that is *not* a sky tint, which is why it
survived the re-theme unchanged.

### The doc frame

Doc pages run three columns and carry `body.doc`, which widens `--shell` to 1460px.
Because the header, footer and content grid all read the same token, the whole page
stays on one alignment — the home page keeps the narrower 1240px frame.

| Viewport | Layout | Rail |
|---|---|---|
| > 1400px | `228px │ 1fr │ 348px` | full instrument panel |
| ≤ 1400px | `206px │ 1fr │ 306px` | narrowed a step |
| ≤ 1180px | `200px │ 1fr` | folds to a bottom sheet |
| ≤ 800px | single column | sibling nav becomes a wrapped pill row |

The rail is sized as an instrument panel rather than a margin note: it holds a level
meter, three tier tabs, up to six checkpoint rows and a streak footer. At the old
210px every checkpoint title and XP label wrapped to two lines; at 348px they sit on
one, and the START affordance lines up in a consistent column.

`.doc-shell > main, .doc-shell > main > * { min-width: 0 }` is load-bearing — grid
items default to `min-width: auto`, so one wide diagram or code block would
otherwise stretch the column and push the whole page into horizontal scroll.

---

## 8. Deployment

`.github/workflows/` on push, PR, or manual dispatch:

**build job** — checkout → Node 20 with `tools/package-lock.json` npm cache →
`npm ci` → install Chrome for Puppeteer → **restore the diagram cache** →
the eight gates in §3 → upload `site/` as an artifact.

The diagram cache is keyed on `hashFiles('LLD/**/*.md', 'DSA/**/*.md')` with a
`diagrams-` restore prefix, so an exact hit skips rendering entirely and a partial
hit re-renders only what changed. This is what keeps a 615-diagram build fast.

**deploy job** — gated on `push` to `master`, so pull requests build and validate but
never publish. Downloads the artifact and runs `wrangler deploy`.

### Serving

A Cloudflare Worker with **no script** — `wrangler.toml` points `[assets]` at
`./site` and Cloudflare serves it directly. `html_handling = "auto-trailing-slash"`
maps `/answers/bitly/` to that directory's `index.html`.

`not_found_handling = "404-page"` is configured but **has nothing to serve** — the
build never emits a `site/404.html`, so unmatched paths fall back to Cloudflare's
default response. Emitting one from `build-site.mjs` would close the gap.

`_headers` asks for a year-long immutable cache on `/assets/*` and one hour on the
mutable scripts — but `_headers` / `_redirects` are a **Pages convention that
Workers Static Assets ignores**. Verified against production: `/assets/site.css`
comes back `cache-control: public, max-age=0, must-revalidate`, not the configured
value. The files are carried over from the earlier Pages setup and are currently
inert; honouring them would take a small Worker script that sets `Cache-Control`
around the asset fetch.

`SITE_ORIGIN` is `https://cartmancodes.com` in CI and defaults to the
`pages.dev` host locally; it only affects `sitemap.xml`.

---

## 9. Invariants

Things that will bite if broken:

1. **Never edit `site/`.** `build()` deletes and regenerates every section directory
   on each run. Hand edits are lost without warning.
2. **Commit new files promptly.** `site/` is gitignored and untracked work has been
   lost to `git clean` in this repo before. `git status --porcelain` should be empty
   when a task is finished.
3. **Language conventions are semantic, not cosmetic.** Explanation code under
   `LLD/` is Python, client examples included (a client is a Python client of the same
   endpoint), and `DSA/` is C++. Redis scripts stay `lua` and SQL stays `sql`:
   converting those makes the docs wrong. A JavaScript or TypeScript block under
   either folder fails `check-python.py`.
4. **Mermaid must parse** — a failing block fails the build (see Stage 1).
5. **Mechanics must call `done()` exactly once**, or the checkpoint never scores.
6. **`marked` runs after mermaid extraction**, never before.
7. **DSA chapters keep the exact H2 sequence** from `dsa-config.mjs`, and every
   plain ` ```cpp ` block must compile as C++17 — `check-dsa.mjs` fails the build
   otherwise. Notebook-era snippets that should not be modernised are tagged
   ` ```cpp legacy `.
8. **Authored challenge files match the fixed contract** — four checkpoints with
   the standard ids, types, tiers and XP; `check-site.mjs` enforces it.

### Known rough edges

- `site/assets/` is **not** cleaned between builds, only the section directories.
  Orphaned diagram SVGs accumulate — there is currently one on disk with no
  referencing doc (616 files, 615 live). Harmless, but the count drifts.
- `collectionFor()` in `build-site.mjs` and `authoredSlugs()` in
  `gen-challenges.mjs` are both dead — nothing calls them.
- `buildIndex()` contains a no-op `map.replace(…, (m) => m)` left from an earlier
  approach to injecting doc counts.
- `check-site.mjs` validates root-relative URLs only; external links are unchecked.

---

## 10. Extension points

**Add a document** — drop a `.md` into a collection folder, write the H1 and the
heading contracts from §4, rebuild. Nothing to register.

**Add practice challenges** — create `content/challenges/<slug>.json` with the
four standard checkpoints from §5 (the contract is enforced, so copy an existing
file as the template). The filename must match the inner slug. Answer docs and deep
dives use the document slug; Deep Notes use `notes-<slug>` to avoid collection
collisions. Rebuild and the sidecar picks it up.

**Add a DSA chapter** — two files: the markdown in `DSA/` following the exact H2
sequence, and an entry in `tools/dsa-config.mjs` with a free `order` slot. The
gate tells you precisely what is missing; ` ```cpp ` blocks must compile as C++17.

**Add a mechanic** — write `(cp, done) => node` in `vault.js`, register it in
`MECHANICS`, add it to `WIDTH` if it needs the wide overlay, and style it in
`site.css`. Nothing else changes.

**Add a collection** — append to the `COLLECTIONS` array in `build-site.mjs` (place
more specific paths before their parents) and add the section directory to the
cleanup list in `build()`. The header nav, library, section pager and sitemap all
follow automatically.

**Change the design** — everything visual is `tools/template/site.css`. It is copied
verbatim into `site/assets/`, so a CSS-only change needs `build-site.mjs` but not a
re-render of diagrams.

---

## 11. Sandbox figures

A sandbox figure is an ordinary diagram that, in a browser that can draw it, is
replaced by a three.js scene the reader can change. The build recognises the diagram
by its image path and wraps it, and no page contains sandbox markup. If anything
fails, the static diagram is still in the page.

**Registry.** `content/visuals/sandboxes.json` is a list of entries with `id`,
`scene`, `asset`, `title`, `description` and an optional `preset`. `asset` is the
repository path of the image the entry replaces, the same key `walkthroughs.json`
uses, so a given asset is in one registry or the other, never both. `preset` goes to the
scene's model, which refuses a field it does not know. `tools/sandbox-registry.mjs`
validates the file at build time: every field present, ids lowercase and unique, scene
names held to the same pattern (they become part of a module URL), one entry per asset,
an asset that is not also a walkthrough, and a scene file and an asset that exist. A bad
entry stops the build, with an error that names the file and the entry's position.

**How a page gets a sandbox.** There are two ways, and both are only an entry in the
registry:

- *A swap.* The page already has an image that shows the same thing the scene shows,
  and the prose beside it stays true of a figure the reader can change. The entry's
  `asset` is that image. The page's markdown does not change.
- *A generated figure.* The page has no such image, or its prose reads specific values
  off the image it has. The entry's `asset` is `content/visuals/sandbox-<id>.svg`,
  written from the model (see Generated static figures below), and the page gains one
  image line pointing at it. Nothing else on the page changes. The line's path is relative
  to the document and climbs to `content/visuals/`, for example
  `../../../content/visuals/sandbox-<id>.svg` from `LLD/SystemDesign/DeepDives/`: the one
  exception to images living beside the doc in `assets/`.

**Scenes.** Each scene is `<name>.js` with its model `<name>.model.js`, under
`tools/template/sandbox/scenes/`:

| Scene | The reader changes | Floor |
|---|---|---|
| `hash-ring` | the number of databases, nodes or servers, the keys, and the virtual nodes each has | polar |
| `shard-load` | the shard or partition key, the number of shards, how much traffic one key takes, and how finely that key is split | grid |
| `count-min` | the width and depth of a count-min sketch and the events counted, and which of the top five items to estimate | grid |
| `hnsw` | how widely the search looks on the bottom layer, whether the upper layers are used, the vectors, and the query | grid |
| `geo-cells` | the cell size, the search radius, whether the eight neighbouring cells are read, and where the search point is | grid |
| `lsm` | the keys written, the memtable size, whether compaction runs, and which key is read | grid |

A page may carry more than one scene. `/concepts/database-indexing/` carries a `geo-cells`
figure and an `lsm` figure, each mounted from its own scene module and holding its own
controls and status line, and the browser test "two different scenes on one page each mount,
answer their own controls and dispose alone" holds that: neither figure's control changes
the other's status, no id is shared, and when one figure is back on its diagram or loses its
WebGL context, the other stays drawn and working.

**What the build emits.** `tools/sandbox-assets.mjs` copies `tools/template/sandbox/`
(the loader, the kit, the model and seeded helpers, the scenes and the stylesheet) to `site/assets/sandbox/<hash>/`
and bundles three.js into one minified module, `site/assets/vendor/three-<version>.<hash>.min.js`.
Both URLs are named by content: the first by the sandbox files, the second by the
three.js version, the esbuild version, the build options and the export list, so a
changed file always has a new URL and correctness never depends on cache headers.
Only pages that carry a sandbox figure get the stylesheet and a
`<script type="module" data-sandbox-loader data-three="...">`; every other page
references nothing under `/assets/sandbox/` or `/assets/vendor/`. The figure gets
`data-sandbox="<id>"`, the kind label "Interactive sandbox" and a JSON block holding
`{ id, scene, title, description, preset }`. Its heading and caption stay the diagram's
own, because the built figure is the static diagram: with no script, no WebGL, in print,
under Save-Data and in the full-size dialog, nothing in it can be operated. While a live
sandbox shows, the loader puts the entry's title and description in their place, and on
`beforeprint` it puts the diagram's own back until `afterprint`, because the print rules
in `sandbox.css` hide the sandbox and print the diagram.
Nothing is fetched from a CDN, at build time or run time.

**The three.js export list.** `tools/sandbox-three-entry.mjs` re-exports only the names
the sandbox uses, which keeps the bundle small. Modules never import `three` by
specifier. They receive it as the `THREE` object and write `THREE.Name`, so a test can
read the names by text: every name used must be exported and every name exported must
be used.

**Loader states.** `loader.js` watches each `figure[data-sandbox]` and sets
`data-sandbox-state` on it:

| State | Meaning |
|---|---|
| `static` | the browser has no WebGL 2. The figure is left exactly as built. |
| `waiting` | Save-Data is on. A "Load the 3D sandbox" button lets the reader choose. |
| `loading` | within 300px of the screen, so three.js, the kit and the scene are being fetched. |
| `ready` | mounted. A toggle swaps the sandbox and the diagram, and full size is offered only for the diagram. While the sandbox shows, the heading and caption are the entry's `title` and `description`; while the diagram shows, they are the diagram's own. A figure that is inside the full-size dialog when it becomes ready keeps the diagram there, and the toggle offers the sandbox once the dialog closes, so the live sandbox is never in the dialog. After "Load the 3D sandbox", focus goes to the toggle. |
| `failed` | a fetch, the mount or the WebGL context failed. The scene is disposed, the diagram returns with its own heading and caption, a note says so, and the console gets a warning naming the figure and the reason. |

**The scene contract.** A scene is `tools/template/sandbox/scenes/<name>.js` and exports
`mount(host, { kit, THREE, preset, reducedMotion })`, which may be async and returns
`{ dispose() }`. It builds objects with `THREE.*`, makes its controls with the kit, and
keeps its rules in a separate `<name>.model.js` with no DOM and no three.js, so the
unit tests can run it in Node. Controls change only the model. The picture reads the
model each frame and moves toward it.

**The kit.** `createKit(THREE)` in `kit.js`. The module also exports the colours scenes
share: `BLUEPRINT` (`stage`, `line`, `grid`, `gridMinor`), `COLORS` (the ring's six
database colours) and `ACCENT` (`#FFD808`), and `MAX_DT` (0.1), the longest step in
seconds a frame callback is given, which the browser helpers import to measure with. The ring draws its databases in `COLORS`.
The other scenes draw ordinary things in `BLUEPRINT.line` and use `ACCENT` only for the
thing the reader is to watch, never as one series among several.

- `kit.stage(host, { label, radius, floor, home, center })` makes the blueprint stage.
  `radius` is the sphere the scene must fit, and the camera is orthographic so that
  sphere projects to the same circle from every angle. `floor` is `'polar'` (the
  default, a ring of circles and spokes) or `'grid'` (a square grid). `home` is the
  view the stage opens on, `{ yaw, pitch }` in radians. `center` is the point the
  camera turns about, `[x, y, z]`, the origin by default. It stays in the middle of
  the stage from every side, so a scene draws around it: anything placed away from it
  swings toward the edge of the stage as the view turns, and can leave it. A tall
  scene raises `center` to its own middle, as `hnsw` does. The camera turns by a
  primary-button drag and by arrow keys, and Home or a double-click returns it to
  `home` the short way round. A hint under the stage says so. It returns `{ el,
  scene, reducedMotion, perUnit(), easing(rate), pad({ opacity }), label(text, className,
  getPosition), onFrame(fn), invalidate(), dispose() }`. `onFrame(fn)` calls `fn(dt)` each drawn frame, with `dt` in seconds
  capped at `MAX_DT`, and a `true` return asks for another frame. The render loop draws
  only while something moves or is dragged, and stops when the figure is off-screen or
  the tab is hidden. It writes `data-settled` on the stage element on every frame:
  `'true'` when nothing is pending and no frame is scheduled. The gates read it.
  - `stage.perUnit()` is the CSS pixels in one world unit now: the stage frames `radius`,
    so a 4:3 view is `radius * 8 / 3` units across and the answer is the stage's width
    over that. Scenes call it again whenever they size something in pixels, because the
    stage's width changes with the window.
  - `stage.easing(rate)` returns `{ moving, begin(snap), to(value, goal, dt, near) }`, which
    eases values toward their goals at `rate` per second. Call `begin(snap)` at the top of a
    frame: it clears `moving`, and with `snap` true every `to` returns its goal at once,
    which is how a scene jumps under reduced motion (`begin(snap || stage.reducedMotion)`).
    `to` returns the goal when it is within `near` (0.002 by default) and otherwise one
    step nearer, and sets `moving` to true, which the frame callback returns to ask for
    another frame. A scene may also set `moving` itself, for motion it steps by hand rather
    than through `to`, as `hash-ring.js` does for a key's walk round the ring.
  - `stage.pad({ opacity })` adds a unit square on the floor, a pale fill with an outline,
    and returns `{ fill, edge }` for the scene to scale and place. Every pad on a stage
    shares one shape and one outline, and one fill per opacity, so a scene with many pads
    makes a handful of resources. A scene that wants a pad's fill to differ gives that pad's
    `fill` a material of its own, made with `kit.own`.
  - A label that sits over drawn objects takes the class `sandbox-plate` beside its own
    (`stage.label(text, 'sandbox-plate geo-tag', getPosition)`). The stylesheet gives it a
    plate of the stage blue at 85% opacity, so its text stays readable over what is behind
    it, and a scene's own class adds only what is particular to that label.
  - A scene drops a label that has no room by giving it the class `is-hidden`. Every label
    carries the class `sandbox-label`, and the one shared rule `.sandbox-label.is-hidden`
    sets its opacity to 0, so a scene needs no rule of its own. The browser tests that skip a
    dropped label also check that it has a computed opacity of 0.
- `kit.solid(color)` and `kit.outline(geometry)` make materials and edge lines the kit
  disposes for you.
- `kit.own(resource)` hands the kit a geometry, a material or an instanced mesh the scene
  made itself, and returns it. The kit disposes it with the stage that holds it in its
  scene, or, if no stage held it, in `kit.dispose()`. A scene therefore keeps no dispose
  list of its own, and one that throws part-way through `mount` still leaks nothing. The
  unit gate fails a scene that keeps its own list, easing or pixel scale (`const made`,
  the easing step, or `clientWidth /` in its source).
- `kit.controls(host)` makes the panel under the stage. Every control is a native
  element with a visible label, and scenes find them by `data-control="<name>"` or
  `data-action="<action>"`:
  - `button(text, { action, primary })`.
  - `stops({ name, label, stops, value, valueText, format })` is a slider over fixed
    stops. `valueText(stop)` is what a screen reader hears and `format(stop)` (default
    `String`) is what the output beside it shows. It returns `{ input, value, set(stop),
    onChange(fn), disable(disabled) }`, where `disable` takes a boolean.
  - `choice({ name, label, options, value })` is a fieldset of radios, `options` being
    `{ value, label }` pairs. It returns `{ inputs, value, set(value), onChange(fn),
    disable(values), replace(options, value) }`. `disable` takes the list of values to
    disable and enables the rest. `replace` swaps in new radios in the same group and
    keeps the listeners and the reader's focus on the checked radio; it clears any
    disabled state, so call `disable` again after it.
  - `toggle({ name, label, checked })` is a labelled checkbox. It returns `{ input,
    checked, set(on), onChange(fn) }`.
  - `group(label)` returns an empty labelled group the scene fills with its own buttons.
  - `tally()` returns `{ set(rows) }`, drawing one bar per `{ color, text, fraction }`.
  - `status()` returns `{ set({ strong, rest }) }`, a polite, atomic live region.
  - `note(text)` adds a paragraph.
  - `limit(button, full, fallback)` is what a button at its limit does: it disables the
    button when `full` is true, and enables it when not. If the button had the keyboard,
    the keyboard moves to `fallback` (an enabled control, usually Reset) first, so focus is
    never left on a dead button. Scenes call it after every change, for example
    `controls.limit(write, load.writes >= LIMITS.maxWrites, reset)`.
- `kit.dispose()` releases every live stage and everything the kit made, including a
  stage a scene created before it threw.

**Model helpers.** `model.js` holds what every model's sentences and checks share, with no
DOM and no three.js, and a model imports it as `'../model.js'`:

- `counted(n, word)` returns `"1 file"`, `"3 files"` and `"0 files"`: the count and the word
  with an `s` unless the count is 1. `capital(word)` upper-cases the first letter.
- `within(stops, value, name)` throws a `RangeError` (`<name> must be one of <stops>`) unless
  `value` is one of `stops`.
- `checkPreset(scene, preset, fields)` throws a `RangeError` unless `preset` is a plain
  object (`<scene> preset must be a plain object`) holding only names in `fields` (`unknown
  <scene> preset field: <names>`).

A model keeps no copy of these. The unit gate fails a contract model whose source declares
its own `counted`, `capital`, `within` or `plain`, or that does not import `model.js`
(the test "every contract model takes its helpers from model.js"). The
hash ring's model takes `counted` from it and re-exports it.

**Seeded choices.** `seeded.js` holds what every model draws from, with no DOM and no
three.js: `hash32(text)` (a 32-bit hash that sends names differing by one character far
apart), `stream(seed)` (a repeatable sequence of numbers in [0, 1) seeded from text) and
`pick(next, weights)` (an index chosen in proportion to the weights). The same text
always gives the same numbers, so a scene starts the same way on every visit.

**The model contract.** Every `<name>.model.js` has no DOM and no three.js, and exports:

- `create(preset)`, which returns the state. It refuses any preset field it does not
  know, and any value outside its limits, with a `RangeError`. A scene that is given
  such a preset therefore fails to mount and the figure falls back to its diagram.
- `LIMITS`, the stops and bounds the controls and the tests share.
- `SEED`, the seed a start state is drawn from, and `headline(seed, preset)`, the one
  number calibration measures (the busiest shard's share, the top item's overcount,
  recall).
- `describe(state)`, which returns `{ strong, rest }`, the status line, and
  `tallyRows(state)`, which returns the tally rows. Every number a reader sees is
  computed from the state; no result text is fixed.
- `prompt(state)`, which returns the closing sentence that asks the reader to use the
  controls, or `''`. It returns the sentence only for the start state, that is before the
  reader has changed anything and again after Reset, and then `describe(state).rest` ends
  with it, after a space. It offers only what the controls can do in that state: `lsm`
  offers a read only once something is written, and no write at the write limit. A figure
  cannot be used, so a generated figure strips exactly this sentence (see below).

The hash ring's model predates this contract and differs in three ways. It exports
`createRing` (also as `create`), takes its key positions from `KEY_SEED` and a
`keySeed` preset field, and has no `SEED`, `headline` or `prompt`: it is calibrated by
`tools/calibrate-hash-ring.mjs`, and it has no generated figure, so it needs no prompt.

**Calibration.** A start state must be typical, never flattering. `calibrate(scene,
preset)` in `tools/calibrate-sandbox.mjs` measures `headline` for `seed-0` to
`seed-999`, takes the first and third quartiles, and `chooseSeed(scene, preset)`
returns the lowest-index seed whose value lies inside them (`calibrate` also returns
the value and the quartiles). An entry's preset is a different start state, so it is
calibrated by itself: `node tools/calibrate-sandbox.mjs <scene> [entry-id]` reads that
entry's preset from the registry. A scene's `SEED` is the seed for its default preset;
an entry carries its own `seed` in `preset` only where `SEED` is not typical for that
entry, and then it is the seed the rule picks. Each scene's test file holds a
"start state is typical" test that checks this for every shipped entry, so a changed
model that moves a start state out of the middle half fails the unit gate. The check
itself is `entriesAreTypical(scene, { headline, SEED })` in `tools/sandbox-typical.mjs`,
which every contract scene's test file calls rather than copy: for each registry entry of
the scene it calibrates the entry's preset less its `seed`, requires the entry's start state
to lie in the middle half, and requires an entry that carries a `seed` to need one (the
scene's `SEED` is outside the middle half for that preset) and to carry exactly the seed
`chooseSeed` returns. The seed is never changed to make a result look better.

**Generated static figures.** A page that has no image showing what the sandbox shows
gets one generated from the model. `tools/sandbox-posters.mjs` writes
`content/visuals/sandbox-<entry id>.svg` for every entry whose `asset` is exactly that
path: the entry's start state drawn flat in the stage's colours, with a one-line
`<title>` that names what it shows and a `<desc>` that carries the tally rows and the start
sentences, less the closing prompt to use the controls. The figure strips exactly the
model's own `prompt(state)` from the end of `describe(state).rest`, never a sentence
matched by its wording, and the writer throws if the start sentences do not end with it.
Every other start sentence stays, and the unit test "a generated figure drops exactly its
model's prompt" holds both. `POSTERS` maps a scene to its drawing function
(`shard-load`, `count-min`, `geo-cells` and `lsm` have one) and `posterFor(entry)` returns the SVG, or
`null` for an entry that swaps an existing image, or throws for a scene with no
function. The writer reads `sandboxes.json` directly, because the files it writes are
what the registry check requires to exist. The same input gives the same bytes. The
unit test "every generated figure matches its model" in `sandbox.test.mjs` holds each
file to its model: the file equals `posterFor(entry)`, every `sandbox-*.svg` belongs to
an entry, the description holds the tally rows, every number in the figure's text is in
the model's start state, and the figure's elements sit where the scene's check in
`FIGURE_CHECKS` says. The test lists the generated entry ids, so a new generated figure
is added to that list, and to `FIGURE_CHECKS` for a new scene. Regenerate the files
after any change to a model, a preset or a drawing function.

**Dev harness.** `cd tools && npm run sandbox:dev -- [scene [entry-id]]` (that is
`node sandbox-dev.mjs [scene [entry-id]]`) serves a local page on port 8900 that runs
the real loader, figure chrome and themes against a scene. With an entry id it uses
that entry's preset from `sandboxes.json`; without one it uses `{}`. An unknown id, or an
id for another scene, exits with an error naming it. Scenes under
`tools/sandbox-fixtures/scenes/` load there too.

**Gates.** Two beyond the unit tests, both in Puppeteer's Chrome. The browser test
serves `tools/template` through the dev harness and needs no build; the sandbox check
drives the built site, so it runs after `build-site.mjs`.

- `tools/sandbox-browser.test.mjs` (`node --test`) drives the loader in Chrome against
  fixture scenes and against each real scene: lazy loading, the toggle and the heading
  and caption it swaps, the full-size dialog during a slow load, no WebGL, Save-Data,
  failed fetches, a throwing scene, a lost context, scroll anchoring, motion that
  stops, the view controls, reduced motion, themes and a 360px phone. For each scene
  it also checks the controls, the numbers and sentences on the page against the
  model, the limits that disable a control, that a change settles in time and jumps
  under reduced motion, and that the stage is really drawn.
- `tools/check-sandbox.mjs` opens every built page that carries a sandbox and uses
  each figure as a reader would. It knows nothing about any one scene: what a drawn
  stage holds and what a reader does come from the scene's driver,
  `tools/sandbox-drivers/<scene>.mjs`, which exports `drawn(preset)` and `steps`.
  - `drawn(preset)` returns `{ line, colours }`. The check screenshots the canvas with
    the HTML labels hidden, decodes the PNG with `node:zlib`, and needs the line colour
    and at least one of `colours` as drawn, 200 pixels each. It checks once the figure
    has settled, after a quarter turn of the view (16 presses of the left arrow), after
    Home, and again after the toggle returns to the sandbox. The quarter turn is what
    fails a scene that sits off the point its camera turns about. The first photograph is of
    the entry's start state and the others are of the state the steps leave, so what `drawn`
    lists must include one that is on the canvas in both, within 6 on each channel. A colour a scene draws only
    after a reader acts is not listed: `lsm` draws its accent on the places the last read checked,
    and no read has happened at the start, so it lists the level pads instead. A colour a
    scene draws at an opacity is listed as it lands on the stage, as `lsm`'s
    `blend('#FFFFFF', BLUEPRINT.stage, PAD)` is, never as the material's own colour. What a
    start state holds can depend on the preset, so `drawn` receives the entry's own, and
    the unit gate asks it of every entry. `geo-cells` lists the accent, since every preset
    reads at least one cell at the start.
  - `steps` is a list of `{ name, act(figure, page, preset) }`, where `preset` is the
    entry's own. Each step must change the status line. An `act` may return `false` to
    say that the entry's preset leaves that control out, and it decides that from the
    preset, never from what the page shows, so a control the preset asks for and the
    page lacks fails. A figure with fewer than two steps run fails.
  - It answers the pages' requests to Google Fonts itself, with an empty stylesheet
    (`stubFonts`), so it does not pass or fail by whether that host is up. Every other
    request goes through, so a missing local file is still a page error.
  - It also fails on any page error, on a state other than `ready`, on a heading or
    caption that does not follow the toggle, on a scene with no driver (the error names
    the file to add), and when the figures found differ in number from the registry's
    entries. After each step it waits for the stage to settle; the wait is a guard
    against a stage that never settles (20 seconds), not a measure of how long
    settling takes.
  - `--shots <dir>` also writes `<entry id>-light.png`, `-dark.png` and `-phone.png`
    for every figure, and prints each path. The page is opened in a 1200px-wide window
    for light and dark and a 390 by 844 window for phone, and each image is the figure
    element alone, not the window. It writes them only when every check passed.

`tools/sandbox-browser.mjs` holds the helpers both gates and the scene drivers use:

- `press(figure, selector)` clicks a control, `setStop(figure, name, index)` moves a
  slider to a stop (`'max'` for its last), `choose(figure, name, value)` picks a radio
  of a choice, and `setSwitch(figure, name, checked)` sets a checkbox. Each throws
  `no <selector>` when the control is missing, so a failure names what a scene lost.
- `waitState` waits for a figure's loader state (and fails at once on `failed` or
  `static`). `waitSettled` waits for the stage's `data-settled` to be `'true'`.
- `settlesWithin(page, act, seconds, { index, timeout })` runs a reader's action and
  asserts that the stage drew at least one frame and settled within that much animation
  time. `jumps(page, act, { index, timeout })` asserts that it drew its end state in at
  most two frames, which is what reduced motion must do; reduced motion must be emulated
  first. Both take one reader action per call, both throw when nothing is drawn, `index`
  picks the figure on the page (the first is 0), and both are built on `settling`, which
  returns `{ frames, seconds }`. They
  measure on the animation's own clock: the sum of the `dt` the kit passed to the
  frame callbacks, not wall time, because under software WebGL on a busy machine a
  frame can take a second. The first frame's `dt` is counted from just before the
  action, so `seconds` can exceed the kit's own sum by at most one capped frame. A
  frame is recognised by the stage's `data-settled` being written, so a stage that
  animates without going through the kit's loop is not measured, and a stall between
  frames counts as one capped frame. The cap is the kit's own `MAX_DT`, imported.
- `stagePixels`, `countColours`, `blend` and `notDrawn` read what the canvas drew.
  `notDrawn` names the line colour and the driver's colours it looked for, whatever the
  scene.
- `launchBrowser`, `openPage`, `showFigure` and `serveDir` start Chrome with software
  WebGL, open a page that records its errors, scroll a figure into view, and serve a
  folder. `stubFonts`, passed as `openPage`'s `before`, answers the font hosts in
  `FONT_HOSTS` with an empty stylesheet. It takes over the page's request interception,
  so a test that holds requests back itself cannot use both.

An edge check in `sandbox-browser.test.mjs` (that no bar, stack or block reaches the stage's
edge) reads the stage through `wholeStage(page)` in a window the stage fits in, `WHOLE` (1200
by 1000). `stagePixels` photographs only what the window shows, so on a stage the window cuts
off the edge of the photograph is a cut through the drawing and whether it lands on a line
depends on the stage's width to the pixel. `wholeStage` fails by name when the photograph is
not the whole canvas, so such a test never passes or fails by the size of the window.

`tools/sandbox.test.mjs` is the unit gate. It runs the models, the build helpers, the
registry, the export list, the generated figures and the budgets, and it imports the five
scene test files (`sandbox-shard-load.test.mjs`, `sandbox-count-min.test.mjs`,
`sandbox-hnsw.test.mjs`, `sandbox-geo-cells.test.mjs` and `sandbox-lsm.test.mjs`). The hash
ring's tests are in `sandbox.test.mjs` itself. `npm run test:sandbox` runs it and the browser
test.

**Budgets.** Sizes are gzip at level 9, each file compressed alone and the sizes added.
The unit gate holds three, each measured on source files:

| Budget | Counts | Limit |
|---|---|---|
| Loader | `loader.js` | 3,072 bytes |
| Shared | `kit.js` + `sandbox.css` + `seeded.js` + `model.js` | 10,240 bytes |
| Scene | one scene's `<name>.js` + `<name>.model.js`, for every scene | 12,288 bytes |

It also holds the built three.js module to 204,800 bytes, and `check-site.mjs` holds
a page with no sandbox to referencing nothing under `/assets/sandbox/` or
`/assets/vendor/`, so such a page gains no bytes. A reader pays for the three.js
module and one scene, not for every scene, because the loader fetches only the scene a
figure names.

### Adding a scene

A new scene is a new `<name>`. A new entry for a scene that exists needs step 2 (when its
preset is not the scene's default, because every entry's start state must be typical),
steps 6 to 9, and the lists in `sandbox.test.mjs` described under steps 6 and 7.

1. **Model and tests.** Write `scenes/<name>.model.js` to the model contract above, and
   test it in a `sandbox-<name>.test.mjs` imported by `sandbox.test.mjs`: the rules,
   the limits, the unknown-field `RangeError`, every sentence and tally row, the prompt
   (present at the start and after Reset, empty after any change), and a "start state is
   typical" test for each entry, which calls `entriesAreTypical` from
   `tools/sandbox-typical.mjs`. Take `counted`, `capital`, `within` and `checkPreset` from
   `model.js`, and add the scene's name to the lists in the tests "every contract model
   takes its helpers from model.js" and "every contract model's prompt closes its start
   sentences, and only those" in `sandbox.test.mjs` (the second names the model call that
   changes the state).
2. **Calibrate.** Run `node tools/calibrate-sandbox.mjs <name>` and put the seed it names
   in `SEED`. The `[entry-id]` form reads the entry from the registry, so it works only
   once step 6 has added the entry: add the entry first, or come back to this step after
   it. Where an entry's preset is not typical under `SEED`, put the seed the rule picks
   in that entry's preset.
3. **Scene.** Write `scenes/<name>.js` exporting `mount`, using the kit for the stage
   and controls and `THREE.Name` for three.js. Add each new name to
   `tools/sandbox-three-entry.mjs` and remove any no longer used: the tests check both
   directions. Take `stage.perUnit`, `stage.easing`, `stage.pad` and `kit.own` rather than
   writing the pixel scale, the easing, the floor squares or a dispose list again, and put
   `controls.limit` on every button that has a limit. Try it with
   `npm run sandbox:dev -- <name>`, which uses the default preset;
   `npm run sandbox:dev -- <name> <entry-id>` needs the entry from step 6.
4. **Driver.** Write `tools/sandbox-drivers/<name>.mjs` with `drawn` and at least three
   `steps`, as under Gates: the unit gate requires three defined, and the built-site
   check fails a figure on which fewer than two of them run (a step may skip itself,
   with `false`, for a preset that leaves its control out). The unit gate also requires
   `line` and every colour to be six-digit hex strings, and at least one registry entry
   for the scene; it passes every one of the scene's entries' presets to `drawn`, so
   `drawn` must hold for each. Add the scene's browser tests to `sandbox-browser.test.mjs`,
   among them one that turns the view through a full turn and to both ends of the tilt
   and finds the scene and its labels on the stage each time, and one that takes each
   button to its limit from the keyboard and finds the focus on an enabled control. A test
   of the stage's edges reads it through `wholeStage(page)` in a `WHOLE` window.
5. **Static figure, if the scene needs one.** If any of its pages has no image that shows
   the same thing, add the scene to `POSTERS` in `tools/sandbox-posters.mjs` and to
   `FIGURE_CHECKS` in `sandbox.test.mjs`, and add it to the pinned
   `Object.keys(POSTERS)` list in "every generated figure matches its model" in
   `sandbox.test.mjs`. The figure drops exactly what the model's `prompt(state)` returns
   from the end of the start sentences, so a new scene's `describe(state).rest` must end with
   its prompt at the start state. The prompt's wording is free.
6. **Registry entry.** Add the entry to `content/visuals/sandboxes.json`, one for each
   place the figure appears. Its `asset` is either the image it swaps or the generated
   figure's path. `sandbox.test.mjs` pins the registry: the test "the shipped registry
   is valid and names its figures, in order" lists every entry, so add the new one
   there, and the hash ring's start-state test counts its entries.
7. **Image line, only for a generated figure.** Run `node tools/sandbox-posters.mjs`,
   then add one image line to the page, pointing at `content/visuals/sandbox-<id>.svg`
   by a path relative to the document (`../../../content/visuals/sandbox-<id>.svg` from
   `LLD/SystemDesign/DeepDives/`), where the prose discusses what the figure shows. Change nothing else on the page.
   Add the entry's id to the list of generated figures in "every generated figure
   matches its model" in `sandbox.test.mjs`. A swap needs no markdown edit and no
   entry in that list.
8. **Gates.** Run the eight commands in §3. The unit gate checks the budgets, so a scene
   over its limit fails there.
9. **Screenshots.** After the build, run `node tools/check-sandbox.mjs --shots <dir>` and
   look at the light, dark and phone images of the new figures.
