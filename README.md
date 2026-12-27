# InterviewVault

A system-design and DSA study vault: 127 worked documents, 636 diagrams, written to be
read the week before an interview and re-read the morning of.

The markdown is the source of truth. `site/` is a static build of it — a browsable
library that deploys to Cloudflare Pages.

---

## The library

| Collection | Docs | What it is |
|---|---|---|
| [In a Hurry](LLD/SystemDesign/InaHurry/) | 8 | The orientation: delivery framework, key technologies, how to prepare. |
| [Deep Notes](LLD/CoreConcepts/) | 9 | Long-form handwritten notes on the fundamentals. |
| [Core Concepts](LLD/SystemDesign/CoreConcepts/) | 9 | Caching, sharding, indexing, CAP, networking, API design. |
| [Patterns](LLD/SystemDesign/Patterns/) | 7 | Scaling reads/writes, contention, real-time, blobs, long-running work. |
| [Quick Reference](LLD/SystemDesign/Patterns/QuickReference/) | 7 | Condensed cheat-sheets, one per pattern. |
| [Deep Dives](LLD/SystemDesign/DeepDives/) | 13 | One technology at a time — Kafka, Cassandra, Redis, Flink, and friends. |
| [Problem Breakdowns](LLD/SystemDesign/ProblemBreakdowns/) | 30 | Full worked designs for the questions asked by name. |
| [In the Wild](LLD/SystemDesign/IntheWild/) | 8 | How real companies solved it, and what they traded away. |
| [Interview Answers](LLD/questions/) | 28 | My own answers: requirements → deep dives → scaling journey → depth by level. |
| [Data Structures](DSA/) | 8 | The algorithm notes behind the coding rounds. |

Every document carries a table of contents, a plain-language explanation, worked
diagrams, key takeaways, and cross-links to related material.

---

## DSA chapter contract

The eight [`DSA/`](DSA/) notes form an ordered interview track. Each chapter follows the
same problem-solving path: `At a Glance`, `Interview Method`, `How It Works`, `Reusable
C++ Template`, `Worked Problems`, `Failure Modes`, `Recall Drill`, and `Related Topics`.
The fixed study metadata lives in [`tools/dsa-config.mjs`](tools/dsa-config.mjs).

Ordinary `cpp` fences are compiled as C++17 by `tools/check-dsa.mjs`. The original
notebook snippets are preserved verbatim in `cpp legacy` fences and are intentionally
not compiled because some depend on platform types, contest macros, or unfinished code.
Run a focused check with `node tools/check-dsa.mjs DSA/BFS.md`, or omit the path to
validate the whole collection.

---

## The site

```bash
cd tools
npm install                  # once
node render-diagrams.mjs     # mermaid -> SVG (content-hashed, cached)
node build-site.mjs          # markdown -> site/

cd ../site && python3 -m http.server 8899    # preview at localhost:8899
```

Diagrams are pre-rendered to SVG at build time, so pages ship with **no client-side
JavaScript for rendering** — they load instantly and work without JS. The only scripts
are progressive enhancements: the portfolio terminal, the home-page search filter and
Packet Runner mini-game, a table-of-contents highlighter, and the practice sidecar.

The landing page pairs an animated Cartman scene with a portfolio terminal, using
the vault's sky-blue and yellow accents. Dark mode is the landing-page default;
the header toggle restores the original light palette and remembers the choice.
The vault itself keeps its light theme. Click a section or type
a command; Tab completes commands and the arrow keys browse command history. Motion
and instant-text preferences are stored locally, and all portfolio sections remain
readable without JavaScript. Its markup lives in `tools/template/portfolio.html`;
the build injects career/project data and current vault counts.

On phones, use **Explore portfolio** to jump to the terminal. Section buttons and
command shortcuts have larger touch targets, and the output scrolls above the input.

`site/` is **not committed** — GitHub Actions builds it on every push and deploys to
Cloudflare Pages. Deployment and one-time secret setup are documented in
**[DEPLOY.md](DEPLOY.md)**.

### CI gates

Every push and pull request runs the same eight checks you can run locally:

```bash
node tools/check-dsa.mjs        # DSA structure, links and non-legacy C++17 samples
python3 tools/check-python.py    # every ```python block parses, and none is JavaScript
node tools/check-motion.mjs      # every looping landing-page animation can be paused
node --test tools/sandbox.test.mjs   # sandbox models, build helpers, registry and budgets
cd tools && node render-diagrams.mjs   # every mermaid block renders
node build-site.mjs && cd ..
node tools/check-site.mjs        # no broken links, missing assets or dead anchors
node --test tools/sandbox-browser.test.mjs   # the sandbox loader and all four scenes in headless Chrome
node tools/check-sandbox.mjs     # every built sandbox loads, works and is really drawn
```

A failure in any of them fails the build, so a broken diagram or a dangling cross-link
cannot reach the published site.

### Practice sidecar

The 28 interview-answer docs and all nine Deep Notes carry a client-side practice layer;
five technology deep dives carry it too. The sidecar beside each article has tier-scoped
checkpoints (Mid / Senior / Staff+), six mechanics, XP and a streak. Progress is one JSON
blob in `localStorage` — no account, no backend, nothing leaves the browser. The
[vault map](site/progress/) shows coverage across interview answers and Deep Notes.

Challenge content comes from two places:

| Source | Mechanics | Coverage |
|---|---|---|
| Extracted from the markdown at build time | requirements triage, win conditions | 28 answer docs, plus eligible authored docs |
| Hand-authored in [`content/challenges/`](content/challenges/) | tradeoff duel, capacity ladder, architecture builder, spot the bottleneck | 42 docs (28 answers + 9 Deep Notes + 5 deep dives) |

Triage comes straight from each doc's own `In scope` / `Out of scope` lists, and win
conditions from its Insider Tips. Answer and deep-dive challenge filenames use the doc
slug. Deep Notes use `content/challenges/notes-<slug>.json` so overlapping slugs such as
Redis keep independent questions and progress. Authored checkpoints override extracted
ones with the same id.

The build machinery is documented in **[ARCHITECTURE.md](ARCHITECTURE.md)**.

### How the build works

| File | Job |
|---|---|
| [tools/render-diagrams.mjs](tools/render-diagrams.mjs) | Extracts every mermaid block, renders it through headless Chrome, writes `site/assets/diagrams/<hash>.svg`. Re-runs only for new diagrams. |
| [tools/build-site.mjs](tools/build-site.mjs) | Walks the collections, converts markdown to HTML, rewrites internal links and image paths, injects the rendered diagrams, and emits the pages, index and sitemap. |
| [tools/gen-challenges.mjs](tools/gen-challenges.mjs) | Extracts requirements triage and win conditions from each answer doc, merges the hand-authored JSON, and emits the checkpoint set the sidecar runs. |
| [tools/template/](tools/template/) | The design system and client code: `site.css`, `vault.js` (sidecar + mechanics), `progress.js` (vault map), `game.js` (Packet Runner), the home-page filter, the TOC highlighter, favicon, and Cloudflare `_headers` / `_redirects`. |

Adding a document is just adding a markdown file to one of the collection folders and
rebuilding — it appears in the library, the section nav, and the sitemap automatically.

### Writing diagrams that render

Mermaid is stricter than it looks. Two rules cover almost every failure:

- **No `;` inside label or message text** — use a comma.
- **Quote any label containing brackets or parentheses**: `A["Write WAL (log): 1 I/O"]`.

Validate before committing:

```bash
cd tools && node render-diagrams.mjs     # reports any block that fails to parse
```
