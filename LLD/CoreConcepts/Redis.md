# 🔴 Redis

> **Core Concept**: Redis is an in-memory, single-threaded, data-structure server that powers caches, queues, leaderboards, rate limiters, distributed locks, and pub/sub fanout in nearly every modern backend. Understanding Redis means understanding *why* its design choices (single-threaded, RESP protocol, in-memory, optional persistence) make it both extraordinarily fast and operationally tricky.

## 📋 Table of Contents

- [Why Redis](#why-redis)
- [The Single-Threaded Event Loop](#the-single-threaded-event-loop)
- [Data Structures (and When to Use Each)](#data-structures-and-when-to-use-each)
- [Persistence: RDB, AOF, Hybrid](#persistence-rdb-aof-hybrid)
- [Replication and High Availability](#replication-and-high-availability)
- [Redis Cluster: Sharding and Slots](#redis-cluster-sharding-and-slots)
- [Atomicity Primitives: Transactions, WATCH, Lua](#atomicity-primitives-transactions-watch-lua)
- [Eviction Policies and Memory Management](#eviction-policies-and-memory-management)
- [Deep Dive 1: Stale-While-Revalidate (SWR) with Redis](#deep-dive-1-stale-while-revalidate-swr-with-redis)
- [Deep Dive 2: Pub/Sub — Mechanics, Pitfalls, and Streams](#deep-dive-2-pubsub--mechanics-pitfalls-and-streams)
- [Deep Dive 3: Version Increments and Cache Invalidation Patterns](#deep-dive-3-version-increments-and-cache-invalidation-patterns)
- [Common Production Patterns](#common-production-patterns)
- [Insider Tips and Tricks](#insider-tips-and-tricks)
- [Conclusion](#conclusion)

---

## 🎯 Why Redis

Redis is the default answer to "we need this fast" in most backend architectures. The core selling points are:

1. **In-memory storage** — every read and write is RAM-speed (microseconds, not milliseconds).
2. **Rich data structures** — not just key/value; lists, sets, sorted sets, hashes, streams, bitmaps, HyperLogLog, geospatial indexes — each with O(1) or O(log N) operations.
3. **Single-threaded execution** — no locks, no race conditions inside a single command.
4. **Atomic compound operations** — Lua scripts and transactions execute as one indivisible unit.
5. **Optional persistence** — durability when you want it (AOF), pure cache when you don't.
6. **Replication and clustering built in** — primary/replica with async replication, plus Redis Cluster for sharded multi-node deployments.

```mermaid
graph LR
    APP[App Server]
    R[(Redis<br/>In-Memory<br/>Single-Threaded)]
    DB[(Database<br/>Disk)]

    APP -->|GET key<br/>~0.5ms| R
    APP -->|Fallback<br/>~50ms| DB
    R -.->|persist| DB

    style R fill:#EAF5FD,stroke:#0E1A2B
    style DB fill:#FFFFFF,stroke:#4F5F79
```

### When NOT to use Redis

- **Large objects** (multi-MB values): Redis serializes payloads through a single thread; a single 50MB SET blocks all other clients for tens of milliseconds.
- **Strong durability with no data loss tolerance**: even AOF `everysec` can lose ~1 second of writes; for money-grade durability, use Postgres or a transactional log.
- **Complex queries**: no joins, no rich SQL — Redis is a key/value store with operations on each key, not a query engine.
- **Working set larger than RAM**: cost per GB of RAM dwarfs SSD; if your data does not fit in memory, use a tiered store.

---

## 🧒 Layman's Explanation

Picture a diner with one extremely fast cook working from a whiteboard on the wall. The whiteboard is **memory (RAM)**, so every order is read in an instant. Because there is only one cook (**single-threaded**), orders are handled one at a time, nobody fights over the fryer, and no locks are needed. The catch is that one 17-ingredient omelet (a **slow command** such as `KEYS *`) makes the whole line wait. Every so often the manager photographs the board (an **RDB snapshot**) and also keeps a logbook of every chalk mark (the **AOF**), so a wiped board can be rebuilt.

```mermaid
flowchart LR
    C["Customers<br/>(clients)"] --> Q["Order rail<br/>(command queue)"]
    Q --> K["One fast cook<br/>(single thread)"]
    K --> B["Whiteboard<br/>(in-memory data)"]
    B -->|"photo every so often"| P["Photo<br/>(RDB snapshot)"]
    B -->|"every chalk mark"| L["Logbook<br/>(AOF)"]

    style C fill:#FFFFFF
    style Q fill:#FFF6C9
    style K fill:#EAF5FD
    style B fill:#DDF3EC
    style P fill:#EDE8FA
    style L fill:#EDE8FA
```

---

## 🧵 The Single-Threaded Event Loop

The most important fact about Redis: **all command execution happens on a single thread**. Network I/O can be multi-threaded (since Redis 6 with `io-threads`), but command processing — the actual logic — is single-threaded.

```mermaid
graph TB
    subgraph "Redis Process"
        EL[Event Loop<br/>Single Thread]
        Q[Command Queue]
        EX[Executor]

        Q --> EL
        EL --> EX
        EX --> EL
    end

    C1[Client 1] -->|SET k1 v1| Q
    C2[Client 2] -->|GET k2| Q
    C3[Client 3] -->|LPUSH q1 v| Q

    style EL fill:#EAF5FD,stroke:#0E1A2B
    style EX fill:#DDF3EC,stroke:#176349
```

### Implications

| Implication | Why It Matters |
|---|---|
| **No locks needed inside a command** | `INCR` is atomic without coordination. So is `LPUSH`, `ZADD`, `HSET`. |
| **Slow commands block everyone** | `KEYS *` on a 10M-key DB freezes the server for seconds. Use `SCAN` instead. |
| **Lua scripts are atomic** | While a Lua script runs, no other command executes. Powerful, but a slow script blocks everything. |
| **CPU is the bottleneck, not concurrency** | Scaling Redis means scaling out (Cluster, replicas), not adding cores. |
| **One Redis ≈ 100K-200K ops/sec** | Modern hardware caps a single Redis instance around this range for typical workloads. |

### The Time Complexity Discipline

Every Redis command's docs list its time complexity. **Treat O(N) commands as production-hostile** for large N:

- ❌ `KEYS pattern` — O(N) scan over entire keyspace
- ❌ `SMEMBERS bigset` — O(N) where N can be millions
- ❌ `LRANGE key 0 -1` on a giant list
- ❌ `HGETALL bighash` — O(N) where N is field count
- ✅ `SCAN`, `SSCAN`, `HSCAN`, `ZSCAN` — incremental, cursor-based

---

## 🧱 Data Structures (and When to Use Each)

| Structure | Operations | Time | Use Cases |
|---|---|---|---|
| **String** | GET, SET, INCR, INCRBY, APPEND, GETSET | O(1) | Counters, JSON blobs, simple cache values, distributed locks |
| **List** | LPUSH, RPUSH, LPOP, BRPOP, LRANGE | O(1) push/pop | Queues (LPUSH/BRPOP for blocking consumer), recent-items feed |
| **Hash** | HSET, HGET, HGETALL, HINCRBY | O(1) | Object storage (`user:123` → {name, email, age}), partial updates |
| **Set** | SADD, SREM, SISMEMBER, SUNION, SINTER | O(1) for member ops, O(N) for set ops | Tags, unique visitors, friend lists, set algebra |
| **Sorted Set (ZSET)** | ZADD, ZRANGE, ZRANGEBYSCORE, ZRANK | O(log N) | Leaderboards, time-ordered queues, priority queues, rate limiting |
| **Stream** | XADD, XREAD, XGROUP, XACK | O(1) for appends, O(log N) for range | Event log, durable pub/sub with consumer groups, replacement for Pub/Sub |
| **Bitmap** | SETBIT, GETBIT, BITCOUNT, BITOP | O(1) bit ops | Daily active users (BITCOUNT after SETBIT per user), feature flags |
| **HyperLogLog** | PFADD, PFCOUNT | O(1) | Cardinality estimation (count unique IPs across billions of events with 12KB) |
| **Geo** | GEOADD, GEORADIUS, GEOSEARCH | O(log N) | Proximity search ("nearest 10 drivers within 5km") |

### Choosing the Right Structure

```mermaid
graph TD
    Q{What do you need?}

    Q -->|Counter| S1[String + INCR]
    Q -->|Queue| L1{Need durability?}
    Q -->|Object with fields| H1[Hash]
    Q -->|Membership check| S2[Set]
    Q -->|Top-N / ranked| Z1[Sorted Set]
    Q -->|Event stream| ST1[Stream]
    Q -->|Unique count| HL[HyperLogLog]
    Q -->|Location search| G1[Geo]

    L1 -->|Yes| ST1
    L1 -->|No / fast| L2[List + LPUSH/BRPOP]

    style Q fill:#FFF6C9,stroke:#85520B
    style ST1 fill:#DDF3EC,stroke:#176349
```

---

## 💾 Persistence: RDB, AOF, Hybrid

Redis is in-memory, but it can persist to disk. The choice of persistence mode is a durability/performance trade-off.

### RDB (Snapshots)

- Periodic point-in-time binary snapshots of the entire dataset.
- Triggered by `save` config (e.g., `save 900 1` = snapshot if ≥1 key changed in 900s) or manual `BGSAVE`.
- **Pros**: Compact, fast restart, low runtime cost (fork + copy-on-write writes the snapshot).
- **Cons**: Loses everything since the last snapshot on crash. Fork can momentarily double memory on heavy write workloads.

### AOF (Append-Only File)

- Every write command is appended to a log file.
- Sync policy controls durability:
  - `appendfsync always` — fsync every write (safest, slowest)
  - `appendfsync everysec` — fsync once per second (default; loses up to 1s on crash)
  - `appendfsync no` — let the OS decide (fastest, riskiest)
- AOF rewrites compact the log periodically.
- **Pros**: Strong durability with `everysec` or `always`.
- **Cons**: Larger files than RDB, slower startup (replay on boot).

### Hybrid Persistence (Modern Default)

Since Redis 4.0, AOF can begin with an RDB snapshot followed by AOF entries: best of both — fast restart from RDB, full durability from AOF tail.

```mermaid
graph LR
    M[Memory State] -->|periodic| RDB[RDB Snapshot]
    M -->|every write| AOF[AOF Log]
    AOF -->|rewrite| AOFC[Compact AOF<br/>RDB header + tail]

    style RDB fill:#FFFFFF,stroke:#4F5F79
    style AOF fill:#FFF6C9,stroke:#85520B
    style AOFC fill:#DDF3EC,stroke:#176349
```

**Production recommendation**: AOF `everysec` + periodic RDB for backup. Pure cache use cases can disable both.

---

## 🔁 Replication and High Availability

Redis supports asynchronous primary-replica replication out of the box.

```mermaid
graph TB
    P[(Primary<br/>Read/Write)]
    R1[(Replica 1<br/>Read)]
    R2[(Replica 2<br/>Read)]
    R3[(Replica 3<br/>Read)]

    P -->|async stream| R1
    P -->|async stream| R2
    P -->|async stream| R3

    style P fill:#EAF5FD,stroke:#0E1A2B
    style R1 fill:#FFFFFF,stroke:#4F5F79
    style R2 fill:#FFFFFF,stroke:#4F5F79
    style R3 fill:#FFFFFF,stroke:#4F5F79
```

### Failover with Sentinel

Redis Sentinel is a separate process group that monitors primary/replica health and orchestrates failover.

- Sentinels gossip and form a quorum.
- When the primary is unreachable to a quorum of sentinels, they elect a new primary from the replicas.
- Clients use a sentinel-aware client library that asks "who is primary?" on reconnect.

### Replication Caveats

- **Async replication = potential data loss on failover.** Writes acknowledged by the primary that hadn't replicated yet are lost when the replica is promoted.
- **`WAIT` command** can force the primary to wait for N replicas to ack — but it's still best-effort, not synchronous replication.
- **Replicas can serve stale reads.** This is usually fine for cache use cases but can violate read-your-writes.

---

## 🧩 Redis Cluster: Sharding and Slots

Cluster mode shards the keyspace across multiple primary nodes using a fixed 16,384-slot ring.

```
slot = CRC16(key) mod 16384
```

Each primary owns a range of slots. Clients compute the slot client-side and route the request directly to the owning node.

```mermaid
graph LR
    C[Client]
    C -->|slot 0-5460| N1[(Node 1<br/>Primary)]
    C -->|slot 5461-10922| N2[(Node 2<br/>Primary)]
    C -->|slot 10923-16383| N3[(Node 3<br/>Primary)]

    N1 -.replica.-> R1[(Replica 1)]
    N2 -.replica.-> R2[(Replica 2)]
    N3 -.replica.-> R3[(Replica 3)]

    style N1 fill:#EAF5FD,stroke:#0E1A2B
    style N2 fill:#EAF5FD,stroke:#0E1A2B
    style N3 fill:#EAF5FD,stroke:#0E1A2B
```

### Hash Tags

Multi-key commands (like `MGET k1 k2 k3` or Lua scripts referencing multiple keys) only work if all keys live on the same shard. **Hash tags** let you force colocation:

```
SET {user:123}:profile  ...
SET {user:123}:sessions ...
SET {user:123}:cart     ...
```

The substring inside `{...}` is what's hashed, so all three keys land on the same slot. Use this carefully — over-tagging defeats sharding.

### Resharding

Adding or removing nodes triggers slot migration. During migration, the client may receive an `ASK` redirect telling it to retry on the new owner. Cluster-aware clients handle this transparently.

---

## ⚛️ Atomicity Primitives: Transactions, WATCH, Lua

Redis offers three mechanisms for compound atomic operations, each with different trade-offs.

### MULTI / EXEC (Transactions)

Queues commands and runs them as one batch:

```
MULTI
INCR counter
LPUSH events "incremented"
EXEC
```

- Commands execute sequentially with no interleaving from other clients.
- **No rollback on logical failures** — Redis transactions are "all queued, all executed." If `INCR` fails because the key holds a string, the LPUSH still runs.
- Good for write-only batching, weak for read-modify-write logic.

### WATCH (Optimistic Locking / CAS)

`WATCH` marks one or more keys; if any are modified before `EXEC`, the transaction aborts.

```
WATCH balance
current = GET balance
if current >= amount:
    MULTI
    DECRBY balance amount
    EXEC   -- returns nil if balance was modified concurrently
else:
    UNWATCH
```

This is **optimistic concurrency**: retry on conflict, no locks held. Great for low-contention workloads, expensive under high contention (lots of retries).

### Lua Scripts (The Production Workhorse)

Lua scripts execute atomically — single-threaded Redis runs the entire script as one indivisible operation. This is the most powerful primitive Redis offers.

```lua
-- Atomic conditional decrement: only if balance >= amount
local current = tonumber(redis.call('GET', KEYS[1]))
if current >= tonumber(ARGV[1]) then
    return redis.call('DECRBY', KEYS[1], ARGV[1])
else
    return -1
end
```

Sent via `EVAL` (or `EVALSHA` after caching). Use Lua for:

- Atomic compare-and-set with arbitrary logic
- Multi-key atomic updates (rate limiters, distributed locks, bid arbitration)
- Avoiding round trips for compound operations

**Caveat**: A long-running Lua script blocks the entire server. Default `lua-time-limit` is 5 seconds; exceeding it returns `BUSY` to other clients but doesn't kill the script (only `SCRIPT KILL` does, and only if the script hasn't written yet).

---

## 🗑️ Eviction Policies and Memory Management

When `maxmemory` is hit, Redis must evict something to accept new writes. Eviction policy is set via `maxmemory-policy`.

| Policy | Behavior | Best For |
|---|---|---|
| `noeviction` | Reject writes with OOM error | Critical data, no overwrite acceptable |
| `allkeys-lru` | Evict approximate LRU across all keys | General-purpose cache |
| `allkeys-lfu` | Evict approximate LFU (least frequently used) | Skewed access patterns, long tails |
| `volatile-lru` | LRU among keys with TTL set | Mixed workload (some persistent, some cache) |
| `volatile-ttl` | Evict shortest remaining TTL first | Predictable expiry behavior |
| `allkeys-random` | Random eviction | Surprisingly OK under uniform workloads |

### Approximate, Not Exact, LRU

Redis does NOT maintain a global LRU list (would require a write on every access). Instead, on eviction it samples N keys (default 5, tunable via `maxmemory-samples`) and evicts the worst among them. Higher sample count → better accuracy → more CPU.

### TTL: Lazy + Active

- **Lazy expiration**: keys with expired TTL are deleted on next access.
- **Active expiration**: a background task samples 20 keys 10x/sec; if >25% are expired, it loops.

This means an expired key occupies memory until either is accessed or sampled.

---

## 🌊 Deep Dive 1: Stale-While-Revalidate (SWR) with Redis

**Stale-While-Revalidate (SWR)** is a caching pattern where the cache returns stale data immediately while asynchronously refreshing it in the background. It originates from HTTP `Cache-Control: stale-while-revalidate=N` and is the gold standard for low-latency, high-availability caching.

### The Problem SWR Solves

Standard cache-aside has a brutal failure mode under cache miss:

```mermaid
sequenceDiagram
    participant C as Client
    participant App as App Server
    participant R as Redis
    participant DB as Database

    C->>App: GET /product/123
    App->>R: GET product:123
    R-->>App: nil (expired)
    App->>DB: SELECT * FROM products WHERE id=123
    Note over DB: 200ms - SLOW
    DB-->>App: row
    App->>R: SET product:123 ...
    App-->>C: response (200ms+ latency)
```

When 1,000 clients miss simultaneously on the same expired key (the *thundering herd*), all 1,000 hit the database. SWR breaks this: stale data is served instantly while a single background refresh updates the cache.

### SWR with Redis: The Pattern

Store both the value and its freshness deadline. Treat the value as valid for `t_fresh`, stale-but-usable until `t_stale`, and dead after.

```
Key: product:123
Value: {
  "data": { ... product json ... },
  "fresh_until": 1735000000,   -- e.g., now + 60s
  "stale_until": 1735001800    -- e.g., now + 30min
}
```

```mermaid
graph LR
    T0["t=0<br/>Set"]
    T1["t=60s<br/>FRESH expires"]
    T2["t=1830s<br/>STALE expires"]
    T3["after 1830s<br/>Cache dead"]

    T0 -->|return cached| T1
    T1 -->|return stale + revalidate| T2
    T2 -->|cache miss<br/>fetch synchronously| T3

    style T0 fill:#DDF3EC,stroke:#176349
    style T1 fill:#FFF6C9,stroke:#85520B
    style T2 fill:#FFF6C9,stroke:#85520B
    style T3 fill:#FFFFFF,stroke:#4F5F79
```

### Implementation Sketch

```python
def get_with_swr(key, fetch_fn, fresh_ttl=60, stale_ttl=1800):
    raw = redis.get(key)
    now = time.time()

    if raw is None:
        # Cold miss — synchronous load with single-flight lock
        return load_with_single_flight(key, fetch_fn, fresh_ttl, stale_ttl)

    entry = json.loads(raw)

    if now < entry["fresh_until"]:
        # FRESH — return as is
        return entry["data"]

    if now < entry["stale_until"]:
        # STALE — return stale, trigger async refresh
        async_revalidate(key, fetch_fn, fresh_ttl, stale_ttl)
        return entry["data"]

    # DEAD — synchronous reload
    return load_with_single_flight(key, fetch_fn, fresh_ttl, stale_ttl)
```

### Critical Component: Single-Flight to Prevent Refresh Stampedes

If 1,000 requests trigger `async_revalidate` simultaneously, you get 1,000 background fetches. Use a Redis-based mutex per key:

```lua
-- Try to acquire revalidation lock; only one client wins
-- KEYS[1] = "lock:revalidate:product:123"
-- ARGV[1] = lock TTL (e.g., 30s)
return redis.call('SET', KEYS[1], '1', 'NX', 'PX', ARGV[1])
```

Only the lock-winner triggers the actual refresh. Others see stale data this round, fresh data next.

### Pub/Sub Notification: Push vs Pull Revalidation

The above is **pull-based SWR**: the next reader checks freshness and triggers refresh. There's also **push-based SWR** using Pub/Sub:

```mermaid
sequenceDiagram
    participant Writer
    participant DB
    participant R as Redis
    participant App1
    participant App2

    Writer->>DB: UPDATE product 123
    Writer->>R: PUBLISH cache.invalidate "product:123"
    R->>App1: message
    R->>App2: message
    App1->>App1: drop local L1 entry
    App2->>App2: drop local L1 entry
    App1->>R: GET product:123<br/>(triggers SWR refresh)
```

This combines:
1. **L1 (in-process) cache** for sub-millisecond reads
2. **L2 (Redis) cache** for shared state
3. **Pub/Sub invalidation** to notify L1 caches of L2 changes

Combined with SWR semantics on L2, you get a near-CDN-quality multi-tier cache.

### Why SWR Wins Over Plain TTL

| Scenario | Plain TTL | SWR |
|---|---|---|
| **Hot key expires** | Thundering herd to DB | Single background refresh |
| **DB momentarily slow** | All readers wait for DB | Readers see stale data, no impact |
| **DB temporarily down** | Cache misses fail | Stale data served until `stale_until` |
| **p99 latency under spike** | Spikes to DB latency | Stays at Redis latency |

**SWR trades a bounded staleness window (`stale_until - fresh_until`) for dramatically better availability and tail latency.** This is almost always the right trade-off for read-heavy workloads.

### Production Refinements

- **Probabilistic early expiration** (XFetch algorithm): trigger refresh probabilistically as freshness deadline approaches, smoothing the refresh load instead of bunching it.
- **Negative caching with shorter TTL**: cache "not found" results too, but with tighter freshness, to absorb 404 storms.
- **Per-tier circuit breaker**: if revalidation fails, extend `stale_until` automatically — preferable to surfacing the failure to users.

---

## 📡 Deep Dive 2: Pub/Sub — Mechanics, Pitfalls, and Streams

Redis Pub/Sub is the simplest possible messaging primitive: publishers send to channels, subscribers receive. It's blazingly fast and correspondingly limited.

### How Pub/Sub Works

```mermaid
graph LR
    P1[Publisher 1] -->|PUBLISH news hello| R[(Redis)]
    P2[Publisher 2] -->|PUBLISH news world| R

    R -->|hello, world| S1[Subscriber A<br/>SUBSCRIBE news]
    R -->|hello, world| S2[Subscriber B<br/>SUBSCRIBE news]
    R -->|hello, world| S3[Subscriber C<br/>SUBSCRIBE news]

    style R fill:#EAF5FD,stroke:#0E1A2B
```

- `PUBLISH channel msg` — pushes to all currently subscribed clients.
- `SUBSCRIBE channel [channel ...]` — receives messages until unsubscribed.
- `PSUBSCRIBE pattern` — pattern-matching subscribe (`news.*`).

### The Brutal Limitations

**1. Fire-and-forget. No durability.** If a subscriber is disconnected when a message is published, **the message is lost forever**. There's no replay, no offset, no consumer group.

**2. No backpressure.** A slow subscriber's outbound buffer grows. When it exceeds `client-output-buffer-limit pubsub`, the subscriber is forcibly disconnected — and then misses everything until reconnect.

**3. No ack, no delivery guarantee.** Redis tries best-effort delivery. Network blips drop messages.

**4. Pub/Sub bypasses cluster sharding.** In Redis Cluster, `PUBLISH` is broadcast to all nodes. Every publish is replicated cluster-wide. Adding nodes does NOT scale out pub/sub throughput. (Redis 7 added "sharded pub/sub" with `SPUBLISH`/`SSUBSCRIBE` to fix this.)

**5. Subscribers occupy a connection slot indefinitely.** A SUBSCRIBE'd client cannot issue normal commands. You need a separate connection for subscription vs request/reply.

### When Pub/Sub Is the Right Tool

✅ **Cache invalidation broadcasts** — losing one notification is acceptable; the next read fixes it.
✅ **Real-time UI updates** — chat presence, score updates, low-stakes notifications.
✅ **Inter-process signaling** — config reload notifications, shutdown signals.

### When You Need Streams Instead

❌ **Durable event delivery** — payments, audit logs, anything you cannot lose.
❌ **Consumer groups** — multiple workers competing for messages with at-least-once delivery.
❌ **Replay / offset semantics** — "process all events since ID X."

### Redis Streams: The Durable Pub/Sub Replacement

`XADD` / `XREAD` / `XGROUP` / `XACK` give you a Kafka-lite primitive inside Redis:

```
XADD mystream * type "order_placed" id "1234" amount "29.99"
   -> 1735000000-0   (auto-generated stream ID)

XGROUP CREATE mystream workers $ MKSTREAM
XREADGROUP GROUP workers worker-1 COUNT 10 BLOCK 5000 STREAMS mystream >

   -> [(stream_id, fields)...]

XACK mystream workers 1735000000-0
```

| Feature | Pub/Sub | Streams |
|---|---|---|
| Durability | None | Persistent (RDB+AOF) |
| Consumer groups | No | Yes (XGROUP) |
| At-least-once | No | Yes (XACK + Pending list) |
| Replay | No | Yes (XRANGE / XREAD with offset) |
| Memory cost | Zero (no buffer) | Linear in stream length |
| Use case | Best-effort signaling | Durable event log |

### The Pub/Sub + Polling Hybrid

A common production pattern: use Pub/Sub for low-latency wake-up + a durable store for actual data.

```mermaid
sequenceDiagram
    participant Producer
    participant Worker
    participant R as Redis
    participant DB

    Worker->>R: SUBSCRIBE work.ready
    Note over Worker: Idle, waiting

    Producer->>DB: INSERT INTO jobs
    Producer->>R: PUBLISH work.ready ""

    R-->>Worker: message
    Worker->>DB: SELECT * FROM jobs WHERE status='pending' LIMIT 10
    Worker->>DB: UPDATE jobs SET status='processing'
    Worker->>Worker: process
```

The pub/sub message is just a "tap on the shoulder." The actual job lives in the durable store. Lost pub/sub message? Worker eventually polls anyway, just with higher latency. Best of both worlds.

### Sharded Pub/Sub (Redis 7+)

`SPUBLISH` and `SSUBSCRIBE` route by hash slot like normal keys. This means:

- Adding cluster nodes scales out pub/sub throughput.
- A channel is owned by one shard — no cluster-wide broadcast.
- Subscribers must connect to the owning shard.

If you're starting fresh on Redis 7+ Cluster and need pub/sub at scale, use sharded pub/sub.

---

## 🔢 Deep Dive 3: Version Increments and Cache Invalidation Patterns

Cache invalidation is famously hard. Version increments are a clean, race-free pattern that sidesteps most of the headaches.

### The Naive Approach (and Why It Fails)

```python
# WRONG: race condition between DB write and cache delete
db.update(product_id=123, name="New Name")
redis.delete(f"product:{123}")
```

**Race scenario:**
1. App A reads `product:123` from cache → sees old value, starts processing.
2. App B updates DB and `DELETE`s the cache key.
3. App A finishes its read-modify-write, calls `SET product:123` with the *old* value.
4. Cache is now stale forever (or until next TTL).

This is the classic **read-fills-stale-after-delete** race. It's subtle and you can ship it for years before noticing.

### The Version Key Pattern

Instead of mutating the cache key directly, use a version namespace:

```
product:123:v3   -> { ...current data... }
product:123:ver  -> 3
```

Read:
```
ver = GET product:123:ver
data = GET product:123:v{ver}
```

Invalidate:
```
INCR product:123:ver
```

After invalidation, all readers compute a new key and miss the cache, falling back to the source of truth. The old `product:123:v3` entry is orphaned and will be evicted by LRU/TTL.

```mermaid
sequenceDiagram
    participant App
    participant R as Redis
    participant DB

    Note over App,DB: Before update
    App->>R: GET product:123:ver
    R-->>App: 3
    App->>R: GET product:123:v3
    R-->>App: cached data

    Note over DB: UPDATE happens
    DB->>R: INCR product:123:ver
    R-->>DB: 4

    Note over App,DB: After update — next read
    App->>R: GET product:123:ver
    R-->>App: 4
    App->>R: GET product:123:v4
    R-->>App: nil (cache miss)
    App->>DB: SELECT * FROM products WHERE id=123
    DB-->>App: fresh row
    App->>R: SET product:123:v4 ...
```

### Why This Works

- **No race window.** The version increment atomically invalidates the cache. Any read after the increment sees `v4` and either finds fresh data or misses cleanly.
- **Atomic via `INCR`.** Single-threaded Redis guarantees increment is race-free.
- **Old versioned keys age out.** They're not deleted explicitly; LRU and TTL clean them up over time.
- **Cheap.** A single `INCR` per write, regardless of the cached value's size.

### Variant 1: Versioned Hash Tags for Cluster

In Redis Cluster, `GET product:123:ver` and `GET product:123:v3` could land on different shards. Force colocation with a hash tag:

```
{product:123}:ver
{product:123}:v3
```

Now both keys hash to the same slot, allowing batched reads (`MGET`) and atomic Lua scripts.

### Variant 2: Embedded Version (Single Round Trip)

Two GETs per read is wasteful. Embed the version in the value and do a single GET:

```
{product:123}:cache  -> { "ver": 3, "data": { ... } }
{product:123}:ver    -> 3
```

Read:
```python
# Single round trip, optimistic
cached = redis.get("{product:123}:cache")
expected_ver = redis.get("{product:123}:ver")

if cached and json.loads(cached)["ver"] == int(expected_ver):
    return json.loads(cached)["data"]
# Else: cache miss, refetch
```

Or pipeline both GETs to make it one network round trip.

### Variant 3: Atomic Compare-and-Set with Lua

To safely SET only if version matches (avoiding writing stale data after a concurrent update):

```lua
-- KEYS[1] = cache key, KEYS[2] = version key
-- ARGV[1] = expected version, ARGV[2] = new value, ARGV[3] = ttl
local current_ver = redis.call('GET', KEYS[2])
if current_ver == ARGV[1] then
    redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
    return 1
else
    return 0
end
```

App calls this after computing fresh data:
1. Read `ver = N`.
2. Fetch from DB.
3. CAS-set cache: only commit if `ver` is still `N`.
4. If `ver` advanced to `N+1` mid-fetch, our data is stale and we don't write it.

This eliminates the "stale write after invalidation" race entirely.

### Variant 4: Pub/Sub-Driven Multi-Tier Invalidation

For multi-tier caches (L1 in-process + L2 Redis), the version pattern combined with pub/sub propagation gives near-instant cross-process invalidation:

```mermaid
sequenceDiagram
    participant Writer
    participant DB
    participant R as Redis
    participant App1
    participant App2

    Writer->>DB: UPDATE product 123
    Writer->>R: INCR {product:123}:ver
    Writer->>R: PUBLISH cache.bump {product:123}
    R->>App1: bump message
    R->>App2: bump message
    App1->>App1: drop L1 entry for product:123
    App2->>App2: drop L1 entry for product:123
    Note over App1: Next read goes to L2, sees new ver, refetches
```

The pub/sub message tells L1 caches to drop their entry. The Redis version key is the durable source of truth — even if pub/sub drops the message, the next L1 miss will read the current version from Redis and behave correctly.

### Variant 5: Bulk Invalidation via Tag Versions

For "invalidate all caches for category X" semantics:

```
category:electronics:ver  -> 7

product:123:cache_key = hash("product:123" + ":" + ver_for_each_tag(...))
```

Bumping the category version invalidates all products tagged with it in one operation. This is how Rails' Russian-doll caching and Fastly's surrogate keys work under the hood.

### Comparison: When to Use Each Invalidation Strategy

| Strategy | Race-Safe? | Complexity | Best For |
|---|---|---|---|
| **TTL only** | Eventually (bounded by TTL) | Trivial | Low-update-rate data, tolerable staleness |
| **DELETE on write** | NO (race window) | Low | Don't use this; it has subtle bugs |
| **Version increment** | Yes | Medium | High-update-rate data, no staleness tolerance |
| **CAS via Lua** | Yes | Higher | Concurrent writers competing for the cache |
| **CDC-based invalidation** | Yes | Highest | Multi-system invalidation, source-of-truth tail |

**Default to version increments for any cache that gets invalidated programmatically.** TTL-only is fine for low-stakes data; version increments are the correct primitive for everything else.

---

## 🛠️ Common Production Patterns

### Distributed Lock (Redlock-lite)

```lua
-- Acquire: SET lock:resource <random_token> NX PX 30000
-- Release (atomic check-and-delete):
if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
else
    return 0
end
```

Always use a random token; never `DEL` blindly (you might delete someone else's lock after expiry).

### Rate Limiter (Token Bucket via Lua)

```lua
-- KEYS[1] = bucket key, ARGV[1] = capacity, ARGV[2] = refill rate, ARGV[3] = now
local bucket = redis.call('HMGET', KEYS[1], 'tokens', 'updated')
local tokens = tonumber(bucket[1]) or tonumber(ARGV[1])
local updated = tonumber(bucket[2]) or tonumber(ARGV[3])
local elapsed = tonumber(ARGV[3]) - updated
local refill = elapsed * tonumber(ARGV[2])
tokens = math.min(tonumber(ARGV[1]), tokens + refill)

if tokens >= 1 then
    tokens = tokens - 1
    redis.call('HMSET', KEYS[1], 'tokens', tokens, 'updated', ARGV[3])
    return 1   -- allowed
else
    return 0   -- rejected
end
```

### Leaderboard (Sorted Set)

```
ZADD leaderboard 1500 user:alice
ZADD leaderboard 1800 user:bob

ZREVRANGE leaderboard 0 9 WITHSCORES   -- top 10
ZRANK leaderboard user:alice           -- alice's rank
```

### Session Store (Hash + EXPIRE)

```
HSET session:abc123 user_id 42 created_at ...
EXPIRE session:abc123 1800
```

### Counter with Periodic Flush

```
INCR pageviews:product:123
-- Background job: read counter, write to DB, reset
```

### Geo Search

```
GEOADD drivers 37.7749 -122.4194 driver:1
GEOSEARCH drivers FROMLONLAT -122.42 37.77 BYRADIUS 5 km ASC COUNT 10
```

---

## 🧙 Insider Tips and Tricks

### Approximate LRU Is Not Real LRU
Redis samples 5 keys (default) and evicts the worst. A key accessed 60 seconds ago can survive while a 55-second-old one gets evicted, depending on which keys were sampled. Bump `maxmemory-samples` to 10+ if you need closer-to-true LRU; the trade-off is more CPU per eviction.

### `KEYS *` Will Take Down Your Production Cluster
`KEYS` blocks the single thread for the entire scan. On a 10M-key cluster, this means seconds of unavailability for *all* commands. Use `SCAN` with cursors, or maintain a separate index of keys you care about. The same applies to `HGETALL`, `SMEMBERS`, and `LRANGE 0 -1` on large structures.

### Pipelining Is the Cheapest Latency Win You'll Ever Get
A single GET round-trips at ~0.5ms; 10 sequential GETs round-trip at 5ms. Pipelining sends all 10 commands in one network packet and reads 10 responses back-to-back, taking ~0.6ms total. Most clients support pipelining trivially. **If your code does 5+ Redis calls in a row, pipeline them.**

### Lua Scripts Beat WATCH/MULTI for Most CAS Patterns
WATCH/MULTI requires a network round-trip per attempt and retries on contention. A Lua script does the same logic atomically in a single round-trip with no retry. Unless you need to cancel based on application logic between WATCH and MULTI, prefer Lua.

### Connection Pool Sizing Is Often Wrong
Most production Redis problems trace to either too few connections (queue depth piles up at the client) or too many (Redis spends CPU on connection handshakes and the kernel on socket overhead). Monitor `client_recent_max_input_buffer` and `tcp_backlog`. A typical good range: 5-20 connections per app server, scaled per CPU core.

### `DEBUG SLEEP` Is the Best Tool You're Not Using in Staging
`DEBUG SLEEP 5` blocks the server for 5 seconds. Use it in staging to verify your client's failover behavior, timeout handling, and circuit breakers actually work. Most apps fail in surprising ways when Redis becomes briefly unresponsive.

### Hash Tag Over-Use Defeats Cluster Sharding
Hash tags (`{user:123}:cart`) force colocation, which is necessary for multi-key Lua scripts. But if you tag *everything* with the same tag, all your data lands on one shard. Use hash tags only for keys that genuinely need atomic multi-key operations.

### `redis-cli --bigkeys` Finds Your Memory Hot Spots
This scans the keyspace and reports the largest keys per type. Run it during incident analysis when memory is unexpectedly high — there's almost always a runaway list, set, or hash that grew unbounded. Combine with `redis-cli --memkeys` for memory-by-key sampling.

### Pub/Sub in Cluster Mode Is a Trap
Classic `PUBLISH` broadcasts to every node in the cluster. Adding nodes does NOT scale out pub/sub throughput; it makes it *worse* because every publish replicates everywhere. If you're on Redis 7+, use sharded pub/sub (`SPUBLISH`/`SSUBSCRIBE`). Otherwise, consider Streams or an external broker (Kafka, NATS) for high-throughput messaging.

### Forking for RDB Snapshots Can Double Memory Briefly
`BGSAVE` forks the process. Linux's copy-on-write means the fork starts cheap, but as the parent writes pages, those pages get duplicated. On a write-heavy 100GB Redis, the fork can briefly use 150-200GB. Provision RAM for the worst case or disable RDB and rely on AOF + replicas.

### `appendfsync everysec` Officially Loses Up to 1 Second
Redis docs state `everysec` "may lose 1 second of data if there is a disaster." The mechanism: fsync runs in a background thread once per second. In practice, if the disk is unusually slow and the background fsync takes longer than 1s to complete, the worst-case loss can drift higher — but the documented guarantee is 1s. For tighter durability, use `always` (slow) or replicate to a second AZ and treat ACK-after-replication as your durability boundary.

### Slow Log Is Your Best Postmortem Friend
`SLOWLOG GET 100` returns the 100 slowest commands. Configure `slowlog-log-slower-than 10000` (microseconds) to capture anything >10ms. Always check the slow log first when investigating latency spikes — it's almost always a `KEYS`, `HGETALL`, or pathological Lua script.

### Use `EXPIREAT` Instead of `EXPIRE` for Synchronization
`EXPIRE key 60` schedules expiry 60 seconds from "now" (server's now). If you set the same TTL on multiple keys at slightly different times, they expire at different absolute moments. `EXPIREAT key <unix_ts>` schedules to a specific wall-clock time, useful for synchronizing batch expirations or implementing daily-reset counters.

---

## 🎯 Conclusion

Redis is deceptively simple: a single-threaded event loop serving in-memory data structures over a tiny protocol. The simplicity is what makes it fast, and the trade-offs that simplicity demands are what trip up engineers who treat it as a magic key/value box.

The three patterns this document goes deep on — **stale-while-revalidate**, **pub/sub**, and **version increments** — are the ones that separate a working Redis integration from a *resilient* one:

- **SWR** trades a bounded staleness window for huge gains in tail latency and availability under cache misses and origin slowness.
- **Pub/Sub** is the right primitive for fire-and-forget signaling, but switching to **Streams** is mandatory the moment you need durability or consumer groups.
- **Version increments** eliminate the cache-invalidation race conditions that plain `DELETE` quietly suffers from.

When designing with Redis, internalize three rules:

1. **Every command competes for one thread.** Slow commands hurt everyone.
2. **Async replication means data loss on failover.** Plan for it.
3. **Atomicity is via Lua, not transactions.** Reach for Lua when you need compound atomic logic.

Master those, and Redis becomes the most reliable performance lever in your stack.

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What is Redis, and what is its most common job in a system design?</summary>

**Redis** is an in-memory server for data structures: strings, hashes, lists, sets, sorted sets, streams and more, each with its own atomic commands. Its most common job is a **cache** in front of a slower database, used cache-aside: the app checks Redis first, and on a miss it reads the database and writes the result back to Redis with a TTL. A Redis GET takes well under a millisecond plus the network hop. The gain is large when it replaces an expensive query, such as a join, an aggregation or a cold read from disk taking tens of milliseconds, and small when it replaces an indexed lookup. The same speed and atomic commands make it a common choice for rate limiters, locks, leaderboards and light queues.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · Redis runs commands on a single thread. Why is it still so fast?</summary>

Data lives in **memory**, so reads and writes run at RAM speed, and command execution on one thread needs no locks, so there is no coordination overhead. Each command, including `INCR`, `LPUSH` and `ZADD`, is atomic by default. Since Redis 6, optional I/O threads can handle socket reads and writes, but command logic stays on the main thread. The trade-off is that one slow command blocks every client.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Which Redis structure would you use for a leaderboard, and which for counting unique visitors?</summary>

Use a **sorted set** for the leaderboard: `ZADD` to update scores, `ZREVRANGE` for the top 10 and `ZRANK` for a user's rank, all O(log N). For unique visitors at huge scale use **HyperLogLog**, which estimates cardinality in at most 12KB with a standard error of 0.81%. The trade-off is that HyperLogLog gives an approximate count and cannot list who visited. A set gives exact membership, but its memory grows with the number of members.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · You set a TTL on a key. How does Redis actually remove it when it expires?</summary>

In two ways. **Passively**: when a client touches a key whose time has passed, Redis deletes it and answers as if it never existed. **Actively**: a background cycle repeatedly samples a few keys that have a TTL and deletes the expired ones, so keys nobody reads still get cleaned up. An expired key can therefore sit in memory for a while, but no client ever reads it. For example, `EXPIRE session:abc123 1800` makes the session disappear 30 minutes later with no cleanup job of your own.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · What is the difference between RDB and AOF, and what can you lose on a crash with each?</summary>

**RDB** takes periodic point-in-time snapshots: compact and quick to restart, but a crash loses everything since the last snapshot. **AOF** appends every write to a log: with `appendfsync everysec` (the default fsync policy) you lose up to about 1 second, and with `always` almost nothing, but writes are slower. AOF files are larger and replay on startup is slower. AOF is off until you set `appendonly yes`. Once on, hybrid persistence (Redis 4.0+) starts the AOF with an RDB snapshot, giving a fast restart and a durable tail.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · What is pipelining, and why does it speed up Redis calls so much?</summary>

Normally each command costs a full network **round trip**: send, wait, read the reply. **Pipelining** sends many commands without waiting and reads all the replies at the end, so you pay the round trip once. It also cuts the `read()` and `write()` system calls on the server, which raises throughput. On this page's numbers, 10 sequential GETs take about 5ms and 10 pipelined GETs about 0.6ms. Pipelining is not atomic: other clients' commands can run between yours, so use `MULTI` or a Lua script when that matters.

</details>

### 🧵 Core Behaviour

<details>
<summary><strong>Q7 · Mid</strong> · Why is <code>KEYS *</code> dangerous in production, and what do you use instead?</summary>

`KEYS` is O(N) over the whole keyspace and blocks the single thread, so on a 10M-key database it can freeze every client for seconds. Use **`SCAN`** (and `SSCAN`, `HSCAN`, `ZSCAN`), which iterate with a cursor in small steps. The same applies to `SMEMBERS` and `HGETALL` on huge collections and `LRANGE key 0 -1` on a giant list.

</details>

<details>
<summary><strong>Q8 · Mid</strong> · When should you not use Redis as your main store?</summary>

Avoid it for **multi-MB values** (a single 50MB `SET` blocks everyone for tens of milliseconds), for data where **no loss is tolerable** (even AOF `everysec` can lose about 1 second of writes), for **complex queries** (no joins or SQL), and when the **working set exceeds RAM**, since memory costs far more per GB than SSD. In those cases use Postgres or a transactional log, with Redis as a cache in front.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Redis p99 latency suddenly spikes. How do you investigate?</summary>

Remember that every command competes for one thread, so look for something blocking it. Check `SLOWLOG GET` first, since the culprit is usually a `KEYS`, `HGETALL` or another O(N) command. Then look for oversized keys with `redis-cli --bigkeys`, a long-running Lua script, a `BGSAVE` fork on a write-heavy instance, and connection pool sizing (too few queue at the client, too many burn CPU). Fixing it means replacing O(N) commands with cursors, splitting big keys and rightsizing pools.

</details>

<details>
<summary><strong>Q10 · Staff</strong> · One Redis instance tops out around 100K-200K ops/sec. How do you scale beyond that?</summary>

Commands run on one core, so extra cores help only through I/O threads, which offload socket reads and writes on Redis 6+. Beyond that, scale **out**: add replicas for read-heavy traffic (accepting stale reads), or use **Redis Cluster** to shard writes across primaries. Also cut the load per request with pipelining and an in-process L1 cache. Each step has a cost: replicas add lag, and Cluster restricts multi-key operations to one slot.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · Redis or Memcached for a cache? What decides it?</summary>

**Memcached** is a simple multithreaded cache of string values, so one large node can use many cores, and you scale it by adding and removing nodes. **Redis** adds data structures, snapshots and AOF, replication, pub/sub, Lua scripting and cluster sharding. Pick Memcached for a plain object cache where scaling up across cores matters most. Pick Redis when you need richer types, atomic multi-step logic or data that survives a restart, which is why it is the usual default in designs that also need counters, locks or leaderboards.

</details>

### 💾 Durability and Availability

<details>
<summary><strong>Q12 · Senior</strong> · How would you configure persistence for a session store versus a pure cache?</summary>

For a **session store**, use AOF `everysec` plus periodic RDB for backups, a common production setup, accepting up to about 1 second of loss. For a **pure cache**, you can disable both, since data can be rebuilt from the source. Watch the cost of RDB: `BGSAVE` forks, and on a write-heavy 100GB instance copy-on-write can briefly push memory to 150-200GB, so provision RAM for that or snapshot from a replica.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · A Redis primary fails and Sentinel promotes a replica. What data can you lose, and how do you reduce it?</summary>

Replication is **asynchronous**, so writes the primary acknowledged but had not yet sent to the replica are lost on promotion. Sentinel detects failure through a quorum and clients ask it who the primary is. `WAIT` makes the primary wait for N replica acknowledgements, which makes it more likely, but not certain, that the promoted replica has the write. If you cannot tolerate that loss, Redis should not be the system of record.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · How does Redis Cluster route keys, and what are the traps with multi-key operations?</summary>

Cluster maps each key to one of 16,384 slots with `CRC16(key) mod 16384`, and each primary owns a range. Clients cache the slot map and route directly. A node that does not own the slot replies **MOVED** with the new owner, and the client updates its map. During a slot migration it may reply **ASK**, a one-time redirect that does not change the map. Multi-key commands and Lua scripts only work if all keys share a slot. **Hash tags** such as `{user:123}:cart` force that by hashing only the part in braces, but over-tagging puts everything on one node and makes it a hot spot.

</details>

### ⚛️ Atomicity and Memory

<details>
<summary><strong>Q15 · Senior</strong> · Compare MULTI/EXEC, WATCH and Lua for an atomic read-modify-write. Which do you pick?</summary>

`MULTI/EXEC` runs queued commands without interleaving but has **no rollback** on logical errors, and you cannot branch on a value you read inside it. `WATCH` adds optimistic locking: `EXEC` aborts if a watched key changed, so you retry, which is fine under low contention and wasteful under high contention. A **Lua script** runs the whole read-and-write as one indivisible operation in one round trip with no retries. Prefer Lua, with the caveat that a slow script blocks the entire server.

</details>

<details>
<summary><strong>Q16 · Senior</strong> · How do you build a safe distributed lock on Redis?</summary>

Acquire with `SET lock:resource <random_token> NX PX 30000`, so only one client wins and the lock expires on its own. Release with a Lua script that deletes the key **only if the stored token matches**, because a plain `DEL` could remove a lock that someone else acquired after yours expired. Limits: a process pause, such as a long GC, can outlast the TTL while the holder still thinks it owns the lock, and with async replication a failover can promote a replica that never saw the lock. For correctness, the protected storage should check a **fencing token**, a number that rises with every grant, and reject writes carrying an older one.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · Design a rate limiter on Redis. How do you keep it correct under concurrency?</summary>

Use a **token bucket** stored in a hash holding the token count and last-update time, updated by a **Lua script** so the read, refill, decrement and write happen atomically and concurrent requests cannot oversell tokens. One call per request is a single round trip. Key per user or API key so load spreads across cluster slots. Trade-offs: a very hot key concentrates load on one node, and you must decide whether to fail open or closed if Redis is down.

</details>

<details>
<summary><strong>Q18 · Mid</strong> · When Redis hits <code>maxmemory</code>, what happens, and which eviction policy would you choose for a cache?</summary>

Redis must evict or refuse writes, depending on `maxmemory-policy`. For a general cache use **`allkeys-lru`**, or **`allkeys-lfu`** when access is skewed with a long tail. Use `volatile-lru` for mixed data where only some keys have TTLs, and `noeviction` for critical data, which rejects writes with an OOM error. LRU is approximate: Redis samples 5 keys by default and evicts the worst, and more samples gives better accuracy at more CPU.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · One key, such as a flash-sale counter or a celebrity's profile, gets a huge share of traffic in Redis Cluster. What do you do?</summary>

A key lives in exactly one slot, so one primary takes all of that traffic, and adding nodes does not help. For reads, cache the value in-process for a short TTL, or read it from that shard's replicas and accept slight staleness. For a counter, split it into several keys with different names, so they hash to different slots, then increment a random one and sum them on read. Each fix trades freshness or read cost for spreading the load.

</details>

### 🌊 Caching and Messaging Patterns

<details>
<summary><strong>Q20 · Senior</strong> · A hot key expires and 1,000 requests miss at once. How do you protect the database?</summary>

That is a **thundering herd**. Use **stale-while-revalidate**: store `fresh_until` and `stale_until` with the value, serve stale data instantly after the fresh window, and refresh in the background. Add a **single-flight** lock (`SET ... NX PX`) so only one request does the refresh while the rest get stale data. Without that lock, 1,000 stale reads would trigger 1,000 refreshes. The cost is bounded staleness.

</details>

<details>
<summary><strong>Q21 · Staff</strong> · How do you choose the fresh and stale windows for SWR, and what happens if the database goes down?</summary>

The oldest data a user can see is roughly `stale_until` minus the time the entry was written (a key nobody reads during the stale window is served at full age on the next read), so set it to what the product tolerates. For example, 60s fresh and 30 minutes stale. If the database is down, readers keep getting stale data until `stale_until`, and a circuit breaker can extend that window instead of surfacing errors. Past `stale_until` the entry is dead and the next read must load synchronously. Add probabilistic early refresh to avoid bunching refreshes at the deadline, and cache not-found results with a shorter TTL.

</details>

<details>
<summary><strong>Q22 · Senior</strong> · Why is deleting a cache key after a DB write not race-safe, and what is the fix?</summary>

Reader A misses the cache, reads the old value from the DB, and is slow. Writer B updates the DB and deletes the key. Then A writes its old value into the cache, so the cache is stale until the TTL. The fix is **versioned keys**: keep `product:123:ver` and read `product:123:v{ver}`, and on a write do `INCR` on the version. Readers then miss cleanly on the new key, and a late write lands on the orphaned old key, which TTL or eviction cleans up. It costs one extra read per lookup.

</details>

<details>
<summary><strong>Q23 · Staff</strong> · Compare cache invalidation strategies and say which you default to.</summary>

**TTL only** is trivial and fine when staleness is tolerable. **Delete on write** is cheap but racy: a slow reader that loaded the old value before the write can put it back into the cache after the delete. **Version increment** is race-free and cheap, so it is a good default for programmatic invalidation. **CAS via Lua** helps when concurrent writers compete to fill the cache. **CDC-based invalidation** covers many systems off one source of truth, at the highest complexity. Pick the simplest one whose failure mode your data can tolerate.

</details>

<details>
<summary><strong>Q24 · Senior</strong> · Pub/Sub or Streams for a job queue? What do you lose with Pub/Sub?</summary>

Use **Streams** when you need acks and replay, and remember they are only as durable as AOF and replication. If loss is unacceptable, use Kafka or a database. Pub/Sub is fire-and-forget: a subscriber that is disconnected misses the message forever, and there is no ack, replay or consumer group. A slow subscriber is disconnected when its output buffer overflows. Streams add persistence, consumer groups, `XACK` for at-least-once delivery and replay. Pub/Sub still fits cache invalidation and presence, and a good pattern is Pub/Sub as the "wake up" with the real work in a durable store.

</details>

<details>
<summary><strong>Q25 · Staff</strong> · You use Pub/Sub for fan-out in Redis Cluster and adding nodes does not help. Why, and what do you do?</summary>

Classic `PUBLISH` is broadcast to **every node** in the cluster, so more nodes does not add throughput and every publish costs cluster-wide. On Redis 7+, switch to **sharded Pub/Sub** (`SPUBLISH`/`SSUBSCRIBE`), which routes by slot like a normal key. Otherwise use a separate Redis instance for messaging or move durable fan-out to Streams. Remember that subscribers hold a dedicated connection that cannot run normal commands.

</details>

### 🪤 Spot the Mistake

Each claim below is a common Redis misconception, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "Redis is single-threaded, so it never uses more than one CPU core."</summary>

Commands run on one main thread, but Redis is not one thread overall. Side threads handle `UNLINK`, lazy freeing and slow I/O such as AOF fsync, a forked child writes RDB snapshots, and since Redis 6 optional I/O threads can read and write client sockets. To run more commands in parallel, you still run more instances or shard.

</details>

<details>
<summary><strong>M2</strong> · "If one command inside <code>MULTI</code>/<code>EXEC</code> fails, Redis rolls back the transaction."</summary>

Redis has **no rollback**. A command that fails while it runs, such as `INCR` on a string, returns an error and the other queued commands still execute. Only an error caught while queuing, such as a syntax error, makes `EXEC` refuse the whole transaction. Use `WATCH` or a Lua script when a failure must stop the rest.

</details>

<details>
<summary><strong>M3</strong> · "When memory fills up, Redis evicts the least recently used keys."</summary>

Only if you configure it. On 64-bit systems `maxmemory` defaults to 0, meaning no limit, and the default `maxmemory-policy` is `noeviction`, which returns errors on writes once the limit is hit. A cache needs both a `maxmemory` value and a policy such as `allkeys-lru`. Even then, LRU is approximated by sampling a few keys, not tracked exactly.

</details>

<details>
<summary><strong>M4</strong> · "<code>WAIT</code> makes Redis replication synchronous, so a failover cannot lose an acknowledged write."</summary>

The Redis docs say `WAIT` does not make Redis strongly consistent. It only blocks until N replicas confirm the write. A failover then makes a best effort to promote a replica that has it, which makes loss less likely but does not rule it out.

</details>

<details>
<summary><strong>M5</strong> · "Redis persists every write with AOF out of the box."</summary>

AOF is off by default (`appendonly no`). Out of the box Redis only takes RDB snapshots, by default after an hour with at least one change, after 5 minutes with at least 100 changes, or after 60 seconds with at least 10,000 changes. A crash can lose everything since the last snapshot until you turn AOF on.

</details>

### 📖 Sources

- Redis documentation: [Key eviction](https://redis.io/docs/latest/develop/reference/eviction/), [Transactions](https://redis.io/docs/latest/develop/using-commands/transactions/), [WAIT](https://redis.io/docs/latest/commands/wait/) and [Persistence](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/). Eviction policies and approximated LRU, no rollback in transactions, why `WAIT` is not strong consistency, and RDB versus AOF fsync policies.
- Redis documentation: [Pipelining](https://redis.io/docs/latest/develop/using-commands/pipelining/), [EXPIRE](https://redis.io/docs/latest/commands/expire/), [HyperLogLog](https://redis.io/docs/latest/develop/data-types/probabilistic/hyperloglogs/) and [Cluster specification](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/). Round trips and syscalls saved by pipelining, passive and active expiry, the 12KB and 0.81% figures, and hash slots, hash tags and MOVED and ASK redirects.
- Redis, [redis.conf](https://github.com/redis/redis/blob/unstable/redis.conf). The defaults: `maxmemory-policy noeviction`, `appendonly no`, the RDB save points, `appendfsync everysec`, and the side threads and optional I/O threads.
- Martin Kleppmann, [How to do distributed locking](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html). Why a lock with a TTL fails under process pauses, and fencing tokens.
- AWS, [Redis OSS vs. Memcached](https://aws.amazon.com/elasticache/redis-vs-memcached/). Memcached's multithreaded design against Redis's data structures, snapshots, replication and pub/sub.
