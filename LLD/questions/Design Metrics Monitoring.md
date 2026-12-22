# 📊 Design Metrics Monitoring System

> **Pattern**: Time-series / Telemetry
> **Difficulty**: Medium

> **Summary**: A metrics monitoring platform ingests append-heavy, timestamp-ordered telemetry from a fleet of hosts (~5M points/sec), stores it in a specialized time-series database, serves aggregation queries to dashboards, and evaluates alert rules that page on-call engineers. The hard parts are surviving the ingest firehose with a durable Kafka buffer and per-series sharding, squeezing petabytes into economically viable storage via delta-of-delta and Gorilla XOR compression plus tiered rollups, keeping alert latency under a minute off a hot-path head block, and taming cardinality explosions before they OOM the inverted index.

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

A metrics monitoring platform collects numeric telemetry (CPU, memory, request latency, error rates, custom business counters) from a fleet of services, stores it as time-series, exposes it through interactive dashboards, and evaluates alert rules so on-call engineers are paged when something breaks. Think Datadog, Prometheus + Grafana, or CloudWatch. The distinguishing property is that the workload is append-heavy, timestamp-ordered, and dominated by aggregation queries over ranges, which is very different from a typical OLTP service.

### Functional Requirements

**Must have:**
1. **Ingest metrics** from thousands to millions of hosts. Each data point has a metric name, a timestamp, a numeric value, and a set of labels (service, instance, region, endpoint, status_code, etc.).
2. **Query and visualize** metrics on dashboards with filtering by label, aggregation (sum, avg, p95, p99, rate), and arbitrary time ranges from last minute to last month.
3. **Define alert rules** with thresholds over time windows, e.g., "page on-call if p99 latency for service=checkout exceeds 500ms for 5 consecutive minutes."
4. **Deliver notifications** to Slack, email, and PagerDuty when an alert fires, with deduplication and silence support.

**Out of scope:**
- Log aggregation and full-text search (that is a logs product).
- Distributed tracing, spans, and flame graphs.
- Anomaly detection via machine learning.
- Synthetic monitoring (probing endpoints from external regions).

### Non-Functional Requirements

**Must have:**
1. **Ingest scale** - 5M data points per second, roughly 500K hosts each emitting 100 metrics every 10 seconds. At ~100 bytes per point that is ~500 MB/s raw, and with labels/overhead closer to 1 GB/s wire traffic.
2. **Query latency** - dashboards loading day-long and week-long ranges must return within a few seconds (p95 < 3s for common panels).
3. **Alert latency** - end-to-end time from metric emission to alert firing must be under 1 minute. Alerts usually evaluate over a sliding window, so some delay is inherent.
4. **High availability** - ingestion must not drop points during node failures or spikes; dashboards can tolerate eventual consistency, but alerting must be reliable.
5. **Retention** - raw points kept for ~15 days, downsampled rollups kept for 1-2 years. Storage for raw alone at 1 GB/s is ~1.3 PB over 15 days, so retention policy and compression matter a lot.
6. **Multi-tenancy and isolation** - a noisy tenant emitting millions of unique label combinations should not degrade others (the cardinality problem).

**Assumptions:**
- Write:read ratio is roughly 100:1 by volume - most points are never queried.
- Out-of-order and late-arriving points are possible (network glitches, agent restarts) and must not crash the pipeline.

---

## 🧒 Layman's Explanation

Think of the **monitor at an ICU bedside**. Sensors on each patient (the **agents**) send heart rate and blood pressure through a **mail slot** that holds readings when staff are busy (the **Kafka buffer**) to a **central nurses' station** (the **time-series database**), which keeps a compact log of every reading. A **chart on the wall** (the **dashboard**) shows trends, and **alarm rules** (the **alert evaluator**) ring a bell when a reading stays bad for a few minutes. Every reading carries **labels** such as the patient's ward. Add a label with a million different values, like a ticket number, and the station drowns in separate logs, which is **cardinality explosion**.

```mermaid
flowchart LR
    A["Bedside sensors<br/>(host agents)"] --> B["Mail slot buffer<br/>(Kafka)"]
    B --> C["Nurses' station log<br/>(time-series database)"]
    B --> D["Alarm rules<br/>(alert evaluator)"]
    C --> E["Wall chart<br/>(dashboard)"]
    D --> F["Pager to the on-call nurse<br/>(alert manager)"]

    style B fill:#FFF6C9
    style C fill:#EAF5FD
    style D fill:#DDF3EC
    style E fill:#EDE8FA
    style F fill:#FCE5EA
```

---

## 🔑 Core Entities

| Entity | Purpose | Typical Store |
|---|---|---|
| **Metric** | A single data point: `(name, labels, timestamp, value)`. Example: `http_request_duration_ms{service="api", endpoint="/login", region="us-east"} 123 @ 2026-04-20T10:00:00Z`. | TSDB (hot, in-memory head) |
| **Time-Series** | The full ordered sequence of points that share a single unique `(name + label set)` combination. Identified by a series ID derived by hashing the label set. All storage and query optimization is built around this primitive. | TSDB on-disk blocks |
| **Alert Rule** | A declarative condition: a query expression, a comparison threshold, a window, and a `for` duration before firing. Owned by a team, routed to a notification channel. | Relational DB (Postgres) |
| **Alert Instance** | A concrete firing of a rule, tied to a specific label set (e.g., the alert fired for `service=checkout`, not for `service=search`). Has state `pending -> firing -> resolved`. | Alert manager state store |
| **Dashboard** | A JSON spec of panels, each containing a query expression, a visualization type, and refresh config. | Metadata DB / object store |
| **Rollup / Aggregate** | Pre-computed lower-resolution series (e.g., 1-minute and 1-hour points) used for long-range queries. | TSDB with separate retention policy |

The `(metric_name + label_set)` uniqueness is load-bearing. The count of distinct such combinations is the **cardinality** of the system, and almost every scaling problem downstream reduces to controlling it.

---

## 🔌 API Design

The system has three surfaces: ingestion, query, and configuration.

**Ingestion (from agents on hosts):**
- `POST /v1/metrics` with a batch of points. Prometheus exposition format or Protobuf over HTTP/gRPC. Batches are the norm - a single agent sends hundreds of points per request to amortize overhead.
- Pull model alternative: the platform scrapes `GET /metrics` from each host at a fixed interval. Prometheus defaults to pull; Datadog/CloudWatch use push. Push scales better for serverless and ephemeral workloads; pull is easier to debug and self-healing on agent failure.

**Query (from dashboards and alert evaluators):**
- `GET /v1/query?expr=<promql>&time=<ts>` for instant queries.
- `GET /v1/query_range?expr=<promql>&start=<ts>&end=<ts>&step=<duration>` for time-series panels.
- The query expression is a PromQL-like language supporting selectors, aggregations, rate functions, and joins.

