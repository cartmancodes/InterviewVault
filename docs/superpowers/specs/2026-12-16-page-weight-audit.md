# Page weight audit: faster loads on slow connections

**Status:** findings only. Nothing here is implemented yet. Each item below needs a
go-ahead (and, for removals, a decision) before it becomes a plan.

**Goal:** cut what a reader downloads before they can read a page, so the vault stays
usable on slow mobile connections, without losing anything a reader relies on:
diagrams stay sharp, readable and zoomable, practice questions and walkthroughs keep
working, and dark mode is unchanged.

**How this was measured:** a local build of `master` at `761601f` (130 pages), plus
live fetches from `cartmancodes.com` with `Accept-Encoding: br`. "gz" figures are
gzip of the built file, which closely tracks the brotli bytes Cloudflare sends
(the Core Concepts notes page is 241 KB gzip locally and 230 KB brotli live).

## Where the bytes go today

| | Raw HTML | Compressed |
|---|---|---|
| All 130 pages | 28.4 MB | 5.8 MB |
| Median page | — | 36 KB |
| Largest page (`/notes/core-concepts/`) | 1,320 KB | 241 KB |
| Pages over 100 KB compressed | 8 | |

On the heaviest pages **over 90% of the HTML is mermaid diagrams pasted inline as
SVG**: 19.6 MB of the 28.4 MB site-wide. A reader downloads every diagram on the
page, including ones far below the fold that they may never scroll to, before the
page finishes loading. The same diagrams are already published as standalone files
at `/assets/diagrams/<hash>.svg` (used by the "Open full size" link), and those files
are served with a one-year immutable cache.

Symptom seen during the PR #5 release check: a `curl` of the 438 KB Payment System
answer page timed out after 102 KB.

## Improvements, highest impact first

### 1. Load mermaid diagrams as lazy images instead of inline SVG

**What:** in `tools/figure-markup.mjs` `renderFigure`, emit
`<img src="/assets/diagrams/<hash>.svg" loading="lazy" decoding="async" width height>`
for mermaid diagrams (the `figure-diagram-*` path in `tools/build-site.mjs`) instead of
inlining the SVG. Take `width`/`height` from the SVG `viewBox` so the page does not
jump as images arrive. Keep inlining only the 4 walkthrough figures
(`has-walkthrough`), because `figures.js` animates their `[data-step-key]` groups.

**Saving (measured by rewriting the built pages):**

| Page | Today (gz) | After (gz) |
|---|---|---|
| `/notes/core-concepts/` | 241 KB | 22 KB |
| `/notes/caching/` | 178 KB | 25 KB |
| `/notes/sharding/` | 157 KB | 23 KB |
| `/answers/whatsapp/` | 156 KB | 24 KB |
| `/answers/payment-system/` | 89 KB | 28 KB |
| Median page | 36 KB | 22 KB |
| Whole site | 5.8 MB | 2.7 MB |

Diagrams then download only when scrolled near, in parallel, and are cached across
pages and visits.

**UX kept:** the "Open full size" dialog already handles `<img>` (`figures.js` falls
back to `img.naturalWidth`). Dark mode keeps diagrams on a light canvas today, and an
image keeps its own colours the same way. The "Read diagram labels" list under each
figure keeps the diagram text in the HTML for screen readers and search.

**Risks to verify before shipping:**
- Mermaid is configured with `htmlLabels: true` (`tools/diagram-theme.mjs:34`), so labels
  are HTML inside `<foreignObject>`. Browsers render that inside an `<img>`, but it must
  be checked on Safari/iOS. Fallback: render with `htmlLabels: false` (plain SVG text).
- An SVG loaded as an image cannot use page CSS variables or fonts. The diagrams
  already embed their own `<style>` and use Arial/Helvetica, so this should be a no-op,
  but `node tools/check-motion.mjs` and `tools/check-visuals.mjs` may assume inline
  SVG and need updating.
- Text inside a diagram is no longer selectable with the mouse. The labels list covers
  copy and search.

### 2. Shrink oversized raster images (~4 MB of images, one 1.3 MB landing-page sprite)

Images already use `loading="lazy"`, so this mostly helps readers who scroll to them,
plus the landing page, where the sprite loads up front.

| File | Today | WebP q80 (measured) | Used on |
|---|---|---|---|
| `tools/template/cartman-typing.png` (2×2 sprite, CSS background) | 1,324 KB | 43 KB | landing page `/` |
| `DeepDives/assets/cassandra-2…png` | 907 KB | 66 KB | Cassandra deep dive |
| `DeepDives/assets/cassandra-1…png` | 526 KB | 70 KB | Cassandra deep dive |

Six content SVGs are really screenshots: a PNG base64-encoded inside an SVG wrapper,
0.4 to 1.5 MB each, about 5 MB in total:

