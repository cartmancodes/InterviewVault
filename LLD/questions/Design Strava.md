# 🏃 Design Strava

> **Pattern**: Time-series / Geospatial
> **Difficulty**: Medium

> **Summary**: Strava records an athlete's run or ride as a time-ordered stream of GPS samples, stitches them into an activity with aggregate metrics, and layers social features (friend feeds, segment leaderboards, global heatmaps) on top. The hard parts are ingesting bursty, occasionally-offline, multi-million-concurrent GPS streams without dropping points (10M points/sec, ~500 MB/sec at peak), matching each new track against millions of community segments to compute effort times, and keeping per-segment leaderboards and heatmaps fresh over an ever-growing time-series corpus. The mature design treats the phone as the source of truth during recording, uses Kafka as a durable ingest buffer feeding async enrichment, tiers hot time-series storage against cold S3 blobs, and serves every read from a purpose-built store (Postgres, Redis sorted sets, tile CDN) so the raw GPS stream is never rescanned on the read path.

## 📋 Table of Contents

- [Understanding the Problem](#-understanding-the-problem)
  - [Functional Requirements](#functional-requirements)
  - [Non-Functional Requirements](#non-functional-requirements)
- [Layman's Explanation](#-laymans-explanation)
- [Core Entities](#-core-entities)
- [API Design](#-api-design)
- [High-Level Design](#-high-level-design)
- [Deep Dives](#-deep-dives)
  - [1. GPS Ingest Pipeline](#1-gps-ingest-pipeline)
  - [2. Offline-First Recording on the Phone](#2-offline-first-recording-on-the-phone)
  - [3. Segment Matching](#3-segment-matching)
  - [4. Leaderboards](#4-leaderboards)
  - [5. Global Heatmaps](#5-global-heatmaps)
  - [6. Friend Activity Feed and Realtime Sharing](#6-friend-activity-feed-and-realtime-sharing)
- [Scaling Journey: 0 to infinity](#-scaling-journey-0-to-infinity)
- [Insider Tips and Tricks](#-insider-tips-and-tricks)
- [Expected Depth by Level](#-expected-depth-by-level)
- [Related Concepts](#-related-concepts)

---

## 🎯 Understanding the Problem

Strava records an athlete's run or ride as a time-ordered stream of GPS samples, stitches them into an activity with aggregate metrics (distance, pace, elevation gain), and exposes both personal history and social features (friend feeds, segment leaderboards, global heatmaps) on top of that corpus. The hard parts are not CRUD; they are (1) ingesting bursty, occasionally offline, multi-million-concurrent GPS streams without dropping points, (2) matching each new track against millions of community-defined road/trail segments to compute effort times, and (3) keeping per-segment leaderboards and global heatmaps fresh on top of an ever-growing time-series corpus.

### Functional Requirements

**In scope:**
1. An athlete can start, pause, resume, stop, and save a run or ride; the phone records GPS + timing throughout.
2. During the activity the athlete sees live local stats — current pace, distance, elapsed time, elevation, route trace on a map.
3. After save, the athlete can view their own completed activities with full map trace, splits, elevation profile, and segment efforts.
4. An athlete can view their friends' recent activities in a feed.

**Out of scope:**
1. Friend management (adding / removing / blocking).
2. Authentication and authorization (assumed handled upstream).
3. Social engagement — likes, comments, kudos, photos.
4. Training plans, subscriptions, billing.
5. Device integrations beyond the phone (Garmin, Wahoo, Apple Watch sync) — architecturally similar but out of scope here.

### Non-Functional Requirements

1. **Scale:** 10M concurrent in-progress activities at peak (e.g., Saturday morning worldwide).
2. **Availability >> consistency:** a recording in progress must never be lost because the server is unreachable. Eventual consistency on feeds, leaderboards, and segment matches is acceptable.
3. **Offline-tolerant recording:** GPS capture must continue in remote areas with no network; upload when connectivity returns. The "truth" of an activity lives on the device until it is acknowledged by the server.
4. **Live local accuracy:** on-device stats (distance, pace, elevation) must update each second against the fresh GPS sample — no round-trip to the server required.
5. **Ingest throughput:** at 1 Hz sampling, 10M concurrent activities = 10M points/sec sustained. With ~50 bytes/point, ~500 MB/sec of raw ingest.
6. **Storage growth:** a 1-hour run at 1 Hz is 3,600 points ≈ 180 KB raw. 10M activities/day × 180 KB ≈ 1.8 TB/day of raw GPS, before indexes and aggregates.
7. **Latency targets:** activity save → visible in own history in seconds; friend feed visible in tens of seconds; segment leaderboard refreshed within minutes of the activity upload.

---

## 🧒 Layman's Explanation

Picture a running club's logbook on the clubhouse desk. After each run, members write down their route and time. Every Sunday the club secretary reads the week's entries and posts the fastest times for each favourite stretch of road. **Strava** is that logbook, with the **phone** as each member's pocket notebook (recording, even offline), a **GPS upload** as handing in the page, a **segment** as a named stretch of road, and the **leaderboard** as the secretary's posted rankings. The secretary is software, so rankings update within minutes for millions of athletes.

```mermaid
flowchart LR
    A["Pocket notebook<br/>(phone records GPS offline)"] -->|"hands in pages"| B["Clubhouse desk<br/>(ingest service + Kafka)"]
    B --> C["Secretary<br/>(segment matcher)"]
    C --> D["Posted rankings<br/>(leaderboard in Redis)"]
    B --> E["Filing cabinet<br/>(object storage)"]
    style A fill:#FCE5EA
    style B fill:#FFF6C9
    style C fill:#DDF3EC
    style D fill:#EAF5FD
    style E fill:#EAF5FD
```

---

## 🔑 Core Entities

| Entity | Fields | Notes |
|---|---|---|
| **User** | `user_id` (PK), `display_name`, `home_region`, `weight`, `ftp`, `privacy_default`, `created_at` | Athlete profile. Weight/FTP feed derived metrics like calories and power zones. |
| **Activity** | `activity_id` (PK), `user_id` (FK), `type` (run/ride/hike), `started_at`, `ended_at`, `total_distance_m`, `moving_time_s`, `elevation_gain_m`, `avg_hr`, `status` (uploading/processed/failed), `visibility`, `gps_blob_ref` | The immutable record of a completed effort. Aggregates are denormalized so the activity detail page doesn't need to rescan the GPS stream. |
| **GPSTrace** (the stream) | `activity_id`, `ts`, `lat`, `lon`, `alt`, `speed`, `hr` (optional), `cadence` (optional) | 1 Hz time series. Belongs to exactly one activity. Stored as a compressed blob (e.g., GPX / FIT / custom delta-encoded format) in object storage for cheap cold access, and/or in a time-series DB for hot analytical queries. |
| **Segment** | `segment_id` (PK), `creator_id`, `name`, `activity_type`, `polyline` (ordered list of `(lat, lon)`), `start_point`, `end_point`, `length_m`, `bounding_box`, `geohash_cells[]` | A community-defined named stretch of road or trail. Immutable once created. Indexed spatially so a new track can be checked against nearby segments in O(relevant-area) instead of O(all-segments). |
| **SegmentEffort** | `effort_id` (PK), `segment_id` (FK), `activity_id` (FK), `user_id` (FK), `started_at`, `elapsed_s`, `moving_time_s`, `rank_overall`, `rank_in_gender`, `rank_in_age_group` | One athlete's one attempt at one segment. The unit record that feeds leaderboards. |
| **Leaderboard** (derived) | `segment_id`, `scope` (all-time/yearly/this-year-for-me/following), `entries: [(user_id, effort_id, elapsed_s, rank)]` | Not a source-of-truth table; a materialized view over `SegmentEffort` kept in Redis sorted sets for O(log n) insert and O(1) top-K read. |
| **HeatmapTile** (derived) | `zoom`, `x`, `y`, `activity_type`, `counts` (pixel grid of activity pass-counts) | A precomputed map tile aggregating anonymized activity density. Rebuilt periodically from the GPS corpus. |
| **FeedEntry** (derived) | `owner_id`, `activity_id`, `created_at` | Fan-out-on-write entry so `GET /feed` is a cheap range scan, not a join across friends. |

---

## 🔌 API Design

```http
# Start a new activity (client mostly records locally; this reserves an ID)
POST /activities
{
  "type": "run",
  "started_at": "2026-04-20T14:00:00Z",
  "client_activity_uuid": "a1b2-..."   // idempotency key from the phone
}
200 OK
{ "activity_id": "9f3..." }

# Stream GPS points while recording (batched, resumable)
POST /activities/{activity_id}/points
{
  "batch_id": 42,
  "points": [
    { "ts": 1713621600, "lat": 47.6062, "lon": -122.3321, "alt": 56, "speed": 3.2, "hr": 142 },
    ...
  ]
}
202 Accepted
{ "last_acked_batch_id": 42 }

# Finalize and request server-side processing (segment match, aggregates)
POST /activities/{activity_id}/complete
{
  "ended_at": "2026-04-20T15:02:17Z",
  "client_summary": { "distance_m": 12050, "moving_time_s": 3737, "elevation_gain_m": 148 }
}
200 OK
{ "activity_id": "9f3...", "status": "processing" }

# Read own activity detail
GET /activities/{activity_id}
200 OK
{ "activity_id": "...", "summary": {...}, "segment_efforts": [...], "trace_url": "https://cdn/..." }

# Friend feed
GET /feed?cursor=...&limit=20
200 OK
{ "items": [ { "activity_id": "...", "user": {...}, "summary": {...} } ], "next_cursor": "..." }

# Segment leaderboard
GET /segments/{segment_id}/leaderboard?scope=all-time&gender=M&age=30-34&top=100
200 OK
{ "entries": [ { "rank": 1, "user": {...}, "elapsed_s": 214, "activity_id": "..." } ] }

# Heatmap tile (served via CDN)
GET /heatmap/{type}/{z}/{x}/{y}.png
200 OK (image/png, Cache-Control: public, max-age=86400)
```

**Idempotency:** both `POST /activities` (`client_activity_uuid`) and point batches (`batch_id` monotonic per activity) are idempotent so a phone with flaky connectivity can safely retry without creating duplicates or gaps.

**Writes are client-authoritative until completion.** The phone owns the in-progress activity. The server's job during recording is only to durably stage whatever has been uploaded so far — if the phone dies, whatever made it up is recoverable, but that's a best-effort nicety, not the primary promise.

---

## 🏗️ High-Level Design

```mermaid
graph TB
    subgraph Client
        PH[Phone<br/>local store + UI<br/>authoritative during record]
    end

    GW[API Gateway]

    subgraph Ingest["Hot Ingest (10M concurrent)"]
        IS[Ingest Service<br/>stateless]
        KAFKA[[Kafka<br/>topic: gps.raw<br/>partitioned by activity_id]]
    end

    subgraph Enrichment["Async Enrichment"]
        SP[Stream Processor<br/>Flink / Kafka Streams<br/>rolling aggregates]
        SM[Segment Matcher<br/>async]
        LU[Leaderboard Updater]
    end

    subgraph Stores
        TS[(Time-Series Store<br/>Timescale / Influx<br/>hot)]
        S3[(Object Storage<br/>GPX/FIT blob per activity<br/>cold, canonical)]
        PG[(Postgres<br/>activity metadata)]
        RS[(Redis<br/>sorted sets + feeds)]
        CDN[CDN<br/>precomputed heatmap tiles]
    end

    subgraph ReadServices["Read Services"]
        AS[Activity Service]
        FS[Feed Service]
        LS[Leaderboard Service]
    end

    PH -->|batched POST /points| GW
    GW --> IS
    IS --> KAFKA
    KAFKA --> TS
    KAFKA --> S3
    KAFKA --> SP
    SP --> SM
    SM --> LU
    LU --> RS

    AS --> PG
    AS --> S3
    FS --> RS
    FS --> AS
    LS --> RS

    PH -.GET /activities.-> AS
    PH -.GET /feed.-> FS
    PH -.GET /leaderboard.-> LS
    PH -.GET /heatmap tile.-> CDN

    style KAFKA fill:#FFF6C9
    style TS fill:#EAF5FD
    style S3 fill:#EAF5FD
    style PG fill:#EAF5FD
    style RS fill:#EAF5FD
    style CDN fill:#EDE8FA
    style IS fill:#DDF3EC
```

Three distinct paths with different SLAs:

1. **Hot ingest** (live recording) — optimized for throughput and survivability, not query. Goal: accept the point, durably log it, ack the client. No synchronous work on the request path.
2. **Async enrichment** — Kafka consumers compute aggregates, match segments, update leaderboards, fan out feed entries. Failures are retried from Kafka offsets; nothing here is on a user's request path.
3. **Read** — every read hits a purpose-built store (Postgres for activity metadata, S3+CDN for the trace polyline, Redis for feeds and leaderboards, tile CDN for heatmaps). The GPS stream is never rescanned on the read path.

The time-series store and the object store hold the same data at different tiers: time-series for analytical queries on recent activity, S3 for the canonical cheap long-term copy. Older activities age out of the time-series store; the blob in S3 remains forever.

---

## 🔬 Deep Dives

### 1. GPS Ingest Pipeline

**Problem:** 10M concurrent activities at 1 Hz = 10M points/sec sustained. Writing each point synchronously to a durable relational DB would require ~10M write IOPS, which is not achievable on a single primary and wasteful (each point is tiny and almost never read individually). Meanwhile, phones have spotty connectivity and will retry in bursts, so instantaneous peaks can be 5-10x the sustained rate. A further complication: raw GPS samples off a consumer phone are noisy — ±5-15 meter positional errors, occasional dropout spikes where a point teleports 500 m then snaps back, and complete signal loss in tunnels or canyons.

**Solution:**

1. **Batched upload from the phone.** The phone samples at 1 Hz locally and flushes in batches (e.g., every 30-60 seconds, or on wifi reappearance). Each batch has a monotonic `batch_id` per activity so the server can detect duplicates and gaps.
2. **Stateless ingest service.** The service does the minimum work: validate shape, attach `user_id` and `activity_id`, and produce the batch to Kafka. No DB write, no segment match, no aggregate update on the hot path. This is what lets one fleet handle millions of concurrent streams on modest hardware.
3. **Kafka as the durable buffer.** Partition the `gps.raw` topic by `activity_id` so all points for one activity land on one partition in order. Retention is long enough (hours-to-days) that downstream consumers can reprocess on failure without re-asking the phone.
4. **GPS smoothing before storage.** A preprocessing consumer reads from `gps.raw` and applies noise reduction before any point reaches a durable store:
   - **Outlier removal:** discard points that imply physically impossible speeds (e.g., >250 km/h for a runner, >600 km/h for a cyclist). These are GPS spikes, not real movement.
   - **Kalman filter or Douglas-Peucker simplification:** Kalman smooths noisy coordinates using a statistical model of movement; Douglas-Peucker removes collinear intermediate points that add no geometric information. A 1-hour run at 1 Hz yields ~3,600 raw points; after Douglas-Peucker at a 5-meter tolerance, that often drops to 200-400 points — a 10x reduction with negligible visual difference.
   - **Gap filling:** if GPS is lost for <30 seconds (tunnel), linearly interpolate positions between the last good point and the first recovered point. Mark these synthetic points as estimated in the schema so they can be excluded from precision analytics.
   - Store the smoothed trace, not the raw one. This reduces time-series storage by 5-10x and makes downstream geometric matching more reliable.
5. **Downstream consumers fan out from the smoothed stream:**
   - **Time-series writer** writes each smoothed point into Timescale / Influx for recent-activity analytical queries.
   - **Blob assembler** buffers the stream per activity and, on `complete`, writes a single compressed GPX/FIT blob to S3. That blob is the canonical long-term copy.
   - **Stream processor (Flink / Kafka Streams)** maintains rolling aggregates per activity (distance, elevation gain) so the activity detail page has summary fields populated even before the blob is fully written.
6. **Elevation correction.** GPS altitude is unreliable (±20-30 m errors). A separate enrichment step queries a Digital Elevation Model (DEM) — a globally gridded dataset (SRTM or ASTER, several TB total) — to replace each point's GPS altitude with the ground elevation at that coordinate. The DEM is queried per activity bounding box, fetching the relevant elevation patches in a single batch lookup rather than one query per point.

The pipeline, from noisy phone sample to purpose-built stores:

```mermaid
graph LR
    PH[Phone<br/>1 Hz local sampling<br/>batched flush] -->|POST /points| IS[Ingest Service<br/>validate + tag<br/>stateless]
    IS -->|produce| K[[Kafka<br/>gps.raw<br/>by activity_id]]
    K --> PRE[Smoothing Consumer<br/>outlier removal<br/>Kalman / Douglas-Peucker<br/>gap filling]
    PRE --> TSW[Time-Series Writer<br/>Timescale / Influx]
    PRE --> BA[Blob Assembler<br/>GPX/FIT to S3<br/>on complete]
    PRE --> SPX[Stream Processor<br/>rolling aggregates]
    PRE --> DEM[DEM Enrichment<br/>replace GPS altitude<br/>per bounding box]

    style PH fill:#FCE5EA
    style K fill:#FFF6C9
    style PRE fill:#FFF6C9
    style TSW fill:#EAF5FD
    style BA fill:#EAF5FD
    style SPX fill:#DDF3EC
    style DEM fill:#DDF3EC
```

**Tradeoff:** end-to-end latency from phone sample to "queryable on server" is seconds-to-tens-of-seconds, not milliseconds. That's acceptable because the live UX is served by on-device computation — the server doesn't need to be fresh to keep the athlete's phone displaying correct pace.

> ⚠️ **Why not write each point to Postgres directly?** The per-point write amplification (WAL, index maintenance, replication) would cost orders of magnitude more than the information content is worth. Time-series stores are column-oriented with compression tuned for this shape and get 10-50x better per-byte and per-IOP economics. Additionally, mixing GPS time-series rows with relational metadata in Postgres forces every segment query and leaderboard lookup to wade through millions of time-series rows it has no interest in.

### 2. Offline-First Recording on the Phone

**Problem:** The hardest requirement — "must work in remote areas without network" — means the server is not the source of truth during a recording. Any design that requires round-trips to the server per sample, or even per minute, breaks as soon as the athlete enters a canyon.

**Solution:** Treat the phone as the authoritative store for in-progress activities.

The activity's lifecycle spans the phone (authoritative during recording) and the server (authoritative after upload):

```mermaid
stateDiagram-v2
    [*] --> Recording: start (POST /activities)
    Recording --> Paused: pause
    Paused --> Recording: resume
    Recording --> Uploading: stop + complete
    Paused --> Uploading: stop + complete
    Uploading --> Processing: server reconciles batches<br/>requests missing ranges
    Processing --> Processed: aggregates + segment match done
    Processing --> Failed: processing error
    Failed --> Processing: retry from Kafka offset
    Processed --> [*]

    note right of Recording
        Phone is source of truth.
        Live stats computed on-device.
        Batches drained when network returns.
    end note
```

- GPS samples are written to a local append-only log (SQLite WAL, flat file, or similar) as they arrive from the OS location provider.
- Live stats (pace, distance, elevation gain) are computed entirely on-device from the local log. No server dependency.
- A background uploader drains the log in batches when network is available, tagging each batch with a monotonic `batch_id` and the `client_activity_uuid`.
- On `complete`, the phone sends the `ended_at` plus a client-computed summary. The server reconciles: it already has most batches, will request any missing ranges, and then kicks off async processing.
- If the phone dies before `complete`, the server still has every batch that was successfully uploaded and can "recover" the activity on next login.

**Two-truth model:** the phone computes aggregates during the activity, and the server recomputes them after upload. These numbers are allowed to differ by small amounts because of clock skew, GPS smoothing applied server-side, and DEM-corrected elevation replacing GPS altitude. The server's numbers are canonical for leaderboards and public display; the phone's numbers are canonical for live UX during the recording. Surfacing this reconciliation clearly in the UI ("Your GPS recorded 12.1 km; server confirmed 12.05 km after correction") avoids athlete confusion.

**Tradeoff:** duplicate computation. Accept it — the correctness guarantee of server-side recomputation is worth the redundancy. Any shortcut that trusts the phone's numbers for leaderboards opens the door to trivial manipulation.

### 3. Segment Matching

**Problem:** When a new activity completes, determine which of the millions of community segments the athlete traversed, and for each, the time spent. Naive approach — compare the new polyline against every segment — is O(segments) per activity; at millions of segments × 10M daily activities it's catastrophic. Compounding this, segment matching cannot block the activity upload response — if matching takes 30-60 seconds, the athlete cannot stare at a spinner waiting for their KOM to appear.

**Solution:** Spatial pre-filter, then geometric match, fully asynchronous.

1. **Asynchronous job enqueue.** The moment the blob assembler writes the complete trace to S3, a `segment_match_requested` event is enqueued to Kafka. The athlete immediately sees their activity with status "Analyzing segments..." The matcher runs entirely off the critical path.
2. **Bounding-box index of segments** stored in a spatial index (R-tree in PostGIS, or S2/H3/geohash cells). At segment-creation time each segment's bounding box and the set of geohash cells its polyline crosses are indexed.
3. **Pre-filter by cell overlap.** For a new activity, compute the geohash cells its polyline crosses (typically dozens to hundreds at an appropriate precision) and fetch only the segments that share at least one cell. This drops the candidate set from millions to typically hundreds.
4. **Geometric match.** For each candidate segment, walk the activity's GPS points and look for (a) the point closest to the segment's `start_point` within a tolerance (e.g., 10 m), then (b) a continuous sub-path through the activity that tracks the segment's polyline within tolerance to `end_point`. Record the elapsed time between those two moments as a `SegmentEffort`.
5. **Tolerance tuning per activity type.** Bikes follow roads closely — a 5-meter tolerance is sufficient and tight enough to reject a parallel path. Runners on trails deviate more and GPS is noisier in tree cover — a 15-20 meter tolerance is appropriate. Too tight misses real efforts due to GPS drift; too loose credits efforts on adjacent paths.
6. **Results written downstream.** Segment efforts are written to the `SegmentEfforts` table and forwarded to the Leaderboard Updater. A notification service checks if any effort is a new KOM/PR and, if so, enqueues a push notification to the athlete.

The full async matching flow, from blob write to leaderboard update:

```mermaid
sequenceDiagram
    participant BA as Blob Assembler
    participant K as Kafka
    participant SM as Segment Matcher
    participant SI as Spatial Index<br/>(PostGIS / H3)
    participant DB as SegmentEfforts (Postgres)
    participant LU as Leaderboard Updater
    participant NS as Notification Service

    BA->>K: segment_match_requested (trace in S3)
    Note over SM: Athlete sees "Analyzing segments..."
    K->>SM: consume event
    SM->>SM: compute geohash/H3 cells of trace
    SM->>SI: fetch segments sharing a cell
    SI-->>SM: candidate segments (millions → hundreds)
    loop each candidate
        SM->>SM: geometric match start→end within tolerance
    end
    SM->>DB: write SegmentEffort (elapsed_s)
    SM->>LU: forward effort
    LU->>LU: ZADD to relevant sorted sets
    SM->>NS: check new KOM/PR
    NS-->>NS: enqueue push if achievement
```

**Why not match live during the activity?** It's wasteful — the athlete may abandon, pause, or go off-route. It also requires streaming segment data to the phone, which bloats the install. Post-hoc matching on the server is simpler, runs once against the final smoothed polyline, and benefits from DEM-corrected elevation for climbing segments.

**Technology:** PostGIS with GiST index on segment bounding boxes, or Uber's H3 / Google's S2 hex-cell indexes for more uniform cell sizes than geohash. H3 is especially nice here because cell neighbors are well-defined, resolution is explicit, and the hierarchy (coarser cells for pre-filtering, finer cells for match) maps directly onto the two-phase approach.

### 4. Leaderboards

**Problem:** For each segment, serve top-K efforts across multiple slices — all-time, this year, this month, by gender, by age group, by "people you follow" — with low read latency and fresh updates as new efforts arrive. Efforts arrive at ~the rate of completed activities (100s/sec at scale); leaderboards are read at orders-of-magnitude-higher rates (every segment view hits them). A `SELECT MIN(elapsed_time) ... LIMIT 10` against a table with 500K efforts for a popular segment requires scanning all 500K rows — unacceptable at read scale.

**Solution:** Precomputed, incrementally updated materialized views in Redis.

1. **Redis Sorted Set per (segment, scope).** Key like `lb:{segment_id}:alltime:M:30-34`, member = `user_id`, score = `elapsed_s`. `ZADD` on new effort is O(log n); `ZRANGE 0 99` for top-100 is O(log n + k). For a popular segment with 500K efforts, the sorted set holds 500K members but `ZRANGE` for the top 10 is still O(log N + K) — effectively constant compared to a table scan.
2. **Write path.** When the Segment Matcher produces a `SegmentEffort`, the Leaderboard Updater publishes to all relevant sorted sets: the all-time board, the this-year board, the this-month board, the gender-partitioned boards, and the age-group boards. Each update is a single `ZADD`, so the fanout cost is bounded (constant number of scope sets per effort).

A single effort fans out to a bounded set of scope-partitioned sorted sets — the sort happens once at write time, so every read is O(log n + k):

```mermaid
graph TB
    E[New SegmentEffort<br/>elapsed_s, user_id]
    E -->|ZADD| A[lb:seg:alltime]
    E -->|ZADD| Y[lb:seg:2026]
    E -->|ZADD| M[lb:seg:2026-04]
    E -->|ZADD| G[lb:seg:alltime:M]
    E -->|ZADD| AG[lb:seg:alltime:30-34]
    E -->|ZADD per follower| F[lb:seg:following:follower_id]

    A --> R[ZRANGE 0 99<br/>top-K read O log n + k]
    Y --> R
    M --> R
    G --> R
    AG --> R
    F --> R

    style E fill:#FFF6C9
    style A fill:#EAF5FD
    style Y fill:#EAF5FD
    style M fill:#EAF5FD
    style G fill:#EAF5FD
    style AG fill:#EAF5FD
    style F fill:#EAF5FD
    style R fill:#DDF3EC
```
3. **"People you follow" leaderboards** require a different approach. Precomputing a sorted set per `(segment_id, user_id)` is a combinatorial explosion. Instead: at write time, when a user completes a segment, fan out a `ZADD` to sorted sets for each of their followers (`lb:{segment_id}:following:{follower_id}`). This mirrors the social feed fan-out pattern — writes are amplified but reads are O(1). For users with massive follower counts, fall back to merge-on-read: fetch the viewing user's follow list and `ZINTERSTORE` their efforts on this segment at query time.
4. **Yearly / monthly boards** live on per-period keys (`lb:{segment_id}:2026`) so they naturally expire via TTL or get swept at period rollover.
5. **Cheater / private effort filtering.** Leaderboard entries are "logical" — on read, the service hydrates entries with current privacy/flagging state from Postgres and filters. A user who goes private disappears from the visible top-K without needing to re-sort the set.

**Tradeoff:** storage. Each segment carries ~dozens of sorted sets. Millions of segments × dozens of scopes × thousands of entries = non-trivial Redis footprint. Mitigate by only materializing "active" segments (ones with efforts in the last N months) and rebuilding cold ones lazily on first read.

**Why not just query Postgres?** A `SELECT ... ORDER BY elapsed_s LIMIT 100 WHERE segment_id = ? AND year = 2026 AND gender = 'M'` works functionally but every leaderboard view is a sort, and at read-heavy scale that's the bottleneck. Redis sorted sets move the sort to write time (once) and make reads O(log n + k) regardless of total effort count.

### 5. Global Heatmaps

**Problem:** Render a world map where pixel brightness reflects how many activities have passed through that location. Across all Strava users, the corpus is billions of GPS points. Rendering this live per request is impossible; even the data volume involved exceeds what one viewport can pull. The challenge extends to privacy: the heatmap must never reveal where individual athletes live, even if their start/end points are clustered at a residential address.

**Solution:** Offline tile pipeline with privacy obfuscation baked in.

1. **Privacy filtering first.** Before any point contributes to the heatmap, drop any point that falls within a user's declared privacy zone (a configurable radius around home/work coordinates). This is done in the batch job, not at render time — the heatmap tile itself never contains home-area density, even if a million athletes start their runs from the same neighborhood park.
2. **Quantize points to map tiles.** Every remaining GPS point is mapped to a pixel inside a (zoom, x, y) tile at zoom levels 3-15. For zoom 14 at equator, one tile covers ~2.4 km per side at 256 px — roughly 10 m/pixel.
3. **Aggregate pass-counts per pixel.** A batch job (Spark / Flink) reads the GPS corpus from S3 and produces, per (activity_type, zoom, x, y), a 256×256 grid of counts. Each point contributes +1 to the pixel it hits; line-drawing between successive points ensures segments between samples count too.
4. **Colorize and emit tile images.** Apply a log-scale colormap (heatmap brightness) and write a PNG (or vector MVT) tile to object storage. The CDN fronts these tiles with long cache TTLs.
5. **Refresh cadence.** Full global rebuild is expensive; do it weekly. Incremental updates (just the last week's activities, merged into last-good tiles) can run daily or hourly for regions with heavy activity. Hot urban tiles (cities, popular trail heads) are refreshed more frequently than rural tiles that change rarely.
6. **Privacy zones are enforced at aggregation time, not at query time.** Because tiles are pre-rendered and served from CDN, there is no per-request opportunity to apply per-user privacy zones. Instead the batch job excises all privacy-zone-adjacent points before writing any pixel data. This means athletes cannot retroactively remove their data from older heatmap tiles without a full tile rebuild for the affected zoom/region — a known product limitation documented in Strava's privacy settings.

**Why pre-render tiles instead of vector overlays?** At global zoom levels, sending raw point data to the client is gigabytes. PNG tiles are tiny (~10s of KB) and the CDN handles scale.

**Tradeoff:** freshness vs cost. Tiles are hours-to-days stale. That's fine — the heatmap is an aggregate view, not a live tracker. The privacy tradeoff (no retroactive removal from existing tiles without rebuild) is acceptable given the privacy zones excise the most sensitive data (home/work) proactively.

### 6. Friend Activity Feed and Realtime Sharing

**Problem:** Show a user's friends' recent activities in a chronological feed. Each activity's completion must reach every follower's feed within seconds-to-tens-of-seconds, at 10M+ DAU scale. The problem is structurally identical to Twitter's home timeline — a well-studied fan-out problem with a known solution, but with specific constraints imposed by the athlete social graph (follow counts are typically much smaller than Twitter celebrities, but a handful of pro athletes have millions of followers).

**Solution:** Fan-out on write for normal athletes, hybrid fan-out for celebrities.

1. **On activity `complete`,** publish an `activity.completed` event to Kafka.
2. **Feed Fanout Service** consumes the event, looks up the poster's followers in a follow-graph store, and writes one `FeedEntry` row per follower to a per-user feed store (Redis list / sorted set by timestamp, or a Cassandra partition per user).
3. **Read** is then a cheap range scan against a single key: `LRANGE feed:{user_id} 0 N`.
4. **Celebrity exception.** For users with very large follower counts (pro athletes with millions of followers), per-follower fanout is expensive and mostly wasted — most followers never open the app that day. For these, skip fanout and merge-on-read: `GET /feed` fetches the viewer's fanned-out entries plus pulls recent activities for any celebrities they follow. Small constant-size union at read time. The threshold (e.g., >50K followers) is a configurable cutoff.
5. **KOM/PR notifications are a separate concern.** When the segment matcher determines that an athlete has set a new KOM or personal record, a notification event flows to a dedicated Notification Service — not through the social feed. The feed shows activities; the notification system shows achievements. Conflating them creates ordering and deduplication nightmares.
6. **Realtime push** (optional): when a follower's device is active, a WebSocket channel pushes new feed entries as they're fanned out, so the feed updates without polling. Falls back to pull on reconnect.

**Tradeoff:** fanout-on-write trades write amplification (O(followers) writes per activity) for cheap reads. It's the right choice when reads vastly outnumber writes, which they do for a social product. The celebrity hybrid prevents the pathological case where one pro athlete completing a race triggers 2M Redis writes synchronously.

---

## 📈 Scaling Journey: 0 to infinity

This section is my own framing for how a Strava-style backend concretely evolves. Each stage shows what you build, what you deliberately skip, and the failure mode that forces the next step.

```mermaid
graph LR
    S1["Stage 1<br/>0–100 users<br/>Single server + Postgres<br/>upload GPX at end"]
    S2["Stage 2<br/>100–1K<br/>Postgres meta + S3 blobs<br/>async aggregate job"]
    S3["Stage 3<br/>1K–100K<br/>Ingest Svc + Kafka<br/>PostGIS match + Redis"]
    S4["Stage 4<br/>100K–10M<br/>Timescale hot / S3 cold<br/>Flink + heatmap batch"]
    S5["Stage 5<br/>10M+<br/>Multi-region active-active<br/>edge tiles + sub-min lag"]

    S1 -->|"gps_points table dominates storage"| S2
    S2 -->|"cron segment match won't scale"| S3
    S3 -->|"consumers CPU-bound on Saturday peak"| S4
    S4 -->|"single-region ingest, cross-Pacific WAN"| S5

    style S1 fill:#FCE5EA
    style S3 fill:#FFF6C9
    style S5 fill:#DDF3EC
```

### Stage 1: 0-100 Users (MVP)

**Goal:** prove the loop — phone records a run, server stores it, the athlete can view it later with a map.

**Architecture:** Single server running the API + Postgres on the same box. One table per core entity: `users`, `activities`, and a `gps_points(activity_id, ts, lat, lon, alt)` table. The phone uploads the entire GPX blob at activity end (no live streaming); the server parses it, inserts summary into `activities`, and stores the raw GPX as a file on local disk (or a `bytea` column if really lazy). Map rendering uses an off-the-shelf tile provider (Mapbox, OSM).

**What you skip:** Kafka, S3, Redis, segment matching, leaderboards, heatmaps, friend feed. Don't even have "complete vs in-progress" — the activity materializes on upload.

**Failure mode that pushes to Stage 2:** the `gps_points` table grows by a row every second per activity and becomes the dominant storage footprint within weeks. Index maintenance on a relational table with millions of 50-byte rows is wasteful, and the activity detail page starts taking seconds to render the polyline because it's pulling thousands of rows per view.

### Stage 2: 100-1,000 Users (Early Growth)

**Goal:** stop abusing the relational DB for raw time-series data, and separate the athlete-visible metadata from the bulk GPS bytes.

**Architecture:**
- Keep Postgres for `users`, `activities` (metadata only), and `segments`.
- Move raw GPS traces out: the phone uploads a compressed GPX/FIT blob at `complete`, and the server stores it in **object storage (S3)**, keeping only a `gps_blob_ref` URL in the `activities` row.
- Activity detail page streams the blob via S3 + CDN, not through the API server.
- Introduce a simple async job (a cron or SQS worker) that, on new activity, recomputes aggregates from the blob and updates the `activities` summary columns.
- Still one app server, still no live ingest during the run.

**What you skip:** time-series DB, Kafka, segment matching in real time, Redis, multi-region. Postgres + S3 handles hundreds of activities per day easily.

**Failure mode that pushes to Stage 3:** segment matching is now product-critical (athletes demand leaderboards), and doing it per-activity in a cron job against every segment in a Postgres `segments` table does not scale — and running the matcher on the API server starves the live request path. Also, athletes want live-updating stats in the app that reconcile with server data, so upload-at-end stops feeling modern.

### Stage 3: 1K-100K Users (Product-Market Fit)

**Goal:** split the write path from the analytical path, introduce live streaming ingest, and stand up asynchronous enrichment.

**Architecture:**
- **Ingest Service** as its own fleet behind the load balancer. Accepts batched GPS point uploads during active activities and writes them to **Kafka** (`gps.raw`, partitioned by `activity_id`).
- **Blob Assembler** consumer buffers per-activity streams and, on `complete`, writes the canonical GPX blob to S3. This is the same object store as Stage 2 — the entry point just changed.
- **Segment Matcher** consumer: on `complete`, pulls the blob, runs the spatial pre-filter + geometric match against segments stored in **PostGIS** with a GiST R-tree index on bounding boxes, and writes `SegmentEffort` rows.
- **Leaderboard Service** with Redis sorted sets for top-K per (segment, scope). Segment efforts get `ZADD`ed as they're produced.
- **Feed Service** with fan-out-on-write into a per-user Redis feed list.
- Postgres primary + read replica for `users`, `activities` metadata, `segments`, `segment_efforts`.

**What you skip:** tiered hot/cold storage (everything's "hot" at this size), multi-region, edge CDN compute, heatmaps (still out of scope or built as a naive weekly batch).

**Failure mode that pushes to Stage 4:** two things converge. (1) The `gps_points` data (still referenced for some analytical queries like "show me my pace graph") no longer fits comfortably in Postgres — tens of millions of activities × thousands of points each. (2) Kafka consumers doing per-activity segment matching are CPU-bound during Saturday-morning spikes, and the queue backs up to tens of minutes, violating the "leaderboard fresh within minutes" target.

### Stage 4: 100K-10M Users (Scale-Out)

**Goal:** separate hot analytical time-series from cold blob storage, horizontally scale the stream processors, and introduce precomputed heatmaps.

**Architecture:**
- **Time-series database (Timescale or InfluxDB)** becomes the hot analytical store for recent activities' GPS streams. The Ingest pipeline writes there in addition to S3. Timescale gives you columnar compression and time-range queries 10-100x faster than row-oriented Postgres.
- **Tiered GPS storage:**
  - Hot tier (last ~90 days): in Timescale, indexed by `activity_id` + time, supports fast per-activity playback and aggregation queries.
  - Cold tier (older): only in S3 as the GPX blob. Retrieval is still cheap for individual activity views; bulk analytical queries over cold data go through a Spark/Athena job, not a live request.
- **Stream processor (Flink)** replaces ad-hoc Kafka consumers for rolling aggregates and segment matching. Horizontally scales by partition; checkpoints to S3 so a crashed worker resumes from the last committed offset without reprocessing.
- **Heatmap pipeline** runs as a weekly Spark batch over S3 GPX blobs, producing tiles at zoom 3-15 for each activity type into a `heatmap/` bucket behind the CDN. Incremental daily updates merge the last day's tiles into the baseline.
- **Redis Cluster** (not a single instance) hosts leaderboards and feeds, sharded by `segment_id` and `user_id` respectively so no single key is hot.
- **Postgres** is sharded vertically by concern: one cluster for users/activities metadata, one for segments/efforts (with PostGIS). Both have read replicas.

**What you skip:** full multi-region active-active — still single-region with CDN fronting reads. Cross-region replication of Kafka and Postgres is a Stage 5 problem.

**Failure mode that pushes to Stage 5:** 10M concurrent activities worldwide means a single-region ingest fleet sees 500 MB/sec from Asia at Asia's peak while us-east-1 is asleep, and the cross-Pacific WAN latency during Asian peak hurts phone upload reliability. Also, the heatmap is stale by a week, which is visible to the product team.

### Stage 5: 10M+ Users (Hyperscale)

**Goal:** regionalize ingest, push read paths to the edge, and push enrichment freshness down to sub-minute.

**Architecture:**
- **Multi-region active-active ingest.** Ingest Services in us-east, eu-west, ap-south, each writing to a regional Kafka cluster. Activity records carry a `home_region` and stay there; cross-region replication (MirrorMaker 2, or a managed equivalent) copies the Kafka topic to other regions for consumers (heatmap, global leaderboard builder) that need the world's data.
- **Regional blob stores,** with S3 cross-region replication for disaster recovery but reads going to the user's home region bucket.
- **Regional Redis Clusters** for feeds and leaderboards. Global leaderboards for a segment need a single authoritative Redis shard per segment — route segment updates from all regions to the segment's home region (decided by hash), tolerating the cross-region write latency because leaderboard writes are async anyway.
- **Edge-cached heatmap tiles** via the CDN (Cloudflare, CloudFront) with purge-on-publish when a new tile batch lands. Tile generation moves from weekly to daily-incremental, and hot regions (urban centers, popular trails) update more frequently.
- **Flink segment-matching job** parallelized enough to keep end-to-end lag (phone completes -> leaderboard updated) under 60 seconds at p99 even during Saturday-morning peak.
- **Cold storage tier for old activities:** blobs older than N years move from S3 Standard to Glacier. Activity detail pages for ancient activities may take a second longer on first view (retrieval from Glacier), but the `activities` row stays in Postgres so listing still works.
- **Abuse detection pipeline:** anomalous speed profiles (motorcycle-paced "runs") flagged during segment matching and excluded from public leaderboards.
- **Operational maturity:** regional failover runbooks, cross-region Kafka lag dashboards, per-shard Redis capacity alerts, chaos drills on ingest with simulated phone retry storms.

Beyond this, scaling is mostly cost and operational engineering — renegotiate CDN and object-storage pricing, tune Timescale retention against query patterns, and push the heatmap pipeline onto spot / preemptible compute.

---

## 💡 Insider Tips and Tricks

### GPS Traces Are Noisy — Smoothing Is Required Before Storage

Raw GPS points from a phone contain ±5-15 meter errors, dropout spikes (a point teleporting 500m then back), and tunnels where GPS is lost. Before storing, apply: (1) Kalman filter or Douglas-Peucker simplification to remove noise and reduce point count; (2) outlier removal (discard points implying physically impossible speeds like 300km/h); (3) gap filling for short GPS dropouts via linear interpolation. Store the smoothed trace, not the raw one.

### Activity Data Is Time-Series — Separate It from Relational Metadata

Activity metadata (name, type, start time, athlete ID, distance, duration) belongs in a relational DB (Postgres). The GPS trace (thousands of lat/lng/elevation/timestamp tuples per activity) is time-series data that belongs in a time-series store (TimescaleDB, InfluxDB) or a columnar format in S3 (Parquet). Mixing them means scanning thousands of time-series rows for relational queries, or doing geo lookups on a relational DB that's not optimized for spatial queries.

### Segment Matching Is Computationally Expensive — Run It Asynchronously

A segment is a defined stretch of road. When an activity is uploaded, every segment in the world must be checked against the activity's GPS trace to see if the athlete "completed" that segment. There are millions of segments and an activity can match thousands. This cannot run synchronously during upload. Enqueue a "match segments" job to a queue; workers process it in the background. The athlete sees "Analyzing segments..." for 30-60 seconds after upload before KOMs/PRs appear.

### Segment Leaderboards Use Bounded Sorted Sets, Not Full Scans

For a popular segment with 500K efforts, "find top 10 times" as a `SELECT MIN(elapsed_time) ... LIMIT 10` requires scanning all 500K rows. Use Redis sorted sets: `ZADD segment:{id}:leaderboard elapsed_time effortId` on each segment completion. `ZRANGE` for the top 10 is O(log N + K). For the "friends leaderboard" subset: maintain a separate sorted set per `(segmentId, userId)` pair for the athlete's social graph — fan-out at write time when a friend completes a segment.

### Elevation Data Cannot Come from GPS Alone

GPS altitude is highly inaccurate (±20-30 meters). Strava corrects elevation using a digital elevation model (DEM) — a database mapping lat/lng to ground elevation. On activity upload, replace the GPS altitude for each point with the DEM elevation at that coordinate. This is the "Correct Elevation" feature. The DEM database is several TB of globally gridded elevation data (SRTM, ASTER). Query it with the activity's bounding box for all relevant elevation patches.

### Privacy Zones Are Enforced at Query Time, Not Storage Time

Athletes configure "privacy zones" — circular areas (typically home/work) where their start/end points are hidden. Storing obfuscated traces creates permanent data loss. Instead, store the full trace and apply privacy zone filtering at query time: if any trace point falls within the athlete's privacy zone, clip the displayed trace to start/end outside the zone radius. This allows athletes to change zone settings retroactively without re-processing all historical activities.

### Heatmaps Require Pre-Aggregated Raster Tiles, Not Real-Time Queries

Strava's global heatmap (showing where all athletes have ever run/ridden) represents billions of GPS points. Querying individual activities at heatmap render time is impossible. The architecture: a periodic batch job (daily or weekly) rasterizes all activities into a tile pyramid (Mercator projection, zoom levels 1-16). Each tile is a PNG with per-pixel activity density encoded as color intensity. Tiles are pre-generated and served from CDN — zero query cost at render time.

### Social Feed for Athlete Activities Is the Same Fan-Out Problem as Twitter

When an athlete completes an activity, their followers should see it in their feed. This is identical to social media feed design: fan-out on write for athletes with few followers, hybrid approach for popular athletes (pros with 100K followers). Precomputed feed sorted sets in Redis per follower, async workers on activity upload. The segment leaderboard notification ("You got KOM!") is a separate notification service, not part of the feed.

---

## 🎓 Expected Depth by Level

| Area | Mid | Senior | Staff+ |
|---|---|---|---|
| **Requirements** | Captures record + view; asks about scale when prompted. | Proactively names offline-tolerance and availability-over-consistency as load-bearing; quantifies 10M concurrent and ingest bandwidth. | Frames the whole design around "phone is source of truth during recording" and derives the ingest/async-enrichment split from that. |
| **GPS ingest** | Uploads the full GPX at end. | Batched upload during activity, Kafka as durable buffer, idempotent batch IDs. | Explicit partitioning strategy on `activity_id`, tradeoff between time-series DB and blob store with tiering; reasoning about write amplification. |
| **GPS quality** | Assumes GPS is accurate. | Mentions noise and applies basic outlier removal. | Full smoothing pipeline: Kalman/Douglas-Peucker simplification, outlier removal by speed threshold, gap filling for tunnels, DEM elevation correction replacing GPS altitude — and explains why storing the raw trace is wasteful. |
| **Offline recording** | Says "retry on network." | Designs a local append-only log with monotonic batch IDs and server reconciliation. | Reconciles client-computed vs server-computed aggregates; articulates the two-truth model and which is canonical for which surface. |
| **Segment matching** | Mentions checking GPS against segments. | Spatial pre-filter via geohash / R-tree, then geometric match; knows it's async post-complete. | H3 vs S2 vs geohash tradeoffs, tolerance tuning per activity type, handling GPS drift, out-of-order late-arriving points. |
| **Leaderboards** | Queries a table ordered by time. | Redis sorted sets per (segment, scope), `ZADD` on effort, O(log n) reads. | Scope combinatorics (all-time / year / gender / age / following), follower-scoped fan-out-on-write vs merge-on-read for celebrity followers, privacy filtering on hydration, cold-segment lazy materialization. |
| **Heatmaps** | Not expected. | Offline batch producing map tiles; CDN serves them. | Pixel aggregation pipeline, log colormap, privacy obfuscation zones applied at aggregation time (not query time), incremental vs full rebuild, vector (MVT) vs raster tradeoffs. |
| **Feed** | Pull from friends' activity table. | Fan-out-on-write per follower, Redis per-user feed list. | Celebrity fan-out exception, merge-on-read fallback, realtime WebSocket push with pull reconcile; KOM notifications as a separate service. |
| **Storage tiering** | One database holds everything. | Separates GPS blob (S3) from metadata (Postgres). | Hot time-series DB + cold S3 + Glacier for ancient; reasoning about per-tier $ / query patterns; why mixing time-series in Postgres degrades relational query performance. |
| **Failure modes** | "Server goes down." | Phone retry, Kafka consumer restart from offset, Redis failover. | Cross-region Kafka lag, segment-matcher backpressure on Saturday peak, heatmap pipeline cost blowout, follower fanout storms on celebrity posts. |
| **Geo / regional** | Not expected. | Single region + CDN for static and tiles. | Active-active ingest, regional Kafka with MirrorMaker, segment-home-region routing for leaderboards, Glacier tier for cold blobs. |

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: Tracks, Partitions and Rankings

<details>
<summary><strong>Q1 · Mid</strong> · The ingest pipeline mentions Douglas-Peucker and a Kalman filter. What does each one actually do?</summary>

They solve different problems. A **Kalman filter** estimates the true position from noisy readings by combining each GPS fix with a prediction from a motion model, so it smooths jitter but keeps every sample. **Douglas-Peucker** simplifies a line: it keeps only the points needed to stay within a tolerance of the original shape and drops the rest, so it cuts point count but does nothing about noise. For example, the page's 5 m tolerance turns about 3,600 points from a one-hour run into 200 to 400. The page lists them as alternatives, but a strong answer uses both: remove outliers, smooth, then simplify.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · Why is the <code>gps.raw</code> Kafka topic partitioned by <code>activity_id</code>?</summary>

Kafka keeps order only **within a partition**, and messages with the same key always go to the same partition. Keying by `activity_id` keeps one activity's batches in order for the consumer that reassembles and smooths them. It also spreads load evenly, because millions of concurrent activities hash across all partitions. Keying by timestamp or at random would scatter one activity across partitions, so its points could be processed out of order.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · A segment leaderboard stores <code>user_id</code> as the member and elapsed seconds as the score. The athlete rides the segment again, slower. What does a plain <code>ZADD</code> do?</summary>

It overwrites the score, so the athlete's best of 214 seconds becomes the new, slower 230 and they drop down the board. A sorted set keeps one score per member, and plain `ZADD` replaces it. Use `ZADD` with the **`LT`** option (Redis 6.2 and later), which updates an existing member only when the new score is lower and still adds new members. Because a lower time is better here, `ZRANGE` in normal ascending order returns the fastest athletes first.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · A phone on flaky connectivity retries uploads. How do you avoid duplicate or missing points?</summary>

Make the endpoints **idempotent**, so repeating a request has the same effect as sending it once. `POST /activities` carries a `client_activity_uuid`, and each point batch carries a monotonic `batch_id` per activity. The server can detect duplicates and gaps, returns `last_acked_batch_id`, and on `complete` requests any missing ranges. The trade-off is that the client must keep its local log until the batches are acknowledged.

</details>

### 🎯 Scope and Estimates

<details>
<summary><strong>Q5 · Mid</strong> · Estimate the ingest throughput and storage for Strava at peak.</summary>

At 10M concurrent activities sampled at 1 Hz, that is 10M points per second sustained. At about 50 bytes per point, raw ingest is roughly 500 MB/sec. A one-hour run is 3,600 points, about 180 KB. With 10M activities per day at 180 KB each, raw GPS grows by about 1.8 TB per day before indexes and aggregates. Retry bursts from phones coming back online can push instantaneous peaks to 5 to 10 times the sustained rate, so size the buffer for that. Expect a follow-up on the inputs: 10M concurrent at peak implies far more than 10M activities a day, and at the 100M a day the companion breakdown assumes, the same math gives about 18 TB a day.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · Why does Strava favour availability over consistency, and where does the truth of an in-progress activity live?</summary>

A recording must never be lost because the server is unreachable, and athletes record in canyons and remote areas with no signal. So the **phone is authoritative** while recording: it writes samples to a local append-only log and computes live pace and distance on-device. The server becomes authoritative after upload. Feeds, leaderboards and segment matches can be eventually consistent, with targets of seconds for own history, tens of seconds for the feed and minutes for leaderboards.

</details>

### 📡 Ingest and Offline Recording

<details>
<summary><strong>Q7 · Senior</strong> · Why not write each GPS point straight into Postgres?</summary>

At 10M points per second that would need roughly 10M write IOPS, which a single primary cannot do. Each point is tiny and almost never read on its own, so WAL, index maintenance and replication cost far more than the data is worth. Time-series stores are column-oriented with compression tuned for this shape, giving 10 to 50 times better per-byte and per-IOP economics. Mixing GPS rows into the relational database would also force segment and leaderboard queries to wade through rows they do not need.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · Describe the hot ingest path. What does the ingest service do and what does it deliberately not do?</summary>

The stateless ingest service validates the batch shape, tags it with `user_id` and `activity_id`, produces it to Kafka and acks. It does no database write, no segment match and no aggregate update on the request path. Kafka `gps.raw` is partitioned by `activity_id`, so one activity's points stay ordered on one partition, and retention of hours to days lets consumers reprocess after a failure without asking the phone again. The trade-off is that data is queryable on the server only seconds to tens of seconds later, which is fine because live stats come from the phone.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Raw phone GPS is noisy. How do you clean it, and what do you store?</summary>

A cleaning consumer runs before the stores. It removes outliers that imply impossible speeds (over 250 km/h for a runner, over 600 km/h for a cyclist), smooths jitter with a Kalman filter, interpolates gaps shorter than 30 seconds and marks those points as estimated, then simplifies with Douglas-Peucker, which at a 5 m tolerance often shrinks about 3,600 points to 200 to 400. Use the cleaned trace for matching and display, which cuts time-series storage by 5 to 10 times. Also keep the original upload in cheap object storage, so a better filter or elevation model can reprocess it later; the page stores only the smoothed trace, which loses that option. A separate step replaces unreliable GPS altitude with DEM ground elevation.

</details>

<details>
<summary><strong>Q10 · Staff</strong> · The phone and the server compute different distances for the same run. Which one is right, and why recompute at all?</summary>

Both, for different purposes. The phone's numbers drive the live UX. The server's numbers, after smoothing, clock-skew handling and DEM-corrected elevation, are canonical for leaderboards and public display. Trusting phone numbers for leaderboards would make manipulation trivial, so the duplicate computation is worth paying for. Show the reconciliation in the UI (for example 12.1 km recorded and 12.05 km after correction) so athletes are not confused.

</details>

### 📍 Segment Matching

<details>
<summary><strong>Q11 · Mid</strong> · How do you find which segments an activity traversed without comparing against millions of segments?</summary>

Use a spatial pre-filter, then a geometric match. Index each segment's bounding box and the geohash (or H3 or S2) cells its polyline crosses, in PostGIS or a cell index. For a new activity, compute the cells its trace crosses and fetch only segments sharing at least one cell, which drops millions of candidates to hundreds. Then walk the GPS points to find the start within tolerance (for example 10 m) and a continuous path to the end, and record the elapsed time as a `SegmentEffort`.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · Why does matching run asynchronously after upload, and how do you tune the match tolerance?</summary>

Matching can take 30 to 60 seconds and must not block the upload response, so the blob assembler enqueues `segment_match_requested` to Kafka and the athlete sees "Analyzing segments". Matching live during the activity would be wasteful, since the athlete may pause or go off route, and it would mean shipping segment data to the phone. Post-hoc matching also uses the final smoothed, DEM-corrected trace. Tolerance depends on activity type: about 5 m for bikes that follow roads, and 15 to 20 m for trail runners. Too tight misses real efforts due to GPS drift, and too loose credits efforts on adjacent paths.

</details>

<details>
<summary><strong>Q13 · Staff</strong> · A matcher crashes after writing some efforts, and Kafka redelivers <code>segment_match_requested</code>. How do you avoid duplicate efforts and double-counted leaderboards?</summary>

Kafka consumers get at-least-once delivery, so every step must be safe to repeat. Give each `SegmentEffort` a natural unique key, such as activity, segment and the index of the start point, and write it as an upsert. A leaderboard `ZADD ... LT` with the same member and time is a no-op on replay, unlike an increment. Feed entries go into a sorted set with the activity ID as the member, where re-adding is harmless, rather than a list where a second push duplicates. Commit the Kafka offset only after the writes succeed.

</details>

### 🏆 Leaderboards, Heatmaps and Feed

<details>
<summary><strong>Q14 · Mid</strong> · Why serve leaderboards from Redis sorted sets instead of querying Postgres?</summary>

An index on `(segment_id, elapsed_s)` can serve one plain top-100, but a real leaderboard needs each athlete's best effort only, a dozen scope filters (year, month, gender, age group) and "what is my rank", which means `GROUP BY` or `COUNT(*)` work over up to 500K efforts on every view, and views far outnumber new efforts. A Redis sorted set per (segment, scope) with `user_id` as the member moves the sort to write time: `ZADD` is O(log n), the top-K read is O(log n + k) and `ZRANK` gives a rank in O(log n). Write with `ZADD ... LT` so the set keeps each athlete's best time rather than their latest. One effort fans out to a bounded number of scope sets (all-time, year, month, gender, age group), so write amplification stays constant.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · How do you build the "people you follow" leaderboard?</summary>

A sorted set per (segment, viewer) up front is a combinatorial explosion, so fan out on write instead: when a user completes a segment, `ZADD` into `lb:{segment_id}:following:{follower_id}` for each follower. Writes are amplified but each read hits one precomputed key, the same trade as the social feed. For users with huge follower counts, fall back to merge-on-read by intersecting the viewer's follow list with efforts on that segment (`ZINTERSTORE`) at query time.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · Design the global heatmap so it never reveals where an athlete lives.</summary>

Billions of GPS points cannot be queried at render time, so build tiles offline. A Spark or Flink batch job first drops every point inside a user's privacy zone, then maps points to pixels per (activity type, zoom, x, y), counts passes (drawing lines between samples), applies a log-scale colormap and writes PNG tiles served from a CDN with long TTLs. Privacy is enforced at aggregation time because pre-rendered tiles give no per-request chance to filter. The cost is that removing an athlete from existing tiles needs a rebuild of the affected region, and tiles are hours to days stale, which is acceptable for an aggregate view. A weekly full rebuild with daily or hourly incremental updates for busy regions balances cost and freshness.

</details>

<details>
<summary><strong>Q17 · Senior</strong> · The page clips privacy zones at read time on an athlete's own maps but removes them at aggregation time for the heatmap. Is that a contradiction?</summary>

No, the two surfaces are built differently. An activity map is rendered per request, so you can store the full trace and clip the start and end at read time, which lets an athlete change their zones later without reprocessing old activities. Heatmap tiles are pre-rendered and served from a CDN, so there is no per-request step to filter in, and zone points must be dropped before aggregation; a change only reaches the tiles at the next rebuild. The trade-off of read-time clipping is that the hidden points still exist on the server and must be protected like any other personal data.

</details>

<details>
<summary><strong>Q18 · Senior</strong> · How does the friend feed work, and what changes for an athlete with millions of followers?</summary>

It is the Twitter timeline problem. On `activity.completed`, a Feed Fanout Service writes a `FeedEntry` per follower into a per-user Redis list or sorted set, so `GET /feed` is a cheap range scan. For celebrity accounts (for example above a 50K follower threshold), skip fanout and merge their recent activities into the viewer's feed at read time, which avoids 2M synchronous writes from one race result. KOM and PR achievements go through a separate notification service, not the feed, to avoid ordering and dedup problems.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · Dozens of sorted sets per segment across millions of segments is a lot of Redis memory. How do you contain it, and how do you hide a user who goes private?</summary>

Only materialize leaderboards for **active** segments, meaning those with efforts in the last N months, and rebuild cold ones lazily from `SegmentEffort` on first read. Period boards such as yearly and monthly live on per-period keys that expire or get swept at rollover. Entries are logical: on read, hydrate the top-K with current privacy and flag state from Postgres and filter, so a user who goes private disappears from the visible list without re-sorting the set. The trade-off is extra read-time work and a possibly short top-K, which you handle by over-fetching.

</details>

### 📖 Sources

- Redis, [ZADD](https://redis.io/docs/latest/commands/zadd/). O(log N) inserts, and the `LT` and `GT` options (Redis 6.2) that update a member only when the new score is lower or higher.
- Apache Kafka, [Introduction](https://kafka.apache.org/intro). Events with the same key go to the same partition, and each partition is read in the order it was written.
- Wikipedia, [Ramer–Douglas–Peucker algorithm](https://en.wikipedia.org/wiki/Ramer%E2%80%93Douglas%E2%80%93Peucker_algorithm) and [Kalman filter](https://en.wikipedia.org/wiki/Kalman_filter). Line simplification to fewer points within a tolerance, versus estimating a true position from noisy GPS readings with a motion model.
- H3, [Introduction](https://h3geo.org/docs/). A hierarchical hexagonal cell index for latitude and longitude, with neighbor lookups, as used for spatial pre-filtering.

---

## 📚 Related Concepts

- [Redis](../CoreConcepts/Redis.md) — sorted sets (`ZADD`/`ZRANGE`) for per-(segment, scope) leaderboards and per-user feed lists.
- [Sharding](../CoreConcepts/Sharding.md) — regional ingest, Redis Cluster sharded by `segment_id` / `user_id`, Postgres split by concern.
- [Consistent Hashing](../CoreConcepts/ConsistentHashing.md) — spreading leaderboard and feed keys across Redis nodes so no single key is hot.
- [Data Modelling](../CoreConcepts/DataModelling.md) — separating GPS time-series from relational activity metadata to avoid scanning millions of rows.
- [Data Indexing](../CoreConcepts/DataIndexing.md) — spatial indexing (bounding boxes, geohash/H3 cells) that turns segment matching from O(all-segments) into O(relevant-area).
- [Kafka](../SystemDesign/DeepDives/Kafka.md) — durable ingest buffer for `gps.raw`, partitioned by `activity_id`, feeding async enrichment.
- [Proximity Search](../SystemDesign/DeepDives/ProximitySearch.md) — geohash / H3 / S2 spatial pre-filter behind segment matching.
- [Time-Series Databases](../SystemDesign/DeepDives/TimeSeriesDatabases.md) — Timescale / Influx as the hot analytical tier for recent GPS streams.
- [Flink](../SystemDesign/DeepDives/Flink.md) — stream processor for rolling per-activity aggregates and horizontally scaled segment matching.
- [Handling Large Blobs](../SystemDesign/Patterns/HandlingLargeBlobs.md) — assembling and storing the canonical GPX/FIT blob per activity in S3.
- [Managing Long-Running Tasks](../SystemDesign/Patterns/ManagingLongRunningTasks.md) — async segment matching off the upload request path ("Analyzing segments...").
- [Real-Time Updates](../SystemDesign/Patterns/Real-TimeUpdates.md) — WebSocket push of new feed entries as they are fanned out.
- [Strava (HelloInterview breakdown)](../SystemDesign/ProblemBreakdowns/Strava.md) — the source breakdown this doc expands on.