**Configuration (from the UI and Terraform):**
- `POST /v1/alert-rules` with `{ name, expr, for, threshold, severity, receivers }`.
- `GET /v1/alert-rules/{id}` and `PATCH` / `DELETE` for lifecycle.
- `POST /v1/dashboards`, `PUT /v1/dashboards/{id}`.
- `POST /v1/silences` to suppress alerts during known maintenance windows.

Ingestion endpoints are authenticated by per-tenant API keys; query and config endpoints by user sessions with RBAC on tenant and team scopes.

---

## 🏗️ High-Level Design

The system splits cleanly into four pipelines, each independently scalable:

**1. Ingestion path.** Host agents (Prometheus node_exporter, Datadog agent, or a custom sidecar) batch points and push to a load-balanced ingestion tier. The ingestion service validates, stamps a tenant ID, and writes to a durable buffer. The buffer exists for two reasons: it decouples write spikes from the TSDB, and it lets multiple downstream consumers (TSDB writer, stream aggregator, alert evaluator) read the same stream.

**2. Storage path.** A TSDB writer consumes from the buffer, builds in-memory chunks per series (typically 2-hour windows), compresses them, and flushes to disk. The write-heavy nature of the workload and the tight `(series_id + timestamp)` locality is why TSDBs use specialized on-disk formats with delta-of-delta timestamp encoding and Gorilla-style XOR value compression (10-20x better than general-purpose compression for typical metrics).

**3. Query path.** A query service parses the expression, resolves matching series via an inverted index on labels, fetches the relevant chunks, applies the aggregation, and returns the result. For long ranges it transparently routes to pre-aggregated rollups instead of raw data.

**4. Alerting path.** An alert evaluator periodically (every 10-30s) runs each rule as a query, tracks `pending` vs `firing` state per label set, applies the `for` duration, and hands firing alerts to an alert manager that handles grouping, deduplication, inhibition, silences, and delivery to Slack/PagerDuty/email.

```mermaid
graph TB
    AG[Host Agents<br/>push or pull]

    subgraph Ingest["Ingestion Path"]
        IS[Ingestion Service<br/>validate · tag tenant · batch]
        KAFKA[[Kafka Buffer<br/>partitioned by series_id]]
    end

    subgraph Storage["Storage Path"]
        TW[TSDB Writer<br/>chunk build + compress]
        HOT[(TSDB Shards<br/>hot · in-memory head)]
        COLD[(Object Store<br/>cold · S3 blocks)]
    end

    subgraph Rollup["Rollup Path"]
        SA[Stream Aggregator<br/>1-min / 1-hr rollups]
    end

    subgraph Alerting["Alerting Path"]
        AE[Alert Evaluator<br/>pending → firing]
        AM[Alert Manager<br/>group · dedup · route]
        OUT[Slack / PagerDuty / Email]
    end

    QS[Query Service]
    DASH[Dashboards<br/>Grafana]

    AG --> IS
    IS --> KAFKA
    KAFKA --> TW
    KAFKA --> SA
    KAFKA --> AE
    TW --> HOT
    HOT --> COLD
    SA --> HOT
    AE --> AM
    AM --> OUT
    DASH --> QS
    QS --> HOT
    QS --> COLD

    style KAFKA fill:#FFF6C9
    style HOT fill:#EAF5FD
    style COLD fill:#EAF5FD
    style SA fill:#FFF6C9
    style QS fill:#DDF3EC
    style AE fill:#DDF3EC
    style OUT fill:#EDE8FA
```

---

## 🔬 Deep Dives

### 1. Ingest pipeline at 5M points/sec

Naively pointing 500K agents at a single service blows up fast. Three mechanisms make this tractable:

**Batching at the agent.** An agent that emits 100 points every 10 seconds should send one request every 10 seconds, not 100 requests. Batching collapses network overhead by ~100x and is the cheapest optimization available. Agents should also use binary serialization (Protobuf) rather than the text-based Prometheus exposition format at this scale — text parsing is CPU-bound and adds measurable latency at the ingestion tier when millions of requests flow through per minute.

**Sharding by series, not by request.** The ingestion tier is stateless and load-balanced, but the TSDB writers behind it are stateful - each writer owns a subset of series. We hash `series_id = hash(metric_name + sorted_labels)` to a shard. This preserves locality: all points for the same series go to the same writer, which keeps chunk building efficient and avoids distributed writes per point. Consistent hashing with virtual nodes means re-sharding when adding writers redistributes only a fraction of series, not all of them.

**Durable buffering with Kafka.** Between ingestion and the TSDB writer we put a Kafka topic partitioned by series_id. This serves three roles: (a) absorbs write spikes when a deploy causes a thundering herd of new pods emitting metrics; (b) lets us restart or re-shard the TSDB without losing data, because Kafka retains 24+ hours of history; (c) enables multiple consumers - the stream aggregator and alert evaluator read the same topic without going through the TSDB.

**Handling late-arriving and out-of-order data.** Agents can restart, network partitions can delay points, and NTP drift can cause small timestamp skew. The TSDB head block must accept points up to a configurable out-of-order window (e.g., 10 minutes behind wall clock) without crashing. Points older than the window are either rejected with a counter increment (for observability) or written to a separate "backfill" path that skips the hot head block and directly writes to the appropriate sealed chunk. Silently dropping late arrivals corrupts rate calculations and alert evaluation.

The trade-off is latency: Kafka adds a few hundred milliseconds. For alerts with a 1-minute SLO that is fine. However, the Kafka consumer lag metric is itself a critical observable — if lag grows, alerts fire stale data.

```mermaid
sequenceDiagram
    participant AG as Host Agent
    participant IS as Ingestion Service
    participant K as Kafka by series_id
    participant TW as TSDB Writer
    participant SA as Stream Aggregator
    participant AE as Alert Evaluator

    AG->>IS: batch of 100 points (Protobuf)
    IS->>IS: validate + stamp tenant_id
    IS->>K: append, partition by series_id
    Note over K: retains 24h+ for replay
    K->>TW: consume (owns series shard)
    TW->>TW: build chunk, delta-of-delta + XOR
    K->>SA: consume same topic
    SA->>SA: fold into 1-min / 1-hr rollups
    K->>AE: consume same topic
    AE->>AE: evaluate rules on recent window
    Note over TW,AE: three independent consumers,<br/>one durable stream
```

> ⚠️ **Never silently drop late arrivals.** The head block must accept out-of-order points up to a configurable window (e.g. 10 minutes behind wall clock). Points older than the window are rejected *with a counter increment* or routed to a backfill path that writes directly to the sealed chunk. Silently dropping late data corrupts rate calculations and alert evaluation.

### 2. Time-series database internals

A TSDB is not a generic database, and understanding why matters for the interview.

