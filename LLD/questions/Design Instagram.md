# 📸 Design Instagram

> **Pattern**: Media + Feed
> **Difficulty**: Medium

> **Summary**: Instagram is a photo/video-sharing social network that fuses two hard problems into one app: a **large-object media pipeline** (direct-to-S3 upload, async multi-resolution encoding, CDN delivery) and **fan-out feed aggregation** at social-network scale (~500M DAU, ~100M posts/day, read-heavy). The mature design serves EXIF-stripped derived variants from a CDN — never the original bytes — and generates feeds with a **hybrid push/pull** model: normal accounts fan out on write into per-user Redis feed lists, while celebrities are pulled on read and merged in memory, so both write and read amplification stay bounded. Cursor pagination on a composite `(createdAt, postId)` key keeps the scroll session stable as new posts land at the top.

## 📋 Table of Contents

- [Understanding the Problem](#-understanding-the-problem)
  - [Functional Requirements](#functional-requirements)
  - [Non-Functional Requirements](#non-functional-requirements)
- [Layman's Explanation](#-laymans-explanation)
- [Core Entities](#-core-entities)
- [API Design](#-api-design)
- [High-Level Design](#-high-level-design)
- [Deep Dives](#-deep-dives)
  - [1. Photo Upload, Processing and CDN Delivery](#1-photo-upload-processing-and-cdn-delivery)
  - [2. Feed Generation: Pull vs Push vs Hybrid](#2-feed-generation-pull-vs-push-vs-hybrid)
  - [3. Stories and 24-Hour Ephemeral Storage](#3-stories-and-24-hour-ephemeral-storage)
  - [4. Consistent Feed Rendering and Pagination](#4-consistent-feed-rendering-and-pagination)
- [Scaling Journey: 0 → ∞](#-scaling-journey-0--)
  - [Stage 1: 0 – 100 Users](#stage-1-0--100-users)
  - [Stage 2: 100 – 1,000 Users](#stage-2-100--1000-users)
  - [Stage 3: 1K – 100K Users](#stage-3-1k--100k-users)
  - [Stage 4: 100K – 10M Users](#stage-4-100k--10m-users)
  - [Stage 5: 10M+ Users](#stage-5-10m-users)
- [Insider Tips and Tricks](#-insider-tips-and-tricks)
- [Expected Depth by Level](#-expected-depth-by-level)
- [Related Concepts](#-related-concepts)

---

## 🎯 Understanding the Problem

Instagram is a photo- and video-sharing social network. A user uploads rich media with a caption, follows other users, and opens the app to a reverse-chronological feed of posts from everyone they follow. The design challenge blends two hard problems: **large-object media pipelines** (upload, encode, deliver via CDN) and **fan-out feed aggregation** at social-network scale, where follower counts range from zero to hundreds of millions.

### Functional Requirements

**In scope:**
1. Users can create posts containing photos or videos with a caption.
2. Users can follow other users.
3. Users can view a chronological feed of posts from accounts they follow.

**Out of scope:** likes and comments, hashtag/user/location search, stories and Reels (stories are revisited as a deep dive), live streaming, DMs, ranking.

### Non-Functional Requirements

1. **Scale**: ~500M DAU, ~100M posts per day, read-heavy.
2. **Latency**: feed loads in under 500ms end-to-end; media starts rendering near-instantly on good networks.
3. **Media limits**: photos up to ~8MB, videos up to ~4GB.
4. **Availability > strong consistency**: a few seconds of staleness (a freshly-posted photo appearing late in a follower's feed) is acceptable.
5. **Durability**: uploaded media must never be silently lost.

---

## 🧒 Layman's Explanation

Picture a **mailroom** serving a huge neighbourhood. When an ordinary friend posts a photo, the mailroom (the **fan-out worker**) drops a copy into each follower's **mailbox** (a precomputed **feed list in Redis**), so opening the app just means reading your own mailbox. A famous person has far too many followers to stuff that many mailboxes, so their photos stay on a **public notice board** (pulled at read time) and get merged in when you look. The photos themselves sit in a big **warehouse** (object storage) and are handed out in the right print size from a **local pickup shop** (the CDN).

```mermaid
flowchart LR
    A["Someone posts<br/>(new post)"] --> B["Mailroom<br/>(fan-out worker)"]
    B -->|"normal account"| C["Follower mailboxes<br/>(Redis feed lists)"]
    A -->|"celebrity"| D["Notice board<br/>(pulled on read)"]
    C --> E["You open the app<br/>(Feed Service)"]
    D --> E
    E --> F["Pickup shop<br/>(CDN)"]

    style B fill:#FFF6C9
    style C fill:#EAF5FD
    style D fill:#FCE5EA
    style E fill:#DDF3EC
    style F fill:#EDE8FA
```

---

## 🔑 Core Entities

| Entity | Description |
|---|---|
| **User** | Profile with `userId`, handle, bio. |
| **Post** | Caption + metadata + reference to one or more media assets. Authored by a `userId`. |
| **Photo / Media Asset** | The binary blob plus its multiple resolution variants. Stored separately from the `Post` row because it lives in object storage, not the primary DB. |
| **Follow** | Directed edge `followerId → followeeId`. Asymmetric (unlike friendship). |
| **Like** | (Noted for completeness even though out of scope.) Edge `userId → postId`. |
| **Feed Entry** | A materialized row in a per-user timeline cache: `userId, postId, createdAt`. Exists only in the push/hybrid designs. |

---

## 🔌 API Design

```
POST   /posts
  body: { caption, mediaIds: [...] }
  → { postId }

POST   /media/upload-url
  body: { contentType, sizeBytes }
  → { mediaId, uploadUrl, expiresAt }   # presigned S3 URL

PUT    /users/{id}/follow
  → 200 OK                              # idempotent

GET    /feed?pageSize=20&cursor=<opaque>
  → { posts: [...], nextCursor }
```

Media upload is a two-step flow: the client first asks the API for a presigned URL, `PUT`s bytes directly to object storage, then calls `POST /posts` referencing the returned `mediaId`. This keeps large-object bytes off the application tier.

Feed pagination is **cursor-based** using the oldest post's timestamp (or an opaque encoded cursor) so the page window stays stable as new posts arrive at the top.

---

## 🏗️ High-Level Design

```mermaid
graph TB
    Client[Mobile / Web Client]
    GW[API Gateway<br/>AuthN/AuthZ · rate limit]

    subgraph "Services"
        PostSvc[Post Service]
        UserSvc[User / Profile Service]
        FeedSvc[Feed Service<br/>hot read path]
        MediaSvc[Media Service<br/>presigned URLs]
        FollowSvc[Follow Service]
    end

    subgraph "Data Stores"
        PostsDB[(Posts DB<br/>caption · mediaId · authorId)]
        UsersDB[(Users DB)]
        FeedCache[(Feed Cache<br/>Redis · per-user lists)]
        S3[(Object Storage<br/>S3 · original + variants)]
        GraphDB[(Graph DB<br/>sharded by user)]
    end

    subgraph "Media Path"
        Encode[Encoding Pipeline<br/>resolution variants<br/>transcoding]
        CDN[CDN<br/>edge POPs]
    end

    Client --> GW
    GW --> PostSvc
    GW --> UserSvc
    GW --> FeedSvc
    GW --> MediaSvc
    GW --> FollowSvc

    PostSvc --> PostsDB
    UserSvc --> UsersDB
    FeedSvc --> FeedCache
    MediaSvc --> S3
    FollowSvc --> GraphDB

    S3 -->|ObjectCreated event| Encode
    Encode -->|write variants| S3
    S3 --> CDN
    CDN -.serve variants.-> Client

    style FeedCache fill:#EAF5FD
    style S3 fill:#EAF5FD
    style PostsDB fill:#EAF5FD
    style UsersDB fill:#EAF5FD
    style GraphDB fill:#EAF5FD
    style Encode fill:#FFF6C9
    style CDN fill:#EDE8FA
    style FeedSvc fill:#DDF3EC
```

Key ideas:
- **Object storage (S3/equivalent)** holds the large binary media. The Posts DB only stores small metadata (caption, `mediaId`, `authorId`, `createdAt`).
- An **encoding pipeline** (triggered by S3 object-created events onto a queue) derives multiple resolution variants per photo and multiple bitrates/segments per video. Outputs are written back to S3.
- A **CDN** fronts S3 so that reads hit edge POPs close to the user.
- The **Feed Service** is the hot path: it assembles a user's timeline either by pulling followees' recent posts on demand, or by reading a precomputed per-user feed list.

---

## 🔬 Deep Dives

### 1. Photo Upload, Processing and CDN Delivery

```mermaid
sequenceDiagram
    participant C as Client
    participant M as Media Service
    participant S3 as Object Storage S3
    participant Q as Queue SQS/Kafka
    participant W as Encoding Workers
    participant P as Post Service

    C->>M: POST /media/upload-url { contentType, sizeBytes }
    M-->>C: { mediaId, presigned PUT URL }
    C->>S3: PUT bytes directly (app tier never sees body)
    S3->>Q: ObjectCreated event
    Q->>W: consume event
    W->>W: strip EXIF · re-encode variants<br/>(150/320/640/1080 · HLS 480/720/1080)
    W->>S3: write variants at deterministic keys
    W->>M: mark media status = ready
    C->>P: POST /posts { caption, mediaIds }
    P->>M: verify media is ready
    P-->>C: { postId }
```

The `media` row moves through a small lifecycle before a post referencing it can go live:

```mermaid
stateDiagram-v2
    [*] --> uploading: presigned URL issued
    uploading --> processing: ObjectCreated event fired
    processing --> partial_ready: first 10s of video encoded (sync)
    processing --> ready: all variants written
    partial_ready --> ready: full ladder finishes (async)
    ready --> [*]: post accepted / made visible
```

**Flow:**
1. Client calls `POST /media/upload-url` with content type and size. The Media Service generates a `mediaId`, builds an S3 object key like `media/{userId}/{mediaId}/original.jpg`, and returns a short-lived presigned `PUT` URL.
2. Client uploads the bytes directly to S3. The app tier never sees the file body, which saves bandwidth and keeps request sizes small.
3. S3 emits an `ObjectCreated` event onto a queue (SQS / Kafka).
4. A pool of **encoding workers** consumes the event and produces variants:
   - Photos: thumbnail (150px), small (320px), medium (640px), large (1080px). EXIF metadata (GPS coordinates, device serial numbers, shooting timestamps) is stripped before re-encoding — this is both a privacy requirement and a correctness one, since EXIF data can expose sensitive user information the uploader never intended to share publicly. Variants are re-encoded as WebP/JPEG.
   - Videos: HLS segments at 480p / 720p / 1080p, plus a poster frame. To reduce perceived processing delay, the first 10 seconds of video are encoded synchronously at the lowest bitrate (~1–2s of encoding time), emitting a `partial_ready` status so the client can begin streaming immediately. Full-ladder encoding for all bitrates continues asynchronously in the background.
5. Variants are written back under **deterministic S3 keys** (e.g. `media/{userId}/{mediaId}/1080.webp`). Deterministic naming is essential for CDN cache predictability: a CDN edge node can cache a variant indefinitely by URL, and there is no cache-invalidation thundering herd if the same key is re-requested. The `media` row is updated to `status=ready`.
6. The client then calls `POST /posts` with `mediaIds`. The Post Service refuses to accept media not in `ready` state, or writes the post but hides it until ready.

> 💡 **Never serve the original upload bytes.** The original carries unstripped EXIF metadata (GPS, device serials, timestamps) and is 8–20 MB. All user-facing traffic flows only through CDN-cached, EXIF-stripped derived variants; the original stays in cold storage for DRM/DMCA workflows.

**Delivery:** reads go through the CDN (CloudFront / Akamai). The CDN caches each variant at edge POPs keyed by object URL. URLs are versioned so that replacing a variant invalidates cleanly. The client picks a variant based on device pixel density and viewport — critically, the original upload bytes are **never served to end users**. Serving the original would expose unstripped EXIF metadata and impose 8–20 MB payloads on mobile clients; all user-facing traffic flows through CDN-cached derived variants only.

**Why this design:**
- Direct-to-S3 uploads shield the API tier from 8MB+ bodies.
- Async encoding decouples upload latency from transcode cost.
- EXIF stripping at encode time is a privacy and safety control, not optional.
- The first-10-seconds synchronous encoding trick eliminates the "processing" spinner users see on video posts, dramatically improving perceived upload quality.
- Multi-resolution variants let mobile clients on slow networks get a small image quickly, then progressively load higher resolutions.
- CDN keeps origin read load bounded even when a post goes viral.

### 2. Feed Generation: Pull vs Push vs Hybrid

**Naive pull (fan-out on read):**
When a user opens the app, query "give me the last N posts from every user I follow, merge sorted by `createdAt`". This is simple and writes are cheap, but a user who follows 500 accounts triggers a scatter-gather over 500 shards on every feed load. Feed latency blows past the 500ms budget.

**Push (fan-out on write):**
When a user posts, enqueue a fan-out job. For each follower, prepend `(postId, createdAt)` to a per-follower Redis list (`feed:{userId}`). Feed reads become a single `LRANGE`. Latency is excellent. The catch: a celebrity with 100M followers generates 100M writes per post, which is infeasible and creates thundering-herd write storms.

**Hybrid (the production answer):**
- Normal users (under some follower threshold) use **push**. Their posts are fanned out to each follower's precomputed feed list. The threshold itself is **not a fixed constant** — it is a dynamic, per-account value computed from measured write amplification and queue depth. During viral events an account can grow from 5K to 500K followers in hours; the routing flag must update automatically without manual ops intervention. If fan-out workers are overloaded, raising the threshold temporarily reduces write pressure; the system monitors that feedback loop continuously.
- Celebrities / high-fan-out accounts use **pull**. Their posts are *not* fanned out. Instead, at feed-read time, the Feed Service:
  1. Reads the precomputed list (captures posts from normal followees).
  2. Separately queries recent posts from the user's celebrity followees (a small set — typically dozens, not millions).
  3. Merges the two lists in memory, sorts, returns.

```mermaid
sequenceDiagram
    participant C as Client
    participant F as Feed Service
    participant R as Redis precomputed feed list
    participant P as Posts DB celebrity followees

    C->>F: GET /feed?cursor=...
    F->>R: LRANGE feed:{userId} (normal-followee posts)
    R-->>F: precomputed entries
    F->>P: query recent posts from celebrity followees
    P-->>F: celebrity posts (window snapped at page 0)
    F->>F: merge + sort by (createdAt, postId)<br/>skip entries whose author is unfollowed
    F-->>C: { posts, nextCursor }
```

At write time the two account classes route differently — normal accounts fan out, celebrities do not:

```mermaid
graph LR
    Post[New Post] --> Router{high_fanout?<br/>dynamic threshold}
    Router -->|"No: normal account"| Fanout[Fan-out on write<br/>prepend to each<br/>follower feed list]
    Router -->|"Yes: celebrity"| Skip[No fan-out<br/>pulled on read instead]
    Fanout --> Lists[(Per-follower<br/>Redis feed lists)]

    style Fanout fill:#DDF3EC
    style Skip fill:#FFF6C9
    style Lists fill:#EAF5FD
    style Router fill:#FCE5EA
```

This bounds the worst case on both sides: write amplification is capped by the threshold, and read amplification is capped by how many celebrities any one user follows. The feed list is cached in Redis with a bounded length (e.g. latest 1000 entries) and backed by durable storage for rebuilds.

**Edge cases:**
- New follow: backfill the follower's precomputed feed with the followee's recent posts.
- **Unfollow:** do *not* attempt to synchronously remove entries from the Redis feed list — scanning a 1,000-entry list for all posts by `authorId` is O(N) and adds latency to what users expect to be an instant action. Instead, filter at read time: when assembling a feed page, check whether each entry's `authorId` is still in the user's follow set; silently skip entries from unfollowed accounts. A periodic background reconciliation job rebuilds stale feed lists to remove accumulated dead entries.
- **Celebrity pagination:** when the hybrid feed merges the precomputed list with a live celebrity query, the celebrity query window must be snapped at page 0. If the celebrity query is re-run on every paginated request, new posts will inject into the middle of the feed mid-scroll, breaking the user's reading context. On the first page request, record the upper-bound timestamp and encode it in the cursor; subsequent pages pass that timestamp as a `before=` parameter so the celebrity window stays frozen for the duration of the scroll session.
- Celebrity demoted / user gains followers past the threshold: migrate them at a quiet time and update their routing flag.

### 3. Stories and 24-Hour Ephemeral Storage

Stories are short-lived media that expire 24 hours after posting. They have very different access patterns from feed posts:
- Extremely write-heavy relative to reads (most stories get few views).
- Reads are bursty: a story's viewers mostly show up in the first few hours.
- Each story has a hard TTL.

**Storage model:**
- Story media itself lives in the same S3 pipeline as posts — same encoding workers, same CDN. The only difference is an `expiresAt` tag on the object, and an **S3 lifecycle policy** on the bucket that physically deletes objects 25+ hours after creation. Physical deletion is handled entirely by the lifecycle policy — the application layer does not need to issue delete calls per-expiry.
- Story metadata lives in a separate table `stories(userId, storyId, mediaId, createdAt, expiresAt)` with a TTL index (DynamoDB TTL or a sweeper job on a SQL table).
- The **active stories index** is a per-user Redis sorted set `stories:{userId}` scored by `createdAt`. On read, `ZRANGEBYSCORE` with `min = now - 86400` returns only live stories. Entries are **not eagerly deleted from the sorted set on expiry** — eager deletion adds write pressure at exactly the moment (24h after posting) that is least predictable and would create write spikes. Instead, the system relies on lazy read-time filtering via `ZRANGEBYSCORE` plus a background sweeper that removes entries older than 25h, aligned with the S3 lifecycle window.

**Read path:** "whose stories should I see?" pulls the list of followees, fans out reads to each `stories:{userId}` sorted set, filters to those with any entry newer than 24h, and returns the tray. Because stories are scoped to followees and bounded to the last 24h, the working set is small enough to cache aggressively.

**Why stories are deliberately not fanned out:** write fan-out cost would completely dominate read cost here. Stories are discovered by walking the followee list on open because the set of live stories is tiny (hours of content, not years), bounded to the last 24h, and per-followee lookups are cheap sorted-set reads. Fan-out would require writing to every follower's timeline on every story post — for a user with millions of followers, this is the same infeasible write amplification as the celebrity feed problem, but for content that expires in 24h. The read path is cheap enough that the savings never justify the write cost.

### 4. Consistent Feed Rendering and Pagination

> ⚠️ **`LIMIT/OFFSET` pagination breaks a live feed.** As new posts arrive at the top, offsets shift down — a scrolling user sees duplicates or skips whole posts. The fix is a cursor keyed on the content, not a positional offset.

Naive pagination (`LIMIT 20 OFFSET N`) breaks as new posts arrive at the top: items shift down, a user scrolls, and they see duplicates or skips. Instagram-style feeds use **cursor-based pagination**:

- The server returns a `nextCursor` that encodes the composite `(createdAt, postId)` of the oldest item on the page. Using both fields matters: `createdAt` alone is not unique (two posts can share the same millisecond timestamp), so `postId` serves as a tiebreaker to make the cursor fully deterministic.
- Subsequent requests pass that cursor; the server applies `WHERE (created_at, post_id) < (:cursor_ts, :cursor_id)` to return items strictly older than the cursor, using the same composite ordering.
- New posts arriving at the top don't disturb already-paginated pages.

**Consistency within a session:** when the feed is assembled from a Redis precomputed list plus a live celebrity query, the celebrity query window is snapped to the first-page cursor's upper bound (a timestamp encoded in the cursor). All subsequent pages pass that timestamp as a `before=` constraint to the celebrity query, so no new celebrity posts inject into the middle of an ongoing scroll session. The cursor is opaque to the client — it is base64-encoded JSON containing `{ "ts": <epoch_ms>, "postId": "<id>", "celeb_before": <epoch_ms> }`.

**Read-your-writes:** if a user just posted, they expect to see it on their own profile immediately. Profile reads go straight to the Posts DB (the write primary or a synchronous replica), not the feed cache, which gives strong consistency for the self-view. The Posts DB is the source of truth; the feed cache is an eventually-consistent derived view. For the feed of their followers, the slight fan-out delay (seconds) is acceptable and within the stated NFR of eventual consistency.

---

## 📈 Scaling Journey: 0 → ∞

This section is an original walkthrough of how an Instagram-shaped system is realistically built up as the user base grows. The key tension throughout is the dual axis: **media bytes** (storage and bandwidth) and **feed reads** (latency under fan-out).

```mermaid
graph LR
    S1["Stage 1<br/>0–100<br/>Monolith + Postgres<br/>serve original.jpg"]
    S2["Stage 2<br/>100–1K<br/>Presigned S3 + CDN<br/>1 async encoder"]
    S3["Stage 3<br/>1K–100K<br/>Split services + Redis<br/>push fan-out < 10K"]
    S4["Stage 4<br/>100K–10M<br/>Hybrid feed · sharded<br/>Posts DB + stories"]
    S5["Stage 5<br/>10M+<br/>Multi-region active-active<br/>tiered + geo storage"]

    S1 -->|"app-server bandwidth chokes on 8MB"| S2
    S2 -->|"feed SQL creeps past 300ms"| S3
    S3 -->|"celebrity fan-out floods the queue"| S4
    S4 -->|"CDN egress + single-region S3 explode"| S5

    style S1 fill:#FCE5EA
    style S3 fill:#FFF6C9
    style S5 fill:#DDF3EC
```

### Stage 1: 0 – 100 Users

**Goal:** ship a working prototype. Prove people will upload photos and scroll a feed.

**Architecture:**
- Single monolithic app server (Node/Rails/Django).
- One Postgres instance holding `users`, `follows`, `posts` with a `media_url` column.
- Media uploaded through the app server to local disk or a single S3 bucket.
- Feed is a single SQL query: `SELECT * FROM posts WHERE author_id IN (SELECT followee_id FROM follows WHERE follower_id = :me) ORDER BY created_at DESC LIMIT 20`.
- No CDN, no encoding pipeline, just serve `original.jpg` directly.

**What you skip:** caching, sharding, async jobs, variants, metrics beyond basic logs.

**Failure mode → next stage:** as photos accumulate, the app server bandwidth becomes the bottleneck. Uploading a single 8MB photo over slow networks blocks a worker for seconds, starving other requests.

### Stage 2: 100 – 1,000 Users

**Goal:** get the app server out of the media path, and handle mobile clients on weak networks.

**Architecture:**
- Move media to **S3 with presigned uploads**: client `PUT`s directly to S3, app server only handles metadata.
- Put a CDN (CloudFront) in front of the media bucket. Even at this scale the edge-cache hit rate is meaningful because each photo is viewed by many followers.
- Introduce a minimal **async encoding worker** (one process, one queue) that generates a thumbnail + a 1080px variant on upload. S3 event → SQS → worker.
- Still one Postgres instance, still the pull-based feed SQL.

**What you skip:** multi-resolution video, feed precomputation, Redis.

**Failure mode → next stage:** the feed SQL starts to be the slow query. Users who follow more accounts see feed loads creeping past 300ms. The `posts` table grows fast enough that `ORDER BY created_at DESC LIMIT 20` with a join on `follows` needs a better plan.

### Stage 3: 1K – 100K Users

**Goal:** sub-500ms feeds, and a media pipeline that handles videos properly.

**Architecture:**
- Split the monolith into **Post Service**, **User/Follow Service**, **Media Service**, **Feed Service**. They share Postgres but own distinct tables.
- Add **Redis** in front of feed reads. On first load, fall back to SQL and cache the result by `(userId, cursor)` with a short TTL.
- Introduce a **per-user precomputed feed** (push fan-out) for users with < 10K followers. When someone posts, enqueue fan-out; each follower's `feed:{userId}` Redis list gets the new `postId` prepended. Celebrity handling is deferred.
- Encoding pipeline gains **full resolution ladder** for photos (150 / 320 / 640 / 1080) and basic HLS ladder for videos (480p / 720p / 1080p) using a worker pool.
- Client chooses variants based on viewport and network.

**What you skip:** hybrid celebrity handling, cross-region replication, stories.

**Failure mode → next stage:** a user with a million followers signs up and posts. Fan-out jobs flood the queue, Redis lists balloon, and normal users' feed writes back up behind the celebrity's. Meanwhile Postgres is now hot on the write side from the post firehose.

### Stage 4: 100K – 10M Users

**Goal:** handle the follower-count long tail, and stop treating posts as a single-DB problem.

**Architecture:**
- Implement the **hybrid feed** described in the deep dive. Users above a follower threshold are flagged as `high_fanout = true`; their posts are not fanned out on write. Feed reads merge precomputed list + live query across the user's high-fanout followees.
- **Shard the Posts DB by `authorId`** (consistent hashing). Writes scale horizontally; reads for a single author stay on one shard.
- **Shard the Follow graph** by `followerId` so "who do I follow" lookups stay local.
- Redis feed cache becomes a **Redis cluster**, sharded by `userId`.
- Add **multi-region CDN** for media; origin is still a single S3 region but edge POPs handle 90%+ of read bytes.
- Introduce **stories**: the separate pipeline from Deep Dive 3 with TTL-tagged S3 objects and per-user active-stories sorted sets.
- Add a **metrics and tracing stack** — feed p99 is now a board-level metric.

**What you skip:** global writes in multiple regions, ML ranking, dedicated video origin.

**Failure mode → next stage:** CDN egress and S3 storage costs explode. A single region's S3 becomes a write bottleneck during peak hours. Celebrity posts still cause read hot spots because their posts rows get slammed. Encoding workers can't keep up with the video backlog.

### Stage 5: 10M+ Users

**Goal:** operate at Instagram scale — 500M DAU, 100M posts/day, global presence.

**Architecture:**
- **Multi-region active-active** for metadata: Posts DB and Follow graph replicated across regions, with region-local writes and async cross-region replication. Feed cache is region-local (each region has its own Redis cluster, populated by region-local fan-out).
- **Geo-partitioned object storage**: media uploaded in region X lives in region X's bucket primarily, with lazy cross-region replication for global viewers. CDN routes origin pulls to the nearest origin.
- **Tiered storage for media**: hot bytes (recent posts) on SSD-backed S3 standard, cold bytes (years-old posts) moved to S3 IA or Glacier with CDN long-TTL caching to hide the retrieval latency.
- **Dedicated video pipeline** separate from photo encoding, with per-codec / per-bitrate parallelism and a priority queue so stories and live content jump ahead of batch re-encodes.
- **Celebrity-aware read path**: celebrity posts get their own hot-key cache tier (in-process on the Feed Service plus Redis), so a viral post is served from memory on every feed node.
- **Write-path sharding for fan-out workers** by `authorId` so that a single celebrity's fan-out doesn't starve others.
- Stories and feed share pipelines and CDN but have independent capacity planning: stories are bursty, feeds are steady-state.
- Heavy investment in **chaos testing, capacity autoscaling, and per-region failover** — the system must survive losing a whole region.

**What you skip (deliberately):** nothing architectural; from here the work is in ML ranking, integrity systems, cost optimization, and ad delivery — all of which are separate design problems.

**Failure modes at this scale** are no longer architectural; they're operational: hot-key storms, cross-region replication lag during network events, CDN origin shield failures. The architecture is stable; the game becomes observability and capacity.

---

## 💡 Insider Tips and Tricks

### Never Serve the Original Upload Bytes to End Users

Raw uploads contain EXIF metadata — GPS coordinates, device serial numbers, shooting timestamps — that users don't expect to expose publicly. Beyond privacy, a raw 12MP JPEG from a modern phone is 8–20 MB, which creates unacceptable load times on mobile. Always serve a derived variant (EXIF-stripped, re-encoded, sized for the viewport). The original upload lives in cold storage only for DRM and DMCA takedown workflows.

### The Celebrity Threshold Is a Continuously Tuned Knob, Not a Fixed Number

The fan-out-on-write vs. fan-out-on-read threshold (e.g., "10K followers") is not a single constant. It should be dynamic, computed per-account based on measured write amplification and queue depth. During viral events, an account can grow from 5K to 500K followers in hours — you need the routing flag to update without manual ops. Similarly, if your fan-out workers are overloaded, raising the threshold temporarily reduces write pressure; monitoring that feedback loop is part of operating the system at scale.

### Feed List Bounded Size Means You Must Handle Cache Rebuilds

Each user's precomputed Redis feed list is capped (e.g., 1,000 entries). If a user is inactive for months and their list expires or is evicted, their first feed request triggers a cold rebuild: query all followees' recent posts, merge-sort by timestamp, populate Redis. For a user following 2,000 accounts this can be 2,000 DB queries or a large fan-out read — enough to spike DB latency. The production pattern is asynchronous pre-warming: detect the stale list during the request, return the freshly built feed, and asynchronously repopulate Redis before the user scrolls to the second page.

### Cursor Pagination Must Snap the Celebrity Query Window at Page 0

The hybrid feed merges a precomputed list (for normal followees) with live queries against celebrity accounts. If the celebrity query is re-run on every paginated request, new posts from celebrities will keep injecting into the middle of the feed mid-scroll — breaking the user's reading context. On the first page request, snapshot the celebrity query's upper bound (a timestamp) and encode it in the cursor. Subsequent pages pass that timestamp to the celebrity query as a `before=` parameter, so the celebrity window stays frozen for the duration of that scroll session.

### Unfollow Doesn't Clean Up Feed Entries Synchronously

When a user unfollows someone, their precomputed Redis feed list still contains that person's posts. Removing them synchronously on unfollow would require scanning the entire list for entries by `authorId`, which is O(N). Instead, filter at read time: when assembling the feed page, check if the `authorId` for each `postId` is still in the follower's follow set. If not, skip the entry. Periodically run a background reconciliation job that rebuilds the feed list to remove stale entries.

### Video HLS Segmenting Strategy Affects Startup Latency

For video, the first few HLS segments need to be available before the client can start playback. If encoding is fully asynchronous, there's a window where the post exists but the video cannot play. The production trick: encode just the first 10 seconds at the lowest bitrate synchronously (fast, ~1–2s), emit a `partial_ready` status, and let the client start streaming immediately. Full-ladder encoding continues in the background. This dramatically reduces the perceived "processing" delay for video uploads.

### Stories Sorted Set Must Filter on Read, Not on Write

A user's active stories are stored in a Redis sorted set `stories:{userId}` scored by `createdAt`. On read, `ZRANGEBYSCORE` with `min = now - 86400` returns only live stories. Do not delete entries from the sorted set on expiry eagerly — it adds write load at the exact time (24h after posting) that is least predictable. Instead, rely on lazy read-time filtering plus a periodic background sweeper that removes entries older than 25h. The S3 lifecycle policy handles physical object deletion independently.

### Perceptual Hashing Catches Re-Uploaded Content That Byte-Hashing Misses

A simple SHA-256 of the media bytes will not catch a re-upload of the same photo that has been slightly cropped, had a filter applied, or was re-saved at a different JPEG quality. Perceptual hashing (pHash or dHash) generates a fingerprint based on the visual content — two near-duplicate images produce hashes with a Hamming distance under a threshold (typically < 10 bits for strong similarity). Instagram uses perceptual hashing for copyright enforcement and to prevent ban evasion by reuploading removed content with minor edits.

---

## 🎓 Expected Depth by Level

| Area | Mid-Level (IC4) | Senior (IC5) | Staff (IC6+) |
|---|---|---|---|
| **Requirements** | States functional requirements clearly, picks a reasonable scale number. | Derives storage and bandwidth math from DAU and post volume; names the read/write ratio. | Pushes back on scope, frames the media + feed duality as the core tension, calls out failure domains early. |
| **Core entities & API** | Correct entities, cursor-based pagination. | Two-phase media upload with presigned URLs; separate `media` and `post` lifecycle. | Discusses API contracts for partial failure (post created but media not ready), idempotency for follow/post, versioned media URLs. |
| **Media pipeline** | S3 + CDN, single resolution. | Async encoding worker, multi-resolution variants, client-driven variant selection. | End-to-end pipeline ownership: queue backpressure, encoding priority tiers, cross-region replication, cost per GB per tier. |
| **Feed generation** | Knows pull vs push at a high level, picks one. | Implements hybrid with a follower threshold, explains Redis list structure and fan-out worker design. | Handles migration of users across the threshold, bounded cache size with warm rebuild, celebrity hot-key mitigation, read-your-writes consistency model. |
| **Stories** | Mentions TTL. | Separate storage path, per-user active-stories sorted set, S3 lifecycle for physical deletion. | Distinguishes story access pattern from feed, justifies why stories are *not* fanned out, reasons about the bursty read curve. |
| **Scaling** | Handwaves "we'd shard it." | Picks shard keys (authorId for posts, followerId for follows), sizes Redis. | Describes a realistic 0 → hyperscale evolution with explicit triggers, trade-offs, and what is deliberately deferred at each stage. |
| **Operations** | — | Mentions metrics, p99 latency. | Capacity planning, regional failover, chaos testing, cost model, on-call ergonomics. |

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: The Building Blocks

<details>
<summary><strong>Q1 · Mid</strong> · A CDN caches by URL. Why does that let you cache a photo variant indefinitely, and what goes wrong if you overwrite a file in place?</summary>

A **CDN** keeps copies of files on edge servers near users and looks them up by URL. If a URL always names the same bytes, an edge can keep it as long as it likes and never has to check back. So variants get deterministic, versioned keys such as `media/{userId}/{mediaId}/1080.webp`, and a changed file gets a new name. If you overwrite a file under the same URL, edges keep serving the old copy until its TTL runs out or you pay for an invalidation. Versioned names are what CloudFront itself recommends for updating content.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · Why does upload use a presigned URL in two steps instead of posting the file to your API?</summary>

Step one: the client calls `POST /media/upload-url`. The backend creates a `media` row and returns a **presigned URL**, signed with the backend's credentials, that permits only a `PUT` to that one object key for a short window. The client uploads the bytes **directly to S3**. Step two: it calls `POST /posts` with the returned `mediaId`. The app tier never sees the file body, so 8MB+ requests do not tie up app servers. The trade-off is a two-phase flow with a media record that can exist before any post uses it. That is why the `media` row and the `post` row have separate lifecycles.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · This design keeps each feed as a Redis list. What does a list give you, and when would a sorted set be the better choice?</summary>

A **list** keeps entries in insertion order. `LPUSH` adds to the head in O(1), `LRANGE` reads a page and `LTRIM` caps the list at, say, the latest 1,000 entries. It is cheap, but order is arrival order, so a late fan-out write lands above newer posts, and a retried push creates a duplicate. A **sorted set** orders entries by a score such as post time and keeps members unique. Each insert costs O(log N), but late writes land in the right place, retries are harmless, and you can page by score. Pick the sorted set when fan-out is retried or can arrive out of order.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · Why use cursor pagination for the feed, and what does the cursor contain?</summary>

With `LIMIT/OFFSET`, new posts arriving at the top shift every item down, so a scrolling user sees duplicates or skips posts. A **cursor** points at content instead of a position. It encodes the composite `(createdAt, postId)` of the oldest item on the page. The server then returns items strictly older than that pair. `postId` is needed as a tiebreaker because two posts can share the same millisecond timestamp. New posts at the top never disturb pages already served.

</details>

### 📐 Requirements and Estimates

<details>
<summary><strong>Q5 · Mid</strong> · What do you clarify before designing Instagram, and what do you leave out of scope?</summary>

In scope are three things: create a post with photos or videos and a caption, follow users, and view a **chronological feed** of followed accounts. Likes, comments, search, stories, Reels, live streaming, DMs and ranking are out of scope (stories come back as a deep dive). The non-functional targets are about 500M DAU, about 100M posts a day, a read-heavy workload, a feed under 500ms, photos up to about 8MB and videos up to about 4GB. Availability wins over strong consistency, so a freshly posted photo may reach followers a few seconds late. Media must never be silently lost.

</details>

<details>
<summary><strong>Q6 · Senior</strong> · Do a quick back-of-envelope on write rate and media storage for 100M posts a day with photos up to 8MB.</summary>

100M posts a day is roughly 100M / 86,400, about **1,200 posts per second** on average, with peaks well above that. Storage is bounded by the media limits: if every post carried an 8MB photo, that would be a ceiling of about 800TB of originals a day, before the extra resized variants. Reads dominate, because every post is viewed by many followers. The conclusion is that the post write rate is modest, while **media bytes** and **feed reads** are the real scaling axes. That is why media goes to object storage plus a CDN and feeds are precomputed.

</details>

### 🔌 Upload, Data Model and API

<details>
<summary><strong>Q7 · Mid</strong> · Why must the original upload never be served to end users?</summary>

The original carries unstripped **EXIF** data such as GPS coordinates, device serial numbers and shooting timestamps. Serving it would leak things the uploader never meant to share. It is also 8 to 20 MB, which is too heavy for mobile clients. The encoding worker strips EXIF and re-encodes derived variants (150, 320, 640 and 1080px for photos, HLS 480p, 720p and 1080p for video). All traffic goes to those variants through the CDN. The original stays in cold storage for DRM and DMCA workflows.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · A client calls <code>POST /posts</code> before the media has finished processing. What happens, and how do you make video feel fast?</summary>

The media row moves through `uploading`, `processing` and `ready`. The Post Service either refuses media that is not `ready`, or accepts the post and keeps it hidden until it is. For video, the worker encodes the **first 10 seconds** at the lowest bitrate synchronously (about 1 to 2 seconds) and sets `partial_ready`, so playback can begin. The full bitrate ladder continues asynchronously and the status moves to `ready`. The trade-off is extra pipeline complexity in exchange for removing the long "processing" wait on video posts.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Posts are sharded by <code>authorId</code>. How do you generate post IDs that are unique across shards and sort by time, without a central counter?</summary>

A per-database auto-increment collides across shards, random UUIDs do not sort, and a separate ID service such as Snowflake adds moving parts. Instagram packs a **64-bit ID** inside each Postgres shard: 41 bits of milliseconds since a custom epoch, 13 bits of logical shard ID and 10 bits of a per-shard sequence taken modulo 1024. That allows 1,024 IDs per shard per millisecond. The ID sorts by creation time and also tells you which shard holds the row. The trade-off is reliance on server clocks, so IDs from different shards are only as ordered as those clocks agree.

</details>

### 📰 Feed Generation

<details>
<summary><strong>Q10 · Mid</strong> · Compare fan-out on read and fan-out on write for the feed.</summary>

**Pull (fan-out on read)** queries the recent posts of everyone you follow and merges them. Writes are cheap, but a user following 500 accounts triggers a scatter-gather over many shards on every load, which blows the 500ms budget. **Push (fan-out on write)** prepends `(postId, createdAt)` to each follower's Redis list at post time, so a read is a single `LRANGE`. Reads are fast, but one post by an account with 100M followers means 100M writes. Neither works alone, which leads to the hybrid.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · Walk me through the hybrid feed read and write paths.</summary>

On write, a router checks a `high_fanout` flag. Normal accounts are fanned out into each follower's Redis list. Celebrities are **not** fanned out. On read, the Feed Service reads the precomputed list, separately queries recent posts from the user's celebrity followees (a small set, typically dozens), merges and sorts in memory by `(createdAt, postId)`, and returns a page. This caps write amplification by the threshold and read amplification by how many celebrities one user follows. The Redis list is bounded (for example the latest 1000 entries) and backed by durable storage for rebuilds.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · Is the celebrity threshold a constant? What happens when an account blows past it?</summary>

No. It should be computed per account from measured **write amplification** and fan-out queue depth. An account can grow from 5K to 500K followers within hours during a viral event, so the routing flag has to flip automatically without manual ops. If fan-out workers are overloaded, you can shift more accounts to pull so fewer posts are fanned out, and you monitor that feedback loop continuously. Migrating an account across the threshold is done at a quiet time with its routing flag updated.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · A user unfollows someone. How do you handle the entries already in their feed list?</summary>

Do **not** remove them synchronously. Scanning a 1,000-entry list for every post by that `authorId` is O(N) and adds latency to an action users expect to be instant. Instead, filter at read time: for each entry, check that its `authorId` is still in the follow set and silently skip it if not. A periodic background reconciliation job rebuilds feed lists to clear accumulated dead entries. The trade-off is slightly more work per read and a little stale data in Redis. A new follow works the other way, by backfilling the followee's recent posts into the follower's list.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · While a user scrolls, a celebrity they follow posts. How do you stop it from corrupting the page order?</summary>

If the celebrity query re-ran on every paginated request, new celebrity posts would inject into the middle of the feed mid-scroll. So on page 0 you record the **upper-bound timestamp** of the celebrity query and encode it in the opaque cursor (for example `ts`, `postId` and `celeb_before`). Later pages pass it as a `before=` constraint, so the celebrity window stays frozen for the whole scroll session. New posts show up on the next refresh. The cursor stays opaque to the client, so the format can change.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · An inactive user returns after months and their Redis feed list is gone. What happens, and how do you avoid a DB spike?</summary>

The first request triggers a cold rebuild: query recent posts for every followee, merge-sort and repopulate Redis. For a user following 2,000 accounts that can mean 2,000 queries, enough to spike database latency. The production pattern is to detect the stale list during the request, return the freshly built feed, and **repopulate Redis asynchronously** before the user reaches page two. This works because the Posts DB is the source of truth and the feed list is a derived, eventually consistent view. The flip side is a saving: fanning out to users who rarely log in wastes work, so many designs skip inactive followers at write time and let them pull. Read-your-writes on a user's own profile also goes to the Posts DB, not the feed cache.

</details>

### 🌍 Stories and Scale

<details>
<summary><strong>Q16 · Staff</strong> · How do you store 24-hour stories, and why not fan them out like posts?</summary>

Story media uses the same S3, encoding and CDN pipeline, and an S3 **lifecycle rule** deletes it so the app issues no per-expiry deletes. Lifecycle rules count whole days: S3 adds the days to the creation time, rounds up to the next midnight UTC and then deletes asynchronously. A 1-day rule therefore removes a story between 24 and 48 hours after upload, sometimes later. That is fine, because the lifecycle rule is only cleanup. The read path enforces the 24 hours: the active-stories index is a per-user Redis sorted set scored by `createdAt`, read with `ZRANGEBYSCORE` from `now - 86400`, with a background sweeper for stale entries. Stories are not fanned out because the live set is tiny and per-followee lookups are cheap, while fan-out would repeat the celebrity write-amplification problem for content that dies in a day.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · How does the design change to survive the loss of a whole region at 10M+ users?</summary>

Metadata (Posts DB and follow graph) goes **multi-region active-active** with region-local writes and asynchronous cross-region replication. Each region has its own Redis feed cluster, filled by region-local fan-out. Object storage is geo-partitioned: media lives primarily in the region it was uploaded to, with lazy cross-region replication, and the CDN routes origin pulls to the nearest origin. Old media moves to cheaper tiers (S3 IA or Glacier) behind long CDN TTLs. The costs are replication lag during network events and conflict handling, so at this scale the failure modes are mostly operational: hot-key storms, origin shield failures and capacity planning.

</details>

### 📖 Sources

- Instagram Engineering, [Sharding & IDs at Instagram](https://web.archive.org/web/2023if_/https://instagram-engineering.com/sharding-ids-at-instagram-1cf5a71e5a5c) (archived copy). Covers logical shards on PostgreSQL and the 41/13/10-bit time-sortable ID generated inside each shard.
- Alex Xu, ByteByteGo, [Design a News Feed System](https://bytebytego.com/courses/system-design-interview/design-a-news-feed-system). Covers fanout on write vs read, the celebrity hybrid, and why precomputing feeds for inactive users wastes work.
- Redis, [Lists](https://redis.io/docs/latest/develop/data-types/lists/) and [Sorted sets](https://redis.io/docs/latest/develop/data-types/sorted-sets/). Covers capped lists with `LPUSH` and `LTRIM`, and score-ordered unique members with O(log N) inserts.
- AWS, [Presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html), [Lifecycle rules](https://docs.aws.amazon.com/AmazonS3/latest/userguide/intro-lifecycle-rules.html) and [Expiring objects](https://docs.aws.amazon.com/AmazonS3/latest/userguide/lifecycle-expire-general-considerations.html). Covers what a presigned URL allows, the round-up to midnight UTC, and asynchronous removal after expiry.
- AWS, [How CloudFront delivers content](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/HowCloudFrontWorks.html) and [Use file versioning](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/UpdatingExistingObjects.html). Covers edge caching and the recommendation to version file names instead of overwriting.

---

## 📚 Related Concepts

- [Caching](../CoreConcepts/Caching.md) — the Redis feed cache, bounded feed lists, and CDN edge caching of media variants.
- [Sharding](../CoreConcepts/Sharding.md) — sharding the Posts DB by `authorId` and the follow graph by `followerId`.
- [Consistent Hashing](../CoreConcepts/ConsistentHashing.md) — distributing sharded posts and the Redis feed cluster across nodes.
- [Redis](../CoreConcepts/Redis.md) — per-user feed lists (`LRANGE`) and the stories sorted set (`ZRANGEBYSCORE`).
- [Data Modelling](../CoreConcepts/DataModelling.md) — separating small Post metadata from large media in object storage.
- [Scaling Reads](../SystemDesign/Patterns/ScalingReads.md) — the read-heavy feed path and precomputed per-user timelines.
- [Scaling Writes](../SystemDesign/Patterns/ScalingWrites.md) — fan-out-on-write and its write-amplification limits for celebrities.
- [Handling Large Blobs](../SystemDesign/Patterns/HandlingLargeBlobs.md) — direct-to-S3 presigned uploads keeping bytes off the app tier.
- [Managing Long Running Tasks](../SystemDesign/Patterns/ManagingLongRunningTasks.md) — the async encoding pipeline triggered off an S3 event queue.
- [Kafka](../SystemDesign/DeepDives/Kafka.md) — the `ObjectCreated` event queue and fan-out job stream.
- [FB News Feed (breakdown)](../SystemDesign/ProblemBreakdowns/FbNewsFeed.md) — the pull/push/hybrid feed generation problem in depth.
- [Instagram (HelloInterview breakdown)](../SystemDesign/ProblemBreakdowns/Instagram.md) — the source breakdown this doc expands on.
