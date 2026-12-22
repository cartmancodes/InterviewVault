# 📺 Design YouTube

> **Pattern**: Video Storage / Streaming
> **Difficulty**: Hard

> **Summary**: YouTube is the canonical large-blob streaming system, defined by two hard flows: uploading videos that can reach tens of GB (which must survive network interruption) and watching them (which must start in under ~2 seconds and adapt smoothly to any bandwidth). The mature design keeps heavy bytes out of the app tier entirely — clients upload directly to S3 via presigned multipart URLs, an async DAG orchestrator (Temporal) eagerly transcodes every upload into a bitrate ladder, and a tiered CDN with origin shielding serves adaptive-bitrate (HLS/DASH) segments from the edge. Cassandra holds metadata behind a Redis cache, and storage is tiered hot/warm/cold with source masters kept forever for future re-encodes.

## 📋 Table of Contents

1. [Understanding the Problem](#-understanding-the-problem)
   - [Functional Requirements](#functional-requirements)
   - [Non-Functional Requirements](#non-functional-requirements)
2. [Layman's Explanation](#-laymans-explanation)
3. [Core Entities](#-core-entities)
4. [API Design](#-api-design)
5. [High-Level Design](#-high-level-design)
6. [Deep Dives](#-deep-dives)
   - [1. Resumable Chunked Upload](#1-resumable-chunked-upload)
   - [2. Transcoding DAG](#2-transcoding-dag)
   - [3. Adaptive Bitrate Streaming (HLS/DASH)](#3-adaptive-bitrate-streaming-hlsdash)
   - [4. CDN Distribution and Cache Hierarchy](#4-cdn-distribution-and-cache-hierarchy)
   - [5. Storage Tiering (Hot / Warm / Cold)](#5-storage-tiering-hot--warm--cold)
7. [Scaling Journey: 0 to Infinity](#-scaling-journey-0-to-infinity)
8. [Insider Tips and Tricks](#-insider-tips-and-tricks)
9. [Expected Depth by Level](#-expected-depth-by-level)
10. [Related Concepts](#-related-concepts)

---

## 🎯 Understanding the Problem

YouTube is the canonical large-blob streaming system. The design exercise focuses on two core user flows: uploading a video (which can be tens of GBs) and watching one (which must start fast and play smoothly across devices with varying bandwidth).

### Functional Requirements

**In scope**
- A user can upload a video from a client device. Uploads must survive network interruption (resumable).
- A user can watch a video. Playback should start quickly and adapt to the viewer's available bandwidth.
- A user can retrieve video metadata (title, description, thumbnail, duration, available formats).

**Out of scope (declared up front)**
- View counts, watch analytics, trending feeds.
- Search, comments, likes, subscriptions.
- Recommendations, monetization, ads.
- Moderation and copyright detection.

### Non-Functional Requirements

- **Scale**: roughly 1M uploads/day and 100M watch sessions/day. Catalog grows by ~365M videos/year.
- **File sizes**: individual source files can reach tens of GB (4K, long form).
- **Availability over consistency**: a few seconds of staleness on metadata is fine; a broken playback is not. Target 99.99% availability on the watch path.
- **Latency**: time-to-first-frame under ~2 seconds on broadband, graceful degradation on mobile.
- **Global reach**: viewers sit in every region and on every class of network, so streaming must work over long-haul links with packet loss.
- **Durability**: source files and transcoded variants must never be lost (11 nines of durability on blob storage).

---

## 🧒 Layman's Explanation

Imagine a video store where every aisle is also a printing press. When you drop off your tape, the store does not just shelve it. It makes copies in several sizes (480p, 720p, 1080p, 4K), which is **transcoding**. Each copy is sliced into short pieces, and your player picks the right-sized piece for its connection as it goes (**adaptive bitrate streaming**). Popular copies are also kept at a branch near you, so nobody fetches them from the original warehouse (**CDN**). You drop tapes off straight at the warehouse door (**S3**), never through the shop counter.

```mermaid
flowchart LR
    A["You drop off a tape<br/>(client uploads to S3)"] --> B["Printing press<br/>(transcoding into a bitrate ladder)"]
    B --> C["Warehouse shelves<br/>(S3 segments + manifests)"]
    C --> D["Branch near you<br/>(CDN edge cache)"]
    D --> E["Pick a piece size as you go<br/>(player ABR)"]
    style A fill:#FCE5EA
    style B fill:#FFF6C9
    style C fill:#EAF5FD
    style D fill:#DDF3EC
    style E fill:#EDE8FA
```

---

## 🔑 Core Entities

| Entity | Purpose | Notes |
|---|---|---|
| `User` | Uploader or viewer identity | Auth concerns only touched at the edges |
| `Video` | Logical handle for a piece of content | Has an immutable `videoId` |
| `VideoMetadata` | Title, description, uploader, duration, status, manifest URL, transcript URL | The row that clients fetch before playback |
| `VideoSegment` | A few-second slice of encoded video | Stored as blobs in object storage, referenced by the manifest |
| `UploadSession` | Tracks chunk list, ETags, and per-chunk status for a resumable upload | Allows the client to resume where it left off |
| `WatchSession` (optional) | Per-user resume position | Needed only if "continue watching" is in scope |

---

## 🔌 API Design

Keep the surface small. The heavy bytes never flow through the application servers.

```
POST /videos/upload-init
  body: { title, description, fileHash, totalBytes, chunks: [{ index, size, hash }] }
  returns: { videoId, uploadSessionId, presignedUrls: [{ index, url }] }

PATCH /videos/{videoId}/upload-status
  body: { chunkIndex, etag, status }
  // Called by the client after each successful chunk PUT to S3

POST /videos/{videoId}/complete
  // Finalizes the multipart upload and kicks off transcoding

GET  /videos/{videoId}
  returns: VideoMetadata {
    videoId, title, description, duration, status,
    manifestUrl,        // master manifest (HLS .m3u8 or DASH .mpd)
    thumbnailUrl,
    transcriptUrl
  }
```

Authentication rides on a bearer token in the `Authorization` header. The presigned URLs are short-lived (minutes) and scoped to a single object key and HTTP method.

---

## 🏗️ High-Level Design

```mermaid
graph TB
    CLIENT[Client]

    subgraph "Application Tier"
        API[Video API<br/>stateless HTTP<br/>presigned URLs + metadata]
    end

    subgraph "Transcoding Pipeline"
        ORCH[Transcoding Orchestrator<br/>Temporal DAG]
        SEG[Segmenter]
        TRANS[Transcoder]
        PKG[Packager]
    end

    subgraph "Storage"
        META[(Metadata DB<br/>Cassandra<br/>partitioned by videoId)]
        CACHE[(Redis<br/>metadata cache)]
        S3[(Object Storage S3<br/>source + variants<br/>+ manifests)]
    end

    CDN[CDN Edge POPs]

    CLIENT -->|upload-init| API
    API --> META
    API --> CACHE
    CLIENT -->|PUT chunks presigned| S3
    S3 -->|ObjectCreated event| ORCH
    ORCH --> SEG
    ORCH --> TRANS
    ORCH --> PKG
    SEG <-->|blobs| S3
    TRANS <-->|blobs| S3
    PKG -->|variants + manifests| S3
    CLIENT -->|GET /videos/id| API
    CLIENT -->|GET manifest + segments| CDN
    CDN -->|origin fetch| S3

    style META fill:#EAF5FD
    style CACHE fill:#EAF5FD
    style S3 fill:#EAF5FD
    style ORCH fill:#EDE8FA
    style CDN fill:#FFF6C9
    style API fill:#DDF3EC
```

- **Video API**: stateless HTTP service. Issues presigned URLs, writes metadata rows, reads them back for playback. Horizontally scaled behind a load balancer.
- **Object storage (S3 or GCS)**: the source of truth for every byte of video. Multipart upload on the write path; range requests on the read path.
- **Metadata DB (Cassandra)**: partitioned by `videoId` for uniform load. Leaderless writes, tunable consistency, good match for an availability-first workload.
- **Transcoding orchestrator**: a DAG engine (Temporal, Airflow, or a bespoke queue-based system) that fans segmentation and transcoding jobs across a worker pool.
- **CDN**: holds manifests and segments at edge POPs so bytes travel the last mile instead of across an ocean.
- **Metadata cache**: Redis in front of Cassandra for the long tail of popular videos.

---

## 🔬 Deep Dives

### 1. Resumable Chunked Upload

A 20 GB upload over a flaky hotel Wi-Fi will fail. The design must assume that.

```mermaid
sequenceDiagram
    participant C as Client
    participant API as Video API
    participant S3 as Object Storage (S3)
    participant ORCH as Transcoding Orchestrator

    C->>C: split file into 5-10 MB chunks, SHA-256 each
    C->>API: POST upload-init (chunk list)
    API->>API: create VideoMetadata (UPLOADING) + UploadSession
    API-->>C: videoId + presigned PUT URLs
    loop each chunk
        C->>S3: PUT chunk (presigned)
        S3-->>C: ETag
        C->>API: PATCH upload-status (chunkIndex, etag)
    end
    Note over C,API: on disconnect, re-fetch UploadSession<br/>and re-upload only chunks missing an ETag
    C->>API: POST complete
    API->>S3: CompleteMultipartUpload
    S3->>ORCH: ObjectCreated event
    ORCH->>ORCH: begin transcoding DAG
```

**Why presigned URLs, not API-proxied uploads**

Routing video bytes through the API server is a critical mistake at scale. Every concurrent upload monopolizes server memory and outbound bandwidth. The correct model: the API server issues short-lived presigned PUT URLs for S3 multipart parts and then steps out of the data path entirely. Video bytes flow client → S3 directly; the API only handles lightweight metadata RPCs.

**Upload flow in detail**

- Client splits the file into ~5-10 MB chunks and computes a SHA-256 per chunk.
- `upload-init` creates a `VideoMetadata` row in status `UPLOADING` plus an `UploadSession` listing every chunk and its intended S3 part number. The API returns presigned PUT URLs for each part.
- Client uploads parts directly to S3. S3 returns an ETag per part; the client reports each successful ETag back via `PATCH /upload-status`, which persists the ETag into the `UploadSession` row.
- If the connection drops, the client re-fetches `UploadSession` on reconnect and only re-uploads the chunks missing an ETag — skipping all confirmed parts entirely.
- When all parts are acknowledged, the client calls `complete`, which issues `CompleteMultipartUpload` to S3. S3 then fires an `ObjectCreated` event consumed by the transcoding orchestrator.

**Integrity and edge cases**

- Per-chunk hashes allow the server to reject a corrupted part without invalidating the whole upload.
- Presigned URLs expire; if the client is slow, `upload-init` should batch-issue URLs and the client should refresh them rather than failing mid-upload.
- Aborted uploads leave orphan S3 parts. A daily sweeper queries `UploadSession` rows stuck in `UPLOADING` beyond a TTL and calls `AbortMultipartUpload` to reclaim storage.
- For uploads that begin while the user is still recording (e.g., a live capture), pipelining is possible: the client streams already-captured chunks to S3 while recording continues, and the transcoder can begin processing completed segments before the upload finishes.

### 2. Transcoding DAG

The pipeline is a directed acyclic graph, not a linear queue. This matters because transcoding is the dominant cost and the steps have clean parallelism boundaries.

**Why eager, not on-demand, transcoding**

On-demand transcoding — transcode when a viewer requests a specific quality — sounds efficient but collapses under load. The first viewer at 1080p waits minutes for a job to complete. With 1,000 simultaneous first viewers, 1,000 identical jobs fan out for the same video. Pre-transcode all target resolutions and codecs eagerly at upload time. A 10-minute video across five resolutions costs roughly 800 MB of storage at ~$0.02/GB/month — negligible compared to per-request CPU at scale.

**Stages**

1. **Probe** the source (duration, codec, resolution, audio streams). Reject unsupported formats early.
2. **Segment** the source into small chunks of a few seconds each. Boundaries align with GOP (group-of-pictures) boundaries so each segment decodes independently — critical for seeking and parallel encoding.
3. **Transcode** each segment into a matrix of (codec × container × resolution × bitrate) variants. Standard ladder: 240p, 360p, 480p, 720p, 1080p, 1440p, 2160p, encoded in H.264 for broad compatibility plus VP9/AV1 for better compression on capable clients.
4. **Audio**: a separate track processed once and muxed into every video variant, avoiding redundant audio encoding.
5. **Package**: emit per-variant media manifests and a master manifest listing all variants with codec, resolution, and bitrate metadata.
6. **Auxiliary**: generate thumbnails at fixed offsets, run speech-to-text for captions, extract the first few segments for CDN pre-warming.

```mermaid
graph LR
    SRC[Source Upload<br/>in S3]
    PROBE[Probe<br/>duration · codec · streams]
    SEGMENT[Segment<br/>GOP-aligned chunks]

    subgraph "Fan-out: independent per-segment tasks"
        T1[Transcode 240p-2160p<br/>H.264 / VP9 / AV1]
        AUD[Audio track<br/>encoded once]
    end

    PKG[Package<br/>media + master manifests]
    AUX[Auxiliary<br/>thumbnails · captions · pre-warm]
    OUT[(S3: variants<br/>+ manifests)]

    SRC --> PROBE --> SEGMENT
    SEGMENT --> T1
    SEGMENT --> AUD
    T1 --> PKG
    AUD --> PKG
    PKG --> OUT
    SEGMENT --> AUX
    AUX --> OUT

    style SRC fill:#EAF5FD
    style OUT fill:#EAF5FD
    style T1 fill:#FFF6C9
    style PKG fill:#DDF3EC
```

**Why a DAG helps**

- Segments are independent, so step 3 fans out across hundreds of workers with no cross-talk. A 30-minute video at 6 resolutions becomes ~2,160 independent tasks.
- Workers read and write through S3 via signed URLs; the orchestrator carries no video bytes. This keeps orchestration memory footprint small and makes retries cheap.
- A failed segment retries in isolation — no need to restart the whole video.
- Priority lanes: small videos from verified creators jump ahead of 12-hour uploads in the work queue.
- Temporal (or similar) handles idempotency: if a worker dies mid-job, the orchestrator re-queues the segment and the result is the same.

**Codec economics**

H.264 encoding is fast (near real-time on a modern CPU) but produces larger files. VP9 is 30-40% smaller at equivalent quality but encodes ~5× slower. AV1 shaves another 20-30% but encodes 20-50× slower, requiring GPU or ASIC acceleration to be cost-effective. At hyperscale, the CDN egress savings from AV1 dwarf the extra encode cost; at smaller scale, H.264-only is the right default.

### 3. Adaptive Bitrate Streaming (HLS/DASH)

The goal is to never stall. The system ships many variants and lets the client pick in real time.

**Protocol fundamentals**

Both HLS and DASH are adaptive bitrate (ABR) protocols that divide video into small segments (typically 2-10 seconds) served over plain HTTP. The distinction matters in practice:

- **HLS** (HTTP Live Streaming) is Apple-native and mandatory for iOS/Safari. Uses `.m3u8` manifest files.
- **DASH** (Dynamic Adaptive Streaming over HTTP) is codec-agnostic and an international standard. Uses `.mpd` manifest files. YouTube uses DASH for most clients and HLS for iOS.

The ABR quality-selection logic runs entirely in the client player, not on the server. The server is a dumb file server; all intelligence lives at the edge.

**Manifest structure**

- **Master manifest** lists every available variant with its codec, resolution, and bitrate. The client downloads this once at the start of playback.
- **Media manifest** for each variant lists segment URLs in order with their durations. For VOD, all segments are listed upfront. For live streams, the manifest is a sliding window that the client polls every segment-duration seconds.

**Client ABR loop**

1. Start at a conservative variant (often 480p) for fast time-to-first-frame — avoid the temptation to start at max quality.
2. Measure the download time of each segment to estimate current throughput.
3. If measured throughput exceeds the next rung's bitrate with a safety margin (typically 1.2-1.5×), step up.
4. If the buffer drops below a low-watermark threshold (e.g., 5 seconds), step down aggressively, skipping rungs if necessary.
5. Never let the buffer drain to zero — a stall is always worse than a quality drop.

```mermaid
stateDiagram-v2
    [*] --> Startup
    Startup --> Steady: start at 480p for fast first frame
    Steady --> StepUp: throughput beats next rung x1.2-1.5
    StepUp --> Steady: higher variant
    Steady --> StepDown: buffer under 5s low-watermark
    StepDown --> Steady: lower variant, skip rungs
    Steady --> Steady: measure each segment download
    note right of StepDown
        never let buffer reach zero —
        a stall is worse than a quality drop
    end note
```

> ⚠️ **The ABR brain lives in the client, not the server.** The origin and CDN are dumb file servers — all quality-selection intelligence (measuring per-segment throughput, stepping the ladder up or down) runs in the player at the edge. This is what lets a single immutable set of segments serve every device and network condition.

**Segment length tradeoff**

Smaller segments (2 seconds) allow faster quality switching when bandwidth drops, at the cost of more HTTP requests and higher CDN cache-pressure. Larger segments (10 seconds) reduce request overhead but react slowly to sudden bandwidth changes. YouTube uses ~5-second segments as a balance. The manifest file lists all segment URLs; the player downloads and parses it once to bootstrap playback.

**Low-latency extensions**

LL-HLS and CMAF chunked transfer cut glass-to-glass latency for near-live content from ~30 seconds down to ~3-5 seconds by splitting each segment into sub-second "parts" that the server pushes before the full segment is complete.

### 4. CDN Distribution and Cache Hierarchy

Object storage alone cannot serve 100M plays a day at acceptable latency. The CDN is a mandatory architectural layer, not an optimization.

**Why CDN is non-negotiable**

S3 is designed for durability and moderate throughput, not for serving millions of concurrent range requests with sub-50ms TTFB globally. Without a CDN, every viewer fetches across the public internet from a single-region bucket. Latency spikes, throughput craters, and S3 request costs become punishing at scale.

**Tiered cache hierarchy**

- **L1 — Edge POPs**: terminate TLS close to the viewer; cache segments keyed by URL. Segment URLs include variant and segment index, making them content-addressed. Cache miss rates of 5-15% for the long tail, effectively 0% for popular content.
- **L2 — Origin shield**: a mid-tier cache node per geographic region sitting between all edge POPs in that region and S3. Without shielding, a cold cache event for a popular video at 100 POPs triggers 100 simultaneous origin fetches. With shielding, all 20 POPs in a region funnel through one regional shield, which fetches from S3 once. The shield absorbs the thundering herd; S3 sees one request per region per cache miss, not one per POP. This reduces origin traffic by 90%+ for popular content.
- **L3 — Origin (S3)**: the immutable source. Only the shield tier ever fetches from here for a given video.

```mermaid
graph TB
    V1[Viewers] --> E1[Edge POP]
    V2[Viewers] --> E2[Edge POP]
    V3[Viewers] --> E3[Edge POP]

    subgraph "L1 — Edge (5-15% miss on long tail, ~0% on popular)"
        E1
        E2
        E3
    end

    subgraph "L2 — Regional Origin Shield"
        SHIELD[One shield node per region<br/>absorbs thundering herd<br/>90%+ origin traffic reduction]
    end

    subgraph "L3 — Origin"
        ORIGIN[(S3<br/>immutable source<br/>1 fetch per region per miss)]
    end

    E1 -->|miss| SHIELD
    E2 -->|miss| SHIELD
    E3 -->|miss| SHIELD
    SHIELD -->|single fetch| ORIGIN

    style E1 fill:#DDF3EC
    style E2 fill:#DDF3EC
    style E3 fill:#DDF3EC
    style SHIELD fill:#FFF6C9
    style ORIGIN fill:#EAF5FD
```

> 💡 **Origin shielding turns a stampede into a trickle.** Without it, a cold-cache event for a popular video at 100 edge POPs triggers 100 simultaneous S3 fetches. Funnel all POPs in a region through one shield and S3 sees exactly one request per region per cache miss — cutting origin traffic by 90%+ on popular content.

**Cache keys, TTLs, and invalidation**

Segments and manifests are immutable once written — a segment URL for variant `1080p`, segment `0042` never changes. TTLs can therefore be very long (days to weeks). Invalidation is never needed for segments; it is handled by versioned manifest URLs when the variant ladder changes. Media manifests for live streams have short TTLs (one segment duration) because they slide forward as new segments are appended.

**Pre-warming for scheduled premieres**

For live events and scheduled releases, the transcoding pipeline proactively pushes the first few segments to CDN edge nodes ahead of the go-live time, rather than relying on the first viewer to warm the cache. This eliminates the origin stampede that occurs when millions of viewers hit play simultaneously on a cold cache.

### 5. Storage Tiering (Hot / Warm / Cold)

Not every variant of every video deserves premium storage. Access patterns follow a power law: a small fraction of the catalog drives the bulk of views, and traffic tails off sharply after the first few days.

**Why keep the original source file forever**

After transcoding to H.264/VP9/AV1 at multiple resolutions, the source might seem redundant. It is not. When a better codec is released (AV1 in 2018, future codecs in 2030), you must re-transcode the entire catalog. Without the original, you re-transcode from an already-lossy encode, compounding quality loss with each generation. Cold/archival storage costs ~$0.004/GB/month; the cost of re-uploading from users or accepting quality degradation is far higher. YouTube stores all originals in cold/archival storage indefinitely.

**Tier definitions**

- **Hot (CDN edge + S3 Standard)**: new uploads, viral content, anything trending. Lowest latency, highest cost per GB. Segment retrieval is sub-50ms at the edge.
- **Warm (S3 Standard-IA or equivalent)**: videos older than ~30 days with modest but sustained traffic. Cheaper per-GB storage; slightly higher per-retrieval cost. Suitable for the middle tier of the catalog.
- **Cold (Glacier Instant Retrieval or similar)**: long-tail content with infrequent views. Retrieval in milliseconds to seconds, much cheaper storage. A first request may pay a one-time promotion cost as the variant is warmed back to Standard.
- **Archive (Glacier Deep Archive or tape)**: source masters and variants that have seen no traffic in 180+ days. Retrieval in hours; only triggered by re-encode jobs or legal holds.

**Tier transitions**

Lifecycle policies keyed on last-access time automate demotion. Promotion back to hot happens when the view rate for a video crosses a threshold — for example, when a creator's video is featured in a trending playlist, its variants are eagerly promoted before the traffic spike arrives.

```mermaid
stateDiagram-v2
    [*] --> Hot: new upload
    Hot --> Warm: after 30 days, modest traffic
    Warm --> Cold: infrequent views
    Cold --> Archive: no traffic 180+ days
    Warm --> Hot: view rate crosses threshold
    Cold --> Hot: promote before trending spike
    Archive --> Cold: re-encode job or legal hold

    note right of Hot
        CDN edge + S3 Standard
        sub-50ms, highest $/GB
    end note
    note right of Archive
        Glacier Deep Archive / tape
        source masters kept forever
        for future re-encodes
    end note
```

**Cost model intuition**

S3 Standard runs ~$0.023/GB/month; Glacier Deep Archive runs ~$0.00099/GB/month — a 23× difference. For a 10-minute video at five resolutions totaling 800 MB, the annual cold-storage cost is under $0.01. The CDN egress cost to serve that video once at 1080p (~800 MB transfer) is orders of magnitude larger than its storage cost, which is why codec efficiency and tiered egress pricing matter more than storage pricing at scale.

---

## 📈 Scaling Journey: 0 to Infinity

This section is original analysis, not a rehash of the source. It walks the design through five regimes, each defined by the failure that kicks it into the next.

```mermaid
graph LR
    S1["Stage 1<br/>0–100 users<br/>Single app + S3<br/>720p mp4, no transcode"]
    S2["Stage 2<br/>100–1K<br/>Presigned multipart<br/>1 ffmpeg worker + CDN"]
    S3["Stage 3<br/>1K–100K<br/>Temporal DAG + HLS ABR<br/>Cassandra + Redis"]
    S4["Stage 4<br/>100K–10M<br/>Origin shield + VP9/AV1<br/>storage tiering"]
    S5["Stage 5<br/>10M+<br/>Custom POPs + P2P<br/>per-video encode + ASIC"]

    S1 -->|"4GB upload fails, app mem balloons"| S2
    S2 -->|"single worker backs up, cold regions"| S3
    S3 -->|"viral miss stampedes origin"| S4
    S4 -->|"live premiere saturates transit"| S5

    style S1 fill:#FCE5EA
    style S3 fill:#FFF6C9
    style S5 fill:#DDF3EC
```

### Stage 1: 0-100 Users (MVP)

**Goal**: prove that someone can upload an mp4 and someone else can play it back.

**Architecture**
- Single region, single app server (Node or Go) behind a basic load balancer.
- Videos uploaded straight to the server's local disk or a single S3 bucket.
- One encoding format: H.264 mp4 at 720p. No transcoding pipeline.
- Playback is a direct `GET` of the mp4 with HTTP range requests, so the browser can seek.
- Metadata in Postgres. Two tables: `users`, `videos`.

**What you skip**
- Transcoding, adaptive bitrate, manifests, CDN, resumable uploads, caching.
- Multiple resolutions. If the user has a bad connection, they wait.

**Failure mode that pushes to next stage**
- A 4 GB upload over a hotel connection fails at 80% and the user has to restart. App server memory balloons when multiple users upload concurrently. First complaint lands: "the video keeps buffering on my phone."

### Stage 2: 100-1,000 Users

**Goal**: stop losing uploads and stop pinning the app server to 100% CPU on video I/O.

**Architecture**
- Switch uploads to presigned S3 multipart with ~8 MB chunks. The app server only issues URLs and stores chunk state in an `upload_sessions` table.
- Add a single background worker that runs `ffmpeg` to produce two extra renditions (360p and 1080p) so mobile and desktop users each get something reasonable.
- Store the three mp4 variants in S3. Playback URL points to whichever variant the client requested from a dropdown.
- Put a CDN in front of the S3 bucket (CloudFront or Cloudflare) so popular videos do not repeatedly hit origin.
- Move metadata reads through a small Redis cache.

**What you skip**
- True adaptive bitrate. The viewer picks the rendition manually.
- DAG orchestration. One worker, one queue, good enough.
- Multi-region anything.

**Failure mode**
- Transcoding queue backs up during upload spikes because a single worker cannot keep up with more than a handful of concurrent 1080p jobs. Users in Europe and Asia complain that playback from a US-only bucket is slow even with a CDN because the cache is cold for their region.

### Stage 3: 1K-100K Users

**Goal**: automate transcoding into a real pipeline and make playback adapt to bandwidth.

**Architecture**
- Introduce a proper transcoding service: SQS (or Kafka) as the work queue, an auto-scaled fleet of ffmpeg workers on spot instances. Orchestration via Temporal so retries and failures are first-class.
- Segment source files into ~4-second chunks and transcode each chunk in parallel. The DAG from the deep dive lives here.
- Emit HLS manifests and segments. The client switches from "choose a resolution" to ABR, automatically picking from a ladder of 360p/480p/720p/1080p.
- CDN now caches both manifests and segments. Cache keys are content-addressed and long-TTL.
- Metadata DB migrates from Postgres to Cassandra once row counts cross ~100M, partitioned by `videoId`.
- Metadata cache (Redis) sits in front of Cassandra.

**What you skip**
- AV1/VP9 encodings. Still H.264 only, because the encoder cost does not yet pay off.
- Origin shielding. A single regional origin behind the CDN is still fine.
- Cold storage tiering. Everything lives in S3 Standard.

**Failure mode**
- A viral video makes every POP simultaneously miss its cache and slam the single origin bucket. Transcoding costs explode because every new upload runs H.264 at six resolutions. Staff in three regions complain that Cassandra tail latency spikes whenever a single partition goes hot.

### Stage 4: 100K-10M Users

**Goal**: absorb viral spikes, cut bandwidth cost, and serve every region with local-POP latency.

**Architecture**
- **Origin shielding**: a regional mid-tier cache sits between edge POPs and S3. A viral miss stampede collapses into one origin fetch per shield, not one per POP.
- **Multi-region object storage**: cross-region replication for the top percentile of videos so that a POP in Sao Paulo fetches from a regional origin, not from us-east-1.
- **Codec ladder expansion**: add VP9 and begin rolling out AV1 for capable clients. Trade extra encode cost (often 10-20x slower for AV1) for a 30-50% bitrate reduction, which pays for itself many times over in CDN egress.
- **Storage tiering**: lifecycle policy moves videos older than 30 days to Standard-IA, and old long-tail content to Glacier Instant Retrieval. Source masters go to deep cold storage after processing.
- **Metadata hot partitions**: per-video read cache with short TTL, and a client-side jittered retry policy to absorb cache-miss stampedes on trending content.
- **Upload pipeline optimization**: the client can begin uploading chunks while the user is still recording, and the transcoder can begin processing segments before the upload completes ("pipelined" processing). Aborted uploads leave orphan segments that a sweeper cleans up.

**What you skip**
- P2P-assisted delivery.
- Per-user personalized edge caches.
- Custom silicon for encoding.

**Failure mode**
- At tens of millions of concurrent viewers for a live premiere, even a multi-POP CDN saturates specific transit links. Encoder fleet cost becomes a top-three line item on the infra bill. Regulators in a handful of countries require data residency, which cross-region replication alone does not solve.

### Stage 5: 10M+ Users (Hyperscale)

**Goal**: match YouTube's operating envelope.

**Architecture**
- **Custom edge fleet**: run your own POPs rather than renting CDN capacity, because at this scale owning the boxes is cheaper and gives you more control over cache policy, connection coalescing, and TLS termination.
- **P2P-assisted delivery** on mobile and desktop web where viewers in the same ISP's network share segments with each other, reducing last-mile egress for premieres and live events.
- **Per-video optimal encoding**: instead of a fixed bitrate ladder, run a perceptual-quality analysis per video and pick a ladder tuned to that content's complexity (animation needs less bitrate than sports). Saves another 20-30% egress.
- **Custom transcoding silicon**: ASIC-based encoders (Google's VCU, similar) replace general-purpose CPUs and cut transcode cost by an order of magnitude.
- **Data-residency-aware placement**: videos uploaded in restricted regions pin their source and serving copies to in-region storage; metadata is partitioned along the same axis.
- **Predictive pre-positioning**: signals from the recommendation system push segments to POPs in the regions where a video is about to trend, so the first view at each POP is already warm.
- **Chaos-tested failover**: any single region can be drained in minutes; the watch path must survive the loss of a whole cloud region without visible degradation.

---

## 💡 Insider Tips and Tricks

### Transcode at Upload Time, Not on Demand

On-demand transcoding (transcode when a viewer requests a specific quality) sounds efficient but is disastrous: the first viewer at 1080p triggers a transcoding job that takes minutes, during which they wait. More critically, 1,000 simultaneous first viewers could trigger 1,000 transcoding jobs for the same video. Transcode all target resolutions/codecs eagerly at upload time. Storage cost (a 10-minute video × 5 resolutions ≈ 800MB) is far cheaper than per-request CPU cost.

### HLS vs DASH: Know the Difference

Both are adaptive bitrate (ABR) streaming protocols using small segments (2-10 seconds). HLS (HTTP Live Streaming) is Apple-native; required for iOS/Safari. DASH (Dynamic Adaptive Streaming over HTTP) is codec-agnostic and an international standard. YouTube uses DASH for most clients, HLS for iOS. The ABR logic (choosing quality tier based on measured bandwidth) runs in the client player, not the server — the server just serves segment files.

### Segment Size Is a UX vs Efficiency Tradeoff

Smaller segments (2 seconds) allow faster quality switching when bandwidth drops — client switches quality every 2 seconds. Larger segments (10 seconds) reduce the number of HTTP requests and CDN cache pressure. YouTube uses ~5-second segments as a balance. The manifest file (`.m3u8` for HLS, `.mpd` for DASH) lists all available segments and quality tiers; the player downloads and parses it to start playback.

### Upload Must Go Directly to Object Storage via Presigned URL

Routing a 4K video upload through your API server saturates the server's outbound network bandwidth for every concurrent upload. The correct architecture: client requests a presigned S3/GCS upload URL from your API (a lightweight metadata call), then uploads bytes directly to S3. The API server is never in the data path for video bytes. Use S3 multipart upload for files >100MB to support resumable uploads.

### CDN Origin Shielding Reduces Origin Traffic by 90%+

Without shielding, every CDN edge PoP (point of presence) fetches uncached content directly from origin. For a popular video with 100 edge PoPs and a cache miss, origin receives 100 simultaneous requests. With origin shielding: each geographic region has one "shield" node that is the only one that fetches from origin. All 20 PoPs within a region fetch from the regional shield. The shield absorbs the thundering herd; origin sees 1 request per region per cache miss, not 100.

### Always Store the Original Upload — Forever

After transcoding to H.264/VP9/AV1 at multiple resolutions, you might think the source file is redundant. It's not. When a better codec is released (AV1 in 2018, future codecs in 2030), you need to re-transcode. Without the original, you're forced to transcode from an already-lossy encode, compounding quality loss. Storage is cheap (~$0.02/GB/month on cold storage); re-uploading from users is not an option. YouTube stores originals in cold/archival storage indefinitely.

### "First Byte Latency" Determines Abandonment Rate

Users abandon a video stream if the first frame doesn't appear within ~3 seconds. This means the first 2-3 video segments must be in CDN cache before the viewer hits play. For live videos, segments are pushed to CDN proactively as they're created. For VOD, the first few segments of popular videos should be pre-positioned to CDN edge nodes during the upload processing pipeline, not fetched on first viewer request.

### View Count Is Approximate in Real-Time, Exact in Batch

Incrementing a counter in a DB for every view would create a hot-key write bottleneck for popular videos (millions of increments/second on one row). Production approach: approximate counts in real-time via HyperLogLog or streaming aggregation (counts are shown as "1.2M views" with rounding), reconciled to exact counts via a nightly batch job. The exact count is used for creator analytics and ad billing; the rounded count is shown in the UI.

### Comments and Likes Are Separate Services with Different Scaling Profiles

Video serving is read-heavy and latency-critical (sub-100ms). Comments are write-heavy and have moderate latency tolerance (1-2 seconds to post is fine). Likes require idempotency (double-click should count as one like). Mixing these in one service forces you to optimize for all three simultaneously — impossible. Separate services with separate databases allow independent scaling and optimization.

---

## 🎓 Expected Depth by Level

| Level | Breadth vs Depth | What the interviewer wants to see |
|---|---|---|
| Mid-Level | ~80% breadth, ~20% depth | Clean API, reasonable data model, recognizes presigned S3 uploads and segment-based playback. Can go deep on one topic when pushed. Interviewer drives the stage transitions. |
| Senior | ~60% breadth, ~40% depth | Drives the design without hand-holding. Confidently explains multipart + resumable uploads and a real transcoding pipeline. Articulates tradeoffs (e.g., segment length, codec choice, consistency vs availability). Proactively names bottlenecks and proposes mitigations. |
| Staff+ | ~40% breadth, ~60% depth | Speaks from operational experience. Picks the deep dives that matter and redirects away from ones that do not. Discusses origin shielding, codec ladders, tiered storage, and egress economics. Peer-level conversation about tradeoffs with real numbers. Minimal prompting needed. |

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · Why must every video segment start with a keyframe, and how does that shape the transcoding pipeline?</summary>

Codecs save space by encoding most frames as differences from earlier frames. A **keyframe** (an IDR frame in H.264) is a complete picture that decodes on its own, and it begins a **GOP** (group of pictures) of frames that depend on it. A segment that started mid-GOP could not be decoded without the previous segment, so a player could not start, seek or switch quality there. Apple's HLS authoring spec therefore requires every video segment to start with an IDR frame and recommends a keyframe every two seconds. So the pipeline cuts segments on GOP boundaries, at the same timestamps in every rendition, which lets workers encode segments independently and lets the player change rung at any segment boundary.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · A presigned upload URL leaks. What can the holder do, and how do you limit the damage?</summary>

A presigned URL is a **bearer token**: whoever holds it can perform the operation it was signed for, with the signer's permissions, as many times as they like until it expires. For a PUT URL that means writing to that one object key, and S3 replaces any object already stored under it. So sign one method on one key the server generated, such as a fresh key per upload session, and never a key that holds published content. Keep the expiry to minutes, although S3 allows up to 7 days with IAM user credentials. Then check what arrived (size, hash, a format probe) before the pipeline trusts it.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · How big should each multipart part be for a 20 GB upload?</summary>

S3 multipart allows at most **10,000 parts**, each 5 MiB to 5 GiB except the last, for objects up to 48.8 TiB. At 5 MiB a part, 20 GB is about 3,800 parts, which fits. The limit bites on bigger files: 10,000 parts of 5 MiB is only about 49 GiB, and 10 MB parts top out near 100 GB. Smaller parts lose less work when a connection drops, and larger parts mean fewer requests and fewer ETags to track. So compute the part size from the file size, keeping the count well under 10,000, and upload several parts in parallel.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · Why can a CDN cache a video segment for a year, and how do you change a video afterwards?</summary>

A segment URL such as variant `1080p`, segment `0042` always names the same bytes, so the response is **immutable**. Immutable responses can carry a long `max-age` (MDN's example is a year) plus the `immutable` directive, so edges keep them and browsers never revalidate. To change a video, publish under new URLs instead of editing in place: a re-encode writes new segments under a new version path and a new manifest points to them. This is **cache busting**. No purge is needed, and old and new versions coexist while players move over.

</details>

### 🎯 Requirements and Upload

<details>
<summary><strong>Q5 · Mid</strong> · What are the requirements and scale for a YouTube design, and what is out of scope?</summary>

In scope: resumable upload, playback that starts fast and adapts to bandwidth, and video metadata. Out of scope: view counts, search, comments, recommendations, ads and moderation. Scale is about 1M uploads and 100M watch sessions per day, with files up to tens of GB. The system favours availability over consistency (99.99 percent on the watch path, seconds of staleness on metadata is fine), time-to-first-frame under about 2 seconds, and durability of 11 nines on blob storage.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · Why do clients upload to S3 with presigned URLs instead of through the API server?</summary>

Routing video bytes through the API server would pin server memory and outbound bandwidth for every concurrent upload. The API issues short-lived presigned PUT URLs for multipart parts, scoped to one object key and method, then steps out of the data path. Video bytes flow client to S3 directly, and the API only handles lightweight metadata calls.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · A 20 GB upload over hotel Wi-Fi drops halfway. How does the design resume it?</summary>

The client splits the file into 5 to 10 MB chunks and hashes each. `upload-init` creates a `VideoMetadata` row (`UPLOADING`) and an `UploadSession` listing every chunk with its part number, and returns a presigned URL per part. After each part, S3 returns an ETag that the client reports with `PATCH upload-status`, which is stored in the session. On reconnect the client re-fetches the session and re-uploads only chunks missing an ETag, then calls `complete`, which issues `CompleteMultipartUpload`. Per-chunk hashes let the server reject a corrupted part without invalidating the upload, and URLs are refreshed if they expire.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · Users abandon uploads. What do you do about orphaned parts?</summary>

An initiated multipart upload never expires on its own, and its parts are billed but invisible in normal listings. A daily sweeper finds `UploadSession` rows stuck in `UPLOADING` past a TTL, calls `AbortMultipartUpload` to reclaim the storage and marks the session failed. Back it with an S3 lifecycle rule (`AbortIncompleteMultipartUpload` after a few days), in case the sweeper misses a session.

</details>

### 🎞️ Transcoding

<details>
<summary><strong>Q9 · Senior</strong> · Why transcode eagerly at upload instead of on demand?</summary>

On-demand means the first viewer at 1080p waits minutes, and 1,000 simultaneous first viewers trigger 1,000 identical jobs. Eager transcoding of all target resolutions and codecs at upload moves the cost to one place. A 10-minute video across five resolutions is about 800 MB, around $0.02 per GB per month, which is negligible next to per-request CPU at scale.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Describe the transcoding pipeline and why it is a DAG.</summary>

Stages: probe the source and reject bad formats early, segment on GOP boundaries so each piece decodes independently, transcode each segment into a ladder (240p to 2160p, H.264 for compatibility plus VP9 or AV1), encode audio once and mux it in, package per-variant and master manifests, then auxiliary work (thumbnails, captions, CDN pre-warm). Segments are independent, so a 30-minute video at 6 resolutions fans out into about 2,160 tasks. A failed segment retries alone, workers move bytes through S3 so the orchestrator holds none, priority lanes let short videos from verified creators jump long uploads, and Temporal makes retries idempotent.

</details>

<details>
<summary><strong>Q11 · Staff</strong> · H.264, VP9 or AV1: how do you decide which codecs to produce?</summary>

H.264 encodes near real time and plays almost everywhere, but yields larger files. VP9 is 30 to 40 percent smaller at the same quality but needs about 5 times the compute to encode, the figure YouTube itself gives. AV1 saves another 20 to 30 percent but encodes 20 to 50 times slower, needing GPU or ASIC acceleration, which is why YouTube built its own video transcoding chips. At hyperscale, CDN egress savings from the newer codecs dwarf the extra encode cost, while at smaller scale H.264-only is the right default. Keep H.264 as the fallback and serve the best codec each client supports.

</details>

### 📺 Playback and CDN

<details>
<summary><strong>Q12 · Mid</strong> · How does adaptive bitrate streaming work, and where does the logic live?</summary>

The video is cut into segments served over plain HTTP, described by a master manifest listing variants and a media manifest listing segments. The **player** runs the selection logic, so the origin and CDN are dumb file servers and one immutable set of segments serves every device. It starts conservatively (often 480p) for a fast first frame, measures each segment's download throughput, steps up when throughput beats the next rung by a 1.2 to 1.5 times margin, and steps down aggressively (skipping rungs) when the buffer falls under a low watermark of about 5 seconds. A stall is always worse than a quality drop.

</details>

<details>
<summary><strong>Q13 · Mid</strong> · HLS versus DASH, and what segment length would you pick?</summary>

HLS is Apple's protocol and the one iOS and Safari play natively, using `.m3u8` playlists. DASH is a codec-agnostic international standard using `.mpd` manifests. A common split is DASH for most clients and HLS for Apple devices. Short segments (2 seconds) switch quality faster but cost more requests and cache pressure, and long ones (10 seconds) cut overhead but react slowly. Around 5 to 6 seconds is a common balance, and Apple's authoring spec recommends 6. For near-live content, LL-HLS and CMAF chunked transfer bring latency from about 30 seconds down to 3 to 5 seconds by publishing segments in sub-second or one-second parts.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · Why is a CDN mandatory, and what does the cache hierarchy look like?</summary>

S3 is built for durability and moderate throughput, not millions of concurrent range requests with sub-50 ms first byte globally, and request costs get punishing. Use L1 edge POPs (long-tail miss rate of about 5 to 15 percent, near zero for popular content), L2 regional origin shields, and L3 S3 as the immutable origin. Each tier only asks the one above on a miss, so S3 sees a small fraction of plays.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · A popular premiere goes live and the cache is cold at 100 POPs. What stops the stampede?</summary>

Origin shielding: all POPs in a region funnel misses through one regional shield, so S3 sees one fetch per region per miss rather than one per POP, cutting origin traffic by 90 percent or more for popular content. CloudFront's Origin Shield also collapses simultaneous misses for the same object into as few as one origin request. For scheduled releases, also pre-warm: the pipeline pushes the first few segments to edge nodes before go-live so millions of simultaneous plays do not all hit a cold cache. Live-stream media manifests get short TTLs of one segment duration because they slide forward.

</details>

### 🗄️ Storage and Cost

<details>
<summary><strong>Q16 · Senior</strong> · Why keep the original source file forever, and how do you tier storage?</summary>

When a better codec arrives you must re-transcode the catalog, and without the original you would re-encode an already lossy copy and compound quality loss. Cold storage such as Glacier Instant Retrieval is about $0.004 per GB per month and Deep Archive less, far cheaper than re-uploading or degrading quality. Tiers: hot (CDN plus S3 Standard) for new and trending content, warm (Standard-IA) for videos older than about 30 days with modest traffic, cold (Glacier Instant Retrieval) for the long tail, and archive (Deep Archive) for no traffic in 180 or more days, with lifecycle rules keyed on last access.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · Storage is cheap per GB, so what actually dominates cost, and how does that shape decisions?</summary>

Egress and compute, not storage. S3 Standard is about $0.023 per GB per month and Deep Archive about $0.00099, a 23 times difference, so an 800 MB set of variants costs under $0.01 a year in Deep Archive. Egress is billed per GB delivered, and a popular video's segments are delivered millions of times, so its delivery bill dwarfs its storage bill. That is why codec efficiency (AV1 at scale), cache hit rate and tiered egress pricing matter more than shaving storage cost. Promote variants back to hot before a spike, for example when a video is featured in a trending playlist.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · Metadata may be stale for a few seconds, but playback must not break. How does that guide the design?</summary>

Separate the planes. Metadata (title, status, `manifestUrl`) lives in a store tolerating eventual consistency, and the watch path depends only on immutable manifests and segments on the CDN, so a metadata delay never breaks playback. A video is only marked playable after transcoding and packaging have written the manifests to S3. Targeting 99.99 percent on the watch path comes from long-lived cached immutable objects and the shield tier absorbing origin trouble.

</details>

### 📖 Sources

- Apple, [HTTP Live Streaming (HLS) authoring specification for Apple devices](https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices). Video segments must start with an IDR frame, keyframes should come every two seconds, target durations should be 6 seconds, and Low-Latency HLS parts are recommended at one second.
- AWS, [Download and upload objects with presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html), [Amazon S3 multipart upload limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html) and [Configuring a bucket lifecycle configuration to delete incomplete multipart uploads](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpu-abort-incomplete-mpu-lifecycle-config.html). Presigned URLs as reusable bearer tokens valid up to 7 days, the 10,000-part, 5 MiB to 5 GiB and 48.8 TiB limits, and the lifecycle rule that aborts unfinished uploads.
- AWS, [Use Amazon CloudFront Origin Shield](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/origin-shield.html). An extra caching layer in front of the origin that every regional edge cache goes through, consolidating requests for the same object into as few as one origin request.
- MDN, [HTTP caching](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Caching). Long `max-age` with `immutable` for content that never changes, and cache busting by changing the URL when content changes.
- YouTube, [Reimagining video infrastructure to empower YouTube](https://blog.youtube/inside-youtube/new-era-video-infrastructure/). Why YouTube transcodes every upload for many devices, why VP9 needs 5 times the encoding compute of H.264, and the custom transcoding chips built to afford it, with AV1 even heavier to encode.

---

## 📚 Related Concepts

- [Caching](../CoreConcepts/Caching.md) — the Redis metadata cache and the CDN edge/shield tiers that front S3.
- [Sharding](../CoreConcepts/Sharding.md) — partitioning the Cassandra metadata store by `videoId` for uniform load.
- [Data Modelling](../CoreConcepts/DataModelling.md) — `VideoMetadata`, `VideoSegment`, and `UploadSession` schema design.
- [Networking](../CoreConcepts/Networking.md) — HTTP range requests, presigned PUTs, and long-haul streaming over lossy links.
- [Redis](../CoreConcepts/Redis.md) — the metadata cache in front of Cassandra for the popular long tail.
- [Handling Large Blobs](../SystemDesign/Patterns/HandlingLargeBlobs.md) — presigned multipart uploads that keep bytes out of the app tier.
- [Managing Long-Running Tasks](../SystemDesign/Patterns/ManagingLongRunningTasks.md) — the async transcoding pipeline kicked off by an S3 event.
- [Multi-Step Processes](../SystemDesign/Patterns/Multi-StepProcesses.md) — the DAG orchestration (Temporal) behind segmentation and transcoding.
- [Scaling Reads](../SystemDesign/Patterns/ScalingReads.md) — CDN tiering and caching for the 100M-plays/day watch path.
- [Cassandra](../SystemDesign/DeepDives/Cassandra.md) — the availability-first, leaderless metadata store.
- [Kafka](../SystemDesign/DeepDives/Kafka.md) — an alternative work queue for fanning out transcoding jobs.
- [YouTube (HelloInterview breakdown)](../SystemDesign/ProblemBreakdowns/Youtube.md) — the source breakdown this doc expands on.