**Write path.** Incoming points are appended to an in-memory "head block" organized as `series_id -> list of (timestamp, value)`. Timestamps are stored as delta-of-delta (the difference between consecutive deltas, usually 0 when the scrape interval is regular, compressing to a few bits each). Values use Gorilla XOR encoding, which exploits the fact that consecutive floats often differ only in the low bits. Together these give ~1.3 bytes per point in practice versus ~16 bytes raw — a 12x compression ratio that is the single most important factor in making petabyte-scale retention economical.

Every 2 hours the head block is sealed, compressed, and flushed to disk as an immutable chunk file. A write-ahead log persists points between flushes so nothing is lost on crash. Immutability is a key design choice: it means reads never block writes, and old chunks can be uploaded to object storage and deleted from local disk without coordination.

**Read path.** Queries typically filter by label selector first: `http_requests{service="api", status="500"}`. An inverted index maps each label-value pair to a posting list of series IDs. The query engine intersects posting lists (set intersection over sorted series ID lists) to get matching series, then fetches their chunks for the requested time range. For wide queries that match millions of series, the posting list intersection is the bottleneck — this is why controlling cardinality directly controls query latency.

**Chunk cache and read amplification.** For dashboards refreshing every 30 seconds, re-reading the same chunks from disk is wasteful. A chunk cache (Redis or in-process LRU) keyed by `(series_id, chunk_start)` avoids repeated disk reads for popular series. The cache hit rate is high for operational dashboards because everyone is looking at the same recent windows. For cold historical queries (a 6-month trend) the cache is cold and the query planner should route to rollups rather than raw chunks.

**Why not use Postgres or Cassandra?** Postgres row overhead (20+ bytes per row) dominates a 1-byte value. Cassandra works but its LSM model is optimized for arbitrary keys, not append-only time-ordered data, and it lacks the domain-specific compression. Choices in practice: Prometheus (single-node), Thanos or Cortex or Mimir (horizontal Prometheus), InfluxDB, VictoriaMetrics, TimescaleDB (Postgres extension), or ClickHouse (increasingly common for logs+metrics at extreme scale). Each represents different trade-offs on query flexibility, operational complexity, and cost per byte stored.

### 3. Downsampling, rollups, and retention

A dashboard showing "last 30 days of p99 latency" cannot read 30 days of 10-second-resolution raw points - that is 259K points per series, times thousands of series on a panel. The query would take minutes.

**Rollup tiers.** We pre-compute lower-resolution aggregates:
- Raw: 10s resolution, 15-day retention.
- 1-minute rollups: avg, min, max, count, p50, p95, p99. 90-day retention.
- 1-hour rollups: same functions. 2-year retention.

Rollups are built by a stream aggregator (Flink, Spark Streaming, or a custom consumer) reading the Kafka topic and writing back to dedicated TSDB tenants with longer retention. At query time, the query engine picks the coarsest tier that still satisfies the step size. The query planner logic: if `(end - start) / step > threshold`, use a coarser tier. This is transparent to the dashboard user but requires the planner to track which tiers exist and their retention windows.

```mermaid
graph LR
    RAW[(Raw<br/>10s resolution<br/>15-day retention)]
    M1[(1-min rollups<br/>avg·min·max·count<br/>p50·p95·p99<br/>90-day retention)]
    H1[(1-hour rollups<br/>same functions<br/>2-year retention)]

    RAW -->|stream aggregator| M1
    M1 -->|stream aggregator| H1

    QP{Query Planner<br/>range / step}
    QP -->|short range| RAW
    QP -->|days| M1
    QP -->|months| H1

    style RAW fill:#EAF5FD
    style M1 fill:#FFF6C9
    style H1 fill:#EDE8FA
    style QP fill:#DDF3EC
```

**The percentile trap.** You cannot average percentiles. If you want a p99 over a 1-hour window from 1-minute rollups, you cannot just take the average of 60 p99 values - it is mathematically wrong. The fix is to store **histograms** (t-digest or HDR) per window, not scalar percentiles, and merge histograms at query time. This is why Prometheus exposes `histogram_quantile()` over bucket counts rather than pre-aggregated percentiles. t-digest offers better accuracy at the tails with smaller memory footprint; HDR histogram offers exact accuracy within configurable precision. The choice depends on whether you need exact SLA compliance data (HDR) or operational approximations (t-digest).

**Retention as tiered storage.** Raw data lives on local SSD on TSDB nodes. Older chunks are uploaded to S3 as compressed blocks and deleted from local disk. Query service transparently reads from S3 for cold ranges, caching recent reads. Thanos and Cortex are built around exactly this pattern. The upload process must be idempotent — a crash mid-upload should not corrupt the block. Blocks are uploaded atomically using a staging prefix and renamed on completion; partial uploads are cleaned up by a background GC job.

**Downsampling is lossy by design.** A 3-second CPU spike that happened 45 days ago is invisible once the raw data ages out — only the 1-minute average survives. For operational purposes this is almost always acceptable. For SLA reporting and compliance, you may need to retain exact data for longer periods and must document this explicitly in the retention policy. Never let the rollup tier silently hide compliance data under "efficiency" concerns.

### 4. Alerting pipeline

Alerting has harder reliability requirements than dashboards because a missed page means an outage goes undetected.

**Evaluation.** A scheduler iterates over all alert rules every 10-30 seconds, executes each as a range query against the TSDB (or a dedicated recent-data cache), and compares the result to the threshold. The `for` duration means a rule transitions to `pending` on first breach and only fires after the condition holds for the full duration - this prevents flapping on transient spikes. Evaluation must read from the hot-path head block, not from a lagging replica or cold storage. A 10-second-old snapshot is fine for a 5-minute alert window; a 2-minute-old snapshot defeats the 1-minute alert latency SLO.

```mermaid
stateDiagram-v2
    [*] --> Inactive
    Inactive --> Pending: threshold breached
    Pending --> Firing: condition holds for<br/>the full duration
    Pending --> Inactive: breach clears<br/>(transient spike)
    Firing --> Resolved: condition clears
    Resolved --> [*]
    note right of Pending
        one instance per firing label set:
        (rule_id, label_set) → state
    end note
```

**Alerting on derivatives, not absolutes.** Static threshold alerts (`CPU > 90%`) generate false positives during expected traffic spikes and miss gradual degradation. Rate-of-change alerting — "CPU increased by 30% in 5 minutes" or "error rate doubled in 2 minutes" — captures unexpected changes regardless of baseline. Prometheus `rate()` and `increase()` functions, combined with `predict_linear()` for forecasting, enable proactive alerting without manually tuning thresholds for every service. This is a meaningful architectural discussion: it changes how the alert evaluator stores and queries recent data (it needs a short history window, not just the latest point).

