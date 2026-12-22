# 🖱️ Ad Click Aggregator

> **Overview**: An Ad Click Aggregator collects and summarizes ad clicks so advertisers can track campaign performance. The design must handle peaks of 10k clicks per second, serve sub-second analytics queries at 1-minute granularity, and preserve enough event data to recover from processing failures. It uses a durable stream such as Kafka or Kinesis, pre-aggregates events with Flink, and stores summaries in an OLAP database. Retries and replays are handled with deduplication and repeat-safe updates.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [Understanding the Problem](#understanding-the-problem)
- [The Set Up](#the-set-up)
- [High-Level Design](#high-level-design)
- [Potential Deep Dives](#potential-deep-dives)
- [What is Expected at Each Level?](#what-is-expected-at-each-level)

---

Practice with guided hints and real-time feedback

Watch the author walk through the problem step-by-step

Watch the author walk through the problem step-by-step

## 🧒 Layman's Explanation

Picture a concert with several entrances. Every **ticket scan** (an ad click) is written into a **sealed entry log** (a Kafka or Kinesis stream) the moment it happens. A **tally clerk** (Flink) counts scans per minute and posts the totals on a **board** (an OLAP database) that organizers read instantly. Each ticket carries a unique number, so a scan that is retried is not counted twice. If a clerk miscounts, staff **recount from the saved log** (reconciliation) and fix the board.

```mermaid
flowchart LR
    A["Ticket scan<br/>(ad click)"] --> B["Ticket number check<br/>(impression ID dedup)"]
    B --> C["Sealed entry log<br/>(Kafka or Kinesis stream)"]
    C --> D["Tally clerk<br/>(Flink per-minute counts)"]
    D --> E["Totals board<br/>(OLAP database)"]
    C --> F["Recount from saved log<br/>(Spark reconciliation)"]
    F --> E

    style A fill:#f3e5f5
    style B fill:#FFE4B5
    style C fill:#e1f5ff
    style D fill:#FFE4B5
    style E fill:#90EE90
    style F fill:#FFE4B5
```

## 🎯 Understanding the Problem

> 🖱️ What is an Ad Click Aggregator An Ad Click Aggregator is a system that collects and aggregates data on ad clicks. It is used by advertisers to track the performance of their ads and optimize their campaigns. For our purposes, we will assume these are ads displayed on a website or app, like Facebook.

### [Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#1-functional-requirements)

**Core Requirements**

1. Users can click on an ad and be redirected to the advertiser's website
2. Advertisers can query ad click metrics over time with a minimum granularity of 1 minute

**Below the line (out of scope):**

- Ad targeting
- Ad serving
- Cross device tracking
- Integration with offline marketing channels

### [Non-Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#2-non-functional-requirements)

Before we jump into our non-functional requirements, it's important to ask your interviewer about the scale of the system. For this design in particular, the scale will have a large impact on the database design and the overall architecture.

We are going to design for a system that has 10M active ads and a peak of 10k clicks per second. Since traffic varies throughout the day and 10k is our peak (not sustained) rate, the average throughput will be much lower. If we assume the average is roughly 1k clicks per second (a common heuristic is peak ≈ 10x average), that gives us about 1k * 86,400 seconds/day ≈ 100M clicks per day.

With that in mind, let's document the non-functional requirements:

**Core Requirements**

1. Scalable to support a peak of 10k clicks per second
2. Low latency analytics queries for advertisers (sub-second response time)
3. Fault tolerant and accurate data collection. We should not lose any click data.
4. As realtime as possible. Advertisers should be able to query data as soon as possible after the click.
5. Idempotent click tracking. We should not count the same click multiple times.

**Below the line (out of scope):**

- Fraud or spam detection
- Demographic and geo profiling of users
- Conversion tracking

Here's how it might look on your whiteboard:

![Requirements](assets/DsFSKyPYkJK6.2iydlu5x85h_7.svg)

## 🗺️ The Set Up

### Planning the Approach

For this question, which is less of a user-facing product and more focused on data processing, we're going to follow the delivery framework outlined [here](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery), focusing on the system interface and the data flow.

### [System Interface](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#api-or-system-interface-5-minutes)

For data processing questions like this one, it helps to start by defining the system's interface. This includes clearly outline what data the system receives and what it outputs, establishing a clear boundary of the system's functionality. The inputs and outputs of this system are very simple, but it's important to get these right!

1. **Input**: Ad click data from users.
2. **Output**: Ad click metrics for advertisers.

### [Data Flow](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#optional-data-flow-5-minutes)

The data flow is the sequential series of steps we'll cover in order to get from the inputs to our system to the outputs. Clarifying this flow early will help to align with our interviewer before the high-level design. For the ad click aggregator:

1. User clicks on an ad on a website.
2. The click is tracked and stored in the system.
3. The user is redirected to the advertiser's website.
4. Advertisers query the system for aggregated click metrics.

> Note that this is simple, we will improve upon as we go, but it's important to start simple and build up from there.

## 🏗️ [High-Level Design](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#high-level-design-10-15-minutes)

### 1) Users can click on ads and be redirected to the target

Let's start with the easy part, when a user clicks on an ad in their browser, we need to make sure that they're redirected to the advertiser's website. We'll introduce an Ad Placement Service which will be responsible for placing ads on the website and associating them with the correct redirect URL. Think of this as the service that decides which ad to show a user and delivers the ad creative (image, text, etc.) along with metadata like the redirect URL. We're treating it as a black box since ad targeting and serving are out of scope. We just need to know that it exists and provides the ads that users see.

When a user clicks on an ad which was placed by the Ad Placement Service, we will send a request to our `/click` endpoint, which will track the click and then redirect the user to the advertiser's website.

![Handle Redirect](assets/a9sBDoUlWF8P.44lkfmoi6s7uj.svg)

There are two ways we can handle this redirect, with one being simpler and the other being more robust.

The simplest thing we can do is send over a redirect URL with each ad that's placed on the website. When a user clicks on the ad, the browser will automatically redirect them to the target URL. It's simple, straightforward, and requires no additional server side logic. We would then, in parallel, POST to our `/click` endpoint to track the click.

The downside with this approach is that users could go to an advertiser's website without us knowing about it. This could lead to discrepancies in our click data and make it harder for advertisers to track the performance of their ads. Sophisticated users could grab the url off of the page and navigate to it directly, bypassing our click tracking entirely. Someone would probably build a browser extension to do this.

A more robust solution is to have the user click on the ad, which will then send a request to our server. Our server can then track the click and respond with a redirect to the advertiser's website via a 302 (redirect) status code.

This way, we can ensure that we track every click and provide a consistent experience for users and advertisers. This approach also allows us to append additional tracking parameters to the URL, which can help the advertiser track the source of the click, but this is out of scope so we won't go into more detail here.

The only downside is the added complexity, which could slow down the user experience. We need to make sure that our system can handle the additional load and respond quickly to the user's request.

### 2) Advertisers can query ad click metrics over time at 1 minute intervals

Our users were successfully redirected, now let's focus on the advertisers. They need to be able to quickly query metrics about their ads to see how they're performing. We'll expand on the click processor path that we introduced above by breaking down some options for how a click is processed and stored.

Once our `/click` endpoint receives a request what happens next?

When a click comes in from a user, we can simply store that click event in our database. The schema would look something like this:

| EventId | Ad Id | User Id | Timestamp |
| --- | --- | --- | --- |
| 1 | 123 | 456 | 1640000000 |

Then, when an advertiser wants to query metrics, we would query the database for all events that match the ad ID and time range running a `GROUP BY` query to get the metrics that they need. For example,

```sql
SELECT
  COUNT(*) as total_clicks,
  COUNT(DISTINCT UserId) as unique_users
FROM ClickEvents
WHERE AdId = 123
  AND Timestamp BETWEEN 1640000000 AND 1640000001
```

![Store and Query From the Same Database](assets/VtmSgBaIuKvH.3myyim7ay5o7t.svg)

Frankly, at our scale, this solution sucks. The database will quickly become a bottleneck as we scale up to 10k clicks per second. The `GROUP BY` query will be slow and inefficient, and we won't be able to provide low latency queries to advertisers -- breaking our non-functional requirement.

A better solution is to have a separate analytics database that stores pre-aggregated data. When a click comes in, we will store the raw event in our event database. Then, in batches, we can process the raw events and aggregate them into a separate database that is special optimized for querying.

The schema for our analytics database could look something like this:

| Ad Id | Minute Timestamp | Unique Clicks |
| --- | --- | --- |
| 123 | 1640000000 | 100 |

When an advertiser wants to query metrics, we simply query this analytics database for the metrics that they need. This allows us to provide low latency queries since we did the expensive aggregation work in advance.

To pull this off, we'll need an event database that is optimized for lots of writes. [Cassandra](https://www.hellointerview.com/learn/system-design/deep-dives/cassandra) is a good choice here. It uses a storage structure based on [LSM trees](https://en.wikipedia.org/wiki/Log-structured_merge-tree). It first writes to an append-only commit log on disk for durability, then to an in-memory sorted structure called a memtable. Memtables are periodically flushed to disk as SSTables. These SSTables, while optimized for reads of specific rows, are not optimized for range queries or aggregations which is why we need to do the batch processing to pre-aggregate.

In order to do the batch processing, we can use a tool like [Apache Spark](https://spark.apache.org/). Spark is a distributed computing engine that is optimized for these types of workflows and can handle the large volume of data that we will be processing.

How much data will we be processing exactly?

Well, if we have 10k clicks per second and we choose to run our batch processing every 5 minutes, we will be processing 3M events per batch. Each event will only be a hundred bytes at most, so we will be processing 300MB of data per batch. Honestly, 300MB is small enough that you could process it on a single machine. You don't strictly need Spark for this volume. But Spark gives us a framework for distributing the work if the data grows, and more importantly, it gives us a well-understood MapReduce paradigm that's easy to reason about in an interview.

Using map-reduce, Spark will read the raw events in parallel chunks, aggregate them by ad ID and minute timestamp, and then write the aggregated data to our analytics database.

For an analytics database, we want a technology that is optimized for reads and aggregations. Online Analytical Processing (OLAP) databases like Redshift, Snowflake, or BigQuery are all good choices here. OLAP databases use columnar storage formats that make aggregation queries (COUNT, SUM, AVG over millions of rows) extremely fast compared to row-based databases. They are optimized for these types of queries and can handle the large volume of data that we will be storing.

> You might wonder why we're not using a time series database (TSDB) like InfluxDB or TimescaleDB here. TSDBs are great when your primary access pattern is "give me the values of metric X over time range Y" with relatively low cardinality. Our system has millions of ad IDs, and advertisers will eventually want to slice data by multiple dimensions (device type, geography, campaign, etc.). OLAP databases handle this high-cardinality, multi-dimensional querying much better. That said, if your interviewer's requirements are truly limited to simple time-range queries over a single metric, a TSDB is a perfectly reasonable choice to propose. Just be ready to discuss the trade-offs.

![Batch Processing](assets/iUeYMlmDFGRa.43la8-muqe31y.svg)

1. The ad click is sent to the click processor service.
2. The click processor service writes the event to our event store.
3. Every N minutes, a cron job kicks off a spark job that reads the events from the event store and aggregates them.
4. The aggregated data is stored in an OLAP database for querying.
5. Advertisers can query the OLAP database to get metrics on their ads.

This solution works, and it works pretty well, but there are several key challenges that prevent it from being a "great" solution. First, the batched processing job introduces a significant delay in the data pipeline. Advertisers will always be querying data that is at a couple minutes old. This is not ideal and something we can improve upon. Second, handling traffic spikes is trickier. If we get a sudden burst of clicks, the event store could see write pressure, and the next batch job has to process a much larger window of data, potentially causing it to run longer than the batch interval itself. This cascading delay means advertisers see increasingly stale data right when they need it most (e.g., during a big ad launch).

While the simple inclusion of a queue between the click processor and the event store would help absorb write spikes, it would not solve the latency problem. To address both of these challenges, we can introduce a stream processing design that processes events in real-time.

To address the latency and scalability issues, let's introduce a stream for real-time processing. This system allows us to process events as they come in, rather than waiting for a batch job to run.

When a click comes in our click processing service will immediately write the event to a stream like [Kafka](https://kafka.apache.org/) or [Kinesis](https://aws.amazon.com/kinesis/). We then need a stream processor like [Flink](https://flink.apache.org/) or [Spark Streaming](https://spark.apache.org/streaming/) to read the events from the stream and aggregate them in real-time.

You might be wondering why we need a dedicated stream processor like Flink. Can't we just use regular Kafka consumers that keep a running count in memory and flush to the database every minute? You could, and for a mid-level interview that's a reasonable answer. But Flink gives us several things that are painful to build yourself. It handles windowed aggregations with event-time semantics (so out-of-order events can land in the correct minute bucket), watermarks that estimate when a window is ready to close, and fault tolerance with state recovery. Replays can still happen across processing and storage boundaries, so the destination should support repeat-safe updates. Rolling your own version of all that on top of raw Kafka consumers is doable but error-prone.

This works by keeping a running count of click totals in memory and updating them as new events come in. We use event time (when the click actually occurred) rather than processing time (when Flink received the event) to ensure accurate aggregations even when events arrive out of order. [Flink](https://www.hellointerview.com/learn/system-design/deep-dives/flink) uses watermarks to track event time progress and handle late-arriving events. When we reach the end of a time window, we can flush the aggregated data to our OLAP database.

![Real-time Analytics With Stream Processing](assets/t3UCP2ZwW0NM.1uj7clcxyb2-l.svg)

Now, when a click comes in:

1. The click processor service writes the event to a stream like Kafka or Kinesis.
2. A stream processor like Flink or Spark Streaming reads the events from the stream and aggregates them in real-time.
3. The aggregated data is stored in our OLAP database for querying.
4. Advertisers can query the OLAP database to get metrics on their ads in near real-time.

Astute readers may recognize that the latency from click to query between this solution and the "good" solution is not all that different depending on what aggregation window we choose for Flink and how often we run Spark jobs. If we aggregate on minute boundaries and also run our Spark jobs every minute, the latency is about the same (just slightly higher for the batch processing solution due to the time it takes to run the Spark job). That said, we have levers to play with. It's much more realistic for us to decrease the Flink aggregation window than it is for us to increase the Spark job frequency given the overhead of running Spark jobs. This means we could aggregate clicks every couple of seconds with this streaming approach to decrease latency, while we'd be hard-pressed to run Spark jobs every couple of seconds.

Even better, Flink has flush intervals that can be configured, so we can aggregate on a minute boundary but flush the results every couple of seconds. This way, we get the best of both worlds, and the latest minute's data will just be incomplete until the minute boundary is reached, which would be the expected behavior.

The design evolves through three stages, each fixing the bottleneck of the last:

```mermaid
graph LR
    A["Same DB<br/>store raw clicks<br/>GROUP BY on query"] -->|"GROUP BY too slow<br/>at 10k clicks/s"| B["Batch pre-aggregation<br/>Cassandra event store<br/>Spark to OLAP"]
    B -->|"data always<br/>minutes stale"| C["Stream processing<br/>Kafka + Flink<br/>near real-time to OLAP"]

    style A fill:#FCE5EA
    style B fill:#FFF6C9
    style C fill:#DDF3EC
```

Ad click aggregation is a textbook scaling writes problem. We're ingesting 10k clicks per second at peak, which dwarfs the read load from advertisers querying metrics. The entire architecture (stream buffering with Kafka/Kinesis, pre-aggregation in Flink, and partitioning by AdId) is driven by the need to handle high write throughput without losing data.

## 🔬 [Potential Deep Dives](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#deep-dives-10-minutes)

### 1) How can we scale to support 10k clicks per second?

Let's walk through each bottleneck the system could face from the moment a click is captured and how we can overcome it:

1. **Click Processor Service**: We can easily scale this service horizontally by adding more instances. Most modern cloud providers like AWS, Azure, and GCP provide managed services that automatically scale services based on CPU or memory usage. We'll need a load balancer in front of the service to distribute the load across instances.
2. **Stream**: Both Kafka and Kinesis are distributed and can handle a large number of events per second but need to be properly configured. Kinesis, for example, has a limit of 1MB/s or 1000 records/s per shard, so we'll need to add some [sharding](https://www.hellointerview.com/learn/system-design/core-concepts/sharding). Sharding by AdId is a natural choice, this way, the stream processor can read from multiple shards in parallel since they will be independent of each other (all events for a given AdId will be in the same shard).
3. **Stream Processor**: The stream processor, like Flink, can also be scaled horizontally by adding more tasks or jobs. We'll have a separate Flink job reading from each shard doing the aggregation for the AdIds in that shard.
4. **OLAP Database**: Managed OLAP warehouses like Snowflake or BigQuery handle scaling automatically—you don't control data placement directly. For self-managed solutions like ClickHouse, you can shard by AdvertiserId so all data for a given advertiser lives on the same node, making queries for that advertiser's ads faster. This is in anticipation of advertisers querying for all of their active ads in a single view. Of course, it's important to monitor query performance to ensure it's meeting SLAs.

With the above scaling strategies, we should be able to handle a peak of 10k clicks per second. **There is just one remaining issue, hot shards.** Consider the case where Nike just launched a new Ad with Lebron James. This Ad is getting a lot of clicks and all of them are going to the same shard. This shard is now overwhelmed, which increases latency and, in the worst case, could even cause data loss.

To solve the hot shard problem, we need a way of further partitioning the data. One popular approach is to update the partition key by appending a random number to the AdId. We could do this only for the popular ads as determined by ad spend or previous click volume. This way, the partition key becomes `AdId:0-N` where `N` is the number of additional partitions for that AdId.

When writing to the OLAP database, Flink strips the suffix and uses the original AdId as the key. Since we're doing upserts with SUM aggregation, concurrent writes from different partitions combine correctly. Alternatively, you could store with sub-keys and aggregate at query time, but stripping the suffix before writing is cleaner for query performance.

![Scaling](assets/icOjhnPwQMQY.0gyxrsnmn94b3.svg)

### 2) How can we ensure that we don't lose any click data?

The first thing to note is that we are already using a stream like Kafka or Kinesis to store the click data. By default, these streams are distributed, fault-tolerant, and highly available. Kafka replicates data across multiple brokers within a cluster, and Kinesis replicates across multiple availability zones within a region. Even if a node goes down, the data is not lost. Importantly for our system, they also allow us to enable persistent storage, so even if the data is consumed by the stream processor, it is still stored in the stream for a certain period of time.

We can configure a retention period of 7 days, for example, so that if, for some reason, our stream processor goes down, it will come back up and can read the data that it lost from the stream again.

![Stream Retention Policy](assets/X9ZhtcKeyKQd.0ftvxlmqbuefp.svg)

Stream processors like Flink also have a feature called checkpointing. This is where the processor periodically writes its state to a persistent storage like S3. If it goes down, it can read the last checkpoint and resume processing from where it left off. This is particularly useful when the aggregation windows are large, like a day or a week. You can imagine we have a week's worth of data in memory being aggregated and if the processor goes down, we don't want to lose all that work.

For our case, however, our aggregation windows are very small. Candidates often propose using checkpointing when I ask this question in interview, but I'll usually push back and ask if it really makes sense given the small aggregation windows. If Flink were to go down, we would have lost, at most, a minute's worth of aggregated data. Given persistence is enabled on the stream, we can replay from a known timestamp and re-aggregate.

> These types of identifications that somewhat go against the grain are really effective ways to show seniority. A well-studied candidate may remember reading about checkpointing and propose it as a solution, but an experienced candidate will instead think critically about whether it's actually necessary given the context of the problem.

Click data matters because it can affect advertiser reporting and billing. Low latency and correction are different needs, so we can provide a fast running view and periodically reconcile it against the event records we retained.

Despite our best efforts with the above measures, things could still go wrong. Transient processing errors in Flink, bad code pushes, out-of-order events in the stream, etc., could all lead to slight inaccuracies in our data. To catch these, we can introduce a periodic reconciliation job that runs every hour or day.

At the end of the stream, alongside the stream processors, we can also archive raw click events to a data lake like S3. Both Kafka and Kinesis support this through connectors such as Kafka Connect's S3 Sink Connector and Kinesis Data Firehose. A periodic batch job (for example, a daily Spark job) can read the retained events and recalculate the summaries. We compare those results with the streaming totals, investigate discrepancies, and update the OLAP database. This can correct processing errors in the events we captured; it cannot prove that every real-world click was captured or establish whether a click was valid.

![Reconciliation](assets/upWYaBJ4J8N2.01ywwmjdugjpb.svg)

This combines real-time stream processing and periodic batch processing, often called a [Lambda architecture](https://en.wikipedia.org/wiki/Lambda_architecture). The Flink speed layer provides low-latency results; the Spark batch layer recalculates summaries from retained raw events and can correct mistakes in the speed layer. The retained event log is the basis for that recalculation, subject to what the system actually captured and its counting rules.

### 3) How can we prevent abuse from users clicking on ads multiple times?

While modern systems have advanced fraud detection systems, which we have considered out of scope, we still want to come up with a way to enforce ad click idempotency. ie. if a user clicks on an ad multiple times, we only count it as one click.

Let's breakdown a couple of ways to do this:

One simple way to do this is requiring users to be logged in before they can see an ad. This method logs their userId, which would be extracted from the JWT token or session cookie, alongside the click data. We could then dedup our clicks based on the combination of userId and adId.

Importantly, the dedupping would need to be done before the click data is put into the stream. This is because we need to dedup across aggregation windows. If a duplicate click comes in on either side of a minute boundary, it will be counted as two clicks.

This approach has some serious limitations. First, it requires that all users are logged in, which may not always be the case (granted, this is a product decision to discuss with your interviewer). Second, it makes sure that we count only one click for any given user clicking on any given ad, but this would not actually be what we want.

Consider retargeting, where we intentionally show the same ad to the same user multiple times over an extended period. We need to amend our problem statement to say that we only count one click per user per ad _instance_. This is a subtle but important distinction, and our current solution does not account for it.

The better approach is to have the Ad Placement Service generate a unique impression ID for each ad instance shown to each user. Every time an ad is rendered in a user's browser, it gets a fresh impression ID—so if 1000 users see the same Nike ad, that's 1000 different impression IDs. This impression ID would be sent to the browser along with the ad and will serve as an idempotency key. When the user clicks on the ad, the browser sends the impression ID along with the click data. This way we can dedup clicks based on the impression ID.

> What is an Impression? An ad impression is a metric that represents the display of an ad on a web page. It is counted when the ad is fetched from its source and displayed on the user's screen. If we showed the same user the same ad multiple times in multiple places, then each of these placements is a new impression.

We won't be able to do this easily in Flink because we need to dedup across aggregation windows. If a duplicate click comes in on either side of a minute boundary, it will be counted as two clicks. Instead, we should dedup _before_ we put the click in the stream. When a click comes in, we check if the impression ID exists in a cache. If it does, then it's a duplicate and we ignore it. If it doesn't, then we put the click in the stream and add the impression ID to the cache.

This approach is good, but it introduces a new problem. Now, a malicious user could send a bunch of fake clicks with falsified impression IDs. Because they'd all be unique, our current solution would count them all. To solve this, we can sign the impression ID along with the adId using an HMAC with a secret key before sending it to the browser. When the click comes in, we verify the signature to ensure both the impression ID and adId are valid and match. This prevents attackers from harvesting valid signed impression IDs and replaying them against different ads. HMAC verification is extremely fast (microseconds) since it's just a hash computation with no asymmetric cryptography involved, so this adds negligible latency to the click processing path.

Let's recap:

1. Ad Placement Service generates a unique impression ID for each ad instance shown to the user.
2. The impression ID is signed with a secret key and sent to the browser along with the ad.
3. When the user clicks on the ad, the browser sends the impression ID along with the click data.
4. The Click Processor verifies the signature of the impression ID.
5. The Click Processor checks if the impression ID exists in a cache. If it does, then it's a duplicate, and we ignore it. If it doesn't, then we write to the stream first, then add the impression ID to the cache. Writing to the stream first ensures we don't lose clicks if the cache update fails—occasional duplicates from cache failures are caught by reconciliation, but lost clicks cannot be recovered.

```mermaid
sequenceDiagram
    participant B as Browser
    participant APS as Ad Placement Service
    participant CP as Click Processor
    participant Cache as Redis Cache
    participant S as Stream (Kafka/Kinesis)

    APS->>B: Ad + signed impression ID (HMAC)
    B->>CP: Click + impression ID
    CP->>CP: Verify HMAC signature
    CP->>Cache: Has this impression ID been seen?
    alt Duplicate click
        Cache-->>CP: Yes, already exists
        CP-->>B: Ignore click, redirect
    else New click
        Cache-->>CP: No, unseen
        CP->>S: Write click to stream
        CP->>Cache: Add impression ID
        CP-->>B: 302 redirect to advertiser
    end
```

This solution is not without its challenges. We've added complexity, and the cache could potentially become a bottleneck if not properly scaled. That said, it's worth noting that the cache data should be relatively small. With 100 million per day, if these were all unique impressions, then that's only 100 million * 16 bytes (128 bits) = 1.6 GB. Tiny.

Regardless, we can easily play it safe by using a distributed cache like Redis Cluster to scale. In the event the cache goes down, we would handle this by having a replica of the cache that could take over and by enabling Redis persistence (RDB or AOF) so the cache data is not lost.

### 4) How can we ensure that advertisers can query metrics at low latency?

This was largely solved by the pre-processing of the data in real-time. Whether using the "good" solution with periodic batch processing or the "great" solution with real-time stream processing, the data is already aggregated and stored in the OLAP database making the queries fast.

Where this query can still be slow is when we are aggregating over larger time windows, like days, weeks, or even years. In this case, we can pre-aggregate the data in the OLAP database. This can be done by creating a new table that stores the aggregated data at a higher level of granularity, like daily or weekly. This can be via a nightly cron job that runs a query to aggregate the data and store it in the new table. When an advertiser queries the data, they can query the pre-aggregated table for the higher level of granularity and then drill down to the lower level of granularity if needed.

> Pre-aggregating the data in the OLAP database is a common technique to improve query performance. It can be thought of similar to a form of caching. We are trading off storage space for query performance for the most common queries.

### Final Design

Putting it all together, one final design could look like this:

![Final Design](assets/wFVrwNRjF00F.058abrnk00ukg.svg)

## 🎤 [What is Expected at Each Level?](https://www.hellointerview.com/blog/the-system-design-interview-what-is-expected-at-each-level)

Ok, that was a lot. You may be thinking, “how much of that is actually required from me in an interview?” Let’s break it down.

### Mid-level

**Breadth vs. Depth:** A mid-level candidate will be mostly focused on breadth (80% vs 20%). You should be able to craft a high-level design that meets the functional requirements you've defined, but many of the components will be abstractions with which you only have surface-level familiarity.

**Probing the Basics:** Your interviewer will spend some time probing the basics to confirm that you know what each component in your system does. For example, if you add an API Gateway, expect that they may ask you what it does and how it works (at a high level). In short, the interviewer is not taking anything for granted with respect to your knowledge.

**Mixture of Driving and Taking the Backseat:** You should drive the early stages of the interview in particular, but the interviewer doesn’t expect that you are able to proactively recognize problems in your design with high precision. Because of this, it’s reasonable that they will take over and drive the later stages of the interview while probing your design.

**The Bar for Ad Click Aggregator:** For this question, I expect a proficient E4 candidate to understand the need for pre-aggregating the data and to at least propose a batch processing solution. They should be able to problem-solve effectively when faced with my probing inquiries about idempotency or database choices.

### Senior

**Depth of Expertise**: As a senior candidate, expectations shift towards more in-depth knowledge — about 60% breadth and 40% depth. This means you should be able to go into technical details in areas where you have hands-on experience. It's crucial that you demonstrate a deep understanding of key concepts and technologies relevant to the task at hand.

**Advanced System Design**: You should be familiar with advanced system design principles. For example, knowing how a batch processing job would use map reduce or understanding how Flink real-time processing works at a high level.

**Articulating Architectural Decisions**: You should be able to clearly articulate the pros and cons of different architectural choices, especially how they impact scalability, performance, and maintainability. You justify your decisions and explain the trade-offs involved in your design choices.

**Problem-Solving and Proactivity**: You should demonstrate strong problem-solving skills and a proactive approach. This includes anticipating potential challenges in your designs and suggesting improvements. You need to be adept at identifying and addressing bottlenecks, optimizing performance, and ensuring system reliability.

**The Bar for Ad Click Aggregator:** For this question, E5 candidates are expected to speed through the initial high level design so you can spend time discussing, in detail, optimizations for scaling the system, reducing the latency between click and query, and ensuring the system is fault-tolerant. You should be able to discuss the trade-offs between different technologies and justify your choices, understanding why you would favor one technology over another. Ideally, a senior candidate recognizes the need for real-time processing and can contrast it with batch processing, but they may not be able to propose a fully fault-tolerant solution and would not have gone into the full depth that we went into above. Instead, they would have chosen a couple of instances from the above deep dives to focus on.

### Staff+

**Emphasis on Depth**: As a staff+ candidate, the expectation is a deep dive into the nuances of system design — I'm looking for about 40% breadth and 60% depth in your understanding. This level is all about demonstrating that, while you may not have solved this particular problem before, you have solved enough problems in the real world to be able to confidently design a solution backed by your experience.

You should know which technologies to use, not just in theory but in practice, and be able to draw from your past experiences to explain how they’d be applied to solve specific problems effectively. The interviewer knows you know the small stuff (REST API, data normalization, etc) so you can breeze through that at a high level so you have time to get into what is interesting.

**High Degree of Proactivity**: At this level, an exceptional degree of proactivity is expected. You should be able to identify and solve issues independently, demonstrating a strong ability to recognize and address the core challenges in system design. This involves not just responding to problems as they arise but anticipating them and implementing preemptive solutions. Your interviewer should intervene only to focus, not to steer.

**Practical Application of Technology**: You should be well-versed in the practical application of various technologies. Your experience should guide the conversation, showing a clear understanding of how different tools and systems can be configured in real-world scenarios to meet specific requirements.

**Complex Problem-Solving and Decision-Making**: Your problem-solving skills should be top-notch. This means not only being able to tackle complex technical challenges but also making informed decisions that consider various factors such as scalability, performance, reliability, and maintenance.

**Advanced System Design and Scalability**: Your approach to system design should be advanced, focusing on scalability and reliability, especially under high load conditions. This includes a thorough understanding of distributed systems, load balancing, caching strategies, and other advanced concepts necessary for building robust, scalable systems.

**The Bar for Ad Click Aggregator:** For a staff+ candidate, expectations are high regarding depth and quality of solutions, particularly for the complex scenarios discussed above. I expect a staff candidate to clearly weigh the trade offs between batch processing and real-time processing, and to be able to discuss the implications of each choice in detail. They should be able to propose a fault-tolerant solution and discuss the trade-offs involved in different database choices. They should also be able to discuss the implications of different data storage strategies and how they would impact the system's performance and scalability. While they may not choose the same 4 deep dives we did above, they should be able to drive deep into the areas they've chosen and, in the ideal case, teach the interviewer something new about the topic based on their experience.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **Pre-aggregate, don't query raw.** Storing every click and running `GROUP BY` at query time cannot meet a sub-second SLA at 10k clicks/s. Aggregate ahead of time into an OLAP database (Redshift, Snowflake, BigQuery, ClickHouse) whose columnar storage makes `COUNT`/`SUM` over millions of rows fast.
- **Batch vs. stream is a latency lever.** The batch path (Cassandra event store → Spark → OLAP) is simple but always minutes stale. The streaming path (Kafka/Kinesis → Flink → OLAP) uses event-time windows and configurable flush intervals to get near real-time results, and Flink can decrease its window far more cheaply than Spark can increase its job frequency.
- **Scale writes by sharding the stream on AdId, then fix hot shards.** A viral ad concentrates traffic on one shard; append a random suffix (`AdId:0-N`) for popular ads to spread the load, and strip the suffix before upserting to the OLAP DB so `SUM` aggregation recombines correctly.
- **Never lose click data.** Streams give replayable, replicated, retained storage (e.g. 7 days); dump raw events to S3 and run a periodic Spark reconciliation job. This speed layer (Flink) plus batch layer (Spark) is a Lambda architecture where batch is the source of truth.
- **Enforce idempotency before the stream.** Deduping must happen ahead of Flink so duplicates across minute boundaries are caught. Use signed (HMAC) impression IDs checked against a Redis cache — tiny (~1.6 GB/day) and fast, with microsecond signature verification to block forged clicks.
- **Show seniority by removing complexity.** Flink checkpointing is unnecessary here because aggregation windows are tiny (at most a minute of loss, and the stream can be replayed) — pushing back on over-engineering signals depth.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What is the difference between event time and processing time, and what is a watermark?</summary>

**Event time** is when the click actually happened, stamped on the event. **Processing time** is when the stream processor sees it. Clicks arrive late and out of order (a phone on a bad network can send a 12:00:58 click at 12:01:05), so per-minute counts must bucket by event time or clicks land in the wrong minute. A **watermark** is Flink's marker that event time has reached t, meaning no events older than t should still arrive, so windows that end before t can fire. It is an estimate: by default an event that shows up behind the watermark is dropped, so late data needs its own plan.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is an idempotency key, and why does click counting need one?</summary>

An **idempotency key** is a unique ID attached to a request so that handling it twice has the same effect as handling it once. Retries are normal: a browser reloads, a client times out and resends, a consumer replays after a crash. Without a key each retry is counted as another click and the advertiser is overbilled. Here the key is the **impression ID**, minted once per ad rendered and carried by the click, so a second click with the same ID is dropped. The key must name the thing that should count once (one ad shown once), not the user, or a retargeted ad shown twice would count once.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What is an OLAP database, and why do aggregate queries run faster on it than on a row store like Postgres?</summary>

**OLAP** (online analytical processing) stores are built for scans and aggregates over many rows. OLTP stores like Postgres are built for many small reads and writes of single rows. Most OLAP engines (ClickHouse, Redshift, BigQuery, Snowflake) are **columnar**: each column is stored separately, so `SUM(clicks) WHERE ad_id = 123` reads only those columns, and a column of similar values compresses well. The cost is that operations touching whole rows get more expensive. That suits this design, where the store receives one summary row per ad per minute rather than one row per click.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · Kafka and Kinesis keep events after a consumer reads them. Why does this design depend on that?</summary>

A stream like Kafka or Kinesis is a **durable, replicated log**. Events are appended, kept for a retention period (for example 7 days) and not deleted when read. Each consumer tracks its own position in the log, so a consumer can rewind and **replay**. If Flink crashes or a bad deploy miscounts for an hour, you restart it from an earlier position and recompute. That is what makes "never lose a click" achievable: the stream is the record of what happened, and every summary downstream can be rebuilt from it.

</details>

### 📐 Requirements and Scale

<details>
<summary><strong>Q5 · Mid</strong> · Walk me through the scale estimate for an ad click aggregator.</summary>

Start from the stated peak of **10k clicks per second** across 10M active ads. A common heuristic is peak ≈ 10x average, so the average is roughly 1k clicks per second. That gives about 1k * 86,400 ≈ **100M clicks per day**. The system is write-heavy, because ingestion at peak dwarfs advertiser queries. That is why the design is about absorbing writes without losing any.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · Why route the click through your server and answer with a 302, instead of letting the browser go straight to the advertiser's URL?</summary>

The direct link is simpler, but the click is tracked by a separate POST in parallel. A user can copy the URL, or a browser extension can navigate directly, and the click is never counted. With a **302 redirect from the click endpoint**, every click passes through the system before the user leaves. The cost is extra load and latency on the redirect path, so the click service must scale horizontally behind a load balancer.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · Why not store raw click rows in one database and run <code>GROUP BY</code> when the advertiser queries?</summary>

At 10k clicks per second, one database becomes the write bottleneck. The `GROUP BY` over raw events is also slow, which breaks the sub-second query requirement. The fix is to **pre-aggregate** into a table such as (Ad Id, minute timestamp, unique clicks) in a database built for analytics. The expensive counting is done ahead of time, so the query only reads small summary rows.

</details>

### 🌊 Pipeline and Storage

<details>
<summary><strong>Q8 · Senior</strong> · Compare the batch design (Cassandra and Spark) with the streaming design (Kafka and Flink). Which would you propose?</summary>

Batch is simple but always shows data that is minutes old. A burst also makes the next job process a bigger window and can overrun the batch interval, so staleness grows when it matters most. Streaming aggregates as events arrive. Its window is a cheap lever, and Flink can aggregate on the minute but flush every couple of seconds, while running Spark jobs that often is unrealistic. If the minute window is used for both, latency is similar, so the real win is the headroom to go lower. I would propose **Kafka or Kinesis plus Flink into an OLAP database**.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Why an OLAP database for the summaries and not a time series database?</summary>

A TSDB fits "values of one metric over a time range" with low cardinality. Here there are millions of ad IDs, and advertisers will want to slice by device, geography and campaign. **OLAP columnar storage** handles that high-cardinality, multi-dimensional aggregation much better. If the interviewer limits the requirement to simple time-range queries over one metric, a TSDB is a reasonable answer, and you should be ready to discuss the trade-off.

</details>

<details>
<summary><strong>Q10 · Mid</strong> · Queries over months or years are still slow. What do you add?</summary>

Pre-aggregate again at a coarser granularity. A nightly job writes daily or weekly tables in the OLAP database. Advertisers query those for long ranges and drill into minute data only if needed. It works like a cache, trading storage for query speed on the most common queries.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · Why use Flink at all? Couldn't plain Kafka consumers keep running counts in memory and flush every minute?</summary>

You could, and that is an acceptable mid-level answer. Flink gives you three things that are error-prone to build yourself: **event-time windows**, so out-of-order clicks land in the right minute, **watermarks** that estimate when a window can close, and fault-tolerant state recovery. Replays can still cross processing and storage boundaries, so the OLAP write should be a repeat-safe upsert regardless.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · A click reaches Flink after the watermark has passed the end of its minute. What happens, and what can you do?</summary>

By default Flink **drops** it, because a window's allowed lateness is zero. Your options:

- **Allowed lateness:** keep each window's state for a few extra minutes. A late click fires the window again and the OLAP row is overwritten with the corrected count. The cost is state held longer.
- **Side output:** send clicks later than that to a separate stream instead of dropping them.
- **Reconciliation:** the batch job recounts from the archived raw events, so late clicks still reach the final numbers.

Delaying the watermark also catches more stragglers, but it makes every window close later.

</details>

### 🔥 Scaling and Hot Shards

<details>
<summary><strong>Q13 · Senior</strong> · How do you scale each stage of the pipeline to 10k clicks per second?</summary>

- **Click service**: add instances behind a load balancer.
- **Stream**: shard it. Kinesis allows 1 MB/s or 1,000 records/s of writes per shard, so shard by `AdId` and all events for one ad stay in one shard.
- **Flink**: add parallel tasks, roughly one per shard, each aggregating the ads in its shard, since shards are independent.
- **OLAP**: managed warehouses scale themselves. For a self-managed one like ClickHouse, shard by `AdvertiserId` so an advertiser's dashboard hits one node.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · A new Nike ad goes viral and one shard is overwhelmed. What do you do?</summary>

Sharding by `AdId` sends all clicks of one ad to one shard, which raises latency and can cause data loss. For popular ads only (judged by ad spend or past click volume), **append a random suffix to the key**, giving `AdId:0-N`, so that ad's clicks spread over several shards. The partial counts then have to be combined, and that step must be repeat-safe. An additive `SUM` upsert counts a replayed partial twice, so write each partial under (ad, minute, suffix) with an overwrite, then sum the partials at query time or in a second aggregation step.

</details>

### ✅ Correctness and Failure

<details>
<summary><strong>Q15 · Staff</strong> · How do you guarantee no click data is lost? Would you turn on Flink checkpointing?</summary>

The stream is replicated, and a retention period such as 7 days lets a restarted processor **replay** what it missed. Checkpointing matters most when windows hold a lot of state, such as a day or a week. With one-minute windows a crash loses at most about a minute of in-memory counts, which the stream can rebuild, so questioning checkpointing here shows judgment. The follow-up: without checkpoints the replay must restart from the oldest window not yet written, not from the consumer's last committed offset, which may already be past clicks that were only in memory. The sink must also overwrite each (ad, minute) row so re-emitted windows do not double count. Since checkpoints are cheap when state is this small, production pipelines such as Uber's keep them on.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · Streaming totals can still drift from reality. How do you reconcile them, and what can't reconciliation fix?</summary>

Archive raw events to a data lake such as S3 through Kafka Connect or Firehose. A periodic batch job, for example daily Spark, **recomputes the summaries** from the retained events. Compare them with the streaming totals, investigate differences and update the OLAP database. This is a Lambda architecture, with Flink as the speed layer and Spark as the batch layer. It corrects processing errors in events that were captured. It cannot prove every real click was captured or that a click was valid.

</details>

<details>
<summary><strong>Q17 · Senior</strong> · How do you make click counting idempotent, and why dedup before the stream rather than in Flink?</summary>

Deduping on userId and adId needs a login and wrongly collapses retargeting, where the same ad is shown repeatedly. Instead the ad placement service issues a **unique impression ID per ad instance shown**, and the click carries it as an idempotency key. The click service checks it in a cache before writing to the stream. Deduping inside the per-minute window would miss a duplicate that lands on the other side of a minute boundary. Flink can still do it with keyed state per impression ID that outlives the window, as Uber's ad pipeline does, but deduping before the stream is simpler and keeps the stream itself clean.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · Someone forges clicks with made-up impression IDs, and the dedup cache can fail. How do you handle both?</summary>

Forged IDs would all look unique. Sign the impression ID together with the adId using an **HMAC** and a secret key, then verify on each click. This also stops replaying a valid ID against another ad, and it costs microseconds. For cache failures, write to the stream first, then add the ID to the cache. A failed cache write may cause a duplicate, which reconciliation catches, but a lost click cannot be recovered. The cache is small (about 1.6 GB of raw IDs for 100M unique IDs at 16 bytes, before Redis's per-key overhead), so run Redis Cluster with a replica and persistence.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · Flink advertises exactly-once. What does that actually guarantee here, and what does it cost?</summary>

Inside Flink, a **checkpoint** snapshots operator state together with the Kafka offsets, so after a crash both rewind together and each click affects the counts once. End to end, the sink must cooperate. Flink's Kafka sink can write in **transactions** that commit only when a checkpoint completes (a two-phase commit), and downstream readers use `read_committed`. Uber's ad pipeline does this and also stamps each minute aggregate with a record UUID, so Pinot upserts and Hive dedup drop any copy. The cost is latency: results become visible only at checkpoint time, and Uber names its 2-minute checkpoint interval as the main delay. For a sink without transactions, the practical answer is at-least-once plus an idempotent upsert.

</details>

### 📖 Sources

- Uber Engineering, [Real-Time Exactly-Once Ad Event Processing with Apache Flink, Kafka, and Pinot](https://www.uber.com/en-US/blog/real-time-exactly-once-ad-event-processing/). A production ad-event pipeline: dedup in Flink keyed state, one-minute tumbling windows keyed by ad and minute, transactional Kafka sinks, record UUIDs and Pinot upserts, and the checkpoint-interval latency cost.
- Apache Flink, [Timely Stream Processing](https://nightlies.apache.org/flink/flink-docs-stable/docs/concepts/time/) and [Windows](https://nightlies.apache.org/flink/flink-docs-stable/docs/dev/datastream/operators/windows/). Event time vs processing time, what a watermark declares, tumbling windows, allowed lateness (zero by default) and side outputs for late data.
- Apache Flink, [Kafka connector](https://nightlies.apache.org/flink/flink-docs-stable/docs/connectors/datastream/kafka/). Offsets are committed on checkpoint completion, Flink does not rely on committed offsets for fault tolerance, and the exactly-once sink needs checkpointing.
- AWS, [Amazon Kinesis Data Streams quotas and limits](https://docs.aws.amazon.com/streams/latest/dev/service-sizes-and-limits.html). The per-shard write limit of 1 MB/s or 1,000 records/s.
- ClickHouse, [What is a columnar database?](https://clickhouse.com/docs/faq/general/columnar-database). Why column storage reads only the columns a query uses, suits aggregations, and makes whole-row operations more expensive.

## 📚 Related Concepts

- [Scaling Writes](../Patterns/ScalingWrites.md) — the core pattern this problem exercises: absorbing 10k writes/s without data loss.
- [Kafka](../DeepDives/Kafka.md) — the distributed, replicated, retained stream that buffers clicks and enables replay.
- [Flink](../DeepDives/Flink.md) — event-time windowed aggregation, watermarks, and exactly-once processing for the speed layer.
- [Cassandra](../DeepDives/Cassandra.md) — the LSM-tree, write-optimized event store used in the batch design.
- [Time Series Databases](../DeepDives/TimeSeriesDatabases.md) — the alternative to OLAP for time-range metrics, and why high ad cardinality favors OLAP.
- [Sharding](../../CoreConcepts/Sharding.md) — partitioning the stream by AdId and mitigating hot shards.
- [Redis](../DeepDives/Redis.md) — the distributed cache backing impression-ID deduplication.
