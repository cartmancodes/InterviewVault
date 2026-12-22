# Practice Question Review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every practice bank under `LLD/**` is verified against authoritative interview-prep material, opens with a Fundamentals group that tests the basics, and ends with verified Sources.

**Architecture:** Markdown-only edits inside each page's `## 🧪 Practice Questions` section. Work is batched by collection with each problem's Breakdown and Interview Answer page in the same batch. Per batch: one reviewer researches and edits, then a fresh validator checks the batch's diff. The controller runs the structure check, the link check and the six gates, and does all git work.

**Tech Stack:** Markdown, Node check scripts, `curl` for fetching sources.

**Spec:** `docs/superpowers/specs/2026-12-22-practice-question-review-design.md`

## Global Constraints

- Edit only between `## 🧪 Practice Questions` and the next `## ` heading. Everything before and after must stay byte-identical to `master`.
- Do not touch `site/`, `content/challenges/`, `DSA/**`, `docs/**`, `tools/**`. Do not run `git add`, `git commit`, `git checkout`, `git stash` or `git restore`.
- Heading, intro line and position of the bank stay as they are.
- Group order: `### 🧱 Fundamentals` (optional suffix after a colon) first, existing topic groups, `### 🪤 Spot the Mistake` (Deep Notes, Concepts, Deep Dives, Patterns only), `### 📖 Sources` last.
- Card shape: `<details>`, `<summary><strong>Qn · Mid|Senior|Staff</strong> · question</summary>`, blank line, answer, blank line, `</details>`. Spot the Mistake cards use `<summary><strong>Mn</strong> · "claim in quotes"</summary>`.
- Inside a `<summary>` line markdown does not render: use `<code>…</code>` and `<strong>…</strong>`, never backticks or `**`.
- `Q1…Qn` continuous across all groups, `M1…Mm` separately. All three levels present. Fundamentals cards are tagged `Mid`.
- Fundamentals size: 4–6 for Deep Notes, Concepts, Deep Dives, Patterns, In a Hurry; 3–4 for Problem Breakdowns, Interview Answers, In the Wild. Spot the Mistake: 3–5 cards.
- Total Q count by the page's line count on master: < 300 → 11–16; 300–700 → 13–22; > 700 → 16–30. Kafka is exempt from all size rules.
- No code fences inside a bank. No links inside a bank except `https://` links under Sources.
- Sources: 2–5 bullets, `- Publisher or author, [Title](https://…). What it covers.` Every URL was fetched with HTTP 200 in this pass and read. No Hello Interview credit anywhere.
- Numbers in answers come from the page or from a source that was read. No invented figures.
- Voice: match the existing banks. Short plain sentences, answer first, key term in bold, no em dashes.

## Review Focus

1. **A source that does not support the answer, or was never fetched** → validator opens at least two Sources per page and confirms; controller runs `check-links.sh` on every page.
2. **A "corrected" answer that is now wrong, or right but silently contradicting the page** → validator re-derives every changed answer; the page error is reported for the errata file.
3. **Fundamentals that are glossary trivia, or that are not basics at all** → validator asks of each card: would a newcomer need this to follow the rest of the bank, and does the answer say why the thing exists?
4. **Breakdown and Interview Answer banks for one problem repeating each other verbatim** → validator diffs the two Fundamentals groups in each pair.
5. **Edits leaking outside the bank, or broken card markup that renders as one collapsed block** → `check-banks.mjs` compares the page outside the bank with master and parses every card.

## Shared tooling (scratchpad, not committed)

- `node /private/tmp/claude-501/s/945024498243/scratchpad/tools/check-banks.mjs <files…>` from the repo root. Enforces every structural constraint above. Passing output ends with `all structural checks passed`.
- `bash /private/tmp/claude-501/s/945024498243/scratchpad/tools/check-links.sh <files…>` from the repo root. Fetches every Sources URL. Passing output has only `200` lines.

## Task template (Tasks 1–22)

**Reviewer steps**

- [ ] **Step 1: Read** the spec, this plan's Global Constraints, and the Kafka bank (`LLD/SystemDesign/DeepDives/Kafka.md`, from `## 🧪 Practice Questions`) as the shape to match.
- [ ] **Step 2: Per page, read the whole page**, then `grep` its filename in `docs/superpowers/specs/2026-12-16-body-errata-found-during-validation.md` to learn which body claims are known to be wrong.
- [ ] **Step 3: Research the topic.** Decide what a strong candidate is expected to know: the official documentation, the original paper or the company's engineering post, and the standard interview texts (Designing Data-Intensive Applications, the System Design Interview volumes, well-regarded engineering newsletters). Fetch the primary source for anything numeric, version-dependent or disputed (defaults, limits, guarantees). Use web search if you have it, and `curl -sL -m 25 -A "Mozilla/5.0" <url>` to read pages. Keep the list of URLs you fetched and read. Do not put the repository's or owner's name in any query.
- [ ] **Step 4: Audit every existing card.** Is the answer correct and current? Is the question phrased as an interviewer would ask it? Does the answer lead with the answer, give the mechanism and name the trade-off? Fix in place. Delete or replace trivia and duplicates.
- [ ] **Step 5: Write the Fundamentals group** as the spec defines it. Move an existing warm-up into it when it is really a basics question.
- [ ] **Step 6: Add up to 4 gap questions** that the best material treats as standard for the topic and the bank lacks.
- [ ] **Step 7: Write Spot the Mistake** where the collection takes one: real misconceptions, each answer saying what is wrong and what is true.
- [ ] **Step 8: Write Sources** from the URLs you actually read.
- [ ] **Step 9: Renumber, then run** `check-banks.mjs` on the task's files. Expected: `all structural checks passed`. Fix and re-run until it passes.
- [ ] **Step 10: Report** per page: cards corrected (question number and what was wrong), cards added, final counts, and any page-body error found (file, line, what is wrong, what is true).

