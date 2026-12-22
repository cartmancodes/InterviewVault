# ⏰ Design Job Scheduler

> **Pattern**: Cron / Distributed Scheduler
> **Difficulty**: Medium

> **Summary**: A job scheduler accepts one-shot, recurring (cron/interval), and immediate jobs, then reliably fires each one near its trigger time and delivers it to a worker pool that survives duplicates. The CRUD surface is trivial; the engineering is the invariant that a job scheduled for `T` fires close to `T` even when leaders fail over, clocks drift, or tens of thousands of jobs come due in the same second. The mature design separates three concerns — storing the schedule, picking the due set on time (indexed lookahead → time-bucketed tables → in-memory heap), and delivering runs at-least-once with an idempotency key that handlers compose into effective exactly-once.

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

A job scheduler lets clients register work to run at a specific point in time (one-shot or recurring) and then reliably dispatches that work to a pool of executors when its trigger time arrives. The interesting engineering is not the CRUD surface that accepts the job definition; it is the invariant that a job scheduled for `T` actually fires near `T` even when servers die, leaders fail over, the clock drifts, or a million other jobs are due in the same second. A good design separates three concerns cleanly: storing the schedule, picking the "due" set at the right moment, and delivering those items to workers in a way that survives duplicates.

### Functional Requirements

**Core:**
- Register a job to run once at a specific future timestamp.
- Register a job to run on a recurring schedule (cron expression or interval).
- Register an immediate one-shot job that should execute as soon as possible.
- Query the status of a job (next run time, last run result, history of runs).
- List runs for a job with pagination, including success/failure outcome and execution duration.