**State per label set.** A single rule like `cpu > 80%` can fire independently for each host. The evaluator tracks `(rule_id, label_set) -> state` and emits one alert instance per firing label set. This state must be persisted durably — if the evaluator restarts, it should not re-fire resolved alerts or lose pending state. A lightweight key-value store (etcd, Redis with AOF) is sufficient for the state volume; the state record per alert instance is small (a few hundred bytes).

**Alert manager responsibilities.**
- **Grouping**: if 500 hosts fire at once, send one notification listing all of them, not 500 pages. This is the most important feature for preventing alert storms from overwhelming on-call engineers.
- **Deduplication**: if two evaluators fire the same alert (for HA), only page once.
- **Inhibition**: if "region down" is firing, suppress "host unreachable" alerts for that region. Inhibition rules are expressed as label matchers: suppress rule B when rule A with matching labels is firing.
- **Silences**: operators can mute alerts during planned maintenance. Silences match on label sets and have an expiry.
- **Routing**: match labels to receivers (`team=payments -> #payments-oncall`). Routing trees allow fine-grained control without hardcoding receivers in alert rule definitions.
- **Dead man's switches**: if a critical batch job stops emitting its heartbeat metric, fire an alert. This requires the alert evaluator to fire on absence of data, not just on threshold breach — a conceptually different evaluation mode.

**HA.** Run two independent evaluators on two independent TSDB replicas. They both evaluate and both send to the alert manager, which dedups. This tolerates loss of either side without missing pages. The deduplication key is the fingerprint of `(rule_id, label_set, firing_start_time)` — two evaluators independently computing the same firing produce the same fingerprint, which the alert manager collapses to a single notification.

```mermaid
sequenceDiagram
    participant R1 as TSDB Replica A
    participant E1 as Evaluator 1
    participant AM as Alert Manager
    participant E2 as Evaluator 2
    participant R2 as TSDB Replica B

    E1->>R1: evaluate rule (hot head block)
    E2->>R2: evaluate rule (hot head block)
    E1->>AM: fire fp(rule_id, label_set, firing_start)
    E2->>AM: fire fp(rule_id, label_set, firing_start)
    AM->>AM: dedup by fingerprint → one alert
    AM->>AM: group · inhibit · check silences
    AM->>AM: route by label match
    AM-->>E1: single notification to Slack/PagerDuty
```

**Why evaluation must not use stale data.** If alert evaluation reads from S3-tiered cold storage or hits a lagging replica, alerts fire late. Dedicated hot-path storage (the in-memory head block of the TSDB replica closest to the writer) is essential.

> ⚠️ **Anti-pattern: sharing the dashboard query path for alert evaluation.** Routing alert evaluation queries through the same query service used by dashboards means a slow dashboard query can starve alert evaluation of CPU — delaying pages during incidents, exactly when dashboards are most heavily used. Give alerting its own hot-path read path.

### 5. High cardinality

Cardinality is the number of distinct `(metric_name + label_set)` combinations. It governs memory (inverted index + head block series map), query cost (posting list intersection size), and disk layout (one chunk file per series per flush).

**How cardinality explodes.** A well-intentioned developer adds `user_id` as a label. Now a metric that was 10K series becomes 10M. Or `request_id`, which makes every request a new series, blowing up to billions. The math is multiplicative: 1,000 services × 100 endpoints × 5 status codes × 10 regions × 1,000 host instances = 5 billion unique series. A single Prometheus instance handles roughly 10M active series comfortably; beyond that the in-memory index causes OOMs. Once cardinality exceeds tens of millions per tenant, the index no longer fits in memory and queries time out.

**Why cardinality is hard to detect early.** In development, a service has 10 instances. In production it has 10,000. The cardinality explosion is invisible until the service scales. Labels that look bounded in staging (`pod_name` with 20 values) become unbounded in production (`pod_name` with 50,000 ephemeral Kubernetes pod names). The fix must be structural: cardinality quotas enforced at ingestion time, not discovered post-incident.

**Mitigations:**
- **Label allowlists and validation.** Reject at ingestion any label whose value space is unbounded (IDs, emails, URLs with query strings). Emit a dedicated metric tracking rejected labels so owners can see it. The ingestion service should return a 400 with an informative error message naming the offending label, not silently drop data.
- **Cardinality quotas per tenant.** Track live series count, refuse new series past a limit, and surface the offending metrics in a UI. A cardinality explorer showing "top 20 metrics by series count" and "fastest-growing series" is one of the most operationally useful features in a monitoring platform.
- **Histogram buckets instead of per-value series.** If someone wants "latency by user," they probably want a distribution, not a series per user. Push them toward histograms.
- **Sharding by tenant first, then by series.** A runaway tenant degrades only its own shard.
- **Aggregation at the agent.** For extremely high-cardinality counters, agents can pre-aggregate locally (e.g., count requests per endpoint, not per request) before emitting.
- **Adaptive cardinality detection.** At hyperscale, auto-detect metrics whose series count doubles in a rolling hour window, flag the offending label to the owning team, and either auto-drop or require explicit acknowledgment before ingestion resumes. Human review cannot keep up at millions of metrics.

> 💡 **The IDs-as-labels rule of thumb.** Anything that can take more than a few thousand distinct values should not be a label. It should be a log field (searchable) or a trace attribute (indexed differently), not a metric dimension. Exemplars are the bridge: attach a representative trace ID to a metric sample without making trace IDs a label dimension.

---

## 📈 Scaling Journey: 0 to Infinity

This section is my own view of how a metrics platform evolves under load. The numbers are rough rules of thumb, not hard limits, but they capture the architectural transitions you should be able to narrate in an interview.

```mermaid
graph LR
    S1["Stage 1<br/>0–10K DP/s<br/>Single Prometheus<br/>+ Grafana + Alertmanager"]
    S2["Stage 2<br/>10K–100K DP/s<br/>HA Prometheus pair<br/>+ Thanos/Cortex + S3"]
    S3["Stage 3<br/>100K–1M DP/s<br/>Kafka buffer + rollups<br/>+ multi-tenancy quotas"]
    S4["Stage 4<br/>1M–10M DP/s<br/>Tiered storage<br/>+ cardinality engineering"]
    S5["Stage 5<br/>10M+ DP/s<br/>Multi-region federation<br/>+ data residency"]

    S1 -->|"single node OOMs"| S2
    S2 -->|"shared path couples tenants"| S3
    S3 -->|"single region = blind spot"| S4
    S4 -->|"data residency + global users"| S5

    style S1 fill:#FCE5EA
    style S3 fill:#FFF6C9
    style S5 fill:#DDF3EC
```

### Stage 1: 0-10K Data Points/sec (MVP)

**Goal.** A single engineering team needs to see CPU, memory, and request rate on a handful of services and get paged when things break. Total scope: tens of services, a few hundred hosts.