| File | Size | Embedded PNG |
|---|---|---|
| `Qhm__K-jUKko…svg` (copied twice, see §5) | 1,488 KB | 1,418 KB |
| `4-FlujMqOp54…svg` | 856 KB | 851 KB |
| `8-VTEX8ILxuC…svg`, `7MTf5pZ6beTR…svg`, `Ckv1iXTqtgpO…svg` | ~433 KB each | ~414 KB each |

They are referenced from `ScalingReads.md`, `Caching.md`, `DatabaseIndexing.md` and
`ProximitySearch.md`. Extract the PNG, convert it to WebP, and reference that directly
(or keep the PNG with a `<picture>` WebP source). WebP is supported by every current
browser.

**How:** either convert once and commit the WebP files (simplest), or have the build
convert PNG to WebP and emit `<picture>`. `cwebp` is available locally. CI would need
it or a Node equivalent (`sharp`).

### 3. Trim web fonts

Every page loads IBM Plex Mono, Sans and Serif from Google Fonts in 11 weights: 10
Latin `woff2` files, 226 KB. That means a render-blocking stylesheet from a third-party
host and two extra connections, which hurts most on high-latency mobile networks.
The build's own comment says weight 700 exists only for the portfolio landing page.

- Request weight 700 only on the landing page. Check whether doc pages really use 500
  and 600 in both Mono and Sans, and drop any weight that is only used once.
- Optionally self-host the remaining `woff2` files under `/assets/fonts/` with
  `font-display: swap` and a `preload` for the body font. That removes the third-party
  stylesheet round trip, and the files get the existing one-year cache.

### 4. Split portfolio-only CSS out of `site.css`

`site.css` is 82 KB (18 KB compressed) and every doc page loads it, but about 34 KB of
it is rules scoped to `body.portfolio` that only the landing page uses. Move those into
`portfolio.css`, loaded only on `/`. It is a small saving per page, but it sits on the
critical render path of every page.

### 5. Build hygiene (deploy size, no reader-facing change)

- `Qhm__K-jUKko…svg` (1.5 MB) is copied twice, under `CoreConcepts/assets/` and
  `DeepDives/assets/`. Deduplicate identical assets by content hash so a reader who
  visits both pages downloads it once.
- `tools/template/cartman.png` (400 KB) is not referenced by the build or any template.
  Delete it.
- Mermaid coordinates carry 7–14 decimal places. Rounding to 1 decimal cuts diagram
  bytes by about 10% raw and 15% compressed (3.61 MB to 3.08 MB across the 749
  diagrams). This is low priority, but cheap to do in `tools/normalize-svg.mjs`.
- Every diagram repeats an ~6 KB mermaid `<style>` block (4.7 MB across all diagrams).
  Once diagrams are standalone files (§1) this is cached per diagram and matters less.
  Trimming the unused rules (error icons, edge animations) is optional.

### 6. Related caching bug found during the audit

In `tools/template/_headers`, `/assets/*` is `immutable` for one year, and only some
unhashed files are overridden to one hour. `portfolio.js`, `vault.js` and
`progress.js` (and the cartoon PNG) are not overridden. A deploy that changes them can
leave returning visitors on the old copy for up to a year. Either add them to the
one-hour list or content-hash those filenames.

## Candidate feature removals (need your call)

These are features, not waste. None is removed without an explicit decision.

| Feature | Weight | Notes |
|---|---|---|
| Packet Runner game on `/vault/` | `game.js` 6.5 KB + markup | Small. Only on the vault home page. |
| "Read diagram labels" lists | 583 KB raw across the site | Becomes **more** important after §1: it is the text version of each diagram for screen readers and search. Recommend keeping. |
| Step-by-step walkthrough player | 4 figures, `figures.js` 7.9 KB | Interactive, and the reason those 4 figures stay inline. |
| Landing-page typing cartoon | 1.3 MB today, 43 KB as WebP | §2 keeps it and makes it cheap. |

## Suggested order

1. §1 lazy diagrams: the largest win, and it touches one function plus the checks.
2. §2 images, plus deleting `cartman.png`.
3. §6 cache headers: a one-line fix.
4. §3 fonts and §4 CSS split.
5. §5 hygiene.

## How to verify each step

- Before and after: total and per-page compressed HTML for all pages (the measurement
  script used here rewrites built pages and gzips them), plus a live
  `curl -H 'Accept-Encoding: br' -w '%{size_download}'` on the 5 pages in the §1 table.
- A Lighthouse mobile run (simulated slow 4G) on `/notes/core-concepts/`,
  `/answers/payment-system/` and `/`, comparing LCP and total transfer.
- A manual check on Safari/iOS and Chrome/Android: diagram labels render, "Open full
  size" zooms, dark mode, walkthrough playback.
- The six CI gates in `CLAUDE.md`.
