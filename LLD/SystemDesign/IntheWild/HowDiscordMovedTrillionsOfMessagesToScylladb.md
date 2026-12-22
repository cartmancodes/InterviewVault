# 🗄️ How Discord Moved Trillions of Messages to ScyllaDB

Originally published by Discord Engineering on March 6, 2023

> **Overview**: Discord's trillions of messages had outgrown a 177-node Cassandra cluster whose hot partitions, compaction backlogs, and JVM garbage-collection pauses made reads slow and the cluster fragile to operate. Discord fixed this with two independent moves: replacing Cassandra with ScyllaDB (a C++ reimplementation that removed the GC pauses and made the storage layer faster) and putting Rust data services in front of the database to coalesce duplicate reads for the same channel. The result was 72 nodes instead of 177, and p99 reads falling from a range of 40–125 ms to a steady 15 ms.

## 📋 Table of Contents

- [🧒 Layman's Explanation](#laymans-explanation)
- [🎯 The TLDR](#the-tldr)
- [⚠️ The Problem](#the-problem)
- [🛠️ The Solution](#the-solution)
- [📝 Conclusion](#conclusion)
- [🎓 Key Takeaways](#key-takeaways)
- [📚 Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Picture a huge library where every request for one room's books goes to the same three **clerks (replica nodes)**. When a popular room gets mobbed, those clerks are swamped, and any other request that needs them waits too. Discord made two fixes. It swapped in faster clerks who never take surprise breaks (**ScyllaDB**, which has no JVM garbage-collection pauses). It also added a **front desk (Rust data service)**: when a thousand people ask for the same book at once, the desk sends one runner and hands the same copy to everyone (**request coalescing**). Every request for one room goes to the same desk (**consistent hashing** on channel ID), so duplicates meet and merge.

```mermaid
flowchart LR
    R["Readers<br/>(clients)"] --> D["Front desk<br/>(Rust data service)"]
    D -->|"one runner"| C["Clerks<br/>(ScyllaDB nodes)"]
    C -->|"one copy"| D
    D --> R

    style R fill:#EDE8FA
    style D fill:#FFF6C9
    style C fill:#DDF3EC
```

## 🎯 The TLDR

At the start of 2022, Discord was storing trillions of messages across 177 [Cassandra](https://www.hellointerview.com/learn/system-design/deep-dives/cassandra) nodes. Cassandra was a strong fit for Discord’s write-heavy workload. But the problem was reads, as a popular channel could send thousands of requests to the same partition, overwhelming the nodes and slowing unrelated queries on those same machines. On top of this, compaction backlogs and JVM garbage-collection pauses made the cluster increasingly difficult to operate.

To address the problems inside the database, Discord replaced Cassandra with ScyllaDB, a compatible reimplementation in C++ that removed the JVM garbage-collection pauses and made the storage layer faster and easier to operate.

But a faster database could not stop thousands of people from requesting the same messages at once. For that, Discord put Rust data services in front of the database. Requests for the same channel route to the same service instance, where overlapping reads for the same message are [merged into one database query](https://www.hellointerview.com/learn/system-design/patterns/scaling-reads#how-do-you-handle-millions-of-concurrent-reads-for-the-same-cached-data).

The new cluster runs 72 nodes instead of 177, and p99 reads fell from a range of 40 to 125 milliseconds to a steady 15.

We picked this post because it cleanly separates two problems that are easy to conflate. ScyllaDB made the storage layer faster and easier to operate, while request coalescing reduced how many reads reached it in the first place.

## ⚠️ The Problem

### How Discord stored messages

Discord had stored messages in Cassandra since 2017. By early 2022, the cluster had grown to 177 nodes holding trillions of messages. All Discord messages were stored in a single table that looked like this.

```sql
CREATE TABLE messages (
   channel_id bigint,
   bucket int,
   message_id bigint,
   author_id bigint,
   content text,
   PRIMARY KEY ((channel_id, bucket), message_id)
) WITH CLUSTERING ORDER BY (message_id DESC);
```

In Cassandra, `(channel_id, bucket)` is the partition key, which determines where the messages are stored. A channel is one chat room inside a Discord server, while the `bucket` represents a window of time. Together, they place one channel’s messages from one period into the same partition, replicated across three nodes.

The `message_id` then orders messages within that partition, with the newest messages first.

The time bucket is what keeps any one partition from growing without bound. Without it, every message ever sent in a popular channel would accumulate in the same partition.

> Our Cassandra deep dive uses Discord’s message schema as its worked example, if you want to see this partitioning scheme built up from first principles.

This schema did what it had to in order to distribute the write load across the cluster, but it couldn't make the read traffic evenly distributed. Most live reads for a channel hit its newest bucket, and Discord’s channels vary enormously in popularity. A busy public channel could therefore concentrate thousands of reads on one partition and the three nodes that stored it.

The partition was hot because the data itself was popular, not because Discord had chosen too few buckets. Further sharding could spread the load, but only by making the primary query, reading a channel in order, more complicated.

### How one popular channel slowed unrelated requests

Cassandra is designed to make writes cheap. A new message is appended to a commit log and written to an in-memory structure called a memtable. When that memtable fills, Cassandra flushes it to disk as an immutable file called an SSTable.

Because Cassandra never updates those files in place, the latest version of a row may be spread across the memtable and several SSTables, forcing reads to check multiple places and merge what they find. Periodically, a background process called compaction combines SSTables so future reads have fewer files to inspect.

> We walk through this storage model and its write-over-read tradeoff in our Cassandra deep dive .

Now put thousands of readers on the partition holding a popular channel’s newest messages. Every request lands on the same three replicas, and each replica has to perform the same relatively expensive read work.

![Cassandra partition key and clustering key](assets/PSw1IfqcvZvU.25sogucd19_6_.svg)

Even worse still, those three nodes also stored partitions belonging to thousands of quieter channels. And since Discord ran reads and writes at quorum, meaning each query waited for two of a partition’s three replicas to respond, when a node was overwhelmed by traffic for one popular channel, unrelated queries that also needed that node slowed down behind it.

### Compaction debt and garbage-collection pauses

As if things weren't bad enough, the Cassandra cluster was also becoming increasingly difficult to operate.

As we mentioned, Cassandra depends on that compaction process to keep the number of SSTables under control, but Discord’s cluster regularly fell behind. As more uncompacted files accumulated, reads became slower. Those slower reads consumed more of each node’s resources, leaving even less capacity for compaction and allowing the backlog to grow further.

Simply running compaction more aggressively doesn't solve the problem because compaction competes with live traffic for the same CPU and disk, so increasing it just ends up making latency worse.

To catch up, engineers performed what Discord called the “gossip dance.” They removed one node from service so it could compact without handling live traffic, brought it back, waited for it to replay the writes it had missed, and then repeated the process on the next node.

Cassandra also runs on the JVM, whose garbage collector periodically pauses application work while reclaiming memory. Those pauses appeared as latency spikes, and the worst lasted long enough that operators had to reboot nodes and nurse them back into the cluster. Together, the compaction backlog and garbage-collection pauses made the cluster fragile. Engineers were spending too much time manually keeping it healthy, even before accounting for the hot partitions caused by Discord’s traffic.

## 🛠️ The Solution

### Replacing Cassandra with ScyllaDB

To fix the problems inside the database, Discord replaced Cassandra with ScyllaDB. ScyllaDB uses the same query language and data model as Cassandra, but it is implemented in C++ rather than running on the JVM. That meant Discord could preserve its existing schema while eliminating the garbage collector behind so many of its latency spikes and stability incidents.

ScyllaDB also uses a shard-per-core architecture, where each CPU core handles its own slice of the node’s data and requests. This gave Discord better performance from each machine and made repairs faster, reducing the operational work required to keep the cluster healthy.

But changing databases doesn't eliminate hot partitions. ScyllaDB could make each read cheaper, but it can't stop thousands of people from requesting messages stored in the same partition. To solve that problem, Discord had to reduce how many reads reached the database in the first place.

### Request coalescing

Suppose someone posts an `@everyone` announcement in a huge server and thousands of members open the channel at nearly the same time. Without coalescing, every request independently asks the database for the same message, sending thousands of reads to the same partition.

With coalescing, the first request starts the database query. Any identical request that arrives while that query is still running joins the existing task instead of starting another one. When the database returns the message, the data service sends that same result to everyone waiting.

To pull this off, Discord added a fleet of Rust data services between its API and the database. Business logic remained in the API, while the data services handled database access and provided a place to combine duplicate requests before they reached ScyllaDB.

![Request coalescing](assets/cll5gEqrrI33.39gmt4c-dpwhs.svg)

First, they had to make sure requests for the same data reached the same service instance. They used [consistent hashing](https://www.hellointerview.com/learn/system-design/patterns/realtime-updates#pushing-via-consistent-hashes) with the `channel_id` as the routing key, so requests for a given channel were sent to the same instance even as instances were added or removed.

*The request path with the new routing layer — business logic stays in the API, while consistent hashing on `channel_id` funnels all requests for one channel into a single data-service instance where duplicates can meet:*

```mermaid
graph TB
    subgraph "Client tier"
        C[Thousands of clients<br/>opening the same channel]
    end
    subgraph "API tier"
        API[API<br/>business logic]
    end
    subgraph "Rust data services"
        R{Consistent hash<br/>routing key = channel_id}
        I1[Data service instance A<br/>request coalescing]
        I2[Data service instance B<br/>request coalescing]
    end
    subgraph "Storage"
        DB[(ScyllaDB<br/>shard-per-core<br/>72 nodes)]
    end

    C --> API
    API --> R
    R -->|channel X| I1
    R -->|channel Y| I2
    I1 -->|one merged query| DB
    I2 -->|one merged query| DB

    style C fill:#FCE5EA
    style API fill:#EDE8FA
    style R fill:#FFF6C9
    style I1 fill:#DDF3EC
    style I2 fill:#DDF3EC
    style DB fill:#EAF5FD
```

Once the requests met in the same process, the data service could apply [request coalescing](https://www.hellointerview.com/learn/system-design/patterns/scaling-reads#how-do-you-handle-millions-of-concurrent-reads-for-the-same-cached-data).

A simplified implementation keeps a map from each query key to the task already fetching it:

```rust
// Simplified sketch. get_or_start checks and inserts atomically.
async fn get_message(channel_id: u64, message_id: u64) -> Message {
    let key = (channel_id, message_id);

    let task = in_flight.get_or_start(key, || {
        spawn_query(channel_id, message_id)
    });

    task.subscribe().await
}
```

The data service is the right place to do this because it understands the complete request. ScyllaDB can reuse lower-level work through its caches, but it does not know that two separate RPCs are asking for the same message. The data service sees the shared query key and can merge the requests before either becomes a database read.

Why not just cache the messages? A cache would absorb requests arriving after the first query finished too, but it would also introduce expiration and invalidation. Coalescing is a narrower optimization. It never serves an old result; it only lets requests that overlap share work the database is already doing. Discord gave up some hit rate in exchange for much simpler consistency.

Discord shipped the data services while Cassandra was still the primary store. They didn't eliminate hot partitions entirely, but they wen't a long way towards sharply reducing the duplicate reads hitting them. That made latency incidents less frequent and kept Cassandra manageable while the team finished testing and tuning ScyllaDB.

## 📝 Conclusion

Hot partitions are fundamentally a traffic problem. A popular channel concentrates thousands of reads on whichever partition holds its newest messages. Replacing the database can make each of those reads faster, but it can't stop them from arriving.

That is why Discord needed both parts of the solution. ScyllaDB made the storage layer faster and easier to operate, eliminating the JVM garbage-collection pauses and compaction firefighting that had made Cassandra so difficult to keep healthy. The data services reduced the load reaching that storage layer in the first place.

By routing requests for the same channel to the same service instance, they created one place where duplicate reads could meet. Any identical requests that overlapped while a query was running could then share the same result instead of each hitting the database separately. This was already reducing hot-partition incidents while Cassandra was still the primary store, before the migration to ScyllaDB was complete.

The broader lesson is that a faster database and less database work solve different problems. ScyllaDB made each read cheaper. Consistent hashing and request coalescing reduced how many reads Discord needed to perform at all. Together, they brought the cluster from 177 nodes to 72 and reduced p99 read latency from a range of 40 to 125 milliseconds to a steady 15.

*The two independent changes and their combined outcome:*

```mermaid
graph LR
    B["Before<br/>177 Cassandra nodes<br/>hot partitions · quorum stalls<br/>compaction debt · JVM GC pauses<br/>p99 40–125 ms"]
    S["Replace the database<br/>ScyllaDB in C++<br/>no GC pauses · shard-per-core<br/>each read cheaper"]
    D["Reduce the reads<br/>Rust data services<br/>consistent hashing on channel_id<br/>request coalescing"]
    A["After<br/>72 nodes<br/>p99 steady 15 ms"]

    B --> S
    B --> D
    S --> A
    D --> A

    style B fill:#FCE5EA
    style S fill:#FFF6C9
    style D fill:#FFF6C9
    style A fill:#DDF3EC
```

[Read the original at Discord Engineering](https://discord.com/blog/how-discord-stores-trillions-of-messages)

## 🎓 Key Takeaways

- **Hot partitions are a traffic problem, not a schema problem.** A popular channel concentrates thousands of reads on the three replicas holding its newest bucket — adding more buckets only complicates the primary "read a channel in order" query without removing the underlying demand.
- **A faster database and less database work solve different problems.** ScyllaDB made each read cheaper; consistent hashing plus request coalescing reduced how many reads reached the database at all. Discord needed both.
- **ScyllaDB removed the JVM tax.** Being a C++ reimplementation of Cassandra's data model and query language, it kept Discord's existing schema while eliminating the garbage-collection pauses behind so many latency spikes, and its shard-per-core design cut operational firefighting.
- **Request coalescing bounds duplicate reads to N.** Routing every request for a channel to the same instance (consistent hashing on `channel_id`) lets identical in-flight requests share one query — so millions of simultaneous readers collapse to at most one database read per service instance.
- **Coalescing was chosen over caching to keep consistency simple.** Unlike a cache, coalescing never serves a stale result and needs no expiration or invalidation; it only lets requests that overlap in time share work the database is already doing.
- **The two changes were decoupled.** The data services shipped while Cassandra was still the primary store, reducing hot-partition incidents before the ScyllaDB migration was even complete — and took the cluster from 177 nodes to 72.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: Wide-Column Storage and Routing

<details>
<summary><strong>Q1 · Mid</strong> · Discord's messages table uses <code>(channel_id, bucket)</code> as the partition key and <code>message_id</code> as the clustering key. What does each part do, and why is there a bucket?</summary>

The **partition key** decides which nodes store a row: all messages for one channel and one time bucket live together, replicated on three nodes. The **clustering key** sorts rows inside that partition, so `message_id` keeps messages newest first and a channel read is one range scan. Message IDs are **Snowflakes**, so sorting by ID is sorting by time. The **bucket** is a static time window that stops a busy channel from growing one unbounded partition. In 2017 Discord sized it at about 10 days of messages, which kept even the largest channels under 100 MB per partition.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · Why are writes cheap and reads more expensive in Cassandra?</summary>

Cassandra is built on a **log-structured merge (LSM) tree**. A write is appended to the commit log and added to an in-memory **memtable**, with no read first. Full memtables are flushed to disk as immutable **SSTables**. Because nothing is updated in place, the current version of a row can be spread across the memtable and several SSTables, so a read may have to check several of them and merge the results. **Bloom filters** let it skip SSTables that cannot hold the key, but cannot avoid the ones that do. Background **compaction** merges SSTables to keep reads fast, at the cost of extra disk and CPU work.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Discord read and wrote at quorum with a replication factor of 3. What does that mean, and why pick it?</summary>

**Quorum** means a majority of replicas must answer: 2 of 3 here. If both writes and reads use quorum, any read set overlaps any write set in at least one replica (W + R > RF), so a read sees the latest acknowledged write. The cost is that every query waits on more than one node. When one replica is overloaded, any query whose quorum includes it slows down too. That is how a hot channel at Discord dragged down unrelated channels stored on the same nodes.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What is consistent hashing, and why use it instead of <code>hash(key) mod N</code>?</summary>

**Consistent hashing** places nodes and keys on the same hash ring, and each key belongs to the next node around the ring. With `hash mod N`, adding or removing one node changes N and remaps almost every key. With a ring, only the keys next to the changed node move. Cassandra uses it to place partitions on nodes. Discord also used it to route requests: hashing on `channel_id` sends a channel to the same data service instance even while instances are added or removed.

</details>

### 🔥 Storage Model and Hot Partitions

<details>
<summary><strong>Q5 · Mid</strong> · What is a hot partition, and why did one popular channel slow down unrelated queries at Discord?</summary>

A **hot partition** is one partition that receives far more traffic than the rest. Most live reads hit a channel's newest bucket, and popular channels draw thousands of reads, all landing on the same three replicas. Those nodes also held partitions for thousands of quiet channels. Because reads and writes ran at quorum (two of three replicas), an overwhelmed node slowed every query that needed it, including unrelated ones.

</details>

<details>
<summary><strong>Q6 · Senior</strong> · A teammate says to fix the hot partition by adding more buckets. Why did Discord not do that?</summary>

The partition was hot because the data was popular, not because there were too few buckets. Live reads still target the newest data, so demand stays concentrated. More buckets could spread the load only by making the main query, reading a channel in order, more complicated. The cheaper fix was to **cut the number of reads that reach the database**.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · What did moving from Cassandra to ScyllaDB change, and what did it not change?</summary>

**ScyllaDB** is a Cassandra-compatible database written in C++, so Discord kept its CQL schema and data model. What changed:

- **No garbage collector.** JVM GC pauses had caused latency spikes, and the worst ones forced operators to reboot nodes by hand.
- **Shard-per-core.** Each CPU core owns its own slice of data and requests and talks to other cores by message passing, not shared locks. That gave better performance per machine, better workload isolation and faster repairs.

What did not change: hot partitions. A popular channel still sends its reads to one partition, so Discord also had to cut how many reads reached the database. Before migrating, ScyllaDB also had to add fast reverse queries (scanning against the table's sort order), which Discord needed.

</details>

### 🔧 Coalescing and Routing

<details>
<summary><strong>Q8 · Mid</strong> · What is request coalescing, and when does it help?</summary>

The first request for a key starts the database query. Identical requests arriving while it runs join that task, and all of them get the same result when it returns. In Discord's data services, the first request spins up a worker task and later requests subscribe to it. It helps when many clients ask for the same data at nearly the same moment, such as an `@everyone` announcement in a huge server. It does nothing for requests that do not overlap in time.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Why did Discord route requests by <code>channel_id</code> with consistent hashing before coalescing?</summary>

Coalescing only works inside one process, so duplicate requests must arrive at the same instance. Hashing on `channel_id` sends every request for a channel to the same data service instance. **Consistent hashing** keeps that mapping stable as instances are added or removed. With random routing, duplicates would spread across instances and each instance would still send its own query. With routing, the database sees one in-flight read per message instead of one per instance.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Why coalescing instead of putting a cache in front of ScyllaDB?</summary>

A cache would also absorb requests that arrive after the first query finished, but it brings expiration and invalidation. Coalescing never serves an old result. It only lets overlapping requests share work already in flight. Discord accepted a lower hit rate in exchange for much simpler consistency. The data service is also the right place because it sees that two separate RPCs want the same message, which the database cannot tell.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · Walk through what happens when thousands of members open a channel right after an <code>@everyone</code> post.</summary>

Each client request hits the API, which holds the business logic. The API routes it by `channel_id` to one Rust data service instance. The data services hold no business logic, roughly one gRPC endpoint per database query. The first request starts one query for the message against its partition. Every identical request that arrives before it returns subscribes to the same in-flight task. When the database answers, the instance sends that one result to all waiting requests. Thousands of reads become one.

</details>

### 🏗️ Migration and Operations

<details>
<summary><strong>Q12 · Staff</strong> · Why could Discord not fix the Cassandra compaction backlog by running compaction harder?</summary>

Compaction competes with live traffic for the same CPU and disk, so more compaction makes latency worse. The backlog is also a feedback loop. More uncompacted SSTables make reads slower, slower reads use more node resources, and that leaves less capacity for compaction. Engineers fell back on the manual "gossip dance": take a node out of rotation to compact, bring it back to pick up the writes it missed through **hinted handoff**, then repeat on the next node. That was operational toil, which is part of why they changed databases.

</details>

<details>
<summary><strong>Q13 · Staff</strong> · Why did Discord ship the data services while Cassandra was still the primary store?</summary>

The two changes were independent, so they could ship separately. Coalescing cut duplicate reads against hot partitions even on Cassandra. Hot partitions still happened, just less often, which bought the team time to finish testing and tuning ScyllaDB. Splitting the work also reduces risk, because each change can be judged on its own results. The headline numbers came with the ScyllaDB cluster: 72 nodes instead of 177 (9 TB of disk each, up from about 4 TB), and p99 for fetching historical messages fell from 40 to 125 ms to a steady 15 ms.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · How did Discord move trillions of messages to ScyllaDB without downtime?</summary>

- **Dual-write.** New messages went to both Cassandra and ScyllaDB from the start.
- **Backfill fast.** The Spark migrator was estimated at three months. The team extended its Rust data service library into a migrator that read token ranges, checkpointed progress in SQLite and wrote at up to 3.2 million messages per second. The new estimate was nine days, so they dropped the plan to cut over by time and moved everything at once.
- **Clean up the tail.** The run stalled at 99.9999% because the last token ranges held huge runs of tombstones Cassandra had never compacted. Compacting that range finished it.
- **Validate before the switch.** A small share of reads went to both databases and the results were compared. ScyllaDB became the primary in May 2022.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · What failure modes would you worry about in the coalescing layer? The post does not cover this.</summary>

This is design reasoning, not something the post describes. If a data service instance dies, consistent hashing remaps its channels to other instances and in-flight requests must be retried. If the shared query fails, every request waiting on it fails together, so callers need retries with some jitter. A single very hot channel still funnels all its traffic through one instance, so that instance's capacity becomes the limit. Coalescing bounds database reads per instance but does not shrink the request volume the instance itself must handle.

</details>

### 📖 Sources

- Discord Engineering (Bo Ingram), [How Discord Stores Trillions of Messages](https://discord.com/blog/how-discord-stores-trillions-of-messages). The primary source: the Cassandra troubles, the Rust data services with coalescing and consistent-hash routing, the migration and the before and after figures.
- Discord Engineering, [How Discord Stores Billions of Messages](https://discord.com/blog/how-discord-stores-billions-of-messages). The 2017 post: why Cassandra, partition and clustering keys, Snowflake IDs, the 10-day buckets kept under 100 MB, and tombstones.
- Apache Cassandra, [Storage Engine](https://cassandra.apache.org/doc/latest/cassandra/architecture/storage-engine.html). The LSM write path: commit log, memtables, immutable SSTables and compaction.
- Apache Cassandra, [Dynamo](https://cassandra.apache.org/doc/latest/cassandra/architecture/dynamo.html). Consistent hashing on a token ring, replication factor, consistency levels and why quorum reads see quorum writes.
- Seastar, [Shared-nothing Design](https://seastar.io/shared-nothing/). The one-thread-per-core, message-passing model behind ScyllaDB's shard-per-core architecture.

## 📚 Related Concepts

- [Cassandra](../DeepDives/Cassandra.md) — the LSM/SSTable/memtable storage model, compaction, and the partition-key + clustering-key scheme this post builds on.
- [Scaling Reads](../Patterns/ScalingReads.md) — request coalescing and other techniques for handling many concurrent reads of the same data.
- [Real-Time Updates](../Patterns/Real-TimeUpdates.md) — pushing/routing via consistent hashing so related requests land on the same instance.
- [Consistent Hashing](../../CoreConcepts/ConsistentHashing.md) — the routing scheme that keeps a channel pinned to one data-service instance as instances scale.
- [Sharding](../../CoreConcepts/Sharding.md) — partitioning data across nodes and why hot partitions arise from skewed traffic.
- [Data Modeling](../CoreConcepts/DataModeling.md) — partition keys vs. clustering keys and time-bucketing to bound partition growth.
