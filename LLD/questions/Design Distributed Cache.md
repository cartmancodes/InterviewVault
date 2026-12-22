# 💾 Design Distributed Cache

> **Pattern**: Consistent Hashing / In-memory Store
> **Difficulty**: Medium

> **Summary**: A distributed cache stores key-value pairs in memory across a sharded cluster, serving `GET`/`SET`/`DELETE` in single-digit milliseconds to shield a slower durable store from read pressure and traffic spikes. The hard parts are keeping keys evenly spread as nodes join and leave (consistent hashing with virtual nodes), reclaiming memory intelligently when it fills (LRU eviction running alongside TTL expiry), surviving node failures without losing availability (replication with async / quorum / chain trade-offs), and taming hot keys and cache stampedes. Everything runs under eventual consistency between replicas, with multi-tier (L1 + L2) and multi-region topologies emerging as scale climbs from 1K to 1M+ RPS.

## 📋 Table of Contents

- [Understanding the Problem](#understanding-the-problem)
  - [Functional Requirements](#functional-requirements)
  - [Non-Functional Requirements](#non-functional-requirements)
- [Layman's Explanation](#laymans-explanation)
- [Core Entities](#core-entities)
- [API Design](#api-design)
- [High-Level Design](#high-level-design)
- [Deep Dives](#deep-dives)
  - [1. Consistent Hashing and the Ring](#1-consistent-hashing-and-the-ring)
  - [2. Eviction Policies: LRU, LFU, TTL, FIFO](#2-eviction-policies-lru-lfu-ttl-fifo)
  - [3. Replication and Availability](#3-replication-and-availability)
  - [4. Hot Keys: Read and Write Paths](#4-hot-keys-read-and-write-paths)
  - [5. Cache Consistency and Coherence](#5-cache-consistency-and-coherence)
- [Scaling Journey: 0 to Infinity](#scaling-journey-0-to-infinity)
  - [Stage 1: 0–1K RPS (MVP)](#stage-1-01k-rps-mvp)
  - [Stage 2: 1K–10K RPS](#stage-2-1k10k-rps)
  - [Stage 3: 10K–100K RPS](#stage-3-10k100k-rps)
  - [Stage 4: 100K–1M RPS](#stage-4-100k1m-rps)
  - [Stage 5: 1M+ RPS (Hyperscale)](#stage-5-1m-rps-hyperscale)
- [Insider Tips and Tricks](#insider-tips-and-tricks)
- [Expected Depth by Level](#expected-depth-by-level)
- [Related Concepts](#related-concepts)

---

## 🎯 Understanding the Problem

A distributed cache stores key-value pairs in memory across many machines, serving reads and writes in single-digit milliseconds. It is the classic performance layer that sits between application servers and the primary data store, reducing read pressure on slower durable systems while absorbing traffic spikes. The core tensions are keeping keys evenly spread across nodes as the cluster grows and shrinks, evicting data intelligently when memory is full, and surviving node failures without losing availability.

### Functional Requirements

**In scope:**
1. `SET(key, value)` — write a key-value pair into the cache
2. `GET(key)` — read the value for a key, returning a miss if absent or expired
3. `DELETE(key)` — remove a key explicitly
4. Configurable per-key TTL so entries expire automatically
5. Evict entries using an LRU policy when memory is full

**Out of scope (below the line):**
- Configurable cluster-wide cache size knobs
- Durability across process restarts (cache is ephemeral)
- Strong consistency guarantees
- Range queries, secondary indexes, or transactions

### Non-Functional Requirements

1. **Low latency** — p99 under 10 ms for GET and SET on the hot path
2. **High availability** — the cache must keep serving reads even during node failures; eventual consistency is acceptable
3. **Scalable** — target roughly 1 TB of data and 100K RPS, with headroom to grow an order of magnitude
4. **Even key distribution** — no single node holds a disproportionate share of keys or traffic
5. **Elastic** — adding or removing a node must move only a small fraction of keys, not reshuffle the whole dataset

---

## 🧒 Layman's Explanation

Picture a neighborhood of pantries. Instead of every house driving to the supermarket (the **database**) for flour, neighbors keep popular items stocked at home (the **cache nodes**). A fixed rule says which pantry holds which item (**consistent hashing**), so everyone knows where to look. When a pantry fills up, the least-used items go first (**LRU eviction**). Important items are also kept in a second pantry (**replication**), so one closure does not strand you.

```mermaid
flowchart LR
    A["Household<br/>(app server)"] -->|"which pantry has flour?"| B["House rule book<br/>(consistent hash ring)"]
    B --> C["Neighbor pantry<br/>(cache node)"]
    C -->|"copy kept next door"| D["Backup pantry<br/>(replica)"]
    C -->|"shelf empty"| E["Supermarket<br/>(database)"]
    style A fill:#EAF5FD
    style B fill:#FFF6C9
    style C fill:#DDF3EC
    style D fill:#DDF3EC
    style E fill:#EAF5FD
```

---

## 🔑 Core Entities

A distributed cache has a small but carefully chosen set of entities. They exist to make partitioning, lookup, and replication cheap.

| Entity | Description | Why it matters |
|---|---|---|
| **Key** | Opaque string (or bytes) used for placement and lookup | Hashed to a ring position; must have a uniform distribution |
| **Value** | Arbitrary bytes, typically small (bytes to KBs) | Sizing drives memory budget and network egress |
| **Node** | A single cache server (process + memory) holding a shard of the keyspace | Unit of failure, scale, and placement |
| **Ring** | Abstract circular hash space (e.g., 0 to 2^32-1) that nodes and keys both map onto | Decouples the number of nodes from the hash function |
| **Virtual Node (vnode)** | Multiple hash positions per physical node (typically 100–500) | Smooths load imbalance and shrinks the blast radius of add/remove |
| **Coordinator / Client Library** | The component that owns the ring topology and routes requests | Where the partitioning decision is actually made |

The **Ring** is the central abstraction. Keys hash to ring positions and are owned by the first node encountered clockwise. Virtual nodes sprinkle each physical node across the ring so that adding or removing a node moves only `1/N` of keys, not all of them.

---

## 🔌 API Design

The external API is intentionally narrow. Anything fancier belongs in the application, not the cache.

```
SET(key: string, value: bytes, ttl_seconds?: int) -> OK | ERROR
GET(key: string) -> { hit: bool, value?: bytes }
DELETE(key: string) -> OK | ERROR
```

Notes:
- `SET` is write-through to the owning node and its replicas. The response may return after the primary accepts the write (async replication) or after a quorum of replicas ack (stronger).
- `GET` resolves the owning node via the ring, then hits memory on that node. On a miss, the application is responsible for loading from the source of truth and calling `SET`.
- `DELETE` propagates to all replicas; stale reads during propagation are acceptable under eventual consistency.

Admin/ops APIs (`ADD_NODE`, `REMOVE_NODE`, `STATS`) exist but are out of the request path.

---

## 🏗️ High-Level Design

At 100K RPS and 1 TB of data, a single machine cannot hold everything in memory, so the cache must be sharded across a cluster. The flow:

1. **Client / Application Server** issues `GET` or `SET` to a client library that knows the ring.
2. **Client Library** hashes the key, walks the ring clockwise to find the owning virtual node, and sends the request directly to the corresponding **Cache Node**.
3. **Cache Node** handles the request in memory (hash table for lookup, doubly linked list for LRU ordering, min-heap or lazy scan for TTL expiry).
4. **Replicas** — each key lives on the primary plus `R-1` clockwise neighbors on the ring. Writes fan out to replicas asynchronously (or quorum-synchronously).
5. **Gossip / Membership Service** (or a configuration service like Zookeeper/etcd) keeps ring membership consistent so clients agree on who owns what.

```mermaid
graph TB
    subgraph Client["Application Tier"]
        APP[App Server]
        CL[Client Library<br/>ring + vnodes<br/>hash + route]
    end

    subgraph Cluster["Sharded Cache Cluster"]
        NA[(Node A<br/>primary shard)]
        NB[(Node B<br/>primary + replica)]
        NC[(Node C<br/>primary + replica)]
    end

    MEM[Membership Service<br/>gossip / etcd / Zookeeper]

    APP --> CL
    CL -->|"GET/SET owning vnode"| NA
    CL -->|"GET/SET owning vnode"| NB
    CL -->|"GET/SET owning vnode"| NC
    NA -.async / quorum replicate.-> NB
    NB -.async / quorum replicate.-> NC
    NC -.async / quorum replicate.-> NA
    MEM -->|ring topology| CL
    NA -.heartbeat.-> MEM
    NB -.heartbeat.-> MEM
    NC -.heartbeat.-> MEM

    style NA fill:#EAF5FD
    style NB fill:#EAF5FD
    style NC fill:#EAF5FD
    style CL fill:#DDF3EC
    style MEM fill:#FFF6C9
```

Key design calls:
- **Smart client** vs dumb client with a proxy: smart client saves a hop but couples applications to the ring; a proxy (e.g., Twemproxy, mcrouter) centralizes topology at the cost of one extra network hop.
- **In-memory data structures**: hash map for O(1) lookup, doubly linked list for O(1) LRU recency updates, optional skip list / sorted set for sorted structures.
- **Thread model**: single-threaded event loop per node (Redis model) sidesteps locking entirely; per-core sharding scales vertically.

---

## 🔬 Deep Dives

### 1. Consistent Hashing and the Ring

**Problem.** Plain modulo sharding (`hash(key) % N`) is catastrophic when `N` changes — nearly every key moves. At 1 TB that is hours of rewarming and a thundering herd on the origin.

**Idea.** Map both nodes and keys onto a large circular hash space. A key is owned by the nearest node clockwise. Adding a node `X` only steals the slice between `X` and its counterclockwise neighbor; removing a node hands its slice to the next clockwise neighbor. Only `1/N` of keys move, not all of them.

**Virtual nodes.** With only a handful of physical nodes, the ring is uneven — some nodes get huge arcs, some tiny. Solution: each physical node is represented by `V` hash positions. The textbook range of 100–500 is a starting point, but the right number depends on cluster size. With 3 physical nodes and only 3 vnodes each (9 total ring positions), hash collision clustering can still leave the ring badly unbalanced. With 100–300 vnodes per node, the distribution converges to near-uniform. A common production sweet spot for a cluster of ~10 nodes serving 100K RPS is 150 vnodes per node. The tradeoff: more vnodes means a larger routing table in the client library and more key migration work when a node joins or leaves. Profile the actual key distribution under your real access pattern — synthetic key sets often underestimate clustering.

**Implementation.** Each client stores a sorted array of `{ring_position, node_id}` tuples. A `GET` does a binary search (`O(log(N*V))`) for the first position ≥ `hash(key)`, wrapping around if needed. With 10 nodes and 150 vnodes each, the sorted array holds 1,500 entries — the binary search completes in ~11 comparisons.

**Rebalancing.** When a node joins, only keys in its new arc need to migrate. Background handoff streams these keys from the previous owner to the new node. During handoff, reads can be routed to either the previous owner or the new owner by marking the arc with a "join in progress" state. Both nodes serve reads for that arc until the handoff completes, preventing misses during the transition window. Once confirmed complete, the previous owner releases the arc.

```mermaid
sequenceDiagram
    participant CL as Client Library
    participant NEW as New Node X
    participant OLD as Previous Owner
    participant MEM as Membership Service

    NEW->>MEM: announce join (claims arc)
    MEM->>CL: ring update, arc = "join in progress"
    Note over CL,OLD: transition window — both serve reads for the arc
    OLD->>NEW: background handoff (stream arc keys)
    alt Read during handoff
        CL->>OLD: GET key in migrating arc
        OLD-->>CL: value (no miss)
    end
    NEW->>OLD: handoff complete (confirmed)
    OLD->>MEM: release arc
    MEM->>CL: ring update, X owns arc
    CL->>NEW: subsequent GET/SET route to X
```

### 2. Eviction Policies: LRU, LFU, TTL, FIFO

Memory is finite; something has to go. The policy choice matters because it shapes the hit rate under different workloads.

| Policy | Evicts | Best for | Data structure | Cost |
|---|---|---|---|---|
| **LRU** | Least recently used | Temporal locality (recent = relevant) | Hash map + doubly linked list | O(1) get/set |
| **LFU** | Least frequently used | Skewed popularity, long tail | Hash map + frequency buckets | O(1) with careful design (e.g., O(1) LFU paper) |
| **TTL** | Anything expired | Data with known freshness (sessions, tokens) | Expiry heap or lazy check on access | Lazy: O(1) amortized; active: O(log N) |
| **FIFO** | Oldest insertion | Simple, write-heavy workloads | Queue | O(1) |
| **Random** | Random entry | Memcached default; surprisingly good under uniform workloads | Array sampling | O(1) |

**LRU implementation** is the standard answer: an in-memory hash map points to nodes in a doubly linked list. On access, move the node to the head. On eviction, pop the tail. Both are O(1).

**Redis's approximate LRU.** Redis does not implement a true global LRU linked list — maintaining such a list would require a write on every GET, which is prohibitively expensive at scale. Instead, when eviction is needed, Redis samples a configurable number of keys (default: 5, tunable via `maxmemory-samples`) and evicts the least recently used among the sample. Increasing `maxmemory-samples` to 10 brings the approximation closer to true LRU at the cost of more CPU per eviction decision. This approximation is good enough for most workloads but means a key accessed 60 seconds ago might survive while one accessed 55 seconds ago gets evicted, depending purely on sampling luck.

**TTL handling** is orthogonal to eviction: lazy expiration checks TTL on access; active expiration samples a few keys per tick and evicts expired ones (Redis does both). A pure expiry heap is correct but costs O(log N) per insert and doesn't scale to many keys. Importantly, TTL expiry and LRU eviction are independent mechanisms — a key can be LRU-evicted before its TTL expires (memory pressure), or it can sit in memory past its TTL until it is lazily reclaimed on next access.

The lifecycle of a single entry makes the two independent reclamation paths explicit — a `GET` miss can mean never-set, TTL-expired, or LRU-evicted:

```mermaid
stateDiagram-v2
    [*] --> Absent: never SET
    Absent --> Present: SET (with optional TTL)
    Present --> Present: GET (move to LRU head)
    Present --> ExpiredLazy: TTL elapsed (still in memory)
    ExpiredLazy --> Absent: lazy reclaim on GET / active sampler
    Present --> Absent: LRU eviction (TTL not elapsed)
    Present --> Absent: explicit DELETE
    Absent --> [*]
```

**Cache stampede prevention.** When a heavily read cache entry expires, all concurrent readers simultaneously miss and hammer the origin — the classic thundering herd. Request coalescing (single-flight) is the standard solution: one thread fetches from origin while the rest wait on its result. A lesser-known alternative is XFetch / probabilistic early expiration: as an entry approaches its TTL, a small random fraction of reads are artificially treated as misses and trigger a background refresh. The probability of an early refresh increases as the remaining TTL shrinks. This amortizes the refresh cost over time and avoids the synchronized expiry spike without requiring explicit lock coordination, making it especially useful in distributed environments where coordinating a single-flight lock across processes is complex.

> 💡 **Single-flight collapses a miss storm into one origin call.** If 1,000 clients miss the same expired key in the same millisecond, only the first loader touches the origin; the rest block on its result and are served the freshly loaded value.

```mermaid
sequenceDiagram
    participant C1 as Client 1
    participant C2 as Clients 2..1000
    participant CACHE as Cache Node
    participant DB as Origin (Source of Truth)

    C1->>CACHE: GET key
    CACHE-->>C1: MISS (expired)
    C2->>CACHE: GET key (concurrent)
    CACHE-->>C2: MISS (expired)
    Note over CACHE: single-flight — one loader wins the key
    C1->>DB: load from origin
    C2->>CACHE: wait on in-flight loader
    DB-->>C1: value
    C1->>CACHE: SET key (fresh)
    CACHE-->>C2: served fresh value (no origin hit)
```

**Scan resistance.** A single full-table scan can blow out pure LRU. Variants like LRU-K (track the K most recent accesses per key, evict the key with the oldest K-th access), 2Q (a probationary queue for new entries before they enter the main LRU), and ARC (adaptive replacement cache that balances recency and frequency dynamically) all provide better protection for workloads that mix sequential scans with a stable working set.

### 3. Replication and Availability

A single-copy cache loses data (and serves misses under load) the moment a node dies. Replication solves availability; it introduces consistency questions.

**Placement.** Each key lives on the primary plus the next `R-1` clockwise nodes on the ring (typically `R=2` or `R=3`). This is the same rule used by Dynamo/Cassandra.

**Write amplification.** Replication has a bandwidth cost that is easy to overlook when designing for read throughput. Every `SET` replicates to `R` nodes. At 100K SET/s with R=3 and an average value size of 1 KB, the cluster is doing 300K write operations per second and moving 300 MB/s of write traffic in aggregate. Many cache designs focus only on read throughput and are surprised when write-heavy workloads saturate the primary node's outbound NIC before its CPU. Benchmark both read and write paths. For write-intensive patterns (counters, session updates), prefer write coalescing — for example, accumulate increments client-side and flush with `INCRBY` — to reduce amplification at the cost of slightly stale intermediate values.

**Replication modes:**
- **Async (leader/follower).** Primary acks the write immediately; propagates to replicas in the background. Low latency, but replicas can lag. A crash after ack but before replication loses that write.
- **Sync quorum.** Write returns after `W` of `R` replicas ack; reads query `R` of `R` and pick the latest. With `W + R > N`, you get read-your-writes. Higher latency, stronger guarantees.
- **Chain replication.** Writes flow head-to-tail through an ordered chain; only the tail acks the client. Reads hit the tail exclusively. This provides strong consistency (reads always see the latest committed write) and simplifies failure handling, but tail latency is determined by the slowest node in the chain. A slow or flapping middle node stalls all writes behind it, making chain replication less suitable for latency-sensitive caches unless the chain is kept short (2–3 nodes).

The sync-quorum write shows why `W + R > N` yields read-your-writes — a later read of `R` replicas is guaranteed to overlap the `W` that acked the write and picks the latest version:

```mermaid
sequenceDiagram
    participant CL as Client
    participant P as Primary (replica 1)
    participant R2 as Replica 2
    participant R3 as Replica 3

    Note over CL,R3: SET with N=3, W=2 (quorum)
    CL->>P: SET key = v2
    P->>R2: replicate v2
    P->>R3: replicate v2
    R2-->>P: ack
    Note over P: W=2 reached (primary + R2)
    P-->>CL: SET OK
    Note over R3: R3 may still lag briefly
    CL->>P: GET key (reads R of R, picks latest)
    P->>R2: read
    P->>R3: read
    P-->>CL: v2 (quorum overlap guarantees latest)
```

**Failure detection.** Nodes gossip heartbeats; after `T` missed beats a node is marked down and its arc of the ring is reassigned to replicas until it returns or is replaced. Tuning `T` trades false positives (flapping) vs. detection latency.

**Anti-entropy.** Replicas that diverge during network partitions need reconciliation. Merkle trees provide an efficient mechanism: each node maintains a Merkle tree over its keyspace, and two nodes can identify divergent key ranges by comparing tree hashes top-down in O(log N) round trips rather than exchanging full key lists. Periodic full syncs (hash comparison + transfer) are a simpler fallback but incur proportionally higher cost as keyspace grows.

### 4. Hot Keys: Read and Write Paths

A small number of keys can receive a disproportionate share of traffic (the "Justin Bieber problem"). A single node saturates while others sit idle.

**Hot keys on reads:**
- **Replicate more.** Increase `R` just for hot keys, or replicate them to every node.
- **Client-local cache.** Application-side LRU caches the hottest items locally for hundreds of milliseconds. A small in-process L1 cache (~50–500 MB, 500ms–5s TTL) typically achieves 60–80% hit rate for temporal hot keys. The remaining misses go to the distributed L2 cluster, which might catch another 90%. Combined, origin load drops to roughly `(1 - 0.7) × (1 - 0.9) = 3%` of raw traffic. This multiplicative effect means L1 is disproportionately valuable for the hottest keys. The downside is per-process staleness windows; skip L1 for data where consistency matters (inventory counts, account balances).
- **Read-only fan-out.** Proxy layer fans reads across replicas round-robin.
- **Request coalescing.** Single-flight pattern: if 1,000 clients miss the same key simultaneously, only one loader actually hits the origin; the others wait on its result.

**Hot keys on writes:**
- **Sharding a hot key.** Split the value across `K` sub-keys (`user:123:counter:0..K`) and aggregate on read. Useful for counters, leaderboards.
- **Write coalescing / batching.** Merge writes in a small window before flushing (e.g., `INCRBY` merges 1,000 increments into one write operation, reducing both network round trips and replication fan-out by 3× at R=3).
- **Write-through to a dedicated hot-key shard** so the rest of the cluster is unaffected.

**Detection.** Track per-key QPS with a frequency sketch. Count-Min Sketch is the standard building block but over-counts due to hash collisions, which causes false positives in hot-key promotion. HeavyKeeper is a more accurate alternative for top-K detection: it uses a count-with-decay structure that naturally shrinks estimates for non-hot keys, achieving lower error rates than Count-Min at the same memory budget. Promote anything crossing a threshold to the hot-key handling path dynamically.

### 5. Cache Consistency and Coherence

The cache and the source of truth can drift. Which direction drift is allowed matters.

**Patterns:**
- **Cache-aside (lazy).** App reads cache, on miss loads from DB and sets cache. Simple, but stale entries linger until TTL. Two concurrent writers can race: Thread A reads from DB, Thread B writes a new value to DB and deletes the cache entry, then Thread A sets the old value back into cache — leaving a stale entry that survives until TTL despite an explicit invalidation. This race is subtle but real in high-concurrency environments.
- **Write-through.** App writes cache and DB atomically (cache in front, or write to cache which writes to DB). Strong consistency, slower writes.
- **Write-behind.** App writes cache only; cache asynchronously flushes to DB. Fast, but durability risk if cache dies before flush.
- **Read-through.** Cache handles misses itself by loading from DB. Centralizes logic but couples cache to DB schema.

> ⚠️ **Cache-aside has a subtle stale-write race.** A reader that fetched the old DB value before an invalidation can re-populate the cache *after* the `DELETE`, leaving a stale entry that survives until TTL despite an explicit invalidation. This is subtle but real under high concurrency.

```mermaid
sequenceDiagram
    participant A as Thread A (reader)
    participant DB as Database
    participant CACHE as Cache
    participant B as Thread B (writer)

    A->>DB: read key (gets old value)
    Note over A: A is slow to write cache
    B->>DB: write new value
    B->>CACHE: DELETE key (invalidate)
    A->>CACHE: SET key = old value
    Note over CACHE: stale entry now survives until TTL
```

**Invalidation.** "There are only two hard things in computer science: cache invalidation and naming things." Options:
- TTL — simple, always eventually correct, but bounded staleness.
- Explicit `DELETE` on write — correct if the app is disciplined, but still racy under cache-aside: even with a `DELETE` after every DB write, a concurrent reader that fetched the old value before the `DELETE` will re-populate the cache with stale data immediately after the `DELETE` completes.
- Change-data-capture (CDC) — tail the DB's binary replication log (e.g., MySQL binlog, Postgres logical replication), detect committed writes, and emit invalidation or update events to the cache. CDC invalidation is robust because it is derived from the durable commit record rather than application logic; it survives application bugs, direct DB writes, and multi-service ownership of the same table. The tradeoff is infrastructure complexity: you need a reliable CDC pipeline (Debezium, Maxwell, AWS DMS) and a way to map DB row changes to cache keys.

**Key naming as operational infrastructure.** In a shared cache cluster, every service should namespace its keys with a colon-separated prefix (e.g., `auth:session:{userId}`, `product:price:{productId}`). This enables `SCAN MATCH "auth:*" COUNT 100` for targeted debugging, pattern-based TTL enforcement, and safe keyspace event subscriptions. Without conventions, a memory dump is uninterpretable and selective invalidation becomes a grep exercise. Some teams maintain a key registry in their repo documenting TTL policy and owning service per prefix.

**Within the cache cluster**, eventual consistency between replicas is the norm. If stronger is needed, use quorum reads/writes or expose a versioning API (`CAS(key, expected_version, new_value)`) that rejects conflicting writes.

---

## 📈 Scaling Journey: 0 to Infinity

The cache's scaling story is driven by two axes: **memory footprint** (forcing sharding) and **request rate** (forcing replication, tiering, and geo-distribution). Each stage fixes the previous stage's dominant failure mode.

```mermaid
graph LR
    S1["Stage 1<br/>0–1K RPS<br/>Single Redis<br/>cache-aside + TTL"]
    S2["Stage 2<br/>1K–10K RPS<br/>Primary + read replica<br/>client-side failover"]
    S3["Stage 3<br/>10K–100K RPS<br/>Consistent-hash cluster<br/>vnodes + gossip"]
    S4["Stage 4<br/>100K–1M RPS<br/>L1 + L2 multi-tier<br/>hot-key + CDC invalidation"]
    S5["Stage 5<br/>1M+ RPS<br/>Cluster per region<br/>edge CDN + global plane"]

    S1 -->|"RAM ceiling / deploy herd"| S2
    S2 -->|"working set outgrows one box"| S3
    S3 -->|"hot keys saturate one shard"| S4
    S4 -->|"traffic + data span regions"| S5

    style S1 fill:#FCE5EA
    style S3 fill:#FFF6C9
    style S5 fill:#DDF3EC
```

### Stage 1: 0–1K RPS (MVP)

**Goal.** Unblock development. Working cache with near-zero ops overhead.

**Architecture.** A single Redis or Memcached instance, a few GB of memory, one machine. Application uses cache-aside with a standard client library. TTL for invalidation. No replication, no sharding.

**What you skip.** Consistent hashing (only one node), replication (cache can be cold-started from the DB), monitoring beyond a basic dashboard, hot-key handling.

**Failure mode → next stage.** Single-node RAM hits its ceiling and/or the instance dies during a deploy, causing a thundering herd on the DB.

### Stage 2: 1K–10K RPS

**Goal.** Survive a node failure without taking down the origin; absorb a read-heavy workload.

**Architecture.** Primary Redis + one read replica behind a client-side failover. Reads can go to either replica (stale reads allowed); writes always go to the primary. Standard cache-aside pattern with per-key TTLs. Add basic observability: hit rate, eviction rate, memory pressure, p99 latency.

**What you skip.** Sharding (one machine still fits the working set), consistent hashing, multi-tier caching.

**Failure mode → next stage.** Working set outgrows one machine's RAM, evictions spike, hit rate collapses. A single primary also becomes a write bottleneck.

### Stage 3: 10K–100K RPS

**Goal.** Scale horizontally without massive data movement when adding capacity.

**Architecture.** Consistent-hash sharded cluster (Redis Cluster, or a fleet of Redis/Memcached nodes fronted by a smart client or a proxy like mcrouter/Twemproxy). Each physical node holds 100–500 virtual nodes to smooth distribution. Each shard has one or two replicas for HA. A membership service (gossip in Redis Cluster, or Zookeeper/etcd for proxies) keeps topology in sync. Introduce health checks, automatic failover, and background key migration for node add/remove.

**What you skip.** Client-local L1 caches, hot-key replication, cross-region replication.

**Failure mode → next stage.** A handful of keys account for a disproportionate share of traffic. One shard saturates its NIC or CPU while peers idle. Tail latency spikes on the hot shard.

### Stage 4: 100K–1M RPS

**Goal.** Flatten hot-key skew; shave another order of magnitude off origin load.

**Architecture.** Multi-tier caching. **L1** is a small in-process LRU in each application server (tens of MB, 100–500 ms TTL). **L2** is the distributed sharded cluster from Stage 3. Promote detected hot keys (via a Count-Min sketch of per-key QPS) to every node in the cluster, or to a dedicated hot-key replica set. Introduce request coalescing / single-flight at the L1 layer so that cache-miss storms collapse into a single origin call. Add CDC-based invalidation for keys where TTL-only staleness is unacceptable.

**What you skip.** Geo-replication, cross-region conflict resolution.

**Failure mode → next stage.** Traffic and data now span regions. Cross-region cache misses pay 100+ ms WAN round trips. A regional failure takes out an entire user population.

### Stage 5: 1M+ RPS (Hyperscale)

**Goal.** Serve reads at local-region latency globally while surviving a region failure.

**Architecture.** A cache cluster per region, each with its own consistent-hash ring and replicas. Writes follow the primary-region model (writes home to the record's home region; other regions invalidate on CDC) or an active-active model with conflict resolution (last-write-wins with vector clocks or CRDT-backed counters for hot aggregates). L1 client-local caches remain in every app tier. Hot keys are replicated to every region. A global control plane handles cluster membership, capacity planning, and region-aware routing. For the most extreme hot keys (e.g., a viral post), serve from an edge cache (CDN) with short TTLs plus proactive invalidation. Observability expands to per-region hit-rate and cross-region replication lag dashboards. Run continuous chaos tests (kill a replica, kill a shard, partition a region) to validate assumptions.

---

## 💡 Insider Tips and Tricks

### Redis Does Not Implement Exact LRU — It Uses Approximation

Redis's LRU eviction is not a true LRU. Instead of maintaining a global LRU linked list (which would require a write on every access), Redis samples a configurable number of keys (default: 5, tunable via `maxmemory-samples`) and evicts the least recently used among the sample. This approximation is good enough for most workloads but can be surprising: a key that was last accessed 60 seconds ago might survive eviction while a key accessed 55 seconds ago gets evicted, depending on which keys were sampled. If exact LRU semantics matter (e.g., for compliance or billing data), maintain your own LRU structure at the application layer or use a dedicated cache that tracks access order exactly.

### The Thundering Herd on Cache Expiry Is Solved by Probabilistic Early Expiration

When a heavily read cache entry expires, all concurrent readers simultaneously miss and hammer the origin — the classic thundering herd. The standard solution is request coalescing (single-flight), but there's an often-missed alternative: XFetch / probabilistic early expiration. As a cache entry approaches its TTL, a small random fraction of reads are artificially treated as misses and trigger a background refresh. The probability increases as the entry ages. This amortizes the refresh cost over time and prevents the synchronized expiry spike without requiring explicit lock coordination.

### Consistent Hashing with Too Few Virtual Nodes Creates Load Skew

The textbook says "use virtual nodes." The nuance is the count. With 3 physical nodes and only 3 vnodes each (9 total positions), the ring can still be badly unbalanced due to hash collision clustering. With 100–300 vnodes per node, the distribution converges to near-uniform. The tradeoff: more vnodes means larger routing tables in the client library and more work during rebalancing when a node joins. For a cluster of ~10 nodes serving 100K RPS, 150 vnodes per node is a common production sweet spot. Profile the actual key distribution under your access pattern; synthetic key sets often underestimate clustering.

### Key Naming Conventions Are Operational Infrastructure

In a shared Redis cluster, every service should namespace its keys with a colon-separated prefix (e.g., `auth:session:{userId}`, `product:price:{productId}`). This is not just aesthetics: it enables bulk operations like `SCAN MATCH "auth:*" COUNT 100` for debugging, pattern-based TTL enforcement, and safe key-space event subscriptions. Without conventions, a Redis memory dump becomes uninterpretable and selective cache invalidation becomes a grep exercise. Some teams go further and codify a key registry in their repo, with TTL policy and owning service documented per prefix.

### Cache Warming Prevents Post-Deploy Cold Starts

When you deploy a new cache node or restart after a maintenance window, the cache is empty. For the first few minutes, every request is a miss, flooding the downstream database. For latency-sensitive services, this brief cold-start can trigger alerts and user-visible degradation. The mitigation is proactive cache warming: before the new node goes live, a warming process reads popular keys from the origin (or from a sibling cache node) and populates the new node. For recommendation and ML feature caches, the warm-up script runs the previous hour's top-N lookup patterns. The window of degradation shrinks from minutes to seconds.

### Eviction and TTL Expiry Are Two Separate Code Paths

A common misconception: "TTL expiry evicts the key." In most cache implementations (Redis included), TTL expiry and LRU eviction are orthogonal mechanisms. A key can be expired-but-not-yet-deleted (lazy expiry: only removed when next accessed or when the active expiry sampler picks it up). Meanwhile, LRU eviction can delete a key that has NOT expired yet because the cache is under memory pressure. This means a `GET` that returns a miss could be: (a) never-set, (b) TTL-expired, or (c) LRU-evicted despite having time left on its TTL. If your application needs to distinguish these cases (e.g., for metrics), you need explicit tagging or a side channel, not just the GET response.

### Write Amplification Is Proportional to Your Replication Factor

Every `SET` to a key replicates to `R` nodes. At 100K SET/s with R=3, you're doing 300K write operations per second across the cluster. This matters for NIC saturation: if your average value is 1KB, that's 300MB/s of write traffic. Many cache designers focus only on read throughput and are surprised when write-heavy workloads saturate the primary node's outbound bandwidth before its CPU. Benchmark both paths. For write-intensive patterns (counters, session updates), consider write coalescing (batch increments, INCRBY instead of SET) to reduce amplification at the cost of slightly stale intermediate values.

### Multi-Tier Caching (L1 + L2) Changes Your Hit Rate Math Dramatically

An in-process L1 cache (a small LRU map in the application server, ~50–500MB, 500ms–5s TTL) typically achieves 60–80% hit rate for temporal hot keys. The remaining misses go to L2 (the distributed Redis cluster), which might catch another 90% of misses. Combined, origin load drops from 100% to roughly 100% × (1-0.7) × (1-0.9) = 3% of raw traffic. This multiplicative effect means L1 is disproportionately valuable for the hottest keys. The downside is staleness: L1 TTLs are short but still create per-process inconsistency windows. For data where consistency matters (inventory counts, account balances), skip L1 and read from L2 directly.

---

## 🎓 Expected Depth by Level

| Level | Expectation |
|---|---|
| **Mid** | Knows cache-aside vs. write-through, LRU mechanics (hash map + DLL), and can draw a single-region Redis cluster with replicas. Can discuss TTL-based invalidation. May handwave sharding. |
| **Senior** | Can derive consistent hashing from first principles, explain why virtual nodes matter, reason about replication factor vs. quorum, and articulate hot-key trade-offs (replication, client-local caching, request coalescing). Knows when to pick LRU vs LFU vs TTL. Discusses failure detection and graceful degradation. |
| **Staff** | Designs multi-tier (L1 in-process + L2 distributed) and multi-region topologies; reasons precisely about consistency models (eventual, quorum, CAS, CRDTs); discusses CDC-based invalidation vs. TTL trade-offs; quantifies hit rate, memory budget, and NIC/CPU saturation per node; addresses operational concerns like rolling upgrades, key migration during scale-out, and chaos testing. Can name concrete systems (Dynamo, Cassandra, Redis Cluster, mcrouter, Twemproxy) and articulate why each made the choices it did. |

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · A cache holds 2 entries. You SET A, SET B, GET A, then SET C. Which key is evicted, and what makes that O(1)?</summary>

**B** is evicted. The GET touched A, so B became the least recently used. LRU keeps a **hash map pointing into a doubly linked list** ordered by access: every access moves the node to the head and eviction pops the tail, both O(1). Real systems often approximate this. Redis samples a few keys (5 by default) and evicts the least recently used of the sample, because a true LRU list costs more memory.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · A key was set with a 60-second TTL 90 seconds ago, and nobody has read it since. Is it still in memory?</summary>

Possibly. Expiry is enforced two ways. **Lazy (passive)** expiry checks the TTL when the key is read and deletes it if it has passed, so a read can never return it. **Active** expiry is a background sampler: it picks keys at random from those that carry a TTL and removes any that have expired. Until a sample happens to include this key, it still takes memory even though no read will return it. Redis does both, so dead keys are reclaimed without ever scanning the whole keyspace.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · If you double the replicas, does the cache hold more data? What if you double the shards?</summary>

More **replicas** store the same data more times. Capacity does not grow, but you survive node failures and can spread reads of the same keys. More **shards** split the keyspace finer, so capacity and write throughput grow, but each slice still lives on one primary and is lost with it unless it has a replica. At about 1 TB this design must shard, since no single machine's memory holds it, and it replicates each shard (primary plus `R-1` neighbours, typically R=2 or 3) for availability. Replicas cost memory too: R=3 means storing about 3 TB in total.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · Why not shard with <code>hash(key) % N</code>?</summary>

When `N` changes, nearly every key maps to a different node. At 1 TB that means hours of rewarming and a thundering herd on the origin. **Consistent hashing** places nodes and keys on a ring, and a key belongs to the nearest node clockwise. Adding or removing a node moves only about `1/N` of the keys.

</details>

### 📐 Requirements and Core Design

<details>
<summary><strong>Q5 · Mid</strong> · What are the requirements and scale for the distributed cache, and what do they imply?</summary>

Operations are `SET`, `GET` and `DELETE`, with per-key TTL and LRU eviction. The targets are p99 under 10 ms, roughly **1 TB of data and 100K RPS**, high availability with eventual consistency acceptable, and even key distribution. Durability across restarts and strong consistency are out of scope. 1 TB cannot fit on one machine's memory, so the cache must be sharded, and availability forces replication.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · What are virtual nodes and how many do you use?</summary>

Each physical node is placed at many positions on the ring. With 3 nodes and 3 vnodes each, the ring can still be badly unbalanced. With 100-300 vnodes per node it becomes near-uniform. A good sweet spot is **150 vnodes per node for about 10 nodes**, which gives a 1,500-entry sorted array and a binary search of about 11 comparisons. The trade-off is a larger routing table and more, smaller arcs to hand off on join or leave, so profile real access patterns.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · Smart client or proxy? Which do you pick?</summary>

A smart client library holds the ring, hashes the key and calls the owning node directly. That saves a hop but couples every application to the ring topology. A proxy such as Twemproxy or mcrouter centralizes topology at the cost of one extra network hop. A membership service (gossip, etcd or Zookeeper) keeps ring views consistent either way.

</details>

<details>
<summary><strong>Q8 · Staff</strong> · Redis Cluster does not use a hash ring. How does it place keys, and what does that change?</summary>

It splits the keyspace into **16,384 hash slots**: slot = CRC16(key) mod 16384, and each primary owns a set of slots. Adding a node moves some slots to it, and clients that hit the wrong node get a `MOVED` or `ASK` redirect and update their slot map. Fixed slots give the same benefit as virtual nodes, small units that can move between nodes, with a small explicit routing table. The catch is that multi-key operations work only when every key hashes to the same slot, which you force with hash tags such as `{user:123}`. So calling Redis Cluster "consistent hashing" is loose: it is slot-based partitioning.

</details>

### 🧠 Eviction and Expiry

<details>
<summary><strong>Q9 · Senior</strong> · How does Redis evict, and what does that mean for a key accessed 55 seconds ago?</summary>

With an LRU `maxmemory-policy` set (the default policy is `noeviction`, which rejects writes when memory is full), Redis uses **approximate LRU**. When it needs to evict, it samples a number of keys (default 5, set by `maxmemory-samples`) and evicts the least recently used among them. A key accessed 55 seconds ago may be evicted while one accessed 60 seconds ago survives, purely by sampling luck. Raising samples to 10 gets very close to true LRU at more CPU per decision.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · A GET misses. List every reason, and how TTL and LRU interact.</summary>

The key was never set, its TTL elapsed, it was LRU-evicted under memory pressure, or it was explicitly deleted. TTL expiry and LRU eviction are **independent mechanisms**. A key can be evicted before its TTL, or sit in memory past its TTL until it is lazily reclaimed on the next access or by the active sampler. Redis does both lazy and active expiry.

</details>

<details>
<summary><strong>Q11 · Staff</strong> · A full-table scan wipes out your cache hit rate. Why, and what do you change?</summary>

Pure LRU treats every scanned item as recently used, pushing the stable working set out. Use a scan-resistant policy: **LRU-K** evicts by the K-th most recent access, **2Q** puts new entries in a probationary queue first, and **ARC** adapts between recency and frequency. LFU is also an option for skewed popularity with a long tail. Memcached's segmented LRU works on the same idea: new items enter a HOT queue, and only items hit at least twice count as active and move to WARM.

</details>

### 🔁 Replication and Failure

<details>
<summary><strong>Q12 · Senior</strong> · Compare async, sync quorum and chain replication for a cache.</summary>

**Async** acks the write immediately and replicates in the background. It is the lowest latency, but a crash after the ack and before replication loses that write. **Sync quorum** acks after `W` of the `N` replicas respond. With `W + R > N` (where `R` is the number of replicas a read consults) every read overlaps the latest acknowledged write, at higher latency. **Chain replication** gives strong consistency by reading from the tail, but one slow middle node stalls all writes, so keep chains to 2-3 nodes. For a latency-sensitive cache, async or a small quorum fits best.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · Replication is on and writes are 100K/sec. What do you worry about?</summary>

**Write amplification**. With R=3 and 1 KB values, 100K SET/s becomes 300K write operations/sec and about 300 MB/s of write traffic. Write-heavy loads can saturate the primary's outbound NIC before its CPU. Benchmark the write path and not just reads. For counters and session updates, coalesce writes (for example client-side increments flushed with `INCRBY`) at the cost of slightly stale intermediate values.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · A node dies, then a new node joins. Walk through failure detection and rebalancing without a miss storm.</summary>

Nodes gossip heartbeats. After `T` missed beats a node is marked down and its arc goes to replicas. Tuning `T` trades false positives and flapping against detection latency. When a new node joins, the arc is marked "join in progress", both the old owner and new node serve reads, and the old owner streams the arc's keys in the background. After handoff is confirmed, the old owner releases the arc. Diverged replicas after a partition can be reconciled with **Merkle trees**, which Dynamo uses for anti-entropy.

</details>

### 🔥 Hot Keys and Consistency

<details>
<summary><strong>Q15 · Staff</strong> · One key gets a huge share of traffic. How do you handle reads and writes?</summary>

For reads: raise the replication factor for that key or replicate it to every node, add a small client-local L1 cache, and use **single-flight** so one loader hits the origin on a miss. For example, an L1 with ~70% hits and an L2 catching 90% of the rest, leaving about `(1 - 0.7) × (1 - 0.9) = 3%` of raw traffic at the origin. For writes: split the key into `K` sub-keys and aggregate on read, batch with `INCRBY`, or give it a dedicated shard. Detect hot keys with a frequency sketch, and HeavyKeeper over-counts less than Count-Min.

</details>

<details>
<summary><strong>Q16 · Senior</strong> · A hot key expires and 1,000 clients miss at once. What do you do?</summary>

This is a **cache stampede**. With single-flight, one loader fetches from the origin while the others wait on its result. Facebook's memcache does this with leases, handing out a fill token for a key at most once every 10 seconds and telling other clients to wait briefly. Alternatively, **XFetch** (probabilistic early expiration) refreshes the entry slightly before the TTL, with higher probability as expiry nears. XFetch avoids a lock across processes, which is hard to coordinate in a distributed setting.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · How can cache-aside leave a stale entry even though you delete the key on every write?</summary>

Thread A reads the old value from the DB. Thread B writes the new value and deletes the cache entry. Then A, slow to finish, `SET`s the old value, which now survives until TTL. TTL bounds the staleness. To close the race itself, make the fill conditional: **lease tokens** (as in Facebook's memcache, where a `DELETE` invalidates the lease so A's late `SET` is rejected) or a version check so an older value cannot overwrite a newer one. **CDC** (tailing the binlog or logical replication) solves a different problem: invalidations are derived from the durable commit record, so they are never missed because of app bugs or direct DB writes. It adds pipeline complexity and a row-to-key mapping, and on its own it does not stop a slow reader's stale fill.

</details>

<details>
<summary><strong>Q18 · Mid</strong> · Cache-aside, write-through or write-behind: which do you use here, and why?</summary>

**Cache-aside** is the default: the app reads the cache, loads from the DB on a miss and fills the cache, so only data that is actually read takes up memory. Its weakness is staleness until TTL or an explicit delete. **Write-through** writes the cache and DB together, so reads stay fresh at the cost of slower writes and caching data nobody reads. **Write-behind** writes only the cache and flushes to the DB later, which is fast but loses writes if a cache node dies first. Because this cache is ephemeral and eventual consistency is acceptable, cache-aside with TTLs fits, and write-behind is ruled out for anything that must not be lost.

</details>

### 📖 Sources

- Redis, [Key eviction](https://redis.io/docs/latest/develop/reference/eviction/), [EXPIRE](https://redis.io/docs/latest/commands/expire/) and the reference [redis.conf](https://raw.githubusercontent.com/redis/redis/unstable/redis.conf). Approximated LRU and `maxmemory-samples`, passive and active expiry, and the `noeviction` default policy.
- Redis, [Cluster specification](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/). The 16,384 hash slots, CRC16 key mapping, `MOVED` and `ASK` redirects, and hash tags for multi-key operations.
- DeCandia et al. (Amazon), [Dynamo: Amazon's Highly Available Key-value Store](https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf). Consistent hashing with virtual nodes, replication to successor nodes, gossip membership and Merkle-tree anti-entropy.
- Nishtala et al. (Facebook), [Scaling Memcache at Facebook](https://www.usenix.org/system/files/conference/nsdi13/nsdi13-final170_update.pdf). Leases that reject stale sets after a delete and throttle thundering herds.
- Memcached, [Performance and Efficiency](https://docs.memcached.org/serverguide/performance/) and [the segmented LRU notes](https://github.com/memcached/memcached/blob/master/doc/new_lru.txt). Per-slab-class LRU eviction from the tail, and the HOT, WARM and COLD queues.

---

## 📚 Related Concepts

- [Caching](../CoreConcepts/Caching.md) — cache-aside, write-through/behind, read-through patterns and invalidation strategies.
- [Consistent Hashing](../CoreConcepts/ConsistentHashing.md) — the ring, virtual nodes, and `1/N` key movement on node add/remove.
- [Redis](../CoreConcepts/Redis.md) — approximate LRU, `maxmemory-samples`, lazy vs active TTL expiry, single-threaded event loop.
- [Sharding](../CoreConcepts/Sharding.md) — partitioning the keyspace across cache nodes.
- [Networking](../CoreConcepts/Networking.md) — smart client vs proxy hop, NIC saturation under write amplification.
- [Caching (deep dive)](../SystemDesign/CoreConcepts/Caching.md) — eviction policies and hit-rate trade-offs in depth.
- [Redis (deep dive)](../SystemDesign/DeepDives/Redis.md) — data structures, replication, and cluster mode internals.
- [Distributed Cache (HelloInterview breakdown)](../SystemDesign/ProblemBreakdowns/DistributedCache.md) — the source breakdown this doc expands on.
- [Scaling Reads](../SystemDesign/Patterns/ScalingReads.md) — caching tiers and read-replica strategies for read-heavy workloads.
- [Dealing With Contention](../SystemDesign/Patterns/DealingWithContention.md) — single-flight, locks, and coalescing to tame hot keys and stampedes.
