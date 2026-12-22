# 🗄️ Cassandra

> **Overview**: Apache Cassandra is an open-source, distributed NoSQL database that implements a partitioned wide-column storage model with eventually consistent semantics. Originally built by Facebook to scale inbox search, it combines ideas from Dynamo and Bigtable to horizontally scale storage, write throughput, and read-back on commodity hardware. This deep dive breaks down the features that make Cassandra attractive, the internals that power them, and when (and how) to reach for it in an interview.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [Cassandra Basics](#cassandra-basics)
- [Key Concepts](#key-concepts)
- [How to use Cassandra](#how-to-use-cassandra)
- [Advanced Features](#advanced-features)
- [Cassandra in an Interview](#cassandra-in-an-interview)
- [Summary](#summary)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Imagine a huge ring of librarians. To file a new book, you compute a number from its title and walk clockwise to the first librarian past that number. That librarian keeps the book, and the next couple of librarians clockwise keep photocopies (**replication**), so nothing is lost if one goes home sick. Because every book maps to a spot on the same ring, adding or removing a librarian only shuffles the books of one neighbour (**consistent hashing**). Each librarian writes new arrivals on a fast notepad (the **Memtable**) and later copies it into a permanent binder that is never edited (an **SSTable**). Adding is cheap, which is why writes are fast.

```mermaid
flowchart LR
    A["Book title<br/>(partition key)"] --> B["Spot on the ring<br/>(hash token)"]
    B --> C["First librarian clockwise<br/>(owner node)"]
    C --> D["Next librarians<br/>(replica nodes)"]
    C --> E["Fast notepad<br/>(Memtable)"]
    E --> F["Permanent binder<br/>(SSTable)"]
    style C fill:#90EE90
    style D fill:#e1f5ff
    style E fill:#FFE4B5
    style F fill:#e1f5ff
```

## 🧭 Overview

Databases are a fundamental and core aspect of system design, and one of the most versatile / popular databases to have in your toolbox is [Cassandra](https://cassandra.apache.org/_/index.html). Cassandra was originally built by Facebook to support its rapidly scaling inbox search feature. Since then, Cassandra has been adopted by [countless companies](https://cassandra.apache.org/_/case-studies.html) to rapidly scale data storage, throughput, and readback. From Discord (explored later in this post), to Netflix, to Apple, to Bloomberg, Cassandra is a NoSQL database that is here to stay, used by a wide array of firms for a large set of use-cases.

Apache Cassandra is an open-source, distributed NoSQL database. It implements a partitioned wide-column storage model with eventually consistent semantics. It is a distributed database that runs in a cluster and can horizontally scale via commodity hardware. It combines elements of Dynamo (see our write-up on [DynamoDB](https://www.hellointerview.com/learn/system-design/deep-dives/dynamodb)) and [Bigtable](https://static.googleusercontent.com/media/research.google.com/en//archive/bigtable-osdi06.pdf) to handle massive data footprints, query volume, and flexible storage requirements.

In this deep dive, we'll break down the features of Cassandra that make it attractive as a database, especially for system design. We'll discuss the most important internals of Cassandra to demystify how it provides said features. Finally, we'll discuss when and how to use Cassandra. Let's go!

## 🎯 Cassandra Basics

Let's start by understanding a bit about the basics.

### Data Model

Cassandra has a set of basic data definitions that define how you store and interact with data.

- **Keyspace** - The top-level organizational unit in Cassandra, equivalent to a "database" in relational systems like Postgres or MySQL. A keyspace defines replication strategies (discussed later) for managing data redundancy and availability. It also owns any user-defined-types (UDTs) you might create.
- **Table** - Lives within a keyspace and organizes data into rows. Each table has a schema that defines its columns and primary key structure.
- **Row** - A single record in a table, identified by a primary key. Each row stores values across multiple columns.
- **Column** - The actual data storage unit. A column has a name, a type, and a value for that specific row. Not all columns need to be specified per row in a Cassandra table. Cassandra is a [wide-column database](https://www.scylladb.com/glossary/wide-column-database/) so the specified columns can vary per row in a table, making Cassandra more flexible than something like a relational database, which requires an entry for every column per row (even if that entry is `NULL`). Additionally, every column has timestamp metadata associated with it, denoting when it was written. When a column has a write conflict between replicas, it is resolved via "last write wins".

![Cassandra Data Model](assets/kEUE-HAXcD44.2nt84k78x6wgq.svg)

At the most basic level, you can liken Cassandra's data structures to a large JSON.

```
{
  "keyspace1": {
    "table1": {
      "row1": {
        "col1": 1,
        "col2": "2"
      },
      "row2": {
        "col1": 10,
        "col3": 3.0
      },
      "row3": {
        "col4": {
          "company": "Hello Interview",
          "city": "Seattle",
          "state": "WA"
        }
      }
    }
  }
}
```

Cassandra columns support a plethora of [types](https://cassandra.apache.org/doc/latest/cassandra/developing/cql/types.html), including user-defined types and `JSON` values. This makes Cassandra very flexible as a data store for both flat and nested data.

### Primary Key

One of the most important constructs in Cassandra is the "primary key" of a table. Every row is represented uniquely by a primary key. A primary key consists of one or more partition keys and may include clustering keys. Let's break down what these terms mean.

- **Partition Key** - One or more columns that are used to determine what partition the row is in. We'll discuss partitioning of data later in this deep-dive.
- **Clustering Key** - Zero or more columns that are used to determine the sorted order of rows in a table. Data ordering is important depending on one's data modeling needs, so Cassandra gives users control over this via the clustering keys.

When you create a table in Cassandra via the Cassandra Query Language (CQL) dialect, you specify the primary key as part of defining the schema. Below are a few examples of different primary keys with comments inlined:

```sql
-- Primary key with partition key a, no clustering keys
CREATE TABLE t (a text, b text, c text, PRIMARY KEY (a));

-- Primary key with partition key a, clustering key b ascending
CREATE TABLE t (a text, b text, c text PRIMARY KEY ((a), b))
WITH CLUSTERING ORDER BY (b ASC);

-- Primary key with composite partition key a + b, clustering key c
CREATE TABLE t (a text, b text, c text, d text, PRIMARY KEY ((a, b), c));

-- Primary key with partition key a, clustering keys b + c
CREATE TABLE t (a text, b text, c text, d text, PRIMARY KEY ((a), b, c));

-- Primary key with partition key a, clustering keys b + c (alternative syntax)
CREATE TABLE t (a text, b text, c text, d text, PRIMARY KEY (a, b, c));
```

> The primary key concept and its subcomponents might remind you of DynamoDB's primary key definition . This concept is basically shared 1:1 between the 2 databases.

## 🔬 Key Concepts

When introducing Cassandra in a system design interview, you're going to want to know more than just how to use it. You'll want to be able to explain how it works in case your interviewer asks pointed questions, or you might want to deep dive into data storage specifics, scalability, query efficiency, etc., all of which deeply affect your design. In this section, we dive into the essential details of Cassandra to give you this context.

### Partitioning

One of the most fundamental aspects of Cassandra is its partitioning scheme for data. Cassandra's partitioning techniques are extremely robust and worth understanding generally for system design in case you want to employ them in other areas of your designs (caching, load balancing, etc.).

Cassandra achieves horizontal scalability by partitioning data across many nodes in its cluster. In order to partition data successfully, Cassandra makes use of [consistent hashing](https://www.hellointerview.com/learn/system-design/deep-dives/consistent-hashing). Consistent hashing is a fundamental technique used in distributed systems to partition data / load across machines in a way that prioritizes evenness of distribution while minimizing re-mapping of data if a node enters or leaves the system.

In a traditional hashing scheme, a number of nodes is chosen and a node is determined to store a value based on the following calculation: `hash(value) % num_nodes`. This certainly allocates values to nodes, but there's 2 problems:

1. If the number of buckets changes (node added or removed), then a lot of values will be assigned new nodes. In a distributed system like a database, this would mean that data would have to move between nodes in excess.
2. If you're unlucky with your hashing scheme, there might be a lot of values that get hashed to the same node, resulting in uneven load between nodes.

To improve on this design, consistent hashing prefers a different approach.

Rather than hashing a value and running a modulo to select a node, consistent hashing hashes a value to a range of integers that are visualized on a ring. This ring has nodes mapping to specific values. When a value is hashed, it is hashed to an integer. The ring is then walked clockwise to find the first value corresponding to a node. The value is then stored on that node.

![Consistent hashing: choose the first node clockwise from a key’s hash position.](assets/bAHvYck_rF0Z.0wnme3firabor.svg)

This design prevents excess re-mapping of values if a node enters or leaves the system because it will affect one adjacent node. If a node enters, it re-maps some values from the node ahead of it when moving clockwise on the ring. If a node exits, values from the node exiting re-map to the node ahead of it when moving clockwise on the ring.

However, this design doesn't address the issue of uneven load between nodes. To address this, Cassandra opts to map multiple nodes on the ring to physical nodes in the distributed system. The nodes on the ring are called `vnodes` (a.k.a. virtual nodes) are owned by physical nodes. This distributes load over the cluster more evenly. It also allows for the system to take advantage of the resources of different physical nodes; some physical nodes might be bigger machines with more resources, so they can be responsible for more `vnodes`. Below is how the cluster might look, with values, called "tokens" (`t1`, `t2`, etc.), represented on the ring, `vnodes` mapped to those tokens, and different physical nodes represented by the colors of the `vnodes`.

![Virtual nodes: token positions on the ring map to physical nodes, shown by colour.](assets/966P2zaW4ldT.2yom9v91yc_d5.svg)

### Replication

In Cassandra, partitions of data are replicated to nodes on the ring, enabling it to skew extremely available for system designs that rely on that feature. Keyspaces have replication configurations specified and this affects the way Cassandra replicates data.

At a high level, Cassandra chooses what nodes to replicate data to by scanning clockwise from the `vnode` that corresponds to hashed value in a consistent hashing scheme. For example, if Cassandra is trying to replicate data to 3 nodes, it will hash a value to a node and scan clockwise to find 2 additional `vnodes` to serve as replicas. Cassandra skips any `vnodes` that are on the same physical node as `vnodes` already in the replica set so that several replicas aren't down when a single physical node goes down.

![Replication](assets/etkFPa_prKTZ.3ag0_xiyl0tai.svg)

Cassandra has two different "replication strategies" it can employ: [`NetworkTopologyStrategy`](https://cassandra.apache.org/doc/latest/cassandra/architecture/dynamo.html#network-topology-strategy) and [`SimpleStrategy`](https://cassandra.apache.org/doc/latest/cassandra/architecture/dynamo.html#simple-strategy).

`NetworkTopologyStrategy` is the strategy recommended for production and is data center / rack aware so that data replicas are stored across potentially many data centers in case of an outage. It also allows for replicas to be stored on distinct racks in case a rack in a data center goes down. The main goal with this configuration is to establish enough physical separate of replicas to avoid many replicas being affected by a real world outage / incident.

`SimpleStrategy` is a simpler strategy, merely determining replicas via scanning clockwise (this is the one we discussed above). It is useful for simple deployments and testing.

Below is Cassandra CQL for specifying different replication strategy configurations for a keyspace:

```
-- 3 replicas
ALTER KEYSPACE hello_interview WITH REPLICATION = { 'class' : 'SimpleStrategy', 'replication_factor' : 3 };

-- 3 replicas in data center 1, 2 replicas in data center 2
ALTER KEYSPACE hello_interview WITH REPLICATION = {'class' : 'NetworkTopologyStrategy', 'dc1' : 3, 'dc2' : 2};
```

### Consistency

Like any distributed system, Cassandra is subject to the [CAP Theorem](https://www.geeksforgeeks.org/the-cap-theorem-in-dbms/). Cassandra gives users flexibility over consistency settings for reads / writes, which allows Cassandra users to "tune" their consistency vs. availability trade-off. Given that every system design involves some degree of CAP theorem analysis / trade-off, it's important to understand the levers you have to pull with Cassandra.

> Cassandra does not offer transaction support or any notion of ACID gurantees. It only supports atomic and isolated writes at the row level in a partition, but that's about it. You can read more about this here .

Cassandra allows you to choose from a list of "consistency levels" for reads and writes, which are required node response numbers for a write or a read to succeed. These enforce different consistency vs. availability behavior depending on the combination used. These range from `ONE`, where a single replica needs to respond, to `ALL`, where all replicas must respond. You can read more about the different consistency levels [here](https://cassandra.apache.org/doc/latest/cassandra/architecture/dynamo.html#tunable-consistency).

One notable consistency level to understand is `QUORUM`. `QUORUM` requires a majority (`n/2 + 1`) of replicas to respond. Applying `QUORUM` to both reads and writes guarantees that writes are visible to reads because at least one overlapping node is guaranteed to participate in both a write and a read. To illustrate this, let's assume a set of 3 nodes. `3/2 + 1 = 2`, so 2 of 3 nodes need to be written to and read from in order for writes and reads to succeed. This means that a write will always be seen by a read because at least 1 of those 2 nodes will have also seen the write.

![Quorum overlap: a two-replica write quorum and two-replica read quorum share at least one of three replicas.](assets/f9fCvU6Wr3CB.2memxhcgsh_e1.svg)

> Typically, Cassandra aims for " eventual consistency " for all consistency levels, where all replicas have the latest data assuming enough time passes.

### Query Routing

Any Cassandra node can service a query from the client application because all nodes in Cassandra can assume the role of a query "coordinator". Nodes in Cassandra each know about other alive nodes in the cluster. They share cluster information via a protocol called "gossip" (discussed later). Nodes in Cassandra also are able to determine where data lives in the cluster via performing consistent hashing calculations and by knowing the replication strategy / consistency level configured for the data. When a client issues a query, it selects a node who becomes the coordinator, and the coordinator issues queries to nodes that store the data (a series of replicas).

![Query Routing](assets/LnCMRn3Q134K.1u97noggm4_br.svg)

### Storage Model

Cassandra's storage model is important to understand because it is core to one of its strengths for system design: write throughput. Cassandra leverages a data structure called a [Log Structured Merge Tree (LSM tree)](https://hackernoon.com/how-cassandra-stores-data-an-exploration-of-log-structured-merge-trees) index to achieve this speed. The LSM tree is used in place of a B-tree, which is the index of choice for most databases (relational DBs, DynamoDB).

Before diving into the details, it's important to clarify how Cassandra handles writes vs. other databases. Cassandra opts for an approach that favors write speed over read speed. Every create / update / delete is a new entry (with some exceptions). Cassandra uses the ordering of these updates to determine the "state" of a row. For example, if a row is created and then it is updated later, Cassandra will understand the state of the row by looking at the creation and then the update vs. looking at just a single row. The same goes for deletes, which can be thought of as "removal updates". Cassandra writes a "tombstone" entry for row deletions. The LSM tree enables Cassandra to efficiently understand the state of a row, while writing data to the database as almost entirely "append on" writes.

The 3 constructs core to the LSM tree index are:

1. **Commit Log** - This basically is a [write-ahead-log](https://en.wikipedia.org/wiki/Write-ahead_logging) to ensure durability of writes for Cassandra nodes.
2. **Memtable** - An in-memory, sorted data structure that stores write data. It is sorted by primary key of each row.
3. **SSTable** - A.k.a. "Sorted String Table." Immutable file on disk containing data that was flushed from a previous Memtable.

With all these constructs working together, writes look like this:

1. A write is issued for a node.
2. That write is written to the commit log so it doesn't get lost if the node goes down while the write is being processed or if the data is only in the Memtable when the node goes down.
3. The write is written to the Memtable.
4. Eventually, the Memtable is flushed to disk as an immutable SSTable after some threshold size is hit or some period of time elapses.
5. When a Memtable is flushed, any commit log messages are removed that correspond to that Memtable, to save space. These are superfluous now that the Memtable is on disk as an SSTable that is immutable.

The below diagram illustrates the above steps:

![Storage Model](assets/zGgV2Ow86MhW.1s0p9lc8hjyw6.svg)

To summarize, a Memtable houses recent writes, consolidating writes for a keys into a single row, and is occasionally flushed to disk as an immutable SSTable. A commit log serves as a write-ahead-log to ensure data isn't lost if it is only in the Memtable and the node goes down.

When reading data for a particular key, Cassandra reads the Memtable first, which will have the latest data. If the Memtable does not have the data for the key, Cassandra leverages a [bloom filter](https://en.wikipedia.org/wiki/Bloom_filter) to determine which SSTables on disk might have the data. It then reads the SSTables in order from newest to oldest to find the latest data for the row. The data in SSTables is sorted by primary key, making it easy to find a particular key.

The read path (which the write-focused diagram above does not cover) looks like this:

```mermaid
graph TB
    Q[Read request<br/>for a key] --> M{Data in<br/>Memtable?}
    M -->|Yes| R[Return latest<br/>row state]
    M -->|No| BF[Consult bloom filter<br/>to skip SSTables<br/>that can't have the key]
    BF --> S[Read candidate SSTables<br/>newest to oldest<br/>sorted by primary key]
    S --> R

    style Q fill:#FFF6C9
    style M fill:#EAF5FD
    style BF fill:#EAF5FD
    style S fill:#EAF5FD
    style R fill:#DDF3EC
```

Building on the above foundation, there's 2 additional concepts to internalize:

- **Compaction** - To prevent bloat of SSTables with many row updates / deletions, Cassandra will run compaction to consolidate data into a smaller set of SSTables, which reflect the consolidated state of data. Compaction also removes rows that were deleted, removing the tombstones that were previously present for that row. This process is particularly efficient because all of these tables are sorted.
- **SSTable Indexing** - Cassandra stores files that point to byte offsets in SSTable files to enable faster retrieval of data on-disk. For example, Cassandra might map a key of 12 to a byte offset of 984, meaning the data for key 12 is found at that offset in the SSTable. This is somewhat similar to how a B-tree might point to data on disk.

To read more about LSM trees, check out [this article](https://hackernoon.com/how-cassandra-stores-data-an-exploration-of-log-structured-merge-trees).

### Gossip

Cassandra nodes communicate information throughout the cluster via "gossip", which is a peer-to-peer scheme for distributing information between nodes. Universal knowledge of the cluster makes every node aware and able to participate in all operations of the database, eliminating any single points of failure and allowing Cassandra to be a very reliable database for availability-skewing system designs. How does this work?

Nodes track various information about the cluster, such as what nodes are alive / accessible, what the schema is, etc. They manage `generation` and `version` numbers for each node they know about. The `generation` is a timestamp when the node was bootstrapped. The `version` is a logical clock value that increments every ~second. Across the cluster, these values form a [vector clock](https://en.wikipedia.org/wiki/Vector_clock). This vector clock allows nodes to ignore old cluster state information when it's received via gossip.

Cassandra nodes routinely pick other nodes to gossip with, with a probabilistic bias towards "seed" nodes. Seed nodes are designated by Cassandra to bootstrap the cluster and serve as guaranteed "hotspots" for gossip so all nodes are communicating across the cluster. By creating these "choke points," Cassandra eliminates the possibility that sub-clusters of nodes emerge because information happens to not reach the entire cluster. Cassandra ensures that seed nodes are always discoverable via off-the-shelf [service discovery mechanisms](https://middleware.io/blog/service-discovery/).

### Fault Tolerance

In a distributed system like Cassandra, nodes fail, and Cassandra must efficiently detect and handle failures to ensure the database can write and read data efficiently. How is it able to achieve these requirements at scale?

Cassandra leverages a [Phi Accrual Failure Detector](https://www.computer.org/csdl/proceedings-article/srds/2004/22390066/12OmNvT2phv) technique to detect failure during gossip; each node independently makes a decision on whether a node is available or not. When a node gossips with a node that doesn't respond, Cassandra's failure detection logic "convicts" that node and stops routing writes to it. The convicted node can re-enter the cluster when it starts heartbeating again. Cassandra will never consider a node truly "down" unless the Cassandra system administrator decommissions the node or rebuilds it. This is done to prevent intermittent communication failures / node restarts from causing the cluster to re-balance data.

In the presence of write attempts to nodes that are considered "offline", Cassandra leverages a technique called "hinted handoffs." When a node is considered offline by a coordinator node attempting to write to it, the coordinator temporarily stores the write data in order for the write to proceed. This temporary data is called a "hint." When the offline node is detected as online, the node (or nodes) with a hint sends that data to the previously-offline node. Below is how this looks in practice.

![Fault Tolerance](assets/0Y0zRmG33BGt.3_p37gu30r-r5.svg)

Hinted handoffs are mostly used as a short term way to prevent a node that is offline from losing writes. Any node that is offline for a long time will either be rebuilt or undergo read repairs, as hints usually have a short lifespan.

## 🏗️ How to use Cassandra

### Data Modeling

When leveraging Cassandra in a system design, modeling your data to take advantage of its architecture and strengths is very important.

If you come from a relational database world, Cassandra data modeling might feel a bit odd at first. Relational data modeling focuses on "normalized" data, where you have a one copy of each _entity_ instance and you manage _relationships_ between these entities via foreign keys and JOIN-tables. In short, modeling data for a relational database is _entity-relationship-driven_. However, Cassandra doesn't have a concept of foreign keys / referential integrity, JOINs, etc. Cassandra also doesn't favor normalization of data. Instead, data modeling for Cassandra is _query-driven_.

Cassandra's query efficiency is heavily tied to the way that data is stored. Cassandra also lacks the query flexibility of relational databases. It doesn't support JOINs and services single table queries. Therefore, when considering how to model the data of a Cassandra database, the "access patterns" of the application must be considered first and foremost. It also is important to understand what data is needed in each table, so that data can be "denormalized" (duplicated) across tables as necessary. The main areas to consider are:

- **Partition Key** - What data determines the partition that the data is on.
- **Partition Size** - How big a partition is in the most extreme case, whether partitions have the capacity to grow indefinitely, etc.
- **Clustering Key** - How the data should be sorted (if at all).
- **Data Denormalization** - Whether certain data needs to be denormalized across tables to support the app's queries.

To drive home this point, it's helpful to go through some examples.

#### Example: Discord Messages

One of the best way to learn to use a tool like Cassandra is through a real-world example like Discord. Discord has shared a good summary of their use of Cassandra to store message data [via blog posts](https://discord.com/blog/how-discord-stores-billions-of-messages), and it's a good model for how one might approach message storage for chat apps generally.

Discord channels can be quite busy with messages. Users typically query recent data given the fact that a channel is basically a big group chat. Users might query recent data and scroll a little bit, so having the data sorted in reverse chronological order makes sense.

To service the above needs, Discord originally opted to create a `messages` table with the following schema:

```sql
CREATE TABLE messages (
  channel_id bigint,
  message_id bigint,
  author_id bigint,
  content text,
  PRIMARY KEY (channel_id, message_id)
) WITH CLUSTERING ORDER BY (message_id DESC);
```

> You might wonder why message_id is used instead of a timestamp column like created_at ? Discord opted to eliminate the possibility of Cassandra primary key conflicts by assigning messages Snowflake IDs . A Snowflake ID is basically a chronologically sortable UUID. This is preferable to created_at because a Snowflake ID collision is impossible (it's a UUID), wheras a timestamp, even with millisecond granularity, has a likelihood of collision.

The above schema enables Cassandra to service messages for a channel via _a single partition_. The partition key, `channel_id`, ensures that a single partition is responsible for servicing the query, preventing the need to do a "scatter-gather" query across several nodes to get message data for a channel, which could be slow / resource intensive.

The above schema didn't fully meet Discord's needs, however. Some Discord channels can sometimes have an extremely high volume of messages. With the above schema, Discord noticed that Cassandra was struggling to handle large partitions corresponding to busy Discord channels. Large partitions in Cassandra typically hit performance problems, and this was exactly what Discord observed. Additionally, Discord channels can perpetually grow in size with message activity, and would eventually hit performance problems if they lived long enough. A modification to the schema was necessary.

To solve the large partition problem, Discord introduced the concept of a `bucket` and add it to the partition key part of the Cassandra primary key. A `bucket` represented 10 days of data, defined by a fixed window aligned to Discord's self-defined `DISCORD_EPOCH` of January 1, 2015. The messages of even the most busy Discord channels over 10 days would certainly fit in a partition in Cassandra. This also solved the issue of partitions growing monotonically; over time, a new partition would be introduced because a new `bucket` would be created. Finally, Discord could query a single partition to service writes most of the time, because the most recent messages of a channel would usually be in one bucket. The only time they weren't is when 1) a new bucket was created based on time passing, or 2) for inactive Discords, which were the significant minority of queries to the `messages` Cassandra table.

The revised schema looks like this:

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

Notably, Discord used its channel access patterns to dictate its schema design, a great example of _query-driven data modeling_. Their choice of their primary key, including both partition key and clustering key components, is strongly linked to how data is accessed for their app. Finally, they had to think about partition size when designing the schema. All these factors go into building a good Cassandra schema for system design generally.

#### Example: Ticketmaster

Let's consider another example use-case for Cassandra: Ticketmaster's ticket browsing UI. This is the UI that shows an event venue's available seats, and allows a user to select seats and then enter a seat checkout and payment flow.

The Ticketmaster ticket browsing UI is a UI that doesn't need strict consistency. Event ticket availability changes, even as a user is viewing the UI. If a seat is selected and a purchase flow is attempted, the system can check a consistent database to determine if the seat is _actually_ available. Additionally, always showing the browsing UI is important, as a majority of users will browse, but a minority of users will actually enter a checkout flow.

> This example aims to be simple and focused on data modeling, so we gloss over the complexities that ridiculously popular events impose on the system (dubbed, "The Taylor Swift Problem" ).

When considering how to model our data to support a ticket browsing UI, we might consider every seat in of an event a "ticket." If we think about the access patterns of our system, we uncover that users will query data for a single event at a time, and want to see totals of available seats and also the seats themselves. Users don't care about seeing the seats in any order, since they will have an event venue map that dictates how they see seat availability. Our first iteration of the schema might look like this:

```sql
CREATE TABLE tickets (
  event_id bigint,
  seat_id bigint,
  price bigint,
  -- seat_id is added as a clustering key to ensure primary key uniqueness; order
  -- doesn't matter for the app access patterns
  PRIMARY KEY (event_id, seat_id)
);
```

With the above schema, the app can query a single partition to service queries about the event, given that the primary key has a partition key of `event_id`. The app can query the partition for price information about the event, for ticket availability totals, etc.

This schema has problems, however. For events this 10,000+ tickets, the database needs to perform work to summarize information based on the user's query (price total, ticket total). Additionally, this work might be performed _a lot_ for events that are very popular and have users frequently entering the ticket browsing UI. How might we resolve these problems?

One of the hints for how we might improve our schema lies within the Ticketmaster ticket browsing UI user experience (UX). Consider the UX when a user starts browsing tickets. They see a venue map with sections. Each section might have a popover with high-level information about the ticket availability / price information for that section.

![Ticketmaster venue map with section popovers](assets/cassandra-1.0xy3zvnvvj4k4.png)

If a user clicks into a section of interest, Ticketmaster's UI then shows the individual seats and ticket information.

![Ticketmaster individual seat view](assets/cassandra-2.2ve2ifzbgu-3j.png)

This UX unveils that we can add the concept of `section_id` to our `tickets` table, and have the `section_id` as part of the partition key. This means the `tickets` table now services the query to view individual seat tickets for a given section. The new schema looks like this:

```sql
CREATE TABLE tickets (
  event_id bigint,
  section_id bigint,
  seat_id bigint,
  price bigint,
  PRIMARY KEY ((event_id, section_id), seat_id)
);
```

The above schema is an improvement on our original schema. The schema distributes an event over several nodes in the Cassandra cluster, because each section of an event is in a different partition. It also means each partition is responsible for serving less data, because the number of tickets in a partition is lower. Finally, this schema better maps to the data needs / access patterns of the Ticketmaster ticket browsing UI.

You might ask: how do we now show ticket data for the entire event? To service the UI that shows all sections and high-level information about ticket availability / price, we can consider a separate table `event_sections`.

```sql
CREATE TABLE event_sections (
  event_id bigint,
  section_id bigint,
  num_tickets bigint,
  price_floor bigint,
  -- section_id is added as a clustering key to ensure primary key uniqueness; order
  -- doesn't matter for the app access patterns
  PRIMARY KEY (event_id, section_id)
);
```

The above table represents the idea of "denormalizing" data in Cassandra. Rather than having our database do an aggregation on a table or query multiple tables / partitions to service an app, it's preferable to denormalize information like ticket numbers and a price floor in a section to make the access pattern for the app efficient. Additionally, the section stats being queried don't need to be extremely precise - there's tolerance eventual consistency. In fact, Ticketmaster doesn't even show exact ticket numbers in their UI, they merely show a total such as `100+`.

The above table is partitioned by `event_id`. Cassandra will be responsible for querying many sections in one query, but events have a low number of sections (usually < 100) and this query will be served off a single partition. This means that Cassandra can efficiently query data to show the top-level venue view.

Generally, the above represents how an application's access patterns and UX have a heavy influence on how data is modeled in Cassandra.

## 🚀 Advanced Features

Beyond the fundamental use-cases of Cassandra, it's worthwhile to be aware of some of the advanced features at your disposal. Below is a shortlist of some of the major ones.

- **Storage Attached Indexes (SAI)** - SAIs are a newer feature in Cassandra that offer global secondary indexes on columns. They offer flexible querying of data with performance that is worse than traditional querying based off partition key, but is still good. These enable Cassandra users to avoid excess denormalizing of data if there's query patterns that are less frequent. Lower frequency queries typically don't warrant the overhead of a separate, denormalized table for data. You can read more about them [here](https://cassandra.apache.org/doc/latest/cassandra/developing/cql/indexing/sai/sai-concepts.html).
- **Materialized Views** - Materialized views are a way for a user to configure Cassandra to materialize tables based off a source table. They are have some overlap with [SQL views](https://www.geeksforgeeks.org/sql-views/), except they actually "materialize" a table, hence their name. This is convenient because as a user, you can get Cassandra to denormalize data automatically for you. This cuts complexity at your application level, as you don't need to author your application to write to multiple tables if data that is denormalized changes. You can read more about materialized views [here](https://www.geeksforgeeks.org/sql-views/).
- **Search Indexing** - Cassandra can be wired up to a distributed search engine such as ElasticSearch or Apache Solr via different plugins. One example is the Stratio Lucene Index. You can read more about it [here](https://cassandra.apache.org/doc/latest/cassandra/integrating/plugins/index.html#stratios-cassandra-lucene-index).

## 🎤 Cassandra in an Interview

### When to use it

Cassandra can be an awesome choice for systems that play to its strengths. Cassandra is a great choice in systems that prioritize availability over consistency and have high scalability needs. Cassandra can perform fast writes and reads at scale, but Cassandra is an especially good choice for systems with high write throughput, given its write-optimized storage layer based on LSM tree indexing. Additionally, Cassandra's wide-column design makes it a great choice as a database for flexible schemas or schemas that involve many columns that might be sparse. Finally, Cassandra succeeds when you have several clear access patterns for an application or use-case that the schema can revolve around.

### Knowing its limitations

Cassandra isn't a great database choice for every system. Cassandra isn't good for designs that prioritize strict consistency, given it's heavy bias towards availability. Cassandra also isn't a good choice for systems that require advanced query patterns, such as multi-table JOINs, adhoc aggregations, etc.

## 📝 Summary

Hopefully now you can see why Cassandra is a very versatile piece of technology for distributed systems. It has a great set of features, but isn't necessarily the database of choice for every system. When leveraging it, it's important to adopt a query-driven data modeling approach to maximize the value Cassandra delivers in terms of write/speeds and scalability. When digging into the details of a system design, having knowledge of Cassandra's internals plays a key role in your ability to use the database properly.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **Availability- and write-optimized by design.** Cassandra is a distributed, wide-column NoSQL store that partitions data across a ring via consistent hashing (with `vnodes` for even load) and replicates clockwise across physical nodes, racks, and data centers — making it a strong fit for high-availability, high-write-throughput systems.
- **Tunable consistency, not ACID.** Per-read and per-write consistency levels (`ONE` → `QUORUM` → `ALL`) let you slide along the CAP trade-off; `QUORUM` reads + `QUORUM` writes guarantee overlap so writes are visible, but Cassandra offers no multi-row transactions and defaults toward eventual consistency.
- **LSM-tree storage is why writes are fast.** Writes append to a commit log and an in-memory Memtable, which flushes to immutable SSTables; reads check the Memtable, then use bloom filters to find candidate SSTables, and compaction later consolidates state and clears tombstones.
- **Model queries first, not entities.** Because there are no JOINs or foreign keys, data modeling is query-driven — pick the partition key for your access pattern, control partition size (Discord's `bucket`), use clustering keys for ordering, and denormalize across tables (Ticketmaster's `event_sections`).
- **Resilient by gossip and hinted handoff.** Any node can coordinate a query; nodes share state via gossip with vector clocks, detect failures with a Phi Accrual detector, and use hinted handoffs to avoid losing writes to temporarily offline replicas.
- **Right tool, wrong tool.** Reach for Cassandra when you need availability, scale, high write throughput, or flexible/sparse schemas with clear access patterns — avoid it when you need strict consistency, multi-table JOINs, or ad-hoc aggregations.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What is Cassandra, and what problem was it built to solve?</summary>

Cassandra is a distributed, **wide-column** NoSQL database built to take a very high volume of writes and stay available when machines fail. Facebook built it for inbox search. It borrows partitioning and replication from Amazon's **Dynamo** and its storage engine (Memtables flushed to SSTables) from Google's **Bigtable**. There is no leader: any node can accept a request, and data is spread over many cheap machines. A chat app storing billions of messages per day, read mostly by channel, is the typical fit.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is the difference between a partition key and a clustering key?</summary>

The **partition key** decides which partition, and so which nodes, hold the row. The **clustering key** decides the sort order of rows inside that partition. Together they form the primary key. For example, in `PRIMARY KEY ((channel_id, bucket), message_id)` the partition key is `(channel_id, bucket)` and the clustering key is `message_id`.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Why does Cassandra use consistent hashing instead of <code>hash(value) % num_nodes</code>?</summary>

With modulo hashing, changing the node count remaps most values, so data would move between nodes in bulk. Load can also be uneven. With **consistent hashing** on a ring, adding or removing a node only moves the data next to it on the ring. Cassandra then gives each physical node several positions on the ring, called **vnodes**, to even out load, and bigger machines can own more vnodes.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · A client writes a row with consistency level <code>ONE</code> and replication factor 3. What happens?</summary>

The node the client contacts becomes the **coordinator**. It hashes the partition key to find the three replicas and sends the write to **all three**. The consistency level only sets how many acknowledgements it waits for before answering the client, here one. The other two replicas still receive the write, or get it later through a hint or repair if they were down. So `ONE` buys lower latency and higher availability, not fewer copies.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · What does <code>QUORUM</code> mean, and why does QUORUM on both reads and writes give you visible writes?</summary>

`QUORUM` needs a majority of replicas, `n/2 + 1`, to respond. With 3 replicas that is 2. A write quorum and a read quorum must share at least one replica, so a read always touches a node that saw the latest write. The general rule is **W + R > RF**. Using `ONE` for both gives better availability and latency but no such guarantee.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · Why are Cassandra writes fast?</summary>

A write is appended to the **commit log** (a write-ahead log for durability) and put in the in-memory **Memtable**. It is later flushed to an immutable **SSTable**. Nothing is updated in place, so writes are almost entirely appends. Updates and deletes are new entries, and a delete writes a **tombstone**. The trade-off is that reads may have to merge several files, and compaction rewrites data in the background.

</details>

### 🗂️ Data Model and Partitioning

<details>
<summary><strong>Q7 · Senior</strong> · How does Cassandra choose replicas for a key, and how do you stop one failure from taking out all copies?</summary>

It hashes the key to a vnode and scans clockwise for more vnodes until it has the replication factor, skipping vnodes on a physical node already chosen. For production use **NetworkTopologyStrategy**, which is data center and rack aware and spreads replicas across racks and data centers. `SimpleStrategy` only scans clockwise and suits testing or simple deployments.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · You model chat messages with <code>PRIMARY KEY (channel_id, message_id)</code> and the busiest channels get slow. What went wrong and how do you fix it?</summary>

All of a channel's messages live in one partition, so busy channels create very large partitions, and those hurt performance. Discord saw partitions over 100 MB. The partition also grows forever, and it cannot be spread across the cluster. Discord's fix was to add a `bucket` to the partition key, covering 10 days of data, so the key became `((channel_id, bucket), message_id)`. Partitions stay bounded and recent reads usually hit one partition. The cost is that reading old or inactive channels may need to touch several buckets.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Product wants to look up users by email, but the table is keyed by <code>user_id</code>. What are your options?</summary>

Cassandra finds data by partition key. A query on any other column has to ask every node, and `ALLOW FILTERING` makes it scan. Your options:

- **A second table** keyed by `email`, written alongside the first. This is the standard answer for a frequent query.
- A **Storage Attached Index** (SAI) on `email`. It avoids the extra table, but the coordinator has to query replicas across token ranges, so it suits less frequent queries.
- A **materialized view**. Cassandra marks these experimental and disables them by default, so avoid them in production.

</details>

### ⚖️ Consistency and Availability

<details>
<summary><strong>Q10 · Senior</strong> · Your interviewer says the system needs strong consistency and multi-row transactions. Is Cassandra a fit?</summary>

Usually not. Cassandra leans toward availability, offers no ACID multi-row transactions, and only gives atomic and isolated writes at the row level within a partition. **Lightweight transactions** (`IF` conditions, run with Paxos) give compare-and-set on a single partition, but they are slow and are not general transactions. QUORUM reads and writes get you visibility of writes, but not transactions or joins. For strict consistency pick a relational or other transactional store, and keep Cassandra for availability-first, write-heavy parts.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · Your cluster spans two data centers. Why do most teams use <code>LOCAL_QUORUM</code> instead of <code>QUORUM</code>?</summary>

`QUORUM` counts a majority of **all** replicas, so a request often waits on a replica in the other data center and pays cross-region latency. `LOCAL_QUORUM` needs a majority only in the coordinator's own data center. Reads then see the latest write made **in that data center**, which is enough when each client is homed to one region. The trade-off is that a write in one region may not yet be visible in the other. `EACH_QUORUM` needs a majority in every data center when you truly need that.

</details>

<details>
<summary><strong>Q12 · Staff</strong> · How do two replicas that disagree on a column get resolved?</summary>

Every column carries a write timestamp, and conflicts resolve by **last write wins**, column by column. That needs no coordination, and updates to different columns of one row never conflict. But a concurrent update with an earlier timestamp is silently lost, and correctness depends on clocks, so nodes and clients must run NTP. This is fine when the newest value is the right one, such as a user's last-seen time, and risky for data that must merge, such as a counter that two clients increment at once.

</details>

### 💾 Storage Engine and Failures

<details>
<summary><strong>Q13 · Senior</strong> · Walk me through a read. Why can reads be slower than writes?</summary>

A write is one append, but a read may have to look in several places and merge them. Cassandra checks the Memtable, then a **bloom filter** per SSTable says which SSTables might hold the key. It reads those candidates and merges the row, with the newest timestamp winning for each column, because a key's columns can be spread across several SSTables. **Compaction** merges SSTables and removes deleted rows with their tombstones, so reads touch fewer files.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · Why does a delete write a tombstone instead of removing the data, and what can go wrong?</summary>

If a replica is down during the delete and the others simply erased the row, the next repair would see the row only on the stale replica and copy it back. The deleted data returns as a **zombie**. A **tombstone** is a timestamped delete marker that repair copies like any other write. Tombstones are kept for `gc_grace_seconds`, 10 days by default, and then dropped at compaction. Two consequences: run repair more often than the grace period, and avoid access patterns that read through piles of tombstones, which slow reads badly.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · A replica goes offline for a few minutes during writes. What happens to those writes, and what if it is down for a long time?</summary>

The coordinator stores a **hint** for the offline node and replays it when the node returns, so short outages do not lose writes. Hints are only kept for a limited window (3 hours by default), so a node that is gone longer must be brought back in sync by a full **repair** (anti-entropy, `nodetool repair`) or rebuilt. Read repair alone only fixes the rows that happen to be read. Cassandra also does not treat a failed node as truly down until an administrator decommissions or rebuilds it, which stops brief glitches from triggering a data rebalance.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · How does the cluster know which nodes are alive without a central coordinator?</summary>

Nodes share cluster state through **gossip**, a peer-to-peer protocol with `generation` and `version` numbers per node so old information is ignored. Each node uses a **Phi Accrual Failure Detector** to decide on its own whether a peer is reachable. Gossip is biased toward **seed nodes** so that no sub-cluster forms that never hears about the rest. Any node can act as the query coordinator, so there is no single point of failure.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · You store sensor readings with a 30-day TTL. Which compaction strategy fits, and why?</summary>

**Time Window Compaction Strategy** (TWCS). It groups SSTables by time window, so once every row in a window has expired, Cassandra drops the whole SSTable instead of compacting tombstones one by one. That reclaims disk far more reliably than size-tiered or leveled compaction. It works best when data arrives roughly in time order, so avoid writing old timestamps into new windows.

</details>

### 🎤 Modeling and Design Judgment

<details>
<summary><strong>Q18 · Senior</strong> · How is modeling data in Cassandra different from a relational database?</summary>

It is **query-driven**, not entity-driven. There are no joins or foreign keys and queries serve one table, so you start from the access patterns and design a table for each. You then **denormalize**, duplicating data across tables. For each table decide the partition key, the expected partition size, the clustering key and what to copy in.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · Design the Ticketmaster seat browsing data model in Cassandra.</summary>

Start from the UX. A `tickets` table keyed by `event_id` alone puts a 10,000+ ticket event in one partition and forces aggregation work on every view. Use `PRIMARY KEY ((event_id, section_id), seat_id)` so each section is its own partition and an event spreads over several nodes. For the venue map, add a denormalized `event_sections` table with `num_tickets` and `price_floor`, partitioned by `event_id`. Events usually have fewer than 100 sections, so that read hits one partition. Eventual consistency is fine because the checkout step can verify the seat against a consistent database.

</details>

<details>
<summary><strong>Q20 · Staff</strong> · When would you choose Cassandra, and when would you avoid it?</summary>

Choose it when you need availability, horizontal scale, high write throughput, flexible or sparse columns, and you have clear access patterns. Avoid it when you need strict consistency, multi-table joins or ad hoc aggregations. A strong answer names the follow-up cost: every new query pattern usually means a new table that the application keeps in sync.

</details>

### 🪤 Spot the Mistake

Each claim below appears in popular Cassandra explainers, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "Each Cassandra node gets 256 vnodes by default."</summary>

That was the default before Cassandra 4.0. Tokens were originally picked at random, so many were needed for balance. Version 3.x added a token allocator that balances the ring with far fewer tokens, and since 4.0 the shipped configuration uses `num_tokens: 16`. Fewer tokens per node means each node shares data with fewer peers, which improves availability.

</details>

<details>
<summary><strong>M2</strong> · "With consistency level <code>ONE</code>, a write goes to only one replica."</summary>

Writes are always sent to every replica. The consistency level only decides how many acknowledgements the coordinator waits for before replying. Replicas that miss the write catch up through hints, read repair or anti-entropy repair.

</details>

<details>
<summary><strong>M3</strong> · "A read checks SSTables from newest to oldest and returns the first match."</summary>

A row's columns can be spread across the Memtable and several SSTables. Cassandra reads every candidate the bloom filters allow and merges the cells, keeping the newest timestamp for each column. Stopping at the first file would return a partial or stale row.

</details>

<details>
<summary><strong>M4</strong> · "If a node was down for days, read repair will bring it back in sync."</summary>

Read repair only fixes rows that someone happens to read, and hints stop being stored after 3 hours by default. A long-absent node needs anti-entropy repair (`nodetool repair`, which compares Merkle trees) or a rebuild. If it was gone longer than `gc_grace_seconds`, deleted data on it can come back as zombies.

</details>

<details>
<summary><strong>M5</strong> · "A logged batch is a transaction across all the partitions it touches."</summary>

A logged batch guarantees that all its writes eventually apply or none do. It is isolated only within a single partition, it cannot read and then decide, and spanning many partitions costs performance. The CQL docs say plainly that batches are not a full analogue of SQL transactions.

</details>

### 📖 Sources

- Apache Cassandra, [Dynamo architecture](https://cassandra.apache.org/doc/latest/cassandra/architecture/dynamo.html). Covers the token ring and vnodes, replication strategies, consistency levels including `LOCAL_QUORUM`, writes going to all replicas, last write wins per column, gossip and failure detection.
- Apache Cassandra, [Tombstones](https://cassandra.apache.org/doc/latest/cassandra/managing/operating/compaction/tombstones.html). Covers why deletes are markers, zombies, and the 10-day `gc_grace_seconds` default.
- Apache Cassandra, [Data manipulation (CQL)](https://cassandra.apache.org/doc/latest/cassandra/developing/cql/dml.html). Covers lightweight transactions with Paxos and what logged and unlogged batches do and do not guarantee.
- Apache Cassandra, [Hints](https://cassandra.apache.org/doc/latest/cassandra/managing/operating/hints.html), [Production recommendations](https://cassandra.apache.org/doc/latest/cassandra/getting-started/production.html), [TWCS](https://cassandra.apache.org/doc/latest/cassandra/managing/operating/compaction/twcs.html), and the shipped config files for [3.11](https://raw.githubusercontent.com/apache/cassandra/cassandra-3.11/conf/cassandra.yaml) and [4.0](https://raw.githubusercontent.com/apache/cassandra/cassandra-4.0/conf/cassandra.yaml). Covers the 3-hour hint window, the move from `num_tokens: 256` to `16` in 4.0, and time-window compaction for TTL data.
- Discord Engineering, [How Discord Stores Billions of Messages](https://discord.com/blog/how-discord-stores-billions-of-messages). Covers the `(channel_id, bucket)` partition key, the 100 MB partition warning, and tombstone trouble in practice.

## 📚 Related Concepts

- [Consistent Hashing](../../CoreConcepts/ConsistentHashing.md) — the ring, `vnodes`, and token assignment Cassandra uses to partition data.
- [Sharding](../../CoreConcepts/Sharding.md) — the broader partitioning trade-offs behind spreading data across nodes.
- [Data Modelling](../../CoreConcepts/DataModelling.md) — foundations for the query-driven, denormalized modeling Cassandra demands.
- [DynamoDB](Dynamodb.md) — the Dynamo lineage Cassandra shares, including a nearly 1:1 primary key concept.
- [Data Structures for Big Data](DataStructuresForBigData.md) — LSM trees, SSTables, and bloom filters that power Cassandra's storage engine.
- [How Discord Moved Trillions of Messages to ScyllaDB](../IntheWild/HowDiscordMovedTrillionsOfMessagesToScylladb.md) — a real-world evolution of the Discord message-storage model discussed here.
- [Scaling Writes](../Patterns/ScalingWrites.md) — the pattern Cassandra's write-optimized storage layer is built to serve.
