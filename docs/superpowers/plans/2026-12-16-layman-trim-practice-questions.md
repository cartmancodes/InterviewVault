# Shorter Layman Explanations and Practice Question Banks — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every system-design page gets a short, one-analogy Layman's Explanation with one diagram, and every content page gets an interview-focused, validated Practice Questions bank.

**Architecture:** Pure markdown edits to `LLD/**`, batched by collection. Each batch: one implementer edits its pages and self-checks with two scratch scripts, then an independent validator re-checks every Q&A against the page and interview relevance, fixing what it finds. The controller commits each validated batch; a final whole-branch review, the six CI gates, and a PR close it out.

**Tech Stack:** Markdown, mermaid (rendered by the site's headless-Chrome build), Node scripts in `tools/`.

**Spec:** `docs/superpowers/specs/2026-12-16-layman-trim-practice-questions-design.md`

## Global Constraints

- Layman section: one analogy, 50–140 words of prose, exactly one ```` ```mermaid ```` block, no other code blocks, no `###` subsections.
- Diagram: ≤ 8 nodes, `flowchart LR` or `TD`, each node pairs the everyday thing with the real term (`A["Pantry<br/>(database)"]`), house palette, no `;` in any label, quote every label with punctuation.
- Bank heading is exactly `## 🧪 Practice Questions`, directly before the page's `Related…` H2, or last if none.
- Bank intro is exactly: `> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.`
- Question cards: `<details>` / `<summary><strong>Qn · Mid|Senior|Staff</strong> · question</summary>` / blank line / answer / blank line / `</details>`; Q numbers run 1..n across 2–4 `### <emoji> Group` headings.
- Bank size by the page's line count on master: < 300 → 8–10; 300–700 → 12–15; > 700 → 18–22. All three levels present, roughly 30/40/30.
- Do not touch the page body outside these two sections, hand-written `📋 Table of Contents` blocks, `content/challenges/`, `DSA/**`, or `site/`.
- No new links. Python/JS/Lua code is not added to answers (prose and short inline `code` only).

## Review Focus

1. **Answer contradicts the page body** (e.g. bank says cache-aside, page designs write-through) → validator compares every answer with the body and fixes the answer, or flags the page.
2. **Technically wrong "well-known" facts** (Kafka ordering, Redis persistence, Cassandra consistency levels, CAP framing) → validator checks each claim it can't trace to the page.
3. **Trivia or definition-only questions** → validator replaces them with trade-off/scenario questions an interviewer actually asks for that topic.
4. **Mermaid label punctuation** (`(`, `[`, `:`, `;`, `/`) → `render-check.mjs` on every edited file, then the real `render-diagrams.mjs` gate.
5. **Lost heading contracts**: a bank placed inside `Insider Tips`/`Key Takeaways`/`Expected Depth by Level`, or a layman rewrite that deletes a following heading → `check-pages.mjs` placement rule, plus `git diff --stat` sanity check and `check-site.mjs`.

## Shared tooling (already written, scratchpad, not committed)

- `node /private/tmp/claude-501/s/502736489568/scratchpad/tools/check-pages.mjs <files…>` — run from repo root; enforces every structural constraint above. Pages in its built-in `NO_BANK` list are checked for layman only. Exit 0 = pass.
- `node /private/tmp/claude-501/s/502736489568/scratchpad/tools/render-check.mjs <files…>` — renders each mermaid block with the site's mermaid + theme, writes nothing. Exit 0 = pass.

## Task template (applies to Tasks 1–15)

**Implementer steps**

- [ ] **Step 1: Read each page in full** (body first, then the current layman section).
- [ ] **Step 2: Rewrite the layman section** to the constraints: keep the page's best existing analogy (do not invent a new one if a good one exists), bold each real term beside its everyday counterpart, end with the one diagram. Anything removed that matters for interviews and is missing from the body becomes a practice question.
- [ ] **Step 3: Write the bank** from the page's own content. Ask what interviewers ask about this topic: "why X over Y", "what happens when Z fails / spikes", "how would you estimate…", "walk me through…", plus at most two definition warm-ups. Answers 2–6 sentences, lead with the answer, name the trade-off, bold the key term. Every number must come from the page.
- [ ] **Step 4: Run** `check-pages.mjs` and `render-check.mjs` on the task's files. Expected: `all structural checks passed` and `… 0 failed`.
- [ ] **Step 5: Report** per page: question count, level mix, any place where the page body itself looks wrong (do not edit the body).

**Validator steps (fresh agent)**

- [ ] **Step 6: For every question:** is it answerable from the page, is the answer correct, is it a question likely in a real interview for this topic? Fix wrong answers in place; replace weak questions; keep counts in range.
- [ ] **Step 7: For every layman section:** would a non-engineer follow it in one read, does the diagram match the analogy?
- [ ] **Step 8: Re-run both scripts.** Expected: pass. Report fixes made and any body errors found.

**Controller step**

- [ ] **Step 9: Commit** the task's files: `git add <files> && git commit -m "<Collection>: shorten layman explanations and add practice questions"`.

## Tasks

| # | Collection | Files (all under `LLD/`) |
|---|---|---|
| 1 | Deep Notes A | `CoreConcepts/Caching.md`, `CoreConcepts/ConsistentHashing.md`, `CoreConcepts/CoreConcepts.md` |
| 2 | Deep Notes B | `CoreConcepts/DataIndexing.md`, `CoreConcepts/DataModelling.md`, `CoreConcepts/DistributedLocking.md` |
| 3 | Deep Notes C | `CoreConcepts/Networking.md`, `CoreConcepts/Redis.md`, `CoreConcepts/Sharding.md` |
| 4 | Concepts | all 9 of `SystemDesign/CoreConcepts/*.md` |
| 5 | Deep Dives A | `SystemDesign/DeepDives/` ApiGateway, Cassandra, DataStructuresForBigData, Dynamodb, Elasticsearch, Flink |
| 6 | Deep Dives B | `SystemDesign/DeepDives/` Kafka (**layman only**, keep its bank), Postgresql, ProximitySearch, Redis, TimeSeriesDatabases, VectorDatabases, Zookeeper |
| 7 | In a Hurry | all 8 of `SystemDesign/InaHurry/*.md` (Introduction, VoteForWhatWeBreakDownNext, BreakdownsOfPopularSystemDesignQuestions, HowToPrepareForSystemDesignInterviews are **layman only**) |
| 8 | Patterns | all 7 of `SystemDesign/Patterns/*.md` (not `QuickReference/`) |
| 9 | In the Wild | all 8 of `SystemDesign/IntheWild/*.md` |
| 10 | Breakdowns A | `SystemDesign/ProblemBreakdowns/` AdClickAggregator … GoogleDocs (first 10 alphabetically) |
| 11 | Breakdowns B | Instagram … PaymentSystem (next 10) |
| 12 | Breakdowns C | PriceTrackingService … YoutubeTopK (last 10) |
| 13 | Answers A | `questions/` Design Ad Click Aggregator … Design Google Docs (first 9 alphabetically) |
| 14 | Answers B | Design Instagram … Design Price Tracking Service (next 9) |
| 15 | Answers C | Design Robinhood … Design YouTube Top K (last 9) |

Tasks touch disjoint files, so implementers may run in parallel; the controller serialises git.

### Task 16: Whole-branch review, gates, PR

- [ ] **Step 1:** `check-pages.mjs` over all 112 pages; `render-check.mjs` over all of them. Expected: pass.
- [ ] **Step 2:** Fresh reviewer (superpowers:requesting-code-review) samples the diff across collections for correctness, duplication between `questions/` and `ProblemBreakdowns/` banks, and tone.
- [ ] **Step 3:** Run the six gates from CLAUDE.md. Expected: all exit 0.
- [ ] **Step 4:** `git status --porcelain` empty; push branch; `gh pr create` with summary, counts, and the list of body errors validators flagged.
