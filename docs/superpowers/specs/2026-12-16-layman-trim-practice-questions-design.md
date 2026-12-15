# Shorter Layman Explanations and Practice Question Banks — Design

**Date:** 2026-12-16
**Status:** Approved (owner set the goal "implement the above" after the proposal below)

## Intent and the why

The owner reports two things: the `🧒 Layman's Explanation` sections are too long and
unclear, and pages with good question sections get more views (the Kafka deep dive's
45-question bank is the model). This pass makes the beginner layer short and visual,
and gives every content page an interview-focused question bank. The detailed body of
each page is not cut.

## Goals

1. Rewrite every Layman's Explanation (112 pages) to **one analogy, about 5–8 plain
   sentences (≤ ~130 words of prose), plus exactly one small mermaid diagram** that
   draws that analogy mapped onto the real system.
2. Add a `## 🧪 Practice Questions` section to every content page that lacks one, in
   the Kafka format, with questions an interviewer is likely to ask.
3. Validate every question and answer: answerable from the page, technically correct,
   and plausibly asked in a real system design interview.

## Non-goals

- Cutting or rewriting the page bodies (deep dives, designs, scaling journeys).
- DSA pages (`DSA/**`): their heading order is enforced by `tools/dsa-config.mjs`, they
  have no layman section, and they already end with a Recall Drill.
- Quick Reference pages and `LLD/SystemDesign/README.md` (no layman section, already terse).
- The empty stub `LLD/Design Whatsapp.md`.
- Interactive challenge JSON under `content/challenges/` — a separate feature.

## Anti-goals (would be a failure even if the build passes)

- Trivia questions ("what port does Redis use?") instead of the questions interviewers ask.
- Answers that contradict the page or are technically wrong.
- Invented numbers. Figures in answers must come from the page or be well-established.
- A layman section that is shorter but still jargon-heavy, or whose diagram restates
  jargon instead of the analogy.

## Constraints (from CLAUDE.md and the onboard-doc skill)

- Mermaid: no `;` in label text, quote labels with brackets/parentheses/punctuation,
  `<br/>` for line breaks, house palette (`#90EE90` solution, `#FFB6C1` problem,
  `#FFE4B5` intermediate, `#e1f5ff` datastore/cache, `#f3e5f5` external).
- No new links to files that don't exist; heading contracts (`## Key Takeaways`,
  `## Insider Tips…`, `### Functional Requirements`, `## Expected Depth by Level`,
  `## Deep Dives`) must keep working — the new section must not sit inside them.
- All six CI gates green; work committed.

## Approaches considered

1. **Every page at once, ~10 questions each** — fast, but thin banks on the deepest pages.
2. **Waves ordered by page views, Kafka-depth banks on the top pages** — the
   recommendation, but no per-page view data was available.
3. **Only the 28 `LLD/questions/` answer pages** — closest to real interview prompts,
   but leaves the concept pages, which also attract searches, without banks.

**Chosen:** a blend of 1 and 2 without view data — every eligible page in one pass,
with bank size scaled to page depth so the deep pages get Kafka-like coverage:

| Page length | Questions |
|---|---|
| < 300 lines | 8–10 |
| 300–700 lines | 12–15 |
| > 700 lines | 18–22 |

## The format

Placement: immediately **before** `## 📚 Related Concepts` (or the page's final
related-links section); at the end of the page if there is none.

```markdown
## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level
> tag shows who is usually expected to answer it.

### <emoji> <Topic group>

<details>
<summary><strong>Q1 · Mid</strong> · <question as an interviewer would phrase it></summary>

<answer: 2–6 sentences or a short list; bold the key term; mention the trade-off>

</details>
```

- 2–4 topic groups per page; numbering continues across groups (Q1…Qn).
- Level mix roughly 30% Mid, 40% Senior, 30% Staff.
- Question styles, in priority order: design trade-off ("why X over Y"), failure or
  scale scenario ("what happens when…"), estimation, explain-the-mechanism. Avoid
  definitions-only questions except one or two warm-ups.
- Answers come from the page's own content; they may add a well-established fact
  where the page is silent, but never contradict it. If the page itself is wrong, the
  answer is correct and the problem is reported, not silently patched.

Layman section format:

````markdown
## 🧒 Layman's Explanation

<one analogy, 5–8 short sentences, each jargon term introduced in bold next to its
everyday counterpart>

```mermaid
flowchart LR
  ... ≤ 8 nodes, analogy label + real term, e.g. A["Pantry<br/>(database)"]
```
````

Extra analogies, ASCII art and "where the analogy breaks" lists are removed from the
layman section. Any of those points that matters for interviews and is not already
covered in the body becomes a practice question instead.

## Process

Batched by collection, one implementer per batch, then an independent validator per
batch that checks every Q&A for correctness, grounding and interview relevance and
fixes or flags problems. A final whole-branch review, the six gates, then one PR.

## Left to the builder

Topic-group names, exact question wording, diagram shape per page.