**Out of scope (below the line):**
- Cancelling or rescheduling an in-flight job (treated as a separate admin flow if needed at all).
- Complex job DAGs with fan-out and fan-in dependencies (this is workflow orchestration, a different product).
- Sending rich notifications on completion (assumed to be implemented by the worker's own handler).

### Non-Functional Requirements

- **Timeliness.** A job scheduled for time `T` should begin executing within a tight bound of `T`, typically within two seconds under normal load.
- **At-least-once execution.** A successfully acknowledged job must run at least once. Losing a job is strictly worse than running it twice.
- **Idempotency surface.** Because the system is at-least-once, every run must carry an identifier that lets downstream handlers deduplicate.
- **Throughput.** Handle bursty fan-in around round-minute boundaries (e.g. tens of thousands of jobs fire at `HH:00:00`).
- **Scale target.** Roughly ten thousand dispatches per second sustained, with spikes an order of magnitude higher.
- **Durability over raw latency.** A lost schedule is a correctness bug; a slightly late fire is an SLO miss but tolerable.
- **Availability of the dispatcher.** There must be exactly one active dispatcher per shard at a time to avoid double-firing, but the system must never be stuck without one.

---

## 🧒 Layman's Explanation

Think of an office with a big **wall calendar** (the **Jobs DB**) and one **receptionist** (the **dispatcher**). Every second the receptionist looks only at the next 30 seconds of the calendar, writes a **numbered slip** for each task due (the **idempotency key**) and drops it in an **inbox tray** (the **work queue**). **Staff** (the **workers**) pick slips up and do the task. If two staff grab the same slip, the number shows it is a duplicate. A task that fails is retried after longer and longer waits, then goes to a **problem tray** (the **dead-letter queue**) for a human to look at.

```mermaid
flowchart LR
    A["Wall calendar<br/>(Jobs DB)"] --> B["Receptionist<br/>(dispatcher, one leader)"]
    B -->|"numbered slip"| C["Inbox tray<br/>(work queue)"]
    C --> D["Staff<br/>(workers)"]
    D -->|"retries used up"| E["Problem tray<br/>(dead-letter queue)"]

    style A fill:#EAF5FD
    style B fill:#DDF3EC
    style C fill:#FFF6C9
    style D fill:#EDE8FA
    style E fill:#FCE5EA
```

---

## 🔑 Core Entities

| Entity | Key Fields | Notes |
|---|---|---|
| **Job** | `jobId`, `ownerId`, `payload`, `schedule`, `nextRunAt`, `timezone`, `maxRetries`, `missedJobPolicy`, `status` | The durable definition of "what to run and when." A recurring job rewrites `nextRunAt` each time it completes a dispatch. `missedJobPolicy` is a per-job enum: `SKIP`, `BACKFILL_ALL`, or `BACKFILL_ONCE`. |
| **Schedule** | `type` (`once` / `cron` / `interval`), `cronExpr`, `intervalMs`, `startAfter`, `endBefore` | Derived, not stored separately; embedded inside the job row. Cron parsing happens when computing `nextRunAt` and must use a time-zone-aware library to handle DST transitions correctly. |
| **Run** | `runId`, `jobId`, `scheduledFor`, `dispatchedAt`, `startedAt`, `finishedAt`, `status`, `attempt`, `lastError`, `idempotencyKey`, `outputRef` | One row per attempt. `idempotencyKey` is typically `hash(jobId, scheduledFor)` so retries of the same scheduled firing share a key. `outputRef` is an object-storage key (e.g. S3 path) pointing to logs and result artifacts; not stored inline. |
| **Worker** | `workerId`, `heartbeatAt`, `capabilities[]`, `currentRunId` | Ephemeral; lives in a service registry (Redis, etcd, or the queue broker's consumer list). Heartbeat drives stale-worker detection. |

---

## 🔌 API Design

All endpoints live behind an authenticated gateway; `ownerId` is derived from the caller's identity, not the payload.

```
POST /v1/jobs
     body: {
       "payload": { "handler": "sendEmail", "args": {...} },
       "schedule": { "type": "cron", "expr": "0 9 * * *", "tz": "America/Los_Angeles" },
       "maxRetries": 5,
       "missedJobPolicy": "BACKFILL_ONCE",
       "idempotencyKey": "user-123-welcome"   // optional, for client-side dedup of creation
     }
     -> { "jobId": "job_abc", "nextRunAt": "2026-04-21T16:00:00Z" }

GET  /v1/jobs/{jobId}
     -> full job definition plus next run time and last run summary

GET  /v1/jobs/{jobId}/runs?cursor=<opaque>&limit=50
     -> paginated run history with outcome, duration, attempt number

DELETE /v1/jobs/{jobId}
     -> soft-delete; pauses further firings but preserves history
```

Design notes:
- `POST /jobs` is intentionally synchronous and cheap: it writes one row and returns. The hard work happens later, off the hot path.
- `idempotencyKey` on the create endpoint is for deduplicating the creation call itself, which is a different concern from per-run idempotency.
- A separate `POST /v1/jobs/{jobId}/trigger` can expose manual "run now" for operators, producing a `Run` whose `scheduledFor` is `now()`.

---

## 🏗️ High-Level Design

```mermaid
graph TB
    Client[Client]

    subgraph Services
        API[API Service<br/>parse schedule<br/>compute nextRunAt]
        DISP[Dispatcher<br/>leader-elected<br/>due-window poll]
        WP[Worker Pool<br/>stateless<br/>claim + execute]
    end

    subgraph Stores
        JOBS[(Jobs DB<br/>Postgres / Dynamo<br/>index on nextRunAt)]
        RUNS[(Runs DB<br/>append-only<br/>one row per attempt)]
        OBJ[(Object Storage<br/>S3 / GCS<br/>job output + logs)]
    end

    Q[[Work Queue<br/>Kafka / SQS]]
    HANDLER[User Handler]

    Client -->|POST /jobs| API
    API -->|write job row| JOBS
    DISP -->|reads due rows| JOBS
    DISP -->|write DISPATCHED run| RUNS
    DISP -->|publish message| Q
    Q --> WP
    WP -->|invoke| HANDLER
    WP -->|write SUCCEEDED / FAILED| RUNS
    WP -->|outputRef key| OBJ

    style JOBS fill:#EAF5FD
    style RUNS fill:#EAF5FD
    style OBJ fill:#EAF5FD
    style Q fill:#FFF6C9
    style DISP fill:#DDF3EC
```

Flow for a single firing:

1. Client calls `POST /jobs`. The API service parses the schedule, computes `nextRunAt` using a time-zone-aware library, and persists the job row.
2. The **Dispatcher** wakes on a short tick (typically every second) and queries the Jobs DB for rows whose `nextRunAt <= now() + lookaheadWindow`. It queries only a bounded near-future window — not the entire table — reducing the scan from O(total jobs) to O(jobs due in the next window).
3. For each due row the dispatcher creates a `Run` row in a `DISPATCHED` state with a stable `idempotencyKey = hash(jobId, scheduledFor)`, and publishes a message to the work queue.
4. If the job is recurring, the dispatcher recomputes the next `nextRunAt` in the same transaction that writes the run row. If the job is one-shot, the dispatcher marks it `COMPLETED_SCHEDULED`.
5. A worker consumes the queue message, claims the run (marks it `RUNNING`), executes the payload, and writes back either `SUCCEEDED` or `FAILED`. Failure paths feed into the retry logic.
6. Job output, logs, and result artifacts are written to object storage; only the S3 key (`outputRef`) is stored in the Runs DB row.

```mermaid
sequenceDiagram
    participant C as Client
    participant API as API Service
    participant J as Jobs DB
    participant D as Dispatcher
    participant Q as Work Queue
    participant W as Worker
    participant R as Runs DB
    participant O as Object Storage

    C->>API: POST /jobs
    API->>J: persist job row (nextRunAt)
    API-->>C: { jobId, nextRunAt }
    loop every ~1s tick
        D->>J: SELECT due rows (nextRunAt ≤ now + lookahead)
        J-->>D: due jobs
        D->>R: write Run (DISPATCHED, idempotencyKey)
        D->>J: recompute nextRunAt (recurring) / mark done (one-shot)
        D->>Q: publish run message
    end
    Q->>W: deliver run
    W->>R: CAS DISPATCHED -> RUNNING
    W->>W: execute payload
    W->>O: stream output, get outputRef
    W->>R: write SUCCEEDED / FAILED + outputRef
```

Why these components:
- **Separate dispatcher** so that the API service does not block on scheduling concerns and so that the "find due jobs" loop can be tuned independently.
- **Work queue** so that execution can scale horizontally and so that worker crashes redeliver the message instead of losing the run.
- **Runs as first-class rows** so that history, retry count, and idempotency are all persisted durably rather than living in queue state.
- **Object storage for output** so that large logs and artifacts do not bloat the metadata tables or slow the dispatcher's indexed queries.

---

## 🔬 Deep Dives

### 1. Timed Dispatch: Finding Due Jobs on Time

The core loop is deceptively simple: find all jobs whose `nextRunAt <= now()` and enqueue them. The problems show up under load.

**Naive poll with `SELECT * FROM jobs WHERE next_run_at <= now()`.** Works up to maybe a few thousand jobs. At scale the query becomes a full-table scan because `next_run_at` is constantly being rewritten, killing cache locality and inflating index churn. The scan cost is O(total jobs), not O(jobs due soon).

**Indexed poll with a near-future lookahead window.** Create a B-tree index on `next_run_at` and query only a bounded window ahead of wall-clock time:
```sql
SELECT job_id, next_run_at, schedule, payload_ref
  FROM jobs
 WHERE next_run_at <= now() + interval '30 seconds'
   AND status = 'ACTIVE'
 ORDER BY next_run_at ASC
 LIMIT 1000
 FOR UPDATE SKIP LOCKED;
```
The 30-second lookahead shrinks the scan from O(total jobs) to O(jobs due in the next 30 seconds) — typically orders of magnitude smaller. `FOR UPDATE SKIP LOCKED` lets multiple dispatcher workers within a shard cooperate without stepping on each other. Dispatch in batches rather than one job at a time to amortise the DB round-trip cost.

**Time-bucketed tables.** As the firing rate climbs, even the indexed poll touches rows across the whole timeline. Partitioning the jobs table by `nextRunAt` minute-bucket means each dispatcher tick only touches a tiny, recent partition. Old partitions are dropped cheaply via DDL, avoiding the slow-vacuum problem of deleting millions of rows.

**In-memory priority queue for hot windows.** For the highest-volume tier, the dispatcher pre-loads jobs due in the next few minutes into an in-process min-heap keyed on `nextRunAt`. Firing becomes a heap pop comparison against wall-clock time; the DB is only touched on bucket-load and run-write. This is the pattern most cron services at scale converge on. The tradeoff: the heap must be rebuilt on dispatcher restart, so bucket-load on failover must be fast — time-bucketed tables make this cheap.

**Clock discipline.** All dispatchers must run NTP/chrony with strict drift bounds. A dispatcher whose clock is five seconds slow will fire every job five seconds late across its entire shard; worse, a dispatcher five seconds fast will fire before the intended time, which some handlers treat as a correctness violation. Monitoring per-host clock skew is non-negotiable. At scale, a clock skew alert threshold of ±500ms is a reasonable starting point.

The four dispatch strategies form an evolution as firing rate climbs:

```mermaid
graph LR
    A["Naive poll<br/>SELECT WHERE nextRunAt ≤ now<br/>O(total jobs) full scan"]
    B["Indexed lookahead<br/>B-tree + 30s window<br/>FOR UPDATE SKIP LOCKED"]
    C["Time-bucketed tables<br/>partition by minute<br/>touch recent partition only"]
    D["In-memory heap<br/>min-heap on nextRunAt<br/>DB only on load + write"]

    A -->|"full-table scan"| B
    B -->|"scan spans timeline"| C
    C -->|"hot-window volume"| D

    style A fill:#FCE5EA
    style B fill:#FFF6C9
    style C fill:#FFF6C9
    style D fill:#DDF3EC
```

### 2. Leader Election for the Dispatcher

Multiple dispatcher instances pulling the same due-window will double-fire jobs unless they coordinate. The standard mitigations are leader election or partitioning.

**Single-leader model.** One dispatcher node holds a lease in a coordination service (ZooKeeper, etcd, or a Postgres advisory lock). Only the lease holder performs the due-query and enqueues runs. On lease loss the next candidate picks up within a tick or two. Simple and correct, but the single leader is a throughput ceiling. Lease TTLs are typically short (5–10 seconds) with aggressive heartbeating so that failover completes in seconds rather than minutes.

**Why a plain Redis lock is not enough.** A classic `SETNX` lease without fencing can admit a zombie leader: node A's lease expires under a GC pause, node B takes over and starts dispatching, but then node A resumes thinking it still holds the lease. Both nodes now dispatch the same jobs simultaneously. The fix is fencing tokens: each lock acquisition returns a monotonically increasing token, and every enqueue operation includes the token. The queue or downstream service rejects writes with stale tokens. etcd and ZooKeeper provide fencing tokens natively (revision numbers / zxid). With Redis you must implement Redlock plus an explicit token generation mechanism.

```mermaid
sequenceDiagram
    participant A as Dispatcher A
    participant L as Lock Service
    participant B as Dispatcher B
    participant Q as Work Queue

    A->>L: acquire lease (token=41)
    L-->>A: granted, token=41
    Note over A: GC pause — lease TTL expires
    B->>L: acquire lease (token=42)
    L-->>B: granted, token=42
    B->>Q: enqueue run (token=42)
    Q-->>B: accepted (42 is highest seen)
    Note over A: resumes, still thinks it holds lease
    A->>Q: enqueue run (token=41)
    Q-->>A: REJECTED (41 below 42, stale token)
```

**Sharded leaders.** Partition jobs by `hash(jobId) % N`. Each shard has its own lease, and leadership for different shards can live on different hosts. A six-shard layout can be served by three physical dispatchers, each holding two leases. Adding a dispatcher host means redistributing leases, not vertical scaling. This scales linearly until the coordination service itself becomes the bottleneck, which is usually well past a hundred shards.

**Failure behaviour.** On leader loss the system experiences a brief window — the duration of the lease TTL — during which no jobs in that shard are dispatched. Jobs scheduled for that window fire late by at most one TTL period. As long as dispatch latency stays within the timeliness SLO, the system has behaved correctly. Monitoring the "dispatch lag" metric (actual fire time minus scheduled fire time) per shard catches failover anomalies.

**Standby readiness.** The standby dispatcher should pre-connect to the DB and maintain an idle connection pool so that lease acquisition is the only step between standby and active. Cold-start delay (pool warmup, schema cache load) adds to failover latency and should be measured explicitly.

### 3. Idempotency Keys and Deduplication

Because the queue is at-least-once and workers can crash mid-run, the same `Run` can be delivered to two workers or executed twice on one worker. Making execution idempotent is the only principled answer.

**Scheduler-side idempotency key.** The dispatcher stamps every run with `idempotencyKey = hash(jobId, scheduledFor)`. Retries of a failed attempt for the same `scheduledFor` reuse the key. This key is the contract between the scheduler and downstream handlers. If individual retry attempts must be distinguishable, use `hash(jobId, scheduledFor, attempt)` instead — but note this weakens deduplication across attempts.

**Worker-side claim-before-execute.** Before running, the worker atomically flips the `Run` row from `DISPATCHED` to `RUNNING` with a compare-and-set (CAS) on the expected status and a `workerId` stamp. If the CAS fails, some other worker already owns it and this worker drops the message. This turns the queue's at-least-once into "at most one concurrently-executing worker per run," which is strictly weaker than exactly-once but sufficient for most handlers.

**Fencing tokens for exclusive execution.** When the job must run exclusively — no two workers simultaneously — a distributed lock alone is insufficient. A worker holding the lock can stall (GC pause, network partition), the lock expires, a second worker acquires the lock and begins, then the first worker resumes assuming it still holds the lock. The fencing token pattern solves this: the lock service returns a monotonically increasing token on each acquisition, and all side-effecting calls include the token. The downstream system rejects calls with a token lower than the highest seen. Workers that wake from a stall discover their token is stale before touching any external state.

**Handler-side dedup.** The handler itself should treat `idempotencyKey` as a primary key for side effects. A payment handler, for example, writes `(idempotencyKey, charge_id)` as a unique row, so a replay finds the existing row and returns its result rather than charging twice. The scheduler cannot enforce this; it can only supply the key. Providing an SDK helper that wraps the idempotency-key check is the practical way to drive adoption.

### 4. At-Least-Once vs Exactly-Once Execution

True exactly-once execution in a distributed system requires a distributed transaction between the job DB and the queue — expensive and often impractical. What schedulers can offer is a layered stack that composes into effective exactly-once for well-behaved handlers. Being explicit about this distinction is one of the highest-signal things a candidate can say.

**The fundamental problem.** The dispatcher marks a job `RUNNING` and then enqueues the worker task. If the dispatcher crashes between these two steps, the job is in one of two bad states: the mark succeeded but the enqueue did not (job is lost), or the enqueue succeeded but was re-queued on recovery while the job also ran before the crash (double execution). There is no atomic operation spanning the DB write and the queue publish without a distributed 2PC.

**Layer 1: At-least-once delivery.** The queue redelivers on worker crash. This is the non-negotiable floor; without it, jobs are silently lost. The transactional outbox pattern bridges the atomicity gap at the dispatcher: write the run row and an outbox message in the same DB transaction, then a relay asynchronously publishes to the queue and deletes the outbox row on acknowledgement. The DB becomes the source of truth; the queue is a delivery mechanism, not a durability store.

**Layer 2: Single-executor-at-a-time.** Via the CAS claim above, only one worker is in the `RUNNING` state for a given run at any moment. Duplicate deliveries see the status already taken and drop.

**Layer 3: Handler-side idempotent side effects.** The handler uses the idempotency key as a fencing device on whatever external system it touches (database row, payment API, outbound webhook). Two executions map to one externally visible effect.

**Layer 4: Transactional outbox at the worker.** When the handler must atomically record "job done" and "side effect happened" across two systems, use a transactional outbox: write both to the same DB in one transaction, then a separate relay publishes the side effect. Combined with layer 3 this gives effective exactly-once.

> 💡 **Exactly-once is composed, not provided.** In an interview, being explicit that exactly-once is a property of the composed system and not a primitive the scheduler provides is the important signal. "I give you at-least-once plus an idempotency key, and you compose that into exactly-once at the handler" is the honest answer. Attempting true exactly-once at the infrastructure layer requires distributed transactions that cost more in latency and complexity than the problem is worth.

### 5. Retries, Backoff, and Dead-Letter Handling

Failures are the default case, not the exception: transient network blips, downstream 5xx, worker OOMs, timeout overruns.

**Retry classification.** Not every failure should retry. The handler reports a terminal taxonomy:
- `RETRY_TRANSIENT` (network, 5xx) -> retry with backoff.
- `RETRY_RATE_LIMITED` (429) -> retry with longer backoff and jitter, respecting `Retry-After`.
- `FAIL_PERMANENT` (bad payload, auth error, handler does not exist) -> move directly to dead-letter without further retries.

**Exponential backoff with jitter.** `delay = min(base * 2^attempt, cap) + random(0, jitter)`. Jitter is essential to avoid thundering-herd retries from a fleet of workers that all failed at the same instant because of a downstream outage. Without jitter, the retry wave is as bad as the original load.

**Retry budget.** Each job carries a `maxRetries`. After exhausting retries the run is moved to a dead-letter store (a separate table or DLQ) with the full error trail. The job itself remains scheduled for its next `nextRunAt` if recurring; only the specific failed run is dead-lettered.

**Dead-letter queue triage.** The DLQ is read by an operator UI, not reprocessed automatically.

> ⚠️ **Automatic DLQ drain is a classic foot-gun.** A systemic downstream outage fills the DLQ, the drain policy retries everything at midnight, and the same outage happens again — amplified. Keep DLQ drain a human-triggered action.

**Poison-job protection.** A single job that consistently crashes the worker process can take out an entire worker fleet if the queue keeps redelivering it. Track per-run `attempt` count on the broker side and force-DLQ after `N` attempts even if the worker did not explicitly classify the failure. This broker-side protection is independent of the application-level `maxRetries` setting and acts as a safety net against unhandled panics.

The lifecycle of a single `Run` row, from dispatch through retries to terminal state:

```mermaid
stateDiagram-v2
    [*] --> DISPATCHED: dispatcher writes run
    DISPATCHED --> RUNNING: worker CAS claim
    RUNNING --> SUCCEEDED
    RUNNING --> FAILED
    FAILED --> DISPATCHED: retry (backoff+jitter, attempt under maxRetries)
    FAILED --> DEAD_LETTER: FAIL_PERMANENT or retries exhausted
    RUNNING --> DEAD_LETTER: broker force-DLQ after N redeliveries
    SUCCEEDED --> [*]
    DEAD_LETTER --> [*]
```

### 6. Time Zone and DST Correctness

Scheduling "every day at 2:00 AM" sounds simple until daylight saving time (DST) changes the wall-clock relationship to UTC. On the day clocks spring forward, 2:00 AM does not exist — the clock jumps from 1:59 AM to 3:00 AM, so the job never fires. On the day clocks fall back, 2:00 AM occurs twice — the job fires once, then the clock rewinds and the same wall-clock time occurs again, potentially firing a second time.

**Store and compute in UTC.** All `nextRunAt` timestamps in the DB are UTC. The cron expression and its associated time zone are stored in the job definition; `nextRunAt` is the UTC timestamp of the next intended firing. Recomputing `nextRunAt` after each dispatch requires converting from UTC to the job's local time zone, applying the cron rule, and converting back to UTC. This conversion step must use a time-zone-aware library (e.g., `pytz` / `zoneinfo` in Python, `java.time.ZoneId` in Java, `date-fns-tz` in JavaScript) that understands DST transitions and IANA time zone data.

**Handle the ambiguous and missing hours explicitly.** A good library raises or returns a sentinel on ambiguous times (fall-back) and missing times (spring-forward). The scheduler must have an explicit policy: for a missing time, advance to the next valid occurrence; for an ambiguous time, choose the first occurrence (pre-transition) or skip to the next cycle. Document the policy clearly; operators will ask.

**Keep IANA tz data fresh.** Governments change DST rules with short notice. The IANA time zone database is updated several times per year. Running stale tz data can cause systematic misfires for jobs in affected regions. Pin tz data versions and ship updates through your normal dependency management process.

### 7. Missed-Job Policy

If the scheduler is down for two hours and ten jobs were missed, what happens when it recovers? Without a defined policy, the answer is unpredictable: some implementations run all missed jobs immediately (potentially flooding workers), others silently skip them.

**Three canonical policies.** Make `missedJobPolicy` a first-class per-job configuration attribute:

| Policy | Behaviour on recovery | Best for |
|---|---|---|
| `SKIP` | Discard all missed firings; resume from the next scheduled time. | Cache refresh, metric rollup — jobs where only the current state matters. |
| `BACKFILL_ALL` | Enqueue one run for every missed firing immediately. | Audit logs, billing events — jobs where every occurrence must be recorded. |
| `BACKFILL_ONCE` | Enqueue exactly one run for the most recent missed firing. | Daily reports, ETL snapshots — jobs where missing a cycle is bad but running once is sufficient. |

**Stale-run detection.** When the dispatcher recovers, it scans for jobs whose `nextRunAt` is in the past. For each such job it checks the policy and acts accordingly. For `BACKFILL_ALL`, it computes all missed firing times between `nextRunAt` and `now()` and enqueues them. For `BACKFILL_ONCE`, it enqueues only the most recent. For `SKIP`, it advances `nextRunAt` to the next future occurrence without creating any runs.

**Cap backfill depth.** Even with `BACKFILL_ALL`, set a maximum backfill depth (e.g. 100 missed firings). A job that has been paused for a month should not enqueue thousands of runs on resume and overwhelm the worker pool.

### 8. Job Output Storage

Job metadata — schedule, status, `last_run_at`, `next_run_at` — is queried on every dispatcher tick. Job output — logs, result payloads, artifacts — can be gigabytes per run and is queried rarely (only during debugging or auditing). Mixing them in the same table has a predictable outcome: the metadata table bloats, index scans slow, and dispatcher performance degrades.

**Separate storage tiers.** Store job metadata in the scheduler's primary DB (Postgres or DynamoDB), optimised for small-row indexed reads. Store job output in object storage (S3, GCS) with a reference key (`outputRef`) in the `runs` table. The metadata row stays small and fast; the output is fetched on demand via a separate presigned URL or download endpoint.

**Retention policies are independent.** Job metadata may need to be retained for years for compliance. Job output can be deleted after 30 days without affecting scheduling correctness. Decoupling storage tiers makes it possible to apply different lifecycle rules. Object storage lifecycle policies (e.g. S3 lifecycle rules) handle output expiry automatically without touching the metadata DB.

**Streaming writes for large output.** Workers should stream output to object storage incrementally rather than buffering the full result in memory and writing at the end. For long-running jobs, streaming provides partial output visibility before completion and avoids OOM on large result sets.

---

## 📈 Scaling Journey: 0 to Infinity

```mermaid
graph LR
    S1["Stage 1<br/>0–100 jobs/day<br/>single process<br/>in-memory queue"]
    S2["Stage 2<br/>100–10K/day<br/>split services<br/>leader lock + outbox"]
    S3["Stage 3<br/>10K–1M/day<br/>sharded leases<br/>time-bucketed + Kafka"]
    S4["Stage 4<br/>1M–100M/day<br/>in-memory heap<br/>fair queuing"]
    S5["Stage 5<br/>100M+/day<br/>multi-region active-active<br/>per-tenant fleets"]

    S1 -->|"single process SPOF"| S2
    S2 -->|"one dispatcher = ceiling"| S3
    S3 -->|"DB chokes on top-of-hour fan-in"| S4
    S4 -->|"regional outage blast radius"| S5

    style S1 fill:#FCE5EA
    style S2 fill:#FFF6C9
    style S3 fill:#FFF6C9
    style S4 fill:#FFF6C9
    style S5 fill:#DDF3EC
```

### Stage 1: 0 to 100 Jobs/day (MVP)

**Goal:** Prove the scheduling model works end to end; optimise for simplicity and zero operational overhead.

**Architecture:**
- Single process running both the API and the dispatcher on one VM.
- Postgres holds `jobs` and `runs` tables.
- Dispatcher is a loop inside the API process that wakes every second and runs the indexed query.
- Workers are a thread pool inside the same process; the queue is an in-memory channel.
- Cron parsing is a library call; no time-zone cleverness beyond what the library ships.

**What you skip:** No leader election (there is one process). No external queue. No retries beyond in-process exponential backoff. No sharding. No metrics beyond logs.

**Failure mode that pushes to next stage:** The single process is a single point of failure. A routine deploy restarts it and any run that was mid-flight is lost. Worse, the dispatcher loop is sharing CPU with the API and, during even modest job bursts, the API latency spikes because the dispatcher is hogging threads. The single-node lifetime of the system dictates the durability of every scheduled job.

### Stage 2: 100 to 10K Jobs/day

**Goal:** Get the dispatcher off the API box, make execution survive crashes, introduce durable retries.

**Architecture changes:**
- Split into three services: API, Dispatcher, Worker fleet.
- Postgres stays as the primary store; add a read replica for `GET /runs` pagination.
- A **leader-elected dispatcher** uses a single Postgres advisory lock or a simple etcd lease. Only one instance is active; others stand by.
- Introduce an external **work queue** (SQS, Redis Streams, or RabbitMQ). The dispatcher writes run rows and publishes queue messages atomically via the outbox pattern.
- Workers claim runs with a status CAS before executing and handle retries with exponential backoff plus jitter.

**What you skip:** Sharding the dispatcher. Kafka. Time-bucket partitioning. Multi-region. In-memory priority queue hot path.

**Failure mode that pushes to next stage:** At the first real customer with recurring jobs firing every minute across tens of thousands of users, the dispatcher's due-query starts to sweep a growing table. The single active dispatcher becomes the throughput ceiling: it can only push so many enqueues per second through one DB connection and one broker publisher. Round-minute fan-in (`:00` second) produces visible dispatch lag that breaks the two-second timeliness SLO.

### Stage 3: 10K to 1M Jobs/day

**Goal:** Parallelise the dispatcher, shrink the due-query hot path, and move to a high-throughput work queue.

**Architecture changes:**
- **Shard jobs by `hash(jobId) % N`.** Each shard has its own dispatcher lease; shards are spread across dispatcher hosts. Adding a dispatcher host is adding leases, not scaling vertically.
- **Time-bucketed job tables.** Partition the `jobs` table by `nextRunAt` minute-bucket. Each dispatcher tick hits only the current bucket plus a small lookahead. Old buckets are pruned.
- **Migrate queue to Kafka or a partitioned SQS setup.** Kafka partitions align with job shards so that ordering-per-shard is cheap and consumer scaling is a matter of adding consumers per partition.
- **Runs DB becomes append-only.** A run is immutable once written; state transitions become new rows keyed by `(runId, version)`. This plays nicely with append-heavy stores like Cassandra or DynamoDB.
- **Observability is now a first-class concern.** Per-shard dispatch lag, per-handler failure rate, and DLQ depth are on dashboards, with alerts on sustained deviation.

**What you skip:** Multi-region. In-memory heap dispatcher. Per-tenant isolation. Elaborate fairness between tenants.

**Failure mode that pushes to next stage:** At the top of the hour a million jobs are due simultaneously. Even with sharding, each shard's dispatcher is issuing thousands of DB round-trips per second to read the due rows and write the run rows. The DB becomes the bottleneck; dispatch lag creeps above the SLO for the first few seconds of each minute. Separately, a single "noisy neighbour" tenant with a million-job recurring campaign dominates several shards and starves other tenants' jobs.

### Stage 4: 1M to 100M Jobs/day

**Goal:** Push hot-window dispatch off the DB entirely and isolate tenants so no one customer can monopolise a shard.

**Architecture changes:**
- **In-memory priority queue per shard.** Each dispatcher shard pre-loads jobs due in the next few minutes into an in-process min-heap. Firing becomes a heap-pop against wall-clock time with no DB read on the hot path. The DB is only touched on bucket-load (periodic) and run-write (batched). This is the pattern that converges industry-wide at this tier.
- **Hierarchical dispatchers.** A routing layer shards first by time bucket (coarse), then within each bucket by tenant or `jobId` hash. Marquee tenants get dedicated dispatcher shards; long-tail tenants share.
- **Per-tenant weighted fair queuing** on the work queue so that one runaway campaign cannot drain all worker capacity. Tokens are issued per tenant based on their configured quota. Low-priority jobs that have been waiting beyond a threshold receive an age-based priority boost to prevent indefinite starvation.
- **Idempotency keys become a system-wide contract.** Every run carries `hash(jobId, scheduledFor, attempt)` (or just `hash(jobId, scheduledFor)` if retries should collide). Handler SDKs ship with helpers that use this key for outbox-style dedup.
- **Regional worker pools** for locality; the dispatcher remains centralised per region with cross-region async replication of job definitions.
- **Poison-job protection** at the broker: force-DLQ after N redeliveries regardless of handler classification.

**What you skip:** Multi-region active-active dispatch. Custom time-series-aware storage engines. ML-based workload forecasting.

**Failure mode that pushes to next stage:** At this scale a regional outage during peak fan-in (commerce midnight batch, for instance) blacks out the scheduler for that region's customers for minutes. The hot in-memory heaps are rebuilt on failover, and the rebuild from the time-bucketed tables is itself expensive enough to delay dispatch. Meanwhile coordination services (etcd, ZooKeeper) start showing election-latency tails because the number of leases they juggle has grown into the thousands.

### Stage 5: 100M+ Jobs/day (Hyperscale)

**Goal:** Multi-region resilience, second-or-better timeliness even during regional failover, and per-tenant isolation strong enough that incident blast radius is bounded to a single customer.

**Architecture changes:**
- **Multi-region active-active dispatch.** Jobs are homed to a primary region based on tenant geography; a warm standby in a second region holds a replicated copy of the jobs table and can assume dispatch leadership within seconds if the primary fails. Runs are replicated asynchronously to a global store for history queries.
- **Per-tenant sharded dispatch for top customers.** A dedicated dispatcher fleet, queue, and worker pool per flagship tenant means their peak does not touch the shared path at all. Capacity is pre-provisioned from their published campaign schedule.
- **Tiered storage for runs.** Hot runs (last 30 days) in the primary KV store; warm in cheaper columnar storage; cold in object storage with a secondary index. At tens of billions of rows, tier management drives cost far more than it drives correctness.
- **Exactly-once-effectively via outbox at every layer.** The dispatcher's run-write-plus-enqueue is an outbox. The worker's side-effect-plus-status-update is an outbox. Handlers' SDKs encourage their own outboxes. At this scale, exactly-once is an ecosystem property, not a feature.
- **Capacity forecasting feeds pre-provisioning.** Known schedules (hourly, daily top-of-minute, scheduled campaigns) drive auto-scaling decisions minutes in advance rather than reactively after queue depth spikes.
- **Continuous chaos.** Dispatcher failover, broker partition loss, and coordination-service election storms are injected continuously in production so that the system's failure modes are the ones the team has already rehearsed.

**What you skip:** Nothing obvious is skipped; at this stage the work is operational maturity, cost management, and forecasting rather than new architectural primitives.

---

## 💡 Insider Tips and Tricks

### The Dispatcher Must Scan Only the Near-Future Window

A naive dispatcher that scans all jobs for "next run time in the past" does a full table scan every second. The fix: index jobs on `next_run_at`. Query only jobs where `next_run_at <= now() + 30s` (a small lookahead window). Dispatch in batches. This reduces the scan from O(total jobs) to O(jobs due in the next 30 seconds) — typically orders of magnitude smaller.

### Exactly-Once Execution Is Impossible Without Two-Phase Commit

The dispatcher marks a job "running" and enqueues the worker task. If the dispatcher crashes between these two steps, the job is either lost (enqueue didn't happen) or double-executed (the job was re-queued on recovery but also ran before the crash). True exactly-once requires a distributed transaction between the job DB and the queue — prohibitively expensive. The practical standard: at-least-once execution + idempotent job implementations. Job code must be safe to run twice.

### Leader Election Is Required for the Dispatcher

If you run two dispatcher instances without coordination, both will dispatch the same job simultaneously — double execution. Solution: use leader election (via ZooKeeper ephemeral nodes, etcd distributed lock, or Postgres advisory lock) so only one dispatcher is active at a time. The standby becomes leader within seconds of the primary failing. This trades simplicity for availability — accept the brief window during failover where no jobs are dispatched.

### Job Scheduling Must Handle Time Zone and DST Correctly

A job scheduled for "every day at 2:00 AM" in a US time zone will either run twice or not at all on the day daylight saving time changes (clocks spring forward past 2am or fall back through 2am). Store all schedules in UTC internally. Convert to local time only for display. When converting cron expressions to next-run timestamps, use a time zone-aware library (e.g., `pytz`, `java.time.ZoneId`) that correctly handles DST transitions.

### Missed Jobs from Downtime Need an Explicit Policy

If the scheduler is down for 2 hours and 10 scheduled jobs were missed, what happens when it comes back? Three policies: (1) skip all missed runs (backfill never); (2) run all missed runs immediately (backfill always); (3) run only the most recent missed run (backfill once). The right choice depends on job semantics — a "generate daily report" job should run once for yesterday; a "refresh cache" job should probably just run once now. Make the missed-job policy a per-job configuration attribute.

### Distributed Locks for Job Exclusivity Have Fencing Token Requirements

When a job must run exclusively (no two instances simultaneously), use a distributed lock. But naive distributed locks have a failure mode: the lock holder becomes slow (GC pause, network partition) and the lock expires, another instance acquires the lock and starts running, then the first instance "wakes up" thinking it still holds the lock and also runs — two simultaneous executions despite the lock. The fix: fencing tokens. Each lock acquisition returns a monotonically increasing token. Workers include the token in all side-effecting operations; the receiving service rejects requests with stale tokens.

### Job Priority Queues Require Starvation Prevention

A system with high-priority jobs flooding the queue will starve low-priority jobs indefinitely. Starvation prevention: age-based priority boost (a low-priority job that has been waiting for 1 hour gets promoted to medium priority). This is the same technique used in OS process schedulers. Without it, a single burst of high-priority jobs during a peak period can delay low-priority jobs for hours or days.

### Job Output Storage Must Be Separate from Job Metadata

Job metadata (schedule, status, last_run_at, next_run_at) belongs in the scheduler's DB — it's queried constantly by the dispatcher. Job output (results, logs, artifacts) can be large (GB per run) and is queried rarely (only when debugging). Storing output in the same DB bloats the metadata tables and slows dispatcher scans. Store output in object storage (S3) with a reference (S3 key) in the metadata table. Retention policy on job output is separate from retention on job metadata.

---

## 🎓 Expected Depth by Level

| Level | Breadth vs Depth | What a strong signal looks like |
|---|---|---|
| **Mid** | Breadth with a correct happy-path. | Names the jobs table, a dispatcher loop, a queue, a worker. Articulates why the queue is there (decoupling, retries). Understands at-least-once delivery and that the handler needs idempotency. Recognises that two dispatchers running naively will double-fire and proposes a lock, even if the locking story is hand-wavy. |
| **Senior** | Depth on dispatch and idempotency. | Picks a leader-election substrate (etcd/ZooKeeper) and can defend it over a naive Redis lock (fencing tokens). Shards by `hash(jobId)` and explains per-shard leases. Chooses an indexed-poll with a near-future lookahead window plus time-bucketed tables as the dispatcher strategy and can reason about the DB query under load. Draws the idempotency-key contract between scheduler and handler, and explains the CAS claim. Handles retries with exponential backoff plus jitter and names a DLQ. Knows that exactly-once is composed from at-least-once plus handler idempotency and says so explicitly. Names the missed-job policy problem and proposes at least two options. |
| **Staff** | Depth plus operability, cost, and failure-mode analysis. | Moves to in-memory priority queues per shard for hot-window dispatch and can defend the DB-as-cold-store pattern. Introduces hierarchical / per-tenant dispatch fleets and weighted fair queuing to solve noisy-neighbour problems, including age-based priority boost for starvation prevention. Treats the transactional outbox as a first-class pattern both at the dispatcher and at the handler. Reasons about clock skew and DST as correctness concerns, not operational ones — calls out the spring-forward/fall-back edge cases and advocates for a tz-aware library. Discusses the fencing token requirement for distributed locks and the zombie-leader failure mode. Explains why job output belongs in object storage rather than the metadata DB and ties it back to dispatcher scan performance. Connects missed-job policy to job semantics and makes it a per-job configuration attribute. Discusses multi-region active-active and what breaks during regional failover (hot-heap rebuild cost, coordination-service election tails). Connects capacity planning to known schedules (pre-provisioning ahead of top-of-minute fan-in). Talks about observability metrics that matter: per-shard dispatch lag, DLQ depth trend, per-handler success rate, coordination-service election latency. Surfaces the ecosystem nature of exactly-once and is clear about what the scheduler cannot guarantee on its own. |

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: The Building Blocks

<details>
<summary><strong>Q1 · Mid</strong> · How does a scheduler find the jobs due in the next few seconds without evaluating every cron expression on every tick?</summary>

It computes each job's next firing time once and stores it as `nextRunAt` in UTC, when the job is saved and again after every firing. A **B-tree index** on that column keeps rows sorted by time, so "due within the next 30 seconds" becomes a range scan that reads only the matching rows. For example, the API's `0 9 * * *` in `America/Los_Angeles` is stored as `nextRunAt = 2026-04-21T16:00:00Z`, which is 9:00 Pacific daylight time. The cost of a tick then grows with the jobs due soon, not with the total number of jobs.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · Explain at-most-once, at-least-once and exactly-once in terms of when a worker acknowledges its message.</summary>

- **At-most-once**: acknowledge first, then do the work. A crash in between loses the job.
- **At-least-once**: do the work, then acknowledge. A crash in between makes the job run again.
- **Exactly-once** would need the work and the acknowledgement to happen as one atomic step. A database and a queue cannot share one transaction without two-phase commit, so systems build it from at-least-once plus idempotent handlers.

A scheduler picks at-least-once, because a lost job is a correctness bug and a duplicate can be made harmless.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What is an idempotency key, and why is <code>hash(jobId, scheduledFor)</code> a good one for runs?</summary>

An **idempotency key** is an ID that travels with a request so the receiver can tell a repeat from new work. The handler stores the key with its side effect in the same transaction, for example a row with a unique constraint on `idempotencyKey` that also records the `charge_id`. A repeat finds the row and returns the earlier result instead of charging twice. `hash(jobId, scheduledFor)` is the same for every retry and redelivery of one firing, but different for the next firing, so tomorrow's run is never mistaken for a duplicate. Adding `attempt` to the hash would make each retry look like new work.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What is a lease, and why does the dispatcher's leader election use one?</summary>

A **lease** is a lock with an expiry that the holder must keep renewing. The active dispatcher holds a lease, typically 5 to 10 seconds, in a coordination service such as ZooKeeper or etcd. If it dies, it stops renewing and a standby takes over once the lease runs out. A lock without expiry would let a crashed leader block dispatch forever. The costs are a gap of up to one lease period with no dispatching, and the risk that a paused leader wakes up after its lease has passed and still acts, which fencing tokens address.

</details>

### 📐 Requirements and Data Model

<details>
<summary><strong>Q5 · Mid</strong> · What requirements and numbers do you pin down for a job scheduler?</summary>

Functional scope is one-shot, recurring (cron or interval) and immediate jobs, plus status and paginated run history. DAGs, cancelling in-flight jobs and rich notifications are out of scope. The non-functionals are **timeliness** (start within about two seconds of `T`), **at-least-once** execution (losing a job is worse than running it twice), idempotency support, bursty fan-in at round-minute boundaries, and roughly 10K dispatches per second sustained with spikes an order of magnitude higher. Durability beats raw latency: a lost schedule is a correctness bug, a slightly late fire is only an SLO miss.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · What are the core entities, and why is a Run its own row instead of a status on the Job?</summary>

The entities are **Job** (definition, `schedule`, `nextRunAt`, `timezone`, `maxRetries`, `missedJobPolicy`), **Run** (one row per attempt) and **Worker** (ephemeral, with a heartbeat). A Run holds `scheduledFor`, `status`, `attempt`, `idempotencyKey` and `outputRef`. Making runs first-class rows gives durable history, retry counts and idempotency that do not depend on queue state. It also lets a recurring job keep one Job row while accumulating many Run rows.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · Why does <code>POST /jobs</code> do so little work, and what is the <code>idempotencyKey</code> on it for?</summary>

It only parses the schedule, computes `nextRunAt` and writes one row, so creation stays cheap and the hard work happens later off the hot path in the dispatcher. The `idempotencyKey` on create deduplicates the creation call itself, for example when a client retries. That is a different concern from the per-run key `hash(jobId, scheduledFor)`, which protects downstream handlers from duplicate executions.

</details>

### ⏱️ Dispatch and Leadership

<details>
<summary><strong>Q8 · Senior</strong> · A naive <code>SELECT ... WHERE next_run_at &lt;= now()</code> poll stops working. How do you evolve the dispatch loop?</summary>

The naive scan costs O(total jobs), and `next_run_at` is constantly rewritten, which hurts the index. Step one is a B-tree index plus a bounded **lookahead window** (for example 30 seconds), batching with `FOR UPDATE SKIP LOCKED` so several dispatchers in a shard can cooperate: each skips rows another has already locked instead of waiting. Next, **time-bucketed tables** partitioned by minute so each tick touches only a small recent partition, and old partitions are dropped by DDL. At the top tier, pre-load the next few minutes into an in-process **min-heap** keyed on `nextRunAt`, touching the DB only on bucket load and run write. The trade-off is that the heap must be rebuilt on restart, so bucket loading on failover has to be fast.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Why does the dispatcher need a leader, and what goes wrong with a plain Redis <code>SETNX</code> lock?</summary>

Several dispatchers reading the same due window would double-fire jobs, so each shard has one lease holder. With plain `SETNX`, a leader can pause (GC), its lease expires, a second node takes over, and then the first resumes still believing it is leader, so two dispatchers fire the same jobs. The fix is **fencing tokens**: each acquisition returns a monotonically increasing token, every write carries it, and the receiver rejects a token lower than one it has already seen. ZooKeeper's zxid or znode version can serve as the token. The follow-up: the check must happen where the write lands, and queues such as SQS or Kafka do not check tokens. So fence the record of the dispatch, for example with a conditional write on the run row or a unique key on `(jobId, scheduledFor)` so a second insert for the same firing fails.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · How do you scale the dispatcher beyond one leader, and what happens during failover?</summary>

Partition jobs by `hash(jobId) % N` and give each shard its own lease, so leadership for different shards can sit on different hosts (six shards can run on three hosts with two leases each). This scales roughly linearly until the coordination service becomes the bottleneck, which is usually well past a hundred shards. On leader loss, jobs in that shard fire late by at most about one lease TTL (typically 5 to 10 seconds). Keep standbys pre-connected so lease acquisition is the only step, and watch a per-shard **dispatch lag** metric (actual minus scheduled fire time).

</details>

<details>
<summary><strong>Q11 · Staff</strong> · Why does clock skew matter, and what do you do about it?</summary>

A dispatcher whose clock is five seconds slow fires its whole shard five seconds late, and one that is five seconds fast fires jobs before their intended time, which some handlers treat as a correctness violation. All dispatchers run NTP or chrony with strict drift bounds, and you monitor per-host skew. A threshold of about plus or minus 500ms is a reasonable starting alert at scale. Skew also undermines time-based leases, since each host judges lease expiry by its own clock. That is one more reason fencing tokens, not timing alone, must stop two dispatchers firing the same jobs.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · Tens of thousands of jobs are due at exactly <code>HH:00:00</code>. How do you keep that spike from blowing the timeliness SLO?</summary>

Work ahead of the spike. Load the due rows into the in-memory heap minutes early, so firing is a heap pop rather than a burst of DB reads. Write run rows and publish in batches. Scale workers ahead of known schedules rather than after queue depth climbs. Also change the demand where you can: many jobs only need "hourly", not "at :00". AWS spreads its own periodic work by adding jitter to scheduled timers, using a fixed offset per host so a job always fires at the same point. Offer that as an option, and keep exact-second firing for jobs that truly need it.

</details>

### 🔁 Delivery Guarantees and Retries

<details>
<summary><strong>Q13 · Senior</strong> · Can you offer exactly-once execution? What do you promise instead?</summary>

Not as a primitive: it would need a distributed transaction across the job DB and the queue. The honest answer is **at-least-once plus an idempotency key, composed into effective exactly-once at the handler**. The layers are: queue redelivery on crash, a worker CAS claim (`DISPATCHED` to `RUNNING`) so only one worker runs a given run at a time, handler-side dedup using the key as a unique side-effect row, and a transactional outbox where the handler must record completion and a side effect together. Duplicate deliveries then see a live claim and drop. The claim needs an expiry, or a dead claimant strands the run.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · The dispatcher crashes between writing the run and publishing to the queue. How do you avoid losing or duplicating the job?</summary>

There is no atomic operation across the DB write and the queue publish. Use the **transactional outbox**: write the run row and an outbox message in one DB transaction, and have a relay publish to the queue and delete the outbox row on acknowledgement. The DB is the source of truth and the queue only a delivery mechanism, so a crash leaves a durable outbox row that gets published after recovery. The cost is possible duplicate publishes, which the idempotency key and the worker CAS claim absorb.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · A worker wins the CAS from <code>DISPATCHED</code> to <code>RUNNING</code>, then crashes. The queue redelivers the message. What happens?</summary>

With a bare status CAS, the run is lost. The second worker sees `RUNNING`, assumes someone else owns it and drops the message, while the real owner is dead. That breaks at-least-once. Make the claim a **lease**: the CAS also writes `workerId`, `attempt` and a `claimExpiresAt` longer than the job's timeout. Another worker may take over only when the claim has expired, bumping `attempt` in the same atomic update. Long jobs renew the claim as a heartbeat, and the final status write is conditional on the current `attempt`, so a slow first worker cannot overwrite its replacement's result.

</details>

<details>
<summary><strong>Q16 · Mid</strong> · Design the retry policy. What retries, how long to wait, and where do failures end up?</summary>

Classify failures: `RETRY_TRANSIENT` (network, 5xx) retries with backoff, `RETRY_RATE_LIMITED` (429) retries with a longer backoff that respects `Retry-After`, and `FAIL_PERMANENT` (bad payload, auth error) goes straight to dead-letter. Use `delay = min(base * 2^attempt, cap) + random(0, jitter)`. Jitter is essential so a fleet that failed together does not retry together. After `maxRetries` the run goes to a DLQ with its error trail, while a recurring job stays scheduled. Keep DLQ drain human-triggered, since an automatic drain can re-amplify the original outage.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · A single job crashes the worker process every time it runs. How do you stop it taking down the fleet?</summary>

That is a **poison job**: the queue keeps redelivering it and each delivery kills another worker. Count delivery attempts on the broker side and force it to the DLQ after `N` attempts even if the worker never classified the failure. This protection is independent of the application-level `maxRetries` and is a safety net against unhandled panics. Alert on DLQ growth so a human triages it.

</details>

### 🕰️ Time, Recovery and Scale

<details>
<summary><strong>Q18 · Senior</strong> · How do you handle time zones and DST for a job like "every day at 2:00 AM"?</summary>

On spring-forward, 2:00 AM does not exist so the job could be skipped. On fall-back, 2:00 AM occurs twice so it could fire twice. Store `nextRunAt` in UTC alongside the cron expression and time zone, and recompute it after each dispatch with a time-zone-aware library backed by IANA data. Define an explicit policy: for a missing time, advance to the next valid occurrence, and for an ambiguous time, take the first occurrence or skip to the next cycle. Keep tz data fresh, because governments change DST rules at short notice.

</details>

<details>
<summary><strong>Q19 · Mid</strong> · The scheduler was down for two hours and ten jobs were missed. What happens on recovery?</summary>

It depends on a per-job `missedJobPolicy`. `SKIP` discards missed firings, which suits cache refreshes. `BACKFILL_ALL` enqueues one run per missed firing, for audit or billing events. `BACKFILL_ONCE` runs only the most recent missed firing, for daily reports. On recovery the dispatcher scans for `nextRunAt` in the past and applies the policy. Cap backfill depth (for example 100 runs), so a job paused for a month does not flood the workers when resumed.

</details>

<details>
<summary><strong>Q20 · Senior</strong> · Why keep job output out of the Runs table?</summary>

Output can be gigabytes per run and is read rarely, while metadata is hit on every dispatcher tick. Mixing them bloats the table and slows the indexed dispatcher queries. So workers stream output to object storage and store only `outputRef` in the row. Retention is then independent: output can expire after 30 days under an object-storage lifecycle rule while metadata stays for years for compliance. Streaming also avoids holding a large result in worker memory.

</details>

<details>
<summary><strong>Q21 · Staff</strong> · How does the design change from a few thousand to 100M+ jobs a day, and what triggers each step?</summary>

The stages are: a single process, then a leader lock plus outbox, then sharded leases with time-bucketed tables and Kafka, then an in-memory heap with fair queuing, and finally multi-region active-active with per-tenant fleets. Each step is triggered by a concrete limit: a single-process SPOF, one dispatcher as the throughput ceiling, the DB choking on top-of-hour fan-in, then a regional outage's blast radius. Tie each step to the metric that shows it, such as per-shard dispatch lag, rather than building ahead of need.

</details>

### 📖 Sources

- Martin Kleppmann, [How to do distributed locking](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html). Covers leases, the paused-holder problem, fencing tokens checked by the storage side, and ZooKeeper's zxid as a token.
- PostgreSQL, [SELECT: the locking clause](https://www.postgresql.org/docs/current/sql-select.html). Covers `FOR UPDATE SKIP LOCKED` for several consumers working one table without blocking.
- Chris Richardson, microservices.io, [Pattern: Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html). Covers writing the message in the same database transaction and relaying it to the broker, instead of two-phase commit.
- AWS Builders' Library, [Timeouts, retries, and backoff with jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/). Covers retry amplification, jitter on retries, and jittering periodic jobs with a consistent per-host offset.
- AWS, [SQS standard queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues.html) and [Visibility timeout](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html). Covers at-least-once delivery with duplicates, and redelivery when a consumer does not delete a message in time.

---

## 📚 Related Concepts

- [Distributed Locking](../CoreConcepts/DistributedLocking.md) — leader-election leases, fencing tokens, and the zombie-leader failure mode that force single-active-dispatcher-per-shard.
- [Sharding](../CoreConcepts/Sharding.md) — partitioning jobs by `hash(jobId) % N` so each shard owns its own dispatcher lease.
- [Consistent Hashing](../CoreConcepts/ConsistentHashing.md) — distributing job shards and leases across dispatcher hosts.
- [Data Indexing](../CoreConcepts/DataIndexing.md) — the B-tree on `next_run_at` that turns the due-query from a full scan into a bounded lookahead.
- [Redis](../CoreConcepts/Redis.md) — lease/lock substrate, the worker registry, and the `SETNX` lock whose weaknesses motivate fencing.
- [PostgreSQL](../SystemDesign/DeepDives/Postgresql.md) — the jobs/runs store, `FOR UPDATE SKIP LOCKED` cooperative polling, and advisory-lock leader election.
- [Kafka](../SystemDesign/DeepDives/Kafka.md) — the durable work queue with partitions aligned to job shards.
- [ZooKeeper](../SystemDesign/DeepDives/Zookeeper.md) — coordination service providing native fencing tokens (zxid) for leader election.
- [Managing Long-Running Tasks](../SystemDesign/Patterns/ManagingLongRunningTasks.md) — the queue + worker-pool + retry pattern behind execution.
- [Dealing With Contention](../SystemDesign/Patterns/DealingWithContention.md) — CAS claims, locks, and single-writer coordination under racing dispatchers.
- [Handling Large Blobs](../SystemDesign/Patterns/HandlingLargeBlobs.md) — offloading job output/logs to object storage with a reference key.
- [Job Scheduler (HelloInterview breakdown)](../SystemDesign/ProblemBreakdowns/JobScheduler.md) — the source breakdown this doc expands on.
- [How Slack Put Kafka in Front of Its Redis Job Queue](../SystemDesign/IntheWild/HowSlackPutKafkaInFrontOfItsRedisJobQueue.md) — a real-world job-queue durability evolution.
