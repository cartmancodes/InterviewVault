# 🗄️ Sharding

> **Overview**: Sharding is what you reach for when a single database can no longer keep up — you split your data across multiple machines so both storage capacity and read/write throughput scale as you add shards. It is a necessity at scale, but it introduces new challenges: choosing a shard key, routing queries, avoiding hotspots, and rebalancing data. This page covers how and when to shard, the three distribution strategies, the challenges they create, and how to talk about all of it in an interview.

## 📋 Table of Contents
- [🧒 Layman's Explanation](#laymans-explanation)
- [🎯 First, what is Partitioning?](#first-what-is-partitioning)
- [🎯 What is Sharding?](#what-is-sharding)
- [🏗️ How to Shard Your Data](#how-to-shard-your-data)
- [⚠️ Challenges of Sharding](#challenges-of-sharding)
- [🏭 Sharding in Modern Databases](#sharding-in-modern-databases)
- [🎤 Sharding in System Design Interviews](#sharding-in-system-design-interviews)
- [📝 Conclusion](#conclusion)
- [🎓 Key Takeaways](#key-takeaways)
- [📚 Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Imagine one enormous filing cabinet holding every customer folder in the company. At first you buy a bigger cabinet. Eventually even the biggest one is full, and one clerk can only pull so many folders per minute. So you buy several smaller cabinets and split the folders between them. That split is **sharding**, and each cabinet is a **shard**. The tricky part is the rule for choosing the cabinet (the **shard key** and strategy). A good rule spreads folders evenly and keeps one clerk's usual requests inside a single cabinet. A bad rule leaves one cabinet overflowing while another sits empty (a **hotspot**), or makes the clerk open every cabinet to answer one question (a **cross-shard query**).

```mermaid
flowchart LR
    B["One huge cabinet, full<br/>(single database at its limit)"] --> R["Rule for choosing a cabinet<br/>(shard key and strategy)"]
    R --> C1["Cabinet 1<br/>(shard 1)"]
    R --> C2["Cabinet 2<br/>(shard 2)"]
    R --> C3["Cabinet 3<br/>(shard 3)"]
    C3 -.-> H["Cabinet that overflows<br/>(hotspot)"]
    style B fill:#FFB6C1
    style R fill:#FFE4B5
    style C1 fill:#e1f5ff
    style C2 fill:#e1f5ff
    style C3 fill:#e1f5ff
    style H fill:#FFB6C1
```

## 🧭 Overview

Your app is taking off. Traffic is growing, users are signing up, and your database keeps getting bigger. At first you solve this by upgrading to a larger database instance with more CPU, memory, and storage. That works for a while.

But eventually you hit the ceiling of what a single machine can handle. Queries slow down, writes become a bottleneck, and storage approaches the limit. Even powerful cloud databases like Amazon Aurora max out around 256 TiB.

When a single database can’t keep up anymore, you have only one real option:

**Split your data across multiple machines.**

This is called sharding. While it is a necessity at scale, it also introduces new challenges. We'll cover how and when to shard, as well as what to watch out for.

> People often use the words "partitioning" and "sharding" to mean the same thing. Technically they are slightly different. Partitioning usually refers to splitting data within a single database instance, often by table ranges or hash partitions. Sharding means splitting data across multiple machines. In practice most engineers use the terms loosely, so do not get hung up on the wording. Just be clear about whether your data lives on one machine or many.

## 🎯 First, what is Partitioning?

Partitioning means splitting a large table into smaller pieces inside a single database instance. It does not add more machines. Instead it organizes data so the database can work more efficiently.

Consider an orders table with 500 million rows and 2 TB of data. A query for last month’s orders has to scan the entire table. Indexes become huge and slow to maintain while routine operations like vacuuming, analyzing, or rebuilding indexes can lock the whole table and impact performance.

Partitioning solves this problem by breaking that large table into smaller partitions. The data does not move off the machine. It is simply divided into logical pieces the database can manage separately. Now a query for last month’s orders only scans the relevant partition instead of the full table.

There are two common types of partitioning:

**Horizontal partitioning**: Split rows across partitions. For example, one partition per year of orders. Same columns, fewer rows per partition.

**Vertical partitioning**: Split columns across partitions. For example, keep frequently accessed columns in one partition and large or rarely used columns in another. Same rows, fewer columns per partition.

## 🎯 What is Sharding?

Sharding is horizontal partitioning across multiple machines. Each shard holds a subset of the data, and together the shards make up the full dataset. Unlike partitioning, which stays within a single database instance, sharding spreads the load across many independent databases.

For example, if we partitioned our order data by id, we might end up with something like this:

![Sharding](assets/mWKZDof4xdai.2ntxc6vbv7i7v.svg)

Each shard is a standalone database with its own CPU, memory, storage, and connection pool. No single machine holds all the data or handles all the traffic, which allows both storage capacity and read/write throughput to scale as you add more shards.

Sharding solves scaling but introduces new problems. You now have to choose a shard key, route queries to the right shard, avoid hotspots, and rebalance data as shards grow. We will cover how to handle these next.

![Shards divide rows; replicas copy each shard across storage instances.](../../../content/visuals/shards-and-replicas.svg)

*This placement example separates scaling from redundancy: columns own different rows, while each lower instance copies the shard above it. The optional walkthrough highlights the authored steps; the complete static figure is shown above.*

## 🏗️ How to Shard Your Data

When you decide to shard, you need to make two decisions that work together:

**What to shard by**: The field or column you use to split the data. It defines how the data is grouped.
**How to distribute it**: The rule for assigning those groups to shards. It defines how the data is distributed across machines.

### Choosing Your Shard Key

In an interview, a common statement is "I'm going to shard by [field]". The key is knowing what field to use as your shard key and why.

Bad shard key leads to uneven data distribution, hot spots where one shard gets pounded while others sit idle, and queries that have to hit every shard to find what they need. A good shard key distributes data evenly, aligns with your query patterns, and scales as your system grows.

Here's what makes a good shard key:

**High cardinality**: The key should have many unique values. Sharding by a boolean field (true/false) means you can only have two shards max, which defeats the purpose. Sharding by user ID when you have millions of users gives you plenty of room to distribute data.

**Even distribution**: Values should spread evenly across shards. If you shard by country and 90% of your users are in the US, that shard will be massively larger than the others. User ID usually distributes well. Creation timestamps can work if new records don't all pile onto the most recent shard.

**Aligns with queries**: Your most common queries should ideally hit just one shard. If you shard users by user_id, queries like "get user profile" or "get user's orders" hit a single shard. Queries that span all shards become expensive.

For example, some good shard keys would be:

🟢 **user_id** for user-centric app: High cardinality (millions of users), even distribution, and most queries are scoped to a single user anyway ("show me this user's data"). Perfect fit.

🟢 **order_id** for an e-commerce orders table: High cardinality (millions of orders), queries are usually scoped to a specific order ("get order details", "update order status"), and orders distribute evenly over time.

Whereas bad ones could be:

🔴 **is_premium** (boolean): Only two possible values means only two shards. One shard gets all premium users, the other gets free users. If most users are free, that shard is overloaded.

🔴 **created_at** for a growing table: All new writes go to the most recent shard. That shard becomes a hot spot for writes while older shards handle almost no traffic.

### Sharding Strategies

Once you know your shard key, you need to decide how to distribute that data across shards. There are three main strategies, each with different trade-offs.

```mermaid
graph LR
    K[Shard Key<br/>chosen] --> R["Range-Based<br/>group by value range<br/>e.g. IDs 1M–2M → Shard 2"]
    K --> H["Hash-Based (Default)<br/>hash(key) picks shard<br/>even distribution"]
    K --> D["Directory-Based<br/>lookup table maps<br/>key → shard"]

    R --> R1["✅ Simple · efficient range scans<br/>⚠️ Skewed ranges → hotspots"]
    H --> H1["✅ Even spread<br/>⚠️ Resharding moves data<br/>→ use consistent hashing"]
    D --> D1["✅ Max flexibility · move hot keys<br/>⚠️ Lookup per request · SPOF"]

    style H fill:#DDF3EC
    style H1 fill:#DDF3EC
    style R fill:#FFF6C9
    style D fill:#FFF6C9
    style R1 fill:#FFF6C9
    style D1 fill:#FFF6C9
```

#### Range-Based Sharding

Range sharding is the most straightforward. It just groups records by a continuous range of values. You pick a shard key like `user_id` or `created_at`, then assign value ranges to shards.

For example, if we were to shard by user_id, we might assign the first 1 million users to shard 1, the next 1 million users to shard 2, and so on.

```
Shard 1 → User IDs 1–1M
Shard 2 → User IDs 1M–2M
Shard 3 → User IDs 2M–3M
```

The main advantage of range-based sharding is simplicity and support for efficient range scans. If you need all orders between user IDs 500K and 600K, you only hit one shard.

> ⚠️ Most real-world access patterns don't distribute evenly across ranges. If you shard orders by created_at , almost all your traffic hits the most recent shard because users care about recent orders. New writes only go to the latest shard. Old shards sit mostly idle.

Range-based sharding works best when different users naturally query different ranges. Multi-tenant systems, for example, are a good fit. These are systems where each company gets a range of IDs. Think of a SaaS application where each client has a range of user IDs. Company A's users only query Company A's range, and Company B's users only query Company B's range. This distributes the load across shards.

#### Hash-Based Sharding (Default)

Hash sharding uses a hash function to evenly distribute records across shards. Instead of assigning ranges, you take a shard key like user_id, hash it, and use the result to pick a shard.

For example, if we had 4 shards, we could route users like this:

```
shard = hash(user_id) % 4

User 42  → hash(42) % 4 = Shard 2
User 99  → hash(99) % 4 = Shard 3
User 123 → hash(123) % 4 = Shard 1
```

The big advantage of hash-based sharding is even distribution. Since the hash function scrambles the input values, new users get distributed evenly across all shards.

The downside shows up when you need to add or remove shards. If you go from 4 shards to 5, the modulo operation changes from `% 4` to `% 5`, which means almost every record maps to a different shard. You have to move massive amounts of data around.

This is where consistent hashing comes in. Instead of simple modulo, consistent hashing minimizes data movement when you add or remove shards. We cover this in detail in our [consistent hashing page](https://www.hellointerview.com/learn/system-design/core-concepts/consistent-hashing), but the key point is that hash-based sharding works great as long as you have a plan for resharding.

> 💡 Generally speaking, this is the default and most common sharding strategy. It's also what your interviewer will likely assume you're using unless you explicitly state otherwise.

#### Directory-Based Sharding

Directory sharding uses a lookup table to decide where each record lives. Instead of using a formula, you store shard assignments in a mapping table or service.

For example:

```
user_to_shard
---------------
User 15   → Shard 1
User 87   → Shard 4
User 204  → Shard 2
```

The power of directory-based sharding is flexibility. If a particular user generates tons of traffic, you can move them to a dedicated shard. If you need to rebalance load, you just update the mapping table. You can implement complex sharding logic that would be impossible with a simple hash function.

The downside is that every single request requires a lookup. Before you can query user data, you have to ask the directory service which shard that user lives on. This adds latency to every request and makes the directory service a critical dependency. If the directory goes down, your entire system stops working even if all the data shards are healthy.

Directory-based sharding makes sense when you need maximum flexibility and can afford the extra lookup cost. Most systems start with hash-based or range-based sharding and only use a directory if they have specific requirements that demand it.

> ⚠️ Realistically, while directory-based sharding is a valid solution for dynamic use cases, it is rarely the answer in a system design interview. It introduces a single point of failure and adds latency to every request, which will prompt your interviewer to ask a number of follow-up questions that could derail the conversation.

## ⚠️ Challenges of Sharding

Sharding solves your scaling problem but introduces new ones. Data is now distributed across multiple machines, which means you have to deal with uneven load, queries that span shards, and maintaining consistency across databases. These challenges are unavoidable, but you can design around them if you know what to expect.

### Hot Spots and Load Imbalance

Even with a good shard key, some shards can end up handling way more traffic than others. This is called a hot spot, and it negates the main benefit of sharding because one overloaded shard becomes your bottleneck.

The most common cause is the celebrity problem. If you shard users by `user_id`, Taylor Swift's shard handles 1000x more traffic than a normal user's shard. Every time someone views her profile, likes her post, or sends her a message, that request hits the same shard. Hash-based distribution doesn't help here because the issue isn't the distribution strategy, it's that some keys are inherently more active than others.

![Hot Spots](assets/yGa07BWkF-vk.1vvt68f120_0m.svg)

Time-based sharding creates a different kind of hot spot. If you shard by creation date, all new writes go to the most recent shard. That shard handles all the write traffic while older shards sit mostly idle handling only reads of historical data.

You can detect hot spots by monitoring shard metrics like query latency, CPU usage, and request volume. When one shard consistently shows higher metrics than others, you have a hot spot problem.

Here's how to handle them:

**Isolate hot keys to dedicated shards**: If Taylor Swift's account generates too much traffic, move it to a dedicated shard that only handles celebrity accounts. This is why directory-based sharding can be useful for specific cases, though you probably wouldn't start there.

**Use compound shard keys**: Instead of sharding just by `user_id`, combine it with another dimension like `hash(user_id + date)`. This spreads a single user's data across multiple shards over time, which helps if the hot spot is both high volume and spans time periods.

**Dynamic shard splitting**: Some databases support automatically splitting a shard when it gets too large or too hot. For example, MongoDB's balancer will split and migrate range-based chunks (including when using a hashed shard key) to maintain balance. By contrast, Vitess supports online resharding, but it is operator-driven (initiated and managed by operators), not automatic.

### Cross-Shard Operations

When your data lives on multiple machines, any query that needs data from more than one shard becomes expensive. Instead of querying one database, you have to query multiple shards, wait for all of them to respond, and aggregate the results yourself.

The problem shows up with queries that don't align with your shard key. If you shard users by `user_id`, a query like "get user 12345's profile" hits one shard. Fast and simple. But a query like "get the top 10 most popular posts globally" has to check every shard because posts are scattered across all user shards. You send the query to all 64 shards, wait for all 64 responses, merge the results, and then return the top 10. That's 64x the network calls and latency.

![Cross-Shard Operations](assets/egaEcwXA_OXo.0_yghj6qgua-0.svg)

You can't eliminate cross-shard queries entirely, but you can minimize them:

**Cache the results**: If "top 10 most popular posts" requires hitting all shards, cache the result for 5 minutes. The first query is expensive, but the next thousand requests hit the cache instead of querying 64 shards. This works especially well for queries that don't need real-time accuracy (ie. eventual consistency is acceptable). Leaderboards, trending content, and aggregate stats are perfect candidates.

**Denormalize to keep related data together**: If you frequently need to query posts along with user data, store some post information directly on the user's shard. Yes, this duplicates data. Yes, it makes updates more complex. But it lets you query everything from one shard, which is often worth the trade-off.

**Accept the hit for rare queries**: Sometimes a query genuinely needs to hit all shards and that's okay as long as it's infrequent. An admin dashboard that shows "total users across all shards" can afford to be slow if it's only loaded a few times a day.

> ⚠️ In interviews, cross-shard operations are often a signal that something in your design needs rethinking. If you find yourself saying "we'll query all shards and aggregate the results" for a common use case, pause and consider: Can I denormalize to avoid this? Can I cache it? Can I precompute it with a background job? Interviewers expect you to minimize cross-shard queries, not just accept them as inevitable.

### Maintaining Consistency

When your data lives on a single database, transactions are straightforward. If you need to deduct inventory and create an order record atomically, you wrap both operations in a database transaction. Either both succeed or both fail. The database handles the consistency guarantees.

Sharding breaks this. If the user's account lives on shard 1 and the transaction record lives on shard 2, you can't use a single database transaction anymore. You're coordinating writes across two independent databases that don't know about each other.

The textbook solution is [two-phase commit (2PC)](https://www.hellointerview.com/learn/system-design/patterns/multi-step-processes#two-phase-commit-2pc), where a coordinator asks all shards to prepare the transaction, waits for everyone to confirm they're ready, then tells everyone to commit. This guarantees consistency but is slow and fragile. If any shard or the coordinator fails mid-transaction, the whole system can get stuck. Most production systems avoid 2PC because the performance and reliability trade-offs aren't worth it.

So what do you do instead?

**Design to avoid cross-shard transactions**: This is the best solution. If you shard users by `user_id`, keep all of a user's data on their shard. Account balance, transaction history, profile information, all on one shard. Now all your transactions are single-shard transactions, which are fast and reliable.

**Use [sagas](https://www.hellointerview.com/learn/system-design/patterns/multi-step-processes#saga-pattern) for multi-shard operations**: When you absolutely need to coordinate across shards, use the [saga pattern](https://www.hellointerview.com/learn/system-design/patterns/multi-step-processes#saga-pattern). Break the operation into a sequence of independent steps, each with a compensating action. If step 3 fails, you run compensating actions for steps 2 and 1 to undo the work. This gives you eventual consistency without the fragility of 2PC.

For example, transferring money between users on different shards:

1. Deduct money from User A's account (shard 1)
2. Add money to User B's account (shard 2)
3. If step 2 fails, refund User A (compensating action)

**Accept eventual consistency**: For many operations, strict consistency isn't required. If you're updating a user's follower count and that count is denormalized across multiple shards for fast profile lookups, it's fine if some shards show different counts for a few seconds. Eventually all shards will converge to the correct number. This is much simpler than coordinating a distributed transaction, and for most applications, a brief period of inconsistency is acceptable.

The TLDR is that most applications can be designed to avoid cross-shard transactions entirely. If you find yourself constantly needing distributed transactions, you probably chose the wrong shard key or the wrong shard boundaries.

## 🏭 Sharding in Modern Databases

I have some good news for you. You probably won't implement sharding from scratch. Most modern distributed databases handle sharding automatically.

Common NoSQL databases like [Cassandra](https://www.hellointerview.com/learn/system-design/deep-dives/cassandra), [DynamoDB](https://www.hellointerview.com/learn/system-design/deep-dives/dynamodb), and [MongoDB](https://www.mongodb.com/) all let you specify a partition key and handle the rest, but they do not all use the same distribution mechanism:

- Cassandra uses a partitioner (e.g., Murmur3Partitioner) with virtual nodes, which is a form of consistent hashing to map partition keys to token ranges on nodes.
- DynamoDB hashes the partition key to route items to internal partitions and splits/merges partitions as they grow; this is not classic ring-based consistent hashing exposed to users.
- MongoDB shards data into range-based chunks on the shard key. If you choose a hashed shard key, the ranges are over the hash space. A background balancer automatically splits and migrates chunks to keep shards balanced. It is not classic consistent hashing.

They automatically rebalance when you add capacity and route queries to the right shards, but the mechanics differ.

SQL databases have also matured and made sharding easier than it once was. [Vitess](https://vitess.io/) and [Citus](https://www.citusdata.com/) are popular open-source sharding layers that sit in front of PostgreSQL or MySQL. They handle query routing, cross-shard operations, and resharding without you having to build it yourself. Cloud providers like AWS Aurora and Google Cloud Spanner offer distributed SQL with built-in sharding.

> 💡 In interviews, it's enough to say "We'll use DynamoDB with user_id as the partition key" or "We'll shard using Vitess on user_id and plan for operator-driven online resharding." You don't need to implement sharding internals unless you're specifically asked.

## 🎤 Sharding in System Design Interviews

Ok, that is all fine and well, but what should you actually say/do in an interview?

Sharding comes up just about anytime you are discussing scaling. The key is knowing when to bring it up, what to say, and what mistakes to avoid.

### When to Mention Sharding

Be careful not to make the mistake of prematurely sharding. You need to establish why a single database won't work first.

Bring up sharding when you're discussing capacity planning and hit one of these limits:

- **Storage**: "We have 500M users with 5KB of data each, that's 2.5TB. A single Postgres instance can handle that, but if we grow 10x we'll need to shard."
- **Write throughput**: "We're expecting 50K writes per second during peak. A single database will struggle with that write load, so we should shard."
- **Read throughput**: "Even with read replicas, if we're serving 100M daily active users making multiple queries each, we'll need to distribute the read load across shards."

The formula is simple:

1. Identify the bottleneck
2. Explain why single database won't scale
3. Propose sharding

```mermaid
graph LR
    B["Single DB<br/>hitting a limit"] --> ID["1 · Identify bottleneck<br/>storage · write RPS · read RPS"]
    ID --> EX["2 · Explain why one DB<br/>won't scale (do the math)"]
    EX --> SH["3 · Propose sharding<br/>shard key + strategy"]

    style B fill:#FCE5EA
    style ID fill:#FFF6C9
    style EX fill:#FFF6C9
    style SH fill:#DDF3EC
```

You can use our [Numbers to Know](https://www.hellointerview.com/learn/system-design/core-concepts/numbers-to-know) in order to get a good sense of when you may hit reasonable limits with a single database.

> ⚠️ By far the number one sharding mistake I see in interviews is candidates introducing sharding before they've proven it's necessary. Slow down, do the math, and make sure sharding is actually needed before you start explaining how you'd do it.

### What to Say

Here's how to walk through sharding in an interview using a social media app as an example:

**1. Propose a shard key based on your access patterns** "For this social media app, most queries are user-centric. When someone loads their feed, we're querying their posts, their followers, their likes. That's all scoped to a single user. So I'd shard by user_id."

**2. Choose your distribution strategy** "I'd use hash-based sharding with consistent hashing. Hash the user_id to distribute users evenly across shards."

**3. Call out the trade-offs** "The trade-off is that global queries become expensive. If we need 'trending posts across all users' we have to query all shards and aggregate results. We can handle that by caching trending content and pre-computing it with a background job rather than calculating it on every request."

**4. Address how you'll handle growth** "We'll start with 64 shards, which gives us room to grow. Consistent hashing makes it easier to add shards later without resharding all the data. If we need more capacity, we can add shards and only a fraction of the data moves."

Notice how this flows naturally. You're not just listing facts, you're walking through your reasoning and showing you understand the trade-offs.

## 📝 Conclusion

Sharding is what you do when a single database can't handle your scale anymore. You split data across multiple machines to increase storage capacity and throughput.

There are two main decisions that matter: pick a shard key that aligns with your query patterns, and choose a distribution strategy that spreads load evenly. Get these wrong and you'll have hot spots and expensive cross-shard queries.

In interviews, bring up sharding when you've identified a database bottleneck. Walk through your shard key choice, explain the trade-offs, and show you've thought about cross-shard queries and resharding. Most importantly, don't shard too early. A well-tuned single database can get you surprisingly far.

Answer the question below to find your gaps.

Get a quick-reference sheet for this topic, perfect for last-minute review.

## 🎓 Key Takeaways

- **Shard only after you've proven a single DB won't do.** Partitioning stays on one machine; sharding spreads data across many. Vertically scale first — even Aurora maxes out around 256 TiB — then shard when storage, write throughput, or read throughput hit the wall.
- **Two decisions drive everything: the shard key and the distribution strategy.** A good shard key has high cardinality, distributes evenly, and aligns with your queries (e.g. `user_id`). Bad keys like `is_premium` (only two shards) or `created_at` (all writes hit the newest shard) create hotspots.
- **Hash-based sharding is the default.** Range-based is simple and great for range scans and multi-tenant ranges; hash-based spreads evenly but needs consistent hashing to reshard cheaply; directory-based is maximally flexible but adds a lookup and a single point of failure.
- **Sharding trades one problem for three:** hotspots (the celebrity/time-based problem), cross-shard operations (query all shards and aggregate), and consistency (no single-DB transactions). Design to avoid them — isolate hot keys, denormalize, cache aggregates, and keep a user's data on one shard.
- **Avoid distributed transactions.** 2PC is slow and fragile; prefer designing for single-shard transactions, then sagas or eventual consistency when you truly must cross shards.
- **You rarely build sharding yourself.** Cassandra, DynamoDB, and MongoDB shard by a partition/shard key automatically (with differing mechanics), and Vitess/Citus add sharding to MySQL/Postgres. In an interview, name the key and the resharding plan, not the internals.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What is the difference between partitioning and sharding?</summary>

**Partitioning** splits a large table into smaller pieces inside one database instance. It adds no machines, but a query for last month's orders scans only the relevant partition. Horizontal partitioning splits rows (one partition per year), and vertical partitioning splits columns. **Sharding** is horizontal partitioning across machines: each shard is a separate database with its own CPU, memory, storage and connections. Engineers use the terms loosely, so say clearly whether the data lives on one machine or many.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · Your single database is struggling. What do you try before sharding?</summary>

Sharding is the last step, not the only one. In rough order:

- Fix slow queries and missing indexes.
- **Scale vertically.** RDS PostgreSQL and MySQL instances grow to 64 TiB, and an Aurora cluster to 256 TiB.
- Add **read replicas** and a **cache** for read load.
- **Partition** or archive big tables on the same machine.

Shard when writes or data outgrow what one primary can take. Sharding brings cross-shard queries, distributed transactions and resharding work, so it should be earned with numbers.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What makes a good shard key? Give a good and a bad example.</summary>

A good key has **high cardinality** (many distinct values), spreads data and traffic **evenly**, and **matches your queries**, so the most common ones hit one shard. `user_id` for a user-centric app and `order_id` for an orders table are good. `is_premium` is bad: two values mean at most two shards, and the free-user shard gets most of the load. Country is risky if 90% of users are in one country. The key is hard to change later, because changing it means moving almost every row.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What is the difference between sharding and replication, and why do you usually use both?</summary>

**Sharding** splits the data, so each shard holds different rows. It scales storage and write throughput. **Replication** copies the same data to several machines. It gives availability when a machine fails and spreads read load, but every replica still receives every write, so it does not scale writes. Production systems combine them: the data is split into shards, and each shard is a small replicated group with a primary and replicas.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · Once data is sharded, how does a request find the right shard?</summary>

Something maps the shard key to a shard, in one of three places:

- **In the application**, through a shared library that hashes the key. It is fast, but every service must update when the shard map changes.
- **In a router**, such as MongoDB's `mongos` or Vitess's VTGate. It reads the shard map from a metadata store, like MongoDB's config servers, and forwards the query.
- **Inside the database**, as DynamoDB does by hashing the partition key internally.

A query without the shard key must be broadcast to every shard, which is why the key should match the common queries.

</details>

### 🎯 Why and When to Shard

<details>
<summary><strong>Q6 · Mid</strong> · When do you bring up sharding in an interview?</summary>

Only after showing a single database will not work. Identify the bottleneck, show with numbers why one database will not cope, then propose sharding. Storage: 500M users at 5KB each is 2.5TB, which one Postgres handles. Even 10x growth to 25TB fits under the 64 TiB instance limit, but plan ahead, because backups, restores and index builds slow down long before the hard ceiling. Writes: one tuned node takes roughly 10-20K simple writes per second, so 50K at peak qualifies. Reads: only when replicas and caching cannot keep up. The most common mistake is sharding before doing the math.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · Walk me through how you would present sharding for a social media app.</summary>

Four steps:

1. **Pick the key from the access patterns.** Feeds, posts, followers and likes are user-scoped, so shard by `user_id`.
2. **Pick the distribution.** Hash the key, with consistent hashing or many logical shards so growth is cheap.
3. **Name the trade-off.** Global queries such as trending posts must hit every shard, so precompute them in a background job and cache the result.
4. **Plan for growth.** Start with more shards than you need, for example 64, so adding capacity moves only a fraction of the data.

</details>

### 🔑 Shard Keys and Strategies

<details>
<summary><strong>Q8 · Senior</strong> · Why is <code>created_at</code> usually a bad shard key for a growing table?</summary>

With range sharding, every new write goes to the newest shard, which becomes a **write hot spot** while older shards sit nearly idle. Users also care most about recent data, so reads pile onto the same shard. One overloaded shard is the bottleneck, which defeats the purpose of sharding. If you need time in the key, put a well-spread key first, such as `(user_id, created_at)` or a hash of the ID, so writes spread out while each user's data stays ordered by time.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Compare range, hash and directory-based sharding. Which is the default?</summary>

**Hash-based** is the default, and what an interviewer assumes. It spreads data evenly, but changing the shard count moves data, so pair it with consistent hashing or logical shards. **Range-based** is simple and serves range scans from one shard, but real traffic skews toward some ranges. It fits multi-tenant systems where each tenant has its own range. **Directory-based** keeps a lookup table from key to shard. It is the most flexible (you can move one hot user to its own shard) but adds a lookup to every request and a critical service to run.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · You shard with <code>hash(user_id) % 4</code> and need a fifth shard. What happens?</summary>

The modulus becomes `% 5`, so most keys map to a different shard (about 80% of them) and you must move most of the data. That is why hash sharding needs a resharding plan. **Consistent hashing** places shards and keys on a ring, so a new shard takes over only its own share of keys, about one fifth here. The other common answer is many **logical shards** mapped onto fewer machines, so you move whole logical shards instead of rehashing keys. Managed databases such as Cassandra and DynamoDB do this for you.

</details>

<details>
<summary><strong>Q11 · Staff</strong> · When would you use directory-based sharding, and how do you keep the directory from becoming a single point of failure?</summary>

Use it when you need per-key placement: moving a very active tenant to a dedicated shard, or rebalancing by editing the mapping. The risk is that every request depends on the directory. If it is slow, every request is slow, and if it is down, the system stops even though the data shards are healthy. Mitigate it: store the map in a small replicated store (MongoDB's config servers must be a replica set) and have routers cache it, so most requests never call the directory. In an interview, it is rarely the first answer, because it invites follow-ups that can derail the discussion.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · Why create many more logical shards than physical databases?</summary>

So that growth moves whole shards instead of rehashing every key. Keys hash to a fixed set of **logical shards**, and a separate map assigns logical shards to machines. To add capacity, you copy some logical shards to the new machine and update the map. The data still has to be copied, but no key changes its logical shard. Notion, for example, split its Postgres into 480 logical shards on 32 physical databases, choosing 480 because it divides evenly by many machine counts. The cost is more schemas or tables to manage.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · How do you generate unique IDs once a table is sharded?</summary>

A per-shard auto-increment column breaks: two shards hand out the same ID. Common fixes:

- **A central sequence**, such as Vitess sequences. Blocks of IDs are reserved at a time and served from memory, so the sequence table is not hit on every insert.
- **Snowflake-style IDs**: a 64-bit number built from a millisecond timestamp, a machine ID and a per-machine counter. They need no coordination and sort roughly by time.
- **UUIDs**: no coordination, but 128 bits and unordered, which hurts B-tree locality.

</details>

### ⚠️ Hot Spots, Cross-Shard Queries and Consistency

<details>
<summary><strong>Q14 · Staff</strong> · You shard users by <code>user_id</code> with hashing, yet one celebrity's shard is overloaded. What do you do?</summary>

This is the **celebrity problem**. Hashing spreads keys evenly, but one key can still carry far more traffic than the rest. Detect it from per-shard latency, CPU and request volume. Fixes: **isolate the hot key** on a dedicated shard (a good use of a directory), **split the key** with a compound key such as `hash(user_id + date)` so one user's data spreads over time, **cache** the hot reads, or **split the shard**. Splitting helps only when several busy keys share a shard: one key's traffic always lands on one shard. MongoDB's balancer splits and moves chunks automatically, while Vitess resharding is started and managed by an operator.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · Posts are sharded by <code>user_id</code> across 64 shards. How do you serve "top 10 most popular posts globally"?</summary>

Naively you query all 64 shards, wait for every response and merge, so the slowest shard sets the latency. Avoid that for a common request: **precompute** the top 10 in a background job and **cache** it for a few minutes, since trending content tolerates slightly stale data. You can also **denormalize** into a separate store keyed the way the query reads. A rare query, such as an admin dashboard's total user count, can just pay the cost. If a common request needs every shard, rethink the design.

</details>

<details>
<summary><strong>Q16 · Senior</strong> · Users are sharded by <code>user_id</code>. How do you look a user up by email at login?</summary>

Email is not the shard key, so without help you must ask every shard. Instead keep a **global secondary index**: a separate table from email to `user_id`, itself sharded by email. Login reads the index (one shard), then the user (one shard). Vitess calls this a lookup vindex. The cost is keeping the index in step with the user table. Updated asynchronously, it can briefly miss a new user, and uniqueness of email must be enforced on the index, not on each user shard.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · A money transfer touches users on two different shards. How do you keep it consistent?</summary>

A single database transaction no longer covers both. **Two-phase commit** has a coordinator ask every shard to prepare, then commit. It is atomic, but slow, and a failed coordinator can leave shards holding locks. So most systems prefer:

- Designs that keep transactions **single-shard**.
- A **saga**: debit A on shard 1, credit B on shard 2, and refund A as a compensating step if the credit fails. Sagas give up isolation: others can see A debited before B is credited, so each step must be safe to observe and to retry.
- Eventual consistency where strictness is not required.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · You keep finding that your design needs distributed transactions. What does that tell you?</summary>

Usually that the **shard key or the shard boundaries are wrong**. Most applications can keep the data one operation touches on one shard. For example, keep a user's balance, transaction history and profile on one shard so their transactions are single-shard, fast and reliable. Notion chose workspace ID as its key for this reason: every block belongs to exactly one workspace. Revisit the key against the access patterns before reaching for 2PC or sagas.

</details>

### 🏭 Sharding in Real Databases

<details>
<summary><strong>Q19 · Mid</strong> · Do you need to design sharding internals in an interview?</summary>

Usually not. Most distributed databases shard for you, so name the key and the growth plan, for example "DynamoDB with `user_id` as the partition key" or "Vitess on `user_id` with online resharding". The mechanics differ:

- **Cassandra** hashes the partition key onto a token ring with virtual nodes, a form of consistent hashing.
- **DynamoDB** hashes the partition key to internal partitions and adds partitions as data or throughput grows.
- **MongoDB** splits data into range-based chunks on the shard key (over the hash space if hashed), and a balancer moves chunks.

Vitess adds sharding as a routing layer in front of MySQL, and Citus does it as an extension inside PostgreSQL.

</details>

<details>
<summary><strong>Q20 · Staff</strong> · How do you move from one database to shards, or reshard, without downtime?</summary>

The common recipe has four steps:

1. **Double-write**: new writes go to both old and new locations, or are captured from a change log and replayed.
2. **Backfill** existing data, skipping rows that have newer versions.
3. **Verify** that the copies match.
4. **Switch** reads, then writes, to the new shards, keeping a path back.

Vitess automates this: `Reshard` copies data online, `VDiff` checks it, and `SwitchTraffic` moves replica reads before writes. Notion ran the same steps by hand with an audit log. Its backfill took about three days, and the final switch needed five minutes of planned downtime.

</details>

### 🪤 Spot the Mistake

Each claim below is a common sharding rule of thumb, including some from this page, that is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "When one database can't keep up, sharding is your only real option."</summary>

It is the last option, not the only one. Query and index fixes, a larger instance, read replicas, caching and partitioning on one machine come first, and each is far simpler to run. Shard when write throughput or data size outgrows a single primary.

</details>

<details>
<summary><strong>M2</strong> · "With consistent hashing, adding a shard moves no data."</summary>

It moves **less** data, not none. The new shard takes over its share of the key space, and those keys' data must be copied to it. Logical shards work the same way: the key-to-shard mapping stays fixed, but the moved shards' data is still copied to the new machine.

</details>

<details>
<summary><strong>M3</strong> · "Hashing the shard key prevents hot spots."</summary>

Hashing spreads **keys** evenly, not **traffic**. If one key, such as a celebrity's `user_id`, receives most of the requests, every one of them still lands on the same shard. Hot keys need their own fix: isolation, key splitting or caching.

</details>

<details>
<summary><strong>M4</strong> · "Auto-increment primary keys keep working after you shard."</summary>

Each shard's counter runs on its own, so two shards issue the same ID. Use a central sequence that hands out blocks of IDs (Vitess sequences), coordination-free IDs such as Snowflake, or UUIDs.

</details>

### 📖 Sources

- Notion engineering, [Herding elephants: Lessons learned from sharding Postgres at Notion](https://www.notion.com/blog/sharding-postgres-at-notion). Covers choosing workspace ID as the key, 480 logical shards on 32 physical databases, and the double-write, backfill, verify and switch-over migration.
- MongoDB documentation, [Sharding](https://www.mongodb.com/docs/manual/sharding/). Covers `mongos` routing, config servers as a replica set, chunks and the balancer, and targeted versus broadcast queries.
- Vitess documentation: [Vindexes](https://vitess.io/docs/reference/features/vindexes/) and [Resharding](https://vitess.io/docs/user-guides/configuration-advanced/resharding/). Covers lookup vindexes as cross-shard indexes, sequences instead of auto-increment, and online resharding with VDiff and SwitchTraffic.
- AWS documentation: [Amazon RDS DB instance storage](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/CHAP_Storage.html) and [Partitions and data distribution in DynamoDB](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.Partitions.html). Covers the 64 TiB instance limit and how DynamoDB hashes partition keys and adds partitions.
- Apache Cassandra, [Dynamo architecture](https://cassandra.apache.org/doc/latest/cassandra/architecture/dynamo.html), and Twitter, [Snowflake](https://github.com/twitter-archive/snowflake/tree/snowflake-2010). Covers consistent hashing, token rings and virtual nodes, and the timestamp, machine ID and sequence layout of Snowflake IDs.

## 📚 Related Concepts

- [Consistent Hashing](../../CoreConcepts/ConsistentHashing.md) — how hash-based sharding minimizes data movement when you add or remove shards.
- [Caching](../../CoreConcepts/Caching.md) — caching cross-shard aggregates (leaderboards, trending) to avoid hitting every shard.
- [Numbers to Know](NumbersToKnow.md) — capacity math for deciding when a single database actually hits its limits.
- [Scaling Writes](../Patterns/ScalingWrites.md) — sharding as the primary write-scaling technique.
- [Scaling Reads](../Patterns/ScalingReads.md) — read replicas and caching, the alternatives to reach for before sharding.
- [Multi-Step Processes](../Patterns/Multi-StepProcesses.md) — two-phase commit and the saga pattern for cross-shard consistency.
- [Cassandra](../DeepDives/Cassandra.md) · [DynamoDB](../DeepDives/Dynamodb.md) — distributed databases that handle sharding for you.
