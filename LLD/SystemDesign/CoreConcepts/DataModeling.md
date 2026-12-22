# 🗂️ Data Modeling

> **Overview**: Data modeling is the process of defining how your application's data is structured, stored, and related — deciding what entities exist, how they're identified, and how they connect to one another. In a system design interview the bar is lower than a dedicated data modeling loop: you're not expected to fully normalize everything, just to design something clear, functional, and aligned with your system's requirements. A solid "good enough" schema sets up everything that follows — scaling reads and writes, preserving consistency where it matters, and answering questions about growth without backtracking.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [Database Model Options](#database-model-options)
- [Schema Design Fundamentals](#schema-design-fundamentals)
- [Conclusion](#conclusion)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Think of data modeling as organizing a giant **filing cabinet** for a business. Each **drawer** holds one kind of thing, such as customers or orders (a **table**). Every folder gets a unique label sticker so you can find it instantly (a **primary key**). When an order folder needs to point back to the customer who placed it, you write that customer's label number on it (a **foreign key**). You can staple a copy of the customer's details onto every order so you never walk to another drawer (**denormalization**). That reads faster, but you must re-staple every folder when the customer changes their name. A sticky-note board by the door holds the most-asked answers (a **cache**). When one cabinet gets too full, you split the folders across several by some rule (**sharding**).

```mermaid
flowchart LR
    S["Label sticker on each folder<br/>(primary key)"] --> D1["Customers drawer<br/>(users table)"]
    D2["Orders drawer<br/>(orders table)"] -->|"customer's label number<br/>(foreign key)"| D1
    N["Sticky-note board by the door<br/>(cache)"] -.-> D2
    D1 --> C["Folders split across cabinets<br/>(shards)"]
    D2 --> C
    style S fill:#FFE4B5
    style D1 fill:#e1f5ff
    style D2 fill:#e1f5ff
    style N fill:#f3e5f5
    style C fill:#90EE90
```

## 🧭 Overview

Learn about data modeling for system design interviews

Watch the author walk through the problem step-by-step

Watch the author walk through the problem step-by-step

Data modeling is the process of defining how your application’s data is structured, stored, and related. In practice, this means deciding what entities exist, how they’re identified, and how they connect to one another. For a system design interview, the bar is much lower than in a dedicated data modeling interview (commonplace in data engineering loops). You’re not expected to normalize everything or produce a complete schema diagram, you’re just expected to design something clear, functional, and aligned with your system’s requirements.

In the [Delivery framework](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery), this comes up twice. First, during requirements gathering, you’ll identify your [core entities](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#core-entities-2-minutes). These usually map 1:1 with tables or collections and form the backbone of your schema. Later, in the [High-Level Design step](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#high-level-design-10-minutes), you'll sketch a basic schema alongside your database component. Include the key fields, relationships, and a note on how you'd index or partition to support the main query patterns. That’s enough for most interviewers to see that your data model won’t crumble under expected usage.

![Data Modeling in an Interview](assets/iJpNDDfc128G.40oeukhq2cm25.svg)

Still, a reasonable schema is more than box-drawing. It sets up the rest of your design, such as scaling reads and writes, preserving consistency when it matters, and answering questions about growth or auditability without backtracking. A sloppy data model can lead to painful issues later. A solid, “good enough” one lets the conversation stay focused where it belongs.

## 🏗️ Database Model Options

Before you can design a schema, you need to pick what type of database you're working with. Different database models shape how you structure your data, so this choice affects everything that follows.

In interviews, the temptation is to show off by choosing exotic database types. Resist this. Most of the time, the right answer is a relational database. It's the default unless your requirements clearly signal a specialized model. Unless you have significant experience and, with it, strong opinions about another database, my recommendation is to stick with [PostgreSQL](https://www.hellointerview.com/learn/system-design/deep-dives/postgres).

That doesn’t mean other database models aren’t worth knowing. Showing you understand when they might be useful demonstrates that you’re thinking about trade-offs, not just parroting the default. Still, the star of the show is SQL, so we’ll start there before briefly touching on the alternatives.

### Relational Databases (SQL)

Relational databases organize data into tables with fixed schemas, where rows represent entities and columns represent attributes. They enforce relationships through [foreign keys](#entities-keys-relationships) and provide [ACID](https://en.wikipedia.org/wiki/ACID) guarantees for transactions.

Most system design problems map naturally onto this model. A social media app has users, posts, comments, and likes, all entities with clear relationships. An e-commerce system has users, products, orders, and payments. These fit neatly into relational tables where constraints and [foreign keys](#entities-keys-relationships) preserve integrity.

**Users table:**

| id (primary key) | username | email | created_at |
| --- | --- | --- | --- |
| 1 | john_doe | [john@example.com](mailto:john@example.com) | 2024-01-01 10:00:00 |
| 2 | jane_doe | [jane@example.com](mailto:jane@example.com) | 2024-01-01 10:05:00 |
| 3 | bob_smith | [bob@example.com](mailto:bob@example.com) | 2024-01-01 10:10:00 |

**Posts table:**

| id (primary key) | user_id (foreign key) | content | created_at |
| --- | --- | --- | --- |
| 1 | 1 | Hello, world! | 2024-01-01 10:00:00 |
| 2 | 1 | My first post | 2024-01-01 10:05:00 |
| 3 | 2 | Another post | 2024-01-01 10:10:00 |

**Likes table:**

| id (primary key) | user_id (foreign key) | post_id (foreign key) | created_at |
| --- | --- | --- | --- |
| 1 | 1 | 1 | 2024-01-01 10:00:00 |
| 2 | 1 | 2 | 2024-01-01 10:05:00 |
| 3 | 2 | 3 | 2024-01-01 10:10:00 |

SQL is great at handling complex queries. If you need to fetch "all posts by users that a given user follows, ordered by recency," joins make that straightforward. However, be careful with multi-table joins like this - they can become performance traps at scale. In interviews, mentioning complex reporting-style queries often raises yellow flags about performance, so you'll want to think through whether they're actually performant enough or if you need denormalized views, caching, or pre-computed results. And when strong consistency is a [non-functional requirement](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#non-functional-requirements), like ensuring payments don't double-charge or inventory doesn't oversell, SQL's ACID guarantees are the right tool for the job.

> The usual knock on relational databases is scalability, but this is often exaggerated. Modern SQL databases scale with techniques like read replicas, sharding , connection pooling, and caching. Some of the largest companies in the world (Facebook, Airbnb) rely on relational foundations. Scaling isn't just about the database you choose, but how you architect around it.

**Example technologies include** [PostgreSQL](https://www.hellointerview.com/learn/system-design/deep-dives/postgres), [MySQL](https://www.mysql.com/), and [SQLite](https://www.sqlite.org/index.html).

### Document Databases

Document databases store data as JSON-like documents with flexible schemas, making them good for rapidly evolving applications where you don't know all your data fields upfront. Your data modeling becomes more about nesting and embedding related information within documents rather than normalizing across tables.

Notice how the same data from our SQL example gets restructured. Instead of separate tables, we embed posts directly within each user document. This eliminates joins but means updating a post requires finding and modifying the entire user document.

**Users collection:**

```
{
  "_id": "507f1f77bcf86cd799439011",
  "username": "john_doe",
  "email": "john@example.com",
  "posts": [
    {
      "content": "Hello, world!",
      "created_at": "2024-01-01T10:00:00Z"
    },
    {
      "content": "My first post",
      "created_at": "2024-01-01T10:05:00Z"
    }
  ],
  "created_at": "2024-01-01T10:00:00Z"
}
```

> System design interviews intentionally scope functional requirements to a clear, concise set. This means you're unlikely to have "evolving schemas" in the first place, which removes the main reason to choose document databases. Only consider them if your interviewer explicitly mentions rapidly changing data structures.

**When to consider over SQL:** When your schema changes frequently, when you have deeply nested data that would require many joins in SQL, or when different records have vastly different structures. A user profile system where some users have extensive work histories while others have minimal data fits this pattern.

**Data modeling impact:** You'll denormalize more aggressively, embedding related data within documents to avoid expensive lookups across collections. This trades storage space and update complexity for read performance.

**Example technologies include** MongoDB, Firestore, and CouchDB.

### Key-Value Stores

Key-value stores provide simple lookups where you fetch values by exact key match. They're extremely fast but offer limited query capabilities beyond that basic operation.

**When to consider over SQL:** For caching, session storage, feature flags, or any scenario where you only need to look up data by a single identifier. They're also good for high-write scenarios where you need maximum performance and don't need complex queries.

> "Over SQL" is misleading here. In practice, you'll often use both together. SQL as your source of truth with a key-value cache (like Redis) in front for hot data. This gives you fast access without sacrificing durability or complex queries.

**Data modeling impact:** Your schema becomes very flat. You'll [denormalize](#normalization-vs-denormalization) heavily and duplicate data across multiple keys to support different access patterns, since you can't join or query across relationships. This is great for reads but terrible for consistency when data changes.

![Key-Value Cache](assets/pMnQOJzNrhzt.3724lgiaiotx8.svg)

**Example technologies include** [Redis](https://www.hellointerview.com/learn/system-design/deep-dives/redis), [DynamoDB](https://www.hellointerview.com/learn/system-design/deep-dives/dynamodb), and [Memcached](https://memcached.org/).

### Wide-Column Databases

Wide-column databases organize data into column families where rows can have different sets of columns. They're optimized for massive write-heavy workloads and time-series data.

When a user creates a new post, you add a new row keyed by `(user_id, timestamp)`. Rows with the same partition key (user_id) are stored together, making writes fast (just append to the partition) and reads efficient (scan a contiguous range of a user's posts).

![Wide-Column Database](assets/j7TmVSyZxUxN.3we8qi0spxq-r.svg)

**When to consider over SQL:** When you have enormous write volumes, time-series data, or analytics workloads where you primarily append data and run aggregations. Think telemetry, event logging, or IoT sensor data.

**Data modeling impact:** You'll design around query patterns even more than with SQL, often duplicating data across different column families to support various access patterns. Time becomes a first-class citizen in your modeling.

**Example technologies include** [Cassandra](https://www.hellointerview.com/learn/system-design/deep-dives/cassandra) and [HBase](https://hbase.apache.org/).

### Graph Databases

Graph databases store data as nodes and edges, optimizing for traversing relationships between entities.

![Graph Database](assets/YYVCZux140EO.3qpvtfpbt-7xj.svg)

**When to consider over SQL:** Honestly? Almost never in interviews. The classic examples are social networks and recommendation engines, but even Facebook models their social graph with MySQL. If it's good enough for the world's largest social network, it's probably good enough for your interview.

**Example technologies include** [Neo4j](https://neo4j.com/) and [Amazon Neptune](https://aws.amazon.com/neptune/).

> Graph databases are a common mistake in interviews. They sound sophisticated but add unnecessary complexity. Even "graph-heavy" companies like LinkedIn and Twitter use SQL for their core relationship data. Other databases can handle the primary query patterns without the operational complexity that comes with specialized graph systems.

## 🔑 Schema Design Fundamentals

Once you've picked your database type, you need to design a schema that supports your system's requirements.

### Start with Requirements

Everything flows from three key factors that require careful consideration and were likely already determined during the [requirements gathering](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#requirements-5-minutes) and [api design](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#api-or-system-interface) phases.

**Data volume** determines where your data can physically live. A social media app with millions of users might need data spread across multiple data stores, which drives schema design choices. If user data and post data need to live on separate systems for performance or organizational reasons, they necessarily need distinct schemas with careful consideration of how they reference each other.

**Access patterns** are the most important factor and drive most of your design decisions. How will your data be queried? A news feed that loads "recent posts by followed users" suggests you'll want denormalized data or carefully designed indexes. An analytics dashboard that aggregates data across time periods might need different table structures entirely. This comes naturally from your APIs. Just ask what queries will I need to support each endpoint?

**Consistency requirements** determine how tightly coupled your data can be. Financial transactions need strong consistency (no partial charges), which often means keeping related data in the same database with ACID guarantees. But a user's activity feed can handle eventual consistency (it's okay if a like shows up a few seconds later), which allows you to distribute that data across separate systems with different schemas optimized for different access patterns.

> In interviews, explicitly tie your schema choices back to these factors. For example, "Since we need to load feeds quickly and likes can be eventually consistent, I'll denormalize like counts into the posts table." That shows you're reasoning instead of memorizing patterns.

All of the schema design techniques that follow (entities, keys, normalization, indexes, sharding) are just tools to address these three factors.

### Entities, Keys & Relationships

Once you’ve identified your [core entities](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#core-entities-2-minutes), the next step is to map them into tables (or collections) with clear identifiers and relationships.

For a social media app, you might have `users`, `posts`, `comments`, and `likes`. Each entity needs a **primary key** to identify individual records. Use system-generated IDs like `user_id` or `post_id` rather than business data like email addresses. System-generated keys stay stable even when business rules change.

```
users: id (PK), username, email
posts: id (PK), user_id (FK → users.id), content, created_at
comments: id (PK), post_id (FK → posts.id), user_id (FK → users.id), content
likes: user_id (FK → users.id), post_id (FK → posts.id)
```

This shows the core relationships: each post belongs to one user (`posts.user_id`), each comment belongs to one post and one user, and likes connect users to posts. The `(PK)` marks primary keys, `(FK)` marks foreign keys with arrows showing what they reference.

```mermaid
erDiagram
    USERS ||--o{ POSTS : "writes"
    USERS ||--o{ COMMENTS : "writes"
    POSTS ||--o{ COMMENTS : "has"
    USERS ||--o{ LIKES : "gives"
    POSTS ||--o{ LIKES : "receives"

    USERS {
        int id PK
        string username
        string email
    }
    POSTS {
        int id PK
        int user_id FK
        string content
        datetime created_at
    }
    COMMENTS {
        int id PK
        int post_id FK
        int user_id FK
        string content
    }
    LIKES {
        int user_id FK
        int post_id FK
    }
```

> In interviews, just pick an obvious primary key and explain why. "post_id will be our primary key so we can uniquely identify each post and reference it from comments and likes."

With entities defined, connect them with relationships:

- **One-to-many (1:N):** a user has many posts, a post has many comments.
- **Many-to-many (N:M):** users like many posts, posts are liked by many users.
- **One-to-one (1:1):** rare in practice, often a sign that two tables should just be merged.

These relationships are enforced through **foreign keys** in SQL (e.g., `posts.user_id → users.id`) or by application logic in NoSQL. Foreign keys help ensure referential integrity - meaning they prevent orphaned records like a post referencing a user that doesn't exist, or comments pointing to deleted posts. However, they come at a cost because the database has to validate each insert/update. At very large scale, some companies drop them for write performance and enforce integrity at the application level. In an interview, mentioning them shows you understand the trade-off.

Finally, layer in **constraints** like `NOT NULL`, `UNIQUE`, or `CHECK`. These enforce correctness at the database level (emails must be unique, prices must be positive). They protect data quality, though they also add write overhead.

> Keep your schema grounded in the problem domain: users, tweets, follows if you're modeling Twitter, not abstract "entities" and "relationships." Then show how keys, foreign keys, and constraints keep that model correct and scalable.

### Indexing for Access Patterns

Indexes are data structures that help the database find records quickly without scanning every row. Think of them like the index in a book - instead of reading every page to find "normalization," you look it up in the index and jump directly to page 149. While data modeling in an interview, you'll typically want to callout which columns are indexed and why.

Your indexes should directly support your most important queries. For a social media app:

- Index on `posts.user_id` to quickly find all posts by a user
- Index on `posts.created_at` to load recent posts chronologically
- Composite index on `(user_id, created_at)` to efficiently load a user's recent posts

For a deeper understanding of how indexes work under the hood, different index types (B-trees, hash indexes, etc.), and advanced indexing strategies, see our [Database Indexing](https://www.hellointerview.com/learn/system-design/deep-dives/db-indexing) deep dive.

> In interviews, connect your indexes directly to your API endpoints. "The GET /users/ {id} /posts endpoint needs an index on posts.user_id" shows you're thinking about real query performance.

### Normalization vs Denormalization

Normalization means storing each piece of information in exactly one place. User data lives only in the `users` table, not duplicated across other tables. This prevents data anomalies where updates happen in one place but not another, leaving your system with inconsistent state.

**Normalized:**

| id | username | email |
| --- | --- | --- |
| 1 | john_doe | [john@example.com](mailto:john@example.com) |
| 2 | jane_doe | [jane@example.com](mailto:jane@example.com) |

| id | user_id (FK) | content | created_at |
| --- | --- | --- | --- |
| 1 | 1 | Hello, world! | 2024-01-01 10:00:00 |
| 2 | 1 | My first post | 2024-01-01 10:05:00 |

**Denormalized:**

| id | user_id | username | email | content | created_at |
| --- | --- | --- | --- | --- | --- |
| 1 | 1 | john_doe | [john@example.com](mailto:john@example.com) | Hello, world! | 2024-01-01 10:00:00 |
| 2 | 1 | john_doe | [john@example.com](mailto:john@example.com) | My first post | 2024-01-01 10:05:00 |

In the denormalized version, if a user changes their username, you'd have to update every single post they've ever made. Miss one update and you have inconsistent data.

In system design interviews, start with a clean normalized model and denormalize only when needed. Avoid repeating data in your schema design. Repeating data is wasteful and creates consistency problems that are much harder to solve than the performance problems you're trying to avoid.

There are a few key exceptions where denormalization might make sense:

- **Analytics and reporting systems** where you're aggregating data that changes infrequently
- **Event logs and audit trails** where you're capturing a snapshot of data at a point in time
- **Heavily read-optimized systems** like search engines where consistency is less critical than speed

That said, even if you need denormalized quick access for performance, you can just put a cache in front that has a denormalized representation of the data. Your source of truth stays clean and normalized, but your cache can have pre-computed joins, aggregations, or whatever structure makes reads fast.

### Scaling and Sharding

When your data gets too large for a single database, you need to [shard](https://www.hellointerview.com/learn/system-design/core-concepts/sharding) it across multiple machines. The key is choosing a partition strategy that keeps related data together.

**Shard by the primary access pattern.** If you mostly query "posts by user," shard by `user_id`. This keeps a user's posts on the same database, avoiding expensive cross-shard queries.

> Be careful with time-range sharding. While it sounds appealing for "recent posts" queries, all current writes hit the same shard (the latest time range), creating a hot shard. This is usually an anti-pattern for write-heavy systems. Time-range partitioning works better for archival or analytics workloads where recent data is read-heavy but writes are spread out.

**Avoid cross-shard queries** whenever possible. If your timeline feature needs to show posts from multiple users a user follows, and you've sharded by `user_id`, you'll have to query multiple shards and merge results. This is expensive and complex.

![Sharding](assets/d5ZtVcQ9_ZST.2-lrbb2o0_z5_.svg)

> Your choice of shard key is often permanent and affects every query. Think carefully about your primary access patterns before choosing how to shard your data.

## 📝 Conclusion

Data modeling is a core part of system design interviews, but it's not the focus. Your goal is to show that you can design a reasonable schema that supports your system's requirements, then move on.

Start by outlining your core entities early in the interview. Then, when introducing a database component during the high-level design:

1. Determine the type of database you'll use
2. List the columns needed to fulfill the functional requirements for each entity
3. Specify primary and foreign keys for each relationship
4. Determine which columns need indexes (if any)
5. Determine whether you need to denormalize for performance
6. Consider whether [sharding](https://www.hellointerview.com/learn/system-design/core-concepts/sharding) is necessary. If yes, choose a shard key that matches your main access pattern.

```mermaid
graph LR
    A["1 · Pick<br/>database type"] --> B["2 · List columns<br/>per entity"]
    B --> C["3 · Set PKs & FKs<br/>for relationships"]
    C --> D["4 · Add indexes<br/>for access patterns"]
    D --> E["5 · Denormalize<br/>only if needed"]
    E --> F["6 · Shard by primary<br/>access pattern"]

    style A fill:#EAF5FD
    style B fill:#DDF3EC
    style C fill:#DDF3EC
    style D fill:#FFF6C9
    style E fill:#FFF6C9
    style F fill:#DDF3EC
```

Answer the question below to find your gaps.

Get a quick-reference sheet for this topic, perfect for last-minute review.

## 🎓 Key Takeaways

- **Relational (SQL) is the default.** Most problems — social apps, e-commerce — map naturally onto tables with foreign keys and ACID guarantees. Reach for PostgreSQL unless requirements clearly signal otherwise, and treat exotic databases as trade-off signals, not defaults.
- **Know when the alternatives fit:** document stores for rapidly evolving schemas, key-value stores for cache/session/single-key lookups, wide-column for massive write-heavy and time-series workloads, and graph databases for almost never in interviews.
- **Everything flows from three factors:** data volume (where data can live), access patterns (the biggest driver — derive them from your APIs), and consistency requirements (strong for money, eventual for feeds). Tie every schema choice back to these out loud.
- **Model the domain, then keep it correct:** system-generated primary keys, foreign keys for referential integrity, and constraints (`NOT NULL`, `UNIQUE`, `CHECK`) — while noting the write-overhead trade-offs each carries.
- **Index for your access patterns and start normalized.** Index the columns you query, join, or sort on; denormalize only when reads demand it (analytics, audit logs, read-optimized systems) — and remember a denormalized cache can front a clean, normalized source of truth.
- **Choose your shard key carefully — it's often permanent.** Shard by the primary access pattern to keep related data together, avoid cross-shard queries, and beware time-range sharding creating a hot shard on the latest window.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What is data modeling, and what should you have on the whiteboard when you are done?</summary>

**Data modeling** is deciding what entities your system stores, how each is identified and how they relate, shaped by the queries the system must answer. It exists because the schema decides which queries are cheap, which rules the database can enforce, and how the data can later be split across machines. In an interview you are done when you can show the core tables with their key fields, the primary and foreign keys, the indexes behind the main queries, and the shard key if the data will not fit on one machine. For a social app that is `users`, `posts`, `comments` and `likes`, with `posts.user_id` pointing at `users.id`.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · How do you choose primary keys and model relationships for a social media app?</summary>

Use **system-generated IDs** (`user_id`, `post_id`) rather than business data such as email, because they stay stable when business rules change and a user can change their email. Relationships: one-to-many (a user has many posts, stored as `posts.user_id`), many-to-many (users like many posts, stored in a separate join table) and one-to-one, which is rare and often a sign the two tables should merge. A **foreign key** such as `posts.user_id` references the parent's primary key. In an interview, pick an obvious key and explain why in a sentence.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · How do you store "users like posts", and what stops a user liking the same post twice?</summary>

A many-to-many relationship gets its own **join table**, `likes(user_id, post_id, created_at)`, with one row per like and foreign keys to both parents. Make `(user_id, post_id)` the primary key or a unique constraint, so the database itself rejects a second like from the same user, even when two requests race. That key also serves "has this user liked this post?". For "who liked this post?", add an index starting with `post_id`, because an index on `(user_id, post_id)` cannot look up by `post_id` alone efficiently.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What is normalization, and what goes wrong without it?</summary>

**Normalization** means storing each fact in exactly one place and pointing to it by key. The username lives only in `users`, and posts hold just `user_id`. Without it you get **update anomalies**: if the username is copied into every post, a rename has to update every one of those rows, and missing one leaves two different names for the same user. The price of normalizing is that reads need joins to put the pieces back together, which is why read-heavy designs sometimes denormalize on purpose.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · What does an index do, and what does it cost?</summary>

An **index** is a separate, sorted structure (usually a B-tree) that maps column values to rows, so the database can jump to matching rows instead of scanning the whole table. For example, an index on `posts.user_id` turns "this user's posts" from a scan of every post into a lookup that touches only that user's rows. The cost is that every insert, update and delete must also update each index, and indexes take storage. So index the columns your main queries filter, join or sort on, and no others.

</details>

### 🗄️ Choosing a Database Model

<details>
<summary><strong>Q6 · Mid</strong> · Which database do you pick by default in a system design interview, and isn't SQL bad at scale?</summary>

Default to a **relational database**, ideally PostgreSQL, unless the requirements clearly signal a specialized model. Most problems (users, posts, orders, payments) map naturally onto tables with foreign keys, and ACID guarantees are the right tool when you need strong consistency, such as no double-charging or overselling. The scalability knock on SQL is often exaggerated. Modern SQL scales with read replicas, sharding, connection pooling and caching, and companies like Facebook and Airbnb rely on relational foundations. Choosing exotic databases to show off is a mistake.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · When would you choose a document database over SQL, and how does it change your model?</summary>

Consider it when the schema changes frequently, when deeply nested data would need many joins, or when records vary a lot (some user profiles have extensive work histories, others almost none). You **embed** data that is read together, such as a user's addresses inside the user document, which removes joins. You **reference** data that grows without limit or is shared, such as a user's posts, because one document cannot grow forever and duplicated copies must all be updated. Interviews scope requirements tightly, so you rarely have evolving schemas, which removes the main reason to pick one.

</details>

<details>
<summary><strong>Q8 · Mid</strong> · Where does a key-value store fit, and is it really an alternative to SQL?</summary>

Key-value stores such as Redis, DynamoDB and Memcached fit caching, session storage, feature flags and single-identifier lookups, and high-write cases that need maximum performance without complex queries. "Over SQL" is misleading, because in practice you often use **both**: SQL as the source of truth with a key-value cache in front for hot data. The modeling impact is a flat schema with heavy denormalization, duplicating data across keys for each access pattern. That is great for reads but terrible for consistency when the data changes.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · What workloads justify a wide-column database like Cassandra, and how do you model for it?</summary>

Enormous write volumes, time-series data and append-and-aggregate analytics such as telemetry, event logging or IoT sensor data. Modeling is **query-first**: there are no joins, so you design one table per query and duplicate data across tables. A user's posts become rows keyed by `(user_id, timestamp)`, where `user_id` is the partition key and the timestamp orders rows inside it, so a user's recent posts are one contiguous read on one node. Watch partition growth: a very active user's partition grows forever, so add a time bucket to the partition key, such as `(user_id, month)`.

</details>

<details>
<summary><strong>Q10 · Mid</strong> · A social network has a friends-of-friends feature. Do you reach for a graph database?</summary>

Usually not in an interview. Graph databases add operational complexity, and Facebook keeps its social graph in MySQL, served through TAO, a graph-aware cache of objects and associations. Start with relational tables and a `follows` or `friends` table, plus caching for the hot lookups. The honest exception is when multi-hop traversal is the core product at scale: LinkedIn built its own graph database, LIquid, because most of the value of its network is in members' second-degree connections. Justify any such choice explicitly.

</details>

### 🔑 Schema Design Fundamentals

<details>
<summary><strong>Q11 · Senior</strong> · What drives your schema decisions, and how do you say that out loud in the interview?</summary>

Three factors: **data volume** (where the data can physically live), **access patterns** (the biggest driver, derived from your API by asking what queries each endpoint needs) and **consistency requirements** (strong for financial data, eventual for things like activity feeds). Tie each choice back to them, for example: "Since we need to load feeds quickly and likes can be eventually consistent, I'll denormalize like counts into the posts table." That shows reasoning rather than pattern memorization.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · Should every relationship have a foreign key constraint?</summary>

Foreign keys give **referential integrity**: they prevent orphans, such as a post referencing a user that does not exist. The cost is that the database validates each insert and update, and deleting a parent row has to look up its children. In PostgreSQL, declaring a foreign key does not index the referencing column, so add an index on `posts.user_id` yourself or those checks scan the table. At very large scale, and across shards where the database cannot check them, teams often drop foreign keys and enforce integrity in the application. Other constraints (`NOT NULL`, `UNIQUE`, `CHECK`) have the same trade-off: data quality at the price of write overhead.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · Which indexes would you add for a social media app, and how do you justify them?</summary>

Tie each to an endpoint. `GET /users/{id}/posts` sorted by recency needs a **composite index** on `(user_id, created_at)`, which finds the user's rows already in time order. That index also serves queries on `user_id` alone, because a B-tree composite index works best on its leading columns, so a separate `user_id` index is redundant. A global "recent posts" query needs `created_at`. Every index you add is one more structure each new post must update, so stop at the ones your endpoints use.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · Auto-increment integers, random UUIDs or time-ordered IDs: which do you use for primary keys in a sharded system?</summary>

**Auto-increment** IDs are compact and ordered, but each database generates its own sequence, so two shards hand out the same number, and the IDs reveal your volume. **Random UUIDs** (v4) can be generated anywhere without coordination, but consecutive values land at random places in a B-tree index, which spreads inserts across the whole index and hurts write performance. **Time-ordered IDs**, such as UUIDv7 or Snowflake-style IDs that put a timestamp in the high bits, are generated without coordination and also insert near the end of the index, and they sort roughly by creation time. That combination makes them the usual choice at scale.

</details>

### ⚖️ Denormalization, Consistency and Sharding

<details>
<summary><strong>Q15 · Staff</strong> · Your normalized schema makes the feed query slow. Do you denormalize?</summary>

Not as a first move. Confirm the query uses the right indexes, then keep the normalized tables as the source of truth and put a **cache** in front holding a denormalized shape, such as pre-computed joins or aggregations. Denormalizing the tables themselves fits a few cases: analytics and reporting, audit logs and snapshots, and heavily read-optimized systems like search. Every copied field is one more place each write must reach, and those consistency problems are usually harder to solve than the performance problem.

</details>

<details>
<summary><strong>Q16 · Senior</strong> · You denormalize a <code>like_count</code> onto each post. How do you keep it correct?</summary>

Never read the count, add one in the application and write it back, because two concurrent likes would both write the same number and one is lost. Insert the `likes` row and run an atomic `UPDATE posts SET like_count = like_count + 1` in the **same transaction**, so the count and the rows cannot disagree. If one hot post makes that row a write bottleneck, move counting off the request path: record the like, then update the count asynchronously or from sharded counters, and accept that the number lags a little. The `likes` table stays the source of truth you can recount from.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · You propose "all posts by users a given user follows, ordered by recency" as one SQL join. Is that a problem at scale?</summary>

Joins make the query easy to express, but multi-table joins like this can become **performance traps** at scale, and reporting-style queries raise yellow flags in interviews. You need to check whether it is fast enough. If not, use denormalized views, caching or pre-computed results, such as a feed built ahead of time per user, rather than hoping the database copes. If you also shard by `user_id`, the timeline needs several shards queried and merged, which is expensive and complex.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · How do you choose a shard key for posts, and why is time-range sharding risky?</summary>

**Shard by the primary access pattern.** If you mostly query posts by user, shard by `user_id` so a user's posts live together and you avoid cross-shard queries. Time-range sharding sounds appealing for "recent posts" but sends all current writes to the latest range, creating a **hot shard**. That makes it usually an anti-pattern for write-heavy systems, though it suits archival data that is rarely written once its period ends. The shard key is often permanent and affects every query, so decide carefully.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · The same system has payments and an activity feed. How do consistency requirements shape where each lives?</summary>

Financial transactions need strong consistency (no partial charges), which usually means keeping the related data in the same database with ACID guarantees, so one transaction covers the balance change and the ledger row. An activity feed can tolerate eventual consistency, since a like showing up a few seconds late is fine, so it can live in separate systems with schemas optimized for different access patterns. Data volume also matters: if user and post data must live on separate systems, they need distinct schemas and a careful way to reference each other.

</details>

### 🪤 Spot the Mistake

Each claim below is common in data-modeling tutorials and interview answers, and each is wrong or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "Document databases are schemaless, so you can skip schema design."</summary>

The schema still exists. It moves from the database into your application code, which has to handle every shape a document has ever had. You still decide what to embed and what to reference, and those choices decide which queries are fast. MongoDB, for example, warns against unbounded arrays, caps a document at 16 MiB, and offers schema validation when you need a fixed structure.

</details>

<details>
<summary><strong>M2</strong> · "Declaring a foreign key creates an index on it."</summary>

Not in PostgreSQL. The referenced side already has an index, because it must be a primary key or unique column. The referencing column, such as `posts.user_id`, gets no index unless you create one. Without it, deleting or updating a user scans the whole posts table to check for children.

</details>

<details>
<summary><strong>M3</strong> · "Every big social network keeps its graph in plain SQL tables."</summary>

Half true. Facebook stores its social graph in MySQL, but serves it through TAO, a purpose-built graph-aware cache, not plain queries. LinkedIn went the other way and built its own graph database, LIquid, for second-degree connection queries. The interview lesson still holds: start relational and only justify a graph store when multi-hop traversal is the core workload.

</details>

<details>
<summary><strong>M4</strong> · "Add an index on every column you might query, just to be safe."</summary>

Each index has to be updated on every insert, update and delete of the table, and it takes storage. Extra indexes slow the write path for little gain, while one well-ordered composite index often serves several queries. Index for the queries you actually run, and drop indexes nothing uses: in PostgreSQL, the `idx_scan` count in `pg_stat_user_indexes` shows how often each index has been scanned, so one stuck at zero is pure write cost.

</details>

### 📖 Sources

- PostgreSQL, [Constraints](https://www.postgresql.org/docs/current/ddl-constraints.html), [Introduction to indexes](https://www.postgresql.org/docs/current/indexes-intro.html) and [Multicolumn indexes](https://www.postgresql.org/docs/current/indexes-multicolumn.html). Foreign keys not indexing the referencing column, index overhead on writes, and leading-column use of composite B-tree indexes.
- MongoDB, [Data Modeling](https://www.mongodb.com/docs/manual/data-modeling/), [Avoid Unbounded Arrays](https://www.mongodb.com/docs/manual/data-modeling/design-antipatterns/unbounded-arrays/) and [Limits](https://www.mongodb.com/docs/manual/reference/limits/). Embedding versus referencing, schema validation, the unbounded-array anti-pattern and the 16 MiB document limit.
- Apache Cassandra, [Data modeling introduction](https://cassandra.apache.org/doc/latest/cassandra/developing/data-modeling/intro.html). Query-driven modeling, one table per query with denormalization, and partition keys.
- Bronson et al. (Facebook), [TAO: Facebook's Distributed Data Store for the Social Graph](https://www.usenix.org/system/files/conference/atc13/atc13-bronson.pdf), and LinkedIn Engineering, [LIquid: The soul of a new graph database](https://www.linkedin.com/blog/engineering/graph-systems/liquid-the-soul-of-a-new-graph-database-part-1). How two social networks store their graphs.
- IETF, [RFC 9562: Universally Unique IDentifiers](https://www.rfc-editor.org/rfc/rfc9562.html), and Twitter, [Snowflake](https://github.com/twitter-archive/snowflake/tree/snowflake-2010). UUIDv7's timestamp layout, why random UUIDv4 keys have poor index locality, and uncoordinated, roughly time-ordered 64-bit IDs.

## 📚 Related Concepts

- [Data Indexing](../../CoreConcepts/DataIndexing.md) — how indexes work under the hood and which index type fits each query.
- [Sharding](../../CoreConcepts/Sharding.md) — partition strategies and choosing a shard key that matches your access pattern.
- [Caching](../../CoreConcepts/Caching.md) — fronting a normalized source of truth with a denormalized cache for read speed.
- [Database Indexing](DatabaseIndexing.md) — the companion scraped deep dive on indexing for access patterns.
- [Postgresql](../DeepDives/Postgresql.md) — the recommended relational default for most interviews.
- [Scaling Reads](../Patterns/ScalingReads.md) — denormalization, materialized views, and read replicas built on your data model.
