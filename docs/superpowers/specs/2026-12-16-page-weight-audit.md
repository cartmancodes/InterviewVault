# Page weight audit: faster loads on slow connections

**Status:** every suggestion has been tested (2026-12-17). Nothing is implemented in
the site yet. This doc records what each change does to real load times, which
claims in the first draft turned out wrong, and which fix to do first.

**Goal:** make pages usable sooner on slow mobile connections without losing anything a
reader relies on. Diagrams stay sharp, readable and zoomable, practice questions and
walkthroughs keep working, and dark mode is unchanged.

## The answer: what to fix first

| Rank | Fix | What a reader on slow 3G gets | Effort | Risk |
|---|---|---|---|---|
| **1** | **Make `_headers` actually apply** (deploy with wrangler 4, plus the `! Cache-Control` fix) | Every page after the first: main content in **0.6 s instead of 1.2 s**, zero re-check requests. Security headers start working. | 2 small config edits | Low, if both edits ship together |
| 2 | Landing-page sprite to WebP | `/` main content in **4.4 s instead of 30.6 s** (slow 4G: 1.3 s instead of 7.9 s) | 1 image + 1 CSS line | None seen (PSNR 43.9 dB) |
| 3 | Round diagram coordinates | Core Concepts: 224 → 152 KB, full load 7.5 → 6.1 s. Pixel-level identical. | Build step | None seen |
| 4 | Split landing-only CSS out of `site.css` | Every doc page: main content **120–290 ms sooner** | Build step | None (pixel-identical) |
| 5 | Self-host fonts, **without** preload | Main content 30–150 ms sooner, full load 0–210 ms sooner | Build step | Preloading makes it worse |
| 6 | WebP for content screenshots | No change to first view (they are below the fold). Saves data for readers who scroll: 7.3 MB → 1.1 MB across the site. | Asset conversion | None seen |
| 7 | Diagrams as lazy `<img>` | Helps first view only on the ~8 diagram-heaviest pages, and **costs 27–90% more bytes** for a full read | Build step + `figures.js` fix | A trade-off, not a free win |

**The most important fix is #1.** It is the only one that helps every page on the site,
and it helps on every click after the first, which is how people study: open a page,
follow a link, come back. It halves the time to readable content on those navigations,
needs no change to any page, and also closes a real configuration bug: production
currently sends none of the security headers in `_headers`, and serves the `_headers`
and `_redirects` files themselves as public downloads.

#2 is the biggest single-page win (7× faster), but it only affects the landing page.

## How it was tested

- **Variants:** each suggestion was applied on its own to a copy of the built site
  (`master` at `761601f`, 130 pages), plus one copy with everything combined. The
  repo and its build tooling were not changed.
- **Load test:** headless Chrome with a mobile viewport (390×844, 2× DPR), 4× CPU
  slowdown, cold cache, and two network profiles: **slow 4G** (150 ms latency,
  1.6 Mbps) and **slow 3G** (400 ms latency, 400 kbps). Seven pages: `/`, `/vault/`,
  `/notes/core-concepts/` (heaviest), `/answers/payment-system/`,
  `/deep-dives/cassandra/`, `/concepts/database-indexing/` and
  `/breakdowns/metrics-monitoring/` (the median page). Every figure is the median of 3
  runs, or 5 runs for side-by-side comparisons of small effects. Metrics: LCP (the
  moment the main content appears), load event, and bytes before load.
- **Repeat visits:** open a page, follow a link to a second page, then go back, with
  production's current headers (`max-age=0, must-revalidate`) vs one-year caching.
- **Correctness:** pixel diffs against the baseline: 58 sampled diagrams across all
  five diagram types, and 64 screenshots per variant (8 pages × 2 widths × 4 scroll
  positions). Also a WebKit (Safari engine) render of diagrams loaded as images, a
  functional test of the "Open full size" dialog, WebP PSNR/SSIM scores, and a local
  `wrangler dev` under both wrangler versions to check header handling.
- **Compression:** production sends brotli at roughly level 1–2 (Core Concepts arrives
  as 230 KB). Byte figures below use that level unless stated otherwise.
- **Limits:** Chrome's network emulation adds latency per request but does not model
  new-connection setup (DNS, TLS). That understates the cost of third-party origins
  such as Google Fonts, so #5 is probably worth more than measured. The local server
  is not Cloudflare's edge.

## Results by fix

### 1. Make `_headers` apply in production (the top fix)

**Finding:** the deploy job uses `cloudflare/wrangler-action@v3`, which installs
**wrangler 3.90.0**. Production ignores `_headers`:

