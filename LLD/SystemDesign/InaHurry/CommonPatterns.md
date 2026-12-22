# 🧩 Common Patterns

The most common system design interview patterns, built by FAANG managers and staff engineers

> **Overview**: By combining the key technologies and core concepts, you can build a wide variety of systems — but success in the time-constrained interview is all about *patterns*. Recognizing which patterns a design requires lets you fall back on best practices and save time instead of reinventing the wheel. This page catalogs the recurring building blocks (realtime updates, long-running tasks, contention, read/write scaling, large blobs, multi-step processes, and proximity search) that show up across nearly every problem breakdown.

## 📋 Table of Contents

- [🧒 Layman's Explanation](#-laymans-explanation)
- [📡 Pushing Realtime Updates](#-pushing-realtime-updates)
- [⏳ Managing Long-Running Tasks](#-managing-long-running-tasks)
- [🔒 Dealing with Contention](#-dealing-with-contention)
- [📖 Scaling Reads](#-scaling-reads)
- [✍️ Scaling Writes](#-scaling-writes)
- [📦 Handling Large Blobs](#-handling-large-blobs)
- [🔗 Multi-Step Processes](#-multi-step-processes)
- [📍 Proximity-Based Services](#-proximity-based-services)
- [🎯 Pattern Selection](#-pattern-selection)
- [🎓 Key Takeaways](#-key-takeaways)
- [📚 Related Concepts](#-related-concepts)

---

## 🧒 Layman's Explanation

An experienced chef does not treat every dish as new. They know a handful of **techniques** (searing, braising, resting) and spot which one a dish needs the moment they read the recipe. System design **patterns** are those techniques. Updates that must reach users as they happen need one (**realtime updates**). A job too slow to answer on the spot needs another (**long-running tasks**). Two people grabbing the last concert ticket need a third (**contention**). Knowing the small set means you spend your time on the tricky parts instead of rediscovering the basics.

```mermaid
flowchart TD
    A["Dish on the order<br/>(interview problem)"] --> B["Recognize the technique<br/>(pattern)"]
    B --> C["Serve it hot as it happens<br/>(realtime updates)"]
    B --> D["Slow braise, ticket back now<br/>(long-running tasks)"]
    B --> E["One last steak, two diners<br/>(contention)"]
    style A fill:#EAF5FD
    style B fill:#FFF6C9
    style C fill:#EDE8FA
    style D fill:#EDE8FA
    style E fill:#EDE8FA
```

## 🧭 Overview

By taking the [key technologies](https://www.hellointerview.com/learn/system-design/in-a-hurry/key-technologies) and [core concepts](https://www.hellointerview.com/learn/system-design/in-a-hurry/core-concepts) we've discussed and combining them, you can build a wide variety of systems. But success in the time-constrained environment of interviewing is all about patterns. If you're able to identify the patterns that are required for a specific design, not only can you fall back to best practices but you'll save a bunch of time trying to reinvent the wheel.

> The ability to identify and apply patterns is a skill that often separates senior engineers from more junior engineers in the system design interview. Patterns allow you to know what's interesting and what's not, they also save you time by helping you to see common failure modes rather than reverse engineering them on the fly!

![Overall Structure](assets/NJgl5-wWRusr.2hpv1intm3zat.svg)

What follows are some common patterns that you can use to build systems. These patterns are not mutually exclusive, and you'll often find yourself utilizing several of them to build a system. In each of our [Problem Breakdowns](https://www.hellointerview.com/learn/system-design/problem-breakdowns/overview), we'll call out patterns that are used to build the system so you can spot these commonalities and read about common deep dives and pitfalls.

## 📡 Pushing Realtime Updates

In many systems, you'll need to be able to make updates to the user in real-time. For synchronous APIs, this is as simple as returning a response once the request is completed. For other systems like chat applications, notifications, or live dashboards, you'll need to be able to push updates to the user as they happen.

There are a lot of decisions to make when implementing realtime updates. First, you'll need to choose a protocol. Simple HTTP polling is the simplest option, but it's not the most efficient. Server-sent events (SSE) and websockets are purpose-built for realtime updates, but the infrastructure can be tricky to get right. Read our [Networking Essentials](https://www.hellointerview.com/learn/system-design/core-concepts/networking-essentials) core concept for a deep dive on the protocol choice. We generally recommend starting with HTTP polling until it no longer serves your needs. Once you're there, you can consider SSE or websockets.

For the server side of realtime updates, you again have more options! Pub/Sub services are a common way to decouple the publisher and subscriber (used in our [Whatsapp](https://www.hellointerview.com/learn/system-design/problem-breakdowns/whatsapp) breakdown), while stateful servers in a consistent hash ring or other configuration can be used for situations where processing is heavier (used in our [Google Docs](https://www.hellointerview.com/learn/system-design/problem-breakdowns/google-docs) breakdown).

![Realtime Updates Challenges](assets/3LEigIxByUJ2.2o5brx2af4kyd.svg)

We talk about all of these options at length in our [Pushing Realtime Updates](https://www.hellointerview.com/learn/system-design/patterns/realtime-updates) Pattern.

## ⏳ Managing Long-Running Tasks

Many operations in distributed systems take too long for synchronous processing - video encoding, report generation, bulk operations, or any task that takes more than a few seconds. The Managing Long-Running Tasks pattern splits these operations into immediate acknowledgment and background processing.

When users submit heavy tasks, your web server instantly validates the request, pushes a job to a queue (like Redis or Kafka), and returns a job ID within milliseconds. Separate worker processes continuously pull jobs from the queue and execute the actual work. This provides fast user response times, independent scaling of web servers and workers, and fault isolation.

> Many candidates are quick to pull the trigger on pushing their processing behind a queue, but this is frequently a bad decision and you need to be careful about the tradeoffs. If you have short-running jobs, returning the status of the job synchronously with the request simplifies your architecture dramatically providing clearer back-pressure and better user experience.

The key technologies are message queues for job coordination and worker pools for processing. You'll need to handle job status tracking, retries, and failure scenarios like dead letter queues for poison messages.

![Long Running Tasks](assets/Mq5xA3uNbPsW.2_xpdngz4ol-b.svg)

Get the full breakdown of async worker pools, job queues, and failure handling in our [Managing Long-Running Tasks](https://www.hellointerview.com/learn/system-design/patterns/long-running-tasks) Pattern.

## 🔒 Dealing with Contention

When multiple users try to access the same resource simultaneously, like booking the last concert ticket or bidding on an auction item, you need mechanisms to prevent race conditions and ensure data consistency. This pattern addresses coordination challenges in distributed systems.

Solutions range from database-level approaches like pessimistic locking and optimistic concurrency control to distributed coordination mechanisms. The key is understanding when to use atomicity and transactions versus explicit locking strategies. For distributed systems, you might need distributed locks, two-phase commit protocols, or queue-based serialization.

Trade-offs include performance versus consistency guarantees, and simple database solutions versus complex distributed coordination. Most problems start with single-database solutions before scaling to distributed approaches.

> Databases are built around problems of contention. When you separate your data into multiple databases, you're taking on all of the challenges that the database systems were originally designed to solve. In some cases this can be completely appropriate, but be careful about doing it prematurely. Interviewers are keen to dig in and see if you really understand all that you're giving up by breaking your data apart.

![Example of a race condition](assets/Pggz3dAK7rJG.3x16hientrwdt.svg)

Dive deeper into locks, transactions, and distributed coordination techniques in our [Dealing with Contention](https://www.hellointerview.com/learn/system-design/patterns/dealing-with-contention) Pattern.

## 📖 Scaling Reads

As your application grows from hundreds to millions of users, read traffic often becomes the first bottleneck. While writes create data, reads consume it - and read traffic typically grows much faster than write traffic. The Scaling Reads pattern addresses high-volume read requests through database optimization, horizontal scaling, and intelligent caching.

For most applications, the read-to-write ratio starts at 10:1 but often reaches 100:1 or higher. Consider Instagram: when you open the app, you see dozens of photos requiring hundreds of database queries for metadata, user info, and engagement data. Meanwhile, you might only post once per day - a single write operation.

The solution follows a natural progression: optimize read performance within your database through indexing and denormalization, scale horizontally with read replicas, then add external caching layers like Redis and CDNs.

Key considerations include managing cache invalidation, handling replication lag in read replicas, and dealing with hot keys where millions of users request the same popular content simultaneously.

![Database Read Scaling](assets/2qkV4Dk_8L2V.1y7z8qi9oppk0.svg)

Learn about indexing strategies, read replicas, and cache invalidation patterns in our [Scaling Reads](https://www.hellointerview.com/learn/system-design/patterns/scaling-reads) Pattern.

## ✍️ Scaling Writes

As your application grows from hundreds to millions of writes per second, individual database servers and storage systems hit hard limits. The Scaling Writes pattern addresses write bottlenecks through [sharding](https://www.hellointerview.com/learn/system-design/core-concepts/sharding), batching, and intelligent load management.

The core strategies are horizontal [sharding](https://www.hellointerview.com/learn/system-design/core-concepts/sharding) (distributing data across multiple servers), vertical partitioning (separating different types of data), and handling write bursts through queues and load shedding. Key considerations include selecting good partition keys that distribute load evenly while keeping related data together.

For burst handling, you can use write queues to buffer temporary spikes or implement load shedding to prioritize important writes during overload. Batching techniques help reduce per-operation overhead by grouping multiple writes together.

![Good and Bad Partition Keys](assets/9k8uhxCPdLNu.1g-ybku-ecjw5.svg)

Read our comprehensive guide to [sharding](https://www.hellointerview.com/learn/system-design/core-concepts/sharding), partitioning, and handling write bursts in our [Scaling Writes](https://www.hellointerview.com/learn/system-design/patterns/scaling-writes) Pattern.

## 📦 Handling Large Blobs

Large files like videos, images, and documents need special handling in distributed systems. Instead of routing gigabytes through your application servers, this pattern uses direct client-to-storage transfers with presigned URLs and CDN delivery.

Your application server generates temporary, scoped credentials (presigned URLs) that let clients upload directly to blob storage like S3. Downloads come from CDNs with signed URLs for access control. This eliminates your servers as bottlenecks while providing resumable uploads, progress tracking, and global distribution.

Key challenges include state synchronization between your database metadata and blob storage, handling upload failures, and managing the lifecycle of large files. Event notifications from storage services help keep your application state consistent.

![Large Blobs](assets/Yaq3q4VsKHEC.3m0bjpqk-kj0f.svg)

Explore advanced techniques for presigned URLs, resumable uploads, and CDN delivery in our [Large Blobs](https://www.hellointerview.com/learn/system-design/patterns/large-blobs) Pattern.

## 🔗 Multi-Step Processes

Complex business processes often involve multiple services and long-running operations that must survive failures, retries, and external dependencies. This pattern provides reliable coordination for workflows like order fulfillment, user onboarding, or payment processing.

Solutions range from simple single-server orchestration to sophisticated workflow engines and durable execution systems. Event sourcing provides a distributed approach where each step emits events that trigger subsequent steps. Modern workflow systems like Temporal or AWS Step Functions handle state management, failure recovery, and retry logic automatically.

The key insight is moving from scattered state management and manual error handling to declarative workflow definitions where the system guarantees exactly-once execution and maintains complete audit trails.

![Multi-Step Processes](assets/G3gao4pA_BBD.1d6f4kl1bq4i_.svg)

See detailed examples and implementation strategies for workflow engines and durable execution in our [Multi-Step Processes](https://www.hellointerview.com/learn/system-design/patterns/multi-step-processes) Pattern.

## 📍 Proximity-Based Services

Several systems like [Design Uber](https://www.hellointerview.com/learn/system-design/problem-breakdowns/uber) or [Design Gopuff](https://www.hellointerview.com/learn/system-design/problem-breakdowns/gopuff) will require you to search for entities by location. [Geospatial indexes](https://www.hellointerview.com/learn/system-design/deep-dives/proximity-search) are the key to efficiently querying and retrieving entities based on geographical proximity. These services often rely on extensions to commodity databases like [PostgreSQL with PostGIS extensions](https://postgis.net/) or [Redis' geospatial data type](https://redis.io/docs/latest/develop/data-types/geospatial/), or dedicated solutions like Elasticsearch with geo-queries enabled.

The architecture typically involves dividing the geographical area into manageable regions and indexing entities within these regions. This allows the system to quickly exclude vast areas that don't contain relevant entities, thereby reducing the search space significantly.

> While geospatial indexes are great, they're only really necessary when you need to index hundreds of thousands or millions of items. If you need to search through a map of 1,000 items, you're better off scanning all of the items than the overhead of a purpose-built index or service.

Note that most systems won't require users to be querying globally. Often, when proximity is involved, it means users are looking for entities _local_ to them.

## 🎯 Pattern Selection

These patterns often work together to solve complex system design challenges. A video platform might use **Large Blobs** for video uploads, **Long-Running Tasks** for transcoding, **Realtime Updates** for progress notifications, and **Multi-Step Processes** to coordinate the entire workflow.

The diagram below shows how these four patterns compose in that single video-platform example — each pattern owning one stage of the flow:

```mermaid
graph LR
    U["User<br/>uploads video"] --> LB["📦 Large Blobs<br/>direct-to-storage<br/>presigned URL"]
    LB --> LR["⏳ Long-Running Tasks<br/>transcoding via<br/>job queue + workers"]
    LR --> RT["📡 Realtime Updates<br/>progress<br/>notifications"]
    RT --> Ready["Video ready<br/>to stream"]

    MS["🔗 Multi-Step Processes<br/>coordinates the<br/>whole workflow"] -.orchestrates.-> LB
    MS -.orchestrates.-> LR
    MS -.orchestrates.-> RT

    style LB fill:#EAF5FD
    style LR fill:#FFF6C9
    style RT fill:#EDE8FA
    style MS fill:#FFF6C9
    style Ready fill:#DDF3EC
```

The key is recognizing which patterns apply to your specific problem and understanding their trade-offs. Start with simpler approaches (polling, single-server orchestration) and only add complexity when you have specific requirements that demand it.

In system design interviews, proactively identifying and applying these patterns demonstrates architectural maturity and helps you focus on the most important aspects of your design rather than getting bogged down in implementation details.

## 🎓 Key Takeaways

- **Patterns are the senior-engineer shortcut.** Recognizing which patterns a design needs lets you fall back on best practices, spot common failure modes early, and save the time you'd otherwise spend reinventing the wheel.
- **The core catalog is small:** realtime updates, long-running tasks, contention, scaling reads, scaling writes, large blobs, multi-step processes, and proximity search cover the vast majority of interview problems.
- **Start simple, then add complexity.** Prefer HTTP polling over websockets, synchronous responses over queues, and single-database solutions over distributed coordination — reach for the heavier tool only when a specific requirement demands it.
- **Watch the premature-async and premature-split traps.** Pushing short jobs behind a queue or splitting data across databases before you need to gives up back-pressure, clarity, and the guarantees databases were built to provide.
- **Patterns compose.** Real systems (like a video platform) stack several at once — Large Blobs + Long-Running Tasks + Realtime Updates coordinated by a Multi-Step Process — so learn how they fit together, not just in isolation.
- **Geospatial indexes only earn their keep at scale.** For a few thousand items, scanning beats the overhead of a purpose-built proximity index.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: The Building Blocks Behind the Patterns

<details>
<summary><strong>Q1 · Mid</strong> · What are polling, long polling, SSE and WebSockets, and why start with polling?</summary>

All four get new data to the client. They differ in who speaks and how long the connection lives:

- **Polling:** the client asks again on a timer. It is simple, but most requests return nothing and an update can wait a full interval.
- **Long polling:** the server holds each request open until there is data or a timeout, then the client asks again.
- **Server-sent events (SSE):** one long-lived HTTP response that the server keeps writing events into. It is one-way, and the browser's `EventSource` reconnects on its own.
- **WebSockets:** one long-lived connection where both sides send messages freely.

Start with **polling until it no longer serves your needs**. The push options need servers and load balancers that handle many long-lived connections, and that infrastructure is tricky to get right.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is a check-then-act race condition, and how does a conditional update close it?</summary>

It happens when code reads a value, decides, then writes, and another request changes the value in between. Two buyers clicking Buy on the last ticket is the classic **check-then-act race**. Both requests read "1 seat left", both decide to sell, and both write, so the seat is sold twice. The gap between reading the count and writing it is the bug. The simplest fix closes the gap inside the database with one **conditional update**: `UPDATE ... SET seats = seats - 1 WHERE seats > 0`. The second update waits for the first, re-checks the condition against the new row, and changes nothing. Your code then checks how many rows changed, and zero means "sold out".

</details>

<details>
<summary><strong>Q3 · Mid</strong> · A request starts a job that takes minutes. What does the server return, and how does the client learn the result?</summary>

The server validates the request, puts a job on a **queue**, and answers at once, typically `202 Accepted` with a **job ID** or a status URL. Separate **workers** pull jobs from the queue and do the work. The client then polls the status endpoint (the server can suggest a delay with `Retry-After`) or gets a push when the job finishes. For example, a video upload returns a job ID in milliseconds, and a worker transcodes the video in the background.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What is a presigned URL, and why does it take load off your servers?</summary>

A presigned URL is a link your server signs that lets the holder do **one operation on one object for a limited time**, such as "upload `photos/123.jpg` in the next 15 minutes". The storage service checks the signature, so your server never sees the bytes. Your server's job shrinks to deciding who may upload or download. The general idea is called the **valet key** pattern: hand out a narrow, short-lived key instead of carrying the data yourself.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · What is a read replica, and what is replication lag?</summary>

A **read replica** is a copy of the primary database that serves reads, so reads spread across machines while writes still go to the primary. The primary ships its changes to replicas, usually asynchronously, so a replica can be a little behind. That delay is **replication lag**. The classic bug: a user edits their profile, the next page load reads from a lagging replica, and the old profile appears. A common fix is to read that user's own data from the primary for a short time after they write it.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · Why can't a normal B-tree index on latitude answer "drivers within 2 km of me"?</summary>

A B-tree sorts by one value. A latitude range matches a thin band that circles the whole planet, so the database still has to check longitude for every row in that band. A **geospatial index** groups points by two-dimensional area instead. PostGIS builds an R-tree over bounding boxes, and Redis stores geohash scores in a sorted set. The query runs in two passes: a cheap index lookup finds candidates in nearby boxes, then an exact distance check filters them.

</details>

### 🧭 Recognizing and Choosing Patterns

<details>
<summary><strong>Q7 · Mid</strong> · A video platform lets users upload videos, transcodes them, and shows progress. Which patterns would you reach for, and what does each own?</summary>

Four patterns compose here. **Large Blobs** handles the upload straight to storage with a presigned URL. **Long-Running Tasks** handles transcoding through a job queue and a worker pool. **Realtime Updates** pushes progress to the user. **Multi-Step Processes** coordinates the whole workflow. Naming the pattern per stage lets you skip rediscovering the basics and spend time on the hard parts.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · A candidate puts every slow-looking job behind a queue. When is that the wrong call?</summary>

It is wrong for **short-running jobs**. Returning the result synchronously keeps the architecture far simpler and gives clearer back-pressure and a better user experience. A queue earns its place when work takes more than a few seconds (video encoding, report generation, bulk operations). Then the web server validates the request, enqueues a job, and returns a job ID within milliseconds. You also take on job status tracking, retries, and dead letter queues for poison messages, so the cost must be justified.

</details>

### 📖 Scaling Reads, Writes and Contention

<details>
<summary><strong>Q9 · Mid</strong> · Read traffic is the first bottleneck in your design. In what order do you scale reads, and what can go wrong?</summary>

Go in order of cost. First optimize inside the database with **indexing and denormalization**. Then scale horizontally with **read replicas**. Then add external caching such as **Redis and CDNs**. Read-to-write ratios usually start at 10:1 and often reach 100:1 or higher, which is why reads hit the wall first. The risks to name are **cache invalidation**, **replication lag** on replicas, and **hot keys** when millions of users request the same popular content.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Writes have outgrown a single database server. What are your options and how do you pick a partition key?</summary>

There are three families. **Sharding** spreads data across servers, **vertical partitioning** separates different kinds of data, and **queues, batching and load shedding** handle bursts. A queue buffers a temporary spike, batching cuts per-operation overhead by grouping writes, and load shedding drops lower-priority writes during overload. A good partition key distributes load evenly while keeping related data together. A key that funnels traffic to one shard creates a hot spot.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · Two users try to buy the last concert ticket at the same moment. How do you prevent a double sale, and when do you need distributed coordination?</summary>

Start with a **single database**. A conditional update usually settles it. A transaction alone does not: at PostgreSQL's default Read Committed level, two transactions can still both read "1 left" and both sell. When the decision needs application logic, use **pessimistic locking** (lock the seat row before checking it) or **optimistic concurrency control** (the write carries the version you read, and the loser retries or gets "sold out"). Distributed locks, two-phase commit, or queue-based serialization come in only when the data is already split across systems. The trade-off is performance versus consistency guarantees, and simple database solutions versus complex coordination. Most problems should be solved before you reach the distributed options.

</details>

<details>
<summary><strong>Q12 · Staff</strong> · To scale, you propose splitting the data across several databases. What does the interviewer probe, and how do you respond?</summary>

Databases are built around contention problems, so splitting data means you **take on all the challenges they were designed to solve**: transactions, locking, and consistency across the split. The interviewer wants to see that you understand what you give up. A strong answer first shows a single database with replicas and caching cannot meet the numbers, then picks boundaries so related data stays together and cross-store coordination is rare. It also states which coordination mechanism (distributed lock, two-phase commit, or serialization through a queue) covers the cases that remain.

</details>

### 📦 Blobs, Workflows and Location

<details>
<summary><strong>Q13 · Senior</strong> · Users upload and download multi-gigabyte files. Why not route them through your application servers, and what breaks if you skip that?</summary>

Routing gigabytes through app servers makes them the bottleneck. Instead the server hands out a temporary, scoped **presigned URL** so the client uploads directly to blob storage such as S3, and downloads come from a **CDN with signed URLs** for access control. This also gives resumable uploads, progress tracking, and global distribution. The hard parts are **keeping database metadata and blob storage in sync**, handling upload failures, and managing file lifecycle. Event notifications from storage tell your application when an upload completes, and a periodic check catches any notification that never arrives.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · An order-fulfillment flow spans several services and must survive crashes, retries, and slow dependencies. How do you coordinate it, and how far do you go?</summary>

Match the tool to the need. The options run from **simple single-server orchestration**, to **event sourcing** where each step emits events that trigger the next, to **workflow engines and durable execution** such as Temporal or AWS Step Functions that handle state, failure recovery, and retries for you. The gain from an engine is moving from scattered state and manual error handling to declarative workflow definitions with a complete audit trail. Retries still mean a step can run more than once, so each step that calls another service must be **idempotent** (for example, keyed by order ID). The cost is a new dependency to run and reason about. Start with the simple option and add an engine when the flow's failure handling gets painful.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · You are designing Uber and propose a geospatial index for nearby drivers. How do you defend that, and how do you shape it?</summary>

A geospatial index is justified only at scale. It is needed when you must index **hundreds of thousands or millions of items**. For about 1,000 items, scanning them all beats the overhead of a purpose-built index or service. At scale, divide the map into manageable regions, index entities within each, and skip the vast areas that cannot contain a match. Most proximity queries are local, so users rarely query globally. Options include PostGIS on Postgres, Redis's geospatial type, or Elasticsearch with geo-queries.

</details>

### 📖 Sources

- MDN Web Docs, [Using server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events). Covers the one-way event stream, automatic reconnection and the `retry` field.
- Microsoft Azure Architecture Center, [Asynchronous Request-Reply pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/async-request-reply) and [Valet Key pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/valet-key). Cover the `202 Accepted` plus status-polling flow for long jobs and the time-limited, narrowly scoped key behind presigned URLs.
- PostgreSQL, [Transaction Isolation](https://www.postgresql.org/docs/current/transaction-iso.html). Explains how a second `UPDATE` waits for the first and re-checks its `WHERE` clause against the new row.
- Temporal, [Activity Definition](https://docs.temporal.io/activity-definition). Explains why workflow steps are retried and must be idempotent.
- PostGIS, [Spatial Indexing](https://postgis.net/workshops/postgis-intro/indexing.html). Covers the R-tree over bounding boxes and the two-pass index-then-exact-test query.

## 📚 Related Concepts

- [Pushing Realtime Updates](../Patterns/Real-TimeUpdates.md) — polling vs. SSE vs. websockets, pub/sub, and stateful servers.
- [Managing Long-Running Tasks](../Patterns/ManagingLongRunningTasks.md) — async worker pools, job queues, and failure handling.
- [Dealing with Contention](../Patterns/DealingWithContention.md) — locks, transactions, and distributed coordination.
- [Scaling Reads](../Patterns/ScalingReads.md) — indexing, read replicas, and caching layers.
- [Scaling Writes](../Patterns/ScalingWrites.md) — sharding, partitioning, and handling write bursts.
- [Handling Large Blobs](../Patterns/HandlingLargeBlobs.md) — presigned URLs, resumable uploads, and CDN delivery.
- [Multi-Step Processes](../Patterns/Multi-StepProcesses.md) — workflow engines, event sourcing, and durable execution.
- [Proximity Search](../DeepDives/ProximitySearch.md) — geospatial indexes for location-based queries.
- [Sharding](../../CoreConcepts/Sharding.md) — the write-scaling backbone behind partitioned data.
- [Consistent Hashing](../../CoreConcepts/ConsistentHashing.md) — the hash ring used for stateful realtime servers.
- [Caching](../../CoreConcepts/Caching.md) — the read-scaling workhorse across these patterns.
- [Networking](../../CoreConcepts/Networking.md) — protocol choices that underpin realtime update delivery.
