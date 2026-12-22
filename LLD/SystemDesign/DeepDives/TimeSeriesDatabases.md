# ⏱️ Time Series Databases

> **Overview**: Time-series databases like InfluxDB, TimescaleDB, and Prometheus are purpose-built for workloads that write billions of timestamped data points per day and query them by time range. They achieve 10-100x better performance than a general-purpose database by combining a handful of simple ideas — append-only storage, LSM trees, delta encoding, time-based partitioning, Bloom filters, and rollups — each of which has broad applicability across distributed systems. The magic isn't in any single technique; it's in how they compose, and in the data assumptions they exploit.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [The Building Blocks](#the-building-blocks)
- [Putting It Together: A Time-Series Storage Engine](#putting-it-together-a-time-series-storage-engine)
- [Summary](#summary)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Imagine keeping a weather journal where you note the temperature every 10 seconds. A normal database is a filing cabinet: to add a reading you find the folder, pull it out, edit it and put it back, which is painfully slow thousands of times a second. A time-series database treats the journal as a notebook you only ever add to at the bottom (**append-only storage**). To save paper you write only how much each reading changed from the last one (**delta encoding**). You start a fresh page each day (**time-based partitions**), so finding yesterday afternoon means opening one page, and tearing out old pages deletes old data. Small tab stickers mark what you search by, like the room (**tags**), but you never make a sticker for every visitor's name, or you drown in stickers (the **cardinality problem**).

```mermaid
flowchart LR
  A["Temperature readings<br/>(metric data points)"] --> B["Notebook, add at the bottom only<br/>(append-only storage)"]
  B --> C["Write only the change<br/>(delta encoding)"]
  B --> D["Fresh page each day<br/>(time-based partitions)"]
  D --> E["Tab stickers for rooms<br/>(tags)"]
  style A fill:#f3e5f5
  style B fill:#FFE4B5
  style C fill:#90EE90
  style D fill:#e1f5ff
  style E fill:#FFB6C1
```

## 🧭 Why Time-Series Data Needs Its Own Engine

Watch the author walk through the problem step-by-step

Watch the author walk through the problem step-by-step

In this deep dive we're going to cover the patterns that enable high-throughput time-series databases. While the ideas in totality make time-series databases really hum, each of the ideas here has wider applicability to distributed systems, especially for infra-style system design interviews. And what we hope to demonstrate is that none of these ideas are terribly complex: they're simple ideas and the magic is in how you put them together.

> Before we dive in, a worthwhile caveat about time series databases in general: just because you have time series data doesn't mean you need a time-series database! The Top-K problem breakdown is a classic example where it seems like a TSDB would be helpful but can actually make the problem harder because we need to sort and aggregate across a huge number of series — something that most TSDBs aren't designed for. Be careful about reaching for a time-series database when a general-purpose database like Postgres or DynamoDB would be a better fit. I'd advise you to stretch general-purpose solutions to fit your needs and only when you encounter a true bottleneck that can't be solved with another solution you should reach for specialized tech like a time-series database. Understanding their limits (in this guide) will help you understand when they apply!

Let's dive in to how time series databases work.

### 🎯 A Motivating Example

Imagine you're designing a monitoring system for a cloud provider. You've got 100,000 servers, each emitting 5 metrics every 10 seconds: CPU usage, memory, disk I/O, network traffic. That's 50,000 metrics per second, or 4.3 billion data points per day. And users want to query this data to see dashboards, set up alerts, and debug issues from the past week.

Let's try to store this in vanilla Postgres:

```sql
CREATE TABLE metrics (
    timestamp TIMESTAMP,
    host VARCHAR(255),
    metric_name VARCHAR(255),
    value DOUBLE PRECISION
);
```

With 4.3 billion rows per day, you're looking at ~30 billion rows per week. Even with indexes, simple queries like "show me the average CPU usage for host-42 over the past hour" become painfully slow and the write performance degrades as we add more indexes. Worse, the write throughput needed (50,000 writes/second minimum, with bursts much higher) will crush a single Postgres instance. Storage is also wildly inefficient: each row stores the full host name and metric name repeatedly, ballooning to 50-100 bytes per data point when the actual information (a timestamp and a float) is only 16 bytes.

We can do a _lot_ better.

Time-series databases like InfluxDB, TimescaleDB, and Prometheus are built specifically for this workload. So how do they work?

## 🏗️ The Building Blocks

Let's talk about all of the pieces that make a time series database hum. Time series databases typically involve so much data that disk-based storage is the only viable option. So let's start with what we'll need there.

### 📝 Append-Only Storage

The first insight is deceptively simple: **if you're writing a lot of data, don't update data in place**. Instead, always append new data to the end of a file.

Why does this matter? Consider how traditional databases handle writes. When you update a row, the database needs to:

1. Find the row's location on disk
2. Read the current data
3. Modify it in memory
4. Write the updated data back

This involves random I/O which is the most frequent cause of performance problems. With spinning disks, the disk head has to seek to a specific location. This is a physical arm moving on the drive and while hard disks are optimized for this, they still only operate at 100-200 operations per second. Even SSDs, while much faster at random operations, still perform significantly better with sequential access patterns due to their architecture.

Append-only storage flips this around. Every new data point gets written to the end of the current file. No seeking, no reading-before-writing - just sequential writes. SSDs can handle hundreds of thousands of sequential writes per second, and even spinning disks can manage tens of thousands.

**Traditional DB write:**

```
[Seek to block 4752] → [Read] → [Modify] → [Write] → [Seek to block 9201] → ...
```

**Append-only write:**

```
[Write to end] → [Write to end] → [Write to end] → ...
```

![Random vs. Sequential I/O](assets/J2NbNOf7nXh3.1_k5pihxuwzl2.svg)

But wait - if we only append, how do organize the data for reading? This is where the next piece comes in.

### 🌲 LSM Trees (Log-Structured Merge Trees)

LSM trees are the secret sauce behind many high-write-throughput databases, including InfluxDB, Cassandra, and LevelDB. You may recall this idea from our [Cassandra deep dive](https://www.hellointerview.com/learn/system-design/deep-dives/cassandra) or [DB Indexing core concept](https://www.hellointerview.com/learn/system-design/core-concepts/db-indexing) - the core idea is to transform expensive random writes into cheap sequential writes, then periodically reorganize the data in the background to make reads more efficient.

Here's how it works:

**Step 1: Write to Memory (like a Memtable)**
When data arrives, it goes into an in-memory buffer like a memtable. The memtable is typically implemented as a sorted data structure (like a red-black tree or skip list), so data remains ordered by key. Writes are blazingly fast since they only touch RAM.

Why keep it sorted? Because when we flush to disk, we want the resulting file to be sorted too. Sorted files let us use binary search for point lookups, make range queries efficient (adjacent keys are stored together), and - critically - allow us to merge multiple files efficiently using merge sort during compaction.

**Step 2: Flush to Disk (like SSTable)**
When the memtable gets full, it's written to disk as an immutable sorted file called an SSTable (Sorted String Table). Since the memtable was already sorted, this flush is just a sequential write from start to end - very fast. The memtable is then cleared for new data.

**Step 3: Background Compaction**
Over time, you accumulate many SSTables. Reading becomes expensive because you might need to check multiple files. Compaction runs in the background, merging smaller SSTables into larger ones, removing duplicates and tombstones (deleted data markers).

![LSM Model](assets/7NbGP3nd_rGk.2jn0iblldxvy8.svg)

The beauty of this approach is that writes never block on reads. The memtable handles new data while background threads organize older data. This separation is what enables LSM-based databases to handle sustained high write throughput.

> LSM trees aren't free. Read performance can suffer because you might need to check multiple SSTables to find a value. There's also write amplification - data gets rewritten multiple times during compaction. So reach for LSM trees when you have a high-write workload and you're willing to trade some read performance for write performance.

Ok with append-only storage and LSM trees, we're starting to look like [Cassandra](https://www.hellointerview.com/learn/system-design/deep-dives/cassandra). Let's add a few more pieces to the puzzle.

### 🗜️ Delta Encoding and Compression

Time-series data has a unique property: adjacent values are often similar. If you're recording CPU usage every second, the values might be 45.2%, 45.3%, 45.1%, 45.4%. Storing the full value each time wastes space.

Delta encoding stores the difference between consecutive values instead of the absolute values:

```
Raw values:     [45.2] [45.3] [45.1] [45.4]
Delta encoded:  [45.2] [+0.1] [-0.2] [+0.3]
```

The deltas are much smaller numbers, requiring fewer bits to store.

> But wait - don't integers and floats always take 32 or 64 bits? Not if you use variable-length encoding. Techniques like varint (variable-length integer) encode small numbers with fewer bytes: the number 1 might take just 1 byte, while 1,000,000 takes 3 bytes. When your deltas are tiny (like +1 or -2), you're storing 1-2 bytes instead of 8. This is why converting large absolute values into small deltas pays off so dramatically.

Time-series databases go even further with specialized compression algorithms.

**Timestamps** use delta-of-delta encoding. Timestamps in time-series data are often regular - every 10 seconds, for example. The delta between timestamps might be constant or nearly constant:

```
Raw timestamps:     1000, 1010, 1020, 1030, 1040
Deltas:             10  , 10  , 10  , 10  , 10  , ...
Delta-of-deltas:    10  , 0   , 0   , 0   , 0   , ...
```

When timestamps are perfectly regular, you can encode millions of them with essentially zero overhead. [Facebook's Gorilla paper](https://www.vldb.org/pvldb/vol8/p1816-teller.pdf) showed this technique can compress timestamps to as low as 1 bit per value on average.

**Float values** use XOR-based compression. When you XOR two similar floating-point numbers, most bits are zero. You can then run-length encode those zeros:

```
Value 1: 0 10000010 01101000101000111101011
Value 2: 0 10000010 01101000110000100000000
XOR:     0 00000000 00000000011000011101011
                    ^^^^^^^^^^ lots of leading zeros
```

By storing only the position of the first differing bit and the meaningful bits after it, you compress each value significantly. In practice, this achieves 1.37 bytes per value on average for typical time-series data - a massive improvement over the 8 bytes needed for a raw double.

> Most interviews aren't going to get into this level of detail, so don't try to memorize "1.37 bytes per value". The core idea is that we can achieve strong compression on data at rest that has a lot of redundancy in it — and time series data is a great example of this.

### 📅 Time-Based Partitioning (Sharding by Time)

Another key concept is organizing data by time. Time-series databases group data into partitions based on time windows - for example, one partition per day or per week. These partitions don't _necessarily_ live on different machines, but they absolutely can if necessary for scaling.

Why is this so powerful?

**Writes are localized.** All incoming data goes to the current time partition. There's no need to figure out which of many partitions should receive the data - it's always the "now" partition.

**Reads are efficient.** When you query "show me the last hour of data," the database knows exactly which partitions to examine. It doesn't need to scan data from last month.

**Retention becomes trivial.** Want to keep only 7 days of data? Just delete partitions older than 7 days. No expensive DELETE queries scanning through a massive table - just drop the old files.

```
┌─────────────────────────────────────────────────────────┐
│  Query: "Last 2 hours of CPU data for host-42"          │
└─────────────────────────────────────────────────────────┘
                         │                                 
                         ▼                                 
┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐
│ Nov 22  │ │ Nov 23  │ │ Nov 24  │ │ Nov 25  │ │ Nov 26  │
│  skip   │ │  skip   │ │  skip   │ │  skip   │ │ ← SCAN  │
└─────────┘ └─────────┘ └─────────┘ └─────────┘ └─────────┘
```

This time-partitioning strategy is nearly universal in time-series databases. You'll see it in TimescaleDB (which calls them "chunks"), in Prometheus, and in custom-built systems.

So far we've focused on write optimization. But what about reads?

### 🔎 Bloom Filters for Read Optimization

Remember how LSM trees work: data gets written to multiple SSTables over time. To find a value, you might need to check several of these files. Each check means a potential disk read. The worst case scenario is a long query which might cover many partitions but is only seeking a single value, or a small number of values (like gathering the time series for a single host over a long period of time).

Bloom filters (more on Bloom Filters in our [Data Structures for Big Data deep dive](https://www.hellointerview.com/learn/system-design/deep-dives/data-structures-for-big-data)) solve this elegantly.

A Bloom filter is a probabilistic data structure that can tell you "definitely not here" or "maybe here" with zero disk I/O. Each SSTable maintains a Bloom filter of all the keys it contains. When you query for a specific series, the database first checks the Bloom filter for each SSTable. If the filter says "not here," the database skips that file entirely with absolute certainty. False positives are possible (the filter says "maybe" but the key isn't there), but false negatives never happen.

```
Query: "Get data for host=server-42"

SSTable-1 Bloom filter: "not here"     → skip (no disk read)
SSTable-2 Bloom filter: "not here"     → skip (no disk read)
SSTable-3 Bloom filter: "maybe here"   → check (disk read)
SSTable-4 Bloom filter: "not here"     → skip (no disk read)
```

In practice, a well-tuned Bloom filter uses about 10 bits per key and achieves a 1% false positive rate. For a database with millions of series spread across dozens of SSTables, this turns what could be dozens of disk reads into just one or two.

### 📉 Downsampling and Rollups

Bloom filters help with point lookups, but what about aggregate queries over large time ranges? Raw metrics at 10-second resolution are great for debugging recent issues, but nobody needs that granularity when looking at last year's data. Downsampling automatically reduces the resolution of older data, trading precision for storage efficiency.

A typical policy might look like:

- **Last 24 hours:** Full resolution (10-second intervals)
- **Last 7 days:** 1-minute averages
- **Last 30 days:** 5-minute averages
- **Last year:** 1-hour averages

The database computes these rollups in the background, storing pre-aggregated values (typically min, max, sum, count) that can answer most queries without touching the raw data. When you ask "what was the average CPU usage last month?", the database reads from the 5-minute rollup table - 288x less data than the raw 10-second data.

```
Raw data (10s):     [45.2] [45.3] [45.1] [45.4] [45.0] [45.5] ... (8,640 points/day)
1-min rollup:       [min:45.0, max:45.5, avg:45.25, count:6] ... (1,440 points/day)
1-hour rollup:      [min:44.1, max:47.2, avg:45.8, count:360] ... (24 points/day)
```

This is a form of pre-computation that trades storage and write amplification for dramatically faster reads on historical data. If you want to see downsampling in action in a problem context, check out our [Ad Click Aggregator breakdown](https://www.hellointerview.com/learn/system-design/problem-breakdowns/ad-click-aggregator) where we use this technique to handle billions of ad events.

> Downsampling and rollups frequently show up in interviews as a negotiation in requirements. Your interviewer says "we need to store 10s samples for 1 year", and you say "that's a ton of data, I think we probably only need the fine resolution for a week, and can downsample to 5 minute averages for a month ... does this work?" The key is (a) you anticipating a future problem, (b) explaining the challenge, and (c) offering an alternative. Even if the interviewer says no, they're marking down your ability to think outside of the rigid requirements that were given to you — a hallmark of a staff+ candidate.

### 🧱 Block-Level Metadata

Our last optimization is a twist on the query planning ideas we covered in our [Elasticsearch deep dive](https://www.hellointerview.com/learn/system-design/deep-dives/elasticsearch). When scanning data files, time-series databases maintain metadata about each block's contents - particularly min/max timestamps and sometimes min/max values. This enables block pruning during queries.

If a query asks for CPU usage above 10%, and a block's metadata shows it only contains data from 0-5%, the database skips that entire block without reading it. Combined with time-based partitioning (which already limits which partitions to check), this provides another layer of filtering that keeps queries fast even as data volumes grow.

## 🔬 Putting It Together: A Time-Series Storage Engine

Now that we understand the building blocks, let's see how they combine in a typical time-series database architecture.

### 🔑 The Data Model

Time-series databases typically organize data into:

- **Measurements** or **metrics** - like tables (e.g., "cpu_usage", "memory")
- **Tags** - indexed metadata for filtering (e.g., host="server-1", region="us-west")
- **Fields** - the actual measured values (e.g., value=45.2)
- **Timestamps** - when the measurement was taken

A data point might look like this:

```
cpu_usage,host=server-1,region=us-west value=45.2 1699999200000000000
└─────────────────────────────────────┘ └────────┘ └─────────────────┘
        measurement + tags               field          timestamp
```

Tags are crucial because they're indexed. Queries filtering by tags are fast. Fields are not indexed - they're the actual time-series data you're storing.

> The distinction between tags and fields trips people up. Use tags for metadata you'll filter by (host, region, service). Use fields for the actual values you're measuring. Getting this wrong leads to either poor query performance or the cardinality explosion problem we'll discuss later.

### 🏗️ The Storage Engine

A typical time-series storage engine combines the patterns we've discussed:

1. **Write Ahead Log (WAL):** Data first goes to the WAL for durability. If the database crashes, it can recover uncommitted data from the WAL.
2. **In-Memory Buffer:** Data is also written to an in-memory buffer, organized by measurement and tag combination. This is the memtable from our LSM discussion.
3. **Flush to Disk:** When the buffer reaches a threshold, it's flushed to disk as an immutable file with compressed timestamps and values.
4. **Background Compaction:** Smaller files are periodically merged into larger ones, reducing the number of files to check during queries and removing deleted data.

The file format is heavily optimized:

```
File Structure:
┌──────────────────────────────────────────────────────────────┐
│                          Header                              │
├──────────────────────────────────────────────────────────────┤
│  Block 1: Timestamps (delta-of-delta + varint encoded)       │
│  Block 1: Values (XOR compressed)                            │
├──────────────────────────────────────────────────────────────┤
│  Block 2: Timestamps                                         │
│  Block 2: Values                                             │
├──────────────────────────────────────────────────────────────┤
│                         ...                                  │
├──────────────────────────────────────────────────────────────┤
│                    Index (series → block offsets)            │
├──────────────────────────────────────────────────────────────┤
│                         Footer                               │
└──────────────────────────────────────────────────────────────┘
```

Each file contains an index at the end that maps series keys (measurement + tag combinations) to the blocks containing their data. This means looking up data for a specific series is a seek to the index, then a seek to the data - two disk operations regardless of how much data is in the file.

### 🔎 Query Execution

When you query a time-series database:

```sql
SELECT mean(value) FROM cpu_usage 
WHERE host = 'server-1' 
  AND time > now() - 1h
GROUP BY time(5m)
```

The query engine:

1. **Identifies relevant partitions** based on the time filter. Only partitions overlapping the query time range are considered.
2. **Locates series** by looking up the tag filter (host='server-1') in the in-memory tag index.
3. **Reads from buffer and disk files.** The buffer has the most recent data; disk files have older data. Results are merged.
4. **Applies aggregations** as data is read. This is a streaming operation - the database doesn't need to load all data into memory before computing the mean.

```mermaid
graph LR
    Q["Query<br/>time range + tag filter"] --> P["1 · Identify partitions<br/>by time filter"]
    P --> S["2 · Locate series<br/>via in-memory tag index"]
    S --> R["3 · Read + merge<br/>buffer (recent) + disk files (older)"]
    R --> A["4 · Apply aggregations<br/>streaming, no full load"]
    A --> Res["Result"]

    style Q fill:#EAF5FD
    style P fill:#FFF6C9
    style S fill:#FFF6C9
    style R fill:#EAF5FD
    style A fill:#FFF6C9
    style Res fill:#DDF3EC
```

The key insight is that time-series databases exploit both time locality (recent data is in memory or recent files) and series locality (related data points are stored together) to minimize disk access.

### 🧮 Worked Example: Multi-Tag Query

Let's trace through a complete example to see how data flows from ingestion to query results.

#### Step 1: Data Ingestion

Imagine our monitoring system writes these data points over a few seconds:

```
cpu_usage,host=server-1,region=us-west,env=prod value=45.2 1700000000000000000
cpu_usage,host=server-1,region=us-west,env=prod value=47.1 1700000010000000000
cpu_usage,host=server-2,region=us-west,env=prod value=62.3 1700000000000000000
cpu_usage,host=server-2,region=us-west,env=prod value=61.8 1700000010000000000
cpu_usage,host=server-3,region=us-east,env=prod value=38.9 1700000000000000000
cpu_usage,host=server-3,region=us-east,env=prod value=39.2 1700000010000000000
cpu_usage,host=server-4,region=us-east,env=staging value=71.0 1700000000000000000
cpu_usage,host=server-4,region=us-east,env=staging value=73.5 1700000010000000000
```

#### Step 2: How Data Is Organized

Each unique combination of measurement + tags creates a "series." Our data has 4 series:

```
Series 1: cpu_usage,host=server-1,region=us-west,env=prod
Series 2: cpu_usage,host=server-2,region=us-west,env=prod
Series 3: cpu_usage,host=server-3,region=us-east,env=prod
Series 4: cpu_usage,host=server-4,region=us-east,env=staging
```

In the data file, data for each series is stored together in compressed blocks. Here's what it looks like on disk, with all our compression tricks applied:

```
┌─────────────────────────────────────────────────────────────────────────┐
│ Data File (partition for Nov 15, 2023)                                  │
├─────────────────────────────────────────────────────────────────────────┤
│ Block 0: Series 1 (server-1, us-west, prod)                             │
│                                                                         │
│   Raw timestamps:    [1700000000000000000, 1700000010000000000] (16 bytes)
│   Stored as:         base=1700000000, delta=10, Δ-of-Δ=[0]       (3 bytes)
│                                                                         │
│   Raw values:        [45.2, 47.1]                                (16 bytes)
│   Stored as:         [45.2, XOR-diff]                           (10 bytes)
│                                                                         │
├─────────────────────────────────────────────────────────────────────────┤
│ Block 1: Series 2 (server-2, us-west, prod)                             │
│   Raw:    ts=[1700000000, 1700000010], vals=[62.3, 61.8]        (32 bytes)
│   Stored: ts=base+Δ+[0], vals=[62.3, XOR-diff]                  (13 bytes)
├─────────────────────────────────────────────────────────────────────────┤
│ Block 2: Series 3 (server-3, us-east, prod)                             │
│   Raw:    ts=[1700000000, 1700000010], vals=[38.9, 39.2]        (32 bytes)
│   Stored: ts=base+Δ+[0], vals=[38.9, XOR-diff]                  (13 bytes)
├─────────────────────────────────────────────────────────────────────────┤
│ Block 3: Series 4 (server-4, us-east, staging)                          │
│   Raw:    ts=[1700000000, 1700000010], vals=[71.0, 73.5]        (32 bytes)
│   Stored: ts=base+Δ+[0], vals=[71.0, XOR-diff]                  (13 bytes)
├─────────────────────────────────────────────────────────────────────────┤
│ INDEX                                                                   │
│   "cpu_usage,host=server-1,region=us-west,env=prod"  → Block 0          │
│   "cpu_usage,host=server-2,region=us-west,env=prod"  → Block 1          │
│   "cpu_usage,host=server-3,region=us-east,env=prod"  → Block 2          │
│   "cpu_usage,host=server-4,region=us-east,env=staging" → Block 3        │
└─────────────────────────────────────────────────────────────────────────┘
```

Block 0 shows the full breakdown; the other blocks use a compact notation. Notice how each block stores ~13 bytes instead of 32 bytes - a 60% reduction just from these two techniques and this only becomes more significant as the data volume grows.

The database also maintains an in-memory **tag index** that maps tag values to series. If this looks familiar, it's essentially an inverted index - the same data structure that powers [Elasticsearch](https://www.hellointerview.com/learn/system-design/deep-dives/elasticsearch). Instead of mapping words to documents, we're mapping tag values to series.

```
Tag Index (in memory):
┌─────────────────────────────────────────────────────────────────────────┐
│ region=us-west  → [Series 1, Series 2]                                  │
│ region=us-east  → [Series 3, Series 4]                                  │
│ env=prod        → [Series 1, Series 2, Series 3]                        │
│ env=staging     → [Series 4]                                            │
│ host=server-1   → [Series 1]                                            │
│ host=server-2   → [Series 2]                                            │
│ host=server-3   → [Series 3]                                            │
│ host=server-4   → [Series 4]                                            │
└─────────────────────────────────────────────────────────────────────────┘
```

#### Step 3: Executing a Multi-Tag Query

Now let's query: "What's the average CPU usage for production servers in us-west?"

```sql
SELECT mean(value) FROM cpu_usage 
WHERE region = 'us-west' AND env = 'prod'
  AND time >= 1700000000000000000 AND time <= 1700000010000000000
```

Here's how the database processes this:

```
Query: region='us-west' AND env='prod'

Step 1: Consult the tag index
         region=us-west → [Series 1, Series 2]
         env=prod       → [Series 1, Series 2, Series 3]
         
Step 2: Intersect the sets
         [Series 1, Series 2] ∩ [Series 1, Series 2, Series 3] 
         = [Series 1, Series 2]
         
Step 3: Look up block locations in file index
         Series 1 → Block 0
         Series 2 → Block 1
         
Step 4: Read only blocks 0 and 1 from disk (skip blocks 2, 3!)
         Block 0: timestamps [1700000000, 1700000010], values [45.2, 47.1]
         Block 1: timestamps [1700000000, 1700000010], values [62.3, 61.8]
         
Step 5: Apply time filter (all points match in this case)
         
Step 6: Compute aggregation
         mean([45.2, 47.1, 62.3, 61.8]) = 54.1
```

#### What Made This Fast?

The tag index let us identify matching series without scanning any data. We read exactly 2 blocks from disk, skipping the 2 blocks for us-east servers entirely. The data within each block was already organized by series, so no sorting or filtering within blocks was needed.

Compare this to a naive approach in Postgres:

```sql
-- PostgreSQL equivalent
SELECT AVG(value) FROM metrics 
WHERE region = 'us-west' AND env = 'prod'
  AND timestamp BETWEEN '2023-11-15 00:00:00' AND '2023-11-15 00:00:10';
```

Even with indexes on region and env, Postgres would need to:

1. Use the indexes to find matching row IDs
2. Fetch each row from potentially scattered locations on disk
3. Extract the value column from each row
4. Compute the average

With millions of rows, those scattered disk reads kill performance. The columnar, series-oriented storage in a time-series database means the data you need is physically co-located. Our writes are optimized to assist our reads!

### ⚠️ Where Things Break

These advantages are not without their challenges. A particularly poignant example is the cardinality problem.

Cardinality refers to the number of unique tag combinations. If you have 1,000 hosts and 50 metric names, that's 50,000 series. Manageable. But what if you add a tag for user_id with 10 million unique users? Suddenly you have 500 billion potential series.

Why is this a problem? Time-series databases maintain an in-memory index of all series. Each unique tag combination needs an entry. With billions of series, you run out of memory. Queries also slow down because the index becomes massive.

This is why user IDs, request IDs, or any high-cardinality value can only be stored as fields, not tags. In essence, we can write them but we lose all the performance benefits of the time-series database in reading them.

## 📝 Summary

The cardinality problem puts a fine point on the lesson of time-series databases: if we can make some strong assumptions about our data (low-cardinality tags, highly regular data, low deltas between points), we can build a system which exploits each of these properties to achieve a massive improvement in performance. But as soon as our assumptions are violated, we lose all of the benefits and our system becomes worse than a general-purpose database for the task.

> This is where most candidates will stumble. By not understanding the data assumptions of a database, they'll wander in to propose a solution which actually performs worse (or not at all) for a task they're asked to solve. Understanding these data assumptions and trademarks in the hallmarks of a staff+ candidate. If you find yourself uncertain, falling back to what you know rather than winging it with a technology you don't is the better strategy.

To summarize what we've covered, time series databases exploit a number of fundamental patterns to achieve their performance benefits, and these patterns are not exclusive to time series problems:

- Append-only storage turns random I/O into sequential I/O
- LSM trees enable high write throughput by deferring organization to background compaction
- Delta encoding and specialized compression exploit the structure of time-series data
- Time-based partitioning localizes writes and makes retention trivial
- Bloom filters eliminate unnecessary disk reads when checking SSTables
- Downsampling and rollups trade precision for storage efficiency on historical data
- Block-level metadata enables pruning during queries

In doing so, we achieve some practical performance benefits that order 10-100x better than a general-purpose database for their target workload.

So the next time you see a system handling millions of events per second, you'll know it's not magic. It's append-only logs, LSM trees, clever compression, Bloom filters, rollups, and careful data modeling.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **The wins come from composition, not a single trick.** Append-only storage (random → sequential I/O), LSM trees, delta/XOR compression, time partitioning, Bloom filters, rollups, and block metadata each help, but they multiply together to reach 10-100x over a general-purpose database.
- **Writes are optimized to assist reads.** Data is stored columnar and co-located by series, so a tag-filtered query reads only the matching blocks — the tag index (an inverted index) identifies series without scanning any data.
- **Tags vs. fields is the modeling decision that matters.** Tags are indexed metadata you filter by (host, region); fields are the raw measured values. Getting this wrong causes poor query performance or the cardinality explosion.
- **Cardinality is the cliff.** A time-series DB keeps an in-memory index of every unique tag combination; high-cardinality tags (user_id, request_id) blow up memory and slow queries — store those as fields, not tags.
- **Downsampling is both a storage technique and an interview move.** Rolling old data to coarser resolution (min/max/sum/count) slashes read cost, and proactively negotiating retention/resolution signals staff+ thinking.
- **Don't reach for a TSDB reflexively.** When your data violates the assumptions (low cardinality, regular intervals, small deltas), a general-purpose store like Postgres or DynamoDB is often the better fit — stretch it until you hit a true bottleneck.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What is a time-series database, and what workload is it built for?</summary>

A **time-series database** stores timestamped measurements and is tuned for one workload: a huge, steady stream of appends and queries over time ranges. Data arrives roughly in time order, is rarely updated, and is read as "this metric for these hosts over the last hour". It exploits that shape with append-only writes, compression of similar neighboring values and partitions by time. Example: 100,000 servers each sending 5 metrics every 10 seconds is 50,000 points a second. Prometheus, InfluxDB and TimescaleDB are common examples.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What are a series, a tag and a field, and why does the difference matter?</summary>

A **series** is one measurement plus one unique set of tag values, such as `cpu_usage,host=server-1,region=us-west`. **Tags** are indexed metadata you filter by (host, region, service), so tag queries are fast. **Fields** are the measured values and are not indexed. Every new tag combination creates a new series, so a high-cardinality value in a tag causes the cardinality explosion, while a filter dimension stored as a field makes queries slow. Use tags for low-cardinality filters and fields for the data itself.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Why is append-only storage good for write-heavy workloads?</summary>

An in-place update means finding the row, reading it, changing it and writing it back, which is **random I/O**. Spinning disks manage only 100 to 200 such operations a second, and even SSDs do better with sequential access. Appending to the end of a file is sequential, so the disk does far more writes per second. The cost is that you must organize data for reads separately, which is what LSM trees and compaction do.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · Explain how an LSM tree handles writes and what it costs you.</summary>

Writes go into a sorted in-memory **memtable**. When it fills, it is flushed to disk as an immutable sorted **SSTable** with one sequential write, and background **compaction** merges small SSTables into larger ones and removes duplicates and tombstones. Writes never block on reads, which gives sustained high throughput. The trade-offs are slower reads, since several SSTables may need checking, and **write amplification**, because data is rewritten during compaction.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · What does time-based partitioning buy you, and why is retention "trivial"?</summary>

Writes are **localized** because all new data goes to the current time partition. Reads are efficient because a query for the last hour touches only the relevant partitions and skips last month. Retention becomes dropping whole old partitions or files instead of running a huge `DELETE` over a massive table. Prometheus, for example, writes two-hour blocks, keeps 15 days by default and deletes expired blocks whole. TimescaleDB calls its partitions chunks.

</details>

### 🧭 Why and When to Use One

<details>
<summary><strong>Q6 · Senior</strong> · You're designing monitoring for 100,000 servers, each sending 5 metrics every 10 seconds. Why not just use Postgres?</summary>

That's 50,000 writes per second, or about **4.3 billion points per day** and roughly 30 billion rows per week. Postgres struggles because every extra index slows writes, a single instance can't absorb 50,000 writes a second with bursts, and a plain row stores the host and metric name repeatedly, costing 50 to 100 bytes per point when the real data (a timestamp and a float) is 16 bytes. A time-series database avoids this with append-only writes, compression, time partitioning and series-oriented storage, and is claimed to be 10 to 100 times better for this workload. TimescaleDB is the middle path: Postgres with automatic time partitioning.

</details>

<details>
<summary><strong>Q7 · Staff</strong> · Does "I have time-series data" mean you should pick a time-series database? Give an example where it hurts.</summary>

No. A TSDB exploits assumptions about the data: low-cardinality tags, regular intervals and small deltas. The Top-K problem is the example where it makes things harder, because you must sort and aggregate across a huge number of series, which most TSDBs aren't built for. The advice is to stretch a general-purpose store like Postgres or DynamoDB and move to a TSDB only when you hit a bottleneck you can't solve another way. When the assumptions are violated, a TSDB can be worse than a general-purpose database.

</details>

### ⚙️ Storage Engine Mechanics

<details>
<summary><strong>Q8 · Senior</strong> · A time-series node crashes just after acknowledging a write. How is that write not lost?</summary>

A typical engine writes each point first to a **write-ahead log** for durability and also to the in-memory buffer (the memtable). If the node crashes before the buffer is flushed to disk as an immutable compressed file, it recovers the buffered data by replaying the WAL. Prometheus works this way: the in-memory head block is protected by a WAL that is replayed on restart. This is the same pattern as an LSM tree's write path.

</details>

<details>
<summary><strong>Q9 · Mid</strong> · How do time-series databases compress timestamps and float values so well?</summary>

Adjacent values are similar, so they store differences. Timestamps use **delta-of-delta** encoding: a regular 10-second cadence gives deltas of 10 and delta-of-deltas of 0, and Gorilla found about 96% of timestamps fit in a single bit. Floats use **XOR** compression: XOR of two similar floats has mostly zero bits, so you store only the meaningful bits. Together, Gorilla shrinks each 16-byte point (timestamp plus value) to about 1.37 bytes on average, a 12x reduction. Know the idea more than the numbers.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · How do Bloom filters speed up reads, and what do they cost?</summary>

Each SSTable keeps a **Bloom filter** of its keys. Before reading a file for a series, the database checks the filter: "not here" means skip the file with certainty and no disk I/O, while "maybe here" means check it. False positives happen but false negatives never do. About 10 bits per key gives roughly a 1% false positive rate, which can turn dozens of disk reads into one or two. The cost is memory for the filters and the occasional wasted read.

</details>

<details>
<summary><strong>Q11 · Staff</strong> · The interviewer says to store 10-second samples for a year. How do you respond?</summary>

Negotiate: anticipate the problem, explain it, and offer an alternative. Propose full resolution for a short window and **downsampling** beyond it, for example full resolution for 24 hours, 1-minute averages for 7 days, 5-minute averages for 30 days and 1-hour averages for a year. A day is 8,640 raw points but only 288 at 5 minutes (30x fewer) and 24 at one hour. Store min, max, sum and count in the rollups so most queries never touch raw data. The cost is lost precision for old data and extra background computation and storage for the rollups.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · Why do rollups store sum and count instead of the average, and can you get p99 latency from them?</summary>

Averages can't be combined safely. Two buckets with averages 10 and 20 average to 15 only if they hold the same number of points, so you store **sum and count** and divide at query time. Min and max combine safely too. **Percentiles don't**: averaging per-bucket or per-host p99s gives a meaningless number. To get percentiles over rolled-up data, store a histogram (bucket counts that can be summed) or a mergeable sketch, then compute the quantile from the merged result.

</details>

### 🔎 Queries, Modeling and Limits

<details>
<summary><strong>Q13 · Senior</strong> · Walk me through how the database answers "average CPU for prod servers in us-west over the last hour".</summary>

First it picks the partitions overlapping the time range. Then it looks up `region=us-west` and `env=prod` in the in-memory **tag index** (an inverted index) and intersects the series sets. It uses the file index to find each series' blocks, reads only those blocks plus the memory buffer for recent data, applies the time filter, and computes the mean in a streaming fashion. For example, it may read only 2 of 4 blocks because each series is stored together, whereas Postgres would fetch scattered rows.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · An engineer adds <code>user_id</code> as a tag with 10 million users. What happens and what do you do?</summary>

**Cardinality** explodes. A series exists for every unique tag combination, so 1,000 hosts and 50 metrics is 50,000 series, but adding 10 million users makes up to about 500 billion potential series. The engine keeps an in-memory index of all series, so memory runs out and queries slow down. Store user_id as a field instead, which means you can write it but not filter by it cheaply, or keep per-user analysis in a different system better suited to it, such as a columnar analytics store.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · Some devices buffer readings offline and send them hours late. What does that do to a time-series database?</summary>

Late points are **out of order**, and the write path assumes time order: the current partition is "now", timestamps are delta-encoded against the previous one, and older blocks are already compacted and immutable. Many engines reject them. Prometheus, for example, refuses out-of-order samples unless you set `out_of_order_time_window`, and then accepts only samples within that window. Options are to allow a bounded late window, write late data to its own partition and merge it at compaction, or reject it at the edge and record the gap. Whichever you pick, rollups for that period must be recomputed.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · Walk me through the end-to-end storage design for the 100,000-server metrics system, and why each piece is there.</summary>

Points land in a **WAL** and an in-memory buffer, then flush as immutable compressed files in a time-partitioned layout (LSM-style, with background compaction). Timestamps use delta-of-delta and values use XOR compression, which attacks the 50 to 100 bytes per row problem. Blocks are grouped by series with a file index, a tag index finds series and block metadata allows pruning, and Bloom filters skip files. Rollups handle old data and dropping partitions handles retention. The design relies on low-cardinality tags and regular, mostly in-order data, so I'd state those assumptions out loud.

</details>

### 🪤 Spot the Mistake

Each claim below is a common shortcut about time-series databases, and each is wrong or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "Gorilla's XOR compression stores each float value in 1.37 bytes."</summary>

The 1.37 bytes is per **data point**, a timestamp and a value together, down from 16 bytes, a 12x reduction. It comes from delta-of-delta timestamps and XOR-compressed values combined, not from the float encoding alone.

</details>

<details>
<summary><strong>M2</strong> · "A 5-minute rollup of 10-second data is 288 times smaller."</summary>

It is 30 times smaller, because each 5-minute bucket replaces 300 / 10 = 30 raw points. 288 is the number of 5-minute buckets in a day.

</details>

<details>
<summary><strong>M3</strong> · "To get the hourly p99, average the twelve 5-minute p99 values."</summary>

Percentiles can't be averaged. The result is not the p99 of anything. Keep histograms (bucket counts that add up) or mergeable sketches and compute the quantile from the merged data. Averages need sum and count for the same reason.

</details>

<details>
<summary><strong>M4</strong> · "Make every attribute a tag, so you can filter on anything later."</summary>

Each unique tag combination is a new series, and the series index lives in memory. Unbounded values such as user IDs, request IDs or email addresses blow up cardinality. Prometheus's own guidance says not to use labels for them.

</details>

<details>
<summary><strong>M5</strong> · "Every time-series database is an LSM tree underneath."</summary>

Many borrow LSM ideas, but not all. TimescaleDB is a PostgreSQL extension: hypertables split into time-range chunks, each with ordinary Postgres indexes. Prometheus writes two-hour blocks from an in-memory head protected by a WAL, then compacts them into larger blocks. The shared ideas are append-mostly writes, time partitions and compression.

</details>

### 📖 Sources

- Pelkonen et al. (Facebook), [Gorilla: A Fast, Scalable, In-Memory Time Series Database](https://www.vldb.org/pvldb/vol8/p1816-teller.pdf). Covers delta-of-delta timestamps, XOR float compression, 96% one-bit timestamps and 1.37 bytes per point.
- Prometheus, [Storage](https://prometheus.io/docs/prometheus/latest/storage/) and [Configuration](https://prometheus.io/docs/prometheus/latest/configuration/configuration/). Covers two-hour blocks, the WAL, compaction, the 15-day default retention and the out-of-order window.
- Prometheus, [Metric and label naming](https://prometheus.io/docs/practices/naming/) and [Histograms and summaries](https://prometheus.io/docs/practices/histograms/). Covers why high-cardinality labels hurt and why quantiles can't be averaged.
- Timescale, [Understand hypertables](https://docs.timescale.com/use-timescale/latest/hypertables/). Covers Postgres tables partitioned by time into chunks.
- RocksDB wiki, [RocksDB Bloom Filter](https://github.com/facebook/rocksdb/wiki/RocksDB-Bloom-Filter). Covers about 10 bits per key for a 1% false positive rate in an LSM store.

## 📚 Related Concepts

- [Data Indexing](../../CoreConcepts/DataIndexing.md) — the B-tree/LSM indexing foundations that make tag lookups and point queries fast.
- [Sharding](../../CoreConcepts/Sharding.md) — time-based partitioning is sharding by time; the same trade-offs apply.
- [Cassandra](Cassandra.md) — an LSM-tree, append-only store; this deep dive notes TSDBs "start to look like Cassandra."
- [Elasticsearch](Elasticsearch.md) — the inverted index behind the tag index and the block-pruning query-planning ideas.
- [Data Structures for Big Data](DataStructuresForBigData.md) — Bloom filters and other probabilistic structures used for read optimization.
- [PostgreSQL](Postgresql.md) — the general-purpose baseline this doc contrasts against for time-series workloads.
- [Metrics Monitoring](../ProblemBreakdowns/MetricsMonitoring.md) — a full problem breakdown built on time-series storage.
- [Ad Click Aggregator](../ProblemBreakdowns/AdClickAggregator.md) — downsampling and rollups applied to billions of events in a problem context.