**Architecture.** A single-node Prometheus server scraping targets every 15 seconds, Grafana pointed at it for dashboards, Alertmanager running alongside for notifications. All three on one VM with local SSD. Retention set to 15 days on 500 GB of disk. Nothing is replicated.

**What you skip.** No long-term storage, no remote write, no multi-tenancy, no HA. If the VM dies, you lose up to 15 days of metrics - acceptable for an early-stage product, and the metrics are for debugging live systems anyway.

**Failure mode.** The single Prometheus instance runs out of memory as the target count grows (Prometheus holds the index and head block in RAM, typically a few GB for 1M active series). When a deploy doubles the service count, Prometheus OOMs during the 2-hour head block flush, losing a window of data. Also, when you hit ~10K points/sec and need 30-day retention, local disk fills up.

### Stage 2: 10K-100K DP/sec

**Goal.** The company has grown to a few hundred engineers across a dozen services, wants dashboards for the last 3 months, and cannot tolerate losing Prometheus without losing visibility.

**Architecture.** Run two Prometheus instances scraping the same targets (HA pair) and configure **remote write** to push blocks to **Thanos** or **Cortex** backed by S3 for long-term storage. Grafana queries a Thanos Querier that fans out to both Prometheuses and to S3-backed historical data. Alertmanager runs as a clustered pair for HA notifications.

**What you skip.** No multi-tenancy yet - all teams share one Prometheus instance. No Kafka buffer - remote write is direct. No stream processing, no custom rollups beyond what Thanos compactor produces. Alert evaluation still runs inside Prometheus, not a separate service.

**Failure mode.** Remote write backpressure: when S3 or the Thanos receiver slows down, Prometheus' write-ahead log fills up and it eventually drops points. High-cardinality metrics from one team (someone added `user_id` as a label) cause the shared Prometheus to OOM, taking down monitoring for everyone. The single ingestion path becomes a coupling point.

### Stage 3: 100K-1M DP/sec

**Goal.** Hundreds of services, tens of thousands of hosts, multiple business units. Each team wants its own dashboards and alert rules with isolation. Ingestion spikes during deploys cannot drop data.

**Architecture.** Introduce a **Kafka buffer** between ingestion and storage. Host agents push to a load-balanced ingestion service which writes to Kafka, partitioned by `series_id`. A pool of TSDB writers (Cortex ingesters, or VictoriaMetrics vminsert, or custom consumers) shard by series and build chunks. A **stream aggregator** (Flink) consumes the same Kafka topic to produce 1-minute and 1-hour rollups, written to dedicated long-retention tenants. Query service reads from the TSDB and transparently routes long-range queries to rollups. Alert evaluation moves to a dedicated **rule evaluator** service that reads a hot-path cache of the last 15 minutes of metrics, not the full TSDB.

Multi-tenancy: every metric is tagged with `tenant_id` at ingestion, and all storage is partitioned so a noisy tenant cannot starve others. Per-tenant cardinality quotas are enforced at the ingestion service - reject new series once a tenant exceeds its limit, emit a visible "rejected_series" metric.

**What you skip.** Still single-region. Still a single global view - no federation. No tiered storage optimization yet, just raw + two rollup tiers.

**Failure mode.** Single-region failure takes down all monitoring including the ability to see that it is down. A rare but critical failure. Query latency for cross-tenant "overview" dashboards (show all services) gets painful as series counts cross 100M.

### Stage 4: 1M-10M DP/sec

**Goal.** The scale the problem statement specifies: 500K hosts, 5M points/sec, sub-second dashboard queries over weeks, sub-minute alert latency, PB-scale storage. Think late-stage Datadog or a large internal platform at AWS/Google/Meta.

**Architecture.** Tiered storage becomes explicit: recent data (last 24h) in memory on ingester nodes, last 15 days on local SSD in TSDB nodes, older data in S3/GCS with parquet-like column layout read by the query service on demand, with an aggressive chunk cache in front. Rollups are pre-computed eagerly and queries dispatched to the correct tier by a planner that inspects the step size and range.

Cardinality engineering is the dominant concern: **label value hashing**, **per-tenant series limits with enforcement at ingestion**, **metadata indexing in FoundationDB or a dedicated service** to keep the inverted index out of the hot ingester path. High-cardinality metrics are diverted to a separate "exemplars" path that samples rather than keeping every series.

Alert evaluation runs as its own horizontally-scaled service, sharded by rule groups, with two replicas evaluating independently and Alertmanager deduplicating. The rule evaluator reads from a hot-path store (ingester memory via gRPC) rather than hitting the query service, to keep alert latency below 30 seconds.

**What you skip.** Single global region still. Users in other regions tolerate higher dashboard latency. Compliance-driven data residency not yet addressed.

**Failure mode.** Regional outage still takes out the whole system. Global blast radius: a bad tenant, bad deploy, or bad query can still affect others despite per-tenant quotas, because Kafka and the query service are shared. Cross-ocean users see 200ms+ dashboard latency because query service is in one region.

### Stage 5: 10M+ DP/sec (Hyperscale)

**Goal.** Multi-region, multi-tenant, compliance-constrained. Global dashboards that aggregate across regions, local alerting that fires even during region partitions, regulated data that must stay in-region.

**Architecture.** Each region runs an independent, self-contained metrics stack: ingestion, Kafka, TSDB, rollups, alerting, Alertmanager. Alerts evaluate locally against local data so a region can page its on-call even if the global plane is down - this is critical because monitoring must work when everything else fails.

A **global federation layer** answers cross-region dashboard queries by fan-out-and-merge: send the query to each region's query service, each returns a pre-aggregated result at the requested step, the federator merges. Rollups are federated the same way - a "global p99" panel actually shows merged histograms from every region, not a separately computed global series.

Cold storage is per-region object store (S3 in each region) with a global catalog that knows where each block lives. Data residency is enforced because blocks never leave the region they were written in. For global users, a thin read-only replica of recent rollups is pushed to a central region for fast overview dashboards, while drill-down queries go back to the owning region.

High-cardinality handling is now adaptive: the system auto-detects cardinality explosions (a metric whose series count doubles in an hour), flags the offending label, and either auto-drops it with a warning or forces the team to acknowledge it before ingestion resumes. This is the only way to stay ahead of cardinality at this scale, because no human can review every new metric.

Every assumption from earlier stages gets audited: batching, compression, chunk sizes, index layouts, query planner heuristics. The gains are smaller per change but compound across 10M+ DP/sec.

---

## 💡 Insider Tips and Tricks

### Cardinality Is the Enemy of Time-Series Databases
A metric like `http_requests_total{service="api", endpoint="/users", status="200", region="us-east", host="ip-10-0-1-42"}` has high cardinality if `host` takes millions of values (one per container instance). High cardinality explodes the number of unique time series: 1,000 services × 100 endpoints × 5 status codes × 10 regions × 1,000 hosts = 5 billion unique series. Most TSDBs (Prometheus, Thanos) struggle beyond 10M active series. Production rule: never use unbounded values (request IDs, user IDs, raw hostnames) as metric labels.

