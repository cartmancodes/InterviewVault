# 💬 Design FB Live Comments

> **Pattern**: Real-time Broadcast / Fanout
> **Difficulty**: Medium

> **Summary**: FB Live Comments is the chat plane floating over a live video — a read-heavy, fanout-shaped workload where one comment writer spawns tens of thousands of reads, all wanting their comment within ~200 ms. The hard parts are massive write fan-out on a single hot stream, real-time push to millions of viewers, and graceful degradation when a mega-stream's firehose exceeds what any human (or socket) can absorb. The mature design pushes with SSE, brokers comments through Redis Pub/Sub (Kafka on the write path), samples aggressively above a velocity threshold, and offloads mega-streams to CDN snapshots — accepting per-stream partial ordering as the correct, scalable target.

## 📋 Table of Contents

1. [Understanding the Problem](#understanding-the-problem)
   - [Functional Requirements](#functional-requirements)
   - [Non-Functional Requirements](#non-functional-requirements)
2. [Layman's Explanation](#laymans-explanation)
3. [Core Entities](#core-entities)
4. [API Design](#api-design)
5. [High-Level Design](#high-level-design)
6. [Deep Dives](#deep-dives)
   - [1. Push vs Pull: Picking the Transport](#1-push-vs-pull-picking-the-transport)
   - [2. Horizontal Scaling of Realtime Servers](#2-horizontal-scaling-of-realtime-servers)
   - [3. Handling Mega-Streams](#3-handling-mega-streams)
   - [4. Reconnection, Catch-Up, and Ordering](#4-reconnection-catch-up-and-ordering)
   - [5. Choice of Pub/Sub Broker](#5-choice-of-pubsub-broker)
   - [6. Connection-Tier Cost and WebSocket Server Architecture](#6-connection-tier-cost-and-websocket-server-architecture)
   - [7. Backpressure and Slow Subscribers](#7-backpressure-and-slow-subscribers)
   - [8. Thundering Herd on Stream Start and Reconnect](#8-thundering-herd-on-stream-start-and-reconnect)
7. [Scaling Journey: 0 to Infinity](#scaling-journey-0-to-infinity)
8. [Insider Tips and Tricks](#insider-tips-and-tricks)
9. [Expected Depth by Level](#expected-depth-by-level)
10. [Related Concepts](#related-concepts)

---

## 🎯 Understanding the Problem

Facebook Live Comments is the stream of chat that floats over a live video while the broadcast is in flight. The broadcast itself (video encode/transcode/delivery) is out of scope; we only design the comment plane. The hard part is that this is a **read-heavy, fanout-shaped** workload: one writer spawns tens or hundreds of thousands of reads, all of which want their comment within ~200 ms.

### Functional Requirements

**In scope:**
- A viewer can post a comment on a specific live video.
- All concurrent viewers of that live video see new comments in near-real-time.
- A viewer joining mid-stream can load historical comments posted before they arrived.

**Explicitly out of scope:**
- Threaded replies to comments.
- Reactions / likes / emoji taps on a comment.
- Moderation, spam filtering, profanity masking.
- Authoring of the live video itself (ingest, transcode, playback).

### Non-Functional Requirements

- **Scale**: millions of concurrent live videos, thousands of comments per second on a single popular stream, tens of millions of simultaneous viewers in aggregate.
- **Latency**: end-to-end comment delivery under ~200 ms on typical networks; this is the human threshold where interaction still feels "live." Mega-streams may degrade to 1–2 s (documented below).
- **Availability over consistency**: dropping the rare comment is acceptable; freezing the chat is not. Eventual ordering is fine.
- **Durability of history**: comments should be persisted so late joiners can backfill.
- **Fan-out asymmetry**: reads dominate writes by several orders of magnitude; the design should optimize for the broadcast path.

---

## 🧒 Layman's Explanation

Picture a live concert with a giant **LED wall** behind the band. Fans text messages and the wall scrolls them in near real time. A comment from five seconds ago is stale, so speed matters more than keeping every message. Messages go into a **guest book** (the comments database) so latecomers can read earlier ones. A **loudspeaker** (pub/sub with SSE) sends each new message to everyone watching. When the crowd gets huge, a **producer** (sampling) shows only a slice, because no one can read a million messages a second.

```mermaid
flowchart LR
    A["Fan texts a message<br/>(POST comment)"] --> B["Guest book<br/>(DynamoDB, durable)"]
    B --> C["Loudspeaker<br/>(pub/sub broker)"]
    C --> D["Wall operators<br/>(realtime SSE servers)"]
    D --> E["Viewers' screens<br/>(SSE clients)"]
    D -.->|"huge crowd"| F["Producer shows a slice<br/>(sampling or CDN snapshot)"]
    F -.-> E
    style A fill:#EAF5FD
    style B fill:#EAF5FD
    style C fill:#FFF6C9
    style D fill:#DDF3EC
    style E fill:#EAF5FD
    style F fill:#EDE8FA
```

---

## 🔑 Core Entities

| Entity | Fields | Notes |
|---|---|---|
| **User** | `userId`, `displayName` | Reused from auth; identity attached via JWT, never trusted from the body. |
| **LiveVideo** | `liveVideoId`, `broadcasterId`, `startedAt`, `status` | Owned by the Live Video team; we only reference the id. |
| **Comment** | `commentId` (monotonic / snowflake), `liveVideoId`, `userId`, `message`, `createdAt`, `eventId` | `eventId` is the monotonic counter used for SSE `Last-Event-ID` resumption. |

A `Viewer` is not a first-class DB entity; it is a live SSE/WebSocket session tracked in memory on a realtime server.

---

## 🔌 API Design

**Post a comment**
```
POST /v1/live/{liveVideoId}/comments
Authorization: Bearer <jwt>
Content-Type: application/json

{ "message": "Let's goooo" }
```
The server derives `userId` from the JWT to prevent spoofing. Returns the created `Comment` with its assigned `commentId`.

**Backfill historical comments (cursor-paginated)**
```
GET /v1/live/{liveVideoId}/comments?cursor={commentId}&limit=50&order=desc
```
Cursor over `commentId` (not offset) so inserts during scroll do not shift pages.

**Subscribe to live comments (push channel)**
```
GET /v1/live/{liveVideoId}/stream
Accept: text/event-stream
Last-Event-ID: <eventId>   // optional, set by browser on auto-reconnect
```
Response is an SSE stream where each event carries a `Comment` JSON payload and an `id:` header equal to `eventId`.

---

## 🏗️ High-Level Design

```mermaid
graph TB
    subgraph Clients
        CMT[Commenter]
        VW[Viewers<br/>SSE subscribers]
    end

    GW[API Gateway]
    CS[Comment Service<br/>write + publish]

    subgraph Stores
        DDB[(Comments DB<br/>DynamoDB<br/>PK=liveVideoId SK=commentId)]
        BROKER[[Pub/Sub Broker<br/>channel per liveVideoId]]
    end

    RT[Realtime Fanout Servers<br/>hold open SSE connections]

    CMT -->|POST /comments| GW
    GW --> CS
    CS -->|1. write append-only| DDB
    CS -->|2. publish after write| BROKER
    BROKER -->|3. deliver to subscribers| RT
    RT -.->|4. push SSE events| VW
    VW -->|late joiner: GET /comments backfill| GW

    style DDB fill:#EAF5FD
    style BROKER fill:#FFF6C9
    style CS fill:#DDF3EC
    style RT fill:#DDF3EC
```

1. Commenter POSTs. The Comment Service writes to DynamoDB (or a similar KV/NoSQL store; the schema is `PK=liveVideoId, SK=commentId`).
2. After the write succeeds, the service publishes the comment onto a broker channel keyed by `liveVideoId`.
3. Realtime Fanout Servers that have subscribers for that `liveVideoId` receive the event and push it down the open SSE connections to the viewers.
4. A late-joining viewer first calls `GET /comments` to backfill, then opens the SSE stream to receive new events.

Why DynamoDB: the access pattern is `by liveVideoId, ordered by time`, writes are append-only, and we want elastic horizontal scale without relational joins.

---

## 🔬 Deep Dives

### 1. Push vs Pull: Picking the Transport

**Problem.** Viewers need sub-200 ms delivery. Pull-based polling either wastes bandwidth (most polls return empty) or cannot hit the latency target (you would have to poll every ~50 ms, generating 500 M requests/hour for 1 M viewers).

**Solution.** Push. Two real options:

- **WebSockets**: full-duplex, persistent TCP-ish channel. Overkill here because the workload is asymmetric—one rare POST, continuous downstream events. Every viewer would hold a bidirectional socket they barely use upstream. WebSocket also requires an HTTP upgrade handshake, is not always handled correctly by corporate proxies, and does not have a standardized reconnection protocol (you must implement that yourself).
- **Server-Sent Events (SSE)**: one-way server-to-client over plain HTTP/2, with a standardized `Last-Event-ID` reconnection protocol baked into browsers. Matches the read-heavy shape exactly, passes through most HTTP infra, and costs roughly half the per-connection bookkeeping of WebSockets. Auto-reconnect is handled by the browser with no application code required.

Comments are still *posted* with a plain POST (one request, done), so we do not need the upstream half of a WebSocket. **Pick SSE** for the viewer stream.

**Concrete tradeoff table:**

| Dimension | SSE | WebSocket |
|---|---|---|
| Direction | Server → client only | Bidirectional |
| Protocol overhead | HTTP/2 stream (no upgrade) | Upgrade handshake required |
| Proxy compatibility | Works everywhere | Some proxies break WS upgrades |
| Reconnection | Built into browser spec | Must implement manually |
| Right for this problem | Yes | No — comments only flow one way |

The end-to-end path — a plain POST to write, an SSE stream to receive — looks like this:

```mermaid
sequenceDiagram
    participant C as Commenter
    participant GW as API Gateway
    participant CS as Comment Service
    participant DB as Comments DB
    participant B as Pub/Sub Broker
    participant RT as Realtime Server
    participant V as Viewer (SSE)

    V->>RT: GET /stream (Accept: text/event-stream)
    Note over V,RT: connection held open (one-way)
    C->>GW: POST /comments { message }
    GW->>CS: forward (userId from JWT)
    CS->>DB: write comment (append-only)
    DB-->>CS: commentId + eventId
    CS->>B: publish on channel live:{liveVideoId}
    CS-->>C: 201 Created (Comment)
    B->>RT: deliver event
    RT-->>V: SSE event (id: eventId, Comment JSON)
```

> ⚠️ **SSE infra gotchas.** Some proxies buffer chunked responses — disable with `X-Accel-Buffering: no` on NGINX. Browsers cap ~6 SSE connections per origin over HTTP/1.1; use HTTP/2 so multiplexing removes that cap.

### 2. Horizontal Scaling of Realtime Servers

**Problem.** A single process cannot hold 10 M open sockets. We must shard viewers across many Realtime Servers. But if two viewers of the same `liveVideoId` land on different servers, each server must somehow receive that video's comments.

**Solution (viewer co-location + partitioned pub/sub).**
- Layer-7 load balancer (Envoy / NGINX) routes `/stream` connections by **consistent hash on `liveVideoId`**, so viewers of the same stream cluster on the same (small) set of servers.
- Broker channels are partitioned by `hash(liveVideoId) % N`. Each Realtime Server subscribes only to the partitions containing videos it currently has viewers for.
- As videos go viral and break a single server, the server sheds by asking the LB to spill new connections for that `liveVideoId` to a sibling in the hash ring.

**Why consistent hashing specifically:** a naive modulo assignment would require remapping all connections whenever a server is added or removed. Consistent hashing remaps only `1/N` of streams on a topology change, which is essential for rolling deploys without mass disconnects.

**Alternative: Dispatcher Service.** Invert the model—keep a central dispatcher that maintains a `liveVideoId -> [serverId...]` map (stored in Zookeeper/etcd). The Comment Service POSTs new comments to the dispatcher, which pushes them only to servers that actually need them. Saves broker bandwidth but adds a coordination component that must stay hot during viral spikes. Worth it at hyperscale; premature at Stage 3.

**Failure mode to call out:** if the consistent-hash ring reassigns a stream during a viral surge, all viewers of that stream disconnect and reconnect simultaneously. This is the thundering herd problem (covered in Deep Dive 8). Mitigate by keeping the hot stream on its current server and adding new servers only for *new* connections.

### 3. Handling Mega-Streams

**Problem.** At 10 000 comments/sec (1 M viewers at 1% engagement), pushing every comment to every viewer is both useless (humans cannot read a comment that is on screen for <1 ms) and technically catastrophic: 10 000 events × 1 M connections = 10 B push operations per second. The fanout cost is O(comments × viewers), which is unsustainable at scale.

**Solution (tiered delivery).**
1. **Sampling.** When comment velocity exceeds a threshold (say 200/sec), switch to representative sampling: pick a bounded N per second, biasing toward comments from followed accounts, verified users, or the broadcaster. This is not a performance shortcut—it is a product decision. YouTube Live shows roughly 1–2% of comments on popular streams. The UI still feels alive without the firehose. Random sampling with a small bias toward highly-reacted comments is sufficient.
2. **CDN snapshots.** For the truly massive streams, maintain a ring buffer of the last ~200 comments per `liveVideoId` in Redis. A worker flushes a snapshot JSON to the CDN every 1 s. Viewers on mega-streams poll `GET /cdn/live/{id}/snapshot` instead of holding an SSE connection. Trades 1–2 s of latency for near-zero origin cost and arbitrary read scale.
3. **Mode switching.** Clients are told by the server which mode to use (`"mode": "sse"` vs `"mode": "cdn-poll"`). Use hysteresis—do not flap modes on every second—switch up at 500 viewers/sec and back only when sustained below 200 viewers/sec for 30 s.

```mermaid
stateDiagram-v2
    [*] --> SSE
    SSE: SSE (full firehose)
    SampledSSE: Sampled-SSE (bias verified/followed)
    CDNPoll: CDN-Poll (snapshot every 1s)

    SSE --> SampledSSE: velocity > 200 comments/sec
    SampledSSE --> CDNPoll: > 500 viewers/sec
    CDNPoll --> SampledSSE: sustained < 200 viewers/sec for 30s
    SampledSSE --> SSE: sustained < 200 comments/sec
    note right of CDNPoll
        hysteresis: do not flap
        trades 1-2s latency for
        near-zero origin cost
    end note
```
4. **Slow mode (write-path rate limiting).** Allow the broadcaster to enable "slow mode": a per-user rate limiter keyed by `(userId, streamId)` with a configurable TTL (e.g., 30 seconds) stored in Redis. A user who posted within the TTL window gets a 429 response. This reduces write volume before it reaches the broker at all. Critically, slow mode must be enforced at write time—not by dropping comments after they are already published.

**Numbers to anchor the argument:** a 1 M-viewer stream at 1% engagement produces 10 K comments/sec. At 100 bytes per comment, that is 1 MB/sec of comment data. Fanned out to 1 M viewers, that is 1 TB/sec of egress—clearly impossible without sampling or CDN offload.

### 4. Reconnection, Catch-Up, and Ordering

**Problem.** Mobile clients background, networks blip, and viewers scrub. We must not drop comments or show duplicates. Additionally, with comments arriving from millions of clients across multiple regions with variable network latency, total ordering (every viewer sees comments in the exact same sequence) is not achievable without a centralized sequencer—which becomes a single point of failure and a bottleneck.

**Solution.**
- Every comment carries a monotonic `eventId` emitted as the SSE `id:` field. On disconnect the browser reconnects with `Last-Event-ID: N`; the server replays events `> N` from the broker's recent backlog (a Redis `LRANGE live:{id}:recent 0 200`) and resumes. Storing the replay buffer in Redis (rather than per-server memory) means reconnects that land on a different server still get correct catch-up.
- Clients also persist the last seen `commentId` locally. On cold open they hit `GET /comments?since=<id>&limit=100` to bridge the gap before opening SSE.
- Cap replay at the last ~5 minutes; beyond that, just show "live" and skip the deluge.
- **Deduplication** on the client: keep a small set of recently-seen `commentId`s (a fixed-size ring buffer or a bloom filter for memory efficiency) and drop duplicates where HTTP backfill and SSE overlap.
- **Ordering guarantee:** per-stream partial ordering is the correct target. Comments from the same Kafka partition (keyed by `streamId`) are ordered. Across partitions or across regions, ordering is best-effort. Two viewers may see slightly different comment sequences. This is a deliberate, correct tradeoff—not a bug. Advertising total ordering would require a centralized sequencer that cannot scale.

The reconnect path bridges the cold-open backfill and the live SSE resume without dropping or duplicating comments:

```mermaid
sequenceDiagram
    participant V as Viewer (client)
    participant RT as Realtime Server
    participant DB as Comments DB
    participant R as Redis recent backlog

    Note over V: network blips / app backgrounds
    V->>DB: GET /comments?since=lastCommentId&limit=100
    DB-->>V: gap-bridging history
    V->>RT: reconnect GET /stream (Last-Event-ID: N)
    RT->>R: LRANGE live:{id}:recent 0 200
    R-->>RT: events with eventId > N
    RT-->>V: replay missed events (id: > N)
    Note over V: dedup via recently-seen ring buffer / bloom filter
    RT-->>V: resume live SSE stream
```

### 5. Choice of Pub/Sub Broker

**Problem.** We need a broker that supports many short-lived channels (one per `liveVideoId`), dynamic subscription (viewers wander between streams), and fire-and-forget delivery (the database is already durable).

**Solution.**

**Redis Pub/Sub** is the right default: sub-ms latency, zero-cost channel creation, trivially handles subscribers coming and going, and fire-and-forget semantics match (comments are already persisted in DynamoDB before publish). The key question is not "Redis vs Kafka" but "which Redis topology."

**Why Kafka is wrong here:**
- Kafka topics are heavyweight (each topic/partition maps to files on disk). Creating one topic per `liveVideoId` would generate millions of topics.
- Dynamic subscription is awkward: consumers must seek to an offset, and short-lived subscriptions (a viewer watches for 10 minutes then leaves) leave consumer group state to clean up.
- Kafka excels at durable, ordered, replayable streams consumed by a small number of well-known consumer groups—not at ephemeral fan-out to millions of transient subscribers.

**Kafka does belong in the write path** as the event bus between the Comment Service and the Realtime fleet—one Kafka topic with `streamId` as the partition key gives you durability, replay for region-to-region replication, and ordered delivery within a stream. The Realtime Servers then use Redis Pub/Sub for the final hop to individual SSE connections.

```mermaid
graph LR
    CS[Comment Service] -->|partition key=streamId| K[[Kafka<br/>durable + ordered<br/>region replay]]
    K --> RT[Realtime Servers]
    RT -->|final hop| RP[(Redis Pub/Sub<br/>sub-ms, ephemeral<br/>channel per liveVideoId)]
    RP -.->|push| V[SSE connections]

    style K fill:#FFF6C9
    style RP fill:#EAF5FD
    style RT fill:#DDF3EC
```

**Scaling Redis Pub/Sub:**
- Shard by `hash(liveVideoId) % M`. Each Realtime Server connects only to the shards containing its streams.
- For cross-region delivery, run a regional Redis per datacenter. A replication worker (or a purpose-built broker like NATS JetStream) bridges regions with replay semantics.
- At hyperscale, NATS JetStream handles multi-region natively with subject-based routing and durable consumers—worth evaluating when Redis sharding becomes operationally expensive.

### 6. Connection-Tier Cost and WebSocket Server Architecture

**Problem.** At 1 M concurrent viewers, raw connection cost becomes the binding constraint before any application logic runs. This is the infrastructure reality that drives the separation of concerns in the Realtime tier.

**The math:**
- Each SSE/WebSocket connection consumes ~64 KB of kernel socket buffer (send + receive, default Linux `tcp_wmem` and `tcp_rmem`).
- 1 M connections × 64 KB = 64 GB RAM just for socket buffers, before any heap allocation, application state, or OS overhead.
- A single 256 GB server can hold ~3 M connections in theory; in practice, other memory pressure brings this closer to 1–1.5 M.

**Architecture implication:** dedicate a **connection tier** (stateless WebSocket/SSE servers whose sole job is holding connections and forwarding events) separate from **application servers** (Comment Service, auth, business logic). Connection servers are scaled purely on connection count; application servers are scaled on request rate. The two have very different scaling curves.

**Connection state:** kept in-memory on the connection server (which `liveVideoId` each socket is subscribed to). Comment delivery is pushed via internal pub/sub (Redis channel per `liveVideoId`). The connection server holds no business logic—it is a dumb multiplexer between Redis channels and open sockets.

**Why companies like Twitch use regional connection servers:** speed-of-light latency from a viewer in Tokyo to an origin in us-east-1 is ~150 ms one way—over the 200 ms budget before the first byte arrives. Regional connection servers at the network edge cut RTT to <20 ms for most viewers.

### 7. Backpressure and Slow Subscribers

**Problem.** If a WebSocket/SSE client consumes events slowly (slow network, CPU-bound browser tab), the server's send buffer fills. Without backpressure handling, the server accumulates unbounded in-memory queues for that client, eventually causing OOM.

**The failure mode:** a single slow client on a high-velocity stream (10 K comments/sec) buffers 10 K × 100 bytes = 1 MB/sec. After 60 seconds, that is 60 MB for one client. With thousands of slow clients on the same server, this OOMs the process.

**Solution:** comments are ephemeral—a viewer missing 10 comments during a network lag is acceptable. The correct policy is **drop, not block**:

1. **Bounded send channel:** each client connection has a bounded channel (e.g., 512 events deep). If the channel is full when a new event arrives, drop the oldest event (ring buffer semantics) or drop the new event.
2. **Close on overflow:** if the buffer exceeds a threshold for more than N seconds, close the connection with a specific close code (`4001: slow consumer`). The client reconnects, gets a catch-up replay, and resumes. This is better than silently accumulating lag.
3. **Never block the producer:** the goroutine/thread receiving from Redis Pub/Sub and fanning out to clients must never block waiting for a slow client's send to complete. Use non-blocking channel sends with immediate drop on full.

> ⚠️ **Producers must never be slowed by consumers.** The comment pipeline from write to delivery is a broadcast—if one viewer's network is slow, it should not delay delivery to all other viewers on the same server. Drop, don't block: comments are ephemeral, so a lagging client is dropped or closed, never allowed to back up the fanout.

### 8. Thundering Herd on Stream Start and Reconnect

**Problem.** Two distinct thundering herd scenarios arise:

1. **Stream start:** when a popular streamer goes live, millions of clients receive a push notification simultaneously and attempt connections within a narrow time window (seconds).
2. **Mass reconnect:** a brief server restart, deploy, or network partition drops all existing connections at once. All clients attempt to reconnect simultaneously.

Both produce a spike of connection attempts that can overwhelm the connection tier and the upstream services it depends on (auth, Redis, DynamoDB for backfill).

**Mitigations:**

- **Exponential backoff with jitter on client reconnect:** the standard fix. Without jitter, all clients back off to the same retry time and produce a second synchronized storm. Full jitter (`sleep(random() * min(cap, base * 2^attempt))`) desynchronizes retries. This is a client-side change but is the most impactful mitigation.
- **Connection admission control:** the connection tier enforces a maximum new-connections-per-second rate. Connections beyond the limit receive an HTTP 503 with a `Retry-After` header. Clients respect it and retry with backoff.
- **Pre-scaling for scheduled streams:** for streams with a known start time (a scheduled concert, a sports event), pre-scale the connection tier 10–15 minutes before the announced start. Autoscaling reacts to load; pre-scaling anticipates it. This requires integration with the Live Video scheduling system to emit a `stream.scheduled` event that triggers the scaling workflow.
- **Staggered connection acceptance:** during a mass reconnect, the newly-restarted server accepts connections in batches (e.g., 10 K new connections per second) rather than all-at-once. Combined with connection queuing, this smooths the reconnect spike into a ramp.
- **Graceful deploys:** avoid simultaneous connection drops by using rolling restarts with connection draining. The load balancer marks a server as draining; it stops accepting new connections while existing ones migrate (client reconnects naturally when the server eventually closes). No synchronized disconnect storm.

---

## 📈 Scaling Journey: 0 to Infinity

This is the original progression I would walk through if asked "how does this evolve?" The inflection points are real operational breakpoints, not arbitrary numbers.

```mermaid
graph LR
    S1["Stage 1<br/>0–100 viewers<br/>Monolith + Postgres<br/>2s polling"]
    S2["Stage 2<br/>100–1K<br/>Single Realtime Server<br/>in-process SSE + LRU"]
    S3["Stage 3<br/>1K–100K<br/>Redis Pub/Sub<br/>consistent-hash routing"]
    S4["Stage 4<br/>100K–1M<br/>Sharded Redis + CDN<br/>sampling + slow mode"]
    S5["Stage 5<br/>1M+<br/>Regional fleets<br/>hierarchical fanout tree"]

    S1 -->|"polling bottleneck @500 viewers"| S2
    S2 -->|"one process caps ~20-50K sockets"| S3
    S3 -->|"Redis egress + fanout CPU @100K"| S4
    S4 -->|"cross-region RTT > 200ms"| S5

    style S1 fill:#FCE5EA
    style S3 fill:#FFF6C9
    style S5 fill:#DDF3EC
```

### Stage 1: 0–100 Viewers per stream (MVP)

- **Goal.** Ship something that works end-to-end so broadcasters can try it.
- **Architecture.** Single monolith behind an ALB: one process handles `POST /comments` and serves a dumb `GET /comments?since=...` that clients poll every 2 seconds. Writes go to a single Postgres table `(live_video_id, comment_id, user_id, message, created_at)` with an index on `(live_video_id, comment_id)`.
- **What you skip.** No push channel, no pub/sub, no CDN, no sharding. Authentication is a stub JWT check.
- **Failure mode that pushes to next stage.** Once a broadcaster hits ~500 concurrent viewers, polling becomes the bottleneck: 500 × 0.5 QPS = 250 read QPS per stream, and latency feels chunky (avg 1 s behind). You are also doing a database scan per poll.

### Stage 2: 100–1,000 Viewers

- **Goal.** Remove polling; give viewers a true push feed; stop scanning the DB on every tick.
- **Architecture.** Introduce a single **Realtime Server** process. It holds an SSE connection per viewer in memory. When the Comment Service writes a comment, it makes an in-process call (still a monolith) to broadcast onto the matching in-memory channel. Add a read-through cache: the last 200 comments per live video live in a local LRU, so late joiners rarely touch Postgres.
- **What you skip.** No pub/sub broker yet—everything is in one process, so publishing is just a Go channel / Node event emitter. No sharding of Realtime Servers.
- **Failure mode that pushes to next stage.** A single process tops out around 20–50 K concurrent SSE connections (file descriptors, GC pressure, TCP memory). Before that, you also realize you cannot deploy without dropping every viewer, which is a product problem.

### Stage 3: 1K–100K Viewers

- **Goal.** Scale Realtime Servers horizontally without breaking the per-stream fanout.
- **Architecture.**
  - Split the monolith: **Comment Service** (writes) and a fleet of **Realtime Servers** (SSE).
  - Introduce **Redis Pub/Sub** as the broker. Channel name = `live:{liveVideoId}`.
  - Layer-7 LB routes `/stream/{liveVideoId}` by **consistent hash on `liveVideoId`** so same-video viewers cluster on the same Realtime Server(s). This minimizes the number of servers that need to subscribe to any given Redis channel.
  - Each Realtime Server subscribes lazily: on the first SSE connection for a `liveVideoId`, it `SUBSCRIBE live:{id}`; on the last disconnect, it unsubscribes.
  - Comments still land in Postgres (or migrate to DynamoDB here if write volume justifies it).
- **What you skip.** Still one Redis. No regional replication. No CDN fallback. Mega-stream handling is an aspiration, not yet implemented.
- **Failure mode that pushes to next stage.** At ~100 K viewers on one stream, two things break: (1) the handful of Realtime Servers holding that stream burn CPU fanning out thousands of events × tens of thousands of sockets; (2) Redis Pub/Sub on one node starts buckling on egress bandwidth, since each published comment is delivered N times across the subscriber fleet.

### Stage 4: 100K–1M Viewers

- **Goal.** Survive viral streams; make mega-stream fanout sublinear in viewer count.
- **Architecture.**
  - **Shard Redis** by `hash(liveVideoId) % M` across a cluster. Each Realtime Server connects only to the shards it needs.
  - Introduce a **CDN snapshot path**. A per-stream snapshotter writes a `snapshot.json` containing the last ~200 comments to S3/CloudFront every 1 second, keyed by `liveVideoId`. When a stream's comment velocity crosses a threshold, the server tells clients to switch from SSE to CDN polling. Fanout cost collapses to the CDN's free-lunch distribution.
  - **Sampling** kicks in on the server side: at >200 comments/sec on a stream, downsample the published events (bias toward verified / followed users) so the SSE path never gets blasted.
  - Replay buffer for reconnection moves from per-server memory to a per-stream Redis list (`LRANGE live:{id}:recent 0 200`), so `Last-Event-ID` recovery works across reconnects that land on a different server.
  - **Bounded send channels** and drop-on-overflow added to Realtime Servers to handle slow subscribers without OOM.
  - **Slow mode** rate limiting added to the write path: Redis key `slowmode:{userId}:{streamId}` with TTL, enforced in the Comment Service before writing to DynamoDB.
- **What you skip.** Still single-region. No hierarchical fanout. Client-side dedup is still the simple hash-set approach.
- **Failure mode that pushes to next stage.** Streams with global audiences push too much cross-region traffic through one region's Redis/Realtime fleet, and latency to distant viewers climbs above 200 ms just from speed-of-light RTT. Redis Pub/Sub, even sharded, starts to look thin when you need durable replay across minutes.

### Stage 5: 1M+ Viewers (Hyperscale)

- **Goal.** Twitch / Facebook Live scale: one stream with millions of concurrent viewers across the planet, no single-region bottleneck, graceful degradation.
- **Architecture.**
  - **Regional Realtime fleets** in every PoP. Viewers connect to the nearest edge.
  - **Hierarchical fanout tree.** The origin publishes once. A per-region aggregator subscribes on behalf of the region and re-publishes to that region's Realtime Servers. Fanout fan-out ratio becomes `O(regions) + O(servers_per_region)` instead of `O(total_servers)`. This is the same shape as multicast trees / CDN origin-edge.
  - **Dispatcher service** (Zookeeper/etcd-backed map) so the Comment Service knows which regions currently have viewers for a given `liveVideoId` and only ships events there.
  - **Broker split:** Redis Pub/Sub stays for the low-latency in-region hop; a durable broker (NATS JetStream or a tuned Kafka) handles region-to-region replication with replay. Kafka partition key is `streamId` to preserve intra-stream ordering across regions.
  - **Mode manager with hysteresis.** Per-stream controller watches velocity and viewer count, moves streams between `sse`, `sampled-sse`, and `cdn-poll` modes without flapping.
  - **Isolation / bulkheading.** A handful of mega-streams runs on a dedicated pool so one viral event cannot starve the long tail of small streams.
  - **Pre-scaling hooks.** Integration with the scheduling system emits `stream.scheduled` events to trigger Realtime fleet pre-scaling before the announced start time, eliminating the thundering herd at stream start.
  - **Observability.** Per-stream dashboards for publish QPS, fanout amplification factor, SSE connection count, p99 delivery latency, mode state, slow-subscriber drop rate, and reconnect storm detection.
- **What you skip.** Nothing structural—this is the target state. Ongoing work is tuning, cost reduction, and pushing more logic to the edge (for example, running the snapshotter on the CDN edge itself).
- **Failure mode.** From here, problems are operational, not architectural: broker hot-spotting on a single viral `liveVideoId`, slow-loris SSE clients eating connection slots, and multi-region consistency during broker failover.

---

## 💡 Insider Tips and Tricks

### You Must Sample Comments Above a Threshold — It's a UX Requirement
A stream with 1M concurrent viewers posting comments at even 1% engagement produces 10,000 comments per second. Rendering all of them is both technically and visually impossible. Production systems sample aggressively above a threshold — YouTube Live shows perhaps 1-2% of comments on popular streams. The sampling is random with slight bias toward highly-reacted comments. This is not a scaling shortcut; it's a product decision that happens to solve a scaling problem.

### SSE Is Sufficient for Comment Delivery — WebSocket Is Overkill
Server-Sent Events (SSE) is a one-way HTTP/2 stream from server to client. Comments only flow server→client; clients send new comments via a separate POST request. SSE is simpler to implement (works over standard HTTP, no upgrade handshake), proxies handle it correctly, and it auto-reconnects. WebSocket adds bidirectional complexity you don't need for comment delivery. Use WebSocket only if you need true bidirectional real-time communication (e.g., collaborative editing).

### "Slow Mode" Is a Rate Limiter on the Write Path, Not the Read Path
Slow mode (users can only comment every 30 seconds) reduces comment volume on the write side. This is a per-user rate limiter keyed by `(userId, streamId)` with a 30-second TTL in Redis. It does not affect comment fanout speed or read-path architecture. Implementing it on the read path (dropping comments from fast commenters before fanout) would be wrong — the comment is already written; the limit must be enforced at write time.

### Partition Comment Streams by Stream ID, Not by Viewer
The Kafka partition key for comment events must be `streamId`, not `viewerId`. All comments for one stream must be on the same partition to maintain intra-stream ordering. If partitioned by viewer, comments from different viewers for the same stream end up on different partitions with no relative ordering. One stream = one Kafka partition (or a consistent subset of partitions). Consumers (WebSocket pushers) subscribe by streamId.

### WebSocket Connection Cost at 1M Concurrent Viewers Is the Real Constraint
Each WebSocket connection consumes ~64KB of kernel memory (socket buffer). 1M connections = 64GB RAM just for socket buffers — this is the infrastructure cost before any application logic. You need a connection tier (dedicated WebSocket servers) separate from business logic servers. Connection state is kept in-memory on the WebSocket server; comment delivery is pushed via internal pub/sub (Redis pub/sub or Kafka consumer per server). This is why companies like Twitch use regional connection servers.

### Backpressure: Slow Subscribers Must Not Block Fast Producers
If a WebSocket client consumes comments slowly (slow network), the server's send buffer fills. Without backpressure handling, the server accumulates unbounded in-memory buffers. Production fix: drop comments for slow subscribers (comments are ephemeral — a viewer missing 10 comments during a lag is acceptable), or use a bounded channel and close the connection if the buffer exceeds a threshold. Never block the producer waiting for a slow consumer.

### Live Comments Are Ephemeral — Most Platforms Don't Durably Store All of Them
Durably storing every comment from a 1M-viewer stream at 10K comments/second generates 36M rows per hour. Most platforms store a small sample for replay and moderation, not the full stream. The common design: write to a Kafka topic (retained for 7 days for replay), sample 1% to a durable DB for moderation review, discard the rest after delivery. Viewers who reload the page see the last N sampled comments, not the full history.

### Thundering Herd on Stream Start / Reconnect
When a popular streamer goes live, millions of clients attempt WebSocket connections simultaneously. When a brief server restart happens, all existing connections drop and reconnect at once. Both cause a thundering herd. Mitigations: exponential backoff with jitter on client reconnect, connection admission control (queue new connections, don't accept all simultaneously), and pre-scaling WebSocket servers before a scheduled stream start.

### Total Comment Ordering Is Impossible at Scale — And That's Fine
With comments arriving from millions of clients across multiple regions with variable network latency, total ordering (every viewer sees comments in the exact same sequence) requires a centralized sequencer — a single SPOF that becomes the bottleneck. Production systems use per-stream partial ordering (comments from the same Kafka partition are ordered; across partitions, ordering is best-effort). Viewers accept that two viewers may see slightly different comment sequences. This is a deliberate, correct tradeoff.

---

## 🎓 Expected Depth by Level

| Area | Mid-Level | Senior | Staff+ |
|---|---|---|---|
| Clarifying requirements | Lists core FRs with prompting. Names 200 ms target when asked. | Drives FR/NFR exchange. Calls out read/write asymmetry unprompted. | Frames the whole problem as a fanout amplification problem up front and sets the scaling goalposts. |
| API design | Produces reasonable REST endpoints; uses offset pagination unless corrected. | Uses cursor pagination and derives `userId` from JWT without prompting. | Designs the SSE contract, `Last-Event-ID` semantics, and mode-switch signaling end-to-end. |
| Transport choice | Realizes polling is bad with a nudge. Proposes "websockets" as the generic answer. | Compares SSE vs WebSocket vs long-poll and picks SSE with reasoning about the asymmetric workload. | Argues SSE + HTTP/2, details proxy buffering pitfalls, and specifies per-connection resource budgets. |
| Horizontal scaling | Draws a load balancer and more servers. Needs hints that same-video viewers must co-locate. | Arrives at consistent-hash routing on `liveVideoId` and partitioned pub/sub independently. | Additionally discusses dispatcher pattern, Zookeeper-backed routing maps, and spill-over strategies during viral spikes. |
| Pub/sub choice | Says "Kafka" by default and is corrected. | Picks Redis Pub/Sub and justifies with dynamic subscription + fire-and-forget. | Discusses Redis sharding, cross-region brokering, and when to graduate parts of the system to NATS JetStream or equivalent. Correctly places Kafka on the write path (partition key = streamId) not the fan-out path. |
| Mega-streams | May not raise the problem without a prompt. | Raises the issue, proposes sampling or CDN snapshots, explores tradeoffs. | Designs the full tiered delivery with mode manager, hysteresis, bulkheading, per-stream isolation, and anchors sampling as a product decision not just a perf optimization. |
| Reconnection / ordering | Mentions "store last id and retry." | Uses `Last-Event-ID` natively and explains dedup across backfill and SSE. | Specifies replay window, server-side replay buffer location, client dedup data structures, and correctly articulates why total ordering is impossible and per-stream partial ordering is the right target. |
| Backpressure / slow subscribers | Does not raise the problem. | Raises the issue with prompting; proposes dropping or bounding buffers. | Specifies bounded channel semantics, drop-vs-close policy, and the invariant that producers must never block on slow consumers. |
| Thundering herd | Does not raise the problem. | Raises mass reconnect scenario; proposes backoff. | Covers both stream-start and mass-reconnect scenarios; specifies jitter formula, admission control, pre-scaling hooks, and graceful rolling deploys. |
| Connection cost | Does not quantify. | Estimates rough connection count. | Derives the 64 GB socket-buffer number, uses it to argue for a dedicated connection tier, and connects it to why regional PoP servers are necessary. |
| Time budget | 80% breadth, 20% depth. Usually stalls in the scaling deep dive. | 60% breadth, 40% depth. Leads the scaling discussion. | 40% breadth, 60% depth. Interviewer steers topics, not the design. |

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: What the Design Rests On

<details>
<summary><strong>Q1 · Mid</strong> · What does an SSE stream look like on the wire, and why does it pass through ordinary HTTP infrastructure?</summary>

It is one ordinary HTTP response with `Content-Type: text/event-stream` that the server never finishes. Each event is a few text lines, such as `id: 42` and `data: {...}`, ended by a blank line. An optional `retry:` line sets how long the browser waits before reconnecting. There is no protocol upgrade, so load balancers, TLS terminators and HTTP/2 all treat it as a normal request. The catches: some proxies buffer or time out quiet responses, so send a comment line about every 15 seconds as a heartbeat, and turn off proxy buffering.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · A realtime server restarts for 2 seconds. What happens to Redis Pub/Sub messages published meanwhile, and why is that acceptable here?</summary>

They are gone. Redis Pub/Sub is **at-most-once**: it delivers to whoever is subscribed at that instant and keeps no copy, so a subscriber that is down misses the message forever. If you need replay, Redis Streams persist messages and support at-least-once delivery. Here the loss is acceptable because the comment service writes each comment to the database before publishing. Viewers on the restarted server reconnect and fetch the gap from the database or the recent-comments buffer.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · A viewer loads 50 comments with offset 0, then 10 new comments arrive. What does offset 50 return, and how does a cursor fix it?</summary>

With newest-first ordering, the 10 new comments push everything down, so offset 50 returns 10 comments the viewer has already seen, then 40 new-to-them ones. Deletes cause the opposite, skipped comments. A **cursor** says "the 50 comments older than comment ID X", so the page is anchored to an item, not a position, and inserts above it change nothing. It is also cheaper, because the database seeks straight to the key instead of counting past every earlier row.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · A stream has 50,000 viewers spread over 10 realtime servers. How many messages does one comment create at each hop?</summary>

One database write and one publish. The broker then delivers it once to each subscribed realtime server, so 10 deliveries. Each server writes it to its own viewers' connections, 50,000 SSE writes in total. That last hop is the **fan-out**, and it grows with viewers no matter how you route. Co-locating a stream's viewers on fewer servers cuts the middle hop, but only sampling or a CDN snapshot cuts the last one.

</details>

### 📐 Requirements and Core Design

<details>
<summary><strong>Q5 · Mid</strong> · What are the requirements for live comments, and which trade-off do you state first?</summary>

Viewers post comments, all concurrent viewers see them in near real time (under about **200 ms**), and late joiners can backfill history. The workload is read-heavy and fan-out shaped: one write becomes tens or hundreds of thousands of reads. State **availability over consistency**: dropping a rare comment is acceptable, freezing the chat is not, and eventual ordering is fine. Comments are still persisted so history survives.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · Describe the end-to-end write and delivery path.</summary>

The commenter POSTs to the Comment Service, which writes to **DynamoDB** (`PK=liveVideoId`, `SK=commentId`, append-only) and only after that publishes to a broker channel for `liveVideoId`. Realtime servers subscribed to that channel push the event over open SSE connections. Publishing after the durable write means the broker can be fire-and-forget. Late joiners call `GET /comments` to backfill and then open the stream.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · Why DynamoDB for comments?</summary>

The access pattern is "by `liveVideoId`, ordered by time". Writes are append-only, and the store needs elastic horizontal scale without relational joins. The key schema matches the query directly, so there are no secondary lookups on the hot path. The catch is a hot stream: each DynamoDB partition serves at most 1,000 write units a second (one write of up to 1 KB each). Adaptive capacity can split a busy item collection by sort key, but not when writes follow an ever-increasing sort key, which is exactly what time-ordered comment IDs are. So a mega-stream with thousands of comments a second needs a bucketed key such as `liveVideoId#n`, with backfill reading the buckets in parallel and merging by `commentId`.

</details>

### 📡 Transport and Fan-Out

<details>
<summary><strong>Q8 · Senior</strong> · SSE or WebSockets for delivering comments?</summary>

**SSE.** The stream is one-way: comments are posted with a plain POST, and downstream events are continuous. SSE runs over plain HTTP/2 with no upgrade, passes proxies that break WebSocket upgrades, and gives automatic reconnect with `Last-Event-ID` built into browsers. WebSockets are full-duplex, which this problem does not need. Gotchas: disable proxy buffering (`X-Accel-Buffering: no` on NGINX) and use HTTP/2, because HTTP/1.1 browsers cap about 6 SSE connections per origin.

</details>

<details>
<summary><strong>Q9 · Mid</strong> · Why not poll?</summary>

Polling either wastes bandwidth with mostly empty responses or misses the latency target. Hitting sub-200 ms would mean polling about every 50 ms, which is 20 requests/sec per viewer, or **20M requests/sec** for 1M viewers, almost all returning nothing. Push sends one message per new comment instead.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · What is long polling, and when would you pick it over SSE?</summary>

With **long polling**, the server holds each request open until it has an event, answers, and the client immediately sends the next request. It works through any HTTP stack and needs no streaming support, so it is a good fallback where proxies break streams. The cost, per RFC 6202, is a full HTTP request and headers for every batch of events, and a worst case of over three network transits before an event arrives (response, new request, next response), though the average is close to one. Streaming such as SSE keeps one response open, so in theory every event takes one transit. Pick long polling only when streaming responses are unreliable.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · One process cannot hold 10M sockets. How do you shard the realtime tier?</summary>

Route `/stream` connections through an L7 load balancer using **consistent hashing on `liveVideoId`**, so viewers of one stream cluster on a small set of servers. Partition broker channels by `hash(liveVideoId) % N`, and each server subscribes only to partitions it has viewers for. Consistent hashing remaps only `1/N` of streams on topology change, which matters for rolling deploys. A hot stream spills only new connections to a sibling server. An alternative is a dispatcher service holding a `liveVideoId -> servers` map in etcd or Zookeeper, which is worth it at hyperscale but premature earlier.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · Redis Pub/Sub or Kafka for the fan-out hop?</summary>

**Redis Pub/Sub** for the final hop: sub-millisecond, free channel creation, easy dynamic subscription, and fire-and-forget fits because comments are already in DynamoDB. Kafka topics are heavyweight, since one per `liveVideoId` means millions of topics, and short-lived subscribers leave consumer state to clean up. Kafka does belong in the write path as the event bus, keyed by `streamId`, for durability, ordering within a stream and cross-region replay. Shard Redis by `hash(liveVideoId) % M`. On Redis Cluster 7.0 or later, sharded pub/sub (`SPUBLISH`/`SSUBSCRIBE`) does this natively and keeps each message inside one shard. Across regions, use regional Redis plus a replication worker or NATS JetStream.

</details>

### 🔥 Mega-Streams and Failure Handling

<details>
<summary><strong>Q13 · Staff</strong> · A stream has 1M viewers and 10K comments/sec. Why can you not fan out everything, and what do you do?</summary>

10K events times 1M connections is **10B pushes/sec**. By bytes, 100 bytes per comment is 1 MB/sec, and fanned out to 1M viewers that is about 1 TB/sec of egress. Nobody can read that either. Use tiered delivery: **sampling** above about 200 comments/sec, biased toward followed, verified or broadcaster comments. For the biggest streams, keep a ~200-comment ring buffer in Redis, flush a snapshot to the **CDN** every 1 second and let viewers poll it, trading 1-2 s of latency for near-zero origin cost. The server tells clients which mode to use, with hysteresis so modes do not flap.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · What is slow mode and where must it be enforced?</summary>

Slow mode is a per-user rate limit keyed by `(userId, streamId)` in Redis with a TTL such as 30 seconds. A user who posted inside the window gets a **429**. Enforce it at write time, before the broker, so it cuts volume at the source. Dropping comments after they are published wastes all the downstream work.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · A viewer's connection drops for 30 seconds. How do they catch up without gaps or duplicates?</summary>

Every comment carries a monotonic `eventId` sent as the SSE `id:`. On reconnect the browser sends `Last-Event-ID: N`, and the server replays events greater than N from a **Redis recent-events list**. Keeping the buffer in Redis, not per-server memory, means a reconnect landing on a different server still works. The client also stores the last `commentId` and can bridge with `GET /comments?since=`. Cap replay at about 5 minutes and dedup on the client with a ring buffer or a bloom filter.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · Do all viewers see comments in the same order?</summary>

No, and that is a deliberate trade-off. Keying the Kafka topic by `streamId` puts a stream's comments in one partition, so they are ordered within a region. Comments posted in different regions are merged best-effort, and delivery paths can reorder, so two viewers may see slightly different sequences. Total order needs a central sequencer, which becomes a bottleneck and single point of failure. For a live chat that over-delivers on a guarantee nobody needs.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · One slow client sits on a 10K comments/sec stream. What happens to the server?</summary>

Its send buffer grows without bound. At 10K comments/sec and 100 bytes each, that is about 1 MB/sec, or 60 MB per minute for one client. Thousands of them OOM the process. Comments are ephemeral, so **drop, never block**. Use a bounded per-client channel (for example 512 events), do non-blocking sends from the pub/sub reader, and close persistently lagging connections so the client reconnects and catches up. The producer must never wait on a slow consumer.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · A big streamer goes live and millions of clients connect in seconds. What protects you?</summary>

This is a **thundering herd**, as is a mass reconnect after a deploy. Mitigations: client **exponential backoff with full jitter**, so retries spread out in time instead of arriving in synchronized waves, connection admission control returning 503 with `Retry-After`, pre-scaling the connection tier 10-15 minutes before scheduled streams, staggered acceptance after a restart, and rolling deploys with connection draining. Also do not reshuffle the hash ring during a surge: keep the hot stream where it is and add servers for new connections only.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · How do you size the connection tier?</summary>

Start from connections per box and memory per connection, and measure both. The page budgets 64 KB of kernel socket buffer per connection, about **64 GB for 1M connections**, but treat that as a planning estimate, not a fixed cost. Linux adjusts each socket's send and receive buffers dynamically between a one-page minimum and a configured maximum, so mostly idle comment streams use far less, while a slow reader on a busy stream can use more. LinkedIn ran about 100,000 connections per front-end machine in production. Run a dedicated connection tier that only multiplexes pub/sub channels to sockets, scaled on connection count, separate from application servers scaled on request rate. Use regional connection servers, because a Tokyo viewer reaching us-east-1 pays about 150 ms per round trip, most of the 200 ms budget.

</details>

### 📖 Sources

- WHATWG HTML Standard, [Server-sent events](https://html.spec.whatwg.org/multipage/server-sent-events.html), and MDN, [Using server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events). The `text/event-stream` format, `id:` and `retry:`, heartbeat comments for proxies, and connection limits over HTTP/1.1 and HTTP/2.
- IETF, [RFC 6202](https://www.rfc-editor.org/rfc/rfc6202). Long polling and HTTP streaming compared: header overhead, latency in network transits, and proxy buffering.
- Redis, [Pub/Sub](https://redis.io/docs/latest/develop/pubsub/). At-most-once delivery, Streams for replay, and sharded pub/sub.
- Akhilesh Gupta (LinkedIn), [Streaming a Million Likes/Second: Real-Time Interactions on Live Video](https://www.infoq.com/presentations/linkedin-play-akka-distributed-systems/). A production SSE fan-out platform with about 100,000 connections per machine.
- Linux man-pages, [tcp(7)](https://man7.org/linux/man-pages/man7/tcp.7.html), and Amazon DynamoDB, [Partition key design](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-design.html) and [Adaptive capacity](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/burst-adaptive-capacity.html). Socket buffers sized dynamically, the 1,000 write units per second per partition, and why a monotonically increasing sort key cannot be split for heat.

---

## 📚 Related Concepts

- [Real-Time Updates](../SystemDesign/Patterns/Real-TimeUpdates.md) — SSE vs WebSocket vs polling for the viewer push channel.
- [Scaling Reads](../SystemDesign/Patterns/ScalingReads.md) — the read-heavy fanout shape and CDN snapshot offload.
- [Dealing With Contention](../SystemDesign/Patterns/DealingWithContention.md) — the hot-key / hot-stream problem on a single popular video.
- [Consistent Hashing](../CoreConcepts/ConsistentHashing.md) — routing same-video viewers to the same Realtime Servers with minimal remap on topology change.
- [Sharding](../CoreConcepts/Sharding.md) — partitioning broker channels and Redis by `hash(liveVideoId)`.
- [Redis](../CoreConcepts/Redis.md) — Pub/Sub for the final SSE hop, the replay backlog (`LRANGE`), and slow-mode rate-limit keys.
- [Networking](../CoreConcepts/Networking.md) — SSE over HTTP/2, connection budgets, and proxy buffering pitfalls.
- [Caching](../CoreConcepts/Caching.md) — the last-200-comments ring buffer and CDN snapshot layer.
- [Kafka](../SystemDesign/DeepDives/Kafka.md) — the durable write-path event bus partitioned by `streamId`.
- [Redis (deep dive)](../SystemDesign/DeepDives/Redis.md) — Pub/Sub topology and sharding for the fanout tier.
- [FB Live Comments (HelloInterview breakdown)](../SystemDesign/ProblemBreakdowns/FbLiveComments.md) — the source breakdown this doc expands on.
