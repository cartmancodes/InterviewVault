# 📰 Design Facebook News Feed

> **Pattern**: Fan-out / Feed Aggregation
> **Difficulty**: Medium–Hard
> **Sources**: Twitter/Meta/LinkedIn/Pinterest Engineering Blogs

> **Summary**: A news feed delivers a personalized, reverse-chronological (or ML-ranked) stream of posts from followed accounts to billions of users at sub-second latency. The defining tension is a ~50:1 read-to-write ratio combined with follower counts that span 0 to 100M+, making per-user fan-out wildly asymmetric. The production answer is **hybrid fanout**: precompute normal-account feeds into per-user Redis sorted sets (fan-out on write), skip celebrities above a threshold and merge their recent posts live at read time (fan-out on read), front hot viral posts with a replicated cache, and — at hyperscale — replace reverse-chron with a multi-stage ML ranking pipeline.

---

## 📋 Table of Contents

- [Understanding the Problem](#understanding-the-problem)
- [Layman's Explanation](#laymans-explanation)
- [Core Entities](#core-entities)
- [API Design](#api-design)
- [High-Level Design](#high-level-design)
- [Deep Dives](#deep-dives)
  - [1. Heavy Follower Lists (Fan-out on Read)](#1-heavy-follower-lists-fan-out-on-read)
  - [2. Celebrity Problem (Fan-out on Write)](#2-celebrity-problem-fan-out-on-write)
  - [3. Viral Post Hot Partitions](#3-viral-post-hot-partitions)
  - [4. Feed Ranking Pipeline](#4-feed-ranking-pipeline)
  - [5. Negative Feedback Signals](#5-negative-feedback-signals)
  - [6. Real-Time Sequence Features](#6-real-time-sequence-features)
  - [7. Pagination Correctness with Hybrid Fanout](#7-pagination-correctness-with-hybrid-fanout)
- [Fanout Strategy Tradeoff Matrix](#fanout-strategy-tradeoff-matrix)
- [Scaling Journey: 0 → ∞](#scaling-journey-0--)
- [Insider Tips and Tricks](#insider-tips-and-tricks)
- [Expected Depth by Level](#expected-depth-by-level)
- [Related Concepts](#related-concepts)

---

## 🎯 Understanding the Problem

A news feed delivers a personalized, reverse-chronological (or ranked) stream of posts from followed accounts to billions of users, at sub-second latency. The core tension: writes create posts once, but reads consume those posts billions of times per day — and follower counts range from 0 to 100M+, making per-user fan-out wildly asymmetric.

**Real-world data point:** Twitter observed a **50:1 read-to-write ratio** — 300K read QPS vs 6K write QPS. This ratio is the single biggest architectural driver.

### Functional Requirements

**In scope:**
1. Users can create posts
2. Users can follow/unfollow other users
3. Users can view a feed of posts from accounts they follow, in reverse chronological order (with optional ranking)
4. Feed supports infinite scroll / pagination

**Out of scope:** likes, comments, privacy controls, recommendation/ranking (unless explicitly asked)

### Non-Functional Requirements

1. **High availability** over strong consistency — up to 1 minute of staleness is acceptable
2. **Low latency**: < 500ms for both post creation and feed retrieval (Twitter target: tweet appears in follower timelines within 5 seconds; inactive users see ~3s cold rebuild vs ~400ms warm)
3. **Scale**: 2B users; follower counts range from 1 to 100M+
4. **Read-heavy**: reads vastly outnumber writes; optimize for read path

---

## 🧒 Layman's Explanation

Think of the feed as a **personal newspaper** that is ready whenever you open the app. When an ordinary friend writes a post, a clerk drops a copy into your **mailbox** right away (**fan-out on write**), so opening the paper is just reading your mailbox. A celebrity has millions of readers, so copying every post into millions of mailboxes would swamp the clerks. Their posts stay at the celebrity's **newsstand**, and the editor fetches them when you open the paper (**fan-out on read**). The editor then merges both piles. That mix is the **hybrid model**.

```mermaid
flowchart LR
    A["Friend writes<br/>(post created)"] --> B["Clerks copy to mailboxes<br/>(fan-out workers)"]
    B --> C["Your mailbox<br/>(Redis feed, 200 posts)"]
    D["Celebrity writes<br/>(post stored once)"] --> E["Celebrity newsstand<br/>(posts table by author)"]
    F["You open the paper<br/>(GET /feed)"] --> G["Editor merges both<br/>(feed service)"]
    C --> G
    E --> G
    style A fill:#EAF5FD
    style B fill:#FFF6C9
    style C fill:#EAF5FD
    style D fill:#EAF5FD
    style E fill:#EAF5FD
    style F fill:#DDF3EC
    style G fill:#DDF3EC
```

---

## 🔑 Core Entities

| Entity | Description |
|---|---|
| **User** | An individual participant |
| **Follow** | Uni-directional edge: `follower_id → followed_id` |
| **Post** | Content authored by a user, visible to followers |
| **FeedEntry** | A precomputed reference (`userId → [postId, timestamp]`) in the feed cache |

```mermaid
erDiagram
    USER ||--o{ FOLLOW : "follows"
    USER ||--o{ POST : "authors"
    USER ||--o{ FEEDENTRY : "owns feed"
    POST ||--o{ FEEDENTRY : "referenced by"

    USER {
        string userId PK
    }
    FOLLOW {
        string followerId FK
        string followedId FK
    }
    POST {
        string postId PK
        string authorId FK
        string content
        string mediaUrls
        long createdAt
    }
    FEEDENTRY {
        string userId FK
        string postId FK
        long timestamp
    }
```

---

## 🔌 API Design

```
POST /posts
  body: { content, mediaUrls? }
  → { postId, createdAt }

PUT /users/{id}/follow          # idempotent
  → 200 OK

DELETE /users/{id}/follow
  → 200 OK

GET /feed?pageSize={n}&cursor={timestamp?}
  → { posts: Post[], nextCursor: string }
```

**Cursor design:** Use the `createdAt` timestamp of the oldest post on the current page as the cursor. Subsequent pages fetch posts older than that timestamp. This is stable under new writes — new posts arrive at the top and don't shift page offsets.

---

## 🏗️ High-Level Design

```mermaid
graph TB
    subgraph Clients
        C[Client<br/>infinite scroll]
    end

    GW[API Gateway]

    subgraph Services
        PS[Post Service<br/>create posts]
        FS[Feed Service<br/>read + hybrid merge]
        WF[Worker Fleet<br/>fan-out on write<br/>sharded by authorId]
    end

    subgraph Stores
        POSTS[(DynamoDB / Cassandra<br/>Posts + GSI authorId,createdAt)]
        FOLLOWS[(Follows table<br/>+ reverse GSI)]
        REDISFEED[(Redis Sorted Set<br/>feed:userId · capped 200)]
        SQS[[SQS<br/>fanout events]]
    end

    C --> GW
    GW --> PS
    GW --> FS
    PS -->|write post| POSTS
    PS -->|enqueue postId,authorId| SQS
    SQS --> WF
    WF -->|ZADD per follower<br/>if not celebrity| REDISFEED
    WF -->|read follower list| FOLLOWS
    FS -->|ZREVRANGEBYSCORE| REDISFEED
    FS -->|live celebrity GSI query| POSTS
    FS -->|hydrate + merge| C

    style REDISFEED fill:#EAF5FD
    style POSTS fill:#EAF5FD
    style FOLLOWS fill:#EAF5FD
    style SQS fill:#FFF6C9
    style FS fill:#DDF3EC
    style WF fill:#DDF3EC
```

### Data Model

**Posts table** (DynamoDB / Cassandra):
```
PK: postId (UUID)
SK: -
Attrs: authorId, content, mediaUrls, createdAt

GSI: (authorId, createdAt DESC) — enables "latest posts by author" scan
```

**Follows table**:
```
PK: followerId
SK: followedId
GSI: (followedId, followerId) — reverse lookup: "who follows account X?"
```

**PrecomputedFeed table** (Redis Sorted Set per user):
```
Key:   feed:{userId}
Score: createdAt timestamp (Unix ms)
Value: postId

Capped at 200 entries via ZREMRANGEBYRANK after each insert.
```

### Write Path (Post Creation)

```mermaid
sequenceDiagram
    participant C as Client
    participant GW as API Gateway
    participant PS as Post Service
    participant DB as DynamoDB (posts)
    participant Q as SQS
    participant W as Worker Fleet
    participant R as Redis feed sets

    C->>GW: POST /posts
    GW->>PS: create post
    PS->>DB: write post row
    PS->>Q: enqueue {postId, authorId}
    PS-->>C: { postId, createdAt }
    Q->>W: deliver fanout event
    loop each follower (if follower count < threshold)
        W->>R: ZADD feed:{followerId} {ts} {postId}
        W->>R: ZREMRANGEBYRANK feed:{followerId} 0 -201
    end
```

### Read Path (Feed Retrieval)

```mermaid
sequenceDiagram
    participant C as Client
    participant FS as Feed Service
    participant R as Redis feed set
    participant DB as Post GSI

    C->>FS: GET /feed?cursor
    FS->>R: ZREVRANGEBYSCORE feed:{userId} +inf {cursor} LIMIT {n}
    R-->>FS: precomputed postIds (O(1) for normal follows)
    opt celebrity follows
        FS->>DB: query (authorId, createdAt < cursor LIMIT 20)
        DB-->>FS: recent celebrity posts
    end
    FS->>FS: merge + sort + hydrate content
    FS-->>C: { posts[], nextCursor }
```

---

## 🔬 Deep Dives

### 1. Heavy Follower Lists (Fan-out on Read)

**Problem:** A user following 5,000 accounts triggers 5,000 DB queries per feed load, then a merge-sort of potentially 100K posts — all on the read path.

**Solution — Precomputed Feeds (Fan-out on Write):**

Each user maintains a Redis sorted set (`feed:{userId}`) of up to 200 post IDs, scored by creation timestamp. On post creation, an async worker fleet fans out the post ID to each follower's sorted set.

Storage math: 200 posts × 16 bytes (postId + score) × 2B users ≈ **6.4TB** — well within range.

The read path becomes a single Redis `ZREVRANGEBYSCORE` — O(log N + M) where M is page size. No scatter-gather.

**Why cap at 200?** Deep pagination (page 10+) is rare. Users who scroll past 200 entries are served from the raw DB with a full scatter-gather — this is acceptable since it's an exceptional case.

---

### 2. Celebrity Problem (Fan-out on Write)

**Problem:** A user with 100M followers (Lady Gaga, Cristiano Ronaldo) creates 100M Redis writes per post. At even 1μs per write, that's 100 seconds of serialized work. Celebrity posts monopolize the worker fleet, delaying fanout for everyone else.

**Bad solution:** Direct synchronous writes from Post Service. Hits connection limits; single host does all the work.

**Good solution — Async worker queue:**
- Post Service enqueues `{postId, authorId}` to SQS (single message)
- Worker fleet picks up the message and fans out to followers
- Problem: variable work per message (1K followers vs 100M followers) — queue depth is a misleading health signal

**Better solution — Write-path worker sharding by authorId:**

Shard the fanout worker fleet by `authorId`, not by `followerId`. This is non-obvious but critical. If sharded by followerId, a celebrity's 100M follower updates would be processed by every shard simultaneously — spreading the load but making the queue depth unpredictable. If sharded by authorId, the celebrity's fanout is contained to a specific shard, making it predictable and isolatable without affecting other users posting simultaneously.

**Best solution — Hybrid model (production standard):**

Mark accounts above a follower threshold (e.g., 1M) as "non-precomputed" in the Follow table. Workers skip these accounts.

At read time, the Feed Service:
1. Reads the user's precomputed feed from Redis (normal accounts)
2. Queries the Post table's GSI for each celebrity the user follows: `(authorId, createdAt < cursor LIMIT 20)`
3. Merge-sorts the two streams

The celebrity set is typically small (most users follow < 5 celebrities), so the live query cost is manageable and bounded.

**Real-world validation:** Twitter explicitly does not fanout tweets from high-follower accounts. Celebrity tweets are fetched and merged at read time against the user's precomputed home timeline stored in Redis (Haplo/HybridList).

---

### 3. Viral Post Hot Partitions

**Problem:** A viral post gets millions of reads per second. DynamoDB (and most hash-partitioned stores) routes all requests for a given key to the same partition. One post = one hot partition = throughput cap hit.

**Good solution — Redis cache in front of DB:**
- Post content cached by `postId`
- LRU eviction, long TTL
- Flaw: if the cache is sharded, the hot key still hits one shard node

**Best solution — Replicated (not sharded) cache cluster:**
- Run N Redis replicas behind a load balancer
- Every replica holds a full copy of all cached posts (no sharding)
- A viral post's traffic is spread across all N replicas — effective throughput scales linearly with N
- Accepts higher memory cost (N × data) but eliminates the hot-shard problem entirely
- No inter-replica coordination required

> 💡 **Sharding distributes keys, not load on a single key.** For a hot key like a viral post, splitting keys across shards leaves all of that one key's traffic on one node — the problem just relocates. Replication is the fix: N identical replicas each hold the full hot dataset, and the viral post's reads spread evenly across all N.

**Additional technique — Local in-process cache (L1):**

For posts receiving millions of reads/second, add a small in-process LRU cache (e.g., Caffeine in Java, functools.lru_cache in Python) in each Feed Service instance. The cache holds the top ~1,000 hottest posts with a 1-5 second TTL. This eliminates even Redis round-trips for the hottest content. Twitter calls this pattern "multi-tier caching."

---

### 4. Feed Ranking Pipeline

Reverse-chronological order works but is suboptimal — a user who follows 2,000 accounts will miss high-quality posts that arrive during their working hours. At scale, feeds are ranked.

**Industry-standard multi-stage funnel (Meta, Instagram, LinkedIn, Pinterest, TikTok):**

```mermaid
graph LR
    A["Total eligible posts<br/>1,000+ per user/day"]
    B["Candidate Retrieval<br/>ANN embedding search<br/>~2,000 candidates"]
    C["Pre-Ranking / Early-Stage<br/>lightweight model<br/>~200 candidates"]
    D["Full Ranking<br/>heavy multitask NN<br/>~50 candidates"]
    E["Reranking<br/>diversity · integrity<br/>business rules<br/>final feed"]

    A --> B --> C --> D --> E

    style A fill:#FCE5EA
    style B fill:#FFF6C9
    style C fill:#FFF6C9
    style D fill:#FFF6C9
    style E fill:#DDF3EC
```

**Why stages exist:**
- Full ranking models cannot run on 2,000 candidates within a 500ms latency budget
- Pre-ranking prunes "easy negatives" the full ranker would score very low anyway
- Reranking applies list-level constraints (diversity, deduplication, ad insertion) that pointwise scoring can't express

**Meta's 3-pass system specifically:**

- **Pass 0**: Lightweight model selects ~500 most-relevant posts from total inventory
- **Pass 1**: Multitask neural networks score each candidate. Scoring formula:
  `V = w₁·P(like) + w₂·P(comment) + w₃·P(share) + w₄·P(click) – w₅·P(hide)`
  Each weight is learned; the negative term for hide is explicit
- **Pass 2**: Contextual refinement — content-type diversity (prevent 5 consecutive videos), unread bumping, action bumping

**Pre-ranking distillation (Pinterest/Instagram pattern):**

Rather than training the pre-ranker to predict engagement directly, train it to predict the full ranker's scores (KL divergence distillation loss). The pre-ranker mimics the expensive model's outputs at a fraction of the compute. When the full ranker is updated, the pre-ranker automatically inherits improvements via retraining the distillation objective.

**Two-Tower retrieval (Instagram Explore):**

- One neural network encodes the user; one encodes the item (post)
- Item embeddings are pre-generated offline daily — they don't change per query
- User embeddings are computed on-demand
- Result: O(1) offline item embedding cost; only user encoding is real-time
- Similarity search via FAISS/HNSW returns nearest-neighbor candidates in <10ms

**Dwell time as a passive ranking signal (LinkedIn):**

Dwell time is measured when at least 50% of an item is visible on screen. LinkedIn found a natural threshold T_skip below which users consistently skip content — and this threshold is consistent across content formats. A logistic regression P(skip) model trained on dwell time features below this threshold provides a signal that complements explicit click/engagement signals and captures passive disinterest.

---

### 5. Negative Feedback Signals

This is rarely covered in standard interview prep but critical to production feeds.

**Meta's negative feedback tiers (differential weights):**

| Signal | Demotional Weight | Notes |
|---|---|---|
| **Report as spam/abuse** | Highest | Also feeds integrity detection |
| **Hide post** | High | User explicitly doesn't want this content |
| **See less / Show less** | Moderate | Softer preference; less penalty than Hide |
| **Angry reaction** | Ambiguous | Legitimate for news content; analyzed separately |
| **Survey: "not worth your time"** | Aggregate | Human-in-the-loop weight adjustment |

Key insight: Hide and See Less have different weights intentionally. A user hiding a post is a strong signal about that specific content. A user clicking "show less" is expressing a softer content-type preference.

**Unread Bumping and Action Bumping (Meta):**

- **Unread bumping**: Posts that arrived while the user was offline are recirculated in the next session. Prevents high-quality content from being buried under new posts just because the user was away.
- **Action bumping**: A post from 2 days ago that suddenly receives a burst of new comments is re-surfaced. Requires near-real-time monitoring of post engagement velocity and triggering re-insertion events into active user feeds.

Both are handled in Pass 2 of Meta's ranking pipeline — the contextual refinement stage that can see list-level state.

---

### 6. Real-Time Sequence Features

**Problem:** Static long-term user embeddings (updated daily) capture what a user likes in general but miss short-term intent shifts — "I'm in a sports mood right now" vs. "I'm interested in cooking this week."

**Pinterest's TransAct approach:**
- Input: last 100 user actions as a sequence: `(item_embedding, action_type, timestamp)` per action
- Action types include positive (repin, click) and negative (hide) — negative actions are first-class inputs
- Random time-window masking on recent actions prevents the model from memorizing positional recency rather than learning interest patterns
- Output compressed to first 10 tokens + max-pooling token — not full sequence flattening
- Measured impact: **+6% repin volume, +11% improvement for new/cold-start users, -10% hide volume**

**GPU serving requirement:** Serving TransAct-style sequence models on CPU increased latency 20× over baseline. GPU serving is mandatory at production scale — this is a non-obvious operational constraint.

**TikTok's Online Joiner (Flink):**
- Separate Kafka queues: one for user action events, one for item feature updates
- Apache Flink joins these streams to construct real-time training examples
- Two-tier storage: Redis cache for recent user features (fast), on-disk KV for older (memory bounded)
- Result: training data reflects user behavior from the last few minutes, not yesterday

---

### 7. Pagination Correctness with Hybrid Fanout

**Problem:** With hybrid fanout (precomputed feed + live celebrity queries), pagination breaks in a subtle way.

> ⚠️ **The celebrity live query jumps the timeline.** User loads page 1 at T=100 (cursor=T100). A celebrity posts at T=110. User loads page 2 (cursor=T100). The live celebrity query always returns the most recent posts, so the T=110 post appears on page 2 — out of order, and the user may have never seen page 1 content from that celebrity.

**Production fix — snapshot the celebrity query upper bound:**

The first feed request establishes a session cursor: `upperBound = now()`. All celebrity queries in subsequent page loads are scoped to `createdAt < upperBound AND createdAt < pageCursor`. The T=110 post is invisible until the user starts a fresh session.

```mermaid
sequenceDiagram
    participant U as User
    participant FS as Feed Service
    participant DB as Celebrity Post GSI

    Note over U,DB: Session start establishes upperBound = now() = T100
    U->>FS: page 1 (cursor = T100)
    FS->>DB: createdAt < min(upperBound=T100, cursor=T100)
    DB-->>FS: posts up to T100
    FS-->>U: page 1
    Note over DB: Celebrity posts at T110 (after upperBound)
    U->>FS: page 2 (cursor = T100)
    FS->>DB: createdAt < min(upperBound=T100, cursor=T100)
    DB-->>FS: T110 post excluded (temporally consistent)
    FS-->>U: page 2 in order
```

This ensures the merged timeline is temporally consistent across all pagination pages. This is the kind of correctness detail that separates Senior from Staff.

---

## Fanout Strategy Tradeoff Matrix

| Dimension | Fan-out on Read | Fan-out on Write | Hybrid (Production Standard) |
|---|---|---|---|
| Write latency | O(1) | O(followers) async | O(1) — always |
| Read latency | O(followees) scatter-gather | O(1) cache lookup | O(1) + small live merge for celebrities |
| Write amplification | None | 100M writes per celebrity post | Bounded by follower threshold |
| Read amplification | Extreme for dense follow graphs | None | Bounded by celebrity count per user |
| Freshness | Always fresh | Eventual (fanout queue delay) | Eventual for normal; near-instant for celebrities |
| Cache efficiency | Low | High (precomputed) | High for normal; live for celebrities |
| Celebrity handling | Natural | Impossible at scale | Explicit routing flag per account |
| Cold rebuild cost | Per read (expensive) | Once at post creation | Once for normal; per read for celebrity slice |

---

## 📈 Scaling Journey: 0 → ∞

```mermaid
graph LR
    S1["Stage 1<br/>0–100<br/>Monolith + Postgres<br/>JOIN feed query"]
    S2["Stage 2<br/>100–1K<br/>Read replica + index<br/>Redis sessions"]
    S3["Stage 3<br/>1K–100K<br/>Precomputed Redis feeds<br/>SQS fan-out workers"]
    S4["Stage 4<br/>100K–10M<br/>Celebrity threshold<br/>hybrid read + sharding"]
    S5["Stage 5<br/>10M–2B+<br/>Multi-region + L1/L2/L3<br/>ML ranking pipeline"]

    S1 -->|"feed reads spike DB CPU"| S2
    S2 -->|"p99 > 500ms at 200+ follows"| S3
    S3 -->|"50K+ follower accounts choke fanout"| S4
    S4 -->|"viral 10M/s reads + global RTT"| S5

    style S1 fill:#FCE5EA
    style S3 fill:#FFF6C9
    style S5 fill:#DDF3EC
```

### Stage 1: 0–100 Users (MVP)

**Goal:** Ship, validate the product exists.

**Architecture:**
- Single app server + single Postgres instance
- Follow, Post, User tables in Postgres
- Feed query:
  ```sql
  SELECT p.* FROM posts p
  JOIN follows f ON p.author_id = f.followed_id
  WHERE f.follower_id = $1
  ORDER BY p.created_at DESC
  LIMIT 20;
  ```
- No caching, no queues, no precomputation

**What you skip:** Everything.

**Failure mode → Stage 2:** DB CPU spikes on feed reads as follow graph densifies. Index on `posts(author_id, created_at DESC)` helps; hits wall when a user follows hundreds of accounts.

---

### Stage 2: 100–1,000 Users (Early Growth)

**Goal:** Handle 10× traffic without on-call pages.

**Changes:**
- Add composite index: `posts(author_id, created_at DESC)`
- Add Postgres **read replica** — route feed reads there, keep writes on primary
- Add Redis for session tokens and user profile caching (not feeds yet)
- Add load balancer + second app server instance
- Add structured logging + p99 latency metrics (Datadog/Grafana) — can't scale what you can't measure

**What you skip:** Precomputed feeds, message queues, sharding.

**Failure mode → Stage 3:** p99 feed latency creeps past 500ms when users follow 200+ accounts. The scatter-gather SQL query against the read replica starts taking 800ms+ at high follow counts.

---

### Stage 3: 1K–100K Users (Product-Market Fit)

**Goal:** Consistent sub-500ms feeds regardless of follow count.

**Changes:**
- **Precomputed feeds in Redis** (sorted sets, `feed:{userId}`, capped at 200 entries)
- **Async fan-out workers** via SQS — post creation enqueues `{postId, authorId}`; workers write to follower feed sets
- Feed Service reads become a single `ZREVRANGEBYSCORE` — O(1) in practice
- Media goes to S3 + CloudFront CDN (direct POST to S3 via presigned URLs, never through the app server)
- Post table migrates from Postgres to DynamoDB for elastic write throughput

**Why now:** At this scale, average follower count is ~150, so fan-out cost is modest. The write amplification (150 Redis writes per post) is well within a small worker fleet.

**Failure mode → Stage 4:** Some accounts hit 50K+ followers; their posts take 5–10 seconds to fan out. Worker fleet is dominated by a few power users. Redis memory pressure from 100K users' sorted sets.

---

### Stage 4: 100K–10M Users (Scale-Out)

**Goal:** Horizontal scale on every tier; first celebrity threshold.

**Changes:**
- **Introduce celebrity threshold** (e.g., 100K followers): flag accounts above threshold as "non-precomputed" in Follow table. Workers skip them entirely.
- **Hybrid read path**: Feed Service merges precomputed Redis feed + live Post GSI query for celebrity follows (bounded to ~5 celebrity queries per read)
- **Shard Redis** by `userId` (Redis Cluster). Feed storage scales linearly with users.
- **Shard worker fleet by `authorId`** — contains celebrity fan-out to specific worker shards, preventing monopolization
- **Multi-AZ** on all stateful tiers (RDS, DynamoDB, Redis Cluster)
- **Post content cache**: Add replicated Redis cluster for post hydration. Replicated (not sharded) to handle viral posts without hot shards.
- **DynamoDB on-demand billing** — absorbs burst traffic from large accounts without provisioned-capacity planning

**Failure mode → Stage 5:** Viral posts create 10M+ reads/sec against post content cache. Regional traffic grows — European users hitting US-origin Redis takes 100ms RTT, destroying p99.

---

### Stage 5: 10M–2B+ Users (Hyperscale)

**Goal:** Global, fault-tolerant, sub-100ms at the edge.

**Changes:**
- **Multi-tier post cache**: In-process LRU (L1, 1-5s TTL, ~1K hottest posts) in every Feed Service instance → replicated Redis cluster (L2, 60s TTL) → DynamoDB (source of truth). L1 eliminates Redis round-trips for top viral content.
- **Multi-region active-active**: Users read/write to nearest region (US-East, EU-West, AP-Southeast). Cross-region replication of social graph with last-writer-wins conflict resolution (acceptable under 1-min staleness budget).
- **Edge-cached public content**: Posts from public accounts (no privacy filter needed) cached at CDN PoPs with 30s TTL. Reduces origin load for globally trending content.
- **ML ranking pipeline**: Replace reverse-chron with multi-pass ranking (retrieval → pre-rank → full rank → rerank). Requires real-time feature pipeline (Kafka + Flink), embedding stores (FAISS shards), and model serving infrastructure.
- **Tiered storage**: Active post metadata in Redis/DynamoDB; posts older than 90 days archived to cheaper S3-backed cold storage with lazy hydration.
- **Real-time sequence features**: Session-level user behavior fed into ranking models every minute; GPU serving fleet for sequence models (CPU serving is 20× slower).
- **Graceful degradation**: Under SQS backlog (celebrity storm), serve stale precomputed feeds extended from 200 to 500 entries; disable ranking and serve reverse-chron if ML serving latency exceeds 300ms.
- **Capacity planning as discipline**: Dedicated SRE org, per-service load-shedding, synthetic canary traffic per region.

**Key insight:** Every architecture decision at this stage is a negotiation between availability, staleness tolerance, and cost. The 1-minute staleness budget in the NFRs is what makes the hybrid fanout, the eventual consistency of precomputed feeds, and the multi-region replication lag all acceptable. Strong consistency here would be prohibitively expensive.

---

## 💡 Insider Tips and Tricks

These are the details that distinguish candidates who have operated large-scale systems from those who have only studied them.

---

### The 50:1 Read/Write Ratio Changes Everything

The ratio — roughly 300K reads vs 6K writes per second at Twitter's 150M-user scale — is the single number that justifies precomputed feeds. Every engineering decision flows from it: why fanout-on-write is correct despite write amplification, why you invest in L1+L2+L3 caching rather than query optimization, and why you accept 1-minute staleness (the cost of going synchronous on writes would be prohibitive).

Mention this ratio in an interview. It shows you've internalized *why* the architecture is the way it is.

---

### Inactive Users Don't Have Precomputed Feeds

Twitter's production system only maintains Redis timelines for users active within the last 30 days. Inactive users' timelines are evicted from Redis under memory pressure. When they return, their timeline is **warm-rebuilt** from persistent storage (disk-backed sorted sets + post DB scatter-gather) — this takes ~3 seconds vs ~400ms for active users.

This means your precomputed feed system must handle the cold-path gracefully: detect cache miss, trigger async warm rebuild, serve stale data or a "building your feed" placeholder while the rebuild completes.

---

### Twitter's Redis Is Not Vanilla Redis

Twitter built a custom data structure called **HybridList** (part of the Haplo timeline service) on top of Redis. The problem: a standard Redis ziplist is memory-compact but expensive to modify for large lists. A standard doubly-linked list has per-node overhead. HybridList is a linked list of ziplists — when a ziplist exceeds a byte threshold, it spills into a new ziplist node. This gives memory-predictable storage without expensive reallocations.

Each timeline entry is small: `(tweetId, authorUserId, 4 bytes of metadata)` — just flags for retweet/reply. No text, no counts. Full content is hydrated on read via parallel multigets. This separation of the timeline index from post content is an important pattern: it means the timeline store can be extremely compact while the content store can be separately scaled.

---

### Sharding Workers by AuthorId, Not FollowerId

Intuition says shard by followerId (balance writes across followers). Production says shard by authorId. Reason: if you shard by followerId, a celebrity post is processed by every shard simultaneously. The celebrity's 100M-follower fanout consumes a proportional slice of every shard's capacity, making the queue depth across shards noisy and unpredictable.

Sharding by authorId means the celebrity's fanout queue lives on a specific shard. You can isolate it, rate-limit it, or give it dedicated capacity without affecting every other author posting at the same time. It's a containment strategy.

---

### The Celebrity Threshold Is Per-Account, Not Global

The follower threshold that determines whether an account gets precomputed fanout should be a per-account flag, not a global constant. This matters because:

1. The threshold that's "too expensive" depends on write rate, not just follower count. An account with 5M followers who posts once a week is cheaper than one with 500K followers who posts 50 times a day.
2. During traffic spikes (Super Bowl, breaking news), you may want to temporarily lower the threshold for specific accounts.
3. New accounts that cross the threshold mid-flight need their existing followers migrated gracefully.

In practice, this flag lives in the User or Follow table and is updated asynchronously by a background job that monitors per-account fanout metrics.

---

### Cursor-Consistent Merging Is Harder Than It Looks

The hybrid fanout pattern (precomputed feed + live celebrity queries) requires careful cursor management to avoid duplicate or out-of-order posts across page boundaries.

The correct implementation:
1. First page request establishes a session-level `upperBound = now()`
2. Precomputed feed cursor: `score < cursor`
3. Celebrity live query: `createdAt < min(upperBound, cursor)`
4. Both upper bounds are passed through all subsequent pages

If you don't snapshot `upperBound` at session start, a celebrity posting between page 1 and page 2 will appear on page 2 — the user sees a post out of order, and the feed appears to "jump." This is the kind of bug that doesn't show up in unit tests or low-traffic environments — it only appears when celebrities post frequently and users scroll slowly.

---

### Replicated Cache vs Sharded Cache: A Common Wrong Answer

Most candidates instinctively reach for sharded Redis to scale a hot key problem. This is wrong for viral posts.

Sharding by post ID puts the viral post on one shard — the problem is unchanged, just relocated.

The correct solution is **replication**: N identical Redis instances behind a load balancer, each holding the full hot dataset. A request for the viral post hits one of N replicas at random. The initial cache population requires N cache misses (one per replica) before the key is warm everywhere — but N (e.g., 10) is tiny compared to the millions of requests you're absorbing.

The cost is higher memory usage (N × data size). The benefit is linear throughput scaling with no coordination between replicas.

The interview answer that shows real experience: "Sharding distributes *keys* but not *load on a single key*. For hot keys, you need replication."

---

### Feed Quality: What You Don't Show Matters as Much as What You Do

Standard interview prep focuses entirely on how to surface posts. Production systems invest equal effort in what to suppress:

- **Consecutive same-author posts**: After showing 2 posts from the same author, drop a cooldown period before showing a 3rd — prevents the feed from feeling stalker-y.
- **Consecutive same-format posts**: After 3 videos, inject a text post. Prevents format fatigue.
- **Recirculation of seen content**: Track which posts a user has been served (not just engaged with). Seen posts should not re-appear unless action-bumped.
- **Integrity filtering inline in ranking**: Clickbait, misinformation, and low-quality outbound link detection runs as part of the ranking pipeline, not as a separate post-processing pass. This is a latency optimization — one model inference pass is cheaper than two sequential passes.

These rules are implemented in the reranking stage (Pass 2 in Meta's pipeline). They require list-level state — knowing what was already shown — which is why a pointwise scorer alone can't implement them.

---

### Dwell Time as a Passive Engagement Signal

Explicit signals (likes, comments, shares) represent ~1–3% of impressions. The other 97% of impressions have no explicit signal. Dwell time (how long a post is visible on screen) provides a weak but scalable signal for the silent majority.

LinkedIn's implementation:
- Measured when ≥50% of an item is in viewport
- Threshold T_skip exists below which users consistently skip — found to be content-format-agnostic
- A P(skip) logistic regression trained on sub-threshold dwell time provides a per-impression negative signal
- Adding this model improved ROC by ~10% and reduced scrolled-past impressions

For an interview: mention this as evidence that **passive signals can be extracted from user behavior without requiring any user action**, which is important for cold-start problems (new content, new users).

---

### Bounded Feed Cache Is a Feature, Not a Limitation

Capping the precomputed feed at 200 entries is a deliberate choice, not a cost-cutting measure. Beyond 200 entries, users almost never scroll. Supporting deep pagination would require either unbounded feed storage or a fallback to scatter-gather DB queries.

The correct design: cap the cache at a reasonable depth, serve deeper pagination from the raw DB with a scatter-gather query. The scatter-gather path has high latency but it doesn't matter — users at page 10 are a tiny fraction of traffic and willing to wait.

This pattern generalizes: **optimize the hot path aggressively; let the cold path be expensive**. Trying to make the cold path as fast as the hot path typically compromises both.

---

### ML Ranking Is Not "Just Add ML"

Adding a ranking pipeline requires:
- **Feature store**: user interest embeddings, author engagement stats, post freshness scores — precomputed and served with sub-millisecond read latency
- **Online inference infrastructure**: 2B users × 1,000+ candidates × multitask model = enormous inference throughput; typically requires dedicated GPU serving fleet
- **Training pipeline**: continuous retraining on recent engagement signals (LinkedIn: every few hours; Instagram: hourly; TikTok: batch-online continuous)
- **A/B testing framework**: ranking changes are A/B tested on engagement metrics, time-on-feed, user return rate, and negative signals simultaneously
- **Feedback loop management**: a model that optimizes clicks will generate clickbait; weighted multi-objective optimization (likes, comments, shares, time-on-feed, minus hides and reports) is required to avoid Goodhart's Law degrading feed quality

Mentioning this in an interview demonstrates you understand the operational cost of ML in production — not just the algorithm.

---

### The Angry Reaction Is an Ambiguous Signal

Facebook's internal research found that Angry reactions on content do not correlate cleanly with user dissatisfaction. News content (deaths, disasters, policy announcements) legitimately generates angry reactions while remaining high-quality content worth distributing. Treating Angry as purely negative results in news being suppressed.

The production handling: Angry reactions are analyzed separately by content category. For news pages, Angry is treated neutrally; for entertainment content, it carries a mild negative weight.

This is a real example of why "simple negative signal → demotion" doesn't work. Surface-level engagement signals require content-type context to be interpreted correctly.

---

### Why Timestamp Cursors Beat Offset Pagination

Offset pagination (`?page=3&size=20`) breaks for feeds because new posts arrive at the top. If 5 posts arrive between page 1 and page 2, page 2 starts 5 positions late — users see duplicate or skipped posts.

Timestamp cursors (`?cursor=1700000000000`) are stable: "give me posts older than this timestamp." New posts arriving at the top don't affect the cursor position. Posts can be inserted or deleted between pages without corrupting pagination.

The edge case: two posts with identical timestamps. Use a composite cursor `(timestamp, postId)` to break ties deterministically.

---

## 🎓 Expected Depth by Level

| Level | Breadth / Depth | Focus |
|---|---|---|
| **Mid (E4)** | Breadth-first | Clean API + data model; working high-level design; aware that fan-out is a problem; not expected to solve celebrity problem fully |
| **Senior (E5)** | ~60/40 | Proactively surface fan-out problem and celebrity threshold without prompting; articulate hybrid fanout tradeoffs; at least one deep dive on caching or pagination correctness |
| **Staff+ (E6+)** | ~40/60 | Cover all deep dives; bring real numbers (50:1 ratio, cache sizing, latency targets); discuss multi-stage ranking pipeline; identify pagination correctness edge cases; mention operational challenges (feature store, A/B testing, feedback loops); minimal interviewer steering |

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: Feeds, Sorted Sets, Caches and Cursors

<details>
<summary><strong>Q1 · Mid</strong> · Compare fan-out on read and fan-out on write.</summary>

On **read**, the feed service queries every followee's posts and merge-sorts them. Writes are O(1), but a user following 5,000 accounts triggers 5,000 queries and a merge of possibly 100K posts on every load. On **write**, an async worker pushes each post ID into every follower's Redis sorted set, so a read is a single `ZREVRANGEBYSCORE`. The cost is write amplification, which is fine for normal accounts and impossible for celebrities. Both are used in production: Twitter's 2013 home timeline pushed tweet IDs into per-user Redis lists, while Facebook's Multifeed gathers friends' recent actions at read time.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · Why does a Redis sorted set work well as one user's precomputed feed?</summary>

A **sorted set** keeps unique members ordered by a numeric score. With the post ID as member and `createdAt` as score, the set is the feed in time order. `ZADD` costs O(log N), and re-adding a member that is already there only updates its score, so a repeated fan-out cannot create a duplicate. A page is one range read by score, such as `ZRANGE feed:{userId} (cursor -inf BYSCORE REV LIMIT 0 20`, at O(log N + M) for M results. `ZREMRANGEBYRANK feed:{userId} 0 -201` after each insert keeps only the newest 200, so memory per user stays bounded.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What is a cache-aside read, and what goes wrong when a viral post's cache entry expires?</summary>

In **cache-aside** (lazy loading), the service reads the cache first. On a miss it reads the database, writes the result into the cache and returns it, so only data someone asked for gets cached. The risk is a **thundering herd**: when a hot key is missing, every concurrent request misses together and hits the database at once. Facebook's memcache fix is a **lease**: the first client to miss gets a token to refill the key, and other clients are told to wait briefly and retry. On keys prone to this, leases cut the peak database query rate from 17K/s to 1.3K/s.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · Why cursor pagination, and what is the cursor?</summary>

New posts keep arriving at the top, so "skip 20" would produce duplicates and skips. The cursor is the `createdAt` timestamp of the oldest post on the current page, and the next page fetches posts older than it. That is stable under new writes. Two posts can share a timestamp, so use a composite `(createdAt, postId)` cursor to break ties deterministically.

</details>

### 📐 Requirements and Core Design

<details>
<summary><strong>Q5 · Mid</strong> · What are the requirements and the key number that drives the architecture?</summary>

Users post, follow and unfollow, and view a reverse-chronological feed (optionally ranked) with infinite scroll. Non-functionals: high availability over consistency with up to 1 minute of staleness, under 500 ms latency, and **2B users** with follower counts from 1 to 100M+. The driver is the read:write ratio. Twitter's 2013 figures give about **50:1** (300K read QPS versus 6K write QPS), so you optimize the read path.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · Sketch the data model and the access patterns it supports.</summary>

Posts are keyed by `postId` with a GSI on `(authorId, createdAt DESC)` for "latest posts by author". Follows use `PK=followerId, SK=followedId` with a reverse GSI `(followedId, followerId)` for "who follows X?". The precomputed feed is a Redis sorted set `feed:{userId}`, scored by `createdAt` with the `postId` as value. Each table is shaped for one query, so nothing needs a join.

</details>

### 🔀 Fan-Out Strategy

<details>
<summary><strong>Q7 · Senior</strong> · Why is fan-out on write wrong for a user with 100M followers?</summary>

One post means 100M Redis writes. At even 1 μs each that is 100 seconds of serialized work, and the celebrity's job monopolizes the worker fleet and delays fan-out for everyone else. Twitter saw this for real: delivery to a million followers took about 3.5 seconds at the median, and a celebrity tweet could take up to 5 minutes to reach every follower, so replies sometimes arrived before the original. Synchronous writes from the Post Service would also hit connection limits on one host. So the Post Service enqueues one message and a worker fleet does the fan-out asynchronously.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · Describe the hybrid model and how a feed is assembled.</summary>

Mark accounts above a follower threshold (for example 1M) as non-precomputed, and workers skip them. At read time the Feed Service reads the user's precomputed Redis feed, runs a live query per followed celebrity on the posts GSI (`authorId, createdAt < cursor LIMIT 20`), then merge-sorts and hydrates. The live cost is bounded because most users follow few celebrities. Twitter described moving to exactly this in 2013: stop fanning out the highest-follower accounts and merge their tweets in at read time.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Walk through the trade-offs of the three strategies on write latency, read latency and freshness.</summary>

Fan-out on read: O(1) writes, O(followees) scatter-gather reads, always fresh. Fan-out on write: O(followers) async writes, O(1) reads, eventual freshness from queue delay, and celebrity handling is impossible at scale. Hybrid: the post call returns at once and the async fan-out runs only for accounts below the threshold, reads are O(1) plus a small live merge, and freshness is eventual for normal accounts and near-instant for celebrities. Write amplification is bounded by the follower threshold and read amplification by the celebrity count per user.

</details>

<details>
<summary><strong>Q10 · Staff</strong> · Why shard the fan-out workers by <code>authorId</code> and not <code>followerId</code>?</summary>

If sharded by `followerId`, a celebrity's 100M follower updates would be spread across every shard at once, which spreads the load but makes queue depth unpredictable. Sharding by `authorId` contains one author's fan-out to a specific shard, so it is predictable and isolatable and does not interfere with others posting at the same time. The price is that one shard now carries the whole job, so a large fan-out still has to be split into follower chunks inside that shard, or it will be slow. Also note that queue depth alone is a misleading health signal, since one message can mean 1K or 100M writes.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · How do you decide which accounts skip fan-out? Is one global follower threshold enough?</summary>

No. Make it a **per-account flag** updated by a background job that watches each account's fan-out cost. Cost depends on write rate as well as followers: a 5M-follower account posting weekly is cheaper than a 500K-follower account posting 50 times a day. A flag also lets you temporarily lower the threshold for specific accounts during a spike such as the Super Bowl. When an account crosses the threshold, its followers' existing feeds have to be migrated gracefully rather than switched in one step.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · A user follows someone new, then unfollows someone else. What happens to their precomputed feed?</summary>

Fan-out on write only delivers **future** posts, so a new follow shows nothing until the account posts again. Backfill asynchronously: read the account's recent posts from the author GSI and `ZADD` them into the follower's feed, where the score puts them in the right place. On **unfollow**, the feed still holds that account's post IDs. Store the author with each entry, as Twitter's timeline entries do, so you can remove that author's entries, and also filter against the follow list at read time. The read-time filter catches posts that a fan-out already in flight adds after the unfollow.

</details>

### 💾 Storage, Hot Keys and Correctness

<details>
<summary><strong>Q13 · Mid</strong> · Estimate the storage for precomputed feeds.</summary>

200 posts per user times 16 bytes (post ID plus score) times 2B users is about **6.4 TB** of raw data. Redis sorted-set overhead multiplies that several times, which is one reason feeds are kept only for recently active users, and it is still a job for a sharded Redis cluster. The sorted set is capped at 200 with `ZREMRANGEBYRANK` after each insert. Deep pagination beyond 200 entries is rare, so those requests fall back to the raw DB with a scatter-gather.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · A viral post gets millions of reads/sec. Why does sharding the cache not fix it, and what does?</summary>

Sharding distributes keys, not the load on one key, so all traffic for the viral post still lands on one shard. A single DynamoDB partition has the same cap. Use a **replicated** cache cluster: N Redis replicas behind a load balancer, each holding a full copy, so reads spread across all N and throughput scales linearly. The price is N times the memory, with no coordination between replicas. Add a small in-process L1 cache (about 1,000 hottest posts, 1-5 second TTL) to skip even the Redis round trip.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · A user who has been inactive for weeks opens the app. What happens?</summary>

Their precomputed feed may be gone, because keeping one for every user wastes memory. Twitter kept home timelines in Redis only for users active in the last 30 days. For anyone else it ran **reconstruction**: look up who they follow, read each account's recent tweets from disk and write the rebuilt timeline back into Redis. That first load is slower, so serve a partial feed or a short loading state while the rebuild runs. The same fallback to the raw DB applies when someone scrolls past the 200-entry cap: cheap for the common case, slower for rare ones.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · With hybrid fan-out, how do you keep pagination consistent across the precomputed feed and the live celebrity query?</summary>

Apply the **same cursor to both sources**: read the Redis feed for entries older than the cursor, run each celebrity query with `createdAt < cursor LIMIT 20`, merge, keep the top 20, and set the next cursor to the oldest returned `(createdAt, postId)`. If the live query ignored the cursor and just returned the latest posts, a celebrity post made after page 1 loaded would jump onto page 2 out of order. An extra guard is a session snapshot: the first request fixes `upperBound = now()` and every later live query uses `createdAt < min(upperBound, cursor)`, so the session sees one frozen timeline until it is refreshed. Fetch up to a full page from each source before cutting, because you cannot know in advance how the merged page splits between them.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · How do you serve users on other continents without blowing the latency budget?</summary>

European users hitting US-origin Redis pay about 100 ms per round trip, which destroys p99. Go **multi-region active-active**: users read and write in the nearest region, and the social graph replicates across regions with last-writer-wins, which the 1-minute staleness budget makes acceptable. Posts from public accounts can be cached at CDN PoPs with a 30-second TTL so globally trending content never reaches the origin. The cost is running every stateful tier in every region and tolerating brief cross-region divergence.

</details>

### 🎯 Ranking and Degradation

<details>
<summary><strong>Q18 · Senior</strong> · Why is the ranking pipeline a multi-stage funnel?</summary>

A full ranking model cannot score thousands of candidates inside a 500 ms budget. A typical funnel is: candidate retrieval by ANN embedding search (about 2,000), pre-ranking with a lightweight model (about 200), full ranking with a heavy multitask NN (about 50), then reranking for diversity, integrity and business rules. Pre-ranking prunes easy negatives, and reranking applies list-level constraints such as diversity, deduplication and ad insertion that pointwise scoring cannot express. Facebook's published version: more than 1,000 eligible posts per user per day, pass 0 keeps about 500, pass 1 scores each one, and pass 2 applies context such as content-type diversity.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · How would you score a post, and why treat hide differently from see less?</summary>

Predict several actions per post and combine them. Meta's published form is a weighted sum, `V = w1·Y1 + w2·Y2 + … + wk·Yk`, where each Y is a predicted event such as a like, comment or share. The weights are personalized and set from what people say in surveys is meaningful to them. Negative predictions such as hide can enter the same sum with a negative weight. A hide is a strong signal about one specific post, while "show less" is a softer preference about a type of content, so a sensible design weights them differently.

</details>

<details>
<summary><strong>Q20 · Staff</strong> · Why use a two-tower model for candidate retrieval instead of scoring every post with the full ranker?</summary>

The full ranker is far too expensive to run over every eligible post, so retrieval must cheaply shrink millions of candidates to about 2,000. A **two-tower model** encodes the user and the item in separate networks, so **item embeddings can be generated offline daily** and only the user embedding is computed per request. An approximate nearest-neighbor index (FAISS or HNSW) then returns the closest items without scanning them all. The trade-off is that the towers cannot use user-item interaction features, which are usually the strongest, because that would stop the embeddings being cacheable. The later, heavier ranking stages add them back.

</details>

<details>
<summary><strong>Q21 · Staff</strong> · Long-term user embeddings are updated daily. How do you capture short-term intent?</summary>

Feed a sequence model the user's most recent actions, for example the last 100 as `(item_embedding, action_type, timestamp)`, with negative actions such as hides as first-class inputs, as Pinterest's TransAct does. It complements the batch long-term embedding with in-session intent. Serving it needs **GPUs**: in the paper the model needs 65 times the compute of its predecessor, and on CPU its forward latency rose from 22 ms to 712 ms at 32 times the cost, while GPU serving brought it to 8 ms at the old cost. Training data also has to be fresh, so systems such as TikTok join features and labels in a streaming job (Flink over Kafka) so models reflect the last few minutes.

</details>

<details>
<summary><strong>Q22 · Senior</strong> · A celebrity storm backs up the fan-out queue and ML ranking slows down. How does the feed degrade?</summary>

Degrade freshness and quality before availability. Serve the stale precomputed feeds, extended from 200 to 500 entries, while the queue drains. If ML serving latency exceeds about **300 ms**, disable ranking and fall back to reverse-chronological order. Add per-service load shedding so one overloaded tier does not cascade. This works because the requirements allow up to a minute of staleness and ranking is optional.

</details>

### 📖 Sources

- High Scalability, [The Architecture Twitter Uses to Deal with 150M Active Users](https://highscalability.com/the-architecture-twitter-uses-to-deal-with-150m-active-users/). Twitter's timeline talk summarized: 300K reads against 6,000 writes per second, Redis home timelines for users active in 30 days, reconstruction, delivery times and merging celebrity tweets at read time.
- Facebook Engineering, [News Feed ranking, powered by machine learning](https://engineering.fb.com/2021/01/26/core-infra/news-feed-ranking/) and [Scaling the Instagram Explore recommendations system](https://engineering.fb.com/2023/08/09/ml-applications/scaling-instagram-explore-recommendations-system/). The ranking passes and the weighted-sum score, and two-tower retrieval with offline item embeddings and ANN search.
- Nishtala et al., [Scaling Memcache at Facebook](https://www.usenix.org/system/files/conference/nsdi13/nsdi13-final170_update.pdf) (NSDI 2013). Look-aside caching, leases against thundering herds, and replicating high-traffic keys within a pool instead of splitting them further.
- Redis, [ZADD](https://redis.io/docs/latest/commands/zadd/), [ZRANGE](https://redis.io/docs/latest/commands/zrange/) and [ZREMRANGEBYRANK](https://redis.io/docs/latest/commands/zremrangebyrank/). Sorted-set costs, score updates on re-add, range reads by score and trimming by rank.
- Xia et al. (Pinterest), [TransAct](https://arxiv.org/html/2306.00248) (KDD 2023). The last-100-actions sequence model and its CPU versus GPU serving numbers.

---

## 📚 Related Concepts

- [Caching](../CoreConcepts/Caching.md) — precomputed feed cache, replicated (not sharded) cache for viral hot keys, and multi-tier L1/L2/L3.
- [Sharding](../CoreConcepts/Sharding.md) — sharding worker fanout by `authorId` and Redis feed sets by `userId`.
- [Consistent Hashing](../CoreConcepts/ConsistentHashing.md) — distributing feed sets and cache load across nodes.
- [Redis](../CoreConcepts/Redis.md) — sorted sets (`ZADD`/`ZREVRANGEBYSCORE`) as the per-user feed store and Twitter's HybridList.
- [Data Modelling](../CoreConcepts/DataModelling.md) — Posts/Follows/Feed tables and the GSIs that back them.
- [Data Indexing](../CoreConcepts/DataIndexing.md) — the `(authorId, createdAt DESC)` GSI enabling the celebrity live query.
- [Scaling Reads](../SystemDesign/Patterns/ScalingReads.md) — the read-heavy 50:1 ratio and precomputation strategy.
- [Scaling Writes](../SystemDesign/Patterns/ScalingWrites.md) — async fan-out workers absorbing write amplification.
- [Real-Time Updates](../SystemDesign/Patterns/Real-TimeUpdates.md) — pushing new posts and action-bumping into active feeds.
- [Kafka](../SystemDesign/DeepDives/Kafka.md) — the fan-out event pipeline and real-time feature streams.
- [Flink](../SystemDesign/DeepDives/Flink.md) — TikTok's online joiner building real-time training examples.
- [FB News Feed (HelloInterview breakdown)](../SystemDesign/ProblemBreakdowns/FbNewsFeed.md) — the source breakdown this doc expands on.
- [Instagram](../SystemDesign/ProblemBreakdowns/Instagram.md) — sibling feed system with Two-Tower retrieval for Explore.