### Pull-Based vs Push-Based Metrics Collection Have Different Failure Modes
Prometheus uses pull (it scrapes targets on a schedule). Push-based systems (Telegraf, statsd) have agents push metrics to a collector. Pull: the monitoring system knows exactly which targets exist; if a target is down, its absence is visible as a scrape failure. Push: the monitoring system only knows about targets that have sent data — silent targets are invisible until an alert fires. Pull is better for infrastructure monitoring (you know what should exist); push is better for ephemeral jobs (batch jobs exist briefly and can't be scraped).

### Metric Downsampling Is Lossy — Design for It Intentionally
High-resolution data (1-second samples) stored forever is prohibitively expensive. Downsampling aggregates: keep 1-second resolution for 2 hours, 1-minute resolution for 30 days, 1-hour resolution for 1 year. The loss: you can no longer see a 3-second spike that happened 2 months ago — only the 1-minute average. For most operational use cases, this is fine. But SLA reports and compliance data may require exact data retention. Design retention policies with explicit tradeoffs documented.

### Alerting on Rate-of-Change Is Better Than Alerting on Absolute Thresholds
Static threshold alerts (`CPU > 90%`) generate false positives during expected traffic spikes and miss gradual degradation. Alerting on derivatives: "CPU increased by 30% in 5 minutes" or "error rate doubled in 2 minutes" captures unexpected changes regardless of baseline. Prometheus `rate()` and `increase()` functions, combined with `predict_linear()` for forecasting, enable anomaly detection without manually tuning thresholds for every service.

### Alert Fatigue Kills On-Call Effectiveness
If an on-call engineer receives 50 pages per night, they start ignoring them — including real incidents. Alert quality over quantity: every alert must be actionable (there's a specific thing to do), symptomatic of a real problem (not a transient blip), and routed to the right person. Use alert grouping (one page for "10 services in the same cluster are down" instead of 10 separate pages), inhibition rules (suppress low-severity alerts while a high-severity alert is active), and dead man's switches (page if no heartbeat from critical jobs).

### Exemplars Link Metrics to Distributed Traces
A metric `http_latency_p99 = 2.3s` tells you something is slow. A distributed trace tells you exactly which service call caused the slowness. Exemplars are single representative trace IDs attached to metric samples — the trace that produced the worst latency in a given window. OpenMetrics supports exemplars natively. When investigating a p99 spike, click the exemplar to jump directly to the offending trace in Jaeger/Zipkin without guessing which trace to look at.

### Prometheus Is Not Horizontally Scalable by Default
A single Prometheus instance handles ~10M active time series and ~1M samples/second. Beyond that, you need a horizontally scalable solution: Thanos (federated Prometheus + object storage for long-term retention), Cortex/Mimir (Prometheus-compatible with sharded ingest), or Victoria Metrics (high-performance replacement). The scaling model: multiple Prometheus instances each scrape a subset of targets, a query layer federates queries across all instances, and long-term storage goes to object storage (S3/GCS) with compacted blocks.

### The Monitoring System Must Not Be Affected by What It Monitors
If your monitoring infrastructure runs on the same cluster as your application, a cluster-wide failure takes down both the application and the ability to observe the failure. Monitoring must run in a separate failure domain: separate cluster, separate cloud account, or a managed observability platform. The monitoring system's own health must be monitored by an independent third party (uptime monitors, cross-region health checks). "Monitor the monitor" is a real operational requirement.

---

## 🎓 Expected Depth by Level

| Level | Functional + NFRs | High-Level Design | Deep Dives | Scale |
|---|---|---|---|---|
| **Mid (L4)** | States requirements clearly, identifies ingest/query/alert as the three pipelines, catches the 1-minute alert SLO. | Draws ingestion -> storage -> query -> alert, names Prometheus or Datadog as reference, uses a TSDB without explaining why. | Discusses one deep dive (usually ingestion or storage) at a surface level. Mentions sharding without specifying the shard key. | Reasons about ~100K DP/sec; does not explicitly plan for multi-region or cardinality explosions. |
| **Senior (L5)** | Calls out cardinality as a first-class NFR, quantifies storage (1 GB/s raw -> PB over retention), distinguishes raw vs rollup retention. | Introduces Kafka as a buffer and justifies it (spikes, replay, multi-consumer). Shards by series_id and explains why. Separates hot and cold storage tiers. | Explains TSDB internals (delta-of-delta, Gorilla XOR, inverted index on labels). Discusses the percentile-of-percentiles trap and pushes for histograms. Describes alert HA via two evaluators + dedup. | Reasons about 1M-10M DP/sec, discusses rollup tiers and their retention policies, proposes per-tenant cardinality quotas. |
| **Staff (L6+)** | Treats monitoring as a tier-0 system whose availability must exceed the systems it monitors; calls out that local alerting must work during regional partitions. | Argues for or against pull vs push with real trade-offs; discusses exemplars for high-cardinality observability; separates hot-path (for alerts) from cold-path (for dashboards) storage. | Drives tiered storage with a query planner that picks the right tier per query step. Proposes adaptive cardinality detection and auto-dropping. Designs the federation layer and explains why global alerts are usually a bad idea. Debates t-digest vs HDR histograms for rollups. | Sketches multi-region federation, per-region data residency, global read-only replicas, and the failure semantics when regions partition. Discusses cost: compression ratios, storage tiering, and the unit economics of monitoring a fleet. |

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · How does a TSDB identify a time series, and which costs grow with cardinality?</summary>

A **series** is the ordered sequence of points sharing one unique `(metric name + label set)`, identified by a series ID derived by hashing the labels. So `cpu_usage{host="a"}` and `cpu_usage{host="b"}` are two series. **Cardinality** is the count of distinct such combinations. It governs memory (inverted index and head block), query cost (posting list intersection size) and disk layout (one chunk per series per flush), so nearly every scaling problem reduces to controlling it.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is the difference between a counter and a gauge, and why do you query a counter with <code>rate()</code>?</summary>

A **gauge** is a value that goes up and down, such as memory in use or queue depth, so you read it directly. A **counter** only increases, such as `http_requests_total`, and resets to zero when the process restarts. Its raw value means little, so you ask for its per-second rate over a window, for example `rate(http_requests_total[5m])`. `rate()` detects resets and adjusts for them, so a restart does not show up as a huge negative drop. Because the counter is cumulative, a lost sample costs resolution, not the requests it counted.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Why partition the Kafka topic by <code>series_id</code>, and what does that guarantee?</summary>

Kafka writes every record with the same key to the same partition, and a consumer reads each partition in the order it was written. Keying by `series_id` (a hash of the metric name and sorted labels) therefore keeps each series' points in order and on one consumer. One TSDB writer owns each series and appends to its chunk without coordinating with others. Parallelism comes from the number of partitions. The risks are a hot partition if a few series dominate, and remapped keys if the partition count changes.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · The TSDB keeps the newest points in an in-memory head block. What stops a crash from losing them?</summary>

A **write-ahead log** (WAL). Each incoming point is appended to a log file on disk as well as to memory, and after a crash the database replays the log to rebuild the head. Prometheus works this way: recent samples live in the in-memory head, the WAL protects them, and about every two hours the head is cut into an immutable block on disk. The costs are extra disk writes and a slower restart while the log replays. In this design, Kafka's retention is a second chance to replay anything not yet written.

</details>

### 📐 Requirements and Estimates

<details>
<summary><strong>Q5 · Mid</strong> · What scale and requirements do you establish for a metrics platform, and how do you size storage?</summary>

The ingest target is **5M data points per second**, from about 500K hosts each emitting 100 metrics every 10 seconds. At about 100 bytes per point that is roughly 500 MB/s raw, closer to 1 GB/s on the wire with labels. Raw retention is about 15 days, which at 1 GB/s is about 1.3 PB, with downsampled rollups kept for 1 to 2 years, so compression and retention policy dominate cost. After TSDB compression (about 1.3 bytes per point) the same 5M points per second is only about 6.5 MB/s, roughly 8.4 TB over 15 days, which is why compression is the first lever. Other targets: dashboards p95 under 3 seconds, alert latency under 1 minute from emission to firing, no dropped points during failures, and tenant isolation. Writes outnumber reads about 100 to 1 by volume, and late or out-of-order points must not crash the pipeline.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · Push or pull for collecting metrics?</summary>

Pull (Prometheus style) is easier to debug and self-healing on agent failure, since the platform scrapes `GET /metrics` at a fixed interval. Push (Datadog, CloudWatch style) scales better for serverless and ephemeral workloads that may not live long enough to be scraped. Prometheus is built to pull: its docs point short-lived batch jobs at a separate Pushgateway that the server scrapes, and recent versions can also accept pushed samples through opt-in remote-write and OTLP receivers. The failure modes differ: with pull a dead target shows up as a scrape failure, because the platform knows what should exist, while with push a silent host is invisible unless you alert on missing data. Either way, agents should **batch** (one request per interval, not one per point) and use Protobuf instead of text exposition format at this scale, because text parsing is CPU-bound at millions of requests.

</details>

### 📥 Ingest, Storage and Rollups

<details>
<summary><strong>Q7 · Senior</strong> · Walk through the ingest path at 5M points per second and justify each stage.</summary>

Agents batch to a stateless, load-balanced ingestion service that validates and stamps a tenant ID, then appends to **Kafka partitioned by `series_id`**. TSDB writers each own a subset of series, found by hashing `metric_name + sorted_labels`, which keeps all points for a series on one writer so chunk building stays efficient. Consistent hashing with virtual nodes means adding writers moves only a fraction of series. Kafka absorbs spikes such as deploy storms, allows restart or re-sharding without data loss (24+ hours retained), and feeds multiple consumers: TSDB writer, stream aggregator and alert evaluator. The trade-off is a few hundred milliseconds of latency, and **consumer lag** becomes a critical metric, since growing lag means alerts see stale data.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · Why a specialised TSDB instead of Postgres or Cassandra, and how does it compress?</summary>

Postgres row overhead (20+ bytes) dwarfs a small value, and Cassandra's LSM design targets arbitrary keys without time-series compression. A TSDB appends to an in-memory **head block** per series, stores timestamps as **delta-of-delta** (usually 0 for regular intervals, so a few bits) and values with Gorilla **XOR encoding**. That gives about 1.3 bytes per point versus about 16 raw, around 12x, which makes petabyte retention affordable. Every 2 hours the head is sealed into an immutable chunk, with a write-ahead log covering crashes. Immutability means reads never block writes, and old chunks can move to object storage without coordination.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · How does a query like <code>http_requests{service="api", status="500"}</code> execute, and what slows it down?</summary>

An **inverted index** maps each label-value pair to a posting list of series IDs. The engine intersects the sorted lists to find matching series, then fetches their chunks for the time range. For wide queries matching millions of series, the intersection is the bottleneck, so controlling cardinality directly controls query latency. A chunk cache keyed by `(series_id, chunk_start)` helps operational dashboards, which keep reading the same recent windows. Long historical queries should be routed to rollups instead.

</details>

<details>
<summary><strong>Q10 · Staff</strong> · An agent restarts and replays points from 20 minutes ago. What should the pipeline do?</summary>

The head block should accept out-of-order points within a configurable window (for example 10 minutes behind wall clock). Older points are either rejected with a **counter incremented** so the loss is observable, or sent to a backfill path that writes directly to the appropriate sealed chunk. Silently dropping them is the wrong answer because it corrupts rate calculations and alert evaluation. This is the trade-off between a simple, fast hot head and correctness for late data.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · How do you make a 30-day dashboard fast?</summary>

Thirty days of 10-second raw points is about 259K points per series, times thousands of series per panel. Instead, keep tiers: raw at 10s for 15 days, 1-minute rollups (avg, min, max, count, p50, p95, p99) for 90 days, and 1-hour rollups for 2 years. A stream aggregator builds them from the Kafka topic. The query planner picks the coarsest tier that satisfies the step, for example when `(end - start) / step` exceeds a threshold. The trade-off is that rollups are **lossy by design**: a 3-second CPU spike 45 days ago is gone, which is fine operationally but needs explicit retention rules for SLA or compliance data.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · Why can't you average p99 values from 1-minute rollups to get an hourly p99?</summary>

Percentiles are not additive: the average of 60 p99s is mathematically wrong for the hour's p99. Store **histograms** (t-digest or HDR) per window and merge them at query time, which is why Prometheus exposes `histogram_quantile()` over bucket counts. The same rule applies across hosts: a Prometheus summary computes quantiles inside each client, and the docs say those quantiles cannot be aggregated, while histogram buckets can be summed. t-digest has better tail accuracy with a smaller footprint and suits operational approximations. HDR histograms are exact within a configured precision and suit SLA compliance data.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · Raw data stays 15 days and rollups stay 2 years. Where does all of it live, and how do queries reach it?</summary>

Tier it. Recent blocks sit on local SSD on the TSDB nodes, and older immutable blocks are uploaded to object storage such as S3. Thanos's design doc puts object storage at about $0.02 per GB against about $0.17 for block storage. A query layer fans out to both tiers, merges the results and picks rollups for long ranges. Thanos is built this way: a sidecar uploads each Prometheus block, store nodes serve blocks from the bucket, and a compactor merges blocks and downsamples them. The costs are slower cold queries and the need for idempotent uploads, so a crash mid-upload never leaves a corrupt block.

</details>

### 🚨 Alerting

<details>
<summary><strong>Q14 · Senior</strong> · Design the alert evaluator. Where does it read from, and how does it avoid flapping?</summary>

Every 10 to 30 seconds it runs each rule as a query and compares against the threshold. The `for` duration moves a rule to `pending` on first breach and to `firing` only if the condition holds for the full duration, so transient spikes clear back to inactive. State is tracked per `(rule_id, label_set)` so one rule can fire per host, and it is persisted durably (etcd or Redis with AOF) so a restart neither re-fires resolved alerts nor loses pending ones. Evaluation reads the hot head block, not a lagging replica or cold storage: a 10-second-old snapshot is fine, but a 2-minute-old one breaks the 1-minute latency SLO.

</details>

<details>
<summary><strong>Q15 · Mid</strong> · 500 hosts fire the same alert at once. What should on-call see?</summary>

The alert manager **groups** them into one notification listing all hosts, which is the most important protection against alert storms. It also **deduplicates** alerts sent by redundant evaluators, applies **inhibition** (suppress host-unreachable alerts when a region-down alert is firing), honours **silences** for maintenance, and routes by labels (`team=payments` to its channel). Too many noisy pages cause alert fatigue, so these features matter as much as the evaluation itself.

</details>

<details>
<summary><strong>Q16 · Senior</strong> · Should high CPU on one database host page someone at night?</summary>

Usually not. Page on **symptoms** users feel, such as errors or slow responses, and keep causes such as CPU or disk usage for dashboards and lower-urgency tickets. Google's SRE book frames monitoring as two questions, what is broken (the symptom) and why (the cause), and warns that frequent pages get skimmed or ignored until a real one is missed. A CPU spike that hurts no user wakes someone for nothing, while a symptom alert also catches failures whose cause nobody predicted. Every page should need a human to act.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · How do you make alerting highly available, and what anti-pattern do you avoid?</summary>

Run two independent evaluators against two independent TSDB replicas. Both send to the alert manager, which deduplicates on the alert's identity (the rule and its label set), so losing either side does not miss a page. The two evaluators tick independently, so a key that also includes the firing start time only works if both derive the same start time. The anti-pattern is routing alert queries through the dashboard query service: a slow dashboard query can starve evaluation of CPU exactly during incidents, when dashboards are busiest. Alerting needs its own hot-path read path. Also support **dead man's switches**, which alert on absence of a heartbeat metric and are a different evaluation mode from threshold breach.

</details>

### 🧨 High Cardinality

<details>
<summary><strong>Q18 · Staff</strong> · A developer adds <code>user_id</code> as a label. What happens, and how do you stop it?</summary>

A 10K-series metric becomes 10M series, since cardinality multiplies across labels. The page's rule of thumb is that a single Prometheus handles roughly 10M active series, and beyond that the in-memory index causes OOMs and queries time out. The fix has to be **structural, at ingestion**: label allowlists and validation that reject unbounded values with a 400 naming the offending label, per-tenant series quotas with a cardinality explorer (top metrics by series count and fastest-growing series), agent-side pre-aggregation, histograms instead of per-value series, and sharding by tenant first so a runaway tenant hurts only its own shard. At hyperscale, auto-detect metrics whose series count doubles in a rolling hour. The rule of thumb is that anything with more than a few thousand distinct values belongs in logs or traces, and exemplars link a sample to a trace ID without making it a label.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · Your monitoring runs in the same cluster as the application, and the cluster fails. What goes wrong, and what do you change?</summary>

Both the application and your ability to observe the failure go down together. Run monitoring in a **separate failure domain** (a separate cluster or cloud account, or a managed observability platform), and have an independent third party watch the monitor's own health, for example uptime monitors or cross-region health checks. Inside the platform, Kafka buffering shields the TSDB from spikes, tenant sharding contains noisy neighbours, and alerting has dedicated hot-path reads plus redundant evaluators. Watch consumer lag and rejected or dropped-point counters too.

</details>

### 📖 Sources

- Prometheus, [Storage](https://prometheus.io/docs/prometheus/latest/storage/). The in-memory head, the write-ahead log and the two-hour blocks.
- Prometheus, [Metric types](https://prometheus.io/docs/concepts/metric_types/) and [Histograms and summaries](https://prometheus.io/docs/practices/histograms/). Counters versus gauges, and why histogram buckets aggregate while summary quantiles do not.
- Apache Kafka, [Introduction](https://kafka.apache.org/intro). Records with the same key go to the same partition and are read in the order written.
- Thanos, [Design](https://thanos.io/tip/thanos/design.md/). Uploading immutable blocks to object storage, compaction, downsampling and the storage cost comparison.
- Google SRE book, [Monitoring Distributed Systems](https://sre.google/sre-book/monitoring-distributed-systems/). Symptoms versus causes, and why noisy pages get ignored.

---

## 📚 Related Concepts

- [Sharding](../CoreConcepts/Sharding.md) — sharding TSDB writers by `series_id`, and tenant-first isolation so a noisy tenant degrades only its own shard.
- [Consistent Hashing](../CoreConcepts/ConsistentHashing.md) — hashing `series_id` to a writer shard with virtual nodes so re-sharding moves only a fraction of series.
- [Data Indexing](../CoreConcepts/DataIndexing.md) — the inverted index mapping label-value pairs to posting lists of series IDs, and why posting-list intersection is the query bottleneck.
- [Redis](../CoreConcepts/Redis.md) — the chunk cache keyed by `(series_id, chunk_start)` and the durable key-value store (Redis AOF) for alert-instance state.
- [Kafka](../SystemDesign/DeepDives/Kafka.md) — the durable buffer partitioned by `series_id` that absorbs spikes, enables replay, and fans out to TSDB writer, aggregator, and alert evaluator.
- [Flink](../SystemDesign/DeepDives/Flink.md) — the stream aggregator building 1-minute and 1-hour rollups off the same topic.
- [Time-Series Databases](../SystemDesign/DeepDives/TimeSeriesDatabases.md) — head blocks, delta-of-delta timestamps, Gorilla XOR value compression, and immutable on-disk chunks.
- [Scaling Writes](../SystemDesign/Patterns/ScalingWrites.md) — surviving the 5M-points/sec ingest firehose with batching, buffering, and per-series sharding.
- [Scaling Reads](../SystemDesign/Patterns/ScalingReads.md) — chunk caching and rollup routing that keep dashboard queries under a few seconds.
- [Metrics Monitoring (HelloInterview breakdown)](../SystemDesign/ProblemBreakdowns/MetricsMonitoring.md) — the source breakdown this doc expands on.
