# 🔒 Distributed Locking

> **Core Concept**: Distributed locks prevent multiple processes or servers from simultaneously executing a critical section — like processing the same order, scheduling the same job, or updating the same resource. Getting locking wrong causes data corruption, double-charges, and silent bugs that are hard to reproduce.

## 📋 Table of Contents
- [Why Distributed Locking?](#why-distributed-locking)
- [Redis-Based Locking](#redis-based-locking)
- [Redlock Algorithm](#redlock-algorithm)
- [Fencing Tokens](#fencing-tokens)
- [ZooKeeper and etcd](#zookeeper-and-etcd)
- [Lock Patterns in Production](#lock-patterns-in-production)
- [Common Pitfalls](#common-pitfalls)
- [Interview Strategy](#interview-strategy)

---

## 🎯 Why Distributed Locking?

### The Problem

In a single-process system, a mutex solves concurrency. In a distributed system, you have multiple processes on multiple machines:

```mermaid
sequenceDiagram
    participant S1 as Server 1
    participant S2 as Server 2
    participant DB as Database

    Note over S1,S2: Both process order #1234 simultaneously

    S1->>DB: SELECT balance WHERE user=5 (returns $100)
    S2->>DB: SELECT balance WHERE user=5 (returns $100)
    S1->>DB: UPDATE SET balance=0 (deduct $100)
    S2->>DB: UPDATE SET balance=0 (deduct $100 again!)

    Note over DB: 💥 Double-charge! User loses $200
```

A local mutex on Server 1 does nothing to stop Server 2. You need coordination that spans machines.

### When You Need Distributed Locking

```mermaid
graph TB
    NEED[Need Distributed Lock?]

    NEED --> C1[🏦 Financial Operations<br/>Debit/credit must be atomic]
    NEED --> C2[📅 Scheduled Jobs<br/>Cron must not double-fire]
    NEED --> C3[🎫 Inventory / Booking<br/>Prevent overselling]
    NEED --> C4[🗂️ Leader Election<br/>Only one primary at a time]
    NEED --> C5[🔄 Cache Refresh<br/>Only one worker rebuilds]

    style C1 fill:#FCE5EA
    style C2 fill:#FFF6C9
    style C3 fill:#FCE5EA
    style C4 fill:#EAF5FD
    style C5 fill:#DDF3EC
```

**Real examples**:
- Stripe prevents duplicate charge requests using idempotency keys backed by distributed locks
- Airbnb uses distributed locks to prevent double-booking a listing for the same night
- AWS Lambda uses distributed locks for exactly-once cron triggers

---

## 🧒 Layman's Explanation

A distributed lock works like the **conch shell** in *Lord of the Flies*: only the boy holding it may speak, so only one **client** works on a shared **resource** at a time. If the holder wanders off with it, the group agrees the conch is up for grabs again after 60 seconds, which is the lock's **TTL**. If a split camp leaves two boys both claiming it, every conch carries a rising number and the listener obeys only the highest number it has seen, which is a **fencing token** checked by the **storage layer**.

```mermaid
flowchart LR
    C["Conch shell<br/>(lock key in Redis or ZooKeeper)"] --> A["Boy holding it<br/>(client)"]
    T["60 second rule<br/>(TTL)"] --> C
    A --> N["Number on the conch<br/>(fencing token)"]
    N --> L["Listener obeys highest number<br/>(storage layer)"]
    style C fill:#e1f5ff
    style T fill:#FFE4B5
    style N fill:#FFE4B5
    style L fill:#90EE90
```

---

## 🔴 Redis-Based Locking

### The Basic Pattern (SETNX)

The simplest distributed lock uses Redis's atomic `SET NX PX` command:

```python
# Acquire lock
result = redis.set(
    f"lock:{resource_id}",
    unique_token,          # random UUID so only holder can release
    nx=True,               # Only set if NOT exists
    px=30000               # Expire after 30 seconds (safety net)
)

if not result:
    raise LockNotAcquired("Resource is locked")

try:
    # Critical section
    process_order(resource_id)
finally:
    # Release lock — only if WE hold it (check token!)
    release_lock(redis, f"lock:{resource_id}", unique_token)
```

**Why `NX` (Not Exists)?** Without it, two servers can both set the key and both think they have the lock.

**Why random token?** Prevent accidental release by a different holder.

**Why `PX` expiry?** If the process crashes, the lock auto-expires. Without this, a crash = deadlock.

### Safe Release with Lua Script

Releasing requires atomicity: check token + delete must be one operation:

```lua
-- Release lock atomically
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
else
    return 0
end
```

```python
RELEASE_SCRIPT = """
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
else
    return 0
end
"""

def release_lock(redis, key, token):
    return redis.eval(RELEASE_SCRIPT, 1, key, token)
```

Without the Lua script, a race condition exists between GET and DEL.

### Lock Expiry Problem

```mermaid
sequenceDiagram
    participant P1 as Process 1
    participant Redis
    participant P2 as Process 2
    participant DB

    P1->>Redis: SET lock:order NX PX 30000
    Redis-->>P1: OK (acquired)
    P1->>P1: Start processing...
    Note over P1: GC pause / slow query — 31 seconds pass
    Note over Redis: Lock expires!
    P2->>Redis: SET lock:order NX PX 30000
    Redis-->>P2: OK (acquired — lock expired)
    P2->>DB: Process order
    Note over P1: P1 resumes, ALSO writes to DB
    P1->>DB: Process order again 💥
```

**The core problem**: If your critical section takes longer than the lock TTL, you lose the lock while still holding it in your mind.

**Solutions**:
1. **Lock renewal (heartbeat)**: Extend TTL while still working
2. **Fencing tokens**: Make downstream systems reject stale operations (covered below)

### Lock Renewal (Heartbeat)

```python
import threading

class RedisLock:
    def __init__(self, redis, key, ttl=30):
        self.redis = redis
        self.key = key
        self.ttl = ttl
        self.token = str(uuid.uuid4())
        self._stop_renewal = threading.Event()

    def acquire(self):
        result = self.redis.set(self.key, self.token, nx=True, ex=self.ttl)
        if result:
            self._start_renewal()
        return bool(result)

    def _start_renewal(self):
        def renew():
            while not self._stop_renewal.wait(self.ttl * 0.5):
                if self.redis.get(self.key) == self.token:
                    self.redis.expire(self.key, self.ttl)
                else:
                    break  # Lock stolen or expired
        threading.Thread(target=renew, daemon=True).start()

    def release(self):
        self._stop_renewal.set()
        release_lock(self.redis, self.key, self.token)
```

**Production use**: Redisson (Java), Redsync (Go), python-redis-lock all implement lock renewal.

---

## 🔐 Redlock Algorithm

### The Problem with Single Redis

```mermaid
graph TB
    subgraph "Single Redis"
        R[Redis Master]
        REPLICA[Redis Replica]
        R -->|Async replication| REPLICA
    end

    P1[Process 1] -->|1. Acquire lock| R
    R -->|OK| P1

    NOTE[Master crashes before replicating!]

    REPLICA -->|Promoted to master| NEW[New Master<br/>Lock is gone!]
    P2[Process 2] -->|2. Acquire lock on new master| NEW
    NEW -->|OK| P2

    DANGER[Both P1 and P2 hold the lock!]

    style DANGER fill:#FCE5EA
    style NOTE fill:#FFF6C9
```

If Redis fails between acquiring the lock and replicating it, two processes can simultaneously hold the lock.

### Redlock: Multi-Instance Solution

Use **5 independent Redis instances** (no replication between them):

```mermaid
graph TB
    P[Process]

    P -->|1. Acquire| R1[Redis 1]
    P -->|1. Acquire| R2[Redis 2]
    P -->|1. Acquire| R3[Redis 3]
    P -->|1. Acquire| R4[Redis 4]
    P -->|1. Acquire| R5[Redis 5]

    R1 -->|OK| P
    R2 -->|OK| P
    R3 -->|OK| P
    R4 -->|FAIL| P
    R5 -->|OK| P

    NOTE[Need majority: 3 out of 5 ✅]

    style R4 fill:#FCE5EA
    style NOTE fill:#DDF3EC
```

**Algorithm**:
1. Get current time in milliseconds
2. Try to acquire lock on all N instances with short timeout
3. Consider lock acquired if you got **majority** (N/2 + 1) within the validity time
4. Validity time = initial TTL − time taken to acquire − clock drift safety margin
5. If failed, release all locks acquired

```python
def acquire_redlock(redis_instances, key, ttl_ms):
    token = str(uuid.uuid4())
    acquired_count = 0
    start_time = time_ms()

    for redis in redis_instances:
        try:
            result = redis.set(key, token, nx=True, px=ttl_ms,
                               socket_timeout=ttl_ms//(5*1000))
            if result:
                acquired_count += 1
        except Exception:
            pass  # Timeout or connection failure

    elapsed = time_ms() - start_time
    validity_time = ttl_ms - elapsed - CLOCK_DRIFT_FACTOR

    if acquired_count >= (len(redis_instances) // 2 + 1) and validity_time > 0:
        return token, validity_time
    else:
        # Release all acquired locks
        for redis in redis_instances:
            release_lock(redis, key, token)
        raise LockNotAcquired()
```

### When to Use Redlock

```mermaid
flowchart TB
    Q[Need Distributed Lock?]

    Q --> SIMPLE{Single Redis<br/>acceptable?}

    SIMPLE -->|Yes, tolerance for brief<br/>split-brain during failover| SINGLE[Redis SET NX<br/>Simple & Fast]
    SIMPLE -->|No, strict correctness needed| MULTIPLE{Budget for<br/>5 Redis instances?}

    MULTIPLE -->|Yes| REDLOCK[Redlock Algorithm<br/>Multi-instance safety]
    MULTIPLE -->|No| ZK[ZooKeeper or etcd<br/>Strong consistency]

    style SINGLE fill:#FFF6C9
    style REDLOCK fill:#DDF3EC
    style ZK fill:#EAF5FD
```

> **Note**: Martin Kleppmann's critique of Redlock (2016) argues even Redlock isn't safe against process pauses combined with clock skew. For true safety, use **fencing tokens**.

---

## 🛡️ Fencing Tokens

### The Safest Pattern

Even if you lose a lock due to a pause, fencing tokens prevent stale operations from succeeding:

```mermaid
sequenceDiagram
    participant P1 as Process 1
    participant Lock as Lock Service
    participant DB as Database

    P1->>Lock: Acquire lock
    Lock-->>P1: Token = 33 (monotonically increasing)
    P1->>P1: Long GC pause...
    Note over Lock: Lock expires
    participant P2 as Process 2
    P2->>Lock: Acquire lock
    Lock-->>P2: Token = 34

    P2->>DB: Write (token=34)
    DB-->>P2: ✅ Accepted

    P1->>DB: Write (token=33) — from stale process!
    DB-->>P1: ❌ Rejected! Token 33 < current 34
```

**Implementation**: The database/storage layer tracks the highest seen token and rejects anything lower.

```python
# ZooKeeper ephemeral sequential node gives monotonic token
import kazoo

def acquire_lock_with_fence(zk, lock_path):
    # ZooKeeper creates a sequential ephemeral node
    # The sequence number IS the fencing token
    node = zk.create(f"{lock_path}/lock-", ephemeral=True, sequence=True)
    token = int(node.rsplit("-", 1)[-1])  # e.g., /locks/order/lock-0000000034 → 34
    return node, token

# Storage layer check
def write_with_fence(storage, data, token):
    current_max = storage.get_max_token()
    if token <= current_max:
        raise StaleTokenError(f"Token {token} rejected, current is {current_max}")
    storage.write(data, token)
```

**Who uses fencing tokens**: Amazon DynamoDB conditional writes (condition expressions act as implicit fencing), optimistic locking with version numbers in SQL, Kafka producer epochs for exactly-once semantics.

---

## 🦁 ZooKeeper and etcd

### When to Use Strong Consensus

```mermaid
graph TB
    subgraph "Redis Locking"
        R[Eventually consistent<br/>Best-effort<br/>Fast ~1ms]
    end

    subgraph "ZooKeeper / etcd"
        Z[Strongly consistent<br/>Raft/ZAB consensus<br/>Slower ~5-10ms]
    end

    R -->|Use for| RU[Cache stampede prevention<br/>Rate limiting<br/>Job deduplication]
    Z -->|Use for| ZU[Leader election<br/>Distributed configuration<br/>Service registration<br/>Critical financial ops]

    style R fill:#FFF6C9
    style Z fill:#DDF3EC
```

### ZooKeeper Locking Pattern

```python
from kazoo.client import KazooClient
from kazoo.recipe.lock import Lock

zk = KazooClient(hosts='zk1:2181,zk2:2181,zk3:2181')
zk.start()

with Lock(zk, "/locks/order-1234"):
    # Critical section — ZooKeeper guarantees only one holder
    process_order("1234")
```

**ZooKeeper ephemeral nodes**: Automatically deleted when session expires → lock auto-released on crash.

### etcd Distributed Lock

```python
import etcd3

etcd = etcd3.client()

# etcd uses leases with TTL
lease = etcd.lease(30)  # 30 second TTL

success, _ = etcd.transaction(
    compare=[etcd.transactions.create('/locks/order-1234') == '0'],
    success=[etcd.transactions.put('/locks/order-1234', 'holder', lease=lease)],
    failure=[]
)

if success:
    # Renew lease periodically
    lease.refresh()
    try:
        process_order("1234")
    finally:
        etcd.delete('/locks/order-1234')
        lease.revoke()
```

**Used in production**: Kubernetes uses etcd for leader election of controller managers. Consul uses Raft for lock primitives.

---

## 🏭 Lock Patterns in Production

### 1. Idempotency Keys

Rather than locking around a resource, use idempotency keys to make operations safe to retry:

```mermaid
sequenceDiagram
    participant Client
    participant API
    participant DB

    Client->>API: POST /charge {idempotency_key: "req-abc123"}
    API->>DB: INSERT INTO idempotency_keys (key, status) ON CONFLICT DO NOTHING
    Note over DB: Returns "inserted" if new, "exists" if duplicate
    API->>API: Process charge (if new)
    API-->>Client: {charge_id: "ch_123"}

    Client->>API: Retry: POST /charge {idempotency_key: "req-abc123"}
    API->>DB: Check idempotency_keys
    DB-->>API: Already processed → return cached response
    API-->>Client: {charge_id: "ch_123"} (same response, no double charge)
```

**Stripe's approach**: They store idempotency keys in PostgreSQL with the response. On retry, return the stored response without re-executing.

### 2. Optimistic Locking (No Actual Lock!)

For most cases, optimistic locking avoids the distributed lock entirely:

```sql
-- Read current version
SELECT id, balance, version FROM accounts WHERE id = 5;
-- Returns: {id: 5, balance: 100, version: 7}

-- Update only if version matches
UPDATE accounts
SET balance = balance - 50, version = version + 1
WHERE id = 5 AND version = 7;

-- If 0 rows affected: conflict! Retry.
```

**Use when**: Conflicts are rare (read-heavy data). Lock contention would be costly.  
**Avoid when**: High contention — many retries degrade performance.

### 3. Database-Level Advisory Locks

PostgreSQL has built-in advisory locks — no Redis needed:

```sql
-- Session-level lock (released when session ends)
SELECT pg_advisory_lock(12345);
-- ... critical section ...
SELECT pg_advisory_unlock(12345);

-- Transaction-level (auto-released on commit/rollback)
SELECT pg_advisory_xact_lock(12345);
-- ... critical section within transaction ...
```

**Use when**: You're already in PostgreSQL and want strong consistency without Redis.

**Limitations**: Only one PostgreSQL instance, doesn't work across multiple DB servers.

### 4. Leader Election

Distributed locks are the core of leader election — ensuring only one service instance is "primary":

```mermaid
sequenceDiagram
    participant I1 as Instance 1
    participant I2 as Instance 2
    participant I3 as Instance 3
    participant Lock as etcd/ZooKeeper

    I1->>Lock: Try to acquire /leader with TTL=10s
    I2->>Lock: Try to acquire /leader with TTL=10s
    I3->>Lock: Try to acquire /leader with TTL=10s

    Lock-->>I1: ✅ Acquired (leader)
    Lock-->>I2: ❌ Blocked
    Lock-->>I3: ❌ Blocked

    Note over I1: Do leader work (schedule jobs, etc.)
    Note over I1: Renew lease every 5s

    Note over I1: Instance 1 crashes!
    Note over Lock: Lease expires after 10s

    Lock-->>I2: ✅ Acquired (new leader)
    Note over I2: Becomes new leader
```

**Real examples**:
- Kafka brokers use ZooKeeper for controller election
- Kubernetes scheduler and controller-manager use leader election via etcd
- Celery beat uses Redis locks to ensure only one beat scheduler runs

---

## ⚠️ Common Pitfalls

### 1. Forgetting the Expiry

```python
# ❌ WRONG: If process crashes, lock never released
redis.setnx("lock:order", "holder")

# ✅ CORRECT: Always set TTL atomically
redis.set("lock:order", "holder", nx=True, px=30000)
```

### 2. Releasing Someone Else's Lock

```python
# ❌ WRONG: No ownership check
redis.delete("lock:order")

# ✅ CORRECT: Only release if YOU own it
if redis.get("lock:order") == my_token:   # NOT atomic!
    redis.delete("lock:order")

# ✅ BEST: Atomic check + delete via Lua
redis.eval(RELEASE_SCRIPT, 1, "lock:order", my_token)
```

### 3. Setting TTL Too Short

```mermaid
graph TB
    CHOOSE[Choose TTL]

    CHOOSE --> SHORT[Too Short: < 1s]
    CHOOSE --> LONG[Too Long: > 5min]
    CHOOSE --> SWEET[Just Right: 2-3x expected duration]

    SHORT --> S1[❌ Lock expires during processing<br/>❌ Two holders simultaneously]
    LONG --> L1[❌ Deadlocked if process crashes<br/>❌ Others wait minutes]
    SWEET --> SW1[✅ Buffer for slow operations<br/>✅ Auto-expire on crash<br/>Use heartbeat for long jobs]

    style SHORT fill:#FCE5EA
    style LONG fill:#FFF6C9
    style SWEET fill:#DDF3EC
```

### 4. Not Handling Lock Acquisition Failure

```python
# ❌ WRONG: Silently fails
redis.set("lock:order", token, nx=True, px=30000)
process_order()  # Always runs, lock or not!

# ✅ CORRECT: Check result
result = redis.set("lock:order", token, nx=True, px=30000)
if not result:
    raise RetryLater("Order is being processed")
process_order()
```

### 5. Lock Granularity

```python
# ❌ Too coarse: All orders serialized
lock_key = "lock:all_orders"

# ❌ Too fine: Lock per row might miss conflicts
lock_key = f"lock:order:{order_id}"

# ✅ Right granularity: Lock per user's orders
lock_key = f"lock:user:{user_id}:orders"
```

---

## 🎤 Interview Strategy

### Decision Framework

```mermaid
flowchart TB
    START[Need to prevent concurrent access?]

    START --> Q1{Can I use idempotency keys<br/>instead of locking?}
    Q1 -->|Yes| IDEM[✅ Idempotency Keys<br/>No lock needed]
    Q1 -->|No| Q2{Is it database-scoped<br/>and on PostgreSQL?}

    Q2 -->|Yes| ADVISORY[PostgreSQL Advisory Locks<br/>or Optimistic Locking]
    Q2 -->|No| Q3{What consistency need?}

    Q3 -->|Best-effort OK<br/>e.g., job dedup| REDIS[Redis SET NX<br/>Simple, fast]
    Q3 -->|Strong consistency<br/>e.g., financial| Q4{Can tolerate<br/>Redis failure window?}

    Q4 -->|No| ETCD[etcd / ZooKeeper<br/>+ Fencing Tokens]
    Q4 -->|Brief window OK| REDLOCK[Redlock<br/>5 Redis instances]

    style IDEM fill:#DDF3EC
    style REDIS fill:#FFF6C9
    style ETCD fill:#EAF5FD
    style REDLOCK fill:#FFF6C9
```

### Interview Script

**When asked "How do you prevent double-processing?"**:

> "I'd start by asking if idempotency keys can solve the problem — they're simpler than locks. If we need a lock, I'd use Redis SET NX with a unique token and TTL. The critical parts: the token ensures only the holder can release it, the TTL is a safety net for crashes, and I'd use a Lua script to atomically check-and-delete. For financial operations, I'd use fencing tokens: the lock service issues a monotonically increasing token, and the database rejects writes with stale tokens."

### Numbers to Know

| Approach | Latency | Consistency | Use Case |
|----------|---------|-------------|----------|
| **Redis SET NX** | ~1ms | Weak (single node) | Job dedup, rate limiting |
| **Redlock** | ~5ms | Stronger | Most distributed locks |
| **ZooKeeper** | ~5-10ms | Strong (ZAB) | Leader election |
| **etcd** | ~5-10ms | Strong (Raft) | K8s, config |
| **PostgreSQL Advisory** | ~2ms | Strong (ACID) | DB-scoped locks |

---

## 🎓 Key Takeaways

```mermaid
mindmap
    root((Distributed Locking))
        When to Lock
            Double-processing
            Race conditions
            Leader election
        Redis Lock
            SET NX PX
            Unique token
            Lua for release
            TTL = safety net
        Redlock
            5 Redis instances
            Majority needed
            Clock drift matters
        Fencing Tokens
            Monotonic counter
            Storage layer rejects stale
            Safest pattern
        Better Alternatives
            Idempotency keys
            Optimistic locking
            DB advisory locks
```

### Production Checklist

Use this checklist when reviewing a production lock. Grouping by responsibility makes omissions easier to spot.

| Responsibility | Check |
| --- | --- |
| Acquire | Set a TTL on every lock and use a unique token for each acquisition. |
| Release | Check the ownership token and release atomically, for example with Lua. |
| Failure handling | Handle acquisition failure explicitly; test behavior during a process crash. |
| Long operations | Renew the lease while work is running and handle a failed renewal. |
| Observe | Monitor lock wait time and contention. |
| Protect critical writes | Consider fencing tokens so the resource can reject stale holders. |

### Real-World Implementations

| Company | Use Case | Technology |
|---------|----------|------------|
| **Stripe** | Idempotency keys for payments | PostgreSQL + Redis |
| **Airbnb** | Prevent double-booking | Redis Redlock |
| **GitHub** | Background job deduplication | Redis SET NX |
| **Kubernetes** | Controller leader election | etcd leases |
| **Kafka** | Broker controller election | ZooKeeper (migrating to KRaft) |
| **AWS Lambda** | Exactly-once cron triggers | DynamoDB conditional writes |

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: What a Lock Must Guarantee

<details>
<summary><strong>Q1 · Mid</strong> · Why can't a normal in-process mutex protect a resource shared by many servers, and what are typical cases that need a distributed lock?</summary>

A mutex only coordinates threads inside one process. Servers on different machines share no memory, so each would happily enter its own critical section. A **distributed lock** moves the "who may proceed" decision into a shared service. Typical cases are preventing double-processing of an order, double-booking a listing for the same night, and making sure only one scheduler instance fires a cron job.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What must a distributed lock guarantee, and why do those guarantees pull against each other?</summary>

- **Safety (mutual exclusion):** at any moment only one client holds the lock.
- **Liveness, deadlock-free:** the lock can always be acquired eventually, even if the holder crashes or is cut off.
- **Fault tolerance:** locking keeps working when some lock servers fail.

Deadlock freedom needs the lock to **expire** on its own, usually through a TTL or lease. Expiry is also what threatens safety: a holder that is only slow, not dead, loses the lock while still working. Much of this topic is about handling that gap.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Walk me through acquiring and releasing a lock with Redis. What does each part of the command do?</summary>

Acquire with a single `SET lock:{resource} <token> NX PX 30000`. `NX` sets the key only if it does not exist, so two servers cannot both win. The random **token** records who owns it. `PX` is the **TTL**, so a crashed holder cannot leave the lock behind forever. Release must check the token and delete in one atomic step, which is why it uses a **Lua script** instead of a separate GET and DEL.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · How do you choose a lock TTL? What goes wrong if it is too short or too long?</summary>

Too short, and the lock expires mid-work, so two holders run at once. Too long, and a crashed holder blocks everyone for minutes. A good rule is about **2-3x the expected duration of the operation**, plus a **heartbeat** that extends the TTL for long jobs. Never skip the TTL entirely, since a crash then becomes a permanent deadlock.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · Is the lock there for efficiency or for correctness? Why does the answer change the design?</summary>

An **efficiency** lock stops duplicate work, such as two workers rebuilding the same cache entry. If it fails now and then, you pay a little extra cost or send a duplicate email. A **correctness** lock protects data, such as a balance or a booking. If it fails, data is corrupted. Efficiency locks can use a single Redis node. Correctness locks need more than a lock: the protected resource must reject stale writers, for example with **fencing tokens** or a database constraint, because any lock with expiry can fail.

</details>

### 🔴 Redis Locks in Practice

<details>
<summary><strong>Q6 · Mid</strong> · A teammate acquires the lock with <code>SETNX</code> and then calls <code>EXPIRE</code> as a second command. What can go wrong?</summary>

The two commands are not atomic. If the process crashes, or the connection drops, after `SETNX` succeeds but before `EXPIRE` runs, the key exists with **no TTL**, and nobody can ever acquire the lock again until someone deletes it by hand. Use the single atomic `SET key token NX PX ttl` instead. The same reasoning applies to release: checking the token and deleting must happen together in a Lua script, or an expired holder can delete a lock that now belongs to someone else.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · A client fails to acquire the lock. What should the code do?</summary>

Treat it as a failure and not run the critical section. A common bug is calling `SET NX`, ignoring the result and processing the order anyway, which means the lock protects nothing. Check the return value and either raise a "retry later" error or retry with a bounded wait, depending on whether the caller can wait.

</details>

<details>
<summary><strong>Q8 · Mid</strong> · At what granularity would you lock for an order system: all orders, one order, or something else?</summary>

Lock the smallest unit that covers the rule you are protecting. One lock for all orders serializes everything and kills throughput. If a rule spans several of a user's orders, such as a spending limit across them, a lock per order lets two orders pass the check at once. A per-user key such as `lock:user:{user_id}:orders` covers that rule, while different users never block each other. Start from the invariant, then pick the narrowest key that contains it.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Process 1 holds a lock with a 30 second TTL and pauses for 31 seconds in garbage collection. What happens, and how do you defend against it?</summary>

The lock expires while P1 is paused. P2 acquires it and writes to the database. P1 then wakes up still believing it holds the lock and writes too, so the same work is processed twice. A **heartbeat** renewal does not help if the whole process is frozen, because the renewal thread is paused as well. The robust defense is a **fencing token**, so the database rejects the stale write from P1. Keep the TTL sized sensibly as a first line of defense.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Why is a lock on a single Redis master with a replica not safe for strict correctness?</summary>

Replication is asynchronous. If the master crashes after granting the lock but before the key reaches the replica, the replica is promoted with no record of the lock. A second client then acquires it, and both believe they hold it. This is acceptable only when a brief split-brain during failover is tolerable, which is exactly the efficiency case, such as job deduplication.

</details>

### 🔐 Redlock, Fencing and Consensus

<details>
<summary><strong>Q11 · Senior</strong> · Explain how Redlock works and why it needs a majority.</summary>

The client records the start time, then tries `SET NX PX` on **5 independent Redis instances** (no replication between them) in parallel, with short timeouts. It holds the lock only if it got a **majority** (3 of 5) and the **validity time** is still positive, where validity is the TTL minus the time spent acquiring minus a clock drift margin. If it fails, it releases the lock on every instance. Majority means any two clients must overlap on at least one instance, so they cannot both succeed, and one or two dead instances do not stop locking.

</details>

<details>
<summary><strong>Q12 · Staff</strong> · Is Redlock safe enough for financial operations? What is the criticism?</summary>

Martin Kleppmann's 2016 critique makes two points. Redlock issues no **fencing token**, so a client that pauses (GC, VM stall) past the TTL can still write after another client took the lock. And its safety depends on timing assumptions: bounded network delay, bounded pauses and clocks that do not jump, so a clock jump on one instance can expire a key early and let a second client win a majority. He calls it "neither fish nor fowl": too heavy for efficiency locks, not safe enough for correctness locks. Redis's author disputes parts of this, but the safe interview position stands. For strict correctness, pair any lock with **fencing tokens**, or use a consensus system like ZooKeeper or etcd. Say that the lock gives efficiency and the fencing check gives correctness.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · What is a fencing token and how does the storage layer use it?</summary>

A fencing token is a **monotonically increasing number** issued each time the lock is granted. The client sends it with every write, and the resource remembers the highest token it has seen and rejects anything lower. Example: P1 gets 33 and pauses, the lock expires, P2 gets 34 and writes. When P1 wakes up and writes with 33, the database rejects it. The check must live in the resource being protected, not in the client, and it must be atomic with the write, for example `UPDATE ... WHERE last_token < 33`. A separate read-then-write leaves a race.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · Can the random UUID in your Redis lock serve as a fencing token? Where do real tokens come from?</summary>

No. A random UUID has no order, so the database cannot tell which holder is newer. The token must increase with each grant. With ZooKeeper you can use the **zxid** or the znode version, or the sequence number of the lock's ephemeral sequential node. The same idea appears as version numbers in SQL optimistic locking, DynamoDB conditional writes and Kafka producer epochs.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · When would you pick ZooKeeper or etcd over Redis for a lock?</summary>

Pick them when correctness matters more than speed: leader election, distributed configuration, service registration and critical financial operations. They replicate every write through consensus (ZAB for ZooKeeper, Raft for etcd), so a failover does not lose a granted lock the way async Redis replication can. The price is a quorum round-trip on each write, which makes them slower than a single Redis node. Redis suits best-effort uses such as cache stampede prevention, rate limiting and job deduplication.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · How do ZooKeeper and etcd release a lock automatically when a holder crashes?</summary>

ZooKeeper locks use **ephemeral nodes**, which are deleted when the client's session expires. etcd uses a **lease** with a TTL that the holder keeps refreshing, and the key attached to the lease disappears when it lapses. Both give crash cleanup like a Redis TTL, but backed by a consensus cluster. The trade-off is the same one: failover is not instant, since others wait for the session or lease to expire.

</details>

<details>
<summary><strong>Q17 · Senior</strong> · Describe the ZooKeeper lock recipe. Why does each waiter watch only the node just before its own?</summary>

Each client creates an **ephemeral sequential** node under the lock path, such as `/locks/order/lock-0000000034`. The client with the lowest sequence number holds the lock. Every other client sets a watch on the node immediately before its own and waits. When the holder deletes its node, or its session dies, only the next client in line is woken. If everyone watched the holder's node, each release would wake all waiters at once to race for it, the **herd effect**. The queue also makes the lock fair, granting it in arrival order.

</details>

### 🏭 Alternatives and Production Patterns

<details>
<summary><strong>Q18 · Senior</strong> · A payment request may be retried by the client. How do you prevent double charging, and do you need a lock?</summary>

Start with an **idempotency key** and avoid the lock if you can. The client sends a unique key with each charge. The server inserts it with `ON CONFLICT DO NOTHING`, processes the charge only if the insert was new, and stores the response. A retry finds the key and returns the saved response without charging again. If the retry arrives while the first request is still running, return a "request in progress" error rather than processing it. Stripe's API works this way: it also rejects a reused key sent with different parameters, and removes keys after at least 24 hours. Because the unique constraint in the database decides the winner, there is no lock to expire.

</details>

<details>
<summary><strong>Q19 · Senior</strong> · When is optimistic locking better than a distributed lock, and when is it worse?</summary>

With **optimistic locking** you read a row with its version and update only if the version is unchanged: `UPDATE ... WHERE id = 5 AND version = 7`. Zero rows affected means a conflict, so retry. No lock exists, so nothing can expire or be held by a crashed process. It fits rare conflicts and read-heavy data. Under high contention it degrades into many retries, and a real lock or queue is better.

</details>

<details>
<summary><strong>Q20 · Senior</strong> · The data you are protecting already lives in PostgreSQL. What can the database give you instead of a separate lock service?</summary>

- **Row locks:** `SELECT ... FOR UPDATE` inside a transaction blocks other writers to those rows until it commits or rolls back. The lock is tied to the transaction, so it can't outlive a crash.
- **Advisory locks:** `pg_advisory_xact_lock(id)` locks an application-chosen number and releases at transaction end. The session-level form, `pg_advisory_lock`, stays held until you unlock it or the session ends, even across a rollback.

Both live on one database server, so they don't coordinate across shards or separate databases. Keep the transaction short, since every waiter queues behind it.

</details>

<details>
<summary><strong>Q21 · Staff</strong> · Walk me through the decision of which mechanism to use for "prevent concurrent access".</summary>

Ask in order:

1. Can idempotency keys or a database constraint solve it? Then no lock.
2. Is it scoped to one PostgreSQL database? Use row locks, **advisory locks** or optimistic locking.
3. Is it an efficiency lock, such as job dedup? A single Redis `SET NX` is enough.
4. Is correctness at stake? Use etcd or ZooKeeper **plus fencing tokens** checked by the resource.

Redlock rarely earns its place: it costs five Redis nodes, yet it still lacks fencing.

</details>

<details>
<summary><strong>Q22 · Staff</strong> · Design leader election for a set of service instances. What happens when the leader crashes?</summary>

Each instance tries to acquire a `/leader` key in etcd or ZooKeeper with a TTL, for example 10s. One wins and renews its lease about every 5s, doing leader work such as scheduling jobs. If it crashes, renewals stop, the lease expires after 10s, and another instance acquires the key. Expect up to roughly one TTL without a leader. A paused old leader can still act after losing leadership, so protect shared writes with fencing tokens. Kubernetes controller managers work this way, renewing a Lease object that the API server stores in etcd.

</details>

<details>
<summary><strong>Q23 · Staff</strong> · Design double-booking prevention for a listing's nights. Is the lock alone enough?</summary>

Take a lock per listing (and date range) so concurrent bookings queue up instead of racing. But the lock is only the efficiency layer. Make the **database enforce correctness**, for example a unique constraint on `(listing_id, night)` in a booked-nights table, a PostgreSQL exclusion constraint on the date range, or a conditional write with a version check. Then a holder that lost its lock during a pause cannot create an overlapping booking. That keeps correctness independent of timing.

</details>

<details>
<summary><strong>Q24 · Staff</strong> · Your heartbeat thread fails to renew the lock because the key now belongs to someone else. What should the worker do?</summary>

It must treat the lock as lost: stop the critical section as soon as possible and not commit further writes. In a typical renewal loop, a mismatch ends renewal, but the main work would not know unless it checks a shared "lock lost" flag. Renewal should itself be atomic, like release: a Lua script that extends the TTL only if the token still matches. Combine it with fencing so late writes are rejected, and monitor lock wait time and contention to catch this in production.

</details>

### 🪤 Spot the Mistake

Each claim below is a common belief about distributed locks, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "Wrap the job in a distributed lock and it runs exactly once."</summary>

A lock gives mutual exclusion only while its lease holds, and it records nothing about whether the work finished. If the holder crashes after charging the card but before marking the job done, the next holder runs it again. If the holder pauses past its TTL, two run at once. **Exactly-once effects** come from the resource side: an idempotency key, a unique constraint or a fencing check makes a repeat harmless. The lock cuts duplicate work, but it is not the guarantee.

</details>

<details>
<summary><strong>M2</strong> · "ZooKeeper locks are backed by consensus, so you don't need fencing tokens."</summary>

Consensus keeps the lock state consistent, but the client can still pause. If its session expires during a long GC pause, ZooKeeper deletes its ephemeral node and grants the lock to the next client, while the paused client still believes it holds it. You still need fencing. ZooKeeper makes this easy: the zxid or znode version works as the token.

</details>

<details>
<summary><strong>M3</strong> · "A PostgreSQL advisory lock is released when the transaction ends."</summary>

Only the transaction-level form, `pg_advisory_xact_lock`, behaves that way. A session-level lock from `pg_advisory_lock` is held until you unlock it or the session ends. It even survives a rollback of the transaction that took it. Forgetting the unlock on a long-lived pooled connection leaves the lock held indefinitely.

</details>

<details>
<summary><strong>M4</strong> · "Kafka uses ZooKeeper to elect its controller."</summary>

Outdated. Kafka 4.0 (March 2025) is the first major release that runs entirely without ZooKeeper. Controllers now run in **KRaft** mode, keeping cluster metadata in a Raft-replicated log and electing the active controller through that quorum.

</details>

<details>
<summary><strong>M5</strong> · "Renewing a lock with <code>GET</code>, a token check, then <code>EXPIRE</code> is safe because the token is checked first."</summary>

The check and the extend are two separate commands. Between them the lock can expire and another client can take it, and the `EXPIRE` then extends the new holder's lock. Do the compare and the extend in one Lua script, the same way a safe release does the compare and the delete.

</details>

### 📖 Sources

- Redis, [Distributed Locks with Redis](https://redis.io/docs/latest/develop/clients/patterns/distributed-locks/). Covers the safety and liveness properties, the single-instance lock, why async replication breaks it, and the Redlock algorithm.
- Martin Kleppmann, [How to do distributed locking](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html). Covers efficiency versus correctness locks, process pauses, fencing tokens and the timing assumptions behind Redlock.
- Apache ZooKeeper, [ZooKeeper Recipes and Solutions](https://zookeeper.apache.org/doc/r3.9.3/recipes.html). Covers the ephemeral sequential lock recipe and how watching the predecessor avoids the herd effect.
- PostgreSQL Global Development Group, [Explicit Locking](https://www.postgresql.org/docs/current/explicit-locking.html). Covers row-level locks such as `FOR UPDATE` and session-level versus transaction-level advisory locks.
- Stripe, [Idempotent requests](https://docs.stripe.com/api/idempotent_requests). Covers idempotency keys, parameter checks on reuse, concurrent requests and key expiry.

---

## 📚 Related Concepts

- [Caching](./Caching.md) - Redis patterns beyond locking
- [Consistent Hashing](./ConsistentHashing.md) - Distributing data across nodes
- [Sharding](./Sharding.md) - Partitioning data across databases
- [Data Modeling](./DataModelling.md) - Optimistic locking via version columns

---

**Last Updated**: April 2026
**Reference**: [Martin Kleppmann — How to do distributed locking](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html)

> **💡 Production Wisdom**: "A lock that doesn't expire is a time bomb. A lock with too short a TTL is a race condition. A lock without a fencing token is wishful thinking." — The key is layering: TTL + token + fencing.
