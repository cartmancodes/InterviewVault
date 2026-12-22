# 🕷️ Design Web Crawler

> **Pattern**: Distributed Queue / BFS
> **Difficulty**: Medium

> **Summary**: A web crawler is a fault-tolerant, breadth-first traversal of the web graph: seed URLs feed a durable **URL frontier**, stateless **fetcher workers** download HTML under strict per-domain politeness, and **parser workers** extract text and discover new links that loop back into the frontier. The hard parts are keeping the frontier durable at ~1 TB / 10B URLs, deduplicating URLs (Bloom filter) and content (SimHash) at web scale, respecting `robots.txt`, surviving spider traps, and beating the DNS bottleneck at ~23,000 pages/sec.

## 📋 Table of Contents

1. [Understanding the Problem](#understanding-the-problem)
2. [Layman's Explanation](#laymans-explanation)
3. [Core Entities](#core-entities)
4. [API Design](#api-design)
5. [High-Level Design](#high-level-design)
6. [Deep Dives](#deep-dives)
7. [Scaling Journey: 0 to Infinity](#scaling-journey-0-to-infinity)
8. [Insider Tips and Tricks](#insider-tips-and-tricks)
9. [Expected Depth by Level](#expected-depth-by-level)
10. [Related Concepts](#related-concepts)

---

## 🎯 Understanding the Problem

A web crawler starts from a set of seed URLs, fetches each page, stores the HTML, extracts text content, discovers new outbound links, and repeats the process. It is essentially a breadth-first traversal of the web graph with hard constraints on politeness, scale, and fault tolerance.

### Functional Requirements

**Must have:**
1. Accept a list of seed URLs and begin crawling from them.
2. Download page content (HTML) for each URL.
3. Extract and persist text data from each page for downstream processing (e.g., LLM training, search indexing).
4. Discover new URLs from fetched pages and enqueue them for crawling.

**Out of scope:**
- Rendering dynamic JavaScript pages (headless browsers).
- Crawling pages gated by authentication.
- Non-text assets like images, video, or PDFs.
- Search ranking, indexing for lookup, or query serving.

### Non-Functional Requirements

**Must have:**
1. **Fault tolerance** - a crashed fetcher or parser must not lose URLs or force a restart from scratch.
2. **Politeness** - respect `robots.txt`, cap request rate per domain, and avoid denial-of-service on target hosts.
3. **Efficiency / throughput** - crawl ~10B pages within 5 days.
4. **Scalability** - horizontally scale fetchers, parsers, and the URL frontier to handle the full public web.

**Assumptions:**
- Average page size: ~2 MB of HTML.
- 10B pages x 2 MB = 20 PB of raw HTML (text extract is far smaller, but still petabyte scale).
- Required steady-state throughput: 10B / (5 * 86,400) ~= 23,000 pages/sec.

---

## 🧒 Layman's Explanation

Imagine a librarian who must read every book in the world. She starts with a few books, and each one ends with a list of footnotes pointing to other books. She follows every footnote, never reads the same book twice, and knocks politely on each library's door (**robots.txt**), never visiting one library too often (**politeness**). A **web crawler** works the same way: the **to-read list** is the URL frontier, the **footnotes** are the links found on each page, and the **already-read shelf** is the dedup check (a Bloom filter). Many librarians work in parallel, each owning a set of libraries.

```mermaid
flowchart LR
    A["To-read list<br/>(URL frontier)"] --> B["Librarians reading<br/>(fetcher workers)"]
    B -->|"pages"| C["Shelf of books<br/>(HTML in object storage)"]
    B --> D["Footnotes found<br/>(parser extracts links)"]
    D --> E["Already-read check<br/>(Bloom filter dedup)"]
    E -->|"new only"| A
    style A fill:#FFF6C9
    style B fill:#DDF3EC
    style C fill:#EAF5FD
    style D fill:#DDF3EC
    style E fill:#EDE8FA
```

---

## 🔑 Core Entities

| Entity | Purpose | Typical Store |
|---|---|---|
| **URL** | The unit of work traversing the system. Carries depth, priority, discovery timestamp, and parent URL. | URL frontier queue |
| **Page** | Raw HTML fetched for a URL plus metadata (status code, headers, fetch time, content hash). | Blob storage (S3) |
| **Content Store** | Extracted text output - the product the pipeline exists to produce. | S3 / object store, partitioned by domain or crawl date |
| **Metadata DB** | Per-URL and per-domain state: last-crawled time, content hash, robots rules, failure count. | DynamoDB / Cassandra |
| **Seen Set** | Dedup structure answering "have we already enqueued or fetched this URL?" | Redis set / Bloom filter |
| **Domain Record** | Per-domain politeness state: last request time, crawl-delay from robots, cached robots rules. | Redis with TTL |

---

## 🔌 API Design

A crawler is a pipeline, not a request-response service, so the "API" is really its inputs and outputs plus a small operator-facing control plane.

**Ingress (operator or upstream system):**
- `POST /crawls` with a body containing seed URLs, crawl depth limit, optional allow/deny domain lists.
- `GET /crawls/{id}` returns progress: pages fetched, queue depth, error counts.
- `POST /crawls/{id}/pause` and `/resume` for operational control.

**Egress (downstream consumers):**
- Text blobs in `s3://content-store/{crawl_id}/{domain}/{url_hash}.txt`.
- An event stream on Kafka (`crawled.pages`) emitting `{url, content_hash, s3_path, fetched_at}` so indexers can consume incrementally.

No public user-facing API - the consumers are other internal systems (ML training pipelines, search indexers).

---

## 🏗️ High-Level Design

```mermaid
graph TB
    SEED[Seed URLs]

    subgraph Pipeline
        FRONTIER[[URL Frontier<br/>durable queue]]
        FETCH[Fetcher Workers<br/>network-bound<br/>HTTP GET]
        PARSE[Parser Workers<br/>extract text<br/>+ outbound links]
        DNS[(DNS Cache)]
    end

    subgraph Storage
        BLOB[(Blob Store<br/>raw HTML · S3)]
        TEXT[(Text Store<br/>extracted text · S3)]
    end

    subgraph "Shared State"
        META[(Metadata DB<br/>DynamoDB<br/>per-URL / per-domain)]
        REDIS[(Redis<br/>seen-set · politeness<br/>robots cache)]
    end

    SEED --> FRONTIER
    FRONTIER --> FETCH
    FETCH -->|resolve host| DNS
    FETCH -->|raw HTML| BLOB
    FETCH -->|status · hash · fetched_at| META
    FETCH --> PARSE
    PARSE -->|extracted text| TEXT
    PARSE -->|normalize + dedup| REDIS
    PARSE -->|new URLs| FRONTIER

    style FRONTIER fill:#FFF6C9
    style FETCH fill:#DDF3EC
    style PARSE fill:#DDF3EC
    style BLOB fill:#EAF5FD
    style TEXT fill:#EAF5FD
    style META fill:#EAF5FD
    style REDIS fill:#EAF5FD
    style DNS fill:#EAF5FD
```

**Flow:**
1. Seed URLs are written to the **URL Frontier**.
2. **Fetcher workers** pop URLs, consult the **DNS cache** and **robots cache**, then issue HTTP GETs.
3. Raw HTML is written to **blob storage**; a pointer plus metadata (status, hash, fetched_at) is recorded in the **Metadata DB**.
4. **Parser workers** read the HTML, extract plain text into the **text store**, and extract outbound `<a href>` links.
5. Each discovered URL is normalized, checked against the **seen set**, and if new, pushed back into the frontier.
6. The frontier is drained over and over until it is empty or a depth/budget limit is reached.

The end-to-end crawl loop for a single URL, including the two side-channel checks every fetch performs:

```mermaid
sequenceDiagram
    participant F as URL Frontier
    participant FW as Fetcher Worker
    participant R as Redis (robots + politeness)
    participant D as DNS Cache
    participant B as Blob Store (S3)
    participant PW as Parser Worker
    participant M as Metadata DB

    F->>FW: pop URL
    FW->>R: robots allowed? next_fetch_time reached?
    alt disallowed or too soon
        R-->>FW: block / not yet
        FW->>F: drop or re-queue with delay
    else allowed
        R-->>FW: OK
        FW->>D: resolve host → IP
        FW->>FW: HTTP GET page
        FW->>B: write raw HTML
        FW->>M: record status · hash · fetched_at
        FW->>PW: hand off HTML
        PW->>PW: extract text + outbound <a href>
        PW->>R: normalize + seen-set check each link
        PW->>F: push NEW (unseen) URLs
    end
```

---

## 🔬 Deep Dives

### 1. URL Frontier

The frontier is more than a single FIFO queue. A naive queue fails politeness because URLs from the same domain cluster together and get bulk-fetched, effectively DDoSing target hosts. The canonical design is a two-level structure:

- **Front queues** bucket URLs by priority. Priority is computed from multiple signals: estimated PageRank of the source page, recency of last crawl (fresher = higher priority), link depth from seed (shallower = higher priority), and content quality heuristics. This is not pure BFS — BFS wastes budget on pagination and near-duplicate pages.
- **Back queues** are partitioned by domain — each back queue holds URLs for exactly one host, and a dedicated worker thread pulls from that queue at the domain's allowed rate.

A router moves URLs from front to back queues while a separate scheduler assigns back queues to fetcher threads, respecting per-domain crawl delay. This guarantees politeness without starving high-priority URLs.

```mermaid
graph TB
    IN[Incoming URLs<br/>with priority signals]

    subgraph "Front Queues (by priority)"
        P1[Priority 1<br/>high PageRank / fresh]
        P2[Priority 2]
        P3[Priority N<br/>deep / low quality]
    end

    ROUTER{Router<br/>front → back}

    subgraph "Back Queues (one per domain)"
        B1[domain-a.com]
        B2[domain-b.com]
        B3[domain-c.com]
    end

    SCHED{Scheduler<br/>respect crawl-delay}
    FT[Fetcher Threads]

    IN --> P1 & P2 & P3
    P1 & P2 & P3 --> ROUTER
    ROUTER --> B1 & B2 & B3
    B1 & B2 & B3 --> SCHED
    SCHED --> FT

    style ROUTER fill:#DDF3EC
    style SCHED fill:#DDF3EC
    style B1 fill:#EAF5FD
    style B2 fill:#EAF5FD
    style B3 fill:#EAF5FD
```

Priority selection (front queues) and politeness (back queues) are decoupled: the front side decides *what* to crawl next, the back side decides *when* it is polite to crawl it.

**Durability is non-negotiable.** The frontier must survive crashes. Use SQS, Kafka, or a Redis list with AOF persistence so that an in-flight URL is either acked after successful fetch or re-delivered after a visibility timeout. At 10B URLs you cannot rebuild the frontier from scratch — treat it as a durable append-only log backed by disk-persistent storage (Kafka topic compaction or RocksDB). An in-memory frontier is a single-point-of-failure that invalidates the entire fault-tolerance goal.

**Frontier sizing:** At 10B URLs averaging ~100 bytes per URL record (URL string + metadata), the frontier itself is ~1 TB of durable storage. This rules out Redis-only approaches for large crawls — Kafka or a purpose-built disk-backed queue is required.

> ⚠️ **An in-memory frontier is a single point of failure that invalidates the entire fault-tolerance goal.** At 10B URLs you cannot rebuild from scratch in reasonable time. Treat the frontier as a durable append-only log (Kafka topic compaction or RocksDB): an in-flight URL is acked only after a successful fetch, or re-delivered after a visibility timeout.

### 2. Politeness and Rate Limiting

Politeness is not a courtesy; it is a technical and legal requirement.

- Enforce a default of **1 request per second per domain**, overridden by `Crawl-Delay` in `robots.txt` if present.
- Track `last_request_time` and `next_fetch_time` per domain in Redis with a TTL. A fetcher checks `now >= next_fetch_time[domain]` before issuing a request; if not, it re-queues the URL with a delay rather than spinning. Sleeping in the fetcher thread wastes thread capacity — re-queue and move on.
- **Domain affinity is required for correctness.** Route URLs from the same domain to the same fetcher shard using consistent hashing on `hash(domain) % N`. If multiple fetcher shards can pull from the same domain's back-queue simultaneously, you need a distributed lock on `next_fetch_time[domain]` — an expensive hot path. Domain affinity makes politeness state local to one shard, eliminating cross-shard coordination on the critical path.
- Add **jitter** on retries (exponential backoff with ±20% jitter) to avoid synchronized thundering herds against the same host after a 429 or 503 response.
- Treat `Retry-After` headers as authoritative. A server telling you to wait 60 seconds means your `next_fetch_time[domain]` should be `now + 60s`, not `now + crawl_delay`.
- Log per-domain error rates. A domain returning >10% 5xx in a rolling window should have its crawl rate halved automatically. Persistent 4xx (404, 410) should trigger URL removal from the frontier, not retry.

> ⚠️ **Domain affinity is a correctness requirement, not an optimization.** Route every URL of a domain to the same fetcher shard via `hash(domain) % N`. If two shards can pull the same domain's back-queue at once, you need a distributed lock on `next_fetch_time[domain]` on the hot path — expensive and fragile. Affinity keeps politeness state local to one shard and eliminates cross-shard coordination entirely.

### 3. Deduplication via Bloom Filter

Two distinct deduplication problems must be solved independently:

**URL dedup** ("have I already enqueued this URL?"):
- A billion-URL exact hash set at 32 bytes per URL requires 32 GB in RAM. A Bloom filter at 1% false-positive rate needs ~1.2 GB for 1B elements — a 96% reduction.
- Bloom filters have **no false negatives** (a URL we have seen is never incorrectly reported as new) but a ~1% **false positive rate** (a new URL is occasionally skipped). For a web crawler this tradeoff is entirely acceptable — missing 1% of valid URLs is unnoticeable at web scale.
- For higher confidence, layer a secondary exact check (DynamoDB lookup) only when the Bloom filter says "maybe seen." This two-tier design keeps the hot path fast (Bloom filter in Redis) while preserving correctness for important URLs.
- **URL normalization must happen before dedup.** `http://example.com/page?a=1&b=2` and `http://example.com/page?b=2&a=1` are the same page. Canonicalize by: lowercasing the scheme and host, sorting query parameters alphabetically, stripping fragment identifiers (`#section`), removing common tracking parameters (`utm_source`, `fbclid`, etc.), and resolving relative paths. Two URLs that normalize to the same canonical form count as one.

**Content dedup** ("is this page's content materially different from something I've already stored?"):
- Exact dedup (SHA-256 of full HTML) catches verbatim duplicates but misses near-duplicates: mobile vs. desktop versions, paginated versions of the same article, session-ID-parameterized pages, CDN mirrors.
- **SimHash** produces a 64-bit fingerprint where similar documents have small Hamming distances. Two documents with Hamming distance ≤ 3 are treated as near-duplicates. Store all SimHashes; a new page within distance 3 of an existing one is marked as near-duplicate and not re-indexed.
- Use a two-stage pipeline: exact hash first (cheap, handles verbatim duplicates), SimHash second (handles near-duplicates). Only novel content reaches the text store.

The two dedup problems compose into a single funnel — normalize the URL, ask the Bloom filter, then check content novelty before anything is written:

```mermaid
graph LR
    U[Discovered URL] --> N[Normalize<br/>lowercase host · sort params<br/>strip fragment + trackers]
    N --> BF{Bloom filter<br/>seen?}
    BF -->|definitely new| Q[Enqueue to frontier]
    BF -->|maybe seen| EX{DynamoDB<br/>exact check}
    EX -->|new| Q
    EX -->|seen| DROP1[Drop URL]

    Q -.fetched + parsed.-> H{SHA-256<br/>exact match?}
    H -->|duplicate| DROP2[Skip · record crawl]
    H -->|novel| SH{SimHash<br/>Hamming ≤ 3?}
    SH -->|near-duplicate| DROP2
    SH -->|novel| STORE[Write to text store]

    style Q fill:#FFF6C9
    style STORE fill:#DDF3EC
    style DROP1 fill:#FCE5EA
    style DROP2 fill:#FCE5EA
    style BF fill:#EAF5FD
    style EX fill:#EAF5FD
```

### 4. robots.txt and Crawler Ethics

`robots.txt` is not optional. Courts in the US (under CFAA) and EU have treated repeated violations as trespass-to-chattels or unauthorized computer access claims. Beyond legality, aggressive crawlers get entire IP ranges permanently blacklisted by major CDNs and hosts — progressively shrinking the addressable web for that crawler.

- On first contact with a domain, fetch `https://{host}/robots.txt` synchronously before any other request to that domain.
- Parse `User-agent`, `Disallow`, `Allow`, `Crawl-Delay`, and `Sitemap` directives. Your user-agent string must match the `User-agent` rules declared in robots.txt. Using a generic agent string to dodge restrictions is detectable and grounds for blacklisting.
- Cache parsed rules in Redis keyed by host, with a 24-hour TTL so updates propagate within a day.
- Every URL is checked against the domain's rules before fetch. Disallowed URLs are dropped and marked in the Metadata DB so they are not re-discovered and re-checked on every crawl cycle.
- If `robots.txt` is unreachable (503, timeout), apply conservative defaults: assume no restrictions but slow the crawl rate to 0.1 req/sec until the file is accessible. Do not assume unreachability means "crawl freely."
- Respect `nofollow` on anchors when extracting outbound links — both the link-level `rel="nofollow"` attribute and the page-level `<meta name="robots" content="nofollow">` directive.
- Sitemaps declared in `robots.txt` are a crawling shortcut — ingest `sitemap.xml` files into the frontier directly to discover deep URLs unreachable via the link graph. Sitemaps also carry `<lastmod>` timestamps useful for recrawl scheduling.

### 5. Distributed Crawling and Spider Traps

**Scaling fetchers:**
- Fetchers are stateless and horizontally scalable. Partition the frontier by `hash(domain) % N` so each fetcher owns a disjoint set of domains — this keeps politeness state local and avoids distributed locks.
- Parsers are also stateless and scale on queue depth. They do not need domain affinity because parsing has no politeness constraints.
- The Metadata DB and Redis are the only shared state. Everything else is pull-based from queues.
- Separate the frontier service from the fetcher service. These two components have completely different scaling profiles: the frontier is I/O-bound (reading/writing URL queues, dedup checks) and benefits from high storage throughput; the fetcher is network-bound (making HTTP requests, waiting for responses) and benefits from high concurrency with non-blocking I/O. Coupling them in one binary prevents independent scaling.

**Spider traps — the silent budget killers:**
Spider traps are URL spaces that expand infinitely and can consume the entire crawl budget. They exist both legitimately (calendar navigation: `?month=next` → `?month=next` from that page) and maliciously (adversarial sites designed to exhaust crawler resources).

Defenses must operate at multiple levels:
1. **Max URL depth limit**: stop crawling beyond N hops from the seed (typically 15-20). URLs at depth > N are dropped, not queued.
2. **Per-domain URL count cap**: stop after M URLs from any single domain per crawl run (e.g., 1M URLs). Emit an alert when a domain hits the cap — it signals either a trap or a legitimately large site that needs manual review.
3. **URL normalization**: collapse `?month=jan&year=2020` and `?year=2020&month=jan` to the same canonical URL before queuing. Many traps exploit parameter reordering.
4. **Per-domain discovery rate monitoring**: if a single domain is generating >10K new URLs/minute, flag it. Legitimate sites do not have infinite unique URL spaces.
5. **Path segment repetition detection**: URLs with repeated path segments (`/a/b/a/b/a/b/`) are almost always traps.

**Back-pressure:**
If blob storage or the text store slows down, parser consumers lag, queue depth grows, and auto-scaling adds parsers. Fetchers do not need to slow down unless the frontier itself backs up. Monitor queue lag metrics (not just queue depth) to distinguish "growing because we're producing fast" from "growing because downstream is slow."

Pulling the drop/retry/removal rules scattered across the deep dives into one view, a single URL moves through this lifecycle:

```mermaid
stateDiagram-v2
    [*] --> Discovered
    Discovered --> Dropped: seen (dedup) / depth > N / domain cap hit
    Discovered --> Disallowed: robots.txt / nofollow
    Discovered --> Enqueued: new + allowed
    Enqueued --> InFlight: fetcher pops (crawl-delay met)
    InFlight --> Fetched: 2xx
    InFlight --> Retry: 5xx / timeout
    Retry --> Enqueued: backoff + jitter
    InFlight --> Removed: persistent 4xx (404 / 410)
    Fetched --> Stored: novel content
    Fetched --> Skipped: exact / SimHash duplicate
    Disallowed --> [*]
    Dropped --> [*]
    Removed --> [*]
    Skipped --> [*]
    Stored --> [*]
```

### 6. DNS Resolution at Scale

DNS is one of the most commonly overlooked bottlenecks in crawler design. At 23,000 pages/second, you need 23,000 DNS lookups/second. The OS DNS resolver (`/etc/resolv.conf`) is a single-threaded blocking stub resolver — it is not built for this load.

Solutions, in order of increasing scale:
- **Application-level DNS cache**: maintain a per-process cache of `domain → IP` mappings, expiring each entry at its TTL. This eliminates repeated lookups for the same domain, which is common since many URLs share domains.
- **Dedicated async resolver library**: use `c-ares` (C library with async DNS) or language-equivalent. This allows hundreds of concurrent DNS requests per fetcher process without blocking threads.
- **Local recursive resolver**: run Unbound or BIND locally on each fetcher host. Requests are served from the local resolver's cache, bypassing public DNS for repeat lookups. TTL-compliant — the resolver respects the actual record TTL.
- **Multiple upstream DNS providers**: configure failover between Cloudflare (1.1.1.1), Google (8.8.8.8), and a self-hosted resolver. Public resolvers rate-limit aggressively at crawler-scale query rates.
- **Pre-resolution**: batch-resolve all domains in the frontier before handing URLs to fetcher workers. Domains not resolvable after 3 retries are marked unreachable in the Metadata DB and skipped.

### 7. Storage Layout

- **Raw HTML**: S3, path `raw/{crawl_id}/{yyyy-mm-dd}/{sha1(url)}.html.gz` — gzip compressed, immutable objects. Retention policy: 30 days in S3 Standard, then Glacier for archival. Raw HTML is needed for reprocessing but is not on the hot read path.
- **Text content**: S3, partitioned the same way. For downstream ML pipelines, write Parquet files partitioned by domain and crawl date to enable efficient columnar scans.
- **Metadata**: DynamoDB with `url_hash` as partition key and a GSI on `domain` for per-domain queries (e.g., "how many URLs from example.com have we crawled?"). TTL attribute on records to auto-expire low-value URL metadata.
- **Seen set and domain counters**: Redis Cluster, sharded by key hash. RedisBloom module for the Bloom filter; standard Redis hashes for per-domain `next_fetch_time` and error counts.
- **Frontier**: Kafka topics partitioned by `hash(domain) % partitions`. Topic retention sufficient to hold the full frontier depth (days, not hours). Consumer group per fetcher fleet. Key compaction for the "current state" topic (one record per URL).
- **Event stream for downstream consumers**: Kafka topic `pages.extracted` emitting `{url, content_hash, s3_path, fetched_at, domain, depth}`. Consumers (search indexers, ML pipelines) are fully decoupled from the crawl pipeline.

---

## 📈 Scaling Journey: 0 to Infinity

Each stage builds on the previous. The goal is to understand the failure mode that forces the next step, not to design the final architecture on day one.

```mermaid
graph LR
    S1["Stage 1<br/>1K/day · MVP<br/>in-mem deque + set<br/>local disk"]
    S2["Stage 2<br/>100K/day<br/>Redis list + set<br/>async fetchers · S3"]
    S3["Stage 3<br/>10M/day<br/>Kafka frontier<br/>RedisBloom · DynamoDB"]
    S4["Stage 4<br/>1B/day<br/>domain-partitioned fleets<br/>recrawl scheduler · SimHash"]
    S5["Stage 5<br/>10B+/day<br/>geo-distributed fleets<br/>adaptive politeness · compliance"]

    S1 -->|"~100K URLs: RAM full / crash loses all"| S2
    S2 -->|"~10M URLs: Redis set + 1 host cap out"| S3
    S3 -->|"100M+/day: DNS + egress bottleneck"| S4
    S4 -->|"transoceanic latency + regional blocks"| S5

    style S1 fill:#FCE5EA
    style S3 fill:#FFF6C9
    style S5 fill:#DDF3EC
```

### Stage 1: 1K Pages/day (MVP)

**Goal**: Prove the end-to-end pipeline works. One developer, one laptop, a handful of seed URLs.

**Architecture**:
- Single Python process with an in-memory `deque` as the frontier.
- A Python `set` as the seen set.
- Synchronous `requests.get()` for fetching, `BeautifulSoup` for parsing.
- Write extracted text to local disk as flat files.
- `robots.txt` fetched and cached in a dict.

**What you skip**:
- Distributed queues, Redis, DynamoDB, S3.
- Bloom filters (a Python set is fine at this scale).
- Horizontal scaling, health checks, retries beyond a simple try/except.

**Failure mode**: At ~100K URLs the process either runs out of RAM (the seen set and frontier grow unbounded) or crashes and loses all progress because nothing is persisted. You need durable state.

### Stage 2: 100K Pages/day

**Goal**: Survive restarts and parallelize within a single machine.

**Architecture**:
- Replace the in-memory `deque` with a **Redis list** as the frontier - survives process crashes.
- Replace the Python `set` with a **Redis set** for the seen URLs.
- Run ~50 async fetcher coroutines (`aiohttp`) to overlap network IO.
- Persist crawl metadata (url, status, fetched_at) to SQLite or Postgres.
- Write raw HTML and text to S3 instead of local disk so the data survives host loss.
- Politeness enforced by a simple `last_fetched[domain]` dict in Redis with a `WAIT_UNTIL` timestamp.

**What you skip**:
- Multi-machine sharding - a single beefy VM with 16 cores and 64 GB RAM handles this easily.
- Bloom filters - the Redis set for 100K-10M URLs is still cheap.
- Kafka, domain partitioning, sophisticated scheduling.

**Failure mode**: At ~10M URLs the Redis `SET` for seen URLs balloons past 2-3 GB (at ~100-200 bytes per URL key), single-node Redis becomes a bottleneck, and one fetcher host cannot saturate outbound bandwidth. You need to shard and scale out.

### Stage 3: 10M Pages/day

**Goal**: Scale across multiple machines with durable queuing and efficient dedup.

**Architecture**:
- Frontier moves to **Kafka** (or SQS) with topic partitions keyed by `hash(domain)`. Each partition is consumed by a dedicated fetcher, guaranteeing per-domain serialization without cross-host locks.
- Seen set becomes a **RedisBloom** Bloom filter sized for ~1B URLs at 1% FPR (~1.2 GB), with exact-check fallback to DynamoDB on "maybe seen."
- Fetcher fleet: 10-20 autoscaled containers; parser fleet: another 10-20 scaling on queue lag.
- Metadata DB migrates from Postgres to **DynamoDB** or **Cassandra** to handle write volume.
- Centralized **DNS cache** layer (Unbound or a dedicated resolver pool) to avoid hammering public DNS.
- Raw HTML and extracted text still land in S3; a Kafka topic `pages.extracted` is emitted for downstream consumers.

**What you skip**:
- Multi-region crawling.
- Custom TCP tuning or specialized fetch hardware.
- Complex priority scheduling - a single priority class still works.

**Failure mode**: At 100M+ pages/day, DNS becomes a bottleneck (public resolvers rate-limit you), single-region egress bandwidth caps out at tens of Gbps, and noisy domains - link farms, CDN-proxied mirrors - start to dominate the frontier. You need domain-aware scheduling and more egress capacity.

### Stage 4: 1B Pages/day

**Goal**: Hit Google-adjacent scale with fair domain scheduling and massive parallel egress.

**Architecture**:
- **Domain-partitioned fetcher fleets**: hundreds of fetcher nodes, each owning a slice of the domain hash space. Within a node, a two-level frontier (front queues by priority, back queues by domain) enforces per-domain crawl delay.
- **Politeness quotas**: each domain gets a token bucket in Redis. Fetchers pull tokens before issuing a request. High-quality domains (news, Wikipedia) get larger quotas; link farms get throttled or skipped.
- **Recrawl scheduler**: separate service decides when to re-fetch a URL based on change frequency. Freshly-crawled pages go to a "recrawl in N days" queue; the frontier is a merge of new-discovery and recrawl streams.
- **Multiple DNS providers** behind a resolver pool - fail over between Cloudflare, Google, and a self-hosted resolver to avoid any single provider rate-limiting.
- **Tiered storage**: hot HTML in S3 Standard for 30 days, aged to Glacier for long-term archival.
- **Content SimHash** index to catch near-duplicate pages (templated mirror sites) that exact hashing misses.

**What you skip**:
- True geo-distribution (still one or two regions).
- Specialized hardware for TLS termination.
- Full machine-learning-based URL prioritization - a simple PageRank approximation is enough.

**Failure mode**: At tens of billions of pages, transoceanic latency dominates fetch time for pages on distant continents, single-region egress costs explode, and some regions block traffic from US data centers. You need crawlers physically close to the content.

### Stage 5: 10B+ Pages/day (Google-scale)

**Goal**: Continuously crawl and recrawl the full public web with regional compliance.

**Architecture**:
- **Geo-distributed crawl fleets**: independent fetcher fleets in NA, EU, APAC. Each fleet crawls domains whose authoritative DNS or CDN POPs are in its region. Regional placement cuts latency by 5-10x and reduces egress cost.
- **Global frontier coordinator** reconciles seen-sets across regions using a sharded Bloom filter replicated asynchronously - each region owns its shard, cross-region lookups happen on dedup conflicts.
- **Per-region metadata stores** (regional DynamoDB / Spanner) with cross-region replication for the parts of the URL graph shared between fleets.
- **Adaptive politeness**: ML model predicts per-domain safe crawl rate from past response latency, error rates, and 429/503 signals. Replaces the static 1-rps default.
- **Compliance layer**: per-region rules engine handles GDPR, regional takedown requests, and domain blacklists. Content flagged in EU is not necessarily removed in NA.
- **Streaming re-index pipeline**: extracted text flows through Kafka into a feature store that feeds search indexers, LLM training, and freshness-sensitive products in near-real-time.

**What you skip**: Nothing. This is the asymptote.

**Failure mode**: Not a scaling failure - more a diminishing-returns regime. Further gains come from smarter prioritization (what to crawl), not more throughput (how fast to crawl). The next frontier is quality, not quantity.

---

## 💡 Insider Tips and Tricks

### Ignoring robots.txt Has Legal Consequences, Not Just Reputational Ones
The Hierarchical Exemption From Compliance (HEFC) principle in robots.txt is advisory, but courts in the US and EU have treated ignoring it as a basis for trespass-to-chattels or Computer Fraud and Abuse Act claims. Beyond legality, aggressive crawling results in your IP ranges being permanently blacklisted by major sites. Respect `Crawl-delay` directives and the `Disallow` paths, or your crawler will have a shrinking addressable web.

### Crawl Budget: Every Page Visit Has a Cost
Google's concept of "crawl budget" — the number of URLs a crawler will fetch from a domain in a given period — applies to your own crawler too. Spending crawl budget on thin, duplicate, or low-value pages means high-value pages get crawled less frequently. Prioritize URLs by predicted content quality (page rank estimate, content freshness signals, link depth) in the URL frontier, not pure BFS order. BFS crawlers waste budget on pagination and near-duplicate pages.

### Bloom Filter False Positive Rate Is an Acceptable Tradeoff
A Bloom filter answers "have I seen this URL before?" with no false negatives (never misses a seen URL) but ~1% false positive rate (occasionally thinks a new URL is old). The consequence: ~1% of new, valid URLs are skipped. For a web crawler, this is entirely acceptable — the web is vast enough that missing 1% is unnoticeable. The benefit: a Bloom filter for 10B URLs uses ~10GB RAM vs hundreds of gigabytes for a hash set.

### The URL Frontier Must Be Persistent, Not In-Memory
If the URL frontier (the queue of URLs to crawl) lives in memory and the process crashes, you lose all frontier state. At 10B URLs, you cannot rebuild from scratch in reasonable time. The frontier must be backed by disk-persistent storage (RocksDB, a dedicated Kafka topic, or a database). Checkpointing progress is not optional for a large-scale crawler; treat the frontier as a durable append-only log.

### Per-Domain Politeness Is Infrastructure-Level, Not Application-Level
Rate limiting your crawler to 1 request/second per domain is not done in application code — it must be enforced in the fetcher tier. Implementation: maintain a per-domain "next fetch time" value in Redis. Before fetching, check if `now >= next_fetch_time[domain]`; if not, re-queue the URL. This requires the URL-to-fetcher assignment to be consistent (same domain always goes to the same fetcher shard) to avoid inter-shard coordination for per-domain state.

### Spider Traps Can Consume Infinite Crawl Budget
Infinite URL spaces exist legitimately (calendar navigation: `?month=next`, `?month=next` from that page, etc.) and maliciously (adversarial sites to waste crawler resources). Defenses: (1) max URL depth limit (stop crawling beyond N hops from the seed); (2) per-domain URL count cap (stop after M URLs from any single domain); (3) URL normalization (collapse `?month=jan&year=2020` and `?year=2020&month=jan` to the same canonical URL before queuing).

### DNS Resolution Is a Throughput Bottleneck at Scale
A crawler fetching 10,000 URLs/second needs 10,000 DNS lookups/second. The OS DNS resolver is not built for this. Solutions: maintain a local DNS cache keyed by domain with a TTL equal to the record's TTL; use a dedicated DNS resolver like `c-ares` (asynchronous DNS) or a local unbound/bind instance; pre-resolve all domains in the URL frontier in batch before handing them to fetchers.

### Content Deduplication via SimHash Prevents Near-Duplicate Indexing
The web has massive duplication: mobile vs desktop versions, HTTP vs HTTPS mirrors, paginated versions of the same article. Exact deduplication (hash the full content) misses near-duplicates. SimHash produces a 64-bit fingerprint where similar documents have Hamming distances < 3. Store all SimHashes in a lookup structure; when a new page's SimHash is within distance 3 of an existing one, mark it as a near-duplicate and don't index it (but do record the crawl to prevent re-crawling).

### Separate the URL Frontier Service from the Fetcher Service
These two components have completely different scaling profiles. The frontier is I/O-bound (reading/writing URL queues, dedup checks) and benefits from high storage throughput. The fetcher is network-bound (making HTTP requests, waiting for responses) and benefits from high concurrency with non-blocking I/O. Coupling them in one binary means you can't scale each independently. The frontier scales with URL volume; the fetcher scales with target site response times.

### JavaScript-Rendered Content Is Inaccessible to HTTP-Only Crawlers
About 30% of the modern web requires JavaScript execution to render meaningful content (SPAs, React/Vue apps). A simple HTTP fetcher gets raw HTML with `<div id="root"></div>` and no content. Solutions: (1) maintain a separate JavaScript rendering pool (headless Chrome via Puppeteer/Playwright) for known JS-heavy domains — expensive but necessary; (2) fetch both raw HTML and rendered HTML, use the one with more content; (3) explicitly decide your crawler won't support JS rendering and document the limitation.

---

## 🎓 Expected Depth by Level

| Level | Breadth / Depth | What the interviewer looks for | Red flags |
|---|---|---|---|
| **Mid (E4)** | 80 / 20 | Describes the pipeline: frontier -> fetcher -> parser -> store. Knows `robots.txt` exists and must be respected. Produces a rough back-of-envelope estimate. Picks a reasonable queue (SQS). | Cannot explain why duplicates happen. Forgets `robots.txt`. Uses a relational DB as the frontier. |
| **Senior (E5)** | 60 / 40 | Two-level frontier with domain back-queues. Explains Bloom filter trade-off for the seen set. Articulates politeness as both rate limit and `Crawl-Delay`. Identifies DNS as a bottleneck. Justifies blob-storage for HTML vs DB. | Hand-waves politeness. Ignores fault tolerance on fetcher crash. Picks Bloom filter without mentioning false positives. |
| **Staff+ (E6+)** | 40 / 60 | Deep mastery of 3+ areas. Designs domain-partitioned fetcher fleets with per-node back-queues. Discusses recrawl scheduling separately from discovery. Reasons about near-duplicate detection (SimHash) vs exact dedup. Addresses geo-distribution and regional compliance. Offers a concrete plan to reach 10B pages in 5 days with numerical justification. | Only describes a single-region design. Ignores recrawl. No plan for crawler traps or malicious domains. |

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: The Building Blocks

<details>
<summary><strong>Q1 · Mid</strong> · What is the difference between at-most-once and at-least-once processing, and why can't a crawl frontier simply promise exactly-once?</summary>

The order of two steps decides it: doing the work, and acknowledging the message (deleting it from SQS, or committing a Kafka offset). **Ack first, then work** is **at-most-once**: a crash after the ack drops the URL for good. **Work first, then ack** is **at-least-once**: nothing is lost, but a crash between the two steps hands the URL to another worker, which processes it again. A crawler chooses at-least-once, because a lost URL silently shrinks coverage while a repeat costs one extra fetch. Exactly-once is not available from the queue, because the fetch is an HTTP request to someone else's server, outside anything the queue can roll back. The best you can do is at-least-once delivery with effects that are safe to repeat.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · A site's <code>robots.txt</code> has <code>Disallow: /private/</code> and <code>Allow: /private/press/</code>. May you fetch <code>/private/press/2024</code>, and how do you decide in general?</summary>

Yes. Under RFC 9309 the crawler first picks the group whose `User-agent` matches its own name, falling back to the `*` group, and merges groups that name it twice. Within the group it matches each rule's path against the start of the URL path, and the **most specific match**, the one with the most characters, wins. `/private/press/` is longer than `/private/`, so the allow applies. If an allow and a disallow are equally specific, allow should win, and a URL that matches no rule is allowed.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · How does a Bloom filter answer "have we seen this URL?", and what does each kind of mistake cost a crawler?</summary>

A **Bloom filter** is a bit array plus k hash functions. Adding a URL sets the k bits its hashes point to, and a lookup checks those k bits. Any 0 means the URL was never added, so there are no **false negatives**: a seen URL is never fetched again. All 1s means "probably seen", and sometimes that is a **false positive**: a new URL is skipped, which costs coverage, not correctness. Example: at a 1% false-positive rate, 1B URLs fit in about 1.2 GB, and about 1 new URL in 100 is wrongly dropped. A plain Bloom filter cannot delete entries, so it cannot mark a URL as due for a recrawl.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What happens in a DNS lookup, and what does the TTL on the answer let a crawler do?</summary>

The crawler asks a **recursive resolver** for the host's IP. On a cache miss the resolver asks a root server, then the top-level-domain servers (such as `.com`), then the domain's **authoritative** servers, and returns the address. Each answer carries a **TTL**, the time it may be cached. A crawler that caches host to IP for that TTL pays the lookup once for thousands of URLs on the same host. The Mercator crawler found that waiting on DNS took 87% of each thread's elapsed time until it built a resolver that ran lookups in parallel.

</details>

### 🎯 Requirements and Estimates

<details>
<summary><strong>Q5 · Mid</strong> · Do the back-of-envelope math for crawling 10B pages in 5 days.</summary>

Throughput is 10B / (5 x 86,400 seconds), about 23,000 pages per second. Be careful with the 2 MB per page figure: that is the whole page with images and scripts (the HTTP Archive median was about 2.3 to 2.7 MB in 2024), while the median HTML alone was about 18 KB. So 10B pages of raw HTML is roughly 180 TB, and 20 PB is the bound only if you download every resource. The frontier at about 100 bytes per URL record is roughly 1 TB. Without caching, 23,000 pages a second also means 23,000 DNS lookups a second, which is why DNS becomes a bottleneck.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · What are the main components and how does data flow between them?</summary>

Seed URLs feed a durable **URL frontier**. Stateless **fetcher workers** download pages under per-domain politeness and store raw HTML in object storage. **Parser workers** extract text and discover links, which go through dedup and loop back into the frontier. A metadata store, Redis for politeness state and the seen set, and a Kafka topic `pages.extracted` for downstream consumers complete the picture. Fetchers and parsers scale independently because everything is pull-based from queues.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · Why separate the frontier service from the fetcher service?</summary>

They have different scaling profiles. The frontier is I/O-bound (reading and writing URL queues, dedup checks) and wants high storage throughput. Fetchers are network-bound and want high concurrency with non-blocking I/O. Coupling them in one binary prevents scaling each independently.

</details>

### 🧭 The URL Frontier and Politeness

<details>
<summary><strong>Q8 · Senior</strong> · Why is a single FIFO queue the wrong frontier, and what replaces it?</summary>

URLs from one domain cluster together and get bulk-fetched, effectively DDoSing the host. Use two levels: **front queues** bucket URLs by priority (estimated PageRank, recency of last crawl, depth from seed, content quality), and **back queues** hold URLs for exactly one host, each drained at that domain's allowed rate. A router moves URLs from front to back and a scheduler respects crawl delay. Priority decides what to crawl next and the back queues decide when it is polite to do so.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Why must the frontier be durable, and what storage fits at 10B URLs?</summary>

At 10B URLs you cannot rebuild the frontier from scratch, so an in-memory frontier is a single point of failure that defeats fault tolerance. Keep it in a disk-backed queue or log such as Kafka, SQS or RocksDB. A URL leaves only after a successful fetch: in SQS you delete the message after the store, and an unacknowledged message comes back after its visibility timeout; in Kafka you commit the offset after the store. At about 1 TB, Redis-only is ruled out.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · How do you enforce politeness across many fetchers?</summary>

Default to 1 request per second per domain, overridden by `Crawl-Delay`. Track `next_fetch_time` per domain in Redis and re-queue early URLs with a delay instead of sleeping a thread. Treat `Retry-After` as authoritative and use exponential backoff with about plus or minus 20 percent jitter after 429 or 503. Most importantly, route every URL of a domain to the same fetcher shard with `hash(domain) % N`. Without that you need a distributed lock on the hot path. Also halve the rate for a domain with over 10 percent 5xx, and remove persistent 404 or 410 URLs.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · You route domains to fetcher shards with <code>hash(domain) % N</code>. What happens when you add shards?</summary>

Almost every domain changes owner, because changing N changes the result of the modulo for most keys. Each moved domain's politeness state (`next_fetch_time`, back queue, robots cache) is now on the wrong shard, and during the move two shards can hit the same host. Note that `hash % N` is not consistent hashing. Two fixes: use consistent hashing, so adding a shard moves only the domains on the slice it takes over, or hash domains into many fixed partitions (for example Kafka partitions) and move whole partitions between shards. Either way, hand politeness state over with the partition.

</details>

<details>
<summary><strong>Q12 · Mid</strong> · What do you do with robots.txt, including when it cannot be fetched?</summary>

Fetch it before any other request to a new domain, parse `Disallow`, `Allow`, `Crawl-Delay` and `Sitemap`, and cache the rules in Redis with a 24-hour TTL, the longest RFC 9309 recommends using a cached copy while the site is reachable. Check every URL against the rules and mark disallowed ones so they are not rediscovered. If the fetch returns 4xx, the file is unavailable and you may crawl the site. If it returns 5xx or times out, the file is unreachable and you must treat the whole site as disallowed, retrying later, and only after a long outage (the RFC's example is 30 days) may you treat it as unavailable or keep using a cached copy. Also honor `nofollow`, and use sitemaps as a shortcut into the frontier, since `lastmod` helps recrawl scheduling.

</details>

### 🧬 Deduplication

<details>
<summary><strong>Q13 · Senior</strong> · How do you deduplicate URLs at billions of entries?</summary>

Normalize first (lowercase scheme and host, sort query parameters, strip fragments and tracking parameters like `utm_source` and `fbclid`, resolve relative paths), then check a Bloom filter. An exact set of 1B URLs at 32 bytes needs about 32 GB, while a Bloom filter at 1 percent false positives needs about 1.2 GB. It has no false negatives, so a seen URL is never re-crawled, but at 1 percent about one new URL in a hundred is wrongly skipped, which is millions of pages at this scale. To recover them, do an exact lookup (DynamoDB) only when the filter says "maybe seen", so the exact store is hit rarely.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · How do you detect duplicate content, including near-duplicates?</summary>

Use two stages. A SHA-256 of the HTML is cheap and catches verbatim copies. **SimHash** gives a 64-bit fingerprint where similar documents have a small Hamming distance, and a distance of 3 or less marks a near-duplicate that is not re-indexed. This catches mobile versus desktop pages, paginated versions, session-ID variants and CDN mirrors that an exact hash misses. Only novel content reaches the text store.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · You have billions of stored SimHashes. How do you find any within 3 bits of a new one in milliseconds?</summary>

A hash table only finds exact matches, and probing every fingerprint within 3 bits of the new one takes 41,664 lookups for 64-bit fingerprints, which is far too many. The Google paper's trick uses the pigeonhole principle. Split the 64 bits into blocks: if two fingerprints differ in at most 3 bits, some blocks must match exactly. Keep a few copies of the fingerprint table, each permuted so a different set of blocks forms the leading bits, and sorted. For a query, find the exact matches on those leading bits in each table, then check the full Hamming distance on the small set of candidates. More tables means faster queries and more storage.

</details>

### 🕸️ Scale, Traps and Failure

<details>
<summary><strong>Q16 · Senior</strong> · What is a spider trap and how do you defend against it?</summary>

It is an infinitely expanding URL space, accidental (calendar `?month=next`) or malicious, that eats the crawl budget. Layer defenses: a max depth (typically 15 to 20), a per-domain URL cap (for example 1M per run) with an alert, URL normalization, discovery-rate monitoring (flag more than 10K new URLs per minute from one domain), and detection of repeated path segments such as `/a/b/a/b/`. Pure BFS is also avoided because it wastes budget on pagination and near-duplicates.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · A fetcher crashes mid-download. What do you lose?</summary>

Nothing, if the frontier follows ack-after-fetch semantics. The in-flight URL is unacked, so it redelivers after the visibility timeout and another fetcher retries it. Fetchers and parsers are stateless, with Redis and the metadata store as the only shared state. Writes to storage use deterministic paths such as `raw/{crawl_id}/{date}/{sha1(url)}.html.gz`, so a retry overwrites the same immutable object, and downstream dedup handles any repeat.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · Parsers slow down because the text store is slow. What happens and what do you watch?</summary>

Parser consumers lag and queue depth grows. Fetchers do not need to slow unless the frontier itself backs up. Be careful with autoscaling on queue depth here: when the bottleneck is the store, more parsers only add load to it, so cap parser concurrency to what the store can absorb and let the durable queue buffer the backlog. Watch the age of the oldest unprocessed message and the store's write latency, not just depth, to tell "we are producing fast" from "downstream is slow". When the store is healthy, parsers scale freely because they have no politeness constraints and no domain affinity.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · Why does DNS become a bottleneck, and how do you fix it?</summary>

At 23,000 pages per second an uncached crawler needs about 23,000 lookups per second, and the default OS stub resolver blocks a thread per lookup and keeps no shared cache. In order of increasing scale: a per-process cache honoring TTLs, an async resolver library such as `c-ares`, a local recursive resolver (Unbound or BIND) per fetcher host, multiple upstream providers for failover since public resolvers rate-limit crawlers, and pre-resolving domains in batch. Domains that fail after 3 retries are marked unreachable.

</details>

<details>
<summary><strong>Q20 · Mid</strong> · How would you lay out storage?</summary>

Raw HTML in S3 as gzip immutable objects (30 days in Standard, then Glacier). Text as Parquet partitioned by domain and crawl date for columnar scans. Metadata in DynamoDB with `url_hash` as the key and a GSI on `domain`. Redis Cluster with RedisBloom for the seen set and per-domain `next_fetch_time` and error counts. The frontier in Kafka partitioned by `hash(domain)`. Downstream consumers read the `pages.extracted` topic, fully decoupled from the crawl.

</details>

### 📖 Sources

- Allan Heydon and Marc Najork, [Mercator: A Scalable, Extensible Web Crawler](https://webpages.charlotte.edu/sakella/courses/cloud09/papers/Mercator.pdf). The per-host frontier subqueues, fingerprint-based URL-seen and content-seen tests, and the DNS bottleneck it measured and fixed.
- IETF, [RFC 9309: Robots Exclusion Protocol](https://www.rfc-editor.org/rfc/rfc9309.html). Group selection, most-specific-match rules, 4xx versus 5xx handling and the 24-hour cache limit.
- Gurmeet Singh Manku, Arvind Jain and Anish Das Sarma (Google), [Detecting Near-Duplicates for Web Crawling](https://static.googleusercontent.com/media/research.google.com/en//pubs/archive/33026.pdf). SimHash, k = 3 for 64-bit fingerprints, the 41,664-probe naive lookup and the permuted-table solution.
- HTTP Archive, [Web Almanac 2024: Page Weight](https://almanac.httparchive.org/en/2024/page-weight). Median total page weight versus median HTML size.
- AWS, [What is DNS?](https://aws.amazon.com/route53/what-is-dns/) and [Amazon SQS visibility timeout](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html). Recursive and authoritative resolvers, the root and TLD steps and resolver caching, and SQS's at-least-once delivery with messages that reappear when not deleted.

---

## 📚 Related Concepts

- [Sharding](../CoreConcepts/Sharding.md) — partitioning the frontier and fetcher fleets by domain so each shard owns a disjoint slice.
- [Consistent Hashing](../CoreConcepts/ConsistentHashing.md) — `hash(domain) % N` routing that gives domain affinity and keeps politeness state local.
- [Redis](../CoreConcepts/Redis.md) — the seen-set / Bloom filter, per-domain `next_fetch_time`, and 24h robots cache.
- [Caching](../CoreConcepts/Caching.md) — DNS and `robots.txt` caching with TTLs on the fetch hot path.
- [Networking](../CoreConcepts/Networking.md) — DNS resolution at 23K lookups/sec and the HTTP fetch layer.
- [Kafka](../SystemDesign/DeepDives/Kafka.md) — the durable, partitioned frontier and the `pages.extracted` downstream event stream.
- [Data Structures for Big Data](../SystemDesign/DeepDives/DataStructuresForBigData.md) — Bloom filters for URL dedup and SimHash for near-duplicate content.
- [DynamoDB](../SystemDesign/DeepDives/Dynamodb.md) — the Metadata DB (`url_hash` partition key, `domain` GSI) and exact-check fallback.
- [Web Crawler (HelloInterview breakdown)](../SystemDesign/ProblemBreakdowns/WebCrawler.md) — the source breakdown this doc expands on.
