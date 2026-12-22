# 🔄 Consistent Hashing

> **Overview**: Consistent hashing is a foundational algorithm for distributing data across a cluster of servers. Its whole reason for existing is to solve one painful problem: when you add or remove a node, naive modulo hashing reshuffles *almost every* key, but consistent hashing arranges nodes and data on a circular "hash ring" so only a small, bounded fraction of keys move. It powers systems like Cassandra, DynamoDB, and CDNs, and shows up in any interview where you distribute data across databases, caches, or message brokers.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [Consistent Hashing via an Example](#consistent-hashing-via-an-example)
- [Consistent Hashing in the Real World](#consistent-hashing-in-the-real-world)
- [When to use Consistent Hashing in an Interview](#when-to-use-consistent-hashing-in-an-interview)
- [Conclusion](#conclusion)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

What problem does consistent hashing solve, how does it work, and how can you use it in an interview.

Watch the author walk through the problem step-by-step

Watch the author walk through the problem step-by-step

While preparing for system design interviews I'm sure you've come across consistent hashing. It's a foundational algorithm in distributed systems that is used to distribute data across a cluster of servers.

There are quite literally thousands of resources online that explain it, yet somehow I find the majority are overly academic.

In this deep dive, we'll give a hyper focused overview of consistent hashing, including the problem it solves, how it works, and how you can use it in your interviews.

## 🧒 Layman's Explanation

Imagine a coat check at a huge event. The simple system divides your ticket number by the number of hooks and uses the remainder as your hook (**modulo hashing**). It works until someone adds one more hook, and then the math changes for everybody, so nearly every coat has to be re-hung. Consistent hashing fixes this by arranging the hooks around a **circular wall** (the **hash ring**). Your ticket lands somewhere on the wall, and you walk **clockwise** to the next hook, which is where your coat hangs. Add a hook and only the coats between it and the previous hook move. Give each attendant several hooks scattered around the wall (**virtual nodes**), and when one attendant leaves, their coats spread across many neighbors instead of piling onto one.

```mermaid
flowchart LR
    T["Coat ticket<br/>(hashed key)"] --> W["Circular wall<br/>(hash ring)"]
    W --> H["Next hook clockwise<br/>(owning node)"]
    A["Attendant with several hooks<br/>(server with virtual nodes)"] --> H
    H --> L["If one leaves, coats spread<br/>across many neighbors<br/>(even rebalancing)"]
    style T fill:#f3e5f5
    style W fill:#FFE4B5
    style H fill:#e1f5ff
    style A fill:#e1f5ff
    style L fill:#90EE90
```

## 🎯 Consistent Hashing via an Example

The journey below traces the whole arc of this page — from a single database, to sharding, to a naive scheme that breaks on every membership change, to the ring and virtual nodes that fix it:

```mermaid
graph LR
    A["Single DB<br/>handles all load"] --> B["Shard across<br/>many DBs"]
    B --> C["Modulo hashing<br/>hash(id) % N"]
    C -->|"add/remove a node<br/>reshuffles ~all keys"| D["Consistent<br/>Hash Ring<br/>walk clockwise"]
    D -->|"one neighbor<br/>gets overloaded"| E["Virtual Nodes<br/>even load spread"]

    style A fill:#EAF5FD
    style B fill:#FFF6C9
    style C fill:#FCE5EA
    style D fill:#FFF6C9
    style E fill:#DDF3EC
```

Let's build up our intuition via a motivating example.

Imagine you're designing a ticketing system like TicketMaster. Initially, your system is simple:

- One database storing all event data
- Clients making requests to fetch event information
- Everything works smoothly at first

![Client Server Database](assets/hxu2qcuU0ilH.0ke4y1r6opcss.svg)

But success brings challenges. As your platform grows popular and hosts more events, a single database can no longer handle the load. You need to distribute your data across multiple databases – a process called [sharding](https://www.hellointerview.com/learn/system-design/core-concepts/sharding).

![Sharding](assets/d79abC8D0oM9.0rglhcl744h6w.svg)

The question we need to answer is: **How do we know which events to store on which database instance?**

### First Attempt: Simple Modulo Hashing

The most straightforward approach to distribute data across multiple databases is modulo hashing.

1. First, we take the event ID and run it through a hash function, which converts it into a number
2. Then, we take that number and perform the modulo operation (%) with the number of databases
3. The result tells us which database should store that event

![Modulo Hashing](assets/WPVMxzwjqECM.1z7cg7fbua4xg.svg)

In code, it looks like this:

```
database_id = hash(event_id) % number_of_databases
```

For a concrete example with 3 databases:

```
Event #1234 → hash(1234) % 3 = 1 → Database 1
Event #5678 → hash(5678) % 3 = 0 → Database 0
Event #9012 → hash(9012) % 3 = 2 → Database 2
```

Great! This works well, until you run into a few problems.

The first problem comes when you want to add a fourth database instance. To do so, you naively think that all you need to do is run the modulo operation with 4 instead of 3.

```
database_id = hash(event_id) % 4
```

You change the code, and push to production but then your database activity goes through the roof! Not just for the fourth database instance either, but for all of them.

What happened was the change in the hash function did not only impact data that should be stored on the new instance, but it changed which database instance almost _every_ event was stored on.

![Issue adding a Node](assets/assMxUcKI1rJ.0p-i9qiss4026.svg)

For example, event #1234 used to map to database 1, but now, `hash(1234) % 4 = 0` so that data instead needs to be moved to database 0.

This means the data needs to be moved from database 1 to database 0. This isn't an isolated case - most of your data needs to be redistributed across all database instances, causing massive unnecessary data movement. This causes huge spikes in database load and means users are either unable to access data or they experience slow response times.

Let's look at another problem with simple modulo hashing.

Imagine a database went down. This could be due to anything from a hardware failure to a software bug. In any case, we need to remove it from the pool of databases and redistribute the data across the remaining instances until we can pull a new one online.

Our hash function now changes from `database_id = hash(event_id) % 3` to `database_id = hash(event_id) % 2` and we run into the exact same redistribution problem we had before.

![Issue removing a Node](assets/AD4zdHOdkvou.0hc6-13vqc_fd.svg)

Clearly simple modulo hashing isn't cutting it. Enter, **Consistent Hashing**.

### Consistent Hashing

Consistent hashing is a technique that solves the problem of data redistribution when adding or removing a instance in a distributed system. The key insight is to arrange both our data and our databases in a circular space, often called a "hash ring."

Here's how it works:

1. We first create a hash ring with a fixed number of points. To keep it simple, let's say 100.
2. We then place our database nodes on the hash ring. In the case where we have 4 databases, we could put them at points 0, 25, 50, and 75.
3. In order to know which database an event should be stored on, we first hash the event ID like we did before, but instead of using modulo, we just find the hash value on the ring and then move clockwise until we find a database instance.

> 💡 In reality, a hash ring usually has a hash space of 0 to 2^32 - 1 not 0-100, but the concept is the same.

How did this solve our problem? Let's look at what happens when we add or remove a database:

**Adding a Database (Database 5)**
Let's say we add a fifth database at position 90 on our ring. Now:

- Only events that hash to positions between 75 and 90 need to move
- These events were previously going to DB1 (at position 0)
- All other events stay exactly where they are!

![Hash Ring with DB5 added](assets/tIMVd3-xeV8n.3atsz08dmw67v.svg)

Whereas before almost all data needed to be redistributed, with consistent hashing, we're only moving about 60% of the events that were on DB1 (the 75-90 range, which is 15 out of DB1's 25-unit span), or roughly 15% of all our events.

**Removing a Database**
Similarly, if Database 2 (at position 25) fails:

- Only events that were mapped to Database 2 need to move
- These events will now map to Database 3 (at position 50)
- Everything else stays put

![Hash Ring with DB2 removed](assets/kuuYPX3Z3C-g.3935pl87w1djg.svg)

#### Virtual Nodes

We've made good progress, but there is still just one problem. In our example above where we removed database 2, we had to move all events that were stored on database 2 to database 3. Now database 3 has 2x the load of database 1 and database 4. We'd much prefer if we could spread the load more evenly so database 3 wasn't overloaded.

The solution is to use what are called "virtual nodes". Instead of putting each database at just one point on the ring, we put it at multiple points by hashing different variations of the database name.

![Hash Ring with Virtual Nodes](assets/c4QXQ-8FZC_W.3zu-s0zd1-05j.svg)

For example, instead of just hashing "DB1" to get position 0, we hash "DB1-vn1", "DB1-vn2", "DB1-vn3", etc., which might give us positions 20, 35, 65 and so on. We do this for each database, which results in the virtual nodes being naturally intermixed around the ring.

Now when Database 2 fails:

- The events that were mapped to "DB2-vn1" will be redistributed to Database 1
- The events that were mapped to "DB2-vn2" will go to Database 3
- The events that were mapped to "DB2-vn3" will go to Database 4
- And so on...

This means the load from the failed database gets distributed much more evenly across all remaining databases instead of overwhelming just one neighbor. The more virtual nodes you use per database, the more evenly distributed the load becomes.

Virtual nodes also help when adding a new database. Without virtual nodes, a new node only takes load from its single clockwise neighbor. With virtual nodes, the new node's virtual positions are spread around the ring, so it absorbs a small chunk of data from multiple existing nodes. This gives you a much more balanced cluster from the start, rather than only relieving one overloaded neighbor.

### Addressing Hot Spots

Even with virtual nodes distributing data evenly, hot spots can still occur. A hot spot is when one node gets a disproportionate amount of traffic because certain keys are far more popular than others. Think of a ticketing system where a Taylor Swift concert generates 100x the reads of any other event.

Consistent hashing doesn't solve this on its own since it distributes keys evenly, not traffic. Here are a few strategies that real systems use:

- Read replicas: Replicate popular keys across multiple nodes and load-balance reads among them. This is the most common approach.
- Key-space salting: Append a random suffix to hot keys (e.g., `taylor-swift-{0..9}`) so they hash to different nodes. Reads then scatter across those nodes and get aggregated.
- Adaptive rebalancing: Monitor traffic in real-time and move specific key ranges off overloaded nodes. This is operationally complex but some systems (like DynamoDB) do it automatically.

```mermaid
graph TB
    HK["🔥 Hot Key<br/>e.g. Taylor Swift event<br/>100x reads"] --> S1["Read Replicas<br/>copy key to many nodes<br/>load-balance reads"]
    HK --> S2["Key-space Salting<br/>taylor-swift-{0..9}<br/>scatter + aggregate"]
    HK --> S3["Adaptive Rebalancing<br/>move hot ranges<br/>off busy nodes"]

    style HK fill:#FCE5EA
    style S1 fill:#DDF3EC
    style S2 fill:#FFF6C9
    style S3 fill:#FFF6C9
```

In an interview, the key distinction to make is: virtual nodes prevent structural imbalance (uneven key distribution), while replication and key salting prevent workload imbalance (uneven traffic).

### Data Movement in Practice

> Consistent hashing tells you where data should live, but it doesn't magically teleport terabytes of data when a node goes down. In practice, most distributed databases use replication alongside consistent hashing to handle failures without moving data at all. For example, DynamoDB replicates each partition across three availability zones. When a primary node fails, a replica is promoted via a consensus algorithm like Raft, and no data needs to move. Cassandra works similarly, replicating data to N consecutive nodes on the ring so reads can be served from surviving replicas. Data movement really only happens during planned membership changes like adding capacity or permanently replacing a node to restore the replication factor. Even then, consistent hashing ensures only a bounded fraction of keys need to be re-replicated, not the entire dataset.

## 🏭 Consistent Hashing in the Real World

While our example focused on scaling a database, note that consistent hashing applies to any scenarios where you need to distribute data across a cluster of servers. This cluster could be databases, sure, but they could also be caches, message brokers, or even just a set of application servers.

We see consistent hashing (or variations of it) used in many heavily relied on, scaled, systems. For example:

1. [Apache Cassandra](https://www.hellointerview.com/learn/system-design/deep-dives/cassandra): Uses consistent hashing to distribute data across the ring
2. [Amazon's DynamoDB](https://www.hellointerview.com/learn/system-design/deep-dives/dynamodb): Uses consistent hashing under the hood for partition placement
3. [Content Delivery Networks (CDNs)](https://en.wikipedia.org/wiki/Content_delivery_network): Use consistent hashing to determine which edge server should cache specific content

> 💡 Not every distributed system uses consistent hashing. Redis Cluster, for example, uses a fixed hash slot approach instead. It divides the key space into 16,384 slots using CRC16(key) mod 16384 and assigns ranges of slots to nodes. This is simpler to reason about, though it requires more coordination when rebalancing. The choice between consistent hashing and fixed hash slots is a real design trade-off you might discuss in an interview.

## 🎤 When to use Consistent Hashing in an Interview

Most modern distributed systems handle [sharding](https://www.hellointerview.com/learn/system-design/core-concepts/sharding) and data distribution for you. When designing a system using DynamoDB, Cassandra, etc you typically just need to mention that these systems use consistent hashing (or a form of it) under the hood to handle scaling.

However, consistent hashing becomes a crucial topic in infrastructure-focused interviews where you're asked to design distributed systems from scratch. Here are the common scenarios:

1. Design a distributed database
2. Design a distributed cache
3. Design a distributed message broker

In these deep infrastructure interviews, you should be prepared to explain several key concepts:

1. Why consistent hashing beats simple modulo-based [sharding](https://www.hellointerview.com/learn/system-design/core-concepts/sharding) for data distribution
2. How virtual nodes improve load balancing across the cluster
3. Strategies for handling node failures and additions
4. How hot spots arise and techniques to mitigate them (replication, key salting)
5. The relationship between consistent hashing and replication for fault tolerance

The key is recognizing when to go deep versus when to simply acknowledge that existing solutions handle this complexity for you. Most system design interviews fall into the latter category!

## 📝 Conclusion

Consistent hashing is one of those algorithms that revolutionized distributed systems by solving a seemingly simple problem: how to distribute data across servers while minimizing redistribution when the number of servers changes.

While the implementation details can get complex, the core concept is beautifully simple - arrange everything in a circle and walk clockwise. This elegant solution is now built into many of the distributed systems we use daily, from DynamoDB to Cassandra.

One thing to keep in mind: the term "consistent hashing" gets used loosely in practice. As Martin Kleppmann points out in Designing Data-Intensive Applications, some systems that claim to use consistent hashing actually use variations like hash-based partitioning with fixed slot ranges. The core principle of minimizing data movement during rebalancing is what matters, even if the exact implementation differs from the textbook ring approach.

In your next system design interview, remember: you usually don't need to implement consistent hashing yourself. Just know when it's being used under the hood, and save the deep dive for those infrastructure-heavy questions where it really matters.

Answer the question below to find your gaps.

Get a quick-reference sheet for this topic, perfect for last-minute review.

## 🎓 Key Takeaways

- **The problem it solves:** simple modulo hashing (`hash(id) % N`) reshuffles almost every key whenever a node is added or removed, causing massive, unnecessary data movement.
- **The core trick:** place both nodes and data on a circular hash ring and walk clockwise to find the owning node — adding/removing a node only moves the keys in one arc, a bounded fraction of the total.
- **Virtual nodes fix imbalance:** hashing each node to many points on the ring spreads a departing (or arriving) node's load evenly across all neighbors instead of dumping it on one.
- **Even keys ≠ even traffic:** consistent hashing balances *keys*, not load. Hot spots still need read replicas, key-space salting, or adaptive rebalancing.
- **It doesn't move data by itself:** real systems pair it with replication (DynamoDB across AZs, Cassandra to N consecutive nodes) so failures promote a replica instead of shuffling terabytes.
- **Interview judgment:** for DynamoDB/Cassandra-backed designs just name-drop it; go deep only for from-scratch distributed databases, caches, or message brokers.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What problem does consistent hashing solve?</summary>

When data is spread over many nodes, every client needs a rule that says which node owns a key. **Consistent hashing** is a rule where adding or removing a node moves only a small share of the keys, roughly one node's worth, instead of nearly all of them. That matters because every moved key is a copy for a database or a cache miss for a cache. For example, if one server in a 10-server cache dies, plain modulo (switching from `% 10` to `% 9`) sends about 90% of keys to a different server, so nearly every read misses at once. A balanced ring moves only the dead server's keys, about 10%.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · You shard events across 3 databases with <code>hash(event_id) % 3</code> and now add a fourth. What goes wrong?</summary>

Changing the modulus to 4 does not just assign data to the new database. It changes which database **almost every** event maps to, about three quarters of them. For example, if event 1234 hashes to 987654, it sat on database 0 under `% 3` and now belongs on database 2 under `% 4`. That data has to be copied across all instances, which causes huge spikes in database load and slow or failed reads. Removing a database has the same problem, such as going from `% 3` to `% 2`.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Explain how consistent hashing finds the database for a key.</summary>

Both the data and the databases are placed on a circular **hash ring**. In a simple example the ring has 100 points and four databases sit at 0, 25, 50 and 75. To place an event, hash its ID to a point on the ring, then move **clockwise** until you reach a database, wrapping past the top back to 0. Real rings use a far larger hash space, such as 0 to 2^32 - 1, but the idea is the same.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What is a virtual node, and why not give each server a single point on the ring?</summary>

A **virtual node** is one of many ring positions (tokens) owned by the same physical server. With one random point per server, the arcs between servers come out uneven, so some servers own far more keys than others, and a failed server's whole arc lands on one neighbor. Many points per server average out the arc sizes and scatter each server's ranges among many neighbors. They also let you weight servers: give a machine with twice the capacity twice as many virtual nodes.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · Why hash the key at all, instead of giving event IDs 1 to 1,000,000 to the first database and the next million to the second?</summary>

A good hash spreads keys **evenly and unpredictably** over the ring, whatever their values look like. Range assignment follows the data's shape instead: new events get the highest IDs, so all fresh writes and hot reads land on the newest range and its single database. Hashing removes that hot spot. The cost is that neighboring keys end up on different nodes, so a range query such as "events 500 to 600" has to ask every node.

</details>

### 🔁 From Modulo to the Ring

<details>
<summary><strong>Q6 · Senior</strong> · On the 100-point ring with databases at 0, 25, 50 and 75, you add a fifth at position 90. How much data moves?</summary>

Only events hashing between 75 and 90 move, and they come from the database at 0 (DB1), which owned the 75-100 arc. That range is 15 of DB1's 25-unit span, so about **60% of DB1's events**, or roughly **15% of all events**. Everything else stays put. With modulo hashing, almost all data would move. That bounded fraction is the point of the technique.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · Database 2 (at position 25) dies. What happens with plain consistent hashing, and why do virtual nodes help?</summary>

Without virtual nodes, all of its events move to the next database clockwise (database 3 at position 50), which then has **2x the load** of databases 1 and 4. With **virtual nodes**, each database sits at many ring points (hash "DB1-vn1", "DB1-vn2" and so on), so DB2's ranges are scattered. Its events go to DB1, DB3, DB4 and others, so the load spreads across all remaining databases rather than overwhelming one neighbor. More virtual nodes per database give a more even distribution.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · Going from N to N+1 nodes, what fraction of keys moves with modulo hashing, and what fraction with a balanced ring?</summary>

With modulo, a key stays put only if `h % N` equals `h % (N+1)`, which holds for about 1 key in N+1. So about **N/(N+1)** of the keys move: 75% going from 3 to 4 nodes, about 91% going from 10 to 11. With a balanced ring, only the keys the new node takes over move, about **1/(N+1)** of them. That is the minimum possible, because the new node has to receive its fair share from somewhere.

</details>

### ⚖️ Balance and Hot Spots

<details>
<summary><strong>Q9 · Senior</strong> · Do virtual nodes help when you add a node, not just when you lose one?</summary>

Yes. Without them, a new node takes load only from its single clockwise neighbor. With virtual nodes, its positions are spread around the ring, so it absorbs a small chunk from **many** existing nodes. You get a balanced cluster from the start instead of just relieving one overloaded neighbor.

</details>

<details>
<summary><strong>Q10 · Staff</strong> · One Taylor Swift event gets 100x the reads of any other, and one node is overloaded even with virtual nodes. What do you do?</summary>

Consistent hashing distributes **keys** evenly, not **traffic**, so this is a hot spot. Virtual nodes fix structural imbalance (uneven key distribution), while replication and salting fix workload imbalance (uneven traffic). The options: **read replicas** of the popular key with reads load-balanced (the most common approach), **key-space salting** (for example `taylor-swift-{0..9}` so the copies hash to different nodes, with reads scattered and aggregated) and **adaptive rebalancing**, which moves hot ranges off busy nodes. The last one is operationally complex, though DynamoDB does a version of it automatically by splitting busy partitions.

</details>

<details>
<summary><strong>Q11 · Mid</strong> · Where is consistent hashing used in real systems?</summary>

Amazon's original **Dynamo** store used a ring with virtual nodes, and **Cassandra** is built the same way. CDNs and distributed caches use it to decide which server holds a piece of content. It applies to any cluster you need to spread data over: databases, caches, message brokers or even a set of application servers. Not every famous system does, though. DynamoDB hashes the partition key into key-range partitions tracked by a metadata service, and Redis Cluster uses fixed hash slots.

</details>

### 🏭 In Practice

<details>
<summary><strong>Q12 · Staff</strong> · A node in a Cassandra or DynamoDB cluster fails. Does the partitioning scheme mean terabytes of data get moved?</summary>

Usually not. The placement scheme says where data should live, but real systems pair it with **replication**. DynamoDB keeps each partition's replicas in different availability zones, and if the leader fails, the group elects a new one with Multi-Paxos, so no data moves. Cassandra replicates to N distinct nodes clockwise on the ring, so reads continue from survivors. Data movement mainly happens during planned membership changes, such as adding capacity or permanently replacing a node to restore the replication factor. Even then, only a bounded fraction of keys has to be re-replicated.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · With a replication factor of 3 on a ring with virtual nodes, how do you choose a key's three replicas?</summary>

Hash the key, walk clockwise and take the next **three distinct physical nodes**. The first is the owner, and the next two hold copies. The word "distinct" matters: with virtual nodes, the next three ring positions can belong to the same machine, and three copies on one box is one failure from data loss. Dynamo calls the result the **preference list** and builds it by skipping positions owned by a node already on the list. It keeps a few extra nodes on the list, so writes can go elsewhere while a replica is down.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · Redis Cluster does not use a hash ring. How does it distribute keys, and how would you compare the two approaches?</summary>

Redis Cluster uses **fixed hash slots**: the key space is divided into 16,384 slots computed as `CRC16(key) mod 16384`, and ranges of slots are assigned to nodes. A client sent to the wrong node gets a `MOVED` redirect and updates its slot map. Slots are simple to reason about, and resharding means moving whole slots between nodes, but that move is an explicit operation rather than something the ring does automatically on membership changes. The term "consistent hashing" is used loosely. What matters is the principle of minimizing data movement during rebalancing.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · You are building a distributed cache from scratch. How does a client find the node for a key quickly, and what does adding more virtual nodes cost?</summary>

Keep the ring as a **sorted list of positions**, each pointing to its node (one entry per virtual node). Hash the key, **binary-search** for the first position at or after it, and wrap to the first entry if you run off the end. That is O(log n) in the number of ring entries, and every client can hold the list locally. More virtual nodes give a more even distribution, but the list gets bigger and every membership change touches more entries. In a replicated store each extra token also shares data with more peers, so more combinations of node failures can take some range offline. That is why Cassandra moved from 256 random tokens per node to 16 placed by an allocation algorithm.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · What alternatives to the ring exist for mapping keys to nodes, and when would you pick one?</summary>

- **Rendezvous (highest random weight) hashing**: score every node with `hash(key, node)` and pick the highest. Removing a node moves only its keys, and no ring is stored, but each lookup costs time proportional to the number of nodes.
- **Jump consistent hash**: a few lines of arithmetic map a key to a bucket number with no stored state and better balance than a ring. It only works when buckets are numbered 0 to N-1 and grow or shrink at the end, so it suits replicated storage shards, not caches whose servers come and go.
- **Fixed slots**, as in Redis Cluster: a fixed number of slots, with a table mapping slots to nodes.

A ring that balances well needs many points per node, so these trade that memory for lookup time or flexibility.

</details>

### 🪤 Spot the Mistake

Each claim below is common in consistent-hashing explainers, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "Add a fourth database to three and modulo hashing moves about 90% of the data."</summary>

The fraction that moves going from N to N+1 nodes is about N/(N+1). For 3 to 4 that is about **75%**. The 90% figure fits going from 10 to 11 nodes. The point stands either way: modulo moves most keys, while a balanced ring moves about 1/(N+1).

</details>

<details>
<summary><strong>M2</strong> · "Cassandra gives every node 256 virtual nodes by default."</summary>

That was the old default, when tokens were picked at random and many were needed for balance. Many tokens per node couple each node to many neighbors, which raises the chance that some range loses availability when several nodes fail. Current Cassandra ships with `num_tokens: 16` and a token allocation algorithm that places those few tokens for an even spread.

</details>

<details>
<summary><strong>M3</strong> · "DynamoDB uses the consistent-hash ring from the Dynamo paper."</summary>

DynamoDB shares Dynamo's name but, in AWS's own words, little of its architecture. The partition key is hashed, each partition holds a contiguous key range, and request routers find the partition through a metadata service. Partitions split when they grow or get hot, and each partition's replicas elect a leader with Multi-Paxos. No ring of virtual nodes is involved.

</details>

<details>
<summary><strong>M4</strong> · "With consistent hashing, every node gets an equal share of the keys."</summary>

Only with enough points per node. With one random point each, arc sizes vary widely, and the Karger-style ring needed about 1,000 points per bucket to get a 3.2% standard deviation in keys per bucket. Even with balanced keys, traffic can still be skewed by a few hot keys, which hashing does nothing about.

</details>

### 📖 Sources

- DeCandia et al. (Amazon), [Dynamo: Amazon's Highly Available Key-value Store](https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf), SOSP 2007. The ring, why basic consistent hashing is uneven, virtual nodes and capacity weighting, and preference lists of distinct physical nodes.
- Elhemali et al. (AWS), [Amazon DynamoDB: A Scalable, Predictably Performant, and Fully Managed NoSQL Database Service](https://www.usenix.org/system/files/atc22-elhemali.pdf), USENIX ATC 2022. Key-range partitions, the metadata and routing services, partition splits and Multi-Paxos replication groups.
- Apache Cassandra, [Dynamo architecture](https://cassandra.apache.org/doc/latest/cassandra/architecture/dynamo.html) and [cassandra.yaml reference](https://cassandra.apache.org/doc/latest/cassandra/managing/configuration/cass_yaml_file.html). The token ring, walking clockwise to distinct replicas, the costs of many vnodes, the old 256-token default and today's `num_tokens` default of 16.
- Lamping and Veach (Google), [A Fast, Minimal Memory, Consistent Hash Algorithm](https://arxiv.org/abs/1406.2294). Jump consistent hash, its comparison with the Karger ring and rendezvous hashing, and the 1,000 points per bucket figure.
- Redis, [Redis Cluster specification](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/). The 16,384 hash slots, `CRC16(key) mod 16384` and `MOVED` redirects.

## 📚 Related Concepts

- [Sharding](../../CoreConcepts/Sharding.md) — the data-distribution problem consistent hashing is built to solve.
- [Caching](../../CoreConcepts/Caching.md) — distributed caches are a prime consumer of consistent hashing.
- [Cassandra](../DeepDives/Cassandra.md) — uses consistent hashing to distribute data across the ring.
- [DynamoDB](../DeepDives/Dynamodb.md) — uses consistent hashing under the hood for partition placement.
- [Redis](../DeepDives/Redis.md) — Redis Cluster's fixed 16,384 hash-slot approach as a contrast to the ring.
- [Distributed Cache](../ProblemBreakdowns/DistributedCache.md) — a from-scratch design where consistent hashing is a core deep dive.
