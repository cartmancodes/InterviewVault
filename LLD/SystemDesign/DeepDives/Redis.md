# 🧰 Redis

> **Overview**: Redis is an in-memory "data structure store" written in C that executes simple commands one at a time on a single thread, making it both extremely fast and easy to reason about. Its versatility (caches, locks, leaderboards, rate limiters, geo search, streams, Pub/Sub) means you can learn a few Redis primitives deeply instead of a dozen shallow technologies. The recurring theme is that Redis hands you fast, simple building blocks and expects you to compose them into a scalable design yourself.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [Redis Basics](#redis-basics)
- [Performance](#performance)
- [Capabilities](#capabilities)
- [Shortcomings and Remediations](#shortcomings-and-remediations)
- [Summary](#summary)

---

Learn about how you can use Redis to solve a large number of problems in System Design.

Watch the author walk through the problem step-by-step

Watch the author walk through the problem step-by-step

System designs can involve a dizzying array of different [technologies](https://www.hellointerview.com/learn/system-design/in-a-hurry/key-technologies), [concepts](https://www.hellointerview.com/learn/system-design/in-a-hurry/core-concepts) and [patterns](https://www.hellointerview.com/learn/system-design/in-a-hurry/patterns), which is why Redis stands above the rest in terms of versatility. Instead of learning about dozens of different technologies, you can learn a few useful ones and learn them deeply, which magnifies the chances that you're able to get to the level your interviewer is expecting.

Beyond versatility, Redis is great for its _simplicity_. Redis has a ton of features which resemble data structures you're probably used to from coding (hashes, sets, sorted sets, streams, etc) and which are easy to reason about in a distributed system once you know a few basics. While many databases involve a lot of magic (optimizers, query planners, etc), Redis has remained deliberately simple and good at what it does best: executing simple operations **fast**.

## 🧒 Layman's Explanation

Think of Redis as a whiteboard on the desk of one very fast clerk. Everything is written on the board (**in memory**), so reads and writes are near instant. If the power goes out, whatever was not copied into the filing cabinet (**persistence**) can be lost. The clerk handles one request at a time, in the order it arrives, so two people never scribble over each other. That is why Redis commands are naturally **atomic**. The board has ready-made sections for different shapes of data, such as plain notes, labeled boxes, ranked scoreboards and running logs (**data structures**). When one desk is full, you add more desks and split the notes between them by hashing each note's name (**cluster slots**), so how you name your keys decides where they land.

```mermaid
flowchart LR
  A["Customers<br/>(app servers)"] --> B["One fast clerk<br/>(single thread)"]
  B --> C["Whiteboard<br/>(in-memory data structures)"]
  C -.->|"copied now and then"| D["Filing cabinet<br/>(RDB snapshots and AOF log)"]
  B --> E["More desks, split by note name<br/>(cluster hash slots)"]
  style A fill:#f3e5f5
  style B fill:#FFE4B5
  style C fill:#e1f5ff
  style D fill:#FFB6C1
  style E fill:#90EE90
```

## 🎯 Redis Basics

Redis is a self-described ["data structure store"](https://redis.io/docs/latest/) written in C. It keeps everything in memory and executes your commands one at a time on a single thread, which makes it both very fast and easy to reason about. The single-threaded design is deliberate: command execution never needs locks, and for operations this simple a single core is rarely the bottleneck. Newer versions offload I/O and background work to other threads, but the mental model to keep is one command at a time, in order.

> One important reason you might not want to use Redis is because you need durability . Redis has two persistence modes: RDB takes periodic snapshots (a crash loses everything since the last one), and AOF logs every write but only fsyncs once per second by default (a crash loses up to a second of acknowledged writes). You can configure AOF to fsync on every write, but few deployments do because it costs the speed they came for. This is an intentional tradeoff made by the Redis team: you don't get the commit-is-on-disk guarantee a relational database gives you with its defaults. Alternative implementations like AWS' MemoryDB compromise a bit on speed to give you real disk-based durability. If you need it, it's there!

The core structure underneath Redis is a key-value store: every object in Redis is a value stored at a string key, and the value is where the data structure lives. When you create a sorted set, you're storing it as the value at whatever key you chose for it.

![Redis logical model](assets/d-KIDxA-5gOe.2g01etix6q6gm.svg)

Some of the most fundamental data structures supported by Redis:

- Strings
- Hashes (objects/dictionaries)
- Lists
- Sets
- Sorted Sets (Priority Queues)
- Streams (append-only logs)
- Geospatial Indexes

Redis 8 also ships probabilistic structures like Bloom filters, JSON, and time series support in core. On older versions, these came from Redis Stack modules.

In addition to simple data structures, Redis also supports different communication patterns like Pub/Sub and Streams, partially standing in for more complex setups like [Apache Kafka](https://www.hellointerview.com/learn/system-design/deep-dives/kafka) or AWS SNS/SQS.

The choice of keys is important as these keys might be stored in separate nodes based on your [infrastructure configuration](#infrastructure-configurations). Effectively, the way you organize the keys will be the way you organize your data and scale your Redis cluster.

### 🔌 Commands

Redis speaks a simple wire protocol called [RESP](https://redis.io/docs/latest/develop/reference/protocol-spec/): commands and their arguments travel over the wire close to how you'd type them. That's why the CLI feels so direct. You can literally connect to a Redis instance and run these commands as-is.

```
SET foo 1  
GET foo     # Returns 1
INCR foo    # Returns 2
XADD mystream * name Sara surname OConnor # Adds an item to a stream
```

The [full set of commands](https://redis.io/commands/) is surprisingly readable, when grouped by data structure. As an example, Redis' Sets support simple operations like adding an element to the set (`SADD`), getting the number of elements or cardinality (`SCARD`), listing those elements (`SMEMBERS`) and checking existence (`SISMEMBER`), close analogs to what you would have with a Set in any general purpose programming language.

### 🏗️ Infrastructure Configurations

Redis can run as a single node, with a high availability (HA) replica, or as a cluster. When operating as a cluster, every key hashes to one of 16,384 "hash slots", and each slot is assigned to a node. This is sharding: each node owns a share of the slots, and therefore a share of your keys. Redis clients cache the slot-to-node mapping, so they can compute the slot from the key and connect directly to the node which contains the data they are requesting. When you add a node, slots (and the keys in them) migrate to it.

![Redis infrastructure configurations](assets/8CE-42JcI1Ay.41k63ky8k-wiv.svg)

> Think of hash slots like a phone book: the client keeps a local map from slots to nodes. If a slot moves during rebalancing or failover, the server replies with MOVED and the client refreshes its map (e.g. via CLUSTER SHARDS ).

Nodes share cluster state with each other (via a gossip protocol), so every node knows the full slot map. If you ask the wrong node for a key, you get a `MOVED` reply pointing at the right one. The node won't forward the request for you, so clients cache the map and aim for the correct node on the first try.

A word on replicas, since most production deployments run them: Redis replication is **asynchronous**. The primary acknowledges your write before the replica has seen it, so when a primary dies and a replica is promoted, the last moments of acknowledged writes can simply vanish. This is the deepest reason Redis isn't a system of record, and it matters again when we talk about locks below.

The same speed-first philosophy shapes the cluster layer. Compared to most databases, Redis clusters are surprisingly basic: rather than solving scalability problems for you, they hand you primitives to solve them yourself. As an example, with few exceptions, Redis expects all the data for a given request to be on a single node! **Choosing how to structure your keys is how you scale Redis.** When two keys genuinely need to live together, hash tags arrange it: only the part of the key inside `{braces}` gets hashed, so `{user:123}:posts` and `{user:123}:likes` always land in the same slot, ready for a `MULTI` transaction across both.

## ⚡ Performance

Redis is really, really fast. A single Redis node can handle something like 100k writes per second. The command itself executes in microseconds; over the network you'll see sub-millisecond reads. This scale makes some anti-patterns for other database systems actually feasible with Redis. Firing off one query per item in a list (the N+1 pattern) is ruinous against a SQL database, but with Redis each command costs the server microseconds and you can pipeline them (or use `MGET`) to pay one round trip instead of a hundred. It'd still be better to avoid it, but it won't sink your design.

This speed is entirely a function of the in-memory nature of Redis. It's not a good fit for every use case, but it's a great fit for many.

## 🔬 Capabilities

### Redis as a Cache

The most common deployment scenario of Redis is as a cache. The mapping is direct: your cache keys are Redis keys, your cached values are Redis values. Redis can distribute this hash map trivially across all the nodes of our cluster, enabling us to scale without much fuss. If we need more capacity, we simply add nodes to the cluster.

For example, you might cache a product under key `product:123` with the value stored as a JSON blob or a Redis Hash containing fields like `name`, `price`, and `inventoryCount`.

When using Redis as a cache, you'll often employ a time to live (TTL) on each key. Redis guarantees you'll never read the value of a key after the TTL has expired. Expiration handles staleness, not memory pressure: out of the box, Redis actually _rejects_ writes once memory is full. For a cache you'll configure an eviction policy like `allkeys-lru` so Redis discards the least-recently-used keys to make room. Redis approximates LRU by sampling keys rather than tracking exact order, which is plenty for a cache.

Using Redis in this fashion doesn't solve one of the more important problems caches face: the ["hot key" problem](#hot-key-issues), where a single key absorbs a disproportionate share of traffic. This isn't unique to Redis. Memcached and even highly scaled databases like DynamoDB face the same issue. We'll dig into remediations [below](#hot-key-issues).

![Redis as a cache](assets/5SqGeHRQ5Z_Q.1pg0b9kd8qe_i.svg)

### 🔒 Redis as a Distributed Lock

Another common use of Redis in system design settings is as a distributed lock. Occasionally we have data in our system and we need to maintain consistency during updates (e.g. the very common [Design Ticketmaster](https://www.hellointerview.com/learn/system-design/problem-breakdowns/ticketmaster) system design question), or we need to make sure multiple people aren't performing an action at the same time (e.g. [Design Uber](https://www.hellointerview.com/learn/system-design/problem-breakdowns/uber)).

Redis works here because it's one shared server all your app servers can reach, and every command executes atomically. The lock itself is just a key that everyone agrees on, like `lock:concert:343`. To acquire it, try to create that key:

```
SET lock:concert:343 my-token NX EX 30
```

The `NX` flag makes the SET succeed only if the key doesn't already exist. If it succeeded, you own the lock. If not, someone else does. Wait and retry. The `EX 30` puts a 30 second expiry on the key so a crashed process can't hold the lock forever, and `my-token` is a random value unique to you, which matters in a second.

Releasing the lock means deleting the key, but don't just `DEL` it. Your lock may have expired and been acquired by someone else, and a blind delete would remove _their_ lock. Instead, check that the key still holds your token and delete only then. The check and delete run as a tiny [Lua script](https://redis.io/docs/latest/develop/programmability/eval-intro/). Redis executes the whole script as one command on its single thread, which is what makes it atomic:

```
if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) end
```

The acquire-work-release cycle, including the failure mode a blind `DEL` would cause, looks like this:

```mermaid
sequenceDiagram
    participant A as Client A
    participant R as Redis
    participant B as Client B
    A->>R: SET lock:concert:343 tokenA NX EX 30
    R-->>A: OK (lock acquired)
    B->>R: SET lock:concert:343 tokenB NX EX 30
    R-->>B: nil (already held, wait and retry)
    Note over A: does the protected work
    A->>R: Lua: if GET == tokenA then DEL
    R-->>A: 1 (released, token matched)
    Note over B: retries, now succeeds
```

> Candidates sometimes ask whether this is "optimistic locking." It's the opposite: grabbing a lock before doing the work is pessimistic. Redis also supports optimistic concurrency control: WATCH a key, run your transaction with MULTI / EXEC , and the transaction aborts if the watched key changed in the meantime.

This single-node lock has a failure mode we saw in the cluster section: replication is asynchronous, so if the primary dies right after granting your lock, the promoted replica may never have heard of it and will happily grant the same lock to someone else. The [Redlock algorithm](https://redis.io/docs/latest/develop/clients/patterns/distributed-locks/) exists to survive exactly this: it acquires the lock on a majority of independent Redis nodes. Know that it's controversial. A paused or slow client can still act after its lock has expired, and [Martin Kleppmann's critique](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html) walks through exactly how this fails. The standard defense is a fencing token: every lock grant comes with an increasing number, and the storage layer rejects writes stamped with an old one. Redis has nothing built in to provide that.

Treat a Redis lock as an efficiency tool that occasionally fails, not a correctness guarantee. If a stale lock holder would corrupt data in your design, enforce the invariant where the data lives or use a consensus system like ZooKeeper or etcd. In practice, a `SELECT ... FOR UPDATE` row lock or a conditional `UPDATE ... WHERE version = X` in your database often replaces the distributed lock entirely.

### 🏆 Redis for Leaderboards

Redis' sorted sets maintain ordered data that can be queried in log time, making them a natural fit for leaderboard applications. The high write throughput and low read latency make this especially useful for scaled applications where something like a SQL DB will start to struggle.

Take our [Post Search](https://www.hellointerview.com/learn/system-design/problem-breakdowns/fb-post-search) breakdown as an example of sorted sets at work: we need to find the posts containing a given keyword (e.g. "tiger") which have the most likes (e.g. "Tiger Woods made an appearance..." @ 500 likes).

We can use Redis' sorted sets to maintain a list of the top liked posts for a given keyword. Periodically, we can remove low-ranked posts to save space.

```
ZADD tiger_posts 500 "SomeId1" # Add the Tiger woods post
ZADD tiger_posts 1 "SomeId2" # Add some tweet about zoo tigers
ZREMRANGEBYRANK tiger_posts 0 -6 # Remove all but the top 5 posts
```

`ZADD` sets the member's score, replacing it if the member already exists, so re-adding a post with its new like count just moves its rank. And `ZREMRANGEBYRANK`'s negative indexes count from the highest rank: removing ranks `0` through `-6` clears everything from the lowest score up to the sixth-from-top, leaving exactly the top 5.

### 🚦 Redis for Rate Limiting

Redis' data structures also make rate limiting straightforward. A common algorithm is a fixed-window rate limiter where we guarantee that the number of requests does not exceed `N` over some fixed window of time `W`.

Implementation of this in Redis is simple. When a request comes in, we increment (`INCR`) the counter key for the current window and check the response. If the count exceeds `N`, we reject the request (a 429 with a `Retry-After` header is the usual move). Otherwise we proceed. One subtlety: set the expiry only when `INCR` returns 1, i.e. on the first request of the window. Calling `EXPIRE` on every request keeps pushing the reset forward, and a steady stream of traffic would never get a fresh window. Run the `INCR` and `EXPIRE` as one Lua script, the same trick the lock release used. A crash between the two commands would leave a counter that never resets.

If you need a sliding window, sorted sets handle it. Keep one sorted set per user with the request timestamp as the score. On each request: `ZREMRANGEBYSCORE` to drop entries older than the window, `ZCARD` to count what's left, and if the count is under `N`, `ZADD` the new request. Run the sequence as a Lua script so it executes atomically.

### 📍 Redis for Proximity Search

Redis natively supports geospatial indexes with commands like `GEOADD` and `GEOSEARCH`. The basic commands are simple:

```
GEOADD key longitude latitude member # Adds "member" to the index at key "key"
GEOSEARCH key FROMLONLAT longitude latitude BYRADIUS radius unit # Searches the index at key "key" at specified position and radius
```

The search command, in this instance, runs in O(N+log(M)) time where N is the number of elements inside the grid-aligned bounding box around your search area and M is the number of items that actually fall within your radius.

Why do we have both N and M? Redis' geospatial commands use [geohashes](https://www.hellointerview.com/learn/system-design/deep-dives/proximity-search#geohash) under the hood (latitude and longitude encoded into a single sortable value, stored in a sorted set). Seeking into that sorted set is where the log term comes from. The geohash boxes are grid-aligned and square, so they're imprecise: the first pass grabs the N candidates inside the boxes, and a second pass filters them down to the M items within the exact radius.

### 📜 Redis for Event Sourcing

Redis' streams are append-only logs similar to Kafka's topics, and they're the building block for event-sourced designs, where you store an ordered log of events and derive state from it. Producers append items with commands like `XADD`, and consumer groups (`XREADGROUP`, `XCLAIM`) coordinate which consumer processes which item. One caution before you lean on the word "log": stream entries are only as durable as your persistence settings, so with the defaults a crash can lose recent entries, the same tradeoff from the durability callout at the top of the page.

![Redis streams and consumer groups](assets/JFngp_PsEvNJ.42lse76_r76ql.svg)

A work queue shows how the pieces fit together. We add items onto the queue with `XADD` and attach a single consumer group to the stream for our workers. On the happy path, a worker reads an item via `XREADGROUP`, processes it, and acknowledges it. The consumer group tracks which items are pending with which worker, and each pending entry carries an idle time. When a worker dies mid-task, its entry's idle time keeps climbing until another worker claims it with `XCLAIM` (or `XAUTOCLAIM`) and restarts the job. That same mechanism means an item can occasionally be processed twice, because Redis can't tell a slow worker from a dead one. Make your processing idempotent.

The life of a single stream entry in a work queue captures both the happy path and the redelivery loop:

```mermaid
stateDiagram-v2
    [*] --> InStream: XADD
    InStream --> Pending: XREADGROUP delivers to worker
    Pending --> Acknowledged: worker processes then ACK
    Pending --> Claimed: idle time climbs, XCLAIM by another worker
    Claimed --> Acknowledged: reprocessed then ACK
    note right of Claimed: if this worker dies too, XCLAIM simply repeats
    Acknowledged --> [*]
```

So when is this Kafka's job instead? Redis streams are a great fit when you already have Redis in your design and the queue is modest: background jobs, notification fan-out, work distribution. Kafka earns its operational complexity when you need long retention, replay for many independent consumers, or durable ordered throughput at a scale where losing a message is unacceptable.

### 📡 Redis for Pub/Sub

Streams are for consumers that need to catch up on what they missed. When you only care about delivering to whoever's listening right now, Redis natively supports a publish/subscribe (Pub/Sub) messaging pattern: messages broadcast to multiple subscribers in real time. This is useful for building chat systems, real-time notifications, or any scenario where you want to decouple message producers from consumers (more discussion on this in our [Realtime Updates](https://www.hellointerview.com/learn/system-design/deep-dives/realtime-updates) pattern).

> People frequently call out limitations of Redis Pub/Sub that are no longer true. The big one: classic cluster Pub/Sub broadcast every message to every node, so adding nodes didn't add capacity. Since Redis 7, sharded Pub/Sub ( SPUBLISH / SSUBSCRIBE ) routes each channel to the shard that owns its slot, and capacity scales with the cluster.

The basic commands are straightforward:

```
PUBLISH channel message   # Sends a message to all subscribers of 'channel'
SUBSCRIBE channel         # Listens for messages on 'channel'
```

In cluster mode you'll reach for the sharded variants (`SPUBLISH`/`SSUBSCRIBE`), which hash the channel to a slot like any key.

A channel is just a name. There's nothing to create or configure: publishers send to a channel name, subscribers listen on it, and that's what brings it into existence. When a client subscribes to a channel, it will receive any messages published to that channel as long as the connection remains open. This makes Pub/Sub great for ephemeral, real-time communication, but messages are not persisted: if a subscriber is offline when a message is published, it will miss that message entirely.

Connection overhead is **per node, not per channel**. A subscriber holds one connection to a node and receives all of its subscribed channels over that single connection, so millions of channels don't mean millions of connections. With sharded Pub/Sub, each channel hashes to a slot just like a key does, which means a subscriber only needs connections to the nodes that own the channels it cares about.

![Redis Pub/Sub](assets/eGjBjR-75uPR.03st59k19_4zk.svg)

> Redis Pub/Sub is simple and fast, but not durable. The delivery of messages is "at most once" which means that if a subscriber is offline when a message is published, it will miss that message entirely. If you need message persistence, delivery guarantees, or the ability to replay missed messages, consider using Redis Streams or a dedicated message broker like Kafka or RabbitMQ.

Pub/Sub is a great fit for interview scenarios where you need to demonstrate real-time communication patterns, but be ready to discuss its limitations and when you might need stronger delivery guarantees.

> Need offline delivery or durable fan-out? Redis Streams are a good option or you can pair Pub/Sub with a queue (e.g., SNS→SQS, Kafka) or outbox pattern (i.e. write the messages to a database) so consumers can catch up later.

#### ⚠️ Can I roll my own Pub/Sub?

Some candidates recoil at the idea of using Redis' native Pub/Sub because they're concerned about scalability. The concern usually stems from a misunderstanding: they assume Pub/Sub uses a connection per channel, which it doesn't. The typical proposal looks like this:

Instead of using Redis Pub/Sub, we'll create a key for each topic whose value is the set of subscriber server addresses. Then, when a user wants to publish a message to that topic, they can look up the key and send the message directly to those servers.

While there may be some applications of this, it has some acute downsides.

First, the number of network hops is increased. With Pub/Sub, when we want to send a message, the pathway looks like this:

```
1. Client sends message to Pub/Sub node
2. Pub/Sub node dispatches message to all subscribers
```

Two network hops. With the homegrown Pub/Sub, the pathway looks like this:

```
1. Client requests subscribers for topic key from Redis
2. Redis responds with servers to contact
3. Client sends message to each server
```

Three network hops. The last hop is the most expensive because it's likely that we don't already have a TCP connection established to each subscriber. When we set up a Pub/Sub connection, we're establishing (and holding open) a TCP connection to each node. This makes the message quick to send. With our homegrown approach, we need to establish these new connections for each server before we send.

And next, we need to consider the resident memory cost. With Pub/Sub, we're only keeping track of channels that have active subscribers. When the last subscriber for a channel disconnects, the channel is removed from memory, and subsequent publishes to it are simply dropped. With our homegrown approach, when a server goes down we need to somehow learn about it to remove the entry from our map. This may require some sort of heartbeat mechanism where each server reports "hey, I'm still alive listening to this topic", either explicitly or using a TTL. This adds a lot of complexity and chatter to the system, especially if the number of topics is high.

All said, if you have a use-case that seems like Pub/Sub, use Pub/Sub!

## ⚠️ Shortcomings and Remediations

### 🔥 Hot Key Issues

If our load is not evenly distributed across the keys in our Redis cluster, we can run into a problem known as the "hot key" issue. To illustrate it, let's pretend we're using Redis to cache the details of items in our ecommerce store. We have lots of items so we scale our cluster to 100 nodes and our items are evenly spread across them. So far, so good. Now imagine one day we have a surge of interest for _one particular item_, so much that the volume for this item matches the volume for the rest of the items.

![Hot key issue](assets/2ghWZ5vISL-8.1lzsx8nnlfogu.svg)

Now the load on _one server_ is dramatically higher than the rest of the servers. Unless we were severely overprovisioned, this server is now going to start failing.

There are lots of potential solutions for this, all with tradeoffs.

**Client-side caching.** Each app server keeps a small in-memory cache of the hottest items, so most reads for the hot item never reach Redis at all. The cost is a second cache to keep coherent: you'll serve data that's stale by up to that cache's TTL, which is why this works best with short TTLs on a small set of keys.

**Key copies.** Store the same data under several keys (`product:123:1` through `product:123:10`) so the copies hash to different slots and land on different nodes, then have readers pick a suffix at random. Readers have to know which keys are duplicated, though. In practice you decide up front (or detect at runtime) which keys are hot and keep that list where clients can see it, and every write to a hot item now fans out to all of its copies.

**Read replicas.** Adding replicas multiplies read capacity, with two caveats that interviewers love to probe. Cluster clients read from the primary by default, so replicas only absorb load if your clients are configured for replica reads. And replicas do nothing for a write-hot key, since every write still lands on the one primary that owns the slot.

In an interview, recognize potential hot key issues (+) and proactively design remediations (++).

We cover all of these techniques (and more) as part of our [Scaling Reads](https://www.hellointerview.com/learn/system-design/patterns/scaling-reads) and [Scaling Writes](https://www.hellointerview.com/learn/system-design/patterns/scaling-writes) patterns.

### 🚫 When Not to Use Redis

Let's state the boundary plainly. Don't make Redis your system of record: between async replication and the persistence loss windows, acknowledged writes can vanish. Don't reach for it when your working set can't economically fit in RAM: memory is the most expensive place to keep data. Don't expect query flexibility: there are no joins, no cross-key queries, and in a cluster, multi-key operations only work within a single slot (hash tags notwithstanding). And when you need durable, replayable streams with long retention for many independent consumers, that's Kafka's job.

## 📝 Summary

Redis is a powerful, versatile, and simple tool you can use in system design interviews. Because Redis' capabilities are based on simple data structures, reasoning through the scaling implications of your decisions is straightforward: allowing you to go deep with your interviewer without needing to know a lot of details about Redis internals.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **In-memory, single-threaded, one command at a time.** This is the source of both Redis' speed (sub-millisecond reads, ~100k writes/sec per node) and its atomicity — no locks needed, and a Lua script runs as one indivisible command.
- **Durability is a deliberate tradeoff.** RDB snapshots lose everything since the last snapshot; AOF fsyncs once per second by default. Redis is not a system of record, and async replication means a promoted replica can lose the last acknowledged writes.
- **You scale Redis by choosing keys.** Cluster mode hashes each key to one of 16,384 slots spread across nodes; most operations must live on a single node, and hash tags (`{user:123}`) force related keys into the same slot.
- **One store, many shapes.** The same primitives power caches (TTL + `allkeys-lru`), distributed locks (`SET NX EX` + Lua release), leaderboards (sorted sets), rate limiters (`INCR`/sorted sets), proximity search (geo), event sourcing (streams), and Pub/Sub.
- **A Redis lock is an efficiency tool, not a correctness guarantee.** Async replication and the lack of built-in fencing tokens mean you should enforce true invariants where the data lives (e.g. a DB row lock) when corruption is on the line.
- **Watch for hot keys.** Recognize them in interviews and pair remediations — client-side caching, key copies across slots, and read replicas — to their tradeoffs.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What is Redis, and what problem does it exist to solve?</summary>

Redis is an **in-memory data structure store**. Every value sits at a string key, and the value can be a string, hash, list, set, sorted set, stream or geo index. It exists to serve simple reads and writes far faster than a disk-based database, which is why it shows up as a cache, lock, leaderboard, rate limiter and queue. For example, a leaderboard is one sorted set at the key `leaderboard:weekly`, and `ZADD` updates a player's score in place. The trade-off is that memory is expensive and, by default, not durable.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · Redis is single-threaded. Why is it still fast, and what does that give you?</summary>

Everything lives in **memory** and each command is simple, so it runs in microseconds and a single core is rarely the bottleneck. Executing one command at a time means no locks are needed and every command, including a Lua script, is **atomic**. A node handles roughly 100K writes per second with sub-millisecond reads. Newer versions offload I/O and background work to other threads, but the mental model stays one command at a time, in order.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Two app servers each run <code>GET counter</code>, add one, then <code>SET counter</code>. What goes wrong, and how do you make multi-step updates atomic in Redis?</summary>

Both can read the same value, so one increment is lost. Each single command is atomic, so the first fix is a command that does the whole step, here `INCR`. For several steps:

- **`MULTI`/`EXEC`** queues commands and runs them together with nothing in between. There is no rollback: if one command fails while running, the others still run. A command that fails to queue, such as a syntax error, makes `EXEC` discard the whole transaction.
- **`WATCH`** adds optimistic locking. `EXEC` aborts if a watched key changed first.
- **Lua scripts** run as one command and can branch on what they read.

**Pipelining** only saves round trips. It does not make the batch atomic.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · You set a session key with a one-hour TTL. What happens when the hour passes?</summary>

The key is logically gone: Redis never returns a value after its **TTL** has expired. Removal happens two ways. **Passively**, a client that touches the key finds it expired and Redis deletes it then. **Actively**, Redis periodically tests a few random keys that have a TTL and deletes the expired ones, so keys nobody reads still free their memory. TTL bounds staleness. It is not an answer to a full memory, which is the job of the eviction policy.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · Can you use Redis as your primary database? Explain its durability options.</summary>

Generally no. Out of the box Redis uses **RDB** snapshots, for example after an hour if at least one key changed or after 5 minutes if 100 changed, so a crash loses everything since the last one. **AOF** is off by default. Turned on, it logs every write and fsyncs once a second by default (`appendfsync everysec`), so a crash can lose about a second of acknowledged writes. `appendfsync always` closes that gap at a large speed cost. Add asynchronous replication and Redis doesn't give the commit-is-on-disk guarantee of a relational database, so use a real system of record or a durable alternative such as MemoryDB.

</details>

### 🧩 Replication and Cluster

<details>
<summary><strong>Q6 · Senior</strong> · A Redis primary acknowledges a write and then dies. What happens to that write?</summary>

Replication is **asynchronous**: the primary acknowledges before the replica has seen the write. If a replica is promoted, the last moments of acknowledged writes can simply vanish. That is the deepest reason Redis isn't a system of record, and it also breaks naive locking, because the new primary may never have heard of a lock the old one granted. `WAIT` makes the client block until N replicas have the write, which narrows the window but does not close it.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · How does Redis Cluster scale, and what do you do when two keys must live together?</summary>

Every key maps to one of **16,384 hash slots** (`CRC16(key) mod 16384`), and each slot is owned by a node. Clients cache the slot-to-node map and connect directly, and a wrong guess gets a `MOVED` reply. Multi-key operations work only when all the keys share a slot, so choosing key structure is how you scale. To co-locate keys use **hash tags**: only the part inside braces is hashed, so `{user:123}:posts` and `{user:123}:likes` share a slot and can be used together in a `MULTI` transaction.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · How does Redis fail over when a primary dies, with Sentinel and with Redis Cluster?</summary>

- **Sentinel** (for a non-clustered primary and its replicas): a **quorum** of Sentinel processes must agree the primary is unreachable, then a majority of Sentinels elects one of them to promote a replica and tell clients the new address.
- **Redis Cluster**: once a primary is unreachable from the majority of primaries for `NODE_TIMEOUT`, its replicas ask the other primaries for votes and the winner takes over its slots. A primary on the minority side of a partition stops accepting writes after `NODE_TIMEOUT`.

Either way replication stayed asynchronous, so writes the old primary acknowledged but never sent can be lost.

</details>

### 🛠️ Using Redis as a Building Block

<details>
<summary><strong>Q9 · Mid</strong> · You use Redis as a cache. How do you handle staleness and a full memory?</summary>

Use a **TTL** on each key to bound staleness. TTL does not solve memory pressure: once `maxmemory` is reached, the default `noeviction` policy makes Redis reject writes. For a cache configure an eviction policy such as `allkeys-lru`, which discards the least-recently-used keys (Redis approximates LRU by sampling). TTL answers how stale, eviction answers how full.

</details>

<details>
<summary><strong>Q10 · Mid</strong> · How would you build a top-N leaderboard, for example the five most-liked posts for a keyword?</summary>

Use a **sorted set** with the like count as the score: `ZADD` inserts or updates a member and moves its rank, and ranked reads are logarithmic time. Trim with `ZREMRANGEBYRANK key 0 -6`, which removes everything except the top 5. This handles high write throughput and low read latency where a SQL database would start to struggle.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · One product page suddenly gets as much traffic as the rest of a 100-node cache combined. What do you do?</summary>

This is the **hot key** problem: one node takes the load and starts failing. Options, each with a cost: **client-side caching** in app servers (stale by up to that cache's TTL, so keep it short on a small set of keys), **key copies** such as `product:123:1` to `:10` so copies land on different nodes (writes fan out to all copies and clients must know which keys are duplicated), and **read replicas** (clients must be configured to read from replicas, and replicas don't help a write-hot key).

</details>

<details>
<summary><strong>Q12 · Senior</strong> · Latency on a Redis node spikes for every client at once whenever an admin job runs. What is the likely cause?</summary>

A **slow command** on the single command thread. While one command runs, every other client waits, so `KEYS *`, `SMEMBERS` on a huge set or deleting a very large key stalls everyone. Use `SCAN` to iterate in small steps, `UNLINK` to free big keys on a background thread, and the slow log to find the culprit. A second common cause is the `fork()` behind RDB snapshots and AOF rewrites, which can pause a node with a large dataset.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · Walk me through a Redis distributed lock and why release uses a Lua script.</summary>

Acquire with `SET lock:key token NX EX 30`: `NX` succeeds only if the key doesn't exist, `EX` expires it so a crashed holder can't block forever, and the random token identifies the owner. Release must not be a blind `DEL`, because your lock may have expired and been taken by someone else, and you'd delete theirs. A Lua script checks the token and deletes in one atomic step, since Redis runs the whole script as a single command.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · Design a rate limiter on Redis. When do you use a fixed window versus a sliding window?</summary>

Fixed window: `INCR` a per-window counter, reject with a 429 once it exceeds N, and set the expiry only when `INCR` returns 1. Calling `EXPIRE` on every request keeps pushing the reset forward. Run the `INCR` and `EXPIRE` as one Lua script so a crash can't leave a counter that never resets. The weakness is the boundary: a client can send N at the end of one window and N at the start of the next. For a sliding window keep a **sorted set** per user with timestamps as scores, using `ZREMRANGEBYSCORE`, `ZCARD` and `ZADD` in one Lua script. It is precise but stores one entry per request.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · Is a single Redis lock safe for ticket booking? What can go wrong and what would you do instead?</summary>

Treat it as an efficiency tool, not a correctness guarantee. Async replication can grant the same lock twice after failover, and a paused or slow client can keep acting after its lock expired. **Redlock** (a majority of independent nodes, for example 3 of 5) addresses failover but is controversial, and the standard defense is a **fencing token** that the storage layer checks, which Redis doesn't provide. If a stale holder would corrupt data, enforce the invariant where the data lives, for example `SELECT ... FOR UPDATE` or a conditional `UPDATE ... WHERE version = X`, or use a consensus system like ZooKeeper or etcd.

</details>

### 📡 Streams, Pub/Sub and Fit

<details>
<summary><strong>Q16 · Senior</strong> · A worker crashes halfway through a job taken from a Redis stream. How does the system recover, and what must you guarantee in your code?</summary>

With a consumer group, each delivered entry stays **pending** until a worker acknowledges it, and its idle time keeps climbing. Another worker can claim it with `XCLAIM` or `XAUTOCLAIM` and restart the job. Redis can't tell a slow worker from a dead one, so an item can be processed twice. Make processing **idempotent**.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · Redis Streams or Kafka for a job queue? What would push you to Kafka?</summary>

Streams fit when Redis is already in your design and the queue is modest: background jobs, notification fan-out and work distribution. Stream entries are only as durable as your persistence settings, so a crash can lose recent entries. Choose **Kafka** for long retention, replay by many independent consumers, or durable ordered throughput at a scale where losing a message is unacceptable. The trade-off is Kafka's operational complexity.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · You're building chat notifications on Redis Pub/Sub. What are the limits and how do you handle offline users and scale?</summary>

Pub/Sub is **at most once** and not persisted: a subscriber that is offline when a message is published misses it. Pair it with a durable source such as Redis Streams, a queue (SNS to SQS, Kafka) or an outbox in a database so clients can catch up. For scale, classic cluster Pub/Sub broadcast every message to every node, but since Redis 7 **sharded Pub/Sub** (`SPUBLISH`, `SSUBSCRIBE`) routes each channel to the shard owning its slot, so capacity grows with the cluster. Connection overhead is per node, not per channel.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · A candidate proposes building their own pub/sub by keeping, per topic, a Redis key holding subscriber server addresses. What do you say?</summary>

It's usually worse than native Pub/Sub. It adds a network hop (three instead of two: look up subscribers, get the list, send to each), and the last hop needs new TCP connections to each subscriber where Pub/Sub holds them open. You also need heartbeats or TTLs to remove dead servers from the map, adding complexity and chatter when topics are many. Native Pub/Sub drops a channel from memory when its last subscriber leaves. If it looks like Pub/Sub, use Pub/Sub.

</details>

### 🪤 Spot the Mistake

Each claim below is a common shortcut about Redis, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "Redis evicts the least-recently-used keys by default when memory fills up."</summary>

The default `maxmemory-policy` is `noeviction`: once the limit is hit, writes that need memory fail with an error. On 64-bit systems `maxmemory` is also unlimited by default, so the limit must be set too. A cache should set both, for example with `allkeys-lru`.

</details>

<details>
<summary><strong>M2</strong> · "Redis Cluster spreads keys with consistent hashing."</summary>

Redis Cluster uses a fixed set of 16,384 **hash slots**, computed as `CRC16(key) mod 16384`, and assigns slots to nodes. Adding a node moves whole slots to it. There is no hash ring.

</details>

<details>
<summary><strong>M3</strong> · "By default Redis writes every change to disk once a second."</summary>

That describes AOF with `appendfsync everysec`, but AOF is off by default (`appendonly no`). Out of the box Redis takes RDB snapshots at save points, so a crash can lose minutes of writes, not one second.

</details>

<details>
<summary><strong>M4</strong> · "Call <code>WAIT</code> after a write and Redis becomes strongly consistent."</summary>

The Redis docs say `WAIT` does not make Redis strongly consistent. It blocks until N replicas have the write, which makes a failover more likely to keep it, but failover is best effort and can still promote a replica without it.

</details>

<details>
<summary><strong>M5</strong> · "Redis is strictly single-threaded, so it can only ever use one core."</summary>

Command execution is single-threaded, but Redis is only mostly single-threaded. Background threads handle work such as `UNLINK` frees and fsync, and optional I/O threads read and write client sockets. To use many cores for commands, you still run more instances or shards.

</details>

### 📖 Sources

- Redis, [Persistence](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/) and the default [redis.conf](https://raw.githubusercontent.com/redis/redis/unstable/redis.conf). Covers RDB save points, AOF fsync policies, `appendonly no`, `noeviction` as the default and the threaded I/O note.
- Redis, [Cluster specification](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/) and [Sentinel](https://redis.io/docs/latest/operate/oss_and_stack/management/sentinel/). Covers hash slots, async replication and write loss, cluster failover and the Sentinel quorum.
- Redis, [Key eviction](https://redis.io/docs/latest/develop/reference/eviction/) and [EXPIRE](https://redis.io/docs/latest/commands/expire/). Covers the eviction policies, approximated LRU, and passive and active expiry.
- Redis, [Transactions](https://redis.io/docs/latest/develop/using-commands/transactions/), [Pipelining](https://redis.io/docs/latest/develop/using-commands/pipelining/), [WAIT](https://redis.io/docs/latest/commands/wait/) and [Diagnosing latency](https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/latency/). Covers `MULTI`/`EXEC` without rollback, `WATCH`, pipelining vs scripting, the limits of `WAIT`, and slow commands on the single thread.
- Redis, [Distributed locks](https://redis.io/docs/latest/develop/clients/patterns/distributed-locks/), and Martin Kleppmann, [How to do distributed locking](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html). Covers the token-checked release, Redlock's majority rule, and why fencing tokens matter for correctness.

## 📚 Related Concepts

- [Redis (Core Concepts)](../../CoreConcepts/Redis.md) — the handwritten deep-note companion to this page.
- [Caching](../../CoreConcepts/Caching.md) — cache strategies, eviction, and invalidation that Redis-as-a-cache implements.
- [Distributed Locking](../../CoreConcepts/DistributedLocking.md) — the correctness pitfalls behind the Redis lock pattern.
- [Sharding](../../CoreConcepts/Sharding.md) & [Consistent Hashing](../../CoreConcepts/ConsistentHashing.md) — how hash slots spread keys across a cluster.
- [Scaling Reads](../Patterns/ScalingReads.md) & [Scaling Writes](../Patterns/ScalingWrites.md) — the patterns that address hot keys and read/write load.
- [Kafka](Kafka.md) — the durable, replayable log to reach for when Redis streams aren't enough.
