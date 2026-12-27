# Python-only explanation code under `LLD/`

Approved by the owner on 2026-12-27.

## Intent

Every code snippet that explains an idea under `LLD/` is Python. The vault already
writes server-side code in Python; the owner wants the client-side examples in Python
too, so a reader meets one language throughout.

## What exists today

- Seven `javascript` blocks, 130 lines, in two articles:
  - `LLD/SystemDesign/Patterns/Real-TimeUpdates.md`: simple polling, long polling,
    Server-Sent Events (client and a Node.js/Express server), WebSockets (client and a
    Node.js `ws` server), and WebRTC.
  - `LLD/SystemDesign/ProblemBreakdowns/OnlineAuction.md`: a long-polling client and an
    SSE client.
- No untagged block contains JavaScript.
- `CLAUDE.md`, `ARCHITECTURE.md` and the onboard-doc skill say that browser code stays
  `javascript`. This design reverses that rule.

## Goals

1. Each of the seven blocks becomes a ` ```python ` block that shows the same thing: the
   same endpoint, the same steps, the same comments where they still apply.
2. A client block is a Python program acting as the client of the same endpoint. It is
   not Python pretending to run in a browser.
3. The two Node.js server halves become Python servers.
4. A sentence that introduces a block as browser code still reads true next to Python.
5. The build fails if a JavaScript or TypeScript block appears under `LLD/` or `DSA/`.
6. The written rule matches: `CLAUDE.md`, `ARCHITECTURE.md` and the onboard-doc skill.

## Non-goals

- SQL, Lua, shell, HTTP, JSON, YAML and other config blocks stay in their own language.
- The Rust block in `HowDiscordMovedTrillionsOfMessagesToScylladb.md` stays.
- `DSA/` stays C++.
- The site's own client scripts under `tools/template/` are not explanation code.
- No prose is rewritten beyond the sentences that introduce the seven blocks.

## Anti-goals

- A snippet that would not run. Each converted snippet is run in a scratch environment
  before it is committed: clients against the converted servers where both exist.
- Prose that now contradicts its code, such as "the browser's `EventSource`" above a
  Python client with no further word.

## Approaches

1. **Convert every block to a Python client or server, and enforce it in the build.**
   Chosen. It is what the owner asked for, and a Python client of the same endpoint
   shows the protocol as well as the browser code did.
2. **Convert only the two Node.js server halves.** This is what the old rule already
   required. It leaves five browser snippets in JavaScript, so it does not meet the
   request.
3. **Keep the JavaScript and add Python beside it.** Two versions of every snippet to
   keep in step, and JavaScript still in the vault.

## Decisions

- **Libraries** (my call): `requests` for polling, long polling and reading an SSE
  stream; FastAPI's `StreamingResponse` for the SSE server; `websockets` for the
  WebSocket client and server; `aiortc` for WebRTC, because its `RTCPeerConnection`
  mirrors the browser's.
- **URLs** (my call): the browser snippets use paths such as `/api/updates`. A Python
  client needs a full address, so the snippets use `https://api.example.com`, the host
  the WebSocket snippet already names.
- **Enforcement** (approved): `tools/check-python.py` fails on any fence tagged
  `javascript`, `js`, `jsx`, `typescript`, `ts`, `tsx`, `node` or `mjs` under `LLD/` or
  `DSA/`, and names the file and line.
- **Rule text** (approved): explanation code under `LLD/` is Python, including client
  examples. Redis scripts stay `lua`, SQL stays `sql`, config stays in its own format.

## Verification

- `python3 tools/check-python.py` parses every Python block and finds no JavaScript.
- The check fails when a `javascript` block is put back (tried once by hand).
- All eight gates pass.
