# 🔗 Design Bitly (URL Shortener)

> **Pattern**: Read-Heavy / Hash-based Lookup
> **Difficulty**: Easy

> **Summary**: Bitly turns long URLs into compact short codes and redirects visitors back to the original. The functional surface is tiny — a single lookup table — but the workload is brutally asymmetric: ~1000 reads per write, ~600k RPS at peak, sub-100ms redirects, and a hard guarantee that every short code maps to exactly one URL. The mature design mints codes with a monotonic Redis counter + Base62 (no collisions by construction, with a DB `UNIQUE` constraint as the final net), serves reads through a layered cache (CDN edge → Redis → replicated Postgres) that exploits a Zipfian access pattern, and enforces expirations lazily at read time. Global low latency comes from partitioning the counter space per region and pushing 302s to the edge.

---

## 📋 Table of Contents

1. [🎯 Understanding the Problem](#understanding-the-problem)
   - [Functional Requirements](#functional-requirements)
   - [Non-Functional Requirements](#non-functional-requirements)
2. [🧒 Layman's Explanation](#laymans-explanation)
3. [🔑 Core Entities](#core-entities)
4. [🔌 API Design](#api-design)
5. [🏗️ High-Level Design](#high-level-design)
6. [🔬 Deep Dives](#deep-dives)
   - [1. Short Code Generation](#1-short-code-generation)
   - [2. Collision Handling](#2-collision-handling)
   - [3. Scaling Reads to 600k QPS](#3-scaling-reads-to-600k-qps)
   - [4. Edge / CDN-based Redirects](#4-edge--cdn-based-redirects)
   - [5. Counter Coordination & Batching](#5-counter-coordination--batching)
   - [6. Custom Aliases and Expirations](#6-custom-aliases-and-expirations)
   - [7. Multi-Region Deployment](#7-multi-region-deployment)
7. [📈 Scaling Journey: 0 → ∞](#scaling-journey-0--)
8. [💡 Insider Tips and Tricks](#insider-tips-and-tricks)
9. [🎓 Expected Depth by Level](#expected-depth-by-level)
10. [📚 Related Concepts](#related-concepts)

---

## 🎯 Understanding the Problem

Bitly converts long URLs into compact short codes that redirect back to the originals. The core challenge is not functional complexity but operating a tiny lookup table under an extreme read-heavy load (roughly 1000 reads per write) with sub-100ms redirect latency and guaranteed short-code uniqueness.

### Functional Requirements

**In scope:**
1. A user can submit a long URL and receive a shortened URL.
2. A user can optionally specify a custom alias (e.g., `short.ly/my-team`).
3. A user can optionally specify an expiration date after which the short link stops working.
4. Anyone visiting a short URL is redirected to the original long URL.

**Out of scope:**
1. User authentication and account management.
2. Analytics (click counts, geo breakdown, referrer tracking).
3. Link editing after creation.
4. Abuse / spam / malware scanning.

### Non-Functional Requirements

1. **Scale:** 1B total shortened URLs stored; 100M daily active users.
2. **Traffic:** ~500M redirects/day (~5.8k RPS average, ~600k RPS at 100x peak); ~100k new shortens/day (~1 write/sec).
3. **Read:Write ratio:** ~1000:1 — the dominant design pressure.
4. **Latency:** redirects resolved in <100ms end-to-end.
5. **Availability:** 99.99%, with reads prioritized over writes (a broken redirect hurts more than a delayed create).
6. **Uniqueness:** every short code maps to exactly one long URL; collisions are never observed by users.
7. **Storage footprint:** ~500 bytes/row x 1B rows = ~500GB — small enough to fit on a single node if needed.

---

## 🧒 Layman's Explanation

Think of a valet stand. You hand over a long, complicated car (the **long URL**) and get back a tiny ticket like `#A47` (the **short code**). The ticket means nothing by itself. It is only a lookup key. When you return and show it, the valet fetches your exact car (a **redirect**). Because nearly everyone is picking up cars and almost no one is dropping them off, the valet keeps the most-requested cars parked near the door (a **cache**).

```mermaid
flowchart LR
    A["Driver with ticket<br/>(visitor with short code)"] --> B["Front-door spots<br/>(CDN and Redis cache)"]
    B -->|"car is there"| D["Car handed back<br/>(302 redirect)"]
    B -->|"not there"| C["Parking lot ledger<br/>(Postgres lookup table)"]
    C --> D
    E["Ticket booth<br/>(write service)"] -->|"mints a new ticket"| C
    style A fill:#EAF5FD
    style B fill:#EDE8FA
    style C fill:#EAF5FD
    style D fill:#DDF3EC
    style E fill:#FFF6C9
```

---

## 🔑 Core Entities

| Entity | Fields | Notes |
|---|---|---|
| **URLMapping** | `short_code` (PK, ~8 bytes), `long_url` (~100 bytes), `custom_alias` (nullable), `expiration_date` (nullable), `created_at`, `creator_id` (nullable), `is_custom` (bool), `url_hash` (SHA-256 truncated, indexed) | Row ~500 bytes with metadata/overhead. `url_hash` enables deduplication without scanning variable-length URL strings. |
| **Counter** | `value` (int64) | Single logical counter (Redis) feeding short code generation; can be sharded into per-region ranges. |
| **User** *(out of scope here)* | `id`, `email` | Only referenced via `creator_id` if present. |

---

## 🔌 API Design

```http
# Create a short URL
POST /urls
Content-Type: application/json
{
  "long_url": "https://example.com/some/very/long/path?x=1",
  "custom_alias": "my-team",          // optional
  "expiration_date": "2026-12-31T00:00:00Z"  // optional
}

200 OK
{
  "short_url": "https://short.ly/abc123"
}

# Resolve a short URL (the hot path)
GET /{short_code}

302 Found
Location: https://example.com/some/very/long/path?x=1

# Expired link
410 Gone
```

**Why 302 over 301:** 301 is a permanent redirect — browsers cache it indefinitely with no expiry header, so once a user's browser sees the 301, every future click goes directly to the destination without touching your server. You permanently lose analytics, cannot change the target, and cannot invalidate it short of the user clearing their browser cache. 302 is a temporary redirect that is not browser-cached, so every click travels through your server: trackable, changeable, revocable. For a link-management platform, the control 302 provides is non-negotiable. Use 301 only if you are permanently retiring a link and have consciously decided to trade analytics for reduced origin load.

---

## 🏗️ High-Level Design

```mermaid
graph TB
    subgraph Clients
        WC[Client<br/>POST /urls]
        RC[Client<br/>GET /:code]
    end

    CDN[CDN / Edge<br/>serves hot 302s]
    GW[API Gateway]

    subgraph Services
        WS[Write Service<br/>~1 QPS]
        RS[Read Service<br/>~600k QPS peak]
    end

    subgraph Stores
        COUNTER[(Redis Counter<br/>INCR / batch)]
        CACHE[(Redis Cache L1<br/>short_code -> long_url)]
        DB[(Postgres<br/>UNIQUE on short_code<br/>B-tree lookup)]
    end

    WC --> GW
    RC --> CDN
    CDN -->|miss| GW
    GW --> WS
    GW --> RS

    WS -->|INCR / INCRBY| COUNTER
    WS -->|insert UNIQUE| DB
    WS -.warm cache.-> CACHE

    RS -->|1 . lookup| CACHE
    CACHE -->|hit -> 302| RS
    RS -->|2 . miss| DB
    DB -->|fill cache -> 302| CACHE

    style CDN fill:#EDE8FA
    style COUNTER fill:#EAF5FD
    style CACHE fill:#EAF5FD
    style DB fill:#EAF5FD
    style RS fill:#DDF3EC
    style WS fill:#FFF6C9
```

**Writes** are rare and can do extra work: generate a short code (counter INCR or hash), persist with a UNIQUE constraint as the final correctness guarantee, and optionally pre-populate the cache. **Reads** must be cheap — ideally a single memory lookup before returning 302. The two sides are scaled independently (different service fleets) because their QPS profiles differ by three orders of magnitude.

---

## 🔬 Deep Dives

### 1. Short Code Generation

**Problem:** Map arbitrary long URLs to a short, unique, ~6-8 character code without collisions and with minimal coordination.

```mermaid
graph LR
    N["Naive prefix<br/>of long URL<br/>example.com/a vs /b<br/>collide instantly"]
    H["Hash + Base62<br/>SHA-256 -> first 8 chars<br/>deterministic dedup<br/>birthday-collision risk"]
    C["Counter + Base62<br/>Redis INCR -> 6-7 chars<br/>unique by construction<br/>guessable in sequence"]

    N -->|reject| H
    H -->|prefer| C
    C -->|XOR w/ 64-bit secret| SAFE["Codes stay unique<br/>but look random<br/>defeats enumeration"]

    style N fill:#FCE5EA
    style H fill:#FFF6C9
    style C fill:#DDF3EC
    style SAFE fill:#DDF3EC
```

**Solution:** Three candidates, evaluated in order.

- **Naive prefix of long URL** — broken; `example.com/a` and `example.com/b` collide immediately.
- **Hash + Base62 truncation:** Canonicalize the URL, SHA-256 it, Base62-encode, take the first 8 characters. Base62 uses `[a-zA-Z0-9]` (URL-safe, unlike Base64 which introduces `+` and `/` that require percent-encoding in URLs). `62^8 ≈ 218 trillion` codes. Deterministic: the same URL always maps to the same code, which provides natural deduplication. The cost is that truncating a 256-bit hash to 8 characters reintroduces birthday-collision risk, so writes still need a UNIQUE constraint and retry-with-salt on conflict.
- **Monotonic counter + Base62 (preferred):** Redis `INCR` returns a globally unique integer, Base62-encoded into a 6-7 char code. `62^6 ≈ 56B`, `62^7 ≈ 3.5T` — sufficient for 1B stored URLs with four orders of magnitude of headroom. Single atomic op, no collisions by construction, codes stay short because they grow as `log_62(n)`. At 1B URLs the code is only 6 characters; you don't need 8 yet.

**Tradeoff — sequential enumeration:** the counter approach makes codes guessable in sequence, which enables crawlers to scrape all links. Mitigate by XOR-ing the counter value with a 64-bit secret before Base62 encoding. XOR is bijective so uniqueness is preserved, but adjacent counter values map to visually random codes. Never rely on obscurity as a security layer — use access controls for truly private links — but XOR defeats casual enumeration.

**Tradeoff — deduplication:** hashing gives free deduplication (same URL, same code). Counter-based schemes don't deduplicate by default. If deduplication matters, store a `url_hash` column (SHA-256 of the canonicalized URL, truncated to 32 bytes), put a UNIQUE index on it, and check for existing rows on write. This costs one read per write, which is acceptable since writes are ~1 QPS.

### 2. Collision Handling

**Problem:** When using hashing, truncating SHA-256 to 8 chars is not bijective — two different URLs can produce the same 8-character prefix. The counter scheme avoids this entirely, but if you choose hashing you need a collision-handling path.

**Solution:** The DB's `UNIQUE` constraint on `short_code` is the source of truth regardless of generation strategy. On an insert conflict due to a hash collision, the write service appends a small per-URL nonce (start at 0, increment on each conflict) to the input before re-hashing, and retries. The birthday-paradox math keeps collision rates negligible: `62^8 ≈ 218T` codes, so at 1B stored URLs the probability that any given new URL collides is `1B / 218T ≈ 0.00046%`. After 3-5 retries the odds of consecutive collisions are astronomically small (roughly `(0.00046%)^5`); a hard failure surfaced to the client at that point is acceptable.

```mermaid
sequenceDiagram
    participant W as Write Service
    participant DB as Postgres (UNIQUE short_code)

    W->>W: generate code (hash / counter)
    W->>DB: INSERT short_code, long_url
    alt No conflict (99.9995% of writes)
        DB-->>W: OK
        W-->>W: return short_url
    else UNIQUE violation (collision)
        DB-->>W: constraint error
        W->>W: append nonce, re-hash (retry 1..5)
        W->>DB: INSERT retried code
        DB-->>W: OK
    end
```

**Common interview mistake:** performing a read-before-write on every insert to check if the code exists before inserting. This adds a DB round-trip to every write and creates a TOCTOU race. The correct pattern is optimistic insert: generate, attempt insert, catch the unique constraint violation, regenerate, retry. Let the database enforce uniqueness — it is doing that work anyway via the index.

> ⚠️ **Never read-before-write to check for collisions.** It adds a round-trip to every write and opens a time-of-check/time-of-use race. Insert optimistically and let the `UNIQUE` index — which is already doing the uniqueness work — reject the rare conflict.

### 3. Scaling Reads to 600k QPS

**Problem:** 100M DAU x ~5 redirects = 500M/day average ≈ 5.8k RPS; at 100x peak that's ~600k RPS. A single SSD-backed database instance tops out around 50-100k IOPS under a realistic mixed workload — it cannot serve peak traffic directly.

**Solution:** A layered read path.

```mermaid
graph TB
    REQ["Redirect request<br/>~600k RPS peak"]
    EDGE[CDN / Edge cache<br/>hot set served here]
    L1[(Redis Cache L1<br/>~95%+ hit rate<br/>Zipfian hot set)]
    REP[(Postgres Read Replicas<br/>~30k QPS residual<br/>B-tree on short_code)]
    PRIM[(Postgres Primary<br/>writes only)]

    REQ --> EDGE
    EDGE -->|miss| L1
    L1 -->|hit -> 302| REQ
    L1 -->|~5% miss| REP
    REP -->|fill cache -> 302| L1
    PRIM -.async replication.-> REP

    style EDGE fill:#EDE8FA
    style L1 fill:#DDF3EC
    style REP fill:#EAF5FD
    style PRIM fill:#EAF5FD
    style REQ fill:#FFF6C9
```

1. **B-tree index on `short_code`** (free if it's the PK) — O(log n) lookup; at 1B rows this is ~30 comparisons even before any caching. Required baseline; costs nothing beyond making `short_code` the primary key.
2. **In-memory cache (Redis / Memcached)** in front of the DB. Memory access is ~100ns vs ~100µs for an SSD read (roughly 1,000x difference), and a single Redis 7.x node sustains 100k-300k ops/sec on commodity hardware. The key insight is traffic distribution: URL access follows a heavy-tailed Zipfian distribution where the top 1% of links receive ~80% of clicks. A hot-set cache of even a few million entries achieves 95%+ hit rates in practice, which drops DB QPS from 600k to ~30k — well within comfortable range for a replicated Postgres cluster.

   > 💡 **The Zipfian access pattern is what makes caching viable.** Because the top 1% of links draw ~80% of clicks, a modest hot-set cache converts a 600k-RPS wall into ~30k QPS of cache-miss traffic the replicas can comfortably absorb. Size the cache for the hot set, not the whole corpus.

3. **Eviction and TTL:** Use LRU eviction. The cache TTL must be set to `min(cache_default_ttl, url.expiration_date - now)` so that an expired URL cannot be served from a stale cache entry. A fixed 24-hour TTL with no expiration awareness is a correctness bug.
4. **Read replicas:** DB read replicas absorb the residual cache-miss traffic. Write traffic (creating short codes) goes to the primary. With a 95% cache hit rate, each replica only needs to handle ~30k QPS / number-of-replicas.
5. **Cache stampede protection:** if a hugely popular link's cache entry expires, thousands of concurrent requests simultaneously miss and all hit the DB. Mitigate with probabilistic early expiration (refresh the cache entry slightly before it expires based on a stochastic check) or a mutex/lock-on-miss pattern where only one request fetches from DB while others wait.

### 4. Edge / CDN-based Redirects

**Problem:** Even a perfectly cached origin has a WAN round-trip per click for users distant from the origin region. A user in Singapore hitting a US-east origin faces ~180ms of network latency alone, which blows the <100ms target before any application logic runs.

**Solution:** Serve the short-link domain through a CDN and push redirect logic to the edge (Cloudflare Workers, Lambda@Edge, Fastly Compute@Edge). The edge node caches the `short_code -> long_url` mapping and returns the 302 without ever reaching the origin. Practical considerations:

- **Edge TTL vs. analytics:** every hit served from edge cache is a hit the origin never sees, so click counts will be undercounted if analytics depend on origin-side logging. Production systems solve this by having the edge node emit an analytics event to a logging endpoint (fire-and-forget) even while returning the cached 302.
- **Invalidation:** when a URL is deleted, updated, or expires, the edge cache entry must be purged. CDN purge APIs (Cloudflare Cache Purge, CloudFront invalidation) propagate globally in seconds but are not instantaneous. Use short edge TTLs (30-300 seconds) plus explicit purge calls on mutations to bound the staleness window. There is an inherent tradeoff: shorter TTLs reduce stale-serve window but increase origin traffic.
- **Cost model:** CDN serving costs a fraction of origin compute costs at scale; for a global product with hundreds of millions of redirects per day, the edge approach pays for itself rapidly.
- **Verdict:** worth implementing for a global product; genuine over-engineering if traffic is regionally concentrated.

### 5. Counter Coordination & Batching

**Problem:** If every write-service instance makes a network call to Redis for each short code, Redis becomes both the performance bottleneck and a single point of failure. At 1 write/sec this is trivial, but the write service should be designed to scale to higher write rates without re-architecting.

**Solution:** Each write-service pod reserves a batch of IDs from Redis with a single `INCRBY 1000`, then allocates locally from that reserved range until exhausted, then fetches the next batch. Network round-trips to Redis drop by 1000x. If a pod crashes mid-batch, the unused IDs in that range are abandoned — they become gaps in the sequence, not collisions. This is safe because the `62^7` space is effectively unbounded for practical purposes; wasting a few IDs on crashes is inconsequential.

**Redis high availability:** run Redis with Sentinel (primary + 2 replicas + 3 sentinels) or Redis Cluster. On a primary failover, a brief window exists where two pods might receive overlapping batches from the old primary's state vs. the newly promoted replica. The DB's `UNIQUE` constraint catches any duplicates that result — the counter is a performance optimization, not the correctness guarantee.

**Alternative: Twitter Snowflake-style IDs.** Compose a 64-bit ID from: timestamp (41 bits, ~69 years of range), machine/datacenter ID (10 bits, 1024 nodes), sequence number (12 bits, 4096 IDs/ms/node). No coordination needed; every node generates globally unique IDs independently. The tradeoff: IDs embed a timestamp, which leaks creation time unless you XOR-obfuscate before Base62 encoding.

### 6. Custom Aliases and Expirations

**Problem:** Custom aliases can collide with generated codes and with each other; expirations need to be enforced without triggering expensive scheduled deletes on the hot write path.

**Solution for custom aliases:** Custom aliases write into the same `url_mapping` table with the same `UNIQUE` constraint on `short_code` — same correctness guarantee, different code path. Key implementation details:

- Store a boolean `is_custom` flag on each row to distinguish generated codes from user-chosen ones.
- Generated codes are short (6-7 chars); custom aliases are typically longer (a user types "my-team", "sale2024", etc.). This natural length separation reduces namespace collisions, but is not a hard rule — enforce at the API layer that custom aliases meet a minimum length or character pattern.
- If the alias is already taken, return `409 Conflict` immediately; do not silently remap.
- Rate-limit and authenticate custom alias creation separately from regular shortening, since they are a prime target for namespace squatting.

**Solution for expirations:** Never delete expired rows eagerly on the write path. Instead, store `expires_at` in the row and check it at read time: if `expires_at IS NOT NULL AND expires_at < now()`, return `410 Gone` and evict the entry from cache. This moves the cost from a latency-sensitive write operation to the read path where it is a cheap timestamp comparison. A background job (a cron or scheduled worker) runs periodically — every few hours, or nightly during low-traffic windows — and hard-deletes rows where `expires_at < now() - grace_period`. The grace period (e.g., 7 days) prevents races between the background delete and edge caches still serving the entry.

```mermaid
stateDiagram-v2
    [*] --> Active: create (optional expires_at)
    Active --> Active: read -> 302 redirect
    Active --> Expired: read after expires_at
    Expired --> Expired: read -> 410 Gone + evict cache
    Expired --> HardDeleted: background job (expires_at + grace_period)
    HardDeleted --> [*]

    note right of Expired
        Lazy check: row stays in place,
        expiry enforced at read time
    end note
    note right of HardDeleted
        Grace period (e.g. 7 days)
        lets edge caches drain
    end note
```

### 7. Multi-Region Deployment

**Problem:** A single global Redis counter forces every write to cross regions (adding 100-200ms latency per write for distant regions), and a single primary DB cannot serve global reads at low latency. Active-passive failover gives durability but not low-latency reads.

**Solution:** Partition the counter space by region at provisioning time — e.g., `us-east: [0, 1B)`, `eu-west: [1B, 2B)`, `ap-south: [2B, 3B)`. Each range is large enough to never exhaust in practice, and the regions never coordinate on writes. Writes are routed to the user's home region; each region runs its own Redis counter and Postgres primary. Cross-region replication (Postgres streaming replication or logical replication to regional read replicas) stitches the global mapping table together asynchronously, with typical replication lag of <1 second on a well-tuned setup.

**Read routing:** reads go to the nearest regional cache first, then the nearest read replica. For a code generated in us-east, a user in eu-west may hit a replication-lag window of a few hundred milliseconds after creation — the code doesn't exist in eu-west's replica yet. Mitigate by: (a) accepting the tiny window (most links are shared minutes to hours after creation, not milliseconds), or (b) doing a cross-region fallback read to the code's origin region on cache/replica miss.

**Consistency model:** this is eventually consistent for newly created codes (seconds-level lag) and strongly consistent for reads served from the origin region. The product implication is that a user who creates a link and immediately shares it might observe a brief period where recipients in other regions see a 404 — acknowledge this tradeoff explicitly in an interview.

---

## 📈 Scaling Journey: 0 → ∞

```mermaid
graph LR
    S1["Stage 1<br/>0–100 users<br/>Single server + Postgres<br/>BIGSERIAL codes"]
    S2["Stage 2<br/>100–1K<br/>Redis cache + read replica<br/>CDN for static"]
    S3["Stage 3<br/>1K–100K<br/>Read/Write split<br/>Redis counter + batch INCR"]
    S4["Stage 4<br/>100K–10M<br/>CDN edge redirects<br/>multi-region, partitioned counter"]
    S5["Stage 5<br/>10M+<br/>Sharded table + Redis Cluster<br/>tiered cache + cold storage"]

    S1 -->|"viral link saturates PG page cache"| S2
    S2 -->|"single app process caps @10k RPS"| S3
    S3 -->|"global users see 200-400ms redirects"| S4
    S4 -->|"corpus crosses 10B, index off-memory"| S5

    style S1 fill:#FCE5EA
    style S3 fill:#FFF6C9
    style S5 fill:#DDF3EC
```

### Stage 1: 0-100 Users (MVP)

**Goal:** prove the redirect loop works; get shareable links into real conversations.

**Architecture:** Single server (Node/Go/Python) + Postgres on the same box. Short codes generated by a Postgres `BIGSERIAL` column, Base62-encoded in the app. One table: `urls(short_code PK, long_url, created_at)`. No cache, no CDN, no replicas.

**What you skip:** Redis, custom aliases, expirations, auth, analytics, multi-region — none justify their operational cost yet.

**Failure mode that pushes to Stage 2:** your first viral link hits 500 RPS and Postgres' OS page cache isn't enough — connection pool saturates, p99 latency blows past 100ms, some redirects fail. You need an explicit hot-path cache.

### Stage 2: 100-1,000 Users (Early Growth)

**Goal:** decouple the hot read path from the DB; stop coupling write traffic to read traffic.

**Architecture:** Put a Redis cache (single instance) in front of the DB. Reads consult Redis first, fall back to Postgres on miss, populate on miss. Still one app server, but add a read replica to Postgres so analytics / admin queries don't fight the hot path. Move static assets (the shorten form) to a CDN.

**What you skip:** sharding, multi-region, edge compute, counter-based ID generation. `BIGSERIAL` is still fine because writes are single-digit QPS.

**Failure mode that pushes to Stage 3:** the app server itself becomes the bottleneck — single process can't push 10k+ RPS through Redis, and a deploy drops all traffic. You need horizontal scale on the service tier.

### Stage 3: 1K-100K Users (Product-Market Fit)

**Goal:** make the system horizontally scalable and survive a single-node failure.

**Architecture:**
- Split into **Read Service** and **Write Service** behind a load balancer. Reads scale to N replicas; writes stay at 2-3 for HA.
- Replace `BIGSERIAL` with a **Redis counter + batched INCR** so any write pod can mint IDs without DB coordination.
- Postgres primary + 2+ read replicas. Replicas serve cache misses.
- Redis becomes a small cluster (primary + replica via Sentinel) for HA.
- Add **custom aliases** and **expirations** (product catching up with scale).

**What you skip:** CDN edge compute, geo-distribution, sharding the DB. Storage is still <100GB; a single primary is fine.

**Failure mode that pushes to Stage 4:** traffic becomes geographically global. EU and APAC users see 200-400ms redirects because every click crosses the Atlantic to hit the US-east Redis cache. Also, peak RPS starts brushing what a single Redis node can handle reliably.

### Stage 4: 100K-10M Users (Scale-Out)

**Goal:** serve global traffic with sub-100ms redirects and eliminate any single-region bottleneck.

**Architecture:**
- **CDN / edge redirects:** short-link domain fronted by Cloudflare / CloudFront. A Worker at the edge serves the 302 straight from edge cache for the hot set. Origin only sees misses and invalidations.
- **Multi-region origin:** active-active regions (us-east, eu-west, ap-south). Each region has its own Redis cache and DB replica. Writes go to the user's home region.
- **Partitioned counter space:** each region gets a disjoint ID range so writes don't coordinate cross-region.
- **Async replication** of the URL mapping table between regions. The cache layer hides the replication lag window.
- **Dedicated TTL/expiration worker** scans and evicts.

**What you skip:** sharding the DB by `short_code` is tempting but still unnecessary — 500GB fits. Hold off until row count pushes storage or index-maintenance cost.

**Failure mode that pushes to Stage 5:** total corpus crosses 10B URLs; the B-tree index no longer fits in memory on any single replica, p99 DB latency on cache miss degrades, and a single region handles enough traffic that one Redis node is saturated.

### Stage 5: 10M+ Users (Hyperscale)

**Goal:** push read latency toward single-digit ms at the edge, and keep origin cost sublinear in traffic.

**Architecture:**
- **Shard the URL table** by hash(`short_code`) across N shards per region. Every short code is deterministically routable without a lookup service.
- **Redis Cluster** (not just Sentinel) per region, sharded by the same key so cache and DB shards line up — no hot keys from skewed routing.
- **Tiered caching:** edge -> regional Redis -> per-shard in-memory caches on the read service. Hot-link working set pinned at the edge.
- **Abuse & bot defense at the edge:** the vast majority of "traffic" at this scale is crawlers and scanners; rate-limit and bot-challenge before work hits origin.
- **Cold storage tier:** move URLs with no clicks in N months to object storage (S3) with a small index pointer; they remain resolvable but not in the hot path.
- **Operational tooling:** chaos drills on regional failover, counter-range exhaustion runbooks, cross-region consistency dashboards.

Beyond this point, scaling is mostly operational and cost engineering rather than new architecture: negotiate CDN contracts, optimize Base62 codes for the corpus, and trim storage per row.

---

## 💡 Insider Tips and Tricks

### 301 vs 302 Redirect Has Massive Caching Implications

301 is a permanent redirect. Browsers cache it indefinitely — there is no expiry header semantics that constrains it, and clearing it requires the user to manually purge their browser cache. Once a user's browser has seen the 301, every future click goes directly to the destination without ever reaching your servers. You permanently lose: click analytics, the ability to change the destination URL, and the ability to invalidate the link. 302 is temporary and is not browser-cached, so every click routes through your server: trackable, updatable, and revocable. Bitly uses 302 for exactly this reason. The only legitimate reason to use 301 in a URL shortener is if you are permanently retiring a domain and consciously accepting the loss of all future analytics for reduced origin load — a decision almost no link-management product should make.

### Base62 vs Base58 vs NanoID

Base62 uses characters `[0-9a-zA-Z]` and is the standard choice for URL shorteners. The full set gives `62^n` combinations per n characters — 56 billion at 6 chars, 3.5 trillion at 7. The tradeoff is that it contains visually ambiguous characters: `0` vs `O`, `1` vs `l`. Base58 removes these four characters (used by Bitcoin addresses and IPFS CIDs) to make codes safer to transcribe by hand. For URL shorteners this distinction is irrelevant because codes are copy-pasted or clicked, never hand-typed — use Base62 for the larger code space. NanoID is a modern alternative that uses a cryptographically secure PRNG (CSPRNG) instead of a sequential counter, produces URL-safe codes, and has a well-audited implementation in most languages. Prefer NanoID over rolling your own Base62 encode when the generation strategy is hash-based or random rather than counter-based, particularly if short codes must be unpredictable for security reasons (e.g., one-time use links, private sharing links).

### Hash Collision Is Not Your Hot-Path Problem

A common interview mistake is proposing a read-before-write on every insert to check whether a generated code already exists. This adds a DB round-trip to every write and creates a time-of-check/time-of-use race condition. At 7 characters of Base62, the code space is `62^7 = 3,521,614,606,208` (~3.5 trillion). At 1 billion stored URLs, the birthday-paradox collision probability for any single new insertion is approximately `1B / 3.5T ≈ 0.000028%`, or about one collision per 3.5 million insertions. The correct approach is optimistic concurrency: generate the code, attempt the insert, catch the unique constraint violation from the database, regenerate with a nonce or salt, and retry. This handles collisions lazily with zero overhead on the 99.999972% of writes that don't collide. The database enforces uniqueness atomically through the index — a read before the write adds cost without adding correctness.

### ID Generation Is the Hidden Single Point of Failure

If short code generation relies on a single centralized counter — a Postgres sequence, a single Redis INCR node, or a single auto-increment column — that node is your single point of failure for all write traffic. Solutions in order of coordination cost:

- **Pre-allocated ID ranges:** each app server fetches a batch of IDs from a central counter (`INCRBY 1000`) and allocates locally until exhausted. Redis failover may duplicate a small batch range, but the DB unique constraint catches it. Low coordination cost, minor waste on pod restart.
- **Partitioned counter ranges per region:** assign non-overlapping ranges to each region at provisioning time. Zero runtime coordination. Wastes range space but eliminates cross-region writes entirely.
- **Twitter Snowflake / ULID:** compose IDs from timestamp + node ID + per-node sequence. Zero coordination; each node generates globally unique IDs. Codes embed creation time (leaks ordering unless obfuscated).
- **UUID + Base62 encode:** generate a v4 UUID (128 bits of randomness), Base62-encode it to ~22 characters. No coordination, no collision risk in practice, but codes are longer than desirable for a URL shortener.

Identify which of these applies to your design and name the SPOF explicitly — interviewers at senior+ levels expect you to call it out proactively.

### The Read:Write Ratio for URL Shorteners Is ~1000:1

A popular short URL shared in a viral social media post can receive millions of redirects within hours of a single share event. The write rate for creating new short codes is comparatively tiny — 100k new shortens per day is ~1 write/sec. This asymmetry is the central design constraint of the entire system: the read path (GET `/:code` → 302) must be aggressively optimized for throughput and latency, while the write path (POST `/shorten`) can tolerate hundreds of milliseconds of additional latency without user impact. Every architectural decision — caching, read replicas, CDN edge nodes, read/write service split — flows directly from this ratio. State it explicitly in the first two minutes of a system design interview and use it to justify every subsequent decision.

### Custom Aliases Are a Different Code Path

Custom aliases (where the user chooses the slug: `short.ly/my-product-launch`) bypass the ID generation system entirely and require their own handling. The full code path for a custom alias is: (1) validate the alias meets length and character requirements at the API layer, (2) attempt insert into `url_mapping` with the user-supplied value as `short_code`, (3) on unique constraint violation return `409 Conflict` — the alias is taken. Store an `is_custom` boolean flag on each row to distinguish generated codes from custom ones; this is useful for analytics, abuse detection, and cold-storage tiering decisions. The namespace overlap risk is real: if your generator produces 6-character codes starting from counter value 0, a user registering a 6-character custom alias like `abc123` could collide with a future generated code. Mitigate by enforcing a minimum length on custom aliases that exceeds the current maximum generated code length, or by reserving a separate character prefix for custom aliases.

### URL Expiration Is a Read-Time Check, Not a Delete

A natural but wrong instinct is to delete expired URLs from the database eagerly — either immediately at the expiration timestamp or via a cron job that runs frequently. Eager deletion is expensive: at scale it means constant DELETE operations that compete with reads on the hot path, fragment the B-tree index, and potentially trigger cascading cache invalidations. The correct pattern is lazy expiration: store `expires_at` on the row, leave the row in place, and check `expires_at < now()` at read time. If expired, return `410 Gone` and evict the cache entry. A background job runs periodically during off-peak hours to hard-delete rows past their expiration plus a grace period (e.g., 7 days to allow edge caches to drain and to handle timezone edge cases). This decouples expiration enforcement (latency-sensitive, happens on every read) from garbage collection (throughput-oriented, runs asynchronously). The same pattern applies to soft-deleted URLs.

### Analytics Are Eventually Consistent by Design

If you increment a click counter in Postgres synchronously on every redirect, you immediately transform your 600k RPS read-heavy workload into a 600k RPS write-heavy workload — the exact opposite of what the system is designed for. Production analytics pipelines decouple click recording from click serving entirely. The read service returns the 302 immediately, then asynchronously enqueues a click event to a streaming log (Kafka, Kinesis, or a write-ahead log). A separate analytics consumer reads the stream and aggregates counts into a time-series store (ClickHouse, Druid, or even Postgres with batched UPDATEs). The dashboard shows eventually-consistent counts that may lag real-time by seconds to minutes. The user-visible impact is minimal; the system-level impact is enormous. Acknowledge this tradeoff explicitly — stating "I would emit a Kafka event and aggregate asynchronously" signals that you understand the write-amplification problem that synchronous analytics would create.

### The Vanity URL Attack Surface

Without rate limiting on the POST `/shorten` endpoint, several attacks become trivial: (1) namespace exhaustion — an attacker registers all desirable short custom aliases (brand names, dictionary words, common phrases) before legitimate users; (2) code enumeration — an attacker generates thousands of short codes and uses the create-API response to map the code space; (3) phishing infrastructure — an attacker creates thousands of short codes pointing to phishing pages using free anonymous access. Defenses: rate-limit POST `/shorten` by IP (e.g., 10 creates/minute for anonymous users), require authentication for custom alias creation, enforce a CAPTCHA or proof-of-work for high-volume anonymous shortening, and block creation of aliases that match known brand names or reserved words. At Bitly's scale, abuse prevention is a significant engineering surface area — acknowledge it even if it is formally out of scope.

### Why You Don't Store the Full URL as the Primary Key

Deduplication by using the destination URL as a primary key — so that two requests to shorten the same URL return the same short code — seems elegant but is operationally dangerous. URLs can legally be up to 2,083 characters (Internet Explorer's historical limit) or longer in practice; some tracking URLs with deeply nested parameters run to 8,000+ characters. A 2,000-character primary key creates: an enormous B-tree index where each entry is kilobytes rather than bytes, slow index scans and comparisons, large storage overhead, and performance problems in replication and backup tooling that serializes key values. The correct approach for deduplication is to hash the canonicalized destination URL (SHA-256 truncated to 32 bytes) and store that hash in a separate indexed column (`url_hash`). Look up by `url_hash` to find existing codes; keep `short_code` as the primary key (8 bytes, fixed-width, fast). The hash column is small, fixed-width, and can be indexed efficiently even at billions of rows.

---

## 🎓 Expected Depth by Level

| Area | Mid | Senior | Staff+ |
|---|---|---|---|
| **Requirements** | Captures shorten + redirect; asks about scale when prompted. | Proactively names read-heavy as the dominant constraint; quantifies QPS and storage. | Frames the whole design around the 1000:1 ratio from the first minute. |
| **Short code generation** | Proposes one approach (hash or counter). | Compares hash vs counter with tradeoffs; knows Base62 and why. | Brings up enumeration attacks and XOR-with-secret mitigation; discusses per-region counter ranges. |
| **Collision handling** | Mentions UNIQUE constraint when asked. | Describes retry-with-salt and why truncation reintroduces collisions. | Reasons about probabilistic bounds; picks retry count based on birthday math; avoids read-before-write anti-pattern. |
| **Read scaling** | Says "add a cache" when prompted. | Designs cache + replicas + eviction/TTL; distinguishes TTL from URL expiration. | Leads with tiered cache (edge -> regional -> DB) and Zipfian hit-rate reasoning; addresses cache stampede. |
| **Write path** | Single write service. | Read/write service split with independent scaling. | Counter batching, Redis HA, UNIQUE as final correctness net even on failover; names SPOF on counter node. |
| **Geo / CDN** | Not expected. | Mentions CDN for static; recognizes edge as an option. | Designs active-active regions with partitioned counter ranges and edge-executed redirects; discusses replication lag window. |
| **Failure modes** | Names "DB down." | Walks through cache miss storms, Redis failover, write retries. | Chaos-tests the plan: region loss, counter-range exhaustion, cache stampedes, replication lag. |
| **Product thinking** | Handles custom alias as a field. | Designs alias collision path and expiration enforcement. | Treats abuse, cold storage tiering, eventually-consistent analytics, and cost-per-click as first-class concerns. |

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · Encode the counter value 125 in Base62. How does the server turn the code back into an ID?</summary>

Divide by 62 repeatedly: 125 = 2 × 62 + 1, so the digits are 2 and 1 and the code is `21` (0-9 are the first ten Base62 symbols). **Base62** is ordinary positional notation with 62 symbols instead of 10, so it is reversible: reading `21` as 2 × 62 + 1 gives back ID 125. Each extra character multiplies the number of codes by 62, so one character covers 62 IDs and two cover 3,844. That is why counter codes stay short: they only need as many characters as the current count.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · Why is <code>short_code</code> the primary key, and not the long URL, even if you want one code per URL?</summary>

Every redirect looks up by short code, so a **primary key** (a B-tree index) on `short_code` turns it into a walk down a few tree levels instead of a scan: at 1B rows that is about 30 comparisons. Index keys should be small and fixed-width. An 8-byte code keeps entries tiny, while long URLs can run to thousands of characters and would bloat every index entry and slow every comparison. For deduplication, store a fixed-size hash of the canonical URL in a separate indexed `url_hash` column and look it up there on writes. The hot read path stays on the small key.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · You change where a short link points. Yesterday one visitor got a 301 for it and another got a 302. Where does each land today?</summary>

The 302 visitor lands on the **new** target. A 302 is not cached unless the response explicitly allows it, so the browser asks your server again. The 301 visitor may land on the **old** target without contacting you, because HTTP lets caches reuse a 301 by default, for as long as the browser's own heuristics allow. How long a redirect is reused is really set by `Cache-Control`: a 301 with a short `max-age` is reused only that long. That is why a shortener defaults to 302: every click reaches you, so links stay trackable, changeable and revocable.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · Two write servers ask Redis for the next ID at the same moment. Why can't they get the same number, and why would GET then SET fail?</summary>

Redis `INCR` is **atomic**: the increment and the returned value are one step, and Redis runs commands one at a time, so the two calls get, say, 1000 and 1001. With GET then SET, both servers can read 999, both write 1000 and both mint the same code. That is a classic read-modify-write race. The database adds a second guard: the `UNIQUE` constraint on `short_code` rejects a duplicate insert, so a bug or a failover cannot silently point one code at two URLs. The atomic counter gives speed, and the constraint gives correctness.

</details>

### 📐 Requirements and Estimates

<details>
<summary><strong>Q5 · Mid</strong> · Walk through the capacity estimate for a URL shortener.</summary>

Assume 100M daily active users and about 500M redirects/day, which is **~5.8k RPS average and ~600k RPS at a 100x peak**. Writes are ~100k new URLs/day, about 1 write/sec, so the read:write ratio is roughly **1000:1**. Storage is ~500 bytes/row x 1B rows, about **500 GB**, small enough for a single node. The conclusion is that this is a read-latency and availability problem, not a storage problem.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · What does an expired link return, and how is expiry enforced without slowing writes?</summary>

It returns **410 Gone**. Expiry is checked lazily at read time (`expires_at < now()`), which is a cheap timestamp comparison, and the cache entry is evicted. Nothing is deleted on the write path. A background job hard-deletes rows after a grace period such as 7 days, so edge caches can drain first.

</details>

### 🔑 Short Code Generation

<details>
<summary><strong>Q7 · Senior</strong> · Compare hashing and a counter for generating short codes. Which do you pick?</summary>

Hash + Base62 (SHA-256, first 8 characters) is deterministic, so the same URL gets the same code and you get free dedup. But truncation brings back collisions, so you still need a `UNIQUE` constraint and retry-with-salt. A **Redis counter + Base62** gives unique codes by construction, in 6-7 characters. Prefer the counter. Its costs are guessable sequential codes and no automatic dedup.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · Sequential counter codes let a crawler enumerate every link. How do you stop that?</summary>

Pass the counter through a secret **bijective shuffle** of the ID space before Base62 encoding, such as a small keyed Feistel cipher over the 7-character code space. A bijection keeps every code unique and the same length, while adjacent counters map to unrelated codes. A plain XOR with a secret is not enough: it flips the same bits every time, so neighbouring counters still produce neighbouring codes. Either way this only defeats casual enumeration. For truly private links you still need access controls, not obscurity.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · How many characters do you need, and why is 8 not required with a counter?</summary>

`62^6 ≈ 56B` and `62^7 ≈ 3.5T`. With 1B stored URLs, a counter code is only 6 characters, and 7 gives about 3,500x headroom. Counter codes grow as `log_62(n)`. Hashing needs 8 characters (`62^8 ≈ 218T`) to keep collision odds small, about 0.00046% per new URL at 1B rows. At 7 hashed characters the odds would be about 0.03% per new URL, roughly one collision every 3,500 inserts.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Two writes generate the same code. How do you handle it, and what should you avoid?</summary>

Make the DB `UNIQUE` constraint on `short_code` the source of truth. Insert optimistically. On a violation, append a nonce, re-hash and retry, and surface a failure after 3-5 attempts. Avoid **read-before-write**: it adds a round trip to every write and opens a time-of-check/time-of-use race. The counter is a performance optimization and the constraint is the correctness guarantee.

</details>

<details>
<summary><strong>Q11 · Staff</strong> · Redis counter failover hands two pods overlapping ID ranges. What happens, and how do you reduce Redis load?</summary>

Redis replicates asynchronously, so a promoted replica can hold an older counter and hand out a batch that was already issued. The `UNIQUE` constraint rejects the duplicate insert, but correctness holds only if the write path then takes a fresh ID and retries. On failover, also jump the counter forward by a safe margin with `INCRBY` before serving. To cut Redis traffic, each pod reserves a batch with `INCRBY 1000` and allocates locally. If a pod crashes mid-batch, the unused IDs become gaps, not collisions. A Snowflake-style 64-bit ID needs no shared counter, only a unique machine ID per node, but it makes codes about 11 characters long and leaks creation time.

</details>

### ⚡ Scaling Reads

<details>
<summary><strong>Q12 · Senior</strong> · How do you serve 600k RPS when one database does 50-100k IOPS?</summary>

Layer the read path: **CDN/edge, then Redis, then Postgres read replicas**. Link access is Zipfian, with the top 1% of links drawing ~80% of clicks. A hot-set cache of a few million entries reaches 95%+ hit rates, dropping DB traffic from 600k to ~30k QPS across the replicas. Memory access is about 1,000x faster than an SSD read. The primary only takes writes.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · A viral link's cache entry expires. What happens, and how do you prevent it?</summary>

Thousands of concurrent requests miss at once and all hit the DB, which is a **cache stampede**. Use a lock-on-miss pattern so one request fetches while the others wait, or probabilistic early refresh before the TTL ends. Related correctness rule: set the cache TTL to `min(default_ttl, expiration_date - now)`. A fixed 24-hour TTL would serve expired links from cache.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · When is edge redirect logic worth it, and what does it break?</summary>

A Singapore user hitting a US-east origin pays about 180ms of network latency, which alone misses the <100ms target. Edge workers cache `short_code -> long_url` and return the 302 without touching the origin. It breaks two things. Origin-side click counts undercount, so the edge must emit a fire-and-forget analytics event. Deletes and expiries need purge calls plus short edge TTLs (30-300 seconds). It is worth it for a global product and over-engineering for regional traffic.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · Bitly's own short links answer with a 301. Is that a mistake?</summary>

Not necessarily. The status code says whether the move is permanent, but under RFC 9110 a 301 is reused by default only "unless otherwise indicated by … explicit cache controls", so `Cache-Control` decides how long a browser reuses the redirect. At the time of writing (December 2026), a `curl -I` on a bit.ly link returns `301` with `Cache-Control: private, max-age=90`: shared caches may not store it, and a browser can skip Bitly for at most 90 seconds. That is an observation of live headers, which can change at any time, not documented behaviour. A bare 301 with no cache headers is the risky case, because browsers may then reuse it for as long as their heuristics allow. In an interview, say 302 by default, and show you know the headers matter more than the code.

</details>

<details>
<summary><strong>Q16 · Senior</strong> · How do you add click analytics without slowing down redirects?</summary>

Do not update a counter row on the redirect path. A synchronous write per click turns a 600k RPS read workload into a 600k RPS write workload. Return the 302 first, then emit a click event asynchronously to a log such as Kafka or Kinesis. A separate consumer aggregates counts into an analytics store such as ClickHouse or Druid. Dashboards lag by seconds to minutes, which is fine, and redirects served at the edge must emit their own event or they are never counted.

</details>

### 🌍 Availability and Multi-Region

<details>
<summary><strong>Q17 · Staff</strong> · How do you go multi-region without a global write bottleneck?</summary>

Partition the counter space by region (for example `us-east: [0,1B)`, `eu-west: [1B,2B)`), so regions never coordinate on writes. Each region has its own Redis counter and Postgres primary, and replication stitches the mapping table together asynchronously, typically under 1 second. Reads hit the nearest cache and replica. A single global counter would add 100-200ms per cross-region write.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · A user creates a link in us-east and a friend in eu-west gets a 404. Why, and what do you do?</summary>

Replication lag means the code is not yet in eu-west's replica. The model is eventually consistent for new codes and strongly consistent from the origin region. Either accept the window, since links are usually shared minutes after creation, or fall back to a cross-region read of the code's origin region on a cache or replica miss. In an interview, state the trade-off explicitly.

</details>

<details>
<summary><strong>Q19 · Mid</strong> · How do custom aliases fit in without a second table or a new failure mode?</summary>

They share the same `url_mapping` table and `UNIQUE` constraint, with an `is_custom` flag. If the alias is taken, return **409 Conflict** and never silently remap. Enforce a minimum length or pattern at the API layer. Rate-limit and authenticate alias creation separately, since it is a prime target for namespace squatting.

</details>

### 📖 Sources

- IETF, [RFC 9110: HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110.html). Defines 301 as permanent and 302 as temporary, and lists 301 among the status codes caches may reuse by default while 302 is not.
- MDN, [301 Moved Permanently](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/301). A real 301 response with an explicit `Cache-Control: max-age`, showing that headers, not the status code, bound how long a redirect is reused.
- Markus Winand, [Use The Index, Luke: The Search Tree (B-Tree)](https://use-the-index-luke.com/sql/anatomy/the-tree). Why a balanced B-tree lookup stays a few levels deep even with millions of rows.
- Redis, [INCR](https://redis.io/docs/latest/commands/incr/) and [Replication](https://redis.io/docs/latest/operate/oss_and_stack/management/replication/). Atomic increments for counters, and Redis's default asynchronous replication, which is why a promoted replica can hold an older counter.
- Twitter, [Snowflake README](https://raw.githubusercontent.com/twitter-archive/snowflake/snowflake-2010/README.mkd). The 64-bit coordination-free ID: 41-bit timestamp, 10-bit machine ID and 12-bit sequence.

---

## 📚 Related Concepts

- [Caching](../CoreConcepts/Caching.md) — the L1 Redis cache, Zipfian hit-rate reasoning, TTL vs. URL expiration, and stampede protection on the hot read path.
- [Redis](../CoreConcepts/Redis.md) — the monotonic counter (`INCR` / batched `INCRBY`), the L1 cache, and Sentinel / Cluster for counter HA.
- [Sharding](../CoreConcepts/Sharding.md) — sharding the URL table by `hash(short_code)` and partitioning the counter space into disjoint per-region ranges.
- [Data Indexing](../CoreConcepts/DataIndexing.md) — the B-tree primary index on `short_code` and the separate `url_hash` index used for deduplication.
- [Consistent Hashing](../CoreConcepts/ConsistentHashing.md) — aligning cache and DB shards on the same key so skewed routing produces no hot nodes.
- [Networking](../CoreConcepts/Networking.md) — CDN/edge redirects and the 301-vs-302 browser-caching semantics that dictate the redirect type.
- [Scaling Reads](../SystemDesign/Patterns/ScalingReads.md) — the cache + read-replica pattern that absorbs the 1000:1 read-heavy load.
- [Bitly (HelloInterview breakdown)](../SystemDesign/ProblemBreakdowns/Bitly.md) — the source breakdown this doc expands on.
