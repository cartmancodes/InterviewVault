# Practice Question Review: Best-Material Alignment and Basics Coverage — Design

**Date:** 2026-12-22
**Status:** Owner set the goal ("review the questions and answers and update them as per
best material available for interview preparation as well as assessing basics of a
concept or topic") and asked for no check-ins. Every choice below that the goal does not
state is the builder's call and is marked as such.

## Intent and the why

The 2026-12-16 pass gave 107 pages a practice bank written from the page itself, and it
deliberately kept definition questions to "one or two warm-ups". Two gaps follow from
that:

1. **Answers were only checked against the page**, and the pages have known errors
   (`2026-12-16-body-errata-found-during-validation.md`). The bar now is the best
   material a candidate would study: official documentation, the original papers, the
   engineering posts that describe the real systems, and the standard interview texts.
2. **Nothing checks the basics.** A reader can open "why optimistic locking over a
   queue here?" without the bank ever having asked what optimistic locking is. The
   Kafka bank, which the owner named as the model, opens with a Fundamentals group and
   ends with Spot the Mistake and Sources. No other bank has any of the three.

## Goals

1. Every existing question and answer in all 108 banks is re-read against authoritative
   material and corrected where it is wrong, outdated, vague, or merely repeats the page.
2. Every bank opens with a `### 🧱 Fundamentals` group that tests whether the reader
   understands the basics the rest of the bank assumes.
3. Canonical interview questions for the topic that the bank misses are added.
4. Concept and technology banks gain a `### 🪤 Spot the Mistake` group of common
   misconceptions.
5. Every bank ends with `### 📖 Sources`: links that were fetched and read, and that
   support the answers.

## Non-goals

- Page bodies and Layman's Explanations. Body errors found are appended to the errata
  file, not fixed (builder's call: the goal names questions and answers only).
- `content/challenges/*.json` (the interactive sidecar) and `DSA/**` Recall Drills, whose
  structure `tools/dsa-config.mjs` enforces (builder's call, same reason).
- Quick Reference pages, which have no bank.

## Anti-goals

- A Fundamentals group made of trivia ("what port does Redis use?") or of glossary
  definitions with no "why". Basics means the mechanism and the reason it exists.
- A source that was not fetched, does not load, or does not say what the answer says.
- Credits to Hello Interview. The owner removed those in `ee2959b`.
- An answer changed to match a source while now contradicting the page silently. If the
  page is wrong, the answer is right and the page goes into the errata file.
- Invented numbers.

## Approaches considered

1. **Audit only**: fix wrong answers, add nothing. Cheapest, but leaves the basics gap
   the goal names.
2. **Regenerate every bank from the best material.** Throws away 1,557 validated
   answers and the page grounding that makes the banks useful beside their page.
3. **Review in place, then extend to the Kafka shape** (chosen, builder's call): keep
   each bank, verify and repair it, then add Fundamentals, gap questions, Spot the
   Mistake and Sources. It keeps what was already validated and is the only option that
   covers both halves of the goal.

## The format

The bank keeps its heading, its intro line and its position on the page. Inside it:

```markdown
### 🧱 Fundamentals            <- always first; may carry a suffix, e.g. "Fundamentals: Start From the Log"
### <emoji> <existing topic groups, kept>
### 🪤 Spot the Mistake         <- concept and technology pages only
### 📖 Sources                  <- always last
```

**Fundamentals.** Tagged `Mid`. It covers, for a concept or technology page: what the
thing is and the problem it exists to solve, its core mechanism, its key vocabulary used
correctly, and the first "what happens when" a beginner should be able to reason
through. For a problem page (Breakdowns, Interview Answers, In the Wild): the building
blocks that design rests on (for Yelp: what a geospatial index is, what an inverted
index is, what optimistic locking does). An existing warm-up question that is really a
basics question moves into this group instead of being duplicated.

| Collection | Fundamentals | Spot the Mistake |
|---|---|---|
| Deep Notes, Concepts, Deep Dives, Patterns, In a Hurry | 4–6 | 3–5 (Deep Notes, Concepts, Deep Dives, Patterns), none for In a Hurry |
| Problem Breakdowns, Interview Answers, In the Wild | 3–4 | none |

**Existing questions.** Kept unless wrong, trivial or duplicated. Each answer leads with
the answer, gives the mechanism, names the trade-off, and where an interviewer would
push further, says what the follow-up is. 2–6 sentences or a short list.

**Gap questions.** Up to 4 per bank, placed in the fitting group: the questions the best
material treats as standard for the topic and the bank lacks.

**Spot the Mistake.** Kafka's shape: a one-line lead-in, then `<details>` cards whose
summary is `<strong>M1</strong> · "the wrong claim in quotes"` and whose body says what
is wrong and what is true. Claims are real misconceptions (outdated defaults,
over-simplified rules), not strawmen.

**Sources.** 2–5 bullets, `- Publisher or author, [Title](https://…). What it covers.`
Priority: official docs, original papers, the company's own engineering post, then
well-regarded explainers. Each URL was retrieved with HTTP 200 during the pass and read.

**Numbering and levels.** `Q1…Qn` continuous across groups, `M1…Mm` separately. Tags
stay `Mid`, `Senior`, `Staff`, all three present.

**Bank size after the pass** (line count of the page on master; Kafka is exempt):

| Page length | Questions (Q only) |
|---|---|
| < 300 lines | 11–16 |
| 300–700 lines | 13–22 |
| > 700 lines | 16–30 |

**Paired pages.** Each problem has a Breakdown page and an Interview Answer page. One
reviewer handles both, so their Fundamentals groups test the same building blocks from
different angles instead of repeating each other word for word.

## Constraints

Unchanged from the 2026-12-16 spec: no code fences inside a bank, no links inside a bank
except the `https` links under Sources, mermaid and heading contracts untouched, all six
CI gates green, work committed.

## Process

Batched by collection, problem pages paired. One reviewer per batch does the research
and the edit. A fresh validator then reads only that batch's diff and checks every new
or changed answer and every source. Deterministic checks run on top: a structure script
(format, numbering, sizes, body untouched outside the bank), a link check that fetches
every Sources URL, and the six gates.

## Left to the builder

Group suffixes, which gap questions to add, which misconceptions to use, which sources.