**Validator steps (fresh agent)**

- [ ] **Step 11: Read** the spec and Global Constraints, then `git diff master -- <task files>`.
- [ ] **Step 12: For every added or changed card:** re-derive the answer and confirm it is correct, fetching a primary source when unsure. Confirm it agrees with the page, or that the disagreement is reported. Apply Review Focus items 2–4. Fix in place.
- [ ] **Step 13: For every page:** open at least two Sources and confirm they say what the bank says. Replace any that do not.
- [ ] **Step 14: Run** `check-banks.mjs` and `check-links.sh` on the task's files. Expected: both pass.
- [ ] **Step 15: Report** fixes made, and any page-body error found.

**Controller step**

- [ ] **Step 16:** Re-run both scripts, then `git add <task files> && git commit -m "<Collection>: review practice questions, add fundamentals and sources"`.

## Tasks

All paths are under `LLD/`. Tasks touch disjoint files and may run in parallel.

| # | Collection | Files |
|---|---|---|
| 1 | Deep Notes A | `CoreConcepts/` Caching, ConsistentHashing, CoreConcepts |
| 2 | Deep Notes B | `CoreConcepts/` DataIndexing, DataModelling, DistributedLocking |
| 3 | Deep Notes C | `CoreConcepts/` Networking, Redis, Sharding |
| 4 | Concepts A | `SystemDesign/CoreConcepts/` ApiDesign, Caching, CapTheorem, ConsistentHashing, DataModeling |
| 5 | Concepts B | `SystemDesign/CoreConcepts/` DatabaseIndexing, NetworkingEssentials, NumbersToKnow, Sharding |
| 6 | Deep Dives A | `SystemDesign/DeepDives/` ApiGateway, Cassandra, DataStructuresForBigData, Dynamodb |
| 7 | Deep Dives B | `SystemDesign/DeepDives/` Elasticsearch, Flink, Kafka, Postgresql |
| 8 | Deep Dives C | `SystemDesign/DeepDives/` ProximitySearch, Redis, TimeSeriesDatabases, VectorDatabases, Zookeeper |
| 9 | In a Hurry + Patterns A | `SystemDesign/InaHurry/` CommonPatterns, CoreConcepts, DeliveryFramework, KeyTechnologies; `SystemDesign/Patterns/` DealingWithContention, HandlingLargeBlobs |
| 10 | Patterns B | `SystemDesign/Patterns/` ManagingLongRunningTasks, Multi-StepProcesses, Real-TimeUpdates, ScalingReads, ScalingWrites |
| 11 | In the Wild A | `SystemDesign/IntheWild/` HowDiscordMovedTrillionsOfMessagesToScylladb, HowNetflixBuiltGenRecForLlmNativeRecommendation, HowShopifyMovedInventoryReservationsFromRedisToMysql, HowSlackPutKafkaInFrontOfItsRedisJobQueue |
| 12 | In the Wild B | `SystemDesign/IntheWild/` HowWeBuiltTheFirmwideLlmGateway, HowWeRanSparkOnKubernetes, TwoTierCacheWithVersionedKeys, WhyOurEksPodsKeptGettingOomKilled |
| 13 | Problems A | AdClickAggregator, Bitly, DistributedCache |
| 14 | Problems B | RateLimiter (`Design Distributed Rate Limiter`), Dropbox, FbLiveComments |
| 15 | Problems C | FbPostSearch, FbNewsFeed (`Design Facebook News Feed`), GoogleDocs |
| 16 | Problems D | Instagram, JobScheduler, Leetcode |
| 17 | Problems E | LocalDeliveryService, MetricsMonitoring, NewsAggregator |
| 18 | Problems F | OnlineAuction, PaymentSystem, PriceTrackingService |
| 19 | Problems G | Robinhood, Strava, Ticketmaster |
| 20 | Problems H | Tinder, Uber, WebCrawler |
| 21 | Problems I | Whatsapp, Yelp, Chatgpt (Breakdown only) |
| 22 | Problems J | YoutubeTopK, Youtube, OnlineChess (Breakdown only) |

For Tasks 13–22 each name means two files: `SystemDesign/ProblemBreakdowns/<Name>.md` and `questions/Design <Name>.md`.

Task 7 note: Kafka already has the full shape. Audit its cards and sources, and leave its structure and size alone.

### Task 23: Errata, whole-branch review, gates

- [ ] **Step 1:** Collect the page-body errors reported in Tasks 1–22 into `docs/superpowers/specs/2026-12-22-body-errata-found-during-question-review.md`, skipping any already in the 2026-12-16 file.
- [ ] **Step 2:** `check-banks.mjs` and `check-links.sh` over all 108 pages. Expected: both pass.
- [ ] **Step 3:** Fresh reviewer (superpowers:requesting-code-review) samples the branch diff across collections for correctness, basics quality and tone.
- [ ] **Step 4:** Run the six gates from `CLAUDE.md`. Expected: all exit 0.
- [ ] **Step 5:** `git status --porcelain` empty.