- every asset is served `Cache-Control: public, max-age=0, must-revalidate`, so every
  visit re-checks every CSS, JS and font file
- `X-Frame-Options`, `X-Content-Type-Options` and `Referrer-Policy` are missing
- `https://cartmancodes.com/_headers` and `/_redirects` download as plain files

Reproduced locally: `wrangler@3.90.0 dev` behaves exactly like production, while
`wrangler@4` (4.175.0) applies the rules.

**Hidden second bug:** under wrangler 4, `/assets/site.css` matches both `/assets/*`
(one year, `immutable`) and its own one-hour rule, and wrangler 4 **joins** the two
into `max-age=31536000, immutable, public, max-age=3600`. Upgrading wrangler alone
would therefore pin CSS and JS in returning visitors' browsers for a year. Each
override needs a `! Cache-Control` line to detach the inherited value. Tested under
wrangler 4: `site.css` and `vault.js` get one hour, and content-hashed diagrams keep
one year.

**Fix:**
1. In `.github/workflows/deploy.yml`, give the wrangler action `wranglerVersion: "4"`.
2. In `tools/template/_headers`, add `! Cache-Control` before every one-hour override.
   Also add the unhashed files the list misses (`portfolio.js`, `vault.js`,
   `progress.js`, and the landing sprite).
3. After the deploy, check that `curl -sI https://cartmancodes.com/assets/site.css`
   shows a single `max-age=3600`, and that `/_headers` returns 404.

**Measured (slow 3G, median of 3):**

| Step | Today | Fixed |
|---|---|---|
| First page (`/notes/caching/`) | LCP 2.1 s | 2.1 s (unchanged) |
| Follow a link (`/notes/sharding/`) | LCP 1.2 s, 7 re-check requests | **0.6 s**, 0 |
| Go back to the first page | LCP 1.3 s, 7 re-check requests | **0.7 s**, 0 |

### 2. Landing-page sprite to WebP

`cartman-typing.png` is 1,324 KB. As WebP (q80) it is **44 KB** at PSNR 43.9 dB, which
is visually identical. The 64 page screenshots differed by 0.02%.

| `/` | Today | WebP |
|---|---|---|
| Slow 3G LCP | 30.6 s | **4.4 s** |
| Slow 4G LCP | 7.9 s | **1.3 s** |
| Bytes before load | 1,431 KB | 150 KB |

`tools/template/cartman.png` (400 KB) is not used by anything, so delete it.

### 3. Round diagram coordinates (keep diagrams inline)

Mermaid writes coordinates to 7–14 decimal places. Rounding to 1 decimal at build
time (`tools/normalize-svg.mjs`):

| Page | Today | Rounded |
|---|---|---|
| `/notes/core-concepts/` | 224 KB | 152 KB |
| `/answers/whatsapp/` | 125 KB | 97 KB |
| `/answers/payment-system/` | 76 KB | 65 KB |
| `/notes/caching/` | 128 KB | 123 KB |

Core Concepts full load on slow 3G: 7.5 s → 6.1 s. Pixel diffs on 58 diagrams: median
0.18% and worst 1.1% of pixels, all anti-aliasing at shape edges.

### 4. Split portfolio-only CSS out of `site.css`

About 35 KB of `site.css` (82 KB) is rules scoped to `body.portfolio` or `.cartman`
plus the `pf-*` keyframes. Moving them to `portfolio.css`, loaded only on `/`, was
measured side by side with the baseline (5 runs each):

| Page | Slow 3G LCP today → split |
|---|---|
| `/vault/` | 1,644 → 1,492 ms |
| `/notes/core-concepts/` | 2,116 → 1,828 ms |
| `/answers/payment-system/` | 2,060 → 1,812 ms |
| `/dsa/heap/` | 1,668 → 1,520 ms |

All 64 screenshots are pixel-identical to the baseline.

### 5. Self-host fonts, without preload

- **Correction to the first draft:** trimming font weights saves nothing. Browsers
  only download the faces a page uses, and Mono 700 is used on every page type, not
  just the landing page. IBM Plex Sans is a single variable font file (40 KB) that
  covers all its weights.
- Self-hosting the 7 Latin files (with one shared variable Sans file) and adding
  `<link rel="preload">` for Sans made LCP **about 300 ms worse**, because the
  preload competes with HTML and CSS on a thin connection.
- Self-hosting **without** preload beat the baseline on every page: LCP 30–150 ms
  sooner, full load 0–210 ms sooner. Screenshots are identical (8 of 8 repeat runs).
