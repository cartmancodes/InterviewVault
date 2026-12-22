# 📊 Numbers to Know

> **Overview**: Modern hardware has changed the calculus of system design — a single machine now holds terabytes of RAM, single databases handle dozens of terabytes at millisecond latency, and message queues push millions of messages per second. This page collects the numbers that actually matter in 2026 so you can estimate capacity accurately, know where the real limits are, and avoid over-engineering systems based on outdated constraints.

## 📋 Table of Contents
- [🧒 Layman's Explanation](#laymans-explanation)
- [🖥️ Modern Hardware Limits](#modern-hardware-limits)
- [🎤 Applying These Numbers in System Design Interviews](#applying-these-numbers-in-system-design-interviews)
- [📋 Cheat Sheet](#cheat-sheet)
- [⚠️ Common Mistakes In Interviews](#common-mistakes-in-interviews)
- [💰 What about costs?](#what-about-costs)
- [📝 Conclusion](#conclusion)
- [🎓 Key Takeaways](#key-takeaways)
- [📚 Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Imagine you are moving house and you plan for a fleet of trucks making dozens of trips, because you picture the little **handcart** your grandparents used. A modern **moving truck** is enormous, and one trip may carry everything you own. Plan around the handcart and you will hire too many trucks and run a needlessly complex convoy. System design has the same trap. Many engineers still pack for the handcart: they reach for **sharding**, **message queues** and **distributed caches** because they remember when a database topped out at 100GB. Today one database holds tens of terabytes and one cache holds about 1TB in RAM. Use one machine when one will do, and scale out only after you have done the math.

```mermaid
flowchart LR
    H["Handcart<br/>(2015-era limits like a 100GB database)"] -->|"plan around it"| O["Too many trucks and a complex convoy<br/>(needless sharding, queues and caches)"]
    T["Modern truck<br/>(one database holds tens of TB, one cache about 1TB)"] -->|"do the math first"| R["One machine when one will do<br/>(scale out only past real limits)"]
    style H fill:#FFB6C1
    style O fill:#FFB6C1
    style T fill:#e1f5ff
    style R fill:#90EE90
```

## 🧭 Overview

Our industry moves fast. The hardware we build systems on evolves constantly, which means even recent textbooks can become outdated quickly. A book published just a few years ago might be teaching patterns that still make sense, but quoting numbers that are off by orders of magnitude.

One of the biggest giveaways that a candidate has book knowledge but no hands-on experience during a system design interview is when they rely on outdated hardware constraints. They do scale calculations using numbers from 2015 (or even 2020!) that dramatically underestimate what modern systems can handle. You'll hear concerns about database sizes, memory limits, and storage costs that made sense then, but would lead to significantly over-engineered systems today.

This isn't the candidate's fault – they're doing the right thing by studying. But understanding modern hardware capabilities is crucial for making good system design decisions. When to shard a database, whether to cache aggressively, how to handle large objects – these choices all depend on having an accurate sense of what today's hardware can handle.

Let's look at the numbers that actually matter in 2026.

## 🖥️ Modern Hardware Limits

Modern servers pack serious computing power. An AWS [M6i.32xlarge](https://aws.amazon.com/ec2/instance-types/m6i/) comes with 512 GiB of memory and 128 vCPUs for general workloads. Memory-optimized instances go further: the [X1e.32xlarge](https://aws.amazon.com/ec2/instance-types/x1e/) provides 4 TB of RAM, while the [U-24tb1.metal](https://aws.amazon.com/blogs/aws/ec2-high-memory-update-new-18-tb-and-24-tb-instances/) reaches 24 TB of RAM. This shift matters because many applications that once required distributed systems can now run on a single machine.

Storage capacity has seen similar growth. Modern instances like AWS's [i3en.24xlarge](https://aws.amazon.com/ec2/instance-types/i3en/) provide 60 TB of local SSD (solid-state drive) storage. If you need more, the [D3en.12xlarge](https://aws.amazon.com/ec2/instance-types/d3/) offers 336 TB of HDD (hard disk drive) storage for data-heavy workloads. Object storage like [S3](https://aws.amazon.com/s3/) is effectively unlimited, handling petabyte-scale deployments as a standard practice. The days of storage being a primary constraint are largely behind us.

Network capabilities haven't stagnated either. Within a datacenter, 25 Gbps is common for standard instances, with high-performance instances supporting 50-100 Gbps or more. Bandwidth across availability zones (AZs) within a region is limited only by instance network capacity. Latency remains predictable: sub-1ms within a single AZ, 1-2ms across AZs in the same region, and 50-150ms cross-region. This consistent performance allows for reliable distributed system design.

These aren't just incremental improvements – they represent a step change in what's possible. When textbooks talk about splitting databases at 100GB or avoiding large objects in memory, they're working from outdated constraints. The hardware running our systems today would have been unimaginable a decade ago, and these capabilities fundamentally change how we approach system design.

## 🎤 Applying These Numbers in System Design Interviews

Let's look at how these numbers impact specific components and the decisions we make when designing systems in an interview.

The mental model these numbers unlock is the same for every component: estimate your load, compare it against what a single modern machine can actually handle, and only reach for distributed complexity once you've confirmed you've crossed a real scale trigger.

```mermaid
graph LR
    E["Estimate load<br/>data volume &amp; throughput"] --> C{"Within modern<br/>single-node limits?"}
    C -->|Yes| S["Stay simple<br/>single DB + replicas<br/>cache only if needed"]
    C -->|No| X["Scale out<br/>shard · queue ·<br/>more instances"]

    style E fill:#FFF6C9
    style C fill:#EAF5FD
    style S fill:#DDF3EC
    style X fill:#FCE5EA
```

### 🗄️ Caching

In-memory caches have grown exponentially in both size and capability. Gone are the days of 32-64GB Redis instances that required careful memory management and partial dataset caching. Today's caches routinely handle terabyte-scale datasets with single-digit millisecond latency, and a single instance can process hundreds of thousands of operations per second. This shift in scale changes the entire approach to caching strategy.

Numbers to know:

- Memory: Up to 1TB on memory-optimized instances, with some configurations exceeding this for specialized use cases
- Latency
  - Reads: < 1ms within the same region
  - Writes: < 1ms same-AZ, 1-2ms cross-AZ (within the same region) for optimized systems
- Throughput: 100k-200k+ operations/second per instance for in-memory caches like ElastiCache Redis on modern Graviton-based nodes (reads and writes are roughly equivalent for simple operations)

When to consider scaling:

- Dataset Size: Approaching 1TB in size
- Throughput: Sustained throughput of 100k+ ops/second
- Read Latency: Requirements below 0.5ms consistently

These capabilities fundamentally change caching strategy. The ability to cache entire databases in memory, even at hundreds of gigabytes, means you can often avoid complex partial caching schemes altogether. This "cache everything" approach, while seemingly brute force, typically costs less than engineering time spent on selective caching logic. When you do need to scale, the bottleneck is usually operations per second or network bandwidth, not memory size – a counterintuitive shift from just a few years ago.

### 🛢️ Databases

The raw power of modern databases surprises even experienced engineers. Single PostgreSQL or MySQL instances now routinely handle dozens of terabytes of data while maintaining millisecond-level response times. This isn't just about storage either. Modern databases efficiently handle tens of thousands of transactions per second on a single primary, with the bottleneck often being operational concerns rather than performance limits.

Numbers to know:

- Storage: Single instances handle up to 64 TiB for most database engines, with Aurora supporting up to 256 TiB
- Latency
  - Reads: 1-5ms for cached data, 5-30ms for disk (optimized configurations for RDS and Aurora)
  - Writes: 5-15ms for commit latency (for single-node, high-performance setups)
- Throughput
  - Reads: Up to 50k TPS (transactions per second) in single-node configurations on Aurora and RDS
  - Writes: 10-20k TPS in single-node configurations on Aurora and RDS
- Connections: 5-20k concurrent connections, depending on database and instance type

When to consider sharding:

- Dataset Size: Approaching or exceeding 50 TiB may require sharding or distributed solutions
- Write Throughput: Consistently exceeding 10k TPS indicates scaling considerations
- Read Latency: Requirements below 5ms for uncached data may necessitate optimization
- Geographic Distribution: Cross-region replication or distribution needs
- Backup/Recovery: Backup windows that stretch into hours or become operationally impractical

While the largest systems in the world (social networks, e-commerce giants, etc.) absolutely need sharding to handle their scale, many candidates jump to distributed solutions too early. For systems handling millions or even tens of millions of users, a well-tuned single database can often handle the load. When you do need to scale, carefully consider what's driving the decision: is it pure data volume, operational concerns like backup windows, or the need for geographic distribution? Understanding these tradeoffs leads to better scaling decisions.

> 💡 A "single instance" doesn't mean a single point of failure. In practice, you'd still run a primary with read replicas for availability (e.g. Aurora's multi-AZ failover). The point here is that you often don't need to shard the data — replication for HA is a separate concern from horizontal partitioning for scale.

> ⚠️ More often than not I see candidates reaching for scaling too quickly. They have 500GB or a couple of terabytes of data and they're start explaining how they'd shard the database. Slow down, do the math, and make sure sharding is actually needed before you start explaining how you'd do it.

### 🖥️ Application Servers

Modern application servers have evolved beyond the resource constraints that shaped many traditional design patterns. Today's servers routinely handle thousands of concurrent connections with modest resource usage, while cloud platforms enable rapid scaling in response to load. CPU processing power, rather than memory or connection limits, typically determines your server's capabilities.

Numbers to know:

- Connections: 100k+ concurrent connections per instance for optimized configurations
- CPU: 8-64 cores
- Memory: 64-512GB standard, up to 2TB available for high-memory instances
- Network: 25 Gbps standard, up to 50-100 Gbps on high-performance instances
- Startup Time: 30-60 seconds for containerized apps

When to consider horizontal scaling:

- CPU Utilization: Consistently above 70-80%
- Response Latency: Exceeding SLA or critical thresholds
- Memory Usage: Trending above 70-80%
- Network Bandwidth: Approaching instance limits

The implications for system design are significant. While the trend toward stateless services is valuable for scaling, don't forget that each server has substantial memory available. Local caching, in-memory computations, and session handling can all leverage this memory to improve performance dramatically. CPU is almost always your first bottleneck, not memory, so don't shy away from memory-intensive optimizations when they make sense. When you do need to scale, cloud platforms can spin up new instances in 30-60 seconds for containerized apps, making aggressive auto-scaling a viable alternative to over-provisioning. This combination of powerful individual instances and rapid scaling means you can often achieve high performance through simple architectures.

### 📨 Message Queues

Message queues have transformed from simple task delegation systems into high-performance data highways. Modern systems like Kafka process [millions of messages per second](https://engineering.linkedin.com/kafka/benchmarking-apache-kafka-2-million-writes-second-three-cheap-machines) with single-digit millisecond latency, while maintaining weeks or months of data. This combination of speed and durability has expanded their role far beyond traditional async processing.

Numbers to know:

- Throughput: Up to 1 million messages/second per broker in modern configurations
- Latency: 1-5ms end-to-end within a region for optimized setups
- Message Size: 1KB-10MB efficiently handled
- Storage: Up to 50TB per broker in advanced configurations
- Retention: Weeks to months of data, depending on disk capacity and configuration

When to consider scaling:

- Throughput: Nearing 800k messages/second per broker
- Partition Count: Approaching 200k per cluster
- Consumer Lag: Consistently growing, impacting real-time processing
- Cross-Region Replication: If geographic redundancy is required

The performance characteristics of modern queues challenge traditional system design assumptions. With consistent sub-5ms latencies, you can now use queues within synchronous request flows—getting the benefits of reliable delivery and decoupling without forcing APIs to be async. This speed, combined with practically unlimited storage, means queues can serve as the backbone for event sourcing, real-time analytics, and data integration patterns that previously required specialized systems.

## 📋 Cheat Sheet

Here is a one-stop-shop for the numbers you need to know in 2026. These numbers represent typical values for well-tuned systems with specific workloads - your requirements may vary based on workload, hardware, and configuration. Use them as a starting point for capacity planning and system design discussions, not as hard limits. Remember that cloud providers regularly update their offerings, so while I'll try to keep this up to date, it should be treated more as a starting point than a hard limit.

| Component | Key Metrics | Scale Triggers |
| --- | --- | --- |
| **Caching** | - ~1 millisecond latency<br>- 100k+ operations/second<br>- Memory-bound (up to 1TB) | - Hit rate < 80%<br>- Latency > 1ms<br>- Memory usage > 80%<br>- Cache churn/thrashing |
| **Databases** | - Up to 50k transactions/second<br>- Sub-5ms read latency (cached)<br>- 64 TiB+ storage capacity | - Write throughput > 10k TPS<br>- Read latency > 5ms uncached<br>- Geographic distribution needs |
| **App Servers** | - 100k+ concurrent connections<br>- 8-64 cores @ 2-4 GHz<br>- 64-512GB RAM standard, up to 2TB | - CPU > 70% utilization<br>- Response latency > SLA<br>- Connections near 100k/instance<br>- Memory > 80% |
| **Message Queues** | - Up to 1 million msgs/sec per broker<br>- Sub-5ms end-to-end latency<br>- Up to 50TB storage | - Throughput near 800k msgs/sec<br>- Partition count ~200k per cluster<br>- Growing consumer lag |

## ⚠️ Common Mistakes In Interviews

### Premature sharding

The single biggest mistake I see candidates make is assuming [sharding](https://www.hellointerview.com/learn/system-design/core-concepts/sharding) is always necessary. They introduce a data model and immediately explain which column they'd shard on. It comes up almost every time with [Design Yelp](https://hellointerview.com/learn/system-design/problem-breakdowns/yelp) in particular. Here we have 10M businesses, each of which is roughly 1KB of data. This is `10M * 1KB = 10GB` of data! 10x it to account for reviews which we can store in the same database and you're only at `100GB`, why would you shard?

The same thing comes up a lot with caches. Take a [LeetCode](https://hellointerview.com/learn/system-design/problem-breakdowns/leetcode) leaderboard where we have 100k competitions and up to 100k users per competition. We're looking at `100k * 100k * (36B ID + 4B float rating) = 400GB`. While even more than what we store on disk with Yelp, this can still fit on a single large cache -- no need to [shard](https://www.hellointerview.com/learn/system-design/core-concepts/sharding)!

### Overestimating latency

I see this most with SSDs. Candidates tend to vastly overestimate the latency to query an SSD (Database) for a simple key or row lookup. We're talking sub-millisecond to a few milliseconds for indexed lookups. It's fast! Candidates will oftentimes justify adding a caching layer to reduce latency when the simple row lookup is already fast enough -- no need to add additional infrastructure.

> 💡 **Note**: this is only for simple row lookups with an index. It is still wise to cache expensive queries.

### Over-engineering given a high write throughput

Similar to the above, incorrect estimates routinely lead to over-engineering. Imagine we have a system with 5k writes per second. Candidates will often jump to adding a message queue to buffer this "high" write throughput. But they don't need to!

Let's put this in perspective. A well-tuned Postgres instance with simple writes can handle 20k+ writes per second. What actually limits write capacity are things like complex transactions spanning multiple tables, write amplification from excessive indexes, writes that trigger expensive cascading updates, or heavy concurrent reads competing with writes. If you're just inserting rows or doing simple updates with proper indexes, there's no need for complex queueing systems at 5k WPS.

Message queues become valuable when you need guaranteed delivery in case of downstream failures, event sourcing patterns, handling write spikes that exceed your database's capacity (e.g. above 20k+ WPS for a single Postgres instance), or decoupling producers from consumers. But they add complexity and should be justified by actual requirements. Before reaching for a message queue, consider simpler optimizations like batch writes, optimizing your schema and indexes, using connection pooling effectively, or using async commits for non-critical writes.

The core point is to understand your actual write patterns and requirements before adding infrastructure complexity. Modern databases are incredibly capable, and simple solutions often perform better than you might expect.

## 💰 What about costs?

When you're actually designing a real system, cost is often a major factor. You'll sketch out estimates for your usage, multiply those by pricing tables, and try to compare the exact dollar costs of different options to establish a TCO (Total Cost of Ownership).

But in system design interviews, this is rarely the focus. First, most candidates and interviewers don't care to memorize pricing tables (and RAM or SSD prices are changing _constantly_). And secondly, accurate pricing requires good estimates, and remember for our SD estimates we're usually looking for an order of magnitude: not an exact dollar amount.

So interviewers tend to not be especially sensitive to exact costs. That's not to say you should ignore the abstract idea of whether something is cost-effective or not. Having 100 machines when 1 will do, or using a bank of in-memory caches when users only need their data in hundreds of milliseconds will trigger a flag from an interviewer. But we would not recommend you memorize AWS pricing tables — spend your time elsewhere.

## 📝 Conclusion

Modern hardware capabilities have fundamentally changed the calculus of system design. While distributed systems and horizontal scaling remain necessary for the world's largest applications, many systems can be significantly simpler than what traditional wisdom suggests.

Understanding these numbers helps you make better scaling decisions:

- Single databases can handle terabytes of data
- Caches can hold entire datasets in memory
- Message queues are fast enough for synchronous flows (as long as there is no backlog!)
- Application servers have enough memory for significant local optimization

The key insight isn't that vertical scaling is always the answer – it's knowing where the real limits are. This knowledge helps you avoid premature optimization and build simpler systems that can grow with your needs. In system design interviews, demonstrating this understanding shows that you can balance theoretical knowledge with practical experience – a crucial skill, especially for the more senior levels.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **The hardware moved, so should your estimates.** A single machine now offers up to ~24TB RAM; caches hold ~1TB in memory; single databases handle up to 64 TiB (256 TiB on Aurora) at millisecond latency. Quoting 2015-era limits is the clearest tell of book-only knowledge.
- **Do the math before you scale.** 10M businesses at ~1KB each is only ~10GB — even 10x'd for reviews that's ~100GB. A LeetCode leaderboard of 100k competitions × 100k users fits in ~400GB. Neither needs sharding.
- **CPU is usually the first bottleneck, not memory.** App servers handle 100k+ concurrent connections with 64–512GB RAM standard; scale horizontally around 70–80% CPU, and use the spare memory for local caching and in-memory work.
- **Know the scale triggers per component:** caches past ~1TB or 100k+ ops/sec; databases past ~50 TiB or 10k+ write TPS; message queues nearing 800k msgs/sec per broker or ~200k partitions per cluster.
- **Modern queues are fast enough for synchronous flows** (1–5ms end-to-end) as long as there's no backlog — reliable delivery without forcing every API async.
- **Costs rarely decide interviews.** Don't memorize pricing tables; aim for order-of-magnitude estimates and flag only egregiously wasteful designs (100 machines when 1 will do).

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: Estimate Before You Design

<details>
<summary><strong>Q1 · Mid</strong> · What is a back-of-the-envelope estimate in a design interview, and what do you estimate?</summary>

It is a rough calculation, done before you pick components, that tells you the **order of magnitude** of the load. You estimate requests per second (average and peak), how much data you store and how fast it grows, and the bandwidth in and out. Then you compare each number with what one modern machine can handle. The result decides the design. If the data comes to 10GB, you do not shard. If writes come to 500k per second, you must. Round hard: getting the power of ten right matters, the second digit does not.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · A service has 100M daily active users who each make 10 requests a day. What request rate do you design for?</summary>

That is 1 billion requests a day. A day has 86,400 seconds, which rounds to 100,000, so the average is about **10k requests per second** (11.6k exactly). Traffic is not flat, so size for the **peak**, which is a multiple of the average, and split reads from writes because they scale differently. A rate in the tens of thousands per second is within reach of a few well-tuned servers and one database with replicas.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Users create 1M posts a day at about 1KB each. How much storage do you need for five years?</summary>

`1M * 1KB = 1GB` a day. That is about 365GB a year and about 1.8TB over five years. Multiply by the number of copies you keep, such as three replicas, and allow extra for indexes. Images and video go to object storage, not the database, and are estimated separately. A few terabytes fits comfortably on one database, which handles tens of terabytes, so storage alone does not force sharding here.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What latency numbers should you have in your head, from memory to the network?</summary>

- **Main memory read:** about 100 ns.
- **Indexed database lookup on SSD:** sub-millisecond to a few milliseconds.
- **Round trip inside one availability zone:** under 1 ms. Across zones in a region: 1-2 ms.
- **Cross-region round trip:** 50-150 ms. US to Europe and back is about 150 ms.

A memory read is thousands of times faster than even a same-zone round trip, and a cross-region round trip is roughly 100 times slower again. So a cross-region call on a request's critical path, or a remote call inside a loop, costs far more than an extra local lookup.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · What is the difference between vertical and horizontal scaling, and why try vertical first?</summary>

**Vertical** scaling moves to a bigger machine. **Horizontal** scaling adds more machines and splits the work. Modern machines are large: an AWS M6i.32xlarge has 128 vCPUs and 512 GiB of memory, and high-memory instances reach 24 TB of RAM. Staying on one machine keeps the data in one place, with no partitioning, cross-shard queries or distributed transactions. Scale out when you pass a real single-node limit, such as storage, write throughput or network. Availability is a separate question: even a single database runs with replicas for failover.

</details>

### 🧮 Estimation and Scale Triggers

<details>
<summary><strong>Q6 · Mid</strong> · You are designing Yelp with 10M businesses. Does the database need sharding?</summary>

Do the math first. 10M businesses at roughly 1KB each is `10M * 1KB = 10GB`. Even if you 10x it for reviews stored in the same database, you are at about 100GB. A single modern database handles tens of terabytes, so **sharding is not needed**. Premature sharding is one of the most common mistakes candidates make. You would still run a primary with read replicas for availability, but that is replication, not partitioning.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · Roughly what can one relational database instance handle, and what are the signals that you must scale it out?</summary>

Amazon RDS lets PostgreSQL and MySQL instances grow to 64 TiB, and an Aurora cluster to 256 TiB. Rules of thumb for one node: reads of 1-5 ms for cached data and 5-30 ms from disk, commit latency of 5-15 ms, up to about 50k read TPS and 10-20k write TPS. Connections are a tighter limit: PostgreSQL runs one process per connection and `max_connections` defaults to 100, so thousands of clients reach it through a pooler such as PgBouncer. Signals to consider sharding: data approaching 50 TiB, writes consistently above 10k TPS, uncached reads that must be under 5 ms, geographic distribution, and backups that take hours. Ask which one is driving the decision, because each has a different fix.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · A LeetCode-style leaderboard has 100k competitions and up to 100k users per competition. Can one cache hold it?</summary>

The raw estimate is `100k * 100k * (36B ID + 4B float rating)`: 10 billion entries at 40 bytes, about **400GB**. The real footprint is larger. Redis keeps sorted sets in a compact encoding only up to 128 entries by default, and the docs say compact encodings use up to 10 times less memory. A 100k-member leaderboard uses the larger structure, and Redis also needs headroom for fragmentation and peak usage. One single-threaded Redis node holding that much is not a sensible setup. **Shard by competition**, which is natural because each leaderboard is independent, and check throughput too: one node handles roughly 100k-200k operations per second.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Your system takes 5k writes per second. Do you put a message queue in front of the database?</summary>

Usually not. A well-tuned Postgres instance with simple writes handles **roughly 10-20k writes per second**, depending on hardware and query shape, and more with batching. 5k does not justify a queue. What limits writes in practice is complex multi-table transactions, too many indexes, cascading updates and heavy concurrent reads. A queue earns its complexity when you need guaranteed delivery during downstream failures, event sourcing, absorbing spikes beyond the database's capacity, or decoupling producers from consumers. Try cheaper fixes first: batch writes, schema and index tuning, connection pooling and async commits for non-critical writes.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · A service handles 2,000 requests per second, and each request holds a database connection for 50 ms. How many connections does it need?</summary>

Use **Little's Law**: requests in flight = arrival rate × time each one spends in the system. `2,000/s * 0.05s = 100` connections busy on average, so size the pool with headroom above that. The same formula explains outages. If the database slows to 500 ms under load, the same traffic needs 1,000 connections, the pool runs out and requests start queuing. A database's connection limit is often reached this way before its CPU is. PostgreSQL's `max_connections` defaults to 100, which is why a pooler sits in front.

</details>

### 🧠 Component Judgment

<details>
<summary><strong>Q11 · Senior</strong> · An interviewer says "reads will be slow, so add a cache." How do you respond using real numbers?</summary>

Candidates often overestimate SSD latency. An indexed lookup of one key or row takes **sub-millisecond to a few milliseconds**, so a cache is not automatically needed. That applies only to simple indexed lookups. It is still wise to cache expensive queries such as joins and aggregations. If you do add a cache, an in-memory read takes under 1 ms. Quantify first, and add infrastructure only when the numbers miss the requirement.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · How do you think about scaling application servers?</summary>

Modern servers have 8-64 cores and 64-512GB of RAM, and an optimized instance can hold 100k+ concurrent connections. **CPU is usually the first bottleneck, not memory**, so scale horizontally when CPU stays above 70-80%, latency exceeds the SLA or network bandwidth nears the limit. Use the spare memory for local caching and in-memory computation. Containerized apps start in 30-60 seconds, so aggressive auto-scaling is a real alternative to over-provisioning.

</details>

<details>
<summary><strong>Q13 · Staff</strong> · How big can a cache get before you shard it, and does "cache everything" make sense?</summary>

Caches routinely reach terabyte scale, up to about 1TB on memory-optimized instances, with reads under 1 ms. Consider scaling when the dataset approaches 1TB, throughput stays above 100k operations per second, or reads must be under 0.5 ms. Caching a whole database of a few hundred gigabytes often costs less than the engineering time for selective caching logic. Warning signs: hit rate below 80%, memory use above 80% and cache churn.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · Can you put a message queue inside a synchronous request flow?</summary>

Yes, as long as there is **no backlog**. Kafka can reach about 1M messages per second per broker with 1-5 ms end-to-end latency in a region. LinkedIn's benchmark measured 2 ms median and 3 ms p99 end-to-end latency on three ordinary machines. So you get reliable delivery and decoupling without forcing the API to be async. Watch the scale triggers: throughput near 800k messages per second per broker, partition counts near 200k per cluster, consumer lag that keeps growing, and cross-region replication. Growing lag is what makes the low-latency assumption false.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · Does a "single database instance" mean a single point of failure, and what else should drive a decision to shard?</summary>

No. You still run a primary with read replicas and multi-AZ failover, such as Aurora's. **Replication for availability is a separate concern from partitioning for scale.** When you consider sharding, ask what is driving it: data volume, operational limits such as backups that take hours, or geographic distribution. For millions or even tens of millions of users, a well-tuned single database can often handle the load. Cost is rarely the focus, but 100 machines where 1 will do will raise a flag.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · A page request fans out to 100 backend servers. Each usually answers in 10 ms but takes 1 second at its 99th percentile. How slow is the page?</summary>

The page waits for the slowest of the 100. The chance that all 100 are fast is `0.99^100`, about 37%, so **63% of page requests take more than a second**, even though each server is slow only 1% of the time. This is why **tail latency** matters more than the median in fan-out systems. Mitigations: **hedged requests** (send a second copy to another replica if the first is slow and use whichever answers first), smaller fan-out, and returning partial results by a deadline. Hedging costs extra load, so delay the second request until the first is clearly slow.

</details>

### 🪤 Spot the Mistake

Each claim below is a common estimation rule of thumb that is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "Shard the database once it passes 100GB."</summary>

That limit is years out of date. Amazon RDS supports PostgreSQL and MySQL instances up to 64 TiB, and Aurora clusters up to 256 TiB. Shard when a real limit forces it, such as data approaching tens of terabytes, sustained writes above what one node takes, or backups that run for hours.

</details>

<details>
<summary><strong>M2</strong> · "The raw data is 400GB, so a cache node with 512GB of RAM holds it."</summary>

Raw size understates memory use. Every key and entry carries bookkeeping on top of its bytes. Redis keeps large sorted sets in a less compact encoding than small ones, and it needs headroom for fragmentation. The Redis docs say to provision for peak memory, because freed memory is not always returned to the operating system. Leave a wide margin, or shard.

</details>

<details>
<summary><strong>M3</strong> · "Kafka does a million messages per second per broker, whatever the message size."</summary>

Message-rate figures come from small messages. LinkedIn's well-known benchmark used 100-byte records. The record rate drops as messages grow, and past a point the network, measured in MB per second, is the limit. Estimate queue capacity in bytes per second, not just messages.

</details>

<details>
<summary><strong>M4</strong> · "Database reads hit disk, so every read path needs a cache in front."</summary>

An indexed lookup on SSD takes sub-millisecond to a few milliseconds, which often already meets the requirement. A cache adds another system to keep consistent and to run. Cache the expensive queries, such as joins and aggregations, or reads that one database cannot keep up with, not every simple lookup.

</details>

### 📖 Sources

- AWS documentation: [Amazon RDS DB instance storage](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/CHAP_Storage.html) and [Amazon Aurora quotas](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/CHAP_Limits.html). Covers the 64 TiB RDS instance limit and the 256 TiB Aurora cluster volume.
- Jay Kreps, LinkedIn Engineering, [Benchmarking Apache Kafka: 2 Million Writes Per Second (On Three Cheap Machines)](https://engineering.linkedin.com/kafka/benchmarking-apache-kafka-2-million-writes-second-three-cheap-machines). Covers throughput with 100-byte messages, the effect of message size, and end-to-end latency.
- Redis documentation, [Memory optimization](https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/memory-optimization/). Covers compact encodings for small sorted sets, provisioning for peak memory and fragmentation.
- Jeffrey Dean and Luiz André Barroso, [The Tail at Scale](https://www.barroso.org/publications/TheTailAtScale.pdf). Covers the 100-server fan-out example and hedged requests.
- Peter Norvig, [Teach Yourself Programming in Ten Years](https://norvig.com/21-days.html). Its timing table gives the main-memory and US-to-Europe round-trip latencies.

## 📚 Related Concepts

- [Sharding](../../CoreConcepts/Sharding.md) — when horizontal partitioning is actually warranted (and when it's premature).
- [Caching](../../CoreConcepts/Caching.md) — the "cache everything" strategy these memory numbers enable.
- [Data Indexing](../../CoreConcepts/DataIndexing.md) — why indexed row lookups are sub-millisecond and rarely need a cache in front.
- [Scaling Reads](../Patterns/ScalingReads.md) — the ~50k–100k RPS rule of thumb before scaling out reads.
- [Scaling Writes](../Patterns/ScalingWrites.md) — the write-throughput limits that justify (or don't) a message queue.
- [Kafka](../DeepDives/Kafka.md) — the message queue behind the million-messages-per-second figures.
- [PostgreSQL](../DeepDives/Postgresql.md) — the single-instance database whose limits anchor these estimates.
