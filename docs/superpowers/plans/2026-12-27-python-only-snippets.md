# Python-only explanation code Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every explanation snippet under `LLD/` is Python, and the build fails if JavaScript comes back.

**Architecture:** The gate comes first and fails on the seven existing blocks. The two articles are then converted until it passes. The written rule is updated last.

**Tech Stack:** Markdown under `LLD/`, `tools/check-python.py` (Python 3, standard library only).

**Spec:** `docs/superpowers/specs/2026-12-27-python-only-snippets-design.md`

## Global Constraints

- Never edit `site/`. Change the markdown and rebuild.
- Every ` ```python ` block must parse under `ast.parse`.
- A converted block shows the same thing as the block it replaces: same endpoint path, same steps, same comments where they still apply.
- Client snippets use the host `https://api.example.com` (WebSocket: `ws://api.example.com/socket`, as today).
- Libraries: `requests`, FastAPI `StreamingResponse`, `websockets`, `aiortc`.
- No prose changes beyond the sentence that introduces a converted block.
- SQL, Lua, shell, HTTP, JSON, YAML, Rust and C++ blocks are not touched.
- All eight gates in `CLAUDE.md` pass before the work is called done.

## Review Focus

- A converted snippet that parses but would not run (a wrong method name, a coroutine called without `await`). Each is run in a scratch environment before commit.
- `requests` yields bytes from `iter_lines()` when the response has no charset, as `text/event-stream` often has none. The SSE clients compare against `b"data: "`.
- The gate's fence pattern must match a tag with trailing text (` ```javascript title="x" `) and an indented fence, and must not match prose that mentions the word javascript.
- A fence tagged `js` inside a ` ```` ` four-backtick block that quotes markdown is still reported. None exists today; this is accepted.
- An introducing sentence that still says the snippet runs in the browser.

---

### Task 1: The gate reports JavaScript blocks

**Files:**
- Modify: `tools/check-python.py`

**Interfaces:**
- Produces: `python3 tools/check-python.py` prints one line per offending fence, `<path>:<line>: <tag> block: explanation code under LLD/ and DSA/ is Python`, then the existing summary line followed by `, <n> JavaScript`, and exits 1 when `n > 0`.

- [ ] **Step 1:** Add `FOREIGN = re.compile(r'^[ \t]*```+[ \t]*(javascript|js|jsx|typescript|ts|tsx|node|mjs)\b', re.M | re.I)` and report each match with its line number, in the same loop that reads each file.
- [ ] **Step 2:** Run `python3 tools/check-python.py`. Expected: seven lines naming `Real-TimeUpdates.md` (five) and `OnlineAuction.md` (two), exit 1.

### Task 2: Convert `Real-TimeUpdates.md`

**Files:**
- Modify: `LLD/SystemDesign/Patterns/Real-TimeUpdates.md` (blocks at lines 168, 212, 276, 346, 436)

- [ ] **Step 1:** Simple polling: `requests.get` then `time.sleep(2)` in a loop.
- [ ] **Step 2:** Long polling: a `while True` loop around `requests.get(..., timeout=60)`, with `time.sleep(1)` after a `requests.RequestException`.
- [ ] **Step 3:** SSE: a client that reads `iter_lines()` of a streamed response, and a FastAPI server that yields `data: <json>\n\n` from a queue and removes its listener in `finally`. Add to the introducing sentence that the snippet is a Python client reading the same stream.
- [ ] **Step 4:** WebSockets: a `websockets` client that reconnects by iterating `connect(uri)`, and a `websockets.serve` server on port 8080.
- [ ] **Step 5:** WebRTC: `aiortc.RTCPeerConnection`, tracks from `MediaPlayer`, `createOffer`, `setLocalDescription`, then the offer sent to the signalling server.
- [ ] **Step 6:** Run each client against its server in the scratch environment (polling and long polling against a small local endpoint). Expected: each client prints the updates the server sent.

### Task 3: Convert `OnlineAuction.md`

**Files:**
- Modify: `LLD/SystemDesign/ProblemBreakdowns/OnlineAuction.md` (blocks at lines 397 and 435)

- [ ] **Step 1:** Long poll for the maximum bid: a loop around `requests.get(f"{API}/api/auctions/{auction_id}/max-bid", timeout=30)` that calls `update_ui(response.json()["maxBid"])` when `response.ok`.
- [ ] **Step 2:** SSE client for `/api/auctions/{auction_id}/bid-stream`, reading `data:` lines as in Task 2.
- [ ] **Step 3:** Run `python3 tools/check-python.py`. Expected: no JavaScript lines, exit 0, `python blocks: 73 valid, 0 invalid, 0 JavaScript`.

### Task 4: The written rule

**Files:**
- Modify: `CLAUDE.md` (the "Server-side code under `LLD/` is Python" bullet)
- Modify: `ARCHITECTURE.md` (line 655, the same rule)
- Modify: `.claude/skills/onboard-doc/SKILL.md` (section 5 "Code blocks" and the checklist line "browser JS and Lua left alone")

- [ ] **Step 1:** State in each: explanation code under `LLD/` is Python, including client examples, written as a Python client of the same endpoint. Redis scripts stay `lua`, SQL stays `sql`, config stays in its own format. The build fails on a JavaScript or TypeScript block.
- [ ] **Step 2:** Put a ` ```javascript ` block into one article, run the gate, confirm exit 1 with that file and line, and remove it.
- [ ] **Step 3:** Run the eight gates. Commit.