- The real gain is probably larger, since the test does not model the extra
  connection setup to `fonts.googleapis.com` and `fonts.gstatic.com`.

### 6. WebP for content screenshots

| Asset | Today | WebP |
|---|---|---|
| `cassandra-2…png` | 907 KB | 66 KB |
| `cassandra-1…png` | 526 KB | 70 KB |
| `Qhm__K-jUKko…svg` (PNG wrapped in SVG) | 1,488 KB | 213 KB |
| All 6 PNG-in-SVG files | 5.3 MB | 0.78 MB |
| All content PNGs over 100 KB | 2.0 MB | 0.33 MB |

PSNR is 39.9–43 dB, and a 1:1 visual check of the worst case (Cassandra seat map,
39.9 dB) shows no visible difference. These images are lazy-loaded below the fold, so
LCP does not change. The saving is data for readers who scroll. Converting the
embedded PNG to WebP inside the same SVG wrapper keeps any vector text on top.

### 7. Diagrams as lazy `<img>`: a trade-off

What the first draft got right: first-view bytes drop sharply on diagram-heavy pages
(Core Concepts HTML 224 KB → 23 KB). Core Concepts full load on slow 3G goes from
7.5 s to 4.5 s, and LCP from 2.1 s to 1.9 s.

What it missed:
- **Total bytes for a full read go up.** Inline, all of a page's diagrams compress
  together and share their repeated style blocks. As separate files each pays its own
  way: Core Concepts 224 → 284 KB (35 files), Caching 128 → 242 KB (48 files),
  WhatsApp 125 → 179 KB.
- **No gain on typical pages.** The median page's LCP did not change.
- **Repeat views only stay cheap once fix #1 lands.** Today every image would be
  re-checked on every visit.

Verified to work: WebKit renders all diagram types (flowchart, sequence, state, ER,
mindmap) correctly from an `<img>`, including the HTML labels inside
`foreignObject`, so the Safari risk in the first draft did not materialize. The
"Open full size" dialog opens, zooms and closes. One bug to fix if this ships: an SVG
`<img>` reports `naturalWidth` 300, so `figures.js` opens large diagrams at its
800 px minimum. It should read the `width` attribute instead. Rounding the `height`
attribute shifts the image by 1 px, which is invisible but avoidable.

Recommendation: do #1 and #3 first, then reconsider. If it is still wanted, a hybrid
(inline the first one or two diagrams, lazy-load the rest) on pages with more than
about 10 diagrams keeps the first-view win where it matters.

### Everything combined

Fixes 2–7 applied together, measured with the font variant that still had the
preload, so these numbers slightly understate the recommended set. Fix #1 is not
included, because it only affects repeat visits.

| Page | Slow 3G load, today → all fixes |
|---|---|
| `/` | 30.6 s → 3.9 s |
| `/notes/core-concepts/` | 7.5 s → 3.6 s |
| `/answers/payment-system/` | 4.7 s → 3.7 s |
| Median page (`/breakdowns/metrics-monitoring/`) | 4.2 s → 3.6 s |

## Corrections to the first draft

| First draft said | Testing showed |
|---|---|
| Weight 700 is only needed on the landing page, so trim weights | Mono 700 is used everywhere, and browsers already skip unused weights. Trimming saves nothing. |
| `portfolio.js`, `vault.js` and `progress.js` get a stale one-year cache | Production applies no cache headers at all. The real staleness risk is the joined `Cache-Control` that appears once `_headers` works (fix #1). |
| Lazy diagram images: whole site 5.8 MB → 2.7 MB | True for first-view HTML, but a full read downloads 27–90% more. |
| Safari may not render HTML labels in an SVG `<img>` | WebKit renders them correctly. |

## Candidate feature removals (still need your call)

| Feature | Weight | Notes |
|---|---|---|
| Packet Runner game on `/vault/` | `game.js` 6.5 KB + markup | Small. Removing it does not move any measured number. |
| "Read diagram labels" lists | 583 KB raw across the site | Keep. They are the text version of each diagram, and matter more if #7 ships. |
| Step-by-step walkthrough player | 4 figures, `figures.js` 7.9 KB | Interactive. Not a measurable cost. |
| Landing-page typing cartoon | 44 KB as WebP | Fix #2 makes it cheap. No need to remove it. |

None of the features is what makes pages slow. The weight comes from caching that
doesn't work, one oversized image, verbose diagram data and render-blocking CSS and
fonts.
