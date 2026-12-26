# 🔥 Design YouTube Top K Videos

> **Pattern**: Streaming Aggregation / Heavy Hitters
> **Difficulty**: Hard

> **Summary**: Top-K answers one question fast — "what are the K most-viewed videos over a given time window?" — against YouTube-class write volume (~700K events/sec average, multi-million at peak) with tens-of-milliseconds p99 reads and sub-minute freshness. A naive `GROUP BY` melts at scale, so the mature design is a streaming pipeline: client beacons → Kafka partitioned by `video_id` → a Flink stream processor maintaining per-window counters → a materialized rollup store → a Redis/CDN cache the read path hits directly. The hard trade-offs are approximate counting (Count-Min Sketch + Space-Saving) to bound memory, tiered time-window rollups, hot-key mitigation for viral videos, and MapReduce-style fan-in across shards.

## 📋 Table of Contents
- [Understanding the Problem](#understanding-the-problem)
- [Layman's Explanation](#laymans-explanation)
- [Core Entities](#core-entities)
- [API Design](#api-design)
- [High-Level Design](#high-level-design)
- [Deep Dives](#deep-dives)
- [Scaling Journey: 0 to Infinity](#scaling-journey-0-to-infinity)
- [Insider Tips and Tricks](#insider-tips-and-tricks)
- [Expected Depth by Level](#expected-depth-by-level)
- [Related Concepts](#related-concepts)

---

## 🎯 Understanding the Problem

The goal is to build a service that answers a single question fast: "What are the K most-viewed videos over some time window?" Users are browsing a "Trending" page, an analytics dashboard, or a recommendation surface, and they expect the list back in milliseconds. The problem looks trivial at small scale (a single SQL `GROUP BY` will do), but the naive solution falls apart at YouTube-level throughput. The hard part is reconciling three simultaneously demanding constraints: massive write volume, low-latency reads, and correctness over many time windows.

### Functional Requirements

**In scope**

- Return the top K videos by view count for a specified time window. K can go up to 1,000.
- Support a fixed set of tumbling windows: 1 hour, 1 day, 1 month, and all-time.
- Results are anchored to "now" — users query the most recent window, not arbitrary ranges.
- Ingest view events from clients and attribute them to the right video and window.

**Out of scope**

- Arbitrary time ranges (e.g., "top videos between March 4 and March 11").
- Per-region, per-category, or per-user top-K slices (these are trivial extensions but distract from the core problem).
- View fraud detection and bot filtering.
- Authenticated or personalized trending.

### Non-Functional Requirements

- **Scale**: YouTube-class. Roughly 70 billion Shorts views per day, which is about 700K events per second on average and likely multi-million at peak. Roughly 3–4 billion videos exist over a decade of uploads.
- **Read latency**: Tens of milliseconds at p99. This is a user-facing page, so the budget is small.
- **Event freshness**: A view should be reflected in the top-K list within about a minute. Strong real-time is not required, but hourly lag is unacceptable.
- **Accuracy**: The initial bar is "exact counts." During deep dives we relax this in exchange for tractable memory footprints, because approximate top-K is usually acceptable for a trending list.
- **Availability**: Highly available reads. Writes can tolerate brief outages because the ingest pipeline is buffered.

---

## 🧒 Layman's Explanation

Think of a library that wants a "most borrowed books this month" board. Reading every checkout slip would take all night, so each book's card carries a **tally** that goes up by one per checkout. That is **counting views per video**. Once in a while the librarian looks only at the tallies of the busiest books and posts the top 10 (**Top-K**). For a huge library, every shelf keeps its own tally book and the librarian merges the shelves' top lists (**partitioned Kafka and Flink**). A tally is also kept per hour, day and month, so each board is quick to build (**time windows**). The posted board is just a stored copy (**cache**).

```mermaid
flowchart LR
    A["Checkout slips<br/>(view events in Kafka)"] --> B["Tally per book per shelf<br/>(Flink counters by video_id)"]
    B --> C["Hour, day, month tallies<br/>(rollup store)"]
    C --> D["Merge shelves' top lists<br/>(top-K merge)"]
    D --> E["Posted board<br/>(Redis cache)"]
    style A fill:#FFF6C9
    style B fill:#DDF3EC
    style C fill:#EAF5FD
    style D fill:#DDF3EC
    style E fill:#EDE8FA
```

---

## 🔑 Core Entities

- **View Event**: `{ video_id, user_id (optional), timestamp, region (optional) }`. The raw unit of work the system ingests. Billions per day.
- **Video**: The thing being ranked. Only `video_id` matters for the ranking problem; other metadata lives in the catalog service.
- **Time Window**: A concrete bucket the system aggregates into. Fixed set: `1h`, `1d`, `1m`, `all_time`. Each window has a start and end boundary (tumbling) or a rolling boundary (sliding).
- **Aggregation / Bucket Count**: The materialized `(video_id, window_id) -> count` tuple that feeds ranking queries.
- **Top-K List**: The cached/derived output — a sorted list of `(video_id, count)` pairs for a given window.

---

## 🔌 API Design

A single read endpoint covers the functional scope. Writes arrive through the view-event pipeline, not a public API.

```http
GET /v1/views/top-k?window={1h|1d|1m|all_time}&k={1..1000}

Response 200:
{
  "window": "1d",
  "generated_at": "2026-04-20T10:34:00Z",
  "results": [
    { "video_id": "abc123", "views": 9421873 },
    { "video_id": "def456", "views": 8810422 }
  ]
}
```

Notes on the design:

- No pagination because K is capped at 1,000. The response is small enough to return in one payload.
- `window` is an enum, not a free-form range. This is the key constraint that makes streaming pre-aggregation feasible.
- `generated_at` lets clients show "updated N seconds ago" and lets caches reason about staleness.
- The event-ingest side is internal: producers write to a Kafka topic (`view-events`) keyed by `video_id`.

---

## 🏗️ High-Level Design

The canonical architecture is a classic lambda-shaped pipeline collapsed into a pure streaming shape once you reach scale:

1. **Client beacon** posts view events to an edge ingest service.
2. **Ingest service** validates and writes to a **Kafka topic** partitioned by `video_id`. Partitioning by video means all events for a video land on the same partition, which makes downstream aggregation stateful-but-local.
3. **Stream processor** (Flink, Spark Structured Streaming, or Kafka Streams) consumes the topic and maintains per-window counters for every active video. It checkpoints state to RocksDB + durable object storage.
4. **Aggregation store** holds the materialized windowed counts. Depending on scale, this is Postgres with an index, a sharded KV store, Redis sorted sets, or a real-time OLAP engine like Druid/Pinot/ClickHouse.
5. **Top-K service** answers `GET /top-k` by either querying the store directly (small scale) or reading a precomputed list out of a cache (large scale).
6. **Cache layer** (Redis/Memcached) holds the final top-K arrays per window with short TTLs. A background job refreshes them at a cadence that matches the freshness SLA.

Data flow at steady state: client beacon → Kafka → Flink → materialized rollup table → cache → API. Read path is entirely cache-hit in the happy case.

```mermaid
graph TB
    subgraph Clients
        BEACON[Client Beacon<br/>posts view events]
        READER[Trending Page /<br/>Dashboard reader]
    end

    subgraph "Ingest & Buffer"
        INGEST[Ingest Service<br/>validate + attribute]
        KAFKA[[Kafka topic view-events<br/>partitioned by video_id]]
    end

    subgraph "Stream Processing"
        FLINK[Stream Processor<br/>Flink · per-window counters<br/>RocksDB keyed state]
        CKPT[(Checkpoints<br/>S3 / HDFS)]
    end

    subgraph "Serving"
        STORE[(Aggregation Store<br/>materialized windowed counts<br/>Postgres / KV / Druid-Pinot)]
        CACHE[(Cache layer<br/>Redis ZSET per window<br/>short TTL)]
        TOPK[Top-K Service<br/>GET /top-k]
    end

    BEACON --> INGEST
    INGEST --> KAFKA
    KAFKA --> FLINK
    FLINK -.checkpoint.-> CKPT
    FLINK --> STORE
    STORE --> CACHE
    READER --> TOPK
    TOPK --> CACHE
    TOPK -.cache miss.-> STORE

    style KAFKA fill:#FFF6C9
    style FLINK fill:#DDF3EC
    style STORE fill:#EAF5FD
    style CACHE fill:#EAF5FD
    style CKPT fill:#EAF5FD
```

**Write path (view event):** client beacon posts to the Ingest Service, which validates and appends to the `view-events` Kafka topic keyed by `video_id`. Partitioning by video means all events for a video land on the same partition, making downstream aggregation stateful-but-local. Flink consumes the topic and maintains per-window counters, checkpointing state to durable storage.

**Read path (top-K query):** a reader calls `GET /top-k`; the Top-K Service returns a precomputed list straight out of the cache in the happy case, falling back to the aggregation store only on a cache miss. A background job refreshes the cached arrays at a cadence that matches the freshness SLA.

```mermaid
sequenceDiagram
    participant B as Client Beacon
    participant I as Ingest Service
    participant K as Kafka (view-events)
    participant F as Flink Processor
    participant S as Aggregation Store
    participant C as Redis Cache
    participant A as Top-K API

    B->>I: POST view event
    I->>K: append (keyed by video_id)
    K->>F: consume partition
    F->>F: update per-window counters
    F->>S: upsert materialized rollup
    Note over C,S: background job refreshes cache from store
    S->>C: write top-K arrays per window

    A->>C: GET /top-k?window=1d&k=100
    alt Cache hit (happy path)
        C-->>A: precomputed top-K list
    else Cache cold / miss
        A->>S: query rollup directly
        S-->>A: compute + return top-K
    end
```

---

## 🔬 Deep Dives

### 1. Count-Min Sketch (CMS)

A Count-Min Sketch is a 2D array of counters with `d` hash functions and `w` columns. Each insert hashes the item into one cell per row and increments it. Reads return the minimum across the `d` cells, which bounds the overestimation error. Collisions are monotonic — counts only go up — which is why we keep the minimum.

Why it matters here: a dense hash map of 3–4 billion video IDs to 64-bit counters is roughly 60–80 GB per window. A CMS sized for ~0.1% error across the same population fits in a few hundred MB. That means you can keep hot windows entirely in memory on a single node and scale horizontally via partitioning.

Sizing CMS correctly is a practical skill interviewers probe. The width `w` controls per-estimate error: setting `w = ceil(e / ε)` (where `e` ≈ 2.718 and `ε` is your desired relative error) gives estimates within `ε * N` of the true count. The depth `d = ceil(ln(1/δ))` controls failure probability `δ`. For 1% error at 99% confidence: `w ≈ 272`, `d ≈ 7`. In practice, `w=2000, d=5` gives sub-1% error for typical workloads with a tiny memory footprint — around 80 KB for 32-bit counters.

Trade-off: CMS gives you approximate counts for any key, but it does not by itself tell you which keys are the heavy hitters. You pair it with a second structure — a min-heap of size K, or a Space-Saving / Misra-Gries summary — that tracks candidate top items. Every increment updates the sketch; candidates admitted to the heap are verified against the sketch count.

> ⚠️ **Gotcha: sketches drift over long horizons because old counts never decay.** For all-time windows that is fine; for rolling windows you either rebuild per tumbling interval or run a forgetful variant — a sliding-window CMS with multiple generational layers.

In the generational approach, you maintain G sketch generations of equal time span; on each event you increment the current generation's sketch, and the estimated count for any key is the sum across all non-expired generations. When the oldest generation falls outside the window, its sketch is discarded and a fresh generation starts.

![A count-min sketch of video views: each estimate is the lowest of the video's counters, and a narrow sketch pushes every estimate up.](../../content/visuals/sandbox-count-min-top-k-answer.svg)

### 2. Heavy Hitters and Space-Saving

Space-Saving (Metwally) and Misra-Gries are the canonical streaming top-K algorithms. You keep a fixed number of slots (say 10K for a top-1K query). On each event, increment the slot if the key is present; otherwise replace the minimum-count slot with the new key, inheriting its count (Space-Saving) or decrement all slots (Misra-Gries).

These algorithms are elegant because they give you the candidate set directly — no separate heap needed — and they use O(K) memory regardless of how many unique videos exist. Combined with CMS for approximate count verification, they handle the top-K problem in a few hundred MB of state per window.

The Space-Saving guarantee is stronger than CMS for top-K: any item with true frequency greater than `N / m` (where `m` is the number of monitored counters) is guaranteed to appear in the output set — there are no false negatives for truly popular items. CMS can overcount non-popular items and inadvertently elevate them into your candidate heap; Space-Saving cannot miss a genuinely high-frequency item. The error bound for count estimates is also bounded above by `N / m`, so with 10K slots and 1B events in a window, every item with more than 100K true views is guaranteed to be tracked. For trending content that floor is acceptable.

The practical implication: in an interview, prefer Space-Saving over a raw CMS-plus-heap when you need a correctness guarantee about which items appear in the top-K set. Use CMS as a supplementary structure when you also need fast point-query estimates for arbitrary video IDs outside the tracked set.

The two structures compose into a single per-window counting pipeline:

```mermaid
graph LR
    EV[View Event<br/>video_id] --> CMS[Count-Min Sketch<br/>d rows x w cols<br/>approx count for ANY key]
    EV --> SS[Space-Saving<br/>fixed ~10K slots<br/>candidate heavy hitters]
    CMS -->|point-query estimate| VERIFY[Verify candidate<br/>counts]
    SS -->|candidate set| VERIFY
    VERIFY --> HEAP[Min-heap size K<br/>Top-K List]

    style CMS fill:#EAF5FD
    style SS fill:#DDF3EC
    style HEAP fill:#DDF3EC
    style VERIFY fill:#FFF6C9
```

### 3. Streaming Aggregation with Flink

Flink is the default choice because it handles the annoying parts of stream processing: event-time semantics, watermarks, exactly-once sinks, and large keyed state backed by RocksDB.

Shape of the job:

- Source: Kafka consumer on `view-events`, keyed by `video_id`.
- Watermark strategy: `BoundedOutOfOrdernessWatermark` with ~30 seconds of slack — enough to tolerate network jitter without blowing the freshness SLA.
- Windowing: one job per window size (1h, 1d, 1m) or a single job emitting multiple granularities.
- State: per-key counters kept in RocksDB. Checkpoints to S3/HDFS every minute or two.
- Sink: upsert into the rollup table or write to Redis sorted sets.

Keyed partitioning is what makes this parallel. Each Flink task owns a disjoint set of `video_id` keys and never needs to coordinate with other tasks for aggregation. Cross-key coordination only happens at the top-K reduction step, which is a periodic fan-in rather than a per-event operation.

> 💡 **A subtlety worth raising in interviews:** Flink's exactly-once guarantee requires that sinks support idempotent writes or two-phase commit — and Redis does not natively support 2PC.

The standard pattern is to write to Flink's Kafka sink with exactly-once semantics and have a separate job read from that output topic and write to Redis. Alternatively, accept at-least-once delivery to Redis and rely on the idempotent nature of counter increments — overcounting by a small number of replayed events is acceptable for a trending page.

### 4. Time Windows: Tumbling vs Sliding vs Session

**Tumbling windows** are disjoint and fixed: `[9:00, 10:00)`, `[10:00, 11:00)`. Every event belongs to exactly one window. Easy to reason about, trivial to materialize — you emit a final count when the window closes and never touch it again. The cost is that results jump at window boundaries, which can cause the top-K list to change abruptly at the top of the hour.

**Sliding windows** move continuously: "last 60 minutes" at 10:06:00 means `[9:06, 10:06)`; at 10:06:01 it shifts by a second. These give a smoother user experience but cost far more state because events stay in scope for the whole window length. Every event must be tracked with its timestamp so it can be removed when it ages out of the window.

**Hopping windows** are a common compromise: a 1-hour window that advances every 5 minutes. You materialize overlapping windows at fixed offsets, giving near-sliding smoothness at a bounded multiple of the tumbling cost. For a trending page this is usually good enough.

**Session windows** group events by gaps in activity per key — a window closes when there is no event for a configurable idle gap. These are useful for per-user session analytics but not relevant for global trending counts.

For this design, tumbling is the default because the spec says "top-K for the last hour/day/month." If you want "last hour as of right now" with smooth updates, compose from finer-grained tumbling buckets as described in the next deep dive.

Late-arriving events complicate all window types. A view event generated on a mobile device offline for 10 minutes arrives at the aggregator timestamped 10 minutes ago. Flink's watermark mechanism handles this: the watermark is the system's estimate of how far event time has advanced. Events with timestamps behind the current watermark minus the allowed lateness are either dropped or routed to a side output for reconciliation. Setting allowed lateness too low loses legitimate late events; too high delays window finalization. For a trending page, 30–60 seconds of allowed lateness covers most real-world network delays without degrading freshness.

### 5. Tiered Time-Window Aggregation

Rather than keep one monolithic counter per window size, maintain rollups at multiple granularities: per-minute, per-hour, per-day, per-month. A query for "last 1 hour" sums 60 per-minute buckets. "Last 1 day" sums 24 per-hour buckets. "Last 1 month" sums 30 per-day buckets.

```mermaid
graph LR
    EV[View Events] --> MIN[Per-minute buckets]
    MIN -->|fold 60| HR[Per-hour buckets]
    HR -->|fold 24| DAY[Per-day buckets]
    DAY -->|fold 30| MON[Per-month buckets]

    MIN -.sum 60.-> Q1["Query: last 1h"]
    HR -.sum 24.-> Q2["Query: last 1d"]
    DAY -.sum 30.-> Q3["Query: last 1m"]

    style EV fill:#FFF6C9
    style MIN fill:#EAF5FD
    style HR fill:#EAF5FD
    style DAY fill:#EAF5FD
    style MON fill:#EAF5FD
    style Q1 fill:#DDF3EC
    style Q2 fill:#DDF3EC
    style Q3 fill:#DDF3EC
```

This buys you three things. First, you can answer the implicit "sliding" semantics (last hour ending now) cheaply by summing a small, bounded number of pre-computed buckets. Second, you amortize writes: 60 events get folded into one per-minute bucket before anything touches the per-hour rollup. Third, old buckets can be evicted or moved to cold storage on a schedule that matches the largest window they feed.

Real-time OLAP engines (Druid, Pinot) bake this pattern in as "ingestion-time rollups." You can implement the same thing by hand on top of Postgres or Cassandra. Cassandra is a particularly natural fit: model the rollup as `(video_id, window_type, bucket_start) -> count` with a counter column, and use time-to-live (TTL) on rows to automatically expire old buckets. The downside is that Cassandra's counter columns do not support exactly-once semantics — you get at-least-once increment, which is fine for approximate trending but not for exact billing counts.

### 6. Approximate vs Exact Trade-offs

Exact counts require a counter per `(video_id, window)` tuple. Storage and update costs scale with cardinality. At 3–4 billion videos, exact all-time counts are expensive but tractable with sharding — roughly 32 bytes per entry (8 bytes video_id + 8 bytes count + overhead) gives ~120 GB for the all-time table across a modest cluster. Exact per-hour counts are worse, because the cardinality of "videos viewed this hour" is enormous and changes every hour.

Approximate algorithms (CMS, Space-Saving, HyperLogLog for distinct counts) trade bounded error for dramatic memory savings and simpler scaling. CMS for a billion-video population fits in a few hundred MB per window; Space-Saving at 10K slots uses a few MB. The question to ask the interviewer: "Is being off by 0.1% on view counts acceptable if it lets us serve the top-K in tens of milliseconds at any scale?" For a trending page the answer is almost always yes; for a creator's ad-revenue dashboard it is no.

A hybrid model works well in practice: approximate counts drive the real-time trending UI with sub-minute freshness, and an offline exact pipeline (Spark batch over event logs in S3) reconciles the numbers daily for billing, analytics, and cold-storage rollups. The two pipelines share the same raw event stream; only their consumers differ. This is effectively the Lambda architecture — the speed layer (streaming, approximate) handles latency requirements, and the batch layer (Spark, exact) handles correctness requirements.

### 7. Fault Tolerance and Exactly-Once

The pipeline has three failure axes:

- **Ingest**: Kafka replication (RF=3) and producer acks=all make event loss unlikely. Idempotent producers plus event IDs dedupe retries at the Kafka layer. Kafka's built-in log compaction and configurable retention mean events are recoverable even if the stream processor crashes and needs to replay from an earlier offset.
- **Stream processing**: Flink checkpoints state to durable storage (S3/HDFS) at configurable intervals. On restart it replays Kafka from the offset corresponding to the last successful checkpoint, and reprocesses events in between. Combined with transactional sinks (Kafka exactly-once output, or idempotent upserts with a deduplication key) this achieves end-to-end effectively-once semantics. The key word is "effectively" — you get idempotent processing such that the observable state is as if each event was processed once, not literal single delivery.
- **Serving**: If the cache is cold (after a restart or eviction), the API falls back to the rollup store directly. If the rollup store is unavailable, the last good cached top-K is served with a stale `generated_at` timestamp and a `"stale": true` flag in the response body — this lets clients display "updated 5 minutes ago" rather than showing an error. Request coalescing during cache fills (one goroutine fetches; others wait on a shared promise) prevents thundering herd when the cache expires.

Checkpoint interval is a practical tuning knob: shorter intervals mean less replay on restart but more I/O overhead during steady state. A 60-second checkpoint is a common default; for a freshness SLA of 1 minute, you want checkpoint interval to be well under that.

### 8. Sharding Strategy

Partition by `video_id` at every layer — Kafka, stream processor state, rollup store. This keeps all events for a given video on one physical path and turns aggregation into an embarrassingly parallel per-partition job. The shard key should be a consistent hash of `video_id` so that adding or removing shards requires only partial resharding.

Top-K queries require a fan-out: query each shard for its local top-K, merge the partial lists on the coordinator. This is the classic MapReduce top-K pattern. You need to request at least K results from each shard (more is safer if you expect imbalance); the merge step sorts `K * num_shards` items and returns the global top-K. At 100 shards and K=1000, the merge processes 100K items — trivially fast on a single node.

```mermaid
graph TB
    COORD[Coordinator<br/>top-K query]
    COORD -->|request K each| SH1[Shard 1<br/>local top-K]
    COORD -->|request K each| SH2[Shard 2<br/>local top-K]
    COORD -->|request K each| SH3[Shard N<br/>local top-K]
    SH1 -->|partial list| MERGE[Merge + sort<br/>K x num_shards items]
    SH2 -->|partial list| MERGE
    SH3 -->|partial list| MERGE
    MERGE --> OUT[Global Top-K]

    style COORD fill:#FFF6C9
    style SH1 fill:#EAF5FD
    style SH2 fill:#EAF5FD
    style SH3 fill:#EAF5FD
    style MERGE fill:#FFF6C9
    style OUT fill:#DDF3EC
```

Hot videos — a Mr. Beast launch going viral — can create hot partitions. A single video driving millions of events per second will saturate the Kafka partition and the Flink task that owns its key. Mitigations:

- **Key salting for writes**: split the hot video's events across `N` sub-keys (`video_id:0`, `video_id:1`, ...). Each sub-key lands on a different partition and gets its own Flink task. At read time, sum the N sub-key counters to reconstruct the total. The tradeoff is that point queries for that video now require N lookups.
- **Two-tier aggregation**: each Flink task pre-aggregates locally before the keyed shuffle, reducing per-event coordination. Combine this with a brief time buffer (aggregate for 100ms before emitting) to batch bursts.
- **Dedicated celebrity path**: the top 0.01% of videos (known viral content, major channel launches) can be routed to an oversized dedicated path with pre-provisioned capacity, bypassing the general sharding scheme. Detection can be reactive (promote to celebrity path when a video's event rate exceeds a threshold) or predictive (based on subscriber count or scheduled premiere metadata).

---

## 📈 Scaling Journey: 0 to Infinity

This is the progression I would walk through in an interview, grounding each step in what specifically breaks.

```mermaid
graph LR
    S1["Stage 1<br/>0-100 ev/s<br/>Monolith + Postgres<br/>SQL GROUP BY"]
    S2["Stage 2<br/>100-1K ev/s<br/>Rollup table + Redis<br/>cache w/ TTL"]
    S3["Stage 3<br/>1K-100K ev/s<br/>Kafka + Flink<br/>exact counts + ZSET"]
    S4["Stage 4<br/>100K-1M ev/s<br/>CMS + Space-Saving<br/>tiered rollups + OLAP"]
    S5["Stage 5<br/>1M+ ev/s<br/>Multi-region ingest<br/>hierarchical top-K"]

    S1 -->|"GROUP BY query times out"| S2
    S2 -->|"synchronous rollup hotspot"| S3
    S3 -->|"RocksDB state + ZSET blow budget"| S4
    S4 -->|"single region + merge bottleneck"| S5

    style S1 fill:#FCE5EA
    style S3 fill:#FFF6C9
    style S5 fill:#DDF3EC
```

### Stage 1: 0 to 100 Events/sec

**Goal**: Prove the concept. Correctness over everything. A single process should be able to answer every query.

**Architecture**: A monolithic web service with a Postgres database. View events `INSERT` into a `view_events` table. Top-K queries run `SELECT video_id, COUNT(*) FROM view_events WHERE ts > now() - interval '1 day' GROUP BY video_id ORDER BY 2 DESC LIMIT K`. An index on `(video_id, ts)` helps. For all-time, a `video_counts(video_id, count)` table updated on insert avoids the full scan.

**What you skip**: No Kafka, no stream processor, no cache, no sharding. Events and queries hit the same database. A single box, probably a read replica for analytics if you are feeling fancy.

**Failure mode**: The `GROUP BY ts > now() - interval '1 month'` query starts to time out as the table crosses tens of millions of rows. Indexes can only do so much when the aggregation touches half the table. The write path is also starting to contend with the query path on I/O.

### Stage 2: 100 to 1K Events/sec

**Goal**: Decouple reads from writes. Make top-K queries cheap even as the event table grows.

**Architecture**: Introduce a rollup table: `video_counts_hourly(video_id, hour_bucket, count)`. A cron job (or a trigger on insert) increments the current hour's bucket. Top-K queries sum recent buckets instead of scanning `view_events`. Add a Redis cache in front of the API that stores the computed top-K for each window with a 30–60 second TTL. A tiny background worker refreshes the cache proactively so user reads are always hot.

**What you skip**: Still no streaming infrastructure. The rollup is updated synchronously or via a per-minute cron. Still a single Postgres instance. Still no approximate algorithms.

**Failure mode**: The synchronous rollup update becomes a write hotspot — every event takes a row lock on the same `(video_id, current_hour)` row. Peak traffic creates lock contention. The `view_events` table's growth rate makes backups painful. A spiky viral video saturates its partition's write capacity.

### Stage 3: 1K to 100K Events/sec

**Goal**: Asynchronous, buffered ingest. Horizontal write scaling. Precomputed rollups fed by a stream processor.

**Architecture**: Put Kafka in front of everything. Producers (edge API) write view events to a partitioned topic keyed by `video_id`. A Flink job consumes the topic, maintains per-window counters in keyed state, and emits materialized rollups to a sharded Postgres or Cassandra every 10–30 seconds. The API reads the rollup store through Redis with request coalescing. Introduce Redis sorted sets (`ZSET`) keyed by window, `ZADD video_id score=count` — `ZREVRANGE 0 K-1` gives you the top-K in O(log N + K). Use these as the read-path hot cache.

**What you skip**: Still exact counts. No approximate algorithms yet — state fits in RocksDB per Flink task. No multi-region. No cold-storage tiering beyond rotating old partitions.

**Failure mode**: Flink's RocksDB state for the monthly window starts blowing past the local disk budget on the largest tasks. Hot video keys cause one partition's throughput to lag the fleet, creating per-partition freshness skew. The rollup store's write amplification from per-video upserts becomes the next bottleneck. The Redis ZSET for the monthly window holding millions of video IDs starts consuming tens of GB — see Insider Tips for why this breaks.

### Stage 4: 100K to 1M Events/sec

**Goal**: Bound memory with approximate algorithms. Mitigate key skew. Tier the rollups.

**Architecture**: Swap exact counters for a **Count-Min Sketch + Space-Saving** pair inside the Flink operator state. Memory drops from tens of GB per task to a few hundred MB with bounded error. Add key salting for the top 0.01% of videos — split their event streams across multiple sub-keys, then merge at read. Introduce tiered aggregation: per-minute → per-hour → per-day → per-month, where each tier is fed by the tier below. Move the rollup store to a real-time OLAP engine (Druid, Pinot, or ClickHouse) that natively supports ingestion-time rollups. Put a CDN or regional cache in front of the top-K API because reads vastly outnumber writes. The Redis ZSET now holds only the top ~10K candidates — not the full frequency table — keeping its footprint well under 1 GB.

**What you skip**: No cross-region replication yet. No per-region top-K (still global). All-time counts still use an exact path because they are small and authoritative.

**Failure mode**: A single Kafka cluster and a single region become the bottleneck. Cross-Atlantic event latency pushes the freshness SLA. The coordinator doing the top-K merge across hundreds of shards becomes a bottleneck for `K=1000` queries.

### Stage 5: 1M+ Events/sec (Hyperscale)

**Goal**: Multi-region ingest. Hierarchical top-K. Graceful degradation under any failure.

**Architecture**: Deploy the ingest pipeline per region. Each region runs its own Kafka + Flink + rollup store, producing regional top-K lists. A global aggregation layer periodically merges regional results into a world top-K using the same MapReduce-style fan-in. Use a gossip or pub-sub channel for regions to exchange their heavy-hitter candidates so global merges do not miss videos that are medium-hot in every region but top-K nowhere. Tier storage: recent windows in Redis/memory, older rollups in ClickHouse/Pinot, raw events archived to object storage after 30–90 days. Async reconciliation jobs (Spark on S3 event logs) run nightly to fix approximate drift. The API gracefully falls back to "last known good" top-K during any partial outage and surfaces staleness to the client.

**What you skip**: Nothing, but there is always more: ML-driven anomaly detection for view fraud, personalized trending, real-time A/B testing of the trending algorithm itself.

**Failure mode**: At this scale you are no longer scaling a system; you are running a product. Failures become organizational rather than technical — data quality regressions, schema migrations across dozens of services, coordinating rollouts across regions. The architecture is fundamentally capable of another 10x, but each 10x requires care, not invention.

---

## 💡 Insider Tips and Tricks

### Count-Min Sketch Always Overestimates — This Is Acceptable
Count-Min Sketch (CMS) stores a 2D array of counters (d rows × w columns). Each item is hashed to one counter per row; the estimated count is the minimum across all rows. Hash collisions cause overcounting — you might count "cat videos" 5 instead of 3. CMS never undercounts. For top-K ranking, overcounting is safer than undercounting (you might promote a slightly less popular video, never miss the actual #1). Width w and depth d control accuracy: w=2000, d=5 gives <1% error rate for typical workloads.

### A Redis Sorted Set Cannot Hold 1 Billion Items
Redis sorted set (ZSET) stores scores in a skip list: O(log N) per operation, ~128 bytes per member. 1B videos × 128 bytes = 128GB in a single Redis instance — impractical. The correct approach: aggregate counts in CMS or approximate counters, then only promote the top ~10K candidates to the sorted set. The sorted set holds the leaderboard (top-K), not the full frequency table.

### "Heavy Hitters" and "Top-K" Are Different Problems
Heavy hitters: find all items whose frequency exceeds a threshold (e.g., >1% of all views). These exist regardless of relative ranking. Top-K: find the K items with the highest frequency — even if none is a "heavy hitter." Heavy hitter detection uses threshold-based algorithms (e.g., Misra-Gries). Top-K requires maintaining a min-heap of size K. Conflating them in an interview loses points; separating them shows depth.

### Space-Saving Algorithm Gives Exact Top-K with Bounded Error
The Space-Saving algorithm maintains exactly K counters. When a new item arrives: if it's already tracked, increment its counter; if not, replace the item with the smallest counter (incrementing by 1). The guarantee: the true top-K items will always be in the tracked set (no false negatives for truly popular items). This is stronger than CMS for top-K because CMS can promote non-top-K items due to overcounting.

### Tumbling vs Sliding vs Session Windows — Each Answers a Different Question
Tumbling window ("top videos in the last hour"): fixed-size, non-overlapping. Simple to implement; results jump at window boundaries. Sliding window ("top videos in the last 60 minutes, updated every minute"): overlapping windows. Smoother results; more computationally expensive. Session window ("top videos per user session"): gaps in activity define window boundaries. For global trending, tumbling hourly windows with sub-minute micro-batch processing is the standard approach.

### Late-Arriving Events Require Watermarks
A view event can arrive at the aggregator 5 minutes after it happened (mobile client was offline). Without handling late arrivals, the view is attributed to the wrong time window (or dropped). Stream processors (Flink, Kafka Streams) use watermarks — a timestamp that moves forward as events arrive, with a configurable allowed lateness. Events arriving after the watermark deadline are either dropped or sent to a "late data" side output for separate reconciliation.

### Aggregate at Multiple Levels Before Merging
Global top-K from 1B events/day cannot be computed in one place. The architecture: edge nodes aggregate into per-DC counts, regional aggregators merge DC counts, a global aggregator merges regional counts. Each level reduces data volume by 100-1000×. The global aggregator receives pre-aggregated summaries, not raw events. This is the map-reduce pattern applied to streaming.

### "Trending" Measures Rate of Change, "Popular" Measures Absolute Count
The top-10 most-viewed videos of all time is a "popular" query. The top-10 fastest-growing videos in the last hour is a "trending" query. They need different metrics: popularity uses raw count, trending uses delta count (or count in recent window divided by count in older window). Most "trending" features want the latter — a video with 10K views this hour that had 100 views last hour is more "trending" than a video with 1M views this hour that had 900K last hour.

### The Final Top-K List Must Be Eventually Consistent
Requiring strong consistency (every reader sees the exact same top-K at the same instant) requires distributed locking or a single-writer, both of which are bottlenecks. At YouTube scale, a 1-minute lag in the trending list is unnoticeable to users. Design the system for eventual consistency: background aggregation job runs every 1-5 minutes, writes results to a read-optimized store (Redis or CDN-cacheable API), readers always get the last computed result. This eliminates any read-path synchronization.

---

## 🎓 Expected Depth by Level

| Level | Breadth vs Depth | What the interviewer expects |
|---|---|---|
| **Mid-level (E4/L4)** | ~80% breadth, 20% depth | End-to-end correct design at modest scale. Clear API, reasonable data model, identifies at least one scaling pinch point (e.g., "this query will get slow"). Can name Kafka and Redis but may not reason about partitioning or exactly-once. Interviewer drives the deep dives. |
| **Senior (E5/L5)** | ~60% breadth, 40% depth | Near-optimal topology. Proactively reaches for stream processing and pre-aggregation without prompting. Can explain tumbling vs sliding windows, watermarks, and why partitioning by `video_id` matters. Discusses cache invalidation and request coalescing. Comfortable with one approximate algorithm (CMS or Space-Saving) and knows when to apply it. |
| **Staff+ (E6+/L6+)** | ~40% breadth, 60% depth | Drives the conversation into hyperscale trade-offs unprompted. Compares multiple approximate algorithms, discusses hot-key mitigation, fault tolerance with exactly-once semantics, multi-region aggregation, and tiered storage. Can quantify error bounds and memory footprints. Draws on production experience: "we ran into this at X, here is what broke and why." Minimal interviewer steering; interviewer is mostly probing for gaps. |

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · You have a final view count for each of 4 billion videos. How do you get the top 1,000 without sorting all 4 billion?</summary>

Keep a **min-heap of size K**. Push counts until the heap holds 1,000 entries, then compare each further count with the root, the smallest of the current top 1,000, and replace the root only when the new count is larger. That is O(N log K) time and O(K) memory, so the heap holds 1,000 entries however many videos exist. It is a min-heap, not a max-heap, because the root must be the entry you would evict. A heap needs each video's final count, though. On a live stream, where counts keep changing, you either keep full counts or use a summary like Space-Saving that tracks candidates for you.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · Flink uses a watermark with 30 seconds of bounded out-of-orderness. When does the 10:00–10:01 bucket emit its count, and what happens to a view stamped 10:00:40 that arrives at 10:02?</summary>

A **watermark** is Flink's declaration that event time has reached t, so no older events are expected. With bounded out-of-orderness it trails the largest event timestamp seen so far by 30 seconds. The bucket fires once the watermark passes 10:01, which happens when a view stamped about 10:01:30 arrives, so around 10:01:30 when traffic is live. The 10:00:40 view arriving at 10:02 is then **late**: with the default allowed lateness of zero Flink drops it, or you route it to a side output. If you set allowed lateness, Flink adds it and fires the bucket again with a corrected count, so the sink must accept updates to a result it already wrote.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Why key the Kafka topic and the Flink job by <code>video_id</code>, and what does that cost?</summary>

Keying by `video_id` sends every event for a video to the same partition and the same Flink task. Each task can then count its videos locally with no coordination, and each video's count is complete in one place. That second property is what makes the global top K a simple merge of every shard's local top K. The cost is skew: a viral video puts all of its traffic on one partition and one task, and adding tasks does not help because a key cannot be split. That is when you reach for hot-key salting or local pre-aggregation.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What makes a write idempotent, and why does it matter when a stream job replays events?</summary>

A write is **idempotent** when applying it twice leaves the same state as applying it once. Stream processors recover by rewinding to a checkpoint and replaying, so some outputs are written twice. Setting a value is idempotent: `ZADD top:1h 9421873 abc123` twice leaves score 9,421,873. Adding to it is not: `ZINCRBY top:1h 500 abc123` twice adds 1,000. Cassandra's counter columns are increments too, and its docs warn that a timed-out update may or may not have been applied, so a retry can overcount. Design sinks to write absolute values keyed by video and window.

</details>

### 🎯 Requirements and Estimates

<details>
<summary><strong>Q5 · Mid</strong> · What are the requirements and scale for a YouTube Top-K service?</summary>

Return the top K videos (K up to 1,000) for 1 hour, 1 day, 1 month and all-time, and pin down which window the user sees. A view must show up within about a minute, so the last completed clock hour will not do: at 10:06 that is 09:00–10:00, and a view at 10:01 would not appear until about 11:00. Instead use **trailing windows that end at the last completed minute**, so at 10:06 "last hour" means 09:06–10:06, recomputed every minute (Q13 covers how). Scale is roughly 70 billion Shorts views per day, about 700K events per second on average and multi-million at peak, over roughly 3 to 4 billion videos. Reads need tens of milliseconds at p99. Reads must be highly available, and writes can tolerate brief outages because ingest is buffered. Arbitrary ranges, regional slices and fraud detection are out of scope.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · Why is <code>GROUP BY video_id ORDER BY count DESC LIMIT K</code> not an answer here?</summary>

It scans and aggregates every event at read time, which cannot give tens of milliseconds over this write volume. The mature design is a streaming pipeline: client beacons into Kafka partitioned by `video_id`, a Flink job maintaining per-window counters, a materialized rollup store, and a Redis or CDN cache in front of reads. Work moves to write time so reads become a cheap lookup.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · Why is <code>window</code> an enum in the API, and why cap K at 1,000?</summary>

A fixed set of windows is what makes streaming pre-aggregation feasible, because the system knows in advance which counters to maintain. Arbitrary ranges would need raw-event scans. Capping K at 1,000 means no pagination is needed and the response is small enough for one payload. `generated_at` lets clients show "updated N seconds ago" and lets caches reason about staleness.

</details>

### 🧮 Counting Algorithms

<details>
<summary><strong>Q8 · Senior</strong> · Explain Count-Min Sketch and why it fits here.</summary>

It is a 2D array with `d` rows (one hash function each) and `w` columns. An insert increments one cell per row and a read returns the minimum across rows, so it never undercounts, because collisions only add. With `w = ceil(e / ε)` and `d = ceil(ln(1/δ))`, an estimate exceeds the true count by at most `ε` times the total event count, with probability `1 - δ`; for 1 percent error at 99 percent confidence that is `w` about 272 and `d` = 5. Memory is just `w × d` counters, independent of the 3 to 4 billion distinct videos, against roughly 60 to 80 GB per window for an exact map. Because the error scales with total volume, estimates are tight for heavy hitters and meaningless for the long tail, which is exactly what top-K needs. The limitation is that it estimates any key but does not tell you which keys are the heavy hitters.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Space-Saving versus CMS plus a heap: which would you use to get the top K?</summary>

Prefer **Space-Saving** (or Misra-Gries) when you need a guarantee about which items appear. It keeps a fixed number of slots m and, when a new item arrives with every slot full, evicts the smallest counter and gives the newcomer that count plus one. Any item with true frequency above `N / m` is guaranteed to be tracked, so no genuinely popular item is missed. That guarantee depends on m, not K: with exactly K slots, a true top-K item below `N / K` can still be evicted, so give it many more slots than K (for example 10K for a top-1K query). CMS can overcount obscure items and push them into a candidate heap. Use CMS alongside it when you also need point estimates for arbitrary video IDs outside the tracked set.

</details>

<details>
<summary><strong>Q10 · Staff</strong> · Sketches never forget. How do you handle a rolling window?</summary>

Counts only go up, so old events never age out. For all-time windows that is fine. For rolling windows either rebuild a sketch per tumbling interval, or use a sliding-window variant with G generations of equal time span: increment the current generation, estimate a key as the sum over non-expired generations, and discard the oldest generation when it leaves the window.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · Approximate or exact counts? When is each acceptable?</summary>

Ask the interviewer whether being off by about 0.1 percent is acceptable in exchange for tens-of-milliseconds reads at any scale. For a trending page yes, for a creator's ad-revenue dashboard no. Exact all-time counts are tractable with sharding (about 32 bytes per entry, roughly 120 GB across a modest cluster), but exact per-hour cardinality is much worse. A hybrid works: approximate streaming counts drive the trending UI, and an offline exact Spark batch over event logs in S3 reconciles daily for billing and analytics. This is the Lambda architecture.

</details>

### 🌊 Streaming Pipeline

<details>
<summary><strong>Q12 · Senior</strong> · Why Flink, and what is the shape of the job?</summary>

Flink handles event-time semantics, watermarks, exactly-once sinks and large keyed state in RocksDB. The job consumes Kafka `view-events` keyed by `video_id`, uses a bounded-out-of-orderness watermark with about 30 seconds of slack, keeps per-key counters in RocksDB with periodic checkpoints to S3 or HDFS, and upserts to the rollup table or Redis sorted sets. Each task owns a disjoint set of keys, so aggregation needs no coordination, and only the top-K reduction is a periodic fan-in.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · Tumbling, sliding or hopping windows for a trending page?</summary>

Tumbling windows are disjoint and easy to materialize, but results jump at boundaries and change only once per window. Sliding windows are smooth but need per-event timestamps and far more state. Hopping windows (a 1-hour window advancing every few minutes) are the usual compromise. The trailing hour in this design is in effect a hopping window with a 1-minute hop. The inputs are disjoint 1-minute tumbling buckets, but each published result sums the latest 60 of them, so consecutive results overlap by 59 minutes. Longer windows combine coarse buckets with fine ones at the edges. A trailing day ending at 10:06 is the minute buckets from 10:06 to 11:00 yesterday, the 23 hourly buckets from 11:00 yesterday to 10:00 today, and the minute buckets from 10:00 to 10:06 today. That means keeping minute buckets for at least 25 hours. Otherwise, agree with the interviewer that the day and month windows end at the last completed hour and day. Folding events into buckets also amortizes writes, since many events become one bucket update.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · A mobile client sends a view that arrives 10 minutes late. What happens?</summary>

Flink's watermark estimates how far event time has advanced. An event is dropped, or sent to a side output for reconciliation, once the watermark has passed the end of its window plus the allowed lateness. Too little lateness loses legitimate events, too much delays window finalization. For trending, 30 to 60 seconds covers most real network delay without hurting freshness, and the offline exact pipeline reconciles the rest.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · How do you get exactly-once results into Redis, and what fails when the pipeline crashes?</summary>

Flink's exactly-once needs idempotent or two-phase-commit sinks, and Redis has no native 2PC. Either write exactly-once to a Kafka sink and let a separate job load Redis, or make the Redis write idempotent by writing absolute counts from Flink state (`ZADD` with the current total, never `ZINCRBY`), so a replay rewrites values instead of overcounting. Absolute writes converge, but readers can still see the score go backwards: if the checkpoint holds 90 views for a video and Redis already shows 100, replay writes 91, 92 and so on, demoting the video until recovery catches up. A fixed bucket's total only grows, so write it with `ZADD ... GT` (Redis 6.2+), which only ever raises a score. A trailing window or a correction can legitimately go down, so attach a version, such as the checkpoint or bucket ID, and apply the write in a Lua script only if it is newer than the stored version. After a crash, Flink restores from the last checkpoint and replays Kafka from that offset. With a transactional Kafka sink, output only becomes visible when a checkpoint commits, so keep the checkpoint interval well under the 1-minute freshness target. If the cache is cold, read the rollup store, and if that is down, serve the last cached list with a stale `generated_at` and a `stale` flag.

</details>

### 🔥 Sharding and Hot Videos

<details>
<summary><strong>Q16 · Senior</strong> · How do you answer a global top-K from sharded counters?</summary>

Partition by `video_id` at every layer so each video's count lives on exactly one shard. For a query, ask each shard for its local top K and merge on a coordinator, which is the classic MapReduce top-K pattern. K from each shard is enough, because a video in the global top K must also be in its own shard's top K. At 100 shards and K of 1,000 the coordinator merges 100K items, which is trivial for one node. The merge stops being exact as soon as one video's count is split across shards, for example after salting a hot key, so sum the sub-keys before ranking.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · A single video goes viral and saturates one Kafka partition and one Flink task. What do you do?</summary>

Salt the hot key: split its events across `N` sub-keys (`video_id:0`, `video_id:1`, ...), each on a different partition and task, and sum the sub-key counters at read time, at the cost of N lookups for point queries. Pre-aggregate locally before the keyed shuffle, buffering briefly (for example 100 ms) to batch bursts. For known events such as major premieres, route the top 0.01 percent of videos to a dedicated, pre-provisioned path, chosen reactively by event rate or predictively by subscriber count or premiere metadata.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · Each region computes its own top K. Why can't the global layer just merge the regional lists?</summary>

Because one video's views are split across regions, so no region holds its full count. A video ranked 1,001st in every region is missing from every regional list, yet its summed views can beat a video that is first in one region only. Use two rounds instead, the heavy-hitter exchange the scaling section describes: collect the union of each region's top candidates (more than K each), then ask every region for its exact count of each candidate and sum. That is provably complete only if the K-th summed total is at least the sum of every region's cutoff (the lowest count on its list), because a video on no list has at most that cutoff in each region. Otherwise fetch deeper lists. Alternatively route each video's events to a single home aggregator, which brings back the one-shard-per-video property at the cost of cross-region traffic.

</details>

### 📖 Sources

- Ahmed Metwally, Divyakant Agrawal and Amr El Abbadi, [Efficient Computation of Frequent and Top-k Elements in Data Streams](https://www.cs.ucsb.edu/sites/default/files/documents/2005-23.pdf). The Space-Saving paper: evicting the minimum counter, the bound that the minimum is at most N/m, and the proof that any element more frequent than that minimum is always monitored.
- Graham Cormode and S. Muthukrishnan, [An Improved Data Stream Summary: The Count-Min Sketch and its Applications](https://dsf.berkeley.edu/cs286/papers/countmin-latin2004.pdf). The sketch's sizing (w = ⌈e/ε⌉, d = ⌈ln(1/δ)⌉) and its guarantee: never under the true count, and over it by at most ε times the total with probability 1 − δ.
- Apache Flink, [Builtin Watermark Generators](https://nightlies.apache.org/flink/flink-docs-stable/docs/dev/datastream/event-time/built_in/) and [Windows](https://nightlies.apache.org/flink/flink-docs-stable/docs/dev/datastream/operators/windows/). A bounded-out-of-orderness watermark lags the largest timestamp seen by a fixed amount, allowed lateness is 0 by default, and late elements within it make the window fire again.
- Redis, [ZADD](https://redis.io/docs/latest/commands/zadd/) and [Sorted sets](https://redis.io/docs/latest/develop/data-types/sorted-sets/). The `GT` option added in 6.2, O(log N) updates, and a skip list plus hash table behind every sorted set.
- Apache Cassandra, [Data types](https://cassandra.apache.org/doc/latest/cassandra/developing/cql/types.html). Counter columns cannot be set, do not support expiration (TTL), and are not idempotent, so a replayed update may overcount.

---

## 📚 Related Concepts

- [Redis](../CoreConcepts/Redis.md) — sorted sets (`ZADD`/`ZREVRANGE`) for the top-K leaderboard and the short-TTL read cache.
- [Sharding](../CoreConcepts/Sharding.md) — partitioning by `video_id` at every layer and the MapReduce fan-in for global top-K.
- [Consistent Hashing](../CoreConcepts/ConsistentHashing.md) — hashing `video_id` so adding or removing shards needs only partial resharding.
- [Caching](../CoreConcepts/Caching.md) — precomputed top-K arrays, request coalescing, and serving last-known-good on a cold cache.
- [Kafka](../SystemDesign/DeepDives/Kafka.md) — buffered ingest partitioned by `video_id`, replication (RF=3), and offset replay.
- [Flink](../SystemDesign/DeepDives/Flink.md) — keyed state, watermarks for late events, checkpoints, and exactly-once sinks.
- [Data Structures for Big Data](../SystemDesign/DeepDives/DataStructuresForBigData.md) — Count-Min Sketch, Space-Saving, and heavy-hitter summaries in depth.
- [YouTube Top-K (HelloInterview breakdown)](../SystemDesign/ProblemBreakdowns/YoutubeTopK.md) — the source breakdown this doc expands on.
- [Ad Click Aggregator](../SystemDesign/ProblemBreakdowns/AdClickAggregator.md) — a sibling streaming-aggregation problem with the same lambda-shaped pipeline.
