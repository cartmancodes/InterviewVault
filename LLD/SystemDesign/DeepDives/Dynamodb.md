# 🗃️ DynamoDB

> **Overview**: DynamoDB is a fully-managed, highly scalable, key-value NoSQL service from AWS that handles hardware, patching, and scaling for you while delivering single-digit millisecond latency at massive scale. It gives you nearly everything a system design interview needs from a database — flexible schema-less data modeling, secondary indexes, per-request tunable consistency, ACID transactions, an in-memory cache (DAX), and change data capture (Streams). This deep dive covers how you interact with it and what happens under the hood, so you can field any DynamoDB question with confidence.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [The Data Model](#the-data-model)
- [CAP Theorem](#cap-theorem)
- [Architecture and Scalability](#architecture-and-scalability)
- [Security](#security)
- [Pricing Model](#pricing-model)
- [Advanced Features](#advanced-features)
- [DynamoDB in an Interview](#dynamodb-in-an-interview)
- [Summary](#summary)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Imagine a gigantic coat-check at a huge concert. When you hand over your coat, the attendant reads your **ticket number** (the **partition key**), and a rule instantly says which of thousands of racks to use, so nobody searches every rack. Several coats on one ticket hang in a row ordered by a small tag (the **sort key**). The venue owner (**AWS**) adds racks as the crowd grows and keeps three copies of the ledger in three rooms (**replicas across Availability Zones**). A second list by coat colour is a **secondary index**, and a small hot rack by the door serves regulars fastest (**DAX**).

```mermaid
flowchart LR
    A["Ticket number<br/>(partition key)"] --> B["Rule picks a rack<br/>(hash to partition)"]
    B --> C["Coats in tag order<br/>(sort key)"]
    B --> D["Three ledger copies<br/>(replicas in 3 AZs)"]
    A --> E["Colour list<br/>(secondary index)"]
    A --> F["Hot rack by the door<br/>(DAX cache)"]
    style B fill:#90EE90
    style C fill:#e1f5ff
    style D fill:#e1f5ff
    style E fill:#FFE4B5
    style F fill:#FFE4B5
```

## 🧭 Overview

Learn about how you can use DynamoDB to solve a large number of problems in System Design.

Watch the author walk through the problem step-by-step

Watch the author walk through the problem step-by-step

[DynamoDB](https://aws.amazon.com/dynamodb/) is a fully-managed, highly scalable, key-value service provided by AWS. Cool, buzz-words. But what the hell does that mean and why does it matter?

- **Fully-Managed** - This means that AWS takes care of all the operational aspects of the database. The fully-managed nature allows AWS to handle all operational tasks — hardware provisioning, configuration, patching, and scaling — freeing developers to concentrate on application development.
- **Highly Scalable** - DynamoDB can handle massive amounts of data and traffic. It automatically scales up or down to adjust to your application's needs, without any downtime or performance degradation.
- **Key-value** - DynamoDB is a NoSQL database, which means it doesn't use the traditional relational database model. Instead, it uses a key-value model that allows for flexible data storage and retrieval.

The moral of the story is that DynamoDB is a super easy to use and can scale to support a wide variety of applications. For system design interviews in particular, it has just about everything you'd ever need from a database. It even supports transactions now! Which neutralizes one of the biggest criticisms of DynamoDB in the past.

Importantly, DynamoDB is **not open-source**, so we can't as easily describe its internals like we did with breakdowns of open source technologies like Kafka and Redis. Instead, we'll focus more on how you interact with it. In order to look under the hood, we'll rely on the limited information AWS provides via documentation and the [DynamoDB Paper](https://www.usenix.org/system/files/atc22-elhemali.pdf).

In this deep dive, we'll break down exactly what you need to know about DynamoDB in order to field any question about it in a system design interview. Along the way, you'll also acquire practical learning that you can later apply in your own projects. Let's break it down!

> Candidates often ask me, "am I even allowed to use DynamoDB in an interview?" The answer is simple, ask your interviewer! Many will say yes, and just expect that you know how to use it. Others may say no, expecting open-source alternatives that avoid any vendor lock-in. As is always the case, just ask 😊

## 🗄️ The Data Model

In DynamoDB, data is organized into tables, where each table has multiple items that represent individual records. This is just like a relational database, but with some distinct differences tailored for scalability and flexibility.

**Tables** - Serve as the top-level data structure in DynamoDB, each defined by a mandatory primary key that uniquely identifies its items. Tables support secondary indexes, enabling queries on non-primary key attributes for more versatile data retrieval.

**Items** - Correspond to rows in a relational database and contain a collection of attributes. Each item must have a primary key and can contain up to 400KB of data, including all its attributes.

**Attributes** - Key-value pairs that constitute the data within an item. They can vary in type, including scalar types (strings, numbers, booleans) and set types (string sets, number sets). Attributes can also be nested, allowing for complex data structures within a single item.

Setting up DynamoDB is straightforward: you can create tables directly in the AWS console, and start inserting data immediately. Unlike traditional RDBMS, DynamoDB is schema-less, meaning you don't need to define a schema before inserting data. This means items in the same table can have different sets of attributes, and new attributes can be added to items at any point without affecting existing items. This schema-less design provides high flexibility but requires careful data validation at the application level, as DynamoDB does not enforce attribute uniformity across items.

![Create Table](assets/dynamo-create-table.02ifgxoe-cmgv.png)

Consider a `users` table in DynamoDB, structured as follows:

```json
{
  "PersonID": 101,
  "LastName": "Smith",
  "FirstName": "Fred",
  "Phone": "555-4321"
},
{
  "PersonID": 102,
  "LastName": "Jones",
  "FirstName": "Mary",
  "Address": {
    "Street": "123 Main",
    "City": "Anytown",
    "State": "OH",
    "ZIPCode": 12345
  }
},
{
  "PersonID": 103,
  "LastName": "Stephens",
  "FirstName": "Howard",
  "Address": {
    "Street": "123 Main",
    "City": "London",
    "PostalCode": "ER3 5K8"
  },
  "FavoriteColor": "Blue"
}
```

Each item represents a user with various attributes. Notice how some users have attributes not shared by others, like `FavoriteColor`, showing DynamoDB's flexibility in attribute management.

> Although DynamoDB uses JSON for data transmission, it's merely a transport format. The actual storage format of DynamoDB is proprietary, allowing users to focus on data modeling without delving into the complexities of physical data storage.

### Partition Key and Sort Key

DynamoDB tables are defined by a primary key, which can consist of one or two attributes:

1. **Partition Key** - A single attribute that, along with the sort key (if present), uniquely identifies each item in the table. DynamoDB uses the partition key's value to determine the physical location of the item within the database. This value is hashed to determine the partition where the item is stored.
2. **Sort Key** (Optional) - An additional attribute that, when combined with the partition key, forms a composite primary key. The sort key is used to order items with the same partition key value, enabling efficient range queries and sorting within a partition.

![Primary Key](assets/VqErgtzE5Voo.3s7cug3wjknka.svg)

In an interview, you'll want to be sure to specify the partition key and, optionally, a sort key when introducing DynamoDB. This choice is important for optimizing query performance and data retrieval efficiency. Just like with any other database, you'll choose a partition key that optimizes for the most common query patterns in your application and keeping data evenly distributed across partitions. In the case you need to perform range queries or sorting, you'll want to also specify the Sort Key.

For example, if you're building a simple group chat application, it would make sense to use the `chat_id` as the partition key and `message_id` as the sort key. This way, you can efficiently query all messages for a specific chat group and sort them chronologically before displaying them to users.

> Notice we're using a monotonically increasing message_id rather than a timestamp as the sort key. While timestamps might seem intuitive for sorting messages, they don't guarantee uniqueness - multiple messages could be created in the same millisecond. A monotonically increasing ID provides both chronological ordering and uniqueness. The ID can be generated using techniques like: Auto-incrementing counters per partition UUID v7 (preferred over UUID v1 -- timestamp-first layout makes it naturally sortable as a string, and it doesn't expose the machine's MAC address) Snowflake IDs ULID

**But what is actually happening under the hood?**

DynamoDB uses a combination of hash-based partitioning and [B-trees](https://en.wikipedia.org/wiki/B-tree) to efficiently manage data distribution and retrieval:

**Hash Partitioning for Partition Keys:** The physical location of the data is determined by hashing the partition key. A request router consults a partition metadata service to map the hashed key to the correct storage node. This is conceptually similar to [consistent hashing](https://www.hellointerview.com/learn/system-design/deep-dives/consistent-hashing) but DynamoDB uses a centralized partition map and placement service rather than a peer-to-peer hash ring (as described in the original 2007 Dynamo paper). The partition metadata service also handles automatic splitting and merging of partitions as data grows.

**B-trees for Sort Keys:** Within each partition, DynamoDB organizes items in a B-tree data structure indexed by the sort key. This enables efficient range queries and sorted retrieval of data within a partition.

**Composite Key Operations:** When querying with both keys, DynamoDB first uses the partition key's hash to find the right node, then uses the sort key to traverse the B-tree and find the specific items.

This two-tier approach allows DynamoDB to achieve both horizontal scalability (through partitioning) and efficient querying within partitions (through B-tree indexing). It's this combination that enables DynamoDB to handle massive amounts of data while still providing fast, predictable performance for queries using both partition and sort keys.

The internal request path for a composite-key query looks like this:

```mermaid
graph TB
    C["Client Query<br/>partition key + sort key"]
    RR["Request Router"]
    PM[("Partition Metadata Service<br/>hashed key &rarr; storage node<br/>handles split / merge")]
    C --> RR
    RR -->|"1 · hash partition key"| PM
    PM -->|"2 · route to node"| SN["Storage Node<br/>owning the partition"]
    SN -->|"3 · traverse B-tree<br/>by sort key"| ITEM["Matching Item(s)<br/>range query result"]

    style C fill:#DDF3EC
    style PM fill:#EAF5FD
    style SN fill:#FFF6C9
    style ITEM fill:#DDF3EC
```

### Secondary Indexes

But what if you need to query your data by an attribute that isn't the partition key? This is where secondary indexes come in. DynamoDB supports two types of secondary indexes:

1. **Global Secondary Index (GSI)** - An index with a partition key and optional sort key that differs from the table's partition key. GSIs allow you to query items based on attributes other than the table's partition key. Since GSIs use a different partition key, the data is stored on entirely different physical partitions from the base table and is replicated separately.
2. **Local Secondary Index (LSI)** - An index with the same partition key as the table's primary key but a different sort key. LSIs enable range queries and sorting within a partition. Since LSIs use the same partition key as the base table, they are stored on the same physical partitions as the items they're indexing.

> Understanding the physical storage difference between GSIs and LSIs is important. GSIs maintain their own separate partitions and replicas, which allows for greater query flexibility but requires additional storage and processing overhead. LSIs, on the other hand, are stored locally with the base table items, making them more efficient for queries within a partition but limiting their flexibility.

Practically, in both cases, these indexes are just configured in the AWS console or via the AWS SDK. DynamoDB handles the rest, ensuring that these indexes are maintained and updated as data changes.

You'll want to introduce a GSI in situations where you need to query data efficiently by an attribute that isn't the partition key. For example, if you have a chat table with messages for your chat application, then your main table's partition key would likely be `chat_id` with a sort key on `message_id`. This way, you can easily get all messages for a given chat sorted by time. But what if you want to show users all the messages they've sent across all chats? Now you'd need a GSI with a partition key of `user_id` and a sort key of `message_id`.

![GSI](assets/-XeFtQq2yGic.2v_xre0_h-5-e.svg)

LSIs are useful when you need to perform range queries or sorting within a partition on a different attribute than the sort key. Going back to our chat application, we already can sort by `message_id` within a chat group, but what if we want to query messages with the most attachments within a chat group? We could create an LSI on the `num_attachments` attribute to facilitate those queries and quickly find messages with many attachments. One important caveat: LSIs can only be defined at table creation time and cannot be added or removed later, so you need to plan ahead.

![LSI](assets/EAt8YW2N4m4q.1-epzuhh--9gx.svg)

| Feature | Global Secondary Index (GSI) | Local Secondary Index (LSI) |
| --- | --- | --- |
| Definition | Index with a different partition key than the main table | Index with the same partition key as the main table but a different sort key |
| When to Use | When you need to query on attributes that are not part of the primary key | When you need additional sort keys for querying within the same partition key |
| Size Restrictions | No size restrictions on items in the index | Limited to 10 GB per partition key |
| Throughput | Separate read/write capacity units from the base table | Shares the read/write capacity units of the base table |
| Consistency | Eventually consistent only | Supports both eventually consistent (default) and strongly consistent reads |
| Creation | Can be added or removed at any time | Must be defined at table creation time and cannot be removed |
| Deletion | Deleting a GSI does not affect the base table items | Deleting an LSI is not possible without deleting the base table |
| Maximum Count | Up to 20 GSIs per table | Up to 5 LSIs per table |
| Use Case Examples | Use GSI for global search across all partitions, such as searching by email in a user database | Use LSI for local search within partitions, such as finding recent orders within a customer partition |

**But what is actually happening under the hood?**

Secondary indexes in DynamoDB are automatically maintained by the system. GSIs are implemented as separate internal tables, while LSIs are co-located with the base table:

1. **Global Secondary Indexes (GSIs):**
  - Each GSI is essentially a separate table with its own partition scheme.
  - When an item is added, updated, or deleted in the main table, DynamoDB asynchronously updates the GSI.
  - GSIs use the same hash partitioning mechanism as the main table, but with different partition and sort keys.
  - This allows for efficient querying on non-primary key attributes across all partitions.
2. **Local Secondary Indexes (LSIs):**
  - LSIs are co-located with the main table's partitions, sharing the same partition key.
  - They maintain a separate B-tree structure within each partition, indexed on the LSI's sort key.
  - Updates to LSIs are done synchronously with the main table updates. LSI reads support both eventually consistent (default) and strongly consistent reads, just like the base table.
3. **Index Maintenance:**
  - DynamoDB automatically propagates changes from the main table to all secondary indexes.
  - For GSIs, this propagation is asynchronous (eventually consistent). For LSIs, updates happen synchronously with the base table write.
  - The system manages the additional write capacity required for index updates.
4. **Query Processing:**
  - When a query uses a secondary index, DynamoDB routes the query to the appropriate index table (for GSIs) or index structure (for LSIs).
  - It then uses the index's partition and sort key mechanics to efficiently retrieve the requested data.

### Accessing Data

We've already touched on this a bit, but let's dive deeper into how you can access data in DynamoDB. There are two primary ways to access data in DynamoDB: Scan and Query operations.

**Scan Operation** - Reads every item in a table or index and returns the results in a paginated response. Scans are useful when you need to read all items in a table or index, but they are inefficient for large datasets due to the need to read every item and should be avoided if possible.

**Query Operation** - Retrieves items based on the primary key or secondary index key attributes. Queries are more efficient than scans, as they only read items that match the specified key conditions. Queries can also be used to perform range queries on the sort key.

Unlike traditional SQL databases, DynamoDB's primary interface is through the AWS SDK or the AWS console rather than a standalone query language. That said, DynamoDB does support [PartiQL](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ql-reference.html), a SQL-compatible query language that lets you use familiar `SELECT`, `INSERT`, `UPDATE`, and `DELETE` syntax. Under the hood, PartiQL operations translate to the same DynamoDB operations, so it's a convenience layer rather than a fundamentally different capability. Let's consider a simple example of querying from a user table.

In SQL, you'd write:

```sql
SELECT * FROM users WHERE user_id = 101
```

But in DynamoDB, this would be translated to a query operation like this:

```python
import boto3
from boto3.dynamodb.conditions import Key

table = boto3.resource("dynamodb").Table("users")

# Query hits the partition key directly — one targeted read
response = table.query(KeyConditionExpression=Key("user_id").eq(101))
print(response["Items"])
```

To perform a scan operation, you'd use the `scan` method instead of `query`.

SQL scan equivalent:

```sql
SELECT * FROM users
```

DynamoDB scan operation:

```python
# Scan reads every item in the table, then filters — expensive at scale
response = table.scan()
print(response["Items"])
```

When working with Dynamo, you typically want to avoid expensive scan operations where ever possible. This is where careful data modeling comes into play. By choosing the right partition key and sort key, you can ensure that your queries are efficient and performant.

> When querying DynamoDB, you read the entire item (record) by default. While DynamoDB does support ProjectionExpression to return only specific attributes, this only reduces network bandwidth -- the full item is still read from storage and you're still charged the full RCU cost based on the item's total size. This is different from SQL column selection. For large items, you'll want to normalize your data appropriately to avoid reading more than necessary. For example, consider a scenario where you are designing Yelp and need to store business details and reviews. You might have a business table with attributes like business_id , name , address , city , state , zip , category , and subcategory . While you could store the list of reviews in the business table, it would mean that every time you want to read basic business information you'd have to read the entire business record, even if you only need the business name and address. Instead, you'd be wise to pull the reviews into a separate table and query that table based on the business ID.

## 🌐 CAP Theorem

You'll typically make some early decisions about consistency and availability during the [non-functional requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#2-non-functional-requirements) phase of your interview. As such, it's important that you choose a database that aligns with those requirements.

Most candidates I work with choose DynamoDB when they need high availability and scalability. This isn't wrong, but just like the traditional SQL vs NoSQL debate, it's outdated.

DynamoDB supports two consistency models for read operations: eventual consistency and strong consistency. Importantly, this is **not** a table-level configuration -- you choose the consistency model on each individual read request by setting `ConsistentRead=true` in your `GetItem`, `Query`, or `Scan` calls.

**Eventual Consistency (Default)** - Every read is eventually consistent unless you explicitly request otherwise. This provides the highest availability and lowest latency, but you might not see the most recent write immediately. DynamoDB generally behaves as an AP system with BASE properties.

**Strong Consistency** - When you set `ConsistentRead=true`, DynamoDB ensures the read reflects all successful writes that occurred before the read. This costs twice the read capacity (1 RCU per 4KB instead of 0.5) and may have slightly higher latency, but guarantees you see the latest data.

This per-request flexibility means you can use DynamoDB in scenarios that require strong consistency (like a booking system) while still defaulting to eventual consistency for read-heavy, latency-sensitive paths. DynamoDB also supports ACID transactions via `TransactWriteItems` and `TransactGetItems`, which provide serializable isolation across up to 100 items spanning multiple tables.

> Strong consistent reads are only supported on the base table and Local Secondary Indexes (LSIs). Global Secondary Indexes (GSIs) only support eventually consistent reads, so keep this in mind when designing access patterns that require strong consistency.

**But what is actually happening under the hood?**

DynamoDB's consistency models are implemented through its distributed architecture and replication mechanisms:

**Eventually Consistent Reads (Default):**

- Reads can be served by any of the three replicas in the partition's replication group
- Since the leader replicates writes to followers asynchronously (after quorum acknowledgment), a follower might not have the very latest write yet
- Consumes less read capacity (0.5 RCU per 4KB) and provides lower latency

**Strongly Consistent Reads:**

- The read request is routed directly to the leader node for the partition
- Since all writes go through the leader first, it always has the most current data
- Consumes more read capacity (1 RCU per 4KB) and may have higher latency
- Not supported on Global Secondary Indexes (GSIs)

## 🏗️ Architecture and Scalability

### Scalability

DynamoDB scales through auto-sharding and load balancing. When a partition reaches capacity (in size or throughput), DynamoDB automatically splits it and redistributes data. Hash-based partitioning ensures even distribution across nodes, balancing traffic and load.

AWS's global infrastructure enhances this scalability. Global Tables allow real-time replication across regions, enabling local read/write operations worldwide. This reduces latency and improves user experience. DynamoDB also integrates across multiple Availability Zones in each region, so that the redundancy ensures continuous service and data durability.

Choosing the right regions and zones is important because it optimizes performance and compliance, considering user proximity and regulations. Data locality, in general, is key for reducing latency and improving throughput.

When designing global applications in your interview, simply mentioning Global Tables for cross-region replication is often sufficient.

### Fault Tolerance and Availability

DynamoDB is designed to provide high availability and fault tolerance through its distributed architecture and data replication mechanisms. The service automatically replicates data across multiple Availability Zones within a region, so that data is durable and accessible even in the event of hardware failures or network disruptions.

DynamoDB automatically replicates your data across three Availability Zones within a region -- this is not user-configurable. Each partition maintains three replicas (one leader and two followers) managed entirely by AWS. For cross-region replication, you can enable Global Tables to add replicas in additional AWS regions.

Under the hood, each partition uses Multi-Paxos consensus with a leader-based replication group of three nodes. The leader handles all writes: it generates a write-ahead log (WAL) entry and sends it to its peers, and the write is acknowledged once a quorum (2 of 3) persists the log record. For strongly consistent reads, DynamoDB routes the request directly to the leader, which always has the most up-to-date data. For eventually consistent reads, any of the three replicas can serve the request, which provides lower latency but might return slightly stale data.

```mermaid
graph TB
    W[Write]
    SR["Strongly Consistent Read<br/>ConsistentRead=true"]
    ER["Eventually Consistent Read<br/>default"]
    subgraph "Replication Group · 3 Availability Zones"
        L["Leader<br/>AZ-1<br/>always current"]
        F1["Follower<br/>AZ-2"]
        F2["Follower<br/>AZ-3"]
        L -->|"WAL replication"| F1
        L -->|"WAL replication"| F2
    end
    W --> L
    SR --> L
    ER -.->|"any replica"| L
    ER -.-> F1
    ER -.-> F2

    style W fill:#FFF6C9
    style L fill:#DDF3EC
    style F1 fill:#EAF5FD
    style F2 fill:#EAF5FD
    style SR fill:#EDE8FA
    style ER fill:#DDF3EC
```

> 📖 **Quorum acknowledgment**: A write is confirmed once 2 of the 3 replicas (leader + at least one follower) persist the WAL record. This tolerates the loss of a single node or Availability Zone without losing data or blocking writes.

## 🔒 Security

Data is encrypted at rest by default in DynamoDB, so your data is secure even when it's not being accessed. DynamoDB also enforces TLS for all API calls, so data in transit is always encrypted -- there's no separate configuration needed.

DynamoDB integrates with AWS Identity and Access Management (IAM) to provide fine-grained access control over your data. You can create IAM policies that specify who can access your data and what actions they can perform. This allows you to restrict access to your data to only those who need it.

Additionally, you can use Virtual Private Cloud (VPC) endpoints to securely access DynamoDB from within your VPC without exposing your data to the public internet. This provides an extra layer of security by ensuring that your data is only accessible from within your VPC.

> In an interview, when working with sensitive user data it may be worth mentioning that you know DynamoDB encrypts data at rest by default and enforces encryption in transit via TLS. Beyond this, everything else is probably overkill.

## 💰 Pricing Model

Pricing might seem like something totally irrelevant to an interview, but bear with me, understanding the pricing model introduces clear constraints on your architecture.

There are two pricing models for DynamoDB: on-demand and provisioned capacity. On-demand pricing charges per request, making it suitable for unpredictable workloads. Provisioned capacity, on the other hand, requires users to specify read and write capacity units, which are billed hourly. This model is more cost-effective for predictable workloads but may result in underutilized capacity during low-traffic periods.

Pricing is based on, what Amazon calls, read and write capacity units. These units are a measure of the throughput you need for your DynamoDB table. You can think of them as a measure of how much data you can read or write per second.

A single read capacity unit allows you to read up to 4KB of data per second. A single write capacity unit allows you to write up to 1KB of data per second.

| Feature | Cost | Details |
| --- | --- | --- |
| Read Capacity Unit (RCU) | $1.12 per million reads (4KB each) | Provides one strongly consistent read per second for items up to 4KB, or two eventually consistent reads per second. |
| Write Capacity Unit (WCU) | $5.62 per million writes (1KB each) | Provides one write per second for items up to 1KB. |

While cost itself is not particularly interesting in an interview, it's useful to have a high level understanding of the numbers. Each DynamoDB partition supports up to 3,000 read capacity units and 1,000 write capacity units. This means a single partition can handle 12MB of reads per second (3,000 × 4KB) and 1MB of writes per second (1,000 × 1KB). DynamoDB handles sharding and auto-scaling automatically, but these numbers are useful for back-of-the-envelope calculations.

For example, if you were planning on storing YouTube views in DynamoDB, each write (regardless of how small) consumes at least 1 WCU since DynamoDB rounds up to the nearest 1KB. With 1,000 WCU per partition, a single partition supports about 1,000 writes per second. If you expect 10,000,000 views per second, you'd need roughly 10,000 partitions. Using provisioned capacity pricing (~$0.00065 per WCU-hour in us-east-1), that's 10,000,000 WCU × $0.00065/hour × 24 hours ≈ $156,000 per day. On-demand pricing would be significantly higher. These numbers can help you gut check whether your application will be able to handle the expected load without incurring unrealistic costs.

## 🚀 Advanced Features

### DAX (DynamoDB Accelerator)

Fun fact, DynamoDB has a purpose-built, in-memory cache called [DynamoDB Accelerator (DAX)](https://aws.amazon.com/dynamodbaccelerator/). So there may be no need to introduce additional services (Redis, Memcached) into your architecture.

DAX is a caching service designed to enhance DynamoDB performance by delivering microsecond response times for read-heavy workloads. Using DAX requires swapping your DynamoDB client for the DAX client SDK (available for Java, .NET, Node.js, Python, Go) -- the API is compatible, so the changes are minimal, but it's not completely transparent.

DAX operates as both a read-through and write-through cache: it caches read results and delivers them directly to applications, and writes data to both the cache and DynamoDB. An important nuance is that DAX only auto-invalidates cached items for writes that go through DAX itself. If you update DynamoDB directly (bypassing DAX), those cached entries can remain stale until they expire via TTL or eviction. For more details, refer to [this AWS blog post](https://aws.amazon.com/blogs/database/amazon-dynamodb-accelerator-dax-a-read-throughwrite-through-cache-for-dynamodb/).

![DAX](assets/ZKZh31kcGHQB.1qyl2ow-wtigw.svg)

DAX maintains two caches: an item cache (for `GetItem`/`BatchGetItem` results) and a query cache (for `Query` and `Scan` results). Both are always active -- there's no configuration to choose one over the other. One important caveat: DAX does not cache strongly consistent reads. When you request a strongly consistent read through DAX, it passes the request directly to DynamoDB and returns the result without caching it.

### Streams

Dynamo also has built-in support for [Change Data Capture (CDC) through DynamoDB Streams](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Streams.html). Streams capture changes to items in a table and make them available for processing in real-time. Any change event in a table, such as an insert, update, or delete operation, is recorded in the stream as a stream record to be consumed by downstream applications.

This can be used for a variety of use cases, such as triggering Lambda functions in response to changes in the database, maintaining a replica of the database in another system, or building real-time analytics applications.

**Consistency with Elasticsearch** - DynamoDB Streams can be used to keep an Elasticsearch index in sync with a DynamoDB table. This is useful for building search functionality on top of DynamoDB data.

**Real-time Analytics** - You can enable Kinesis Data Streams on your DynamoDB table, then pipe the change data into Kinesis Data Firehose to load into S3, Redshift, or OpenSearch for real-time analytics. (Note: Firehose can't read DynamoDB Streams directly -- you need Kinesis Data Streams or a Lambda function as the intermediary.)

**Change Notifications** - You can use DynamoDB Streams to trigger Lambda functions in response to changes in the database. This can be useful for sending notifications, updating caches, or performing other actions in response to data changes.

## 🎤 DynamoDB in an Interview

### When to use It

In interviews, you can often justify using DynamoDB for almost any persistence layer needs. It's highly scalable, durable, supports transactions, and offers single-digit millisecond latencies (or microsecond latencies with DAX). Additional features like DAX for caching and DynamoDB Streams for cross-store consistency make it even more powerful. So if your interviewer allows, its _probably_ a great option.

However, it's important to know when not to use DynamoDB because of its specific downsides.

### Knowing its limitations

There are a few reasons why you may opt for a different database (beyond just generally having more familiarity with another technology):

1. **Cost Efficiency**: DynamoDB's pricing model is based on read and write operations plus stored data, which can get expensive with high-volume workloads. If you need hundreds of thousands of writes per second, the cost might outweigh the benefits.
2. **Complex Query Patterns**: If your system requires complex queries, such as those needing joins or ad-hoc aggregations, DynamoDB might not cut it. DynamoDB does support transactions across multiple tables (up to 100 items per transaction), but it lacks the flexible querying capabilities of SQL databases.
3. **Data Modeling Constraints**: DynamoDB demands careful data modeling to perform well, optimized for key-value and document structures. If you find yourself frequently using Global Secondary Indexes (GSIs) and Local Secondary Indexes (LSIs), a relational database like PostgreSQL might be a better fit.
4. **Vendor Lock-in**: Choosing DynamoDB means locking into AWS. Many interviewers will want you to stay vendor-neutral, so you may need to consider open-source alternatives to avoid being tied down.

## 📝 Summary

There we have it. DynamoDB is versatile, powerful, and a joy to work with. In an interview, it's a solid choice for most use cases, but you'll want to be aware of its limitations and have a solid understanding of how it works, including how to choose the right data model, partition key, sort key, secondary indexes, and know when to enable advanced features like DAX and Streams. Remember that DynamoDB supports transactions (including across multiple tables), so the old "NoSQL means no transactions" criticism doesn't hold anymore.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **Model around access patterns first.** Choose a partition key that distributes load evenly and matches your most common query; add a sort key when you need ordering or range queries within a partition (e.g. `chat_id` + `message_id`).
- **Know your indexes.** GSIs live on separate partitions with their own capacity and are eventually consistent; LSIs share the base table's partitions, support strong reads, but must be defined at table creation. Reach for a GSI when querying by a non-key attribute.
- **Consistency is per-request, not per-table.** Set `ConsistentRead=true` for a strong read routed to the leader (2× the RCU cost); default eventual reads hit any of the three replicas. GSIs only support eventual reads. Transactions (`TransactWriteItems`/`TransactGetItems`) add serializable isolation across up to 100 items.
- **Capacity math bounds your design.** 1 RCU = 4KB/s read, 1 WCU = 1KB/s write; each partition tops out around 3,000 RCU / 1,000 WCU. Use these for back-of-the-envelope cost and partition-count estimates.
- **Lean on the built-ins before adding infrastructure.** DAX gives microsecond read caching (but not for strongly consistent reads, and only auto-invalidates writes routed through DAX), and Streams provide CDC for search sync, analytics pipelines, and change notifications.
- **Know when to walk away.** Reconsider DynamoDB for very high-volume writes (cost), complex joins/ad-hoc aggregations, heavy GSI/LSI reliance, or when the interviewer wants to avoid AWS vendor lock-in.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What is DynamoDB, and what problem does it solve?</summary>

DynamoDB is AWS's fully managed **key-value and document** database. Its goal is **predictable** single-digit millisecond latency at any scale: AWS handles servers, replication, partitioning and patching. The price is query flexibility. You look items up by key, so you design tables around known access patterns instead of writing ad hoc SQL. A shopping cart keyed by `user_id` or a chat history keyed by `chat_id` is a typical fit.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · How do you choose a partition key and sort key? Use a group chat as the example.</summary>

Choose the partition key from your most common query while spreading data evenly across partitions. DynamoDB hashes the partition key to pick the partition. Add a sort key when you need ordering or range queries within a partition. For chat, use `chat_id` as the partition key and `message_id` as the sort key, so one query returns a chat's messages in order. Prefer a monotonically increasing ID over a timestamp, because timestamps are not unique when two messages arrive in the same millisecond.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What is the difference between <code>Query</code> and <code>Scan</code>, and why does it matter?</summary>

`Query` reads items by primary key or index key and only touches matching items, including sort-key ranges. `Scan` reads every item in the table or index. Scans are inefficient at scale and should be avoided, which is why you model keys so that the access patterns become queries.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · Is DynamoDB strongly or eventually consistent?</summary>

It is your choice per request. Reads are eventually consistent by default. Set `ConsistentRead=true` on `GetItem`, `Query` or `Scan` for a strongly consistent read. It is not a table-level setting, and strong reads are available only on tables and LSIs, not on GSIs or streams.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · What are RCUs and WCUs? How many does it take to read a 20 KB item, and to write a 3 KB one?</summary>

They are DynamoDB's units of throughput. One **RCU** is one strongly consistent read per second of up to 4 KB, or two eventually consistent reads. One **WCU** is one write per second of up to 1 KB. Sizes round up, so a strongly consistent read of a 20 KB item costs 5 RCUs (half that if eventually consistent), and writing a 3 KB item costs 3 WCUs. This is why item size matters: big items cost more on every access.

</details>

### 🗂️ Data Modeling and Indexes

<details>
<summary><strong>Q6 · Senior</strong> · You also need to show a user all messages they sent across every chat. How do you support that?</summary>

Add a **Global Secondary Index** with `user_id` as its partition key, so queries by user hit their own index. A GSI has its own partitions and replicas, with separate capacity. The trade-offs are extra storage and write cost, and that GSI updates are asynchronous, so GSI reads are eventually consistent only. In provisioned mode, a GSI without enough write capacity throttles writes to the base table, so give it at least the table's write capacity.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · GSI or LSI: how do you decide?</summary>

An **LSI** shares the base table's partition key but uses a different sort key. It is stored on the same partitions, updated synchronously, shares the table's capacity and supports strongly consistent reads. But it must be defined at table creation, cannot be removed without deleting the table, and is limited to 10 GB per partition key. A **GSI** can be added or removed any time and has its own capacity, but is eventually consistent only. Reach for a GSI for non-key attribute lookups. If you rely on many indexes, consider whether a relational database fits better.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · Users upload 5 MB documents with some metadata. How do you store them?</summary>

Not in the item. An item can be at most **400 KB**. Put the document in **S3** and store its key plus the metadata in DynamoDB. This also keeps reads cheap, because every read of an item is charged on the item's full size. The cost is that the item and the object can disagree, so write the object first and the item last.

</details>

### ⚖️ Consistency and Replication

<details>
<summary><strong>Q9 · Senior</strong> · What happens under the hood for a strong read compared with an eventually consistent read, and what does it cost?</summary>

Each partition has a leader and two followers across three Availability Zones. All writes go through the leader, which acknowledges once 2 of 3 replicas persist the log record. A strong read goes to the leader, so it sees every prior write. An eventually consistent read can go to any replica, and a follower may lag. Strong reads cost twice the read capacity (1 RCU per 4KB instead of 0.5) and may have slightly higher latency.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Does DynamoDB support transactions, and how should that change your answer to "NoSQL cannot do transactions"?</summary>

Yes. `TransactWriteItems` groups up to 100 actions into one all-or-nothing operation across tables in the same account and Region, and `TransactGetItems` reads up to 100 items atomically. Transactions are serializable with respect to other single-item reads and writes. Pass a `ClientRequestToken` so a retried transaction is not applied twice. So it is no longer true that NoSQL means no transactions. The limit remains that DynamoDB lacks the flexible querying of SQL, such as joins and ad hoc aggregations.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · Two users try to book the last seat at the same moment. How do you stop both from succeeding?</summary>

Use a **conditional write**. The update succeeds only if a condition holds when it is applied, for example `seats_left > 0`, or `attribute_not_exists(booking_id)` for "create only if new". The loser gets a `ConditionalCheckFailedException` instead of silently overwriting. For general **optimistic locking**, store a `version` attribute and update only where `version` still equals the value you read. If the booking must also update another item, wrap both in a transaction.

</details>

<details>
<summary><strong>Q12 · Staff</strong> · One availability zone or node holding a partition replica fails. What happens to writes and reads?</summary>

No acknowledged data is lost, because every write was persisted on 2 of 3 replicas. If a follower fails, writes continue on the leader and the other follower. If the leader fails, the replication group (Multi-Paxos) elects a new leader. The new leader serves no writes or strongly consistent reads until the old leader's lease expires, so those pause briefly, while eventually consistent reads keep being served by the remaining replicas. For global resilience across regions, enable Global Tables. The replica placement across three AZs is managed by AWS and is not user-configurable.

</details>

<details>
<summary><strong>Q13 · Staff</strong> · You use Global Tables so users in two regions can both write. What consistency do you get?</summary>

By default, **multi-Region eventual consistency** (MREC). Each region accepts writes locally and replicates them to the others, typically within a second. Concurrent writes to the same item in two regions are resolved by **last writer wins**, so one update is silently lost. If that is unacceptable, either route each item's writes to one home region, or create the table with **multi-Region strong consistency** (MRSC), which replicates synchronously to another region before the write returns, so every write waits on a second region. The mode is chosen at creation and cannot be changed.

</details>

### 💰 Capacity, Cost and Caching

<details>
<summary><strong>Q14 · Senior</strong> · Estimate the partitions needed to store 10 million video views per second.</summary>

Each write consumes at least 1 WCU, since sizes round up to 1KB. A partition supports 1,000 WCU, so about 1,000 writes per second. 10,000,000 per second needs roughly **10,000 partitions**. At a provisioned price of about $0.00065 per WCU-hour, 10,000,000 WCU for 24 hours is about $156,000 per day. That shows why very high write volumes can make DynamoDB expensive. The fix is to **aggregate** before writing, for example count views in a stream processor and write one total per video every few seconds. `BatchWriteItem` alone does not help, since each item in a batch still consumes its own WCU.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · A celebrity's partition key gets far more traffic than any other and requests start throttling. What do you do?</summary>

Each partition serves at most 3,000 RCUs and 1,000 WCUs. **Adaptive capacity** shifts throughput to a hot partition and can even isolate one hot item on its own partition, but it cannot lift a single key past that per-partition maximum. For hot **reads**, put a cache such as DAX in front. For hot **writes**, use **write sharding**: append a suffix such as `celeb_42#0` to `celeb_42#9` to spread one logical key over several partitions, and read all shards to reassemble. The cost is that every read of that key now fans out.

</details>

<details>
<summary><strong>Q16 · Mid</strong> · On-demand or provisioned capacity?</summary>

On-demand charges per request and suits unpredictable or spiky workloads, with nothing to plan. Provisioned requires you to set read and write capacity units, billed hourly, and is cheaper for steady, predictable workloads but can leave capacity unused in quiet periods. At very high, steady volume, on-demand costs noticeably more for the same traffic.

</details>

<details>
<summary><strong>Q17 · Senior</strong> · When would you add DAX, and what are its caveats?</summary>

Add DAX when you need microsecond reads for a read-heavy workload without introducing Redis or Memcached. It is a read-through and write-through cache with two separate caches. The **item cache** serves `GetItem` and `BatchGetItem`, and writes sent through DAX update it. The **query cache** stores `Query` and `Scan` result sets keyed by their parameters, and writes do not update it: those entries simply age out on their TTL. So after a cached `Query`, even a `PutItem` sent through DAX can leave that same query returning the old result until the entry expires. Other caveats: you must use the DAX client SDK, strongly consistent reads bypass DAX and go straight to DynamoDB, and writes made directly to DynamoDB leave both caches stale until TTL or eviction.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · You need to keep an Elasticsearch index in sync with a DynamoDB table. How?</summary>

Use **DynamoDB Streams**, which captures inserts, updates and deletes as stream records. Each change appears exactly once, in order per item, and records are kept for 24 hours. A consumer such as a Lambda function applies each change to the search index. Streams give change data capture without dual writes from the application, though the search index is only eventually consistent with the table, and a consumer that falls more than 24 hours behind loses changes.

</details>

### 🎤 Design Judgment

<details>
<summary><strong>Q19 · Staff</strong> · When would you not choose DynamoDB?</summary>

Four cases: cost at very high write volumes, complex queries that need joins or ad hoc aggregations, heavy reliance on GSIs and LSIs (a relational database may fit better), and when the interviewer wants to avoid AWS vendor lock-in. In that case consider an open-source option such as Cassandra. Always ask the interviewer whether DynamoDB is allowed.

</details>

<details>
<summary><strong>Q20 · Mid</strong> · A teammate says <code>ProjectionExpression</code> lets you read just a few attributes cheaply. Is that right?</summary>

Only for network bandwidth. DynamoDB still reads the full item from storage, and you are charged RCUs based on the item's total size. Unlike SQL column selection, it does not reduce read cost. For large items, split the data so you do not read more than necessary.

</details>

### 🪤 Spot the Mistake

Each claim below appears in popular DynamoDB explainers, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "DynamoDB is the leaderless Dynamo system from Amazon's 2007 paper."</summary>

They are different systems. The 2007 Dynamo used a peer-to-peer hash ring with no single leader. DynamoDB gives each partition a replication group with one **leader** chosen by Multi-Paxos, and a central partition metadata service maps keys to storage nodes. It kept Dynamo's incremental scaling and predictable performance, not its leaderless design.

</details>

<details>
<summary><strong>M2</strong> · "DynamoDB is eventually consistent, so it cannot be used where you need strong consistency."</summary>

Eventual consistency is only the default for reads. You can request strongly consistent reads per call on tables and LSIs, use conditional writes and transactions, and even choose multi-Region strong consistency for Global Tables. Only GSIs and streams are eventually consistent without an option.

</details>

<details>
<summary><strong>M3</strong> · "<code>BatchWriteItem</code> writes all its items atomically."</summary>

A batch is a wrapper around separate writes. Some can succeed while others fail, and the failed ones come back as unprocessed items for you to retry. For all-or-nothing behaviour use `TransactWriteItems`.

</details>

<details>
<summary><strong>M4</strong> · "DynamoDB scales automatically, so a single hot key can never be throttled."</summary>

Every partition is capped at 3,000 RCUs and 1,000 WCUs. Adaptive capacity can move a hot item onto a partition of its own, but one key still cannot exceed that cap. Design keys for even traffic, or shard hot keys.

</details>

<details>
<summary><strong>M5</strong> · "Each partition has three replicas, so losing one never interrupts writes."</summary>

Losing a follower doesn't, because the leader and the other follower still form a quorum. Losing the **leader** does, briefly: a new leader is elected and serves no writes or strongly consistent reads until the old leader's lease expires. No acknowledged write is lost.

</details>

### 📖 Sources

- Mostafa Elhemali et al. (USENIX ATC 2022), [Amazon DynamoDB: A Scalable, Predictably Performant, and Fully Managed NoSQL Database Service](https://www.usenix.org/system/files/atc22-elhemali.pdf). The paper on DynamoDB's internals: Multi-Paxos replication groups, leader leases, and how it differs from the original Dynamo.
- Amazon Web Services, [DynamoDB read consistency](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.ReadConsistency.html) and [Global tables](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/GlobalTables.html). Covers per-request strong reads, GSIs and streams being eventual only, MREC vs MRSC, and last-writer-wins.
- Amazon Web Services, [Partition key design](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-design.html) and [Burst and adaptive capacity](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/burst-adaptive-capacity.html). Covers RCU and WCU sizing, the 3,000 RCU and 1,000 WCU partition maximum, and hot-item isolation.
- Amazon Web Services, [Transactions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis.html) and [Working with items](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/WorkingWithItems.html). Covers 100-action transactions, idempotency tokens, conditional writes, the 400 KB item limit, and non-atomic batches.
- Amazon Web Services, [Global secondary indexes](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/GSI.html), [DAX consistency](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DAX.consistency.html) and [Streams](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Streams.html). Covers asynchronous GSI updates and write throttling, the item and query caches, and 24-hour ordered stream records.

## 📚 Related Concepts

- [Sharding](../../CoreConcepts/Sharding.md) — how DynamoDB's hash partitioning splits data across nodes.
- [Consistent Hashing](../../CoreConcepts/ConsistentHashing.md) — the peer-to-peer cousin of DynamoDB's centralized partition map.
- [Data Modelling](../../CoreConcepts/DataModelling.md) — key/attribute design that makes or breaks DynamoDB access patterns.
- [Data Indexing](../../CoreConcepts/DataIndexing.md) — B-trees and secondary indexes that power queries.
- [Caching](../../CoreConcepts/Caching.md) — read-through/write-through patterns behind DAX.
- [CAP Theorem](../CoreConcepts/CapTheorem.md) — the availability/consistency trade-offs behind DynamoDB's tunable reads.
- [Cassandra](Cassandra.md) — an open-source, vendor-neutral wide-column alternative.
- [Elasticsearch](Elasticsearch.md) — commonly kept in sync with DynamoDB via Streams for search.
- [Scaling Reads](../Patterns/ScalingReads.md) — where DAX and secondary indexes fit the broader read-scaling toolkit.
