# System Design Core Concepts

> **Fundamental principles and techniques for system design interviews**  
> *Technology-agnostic building blocks that show up across nearly every design problem*

---

## Table of Contents

1. [Introduction](#introduction)
2. [Networking Essentials](#networking-essentials)
3. [API Design](#api-design)
4. [Data Modeling](#data-modeling)
5. [Database Indexing](#database-indexing)
6. [Caching](#caching)
7. [Sharding](#sharding)
8. [Consistent Hashing](#consistent-hashing)
9. [CAP Theorem](#cap-theorem)
10. [Numbers to Know](#numbers-to-know)

---

## Introduction

Core concepts are the fundamental principles and techniques that form the foundation of every system design interview. Unlike specific technologies (Redis, Kafka) or problem-specific patterns, these are **technology-agnostic building blocks** that show up across nearly every design problem you'll encounter.

Think of core concepts as the **vocabulary and grammar of system design**. Before you can discuss how to scale Instagram or design a ride-sharing service, you need to understand what caching is, when to shard a database, and how networks actually work. Interviewers assume you know these and will probe your understanding when you propose using them.

```mermaid
mindmap
  root((System Design<br/>Core Concepts))
    Networking
      HTTP/TCP
      WebSockets
      Load Balancing
      Latency
    APIs
      REST
      GraphQL
      gRPC
      Authentication
    Data
      Modeling
      Indexing
      Caching
      Sharding
    Distributed Systems
      Consistent Hashing
      CAP Theorem
      Replication
    Performance
      Numbers to Know
      Capacity Planning
      Optimization
```

---

## 🧒 Layman's Explanation

System design is **planning a city before you build it**. One house needs only what is at hand, but housing millions needs **roads** (networking), **neighborhoods** that split the load (sharding), a **corner shop** stocked with popular goods (caching) and a **street directory** so nobody walks every street to find an address (indexing). You work all of this out on paper first. Every choice then trades off **consistency**, **latency** and **cost**, and you rarely get all three.

```mermaid
flowchart TD
    CITY["City plan<br/>(system design)"] --> ROADS["Roads<br/>(networking)"]
    CITY --> HOODS["Neighborhoods<br/>(sharding)"]
    CITY --> SHOP["Corner shop<br/>(caching)"]
    CITY --> INDEX["Street directory<br/>(indexing)"]

    style CITY fill:#EAF5FD
    style ROADS fill:#FFF6C9
    style HOODS fill:#DDF3EC
    style SHOP fill:#DDF3EC
    style INDEX fill:#FFF6C9
```

---

## Networking Essentials

> 📖 **Detailed content moved to:** [Networking.md](./Networking.md)

Networking is one of those topics where you can go incredibly deep, but for system design interviews you need to know the **practical bits** that come up when you're designing distributed systems.

### Quick Overview

**Key Topics Covered:**
- Communication Protocols (HTTP/TCP, WebSockets, SSE, gRPC)
- Real-time Communication patterns
- Load Balancing (Layer 4 vs Layer 7)
- Geography and Latency considerations
- Network layers and protocols

**Most Important Concepts:**
- Default to HTTP/TCP for 90% of use cases
- WebSockets for bidirectional real-time (chat, gaming)
- SSE for one-way server push (notifications, live scores)
- Layer 7 load balancers for HTTP, Layer 4 for WebSockets
- Geography matters: NY→London = 80ms minimum latency

**When to Dive Deeper:**
- Designing real-time systems (chat, collaboration)
- Handling global user bases with low latency requirements
- Choosing between different communication protocols
- Understanding load balancer selection
- Optimizing for network performance

👉 **[Read the full Networking Essentials guide](./Networking.md)** for detailed explanations, diagrams, and examples.

---

## API Design

In almost every system design interview, you'll need to sketch out the APIs that clients use to interact with your system. The good news is that most interviewers don't care about perfect API design. They want to see that you can **create reasonable endpoints and move on** to the harder architectural problems.

### API Styles Comparison

```mermaid
graph LR
    subgraph "REST"
        R1[Resource-based URLs<br/>/users/123<br/>/events/456/bookings]
        R2[HTTP Methods<br/>GET, POST, PUT, DELETE]
        R3[Stateless]
    end
    
    subgraph "GraphQL"
        G1[Single Endpoint<br/>/graphql]
        G2[Client-defined queries<br/>Flexible data fetching]
        G3[Solves over/under-fetching]
    end
    
    subgraph "gRPC"
        GP1[Binary Protocol<br/>Protocol Buffers]
        GP2[HTTP/2 based<br/>High performance]
        GP3[Internal services only]
    end
    
    REST -->|90% of interviews| USE1[Default choice<br/>Well-understood<br/>Works everywhere]
    GraphQL -->|Multiple clients| USE2[Mobile + Web<br/>Different data needs<br/>Flexible queries]
    gRPC -->|Performance critical| USE3[Microservices<br/>Internal APIs<br/>Low latency]
    
    style REST fill:#DDF3EC
    style GraphQL fill:#EAF5FD
    style gRPC fill:#FFF6C9
```

### When to Use Each

**REST (Default)**
- 90% of system design interviews
- Well-understood, works everywhere
- Maps resources to URLs with HTTP methods

**GraphQL**
- Multiple client types with different data needs (mobile app vs web dashboard)
- Interviewer mentions over-fetching and under-fetching
- Clients need to request exactly the fields they need

**gRPC**
- Internal service-to-service communication
- Performance is critical
- Not for public-facing APIs (limited browser support)

```mermaid
graph TB
    Start([API Design Decision])
    
    Start --> Q1{Public<br/>or Internal?}
    
    Q1 -->|Public| Q2{Multiple client types<br/>with different needs?}
    Q1 -->|Internal| Q3{Performance<br/>critical?}
    
    Q2 -->|No| REST[REST API<br/>Standard choice]
    Q2 -->|Yes| Q4{Need flexible<br/>queries?}
    
    Q4 -->|Yes| GraphQL[GraphQL<br/>Client flexibility]
    Q4 -->|No| REST
    
    Q3 -->|Yes| gRPC[gRPC<br/>High performance]
    Q3 -->|No| REST
    
    style REST fill:#DDF3EC
    style GraphQL fill:#EAF5FD
    style gRPC fill:#FFF6C9
```

### Important API Concepts

```mermaid
mindmap
  root((API Design<br/>Concepts))
    Pagination
      Offset-based
      Cursor-based
      Real-time data
    Authentication
      JWT tokens
      API keys
      OAuth
    Rate Limiting
      Per user limits
      Bot protection
      Abuse prevention
    Versioning
      URL versioning
      Header versioning
      Backward compatibility
```

> ⚠️ **Common Mistake**: Spending too much time designing APIs in interviews. You should be able to sketch out 4-5 key endpoints in a couple minutes and move on.

---

## Data Modeling

Data modeling is one of those things that sounds simple but has **massive downstream effects** on your system. The decisions you make about what data to store and how to structure it directly affect performance, scalability, and how painful it is to build and maintain your system.

### Relational vs NoSQL

```mermaid
graph TB
    subgraph "Relational Databases"
        R1[Structured Data<br/>Clear Relationships]
        R2[SQL Queries<br/>Complex Joins]
        R3[ACID Transactions<br/>Strong Consistency]
        R4[Examples:<br/>PostgreSQL, MySQL]
    end
    
    subgraph "NoSQL Databases"
        N1[Flexible Schema<br/>Dynamic Structure]
        N2[No Complex Joins<br/>Denormalized]
        N3[Horizontal Scaling<br/>Eventual Consistency]
        N4[Examples:<br/>DynamoDB, MongoDB]
    end
    
    R1 & R2 & R3 -->|Best for| UC1[User accounts<br/>Orders & Products<br/>Financial transactions]
    N1 & N2 & N3 -->|Best for| UC2[Rapidly changing data<br/>High write throughput<br/>Massive scale]
    
    style R1 fill:#EAF5FD
    style R2 fill:#EAF5FD
    style R3 fill:#EAF5FD
    style R4 fill:#EAF5FD
    style N1 fill:#FFF6C9
    style N2 fill:#FFF6C9
    style N3 fill:#FFF6C9
    style N4 fill:#FFF6C9
```

### Normalization vs Denormalization

```mermaid
graph LR
    subgraph "Normalized Data"
        UT[Users Table<br/>id, name, email]
        OT[Orders Table<br/>id, userId, productId]
        PT[Products Table<br/>id, name, price]
        
        OT -->|Foreign Key| UT
        OT -->|Foreign Key| PT
    end
    
    subgraph "Denormalized Data"
        OTD[Orders Table<br/>id, userId, userName,<br/>productId, productName, price]
    end
    
    UT & OT & PT -->|Trade-offs| T1[✓ No duplication<br/>✓ Easy updates<br/>✗ Requires joins<br/>✗ Slower reads]
    
    OTD -->|Trade-offs| T2[✓ Fast reads<br/>✓ No joins<br/>✗ Data duplication<br/>✗ Complex updates]
    
    style UT fill:#EAF5FD
    style OT fill:#EAF5FD
    style PT fill:#EAF5FD
    style OTD fill:#FFF6C9
```

**Key Trade-offs:**

**Normalization**
- ✅ No data duplication
- ✅ Single source of truth
- ✅ Easy to update
- ❌ Requires joins
- ❌ Slower reads

**Denormalization**
- ✅ Fast reads
- ✅ No joins needed
- ❌ Data duplication
- ❌ Complex updates
- ❌ Potential inconsistency

> 💡 **Interview Strategy**: Start with a normalized relational model and then denormalize specific hot paths if you identify read performance issues. Don't propose denormalization upfront unless you have a clear reason.

### NoSQL Access Patterns

```mermaid
graph TB
    Start([Design NoSQL Schema])
    
    Start --> Q1[Identify Query Patterns]
    Q1 --> Q2[Most Common Query?]
    
    Q2 --> E1["Example: Get all posts for user X"]
    E1 --> D1[Partition Key: userId<br/>Sort Key: timestamp]
    
    D1 --> R1[✓ Fast single-partition lookup<br/>✗ Slow hashtag queries]
    
    Q2 --> E2["Example: Get posts by hashtag"]
    E2 --> D2[Partition Key: hashtag<br/>Sort Key: timestamp]
    
    D2 --> R2[✓ Fast hashtag queries<br/>✗ Slow user queries]
    
    Q2 --> E3[Multiple access patterns]
    E3 --> D3[Use Global Secondary Index<br/>or Multiple Tables]
    
    style D1 fill:#DDF3EC
    style D2 fill:#FFF6C9
    style D3 fill:#EAF5FD
```

> ⚠️ **Important**: With NoSQL databases like DynamoDB, you must know your queries upfront and design around them. You can't easily add new query patterns later.

---

## Database Indexing

Indexes are used to **make database queries fast**. Without an index, finding a user by email means scanning every single row in your users table. If you have 10 million users, that's 10 million rows to check. With an index on the email column, the database can jump straight to the right row in milliseconds.

### Index Types

```mermaid
graph TB
    subgraph "Common Index Types"
        BT[B-tree Index<br/>Most Common]
        HI[Hash Index<br/>Exact Matches]
        FT[Full-text Index<br/>Search Queries]
        GS[Geospatial Index<br/>Location Queries]
    end
    
    BT -->|Supports| B1[Exact lookups<br/>Range queries<br/>Sorted results]
    HI -->|Supports| H1[Exact matches only<br/>No ranges<br/>Faster than B-tree]
    FT -->|Supports| F1[Text search<br/>Keyword matching<br/>Relevance scoring]
    GS -->|Supports| G1[Distance queries<br/>Within radius<br/>Nearby locations]
    
    BT -->|Examples| BE["SELECT * FROM users<br/>WHERE email = 'x'<br/>WHERE age BETWEEN 20 AND 30"]
    HI -->|Examples| HE["SELECT * FROM sessions<br/>WHERE token = 'abc123'"]
    FT -->|Examples| FE["SELECT * FROM documents<br/>WHERE content MATCH 'keyword'"]
    GS -->|Examples| GE["SELECT * FROM restaurants<br/>WHERE distance < 5 miles"]
    
    style BT fill:#DDF3EC
    style HI fill:#EAF5FD
    style FT fill:#FFF6C9
    style GS fill:#EDE8FA
```

### When to Add Indexes

```mermaid
flowchart TD
    Start([Query Performance Issue])
    
    Start --> Q1{What are you<br/>querying on?}
    
    Q1 -->|Single column| A1[Add single-column index<br/>Example: email]
    Q1 -->|Multiple columns| A2[Add compound index<br/>Example: city + date]
    Q1 -->|Text search| A3[Use Elasticsearch<br/>or full-text index]
    Q1 -->|Location| A4[Use geospatial index<br/>or PostGIS]
    
    A1 --> R[Query becomes fast ✓]
    A2 --> R
    A3 --> R
    A4 --> R
    
    R --> Note[But watch out for:<br/>- Write performance impact<br/>- Storage overhead<br/>- Index maintenance]
    
    style A1 fill:#DDF3EC
    style A2 fill:#EAF5FD
    style A3 fill:#FFF6C9
    style A4 fill:#EDE8FA
```

### Index Trade-offs

```mermaid
graph LR
    subgraph "Benefits"
        B1[⚡ Fast queries<br/>milliseconds vs seconds]
        B2[📊 Range queries<br/>sorted results]
        B3[🔍 Efficient lookups<br/>no full table scans]
    end
    
    subgraph "Costs"
        C1[💾 Storage overhead<br/>extra disk space]
        C2[⚠️ Slower writes<br/>index must be updated]
        C3[🔧 Maintenance<br/>index fragmentation]
    end
    
    B1 & B2 & B3 -.-> Decision{Worth it?}
    C1 & C2 & C3 -.-> Decision
    
    Decision -->|Read-heavy| YES[✓ Add indexes]
    Decision -->|Write-heavy| MAYBE[⚠️ Careful consideration]
    
    style YES fill:#DDF3EC
    style MAYBE fill:#FFF6C9
```

> 💡 **Interview Tip**: Think about your query patterns and propose indexes on the fields you're querying frequently. If you're looking up users by email for authentication, index the email column. If you're fetching a user's orders, index the user_id column on the orders table.

---

## Caching

Caching comes up in almost every system design interview, usually when you identify that your database is getting hammered with reads. The idea is simple: **Store frequently accessed data in fast memory** (like Redis) so you can skip the database entirely for most reads.

### Performance Impact

```mermaid
graph LR
    subgraph "Without Cache"
        C1[Client] -->|Request| S1[Server]
        S1 -->|Query 20-50ms| DB1[(Database)]
        DB1 -->|Response| S1
        S1 -->|Response| C1
    end
    
    subgraph "With Cache"
        C2[Client] -->|Request| S2[Server]
        S2 -->|Check 1ms| Cache[(Redis Cache)]
        Cache -->|Hit ✓| S2
        S2 -->|Response| C2
        
        S2 -.->|Miss| DB2[(Database)]
        DB2 -.->|20-50ms| S2
        S2 -.->|Update cache| Cache
    end
    
    style Cache fill:#DDF3EC
    style DB1 fill:#EAF5FD
    style DB2 fill:#EAF5FD
```

**Performance Difference:**
- Cache hit on Redis: **~1ms**
- Database query: **~20-50ms**
- **20-50x speedup** with caching!

### Cache-Aside Pattern

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    participant Cache as Redis Cache
    participant DB as Database
    
    rect rgb(232, 245, 233)
    Note over C,DB: Cache Hit Scenario
    C->>S: GET /user/123
    S->>Cache: GET user:123
    Cache-->>S: User data ✓
    S-->>C: Return user
    end
    
    rect rgb(255, 244, 225)
    Note over C,DB: Cache Miss Scenario
    C->>S: GET /user/456
    S->>Cache: GET user:456
    Cache-->>S: NULL (miss)
    S->>DB: SELECT * FROM users WHERE id=456
    DB-->>S: User data
    S->>Cache: SET user:456 WITH TTL
    S-->>C: Return user
    end
    
    rect rgb(255, 235, 238)
    Note over C,DB: Update Scenario
    C->>S: PUT /user/123
    S->>DB: UPDATE users SET...
    S->>Cache: DELETE user:123
    S-->>C: Success
    end
```

### Caching Challenges

```mermaid
graph TB
    subgraph "Key Challenges"
        I[Cache Invalidation<br/>Keeping data fresh]
        S[Cache Stampede<br/>Cache failure scenarios]
        W[What to Cache<br/>Strategic decisions]
    end
    
    I -->|Solutions| I1[Immediate invalidation<br/>Short TTLs<br/>Write-through cache]
    S -->|Solutions| S1[In-process fallback<br/>Circuit breakers<br/>Request coalescing]
    W -->|Solutions| W1[Profile first<br/>Cache hot paths<br/>Frequently read data]
    
    I1 -.-> Trade1[Fresh data vs<br/>cache complexity]
    S1 -.-> Trade2[Reliability vs<br/>performance]
    W1 -.-> Trade3[Cache hit rate vs<br/>memory cost]
    
    style I fill:#FCE5EA
    style S fill:#FCE5EA
    style W fill:#FCE5EA
    style I1 fill:#DDF3EC
    style S1 fill:#DDF3EC
    style W1 fill:#DDF3EC
```

### Cache Types

```mermaid
graph TB
    subgraph "Cache Types"
        APP[In-Process Cache<br/>Local memory]
        EXT[External Cache<br/>Redis/Memcached]
        CDN[CDN Cache<br/>Edge locations]
    end
    
    APP -->|Best for| A1[Config data<br/>Feature flags<br/>Small values]
    EXT -->|Best for| E1[User sessions<br/>Query results<br/>Hot data]
    CDN -->|Best for| C1[Static assets<br/>Images/CSS/JS<br/>Videos]
    
    APP -->|Pros/Cons| A2[✓ Ultra fast<br/>✗ Per-instance<br/>✗ Limited size]
    EXT -->|Pros/Cons| E2[✓ Shared<br/>✓ Large capacity<br/>✗ Network latency]
    CDN -->|Pros/Cons| C2[✓ Global distribution<br/>✓ Low latency<br/>✗ Static content only]
    
    style APP fill:#EAF5FD
    style EXT fill:#DDF3EC
    style CDN fill:#FFF6C9
```

> ⚠️ **Common Mistake**: Caching everything. Cache only data that's read frequently and doesn't change often. If you're caching data that changes on every request, you're just adding latency and complexity for no benefit.

---

## Sharding

Sharding comes up when you've **outgrown a single database** and need to split your data across multiple independent servers. This happens when you hit storage limits, write throughput limits, or read throughput that even replicas can't handle.

### When to Shard

```mermaid
graph TB
    Start([Growing Database])
    
    Start --> Q1{What's the<br/>bottleneck?}
    
    Q1 -->|Storage| S1[Storage > Few TB?]
    Q1 -->|Writes| W1[Writes > 10k TPS?]
    Q1 -->|Reads| R1[Read replicas<br/>not helping?]
    
    S1 -->|Yes| SHARD[Consider Sharding]
    W1 -->|Yes| SHARD
    R1 -->|Yes| SHARD
    
    S1 -->|No| OPT1[Single DB is fine]
    W1 -->|No| OPT2[Optimize queries<br/>Add indexes]
    R1 -->|No| OPT3[Add more replicas<br/>Add caching]
    
    SHARD --> WARNING[⚠️ Adds complexity:<br/>- Cross-shard queries hard<br/>- Transactions complex<br/>- Resharding painful]
    
    style SHARD fill:#FFF6C9
    style OPT1 fill:#DDF3EC
    style OPT2 fill:#DDF3EC
    style OPT3 fill:#DDF3EC
```

> ⚠️ **Biggest Mistake**: Sharding too early. A well-tuned single database with read replicas can handle way more than most candidates think.

### Sharding Strategies

```mermaid
graph TB
    subgraph "Hash-Based Sharding"
        H1[hash userId % num_shards]
        H2[Even distribution<br/>No hot spots]
        H3[Example: user_id 12345<br/>hash 12345 mod 4 = shard 1]
    end
    
    subgraph "Range-Based Sharding"
        R1[Split by ranges<br/>User 1-1M: Shard 1<br/>User 1M-2M: Shard 2]
        R2[Natural partitions<br/>Risk of hot spots]
        R3[Example: Multi-tenant<br/>CompanyA: Shard 1<br/>CompanyB: Shard 2]
    end
    
    subgraph "Directory-Based Sharding"
        D1[Lookup table<br/>userId -> shard]
        D2[Flexible<br/>Extra dependency]
        D3[Example: Metadata service<br/>tracks user locations]
    end
    
    H1 & H2 -->|Best for| HU[Most systems<br/>Evenly distributed load]
    R1 & R2 -->|Best for| RU[Geographic partitions<br/>Multi-tenant SaaS]
    D1 & D2 -->|Best for| DU[Rarely used<br/>Too much overhead]
    
    style H1 fill:#DDF3EC
    style H2 fill:#DDF3EC
    style R1 fill:#FFF6C9
    style R2 fill:#FFF6C9
    style D1 fill:#FCE5EA
    style D2 fill:#FCE5EA
```

### Shard Key Selection

```mermaid
flowchart TD
    Start([Choose Shard Key])
    
    Start --> Q1{What are your<br/>most common queries?}
    
    Q1 -->|User-scoped queries| UK[Shard by user_id]
    Q1 -->|Geographic queries| GK[Shard by region]
    Q1 -->|Tenant-scoped| TK[Shard by tenant_id]
    Q1 -->|Time-series data| TIK[Shard by timestamp]
    
    UK --> UKR[✓ Fast user queries<br/>✗ Slow global queries<br/>Example: Instagram]
    GK --> GKR[✓ Low latency per region<br/>✗ Cross-region complex<br/>Example: E-commerce]
    TK --> TKR[✓ Perfect for B2B SaaS<br/>✗ Uneven tenant sizes<br/>Example: Slack]
    TIK --> TIKR[✓ Time-based access<br/>✗ Hot spots on recent<br/>Example: Logs]
    
    style UK fill:#DDF3EC
    style GK fill:#EAF5FD
    style TK fill:#FFF6C9
    style TIK fill:#EDE8FA
```

### Sharding Challenges

```mermaid
graph LR
    subgraph "Problems Sharding Creates"
        P1[Cross-shard Transactions<br/>Nearly impossible]
        P2[Hot Spots<br/>Uneven distribution]
        P3[Resharding<br/>Massive data movement]
        P4[Complex Queries<br/>Join across shards]
    end
    
    P1 -->|Solution| S1[Design shard boundaries<br/>to avoid cross-shard<br/>Use sagas if needed]
    P2 -->|Solution| S2[Choose shard key carefully<br/>Monitor distributions<br/>Celebrity problem]
    P3 -->|Solution| S3[Use consistent hashing<br/>Plan for growth<br/>Over-provision shards]
    P4 -->|Solution| S4[Denormalize data<br/>Application-level joins<br/>Accept limitations]
    
    style P1 fill:#FCE5EA
    style P2 fill:#FCE5EA
    style P3 fill:#FCE5EA
    style P4 fill:#FCE5EA
    style S1 fill:#DDF3EC
    style S2 fill:#DDF3EC
    style S3 fill:#DDF3EC
    style S4 fill:#DDF3EC
```

> 💡 **Interview Tip**: Bring up sharding after you've justified why a single database won't work. Then clearly state your shard key choice and explain the tradeoff (fast for X queries, slow for Y queries).

---

## Consistent Hashing

Consistent hashing solves a specific problem that comes up with **distributed caches and sharded databases**. When you use simple hash-based distribution (`hash(key) % N` to pick which server stores the data), adding or removing a server changes N. That means almost every key maps to a different server, so you'd have to move most of your data around.

### The Problem with Simple Hashing

```mermaid
graph TB
    subgraph "Simple Hashing: 3 Servers"
        K1[Key: user_123<br/>hash % 3 = 0]
        K2[Key: user_456<br/>hash % 3 = 1]
        K3[Key: user_789<br/>hash % 3 = 2]
    end
    
    K1 --> S1[Server 0]
    K2 --> S2[Server 1]
    K3 --> S3[Server 2]
    
    subgraph "Add Server: 4 Servers Total"
        K1B[Key: user_123<br/>hash % 4 = 1]
        K2B[Key: user_456<br/>hash % 4 = 0]
        K3B[Key: user_789<br/>hash % 4 = 1]
    end
    
    K1B --> S2B[Server 1 MOVED]
    K2B --> S1B[Server 0 MOVED]
    K3B --> S2C[Server 1 MOVED]
    
    S1 -.->|90% of data| PROBLEM[Must be moved!]
    S2 -.-> PROBLEM
    S3 -.-> PROBLEM
    
    style PROBLEM fill:#FCE5EA
```

### Consistent Hashing Solution

```mermaid
graph TB
    subgraph "Hash Ring"
        direction TB
        R[Virtual Ring<br/>0 to 2^32-1]
        
        S1[Server A<br/>Hash: 100]
        S2[Server B<br/>Hash: 500]
        S3[Server C<br/>Hash: 900]
        
        K1[Key 1<br/>Hash: 150]
        K2[Key 2<br/>Hash: 600]
        K3[Key 3<br/>Hash: 950]
    end
    
    K1 -->|Clockwise| S2
    K2 -->|Clockwise| S3
    K3 -->|Clockwise| S1
    
    subgraph "Add Server D"
        S4[Server D<br/>Hash: 300]
        NOTE[Only keys between<br/>100 and 300 move<br/>from Server B to D]
    end
    
    S2 -.->|Small portion| S4
    
    style S1 fill:#DDF3EC
    style S2 fill:#EAF5FD
    style S3 fill:#FFF6C9
    style S4 fill:#EDE8FA
```

### Virtual Nodes

```mermaid
graph LR
    subgraph "Without Virtual Nodes"
        S1[Server A: 1 position]
        S2[Server B: 1 position]
        S3[Server C: 1 position]
    end
    
    S1 & S2 & S3 -->|Problem| P1[Uneven distribution<br/>One server might get<br/>much more data]
    
    subgraph "With Virtual Nodes"
        V1[Server A: 100 positions]
        V2[Server B: 100 positions]
        V3[Server C: 100 positions]
    end
    
    V1 & V2 & V3 -->|Solution| P2[Even distribution<br/>Keys spread uniformly<br/>Better load balancing]
    
    style P1 fill:#FCE5EA
    style P2 fill:#DDF3EC
```

### Impact Comparison

```mermaid
graph TB
    subgraph "Data Movement Impact"
        SM[Simple Modulo Hashing]
        CH[Consistent Hashing]
    end
    
    SM -->|Add 1 server to 10| SM1[~90% of data moves]
    CH -->|Add 1 server to 10| CH1[~10% of data moves]
    
    SM -->|Remove 1 server| SM2[~90% of data moves]
    CH -->|Remove 1 server| CH2[~10% of data moves]
    
    style SM fill:#FCE5EA
    style SM1 fill:#FCE5EA
    style SM2 fill:#FCE5EA
    style CH fill:#DDF3EC
    style CH1 fill:#DDF3EC
    style CH2 fill:#DDF3EC
```

### Where It's Used

```mermaid
mindmap
  root((Consistent<br/>Hashing<br/>Usage))
    Distributed Caches
      Memcached
      Redis Cluster
      Dynamo-style systems
    Load Balancing
      Sticky sessions
      Request routing
      CDN routing
    Databases
      Cassandra
      DynamoDB
      Riak
    Message Queues
      Kafka partitions
      RabbitMQ routing
```

> 💡 **Interview Tip**: You rarely need to explain how consistent hashing works unless specifically asked. It's enough to say "we'll use consistent hashing to distribute data across cache nodes" when you're talking about a distributed cache or "we'll use consistent hashing for the shard key" when discussing database sharding.

---

## CAP Theorem

The CAP theorem comes up when you're designing distributed systems and need to make **tradeoffs about how your data behaves during failures**. It states you can only have two of three properties at once:

- **C**onsistency: All nodes see the same data
- **A**vailability: Every request gets a response  
- **P**artition tolerance: System works even when network connections fail between nodes

Since network partitions are unavoidable in distributed systems, you're really **choosing between consistency and availability**.

### CAP Theorem Visualization

```mermaid
graph TB
    subgraph "CAP Theorem Triangle"
        C[Consistency<br/>All nodes same data]
        A[Availability<br/>Always responds]
        P[Partition Tolerance<br/>Works during network split]
    end
    
    C --- A
    A --- P
    P --- C
    
    C -->|Choose| CP[CP Systems<br/>Consistent + Partition Tolerant<br/>Sacrifice Availability]
    A -->|Choose| AP[AP Systems<br/>Available + Partition Tolerant<br/>Sacrifice Consistency]
    P -->|Must have| REALITY[Network partitions<br/>will happen in<br/>distributed systems]
    
    CP -->|Examples| CPE[MongoDB<br/>HBase<br/>Redis Sentinel]
    AP -->|Examples| APE[Cassandra<br/>DynamoDB<br/>Couchbase]
    
    style C fill:#EAF5FD
    style A fill:#DDF3EC
    style P fill:#FFF6C9
    style CP fill:#EAF5FD
    style AP fill:#DDF3EC
```

### Consistency vs Availability Trade-off

```mermaid
sequenceDiagram
    participant C as Client
    participant N1 as Node 1
    participant N2 as Node 2
    
    rect rgb(255, 235, 238)
    Note over C,N2: Network Partition Occurs
    N1 -x N2: Network Split
    end
    
    rect rgb(225, 245, 255)
    Note over C,N2: CP System (Choose Consistency)
    C->>N1: Read request
    N1-->>C: ERROR - Cannot guarantee consistency
    Note over N1: Refuses to serve<br/>stale data
    end
    
    rect rgb(232, 245, 233)
    Note over C,N2: AP System (Choose Availability)
    C->>N1: Read request
    N1-->>C: Returns data (might be stale)
    Note over N1: Serves request even<br/>if data might be outdated
    end
```

### When to Choose Each

```mermaid
flowchart TD
    Start([System Design Decision])
    
    Start --> Q1{What happens if<br/>data is stale?}
    
    Q1 -->|Serious problems| Q2{What kind of problems?}
    Q1 -->|Users can tolerate it| AP[Choose AP<br/>Availability]
    
    Q2 -->|Money/financial| CP1[CP System<br/>Banking<br/>Payments]
    Q2 -->|Inventory/booking| CP2[CP System<br/>Ticket sales<br/>Stock levels]
    Q2 -->|Critical safety| CP3[CP System<br/>Healthcare<br/>Security]
    
    AP -->|Examples| APE[Social media feeds<br/>Recommendations<br/>Analytics dashboards<br/>Content feeds]
    
    style CP1 fill:#EAF5FD
    style CP2 fill:#EAF5FD
    style CP3 fill:#EAF5FD
    style AP fill:#DDF3EC
    style APE fill:#DDF3EC
```

### Mixed Consistency Models

```mermaid
graph TB
    subgraph "E-commerce System"
        PC[Product Catalog<br/>Eventually Consistent<br/>Stale descriptions OK]
        INV[Inventory Count<br/>Strongly Consistent<br/>Prevent overselling]
        ORD[Order Processing<br/>Strongly Consistent<br/>Critical transactions]
        REV[Reviews<br/>Eventually Consistent<br/>Delay acceptable]
    end
    
    PC -->|Strategy| PCS[AP: DynamoDB<br/>High availability<br/>Fast reads]
    INV -->|Strategy| INVS[CP: Postgres<br/>ACID transactions<br/>Accurate counts]
    ORD -->|Strategy| ORDS[CP: Postgres<br/>Strong consistency<br/>No data loss]
    REV -->|Strategy| REVS[AP: Cassandra<br/>High availability<br/>Eventually sync]
    
    style PCS fill:#DDF3EC
    style INVS fill:#EAF5FD
    style ORDS fill:#EAF5FD
    style REVS fill:#DDF3EC
```

> 💡 **Interview Tip**: For most systems, availability is the right default. Users can tolerate seeing slightly stale data (your Instagram feed being 2 seconds old), but they can't tolerate the app being down.

### Real-World Examples

```mermaid
graph LR
    subgraph "CP Systems - Consistency Priority"
        CP1[Banking Systems<br/>Account balances]
        CP2[Ticket Booking<br/>Seat availability]
        CP3[Inventory Management<br/>Stock counts]
    end
    
    subgraph "AP Systems - Availability Priority"
        AP1[Social Media<br/>Feeds and likes]
        AP2[Recommendation Engines<br/>Suggested content]
        AP3[Analytics Dashboards<br/>Metrics and stats]
    end
    
    CP1 & CP2 & CP3 -->|Why| REASON1[Stale data causes<br/>real business problems:<br/>fraud, double-booking,<br/>overselling]
    
    AP1 & AP2 & AP3 -->|Why| REASON2[Stale data acceptable:<br/>slight delays OK,<br/>downtime is worse]
    
    style CP1 fill:#EAF5FD
    style CP2 fill:#EAF5FD
    style CP3 fill:#EAF5FD
    style AP1 fill:#DDF3EC
    style AP2 fill:#DDF3EC
    style AP3 fill:#DDF3EC
```

---

## Numbers to Know

As discussed in the Delivery Framework, you don't need to do back-of-the-envelope calculations at the start of an interview. What matters is **doing them when you need to make a decision**. Should you shard the database? Can a single Redis instance handle the cache load? You can't answer these questions without rough numbers.

### Latency Numbers

```mermaid
graph TB
    subgraph "Latency Hierarchy"
        L1[L1 Cache: 0.5 ns]
        L2[L2 Cache: 7 ns]
        RAM[RAM: 100 ns]
        SSD[SSD Random Read: 16 μs]
        HDD[HDD Seek: 2 ms]
        NET_DC[Network within DC: 0.5 ms]
        NET_CROSS[Cross-continent: 150 ms]
    end
    
    L1 -->|16x slower| L2
    L2 -->|14x slower| RAM
    RAM -->|160x slower| SSD
    SSD -->|125x slower| HDD
    HDD -->|4x slower| NET_DC
    NET_DC -->|300x slower| NET_CROSS
    
    style L1 fill:#DDF3EC
    style RAM fill:#EAF5FD
    style SSD fill:#FFF6C9
    style NET_DC fill:#EDE8FA
    style NET_CROSS fill:#FCE5EA
```

### Key Performance Numbers

```mermaid
graph LR
    subgraph "System Capacities"
        direction TB
        C[Redis Cache<br/>~1ms latency<br/>100k+ ops/sec<br/>Up to 1TB memory]
        
        D[PostgreSQL<br/>50k transactions/sec<br/>5ms read latency<br/>64TB storage]
        
        A[App Server<br/>100k connections<br/>64-512GB RAM<br/>8-64 cores]
        
        M[Kafka<br/>1M msgs/sec/broker<br/>5ms latency<br/>50TB storage]
    end
    
    C -->|When to scale| CS[Hit rate < 80%<br/>Latency > 1ms<br/>Memory > 80%]
    D -->|When to scale| DS[Writes > 10k TPS<br/>Latency > 5ms<br/>Need geo distribution]
    A -->|When to scale| AS[CPU > 70%<br/>Connections near 100k<br/>Memory > 80%]
    M -->|When to scale| MS[Throughput near 800k<br/>Consumer lag growing<br/>Partitions > 200k]
    
    style C fill:#DDF3EC
    style D fill:#EAF5FD
    style A fill:#FFF6C9
    style M fill:#EDE8FA
```

### Capacity Planning Example

```mermaid
flowchart TD
    Start([System Requirements])
    
    Start --> R[50,000 requests/second]
    
    R --> Q1{What can one<br/>server handle?}
    
    Q1 --> S1[Single server:<br/>~5,000 req/sec]
    
    S1 --> CALC[50,000 ÷ 5,000<br/>= 10 servers needed]
    
    CALC --> HEAD[+ Add headroom<br/>for traffic spikes<br/>and failures]
    
    HEAD --> FINAL[Deploy 15 servers<br/>50% headroom]
    
    FINAL --> NOTE[Monitor:<br/>- CPU usage<br/>- Memory usage<br/>- Request latency<br/>- Error rates]
    
    style FINAL fill:#DDF3EC
```

### Storage Calculations

```mermaid
graph TB
    subgraph "Storage Math Example"
        U[100M users]
        P[Each user: 10 posts/year]
        S[Each post: 1KB data]
    end
    
    U --> CALC1[100M users × 10 posts<br/>= 1B posts/year]
    CALC1 --> CALC2[1B posts × 1KB<br/>= 1TB/year]
    CALC2 --> CALC3[Over 5 years<br/>= 5TB total]
    
    CALC3 --> DEC{Sharding needed?}
    
    DEC -->|No| SINGLE[Single Postgres<br/>handles few TB easily]
    DEC -->|Yes if| SHARD[- Growing to 50TB+<br/>- High write throughput<br/>- Geographic distribution]
    
    style SINGLE fill:#DDF3EC
    style SHARD fill:#FFF6C9
```

### When Numbers Matter

```mermaid
mindmap
  root((Use Numbers<br/>When Deciding))
    Database Scaling
      Single DB sufficient?
      Need read replicas?
      Need sharding?
      Storage limits
    Cache Sizing
      Memory requirements
      Hit rate expectations
      Eviction policies
    Server Capacity
      How many servers?
      CPU/Memory specs
      Geographic distribution
    Network Bandwidth
      Data transfer volume
      CDN requirements
      Regional deployment
```

### Quick Reference Table

| Component | Capacity | When to Scale |
|-----------|----------|---------------|
| **Redis Cache** | ~1ms latency<br/>100k+ ops/sec<br/>Up to 1TB memory | Hit rate < 80%<br/>Latency > 1ms<br/>Memory > 80% |
| **PostgreSQL** | 50k transactions/sec<br/>5ms read latency<br/>64TB storage | Writes > 10k TPS<br/>Latency > 5ms<br/>Geographic needs |
| **App Servers** | 100k connections<br/>64-512GB RAM<br/>8-64 cores | CPU > 70%<br/>Connections near limit<br/>Memory > 80% |
| **Kafka** | 1M msgs/sec/broker<br/>5ms latency<br/>50TB storage | Throughput near 800k<br/>Growing consumer lag<br/>Partitions > 200k |

### Production-Accurate Latency Numbers

These are real-world ranges, not theoretical minimums:

| Operation | Best Case | Typical Production | Notes |
|-----------|-----------|-------------------|-------|
| In-process cache (L1) | 0.01ms | 0.01ms | HashMap lookup |
| Redis GET (same AZ) | 0.3ms | 1-2ms | +network overhead |
| Redis GET (cross-region) | 50ms | 80-150ms | Speed of light |
| PostgreSQL indexed read | 1ms | 5-15ms | Buffer pool hit |
| PostgreSQL cold read | 5ms | 20-50ms | Disk access |
| PostgreSQL full table scan | 50ms | 100ms-10s | Depends on table size |
| Elasticsearch query | 5ms | 10-100ms | Depends on cluster size |
| S3 GET | 10ms | 30-100ms | Object size matters |
| CDN edge hit | 1ms | 5-20ms | Geographic proximity |
| Cross-AZ network call | 0.5ms | 1-3ms | Same region, diff AZ |
| Cross-region network call | 70ms | 80-200ms | Speed of light + routing |

### Real Traffic Numbers for Context

Use these when sizing your system design:

| Service | Scale | Key Numbers |
|---------|-------|-------------|
| **Instagram** | 2B users | 100M photos/day, 500M stories/day |
| **Twitter/X** | 400M users | 500M tweets/day, 300K QPS reads |
| **Netflix** | 300M users | 15% of global internet bandwidth |
| **Uber** | 130M users | 25M trips/day, 14M geo updates/sec at peak |
| **WhatsApp** | 2B users | 100B messages/day, 2M connections/server |
| **YouTube** | 2.5B users | 500 hours of video uploaded/minute |
| **Shopify** | 2M merchants | 10K checkouts/min at Black Friday peak |

> 💡 **Interview Tip**: Do your capacity calculations in context when you need them. If your interviewer asks "how many servers do we need," that's when you pull out the numbers. Walk through it: "We're expecting 50K requests per second, each server can handle maybe 5K requests, so we need around 10 servers plus some headroom."

---

## Summary

```mermaid
graph TB
    subgraph "Core Concepts Foundation"
        NET[Networking<br/>HTTP, WebSockets<br/>Load Balancers]
        API[API Design<br/>REST, GraphQL<br/>gRPC]
        DATA[Data Modeling<br/>SQL vs NoSQL<br/>Normalization]
        IDX[Indexing<br/>B-tree, Hash<br/>Full-text]
    end
    
    subgraph "Scaling Patterns"
        CACHE[Caching<br/>Redis<br/>CDN]
        SHARD[Sharding<br/>Partition Keys<br/>Distribution]
        HASH[Consistent Hashing<br/>Ring<br/>Virtual Nodes]
    end
    
    subgraph "Distributed Systems"
        CAP[CAP Theorem<br/>Consistency<br/>Availability]
        NUM[Numbers<br/>Capacity Planning<br/>Performance]
    end
    
    NET & API --> APP[Application Layer]
    DATA & IDX --> STORAGE[Storage Layer]
    CACHE & SHARD & HASH --> SCALE[Scale Layer]
    CAP & NUM --> DIST[Distribution Layer]
    
    APP --> SYSTEM[Complete System Design]
    STORAGE --> SYSTEM
    SCALE --> SYSTEM
    DIST --> SYSTEM
    
    style NET fill:#DDF3EC
    style API fill:#DDF3EC
    style DATA fill:#EAF5FD
    style IDX fill:#EAF5FD
    style CACHE fill:#FFF6C9
    style SHARD fill:#FFF6C9
    style HASH fill:#FFF6C9
    style CAP fill:#EDE8FA
    style NUM fill:#EDE8FA
    style SYSTEM fill:#FCE5EA
```

### Key Takeaways

1. **Start Simple**: Default to HTTP/REST, single database, straightforward patterns
2. **Scale When Needed**: Add complexity (caching, sharding, etc.) only when justified by numbers
3. **Know the Trade-offs**: Every decision has costs - understand and articulate them
4. **Think in Layers**: Separate concerns - networking, API, data, caching, distribution
5. **Use Numbers**: Back up scaling decisions with capacity calculations
6. **Consistency Matters**: Choose the right consistency model for your use case
7. **Index Strategically**: Add indexes based on query patterns, not blindly
8. **Cache Wisely**: Only cache frequently-read, rarely-changed data

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What does a database index do, and what does it cost?</summary>

An index is a separate, sorted structure that lets the database jump to matching rows instead of scanning the whole table. Without one, finding a user by email among 10 million rows means checking every row. A **B-tree**, the default in PostgreSQL, handles equality, ranges and sorted results. A **hash** index handles equality only. The cost is that every insert, update and delete must also update each index, plus the extra storage, so add indexes on the columns your frequent queries filter on (email for login, `user_id` on orders) and drop ones nothing uses.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is the difference between sharding and replication?</summary>

**Replication** keeps full copies of the same data on several nodes. It scales reads and survives a node failure, but every node still holds all the data and every write must reach every copy. **Sharding** splits the data so each node holds only a subset, for example users split by `user_id` across 4 databases. It scales storage and write throughput, but queries and transactions that span shards get hard. Real systems use both: each shard is itself replicated, as each Redis Cluster primary owns some slots and has its own replicas.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Explain the CAP theorem. Why is it really a choice between C and A?</summary>

The three properties are **Consistency** (every read sees the latest write, formally linearizability), **Availability** (every request to a working node gets a non-error response) and **Partition tolerance** (the system keeps working when the network between nodes drops or delays messages). Networks do fail, so partition tolerance is not optional. During a partition you choose: a **CP** system returns an error rather than risk stale data, and an **AP** system answers with possibly stale data. Note that the C in CAP is not the C in ACID.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What is the difference between strong and eventual consistency? Give an example.</summary>

With **strong consistency**, a read always reflects every write that completed before it. With **eventual consistency**, a read may return older data for a while, but replicas converge if writes stop. For example, a user updates their profile and the next page load reads from a lagging replica, so the old name appears for a moment. DynamoDB makes this a per-read choice: reads are eventually consistent by default, and `ConsistentRead=true` gives a strongly consistent read at twice the cost. Use strong reads where stale data causes real harm, such as stock counts.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · Why use consistent hashing for a cache cluster instead of <code>hash % N</code>?</summary>

With `% N`, adding or removing one server changes the mapping of almost every key, about 90% when going from 10 servers to 11, so the cache effectively goes cold and the database takes the load. With a **hash ring** (0 to 2^32, keys go clockwise to the next server), only about 1/11 of keys, roughly 9%, move. **Virtual nodes** (many positions per server, for example 100) keep the load even. In an interview a one-line mention is usually enough unless the interviewer asks how it works.

</details>

### 🔌 APIs, Data Modeling and Indexing

<details>
<summary><strong>Q6 · Mid</strong> · How do you choose between REST, GraphQL and gRPC?</summary>

**REST** is the default (it fits roughly 90% of interviews): well understood and works everywhere. Pick **GraphQL** when several client types, such as a mobile app and a web dashboard, need different fields and over-fetching or under-fetching is a pain. Pick **gRPC** for internal service-to-service calls where performance matters. It is binary over HTTP/2 and has limited browser support, so avoid it for public APIs. Do not spend long here. Sketch 4-5 endpoints in a couple of minutes and move on.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · Normalized or denormalized schema: which do you start with?</summary>

Start **normalized** in a relational model: no duplication, one source of truth and easy updates, at the price of joins and slower reads. Then denormalize specific hot paths only if you find a read-performance problem. Denormalizing gives fast reads with no joins, but data is duplicated, updates get complex and copies can become inconsistent. Do not propose denormalization up front without a clear reason.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · In DynamoDB you need "posts by user" and also "posts by hashtag". How do you model it?</summary>

You design NoSQL around known queries. For "posts by user", use partition key `userId` and sort key `timestamp`, which gives a fast single-partition lookup but slow hashtag queries. For hashtags, partition by `hashtag` with a timestamp sort key, and watch for a viral hashtag becoming a hot partition. With several access patterns, add a **Global Secondary Index** or keep multiple tables. Reads from a GSI are always eventually consistent, so a just-written post may not show under its hashtag for a moment. The catch is that you must know your queries up front, and each extra copy of the data costs writes.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Relational or NoSQL for an orders system versus a high-write activity feed? Defend the split.</summary>

**Relational** (PostgreSQL, MySQL) suits orders, accounts and financial data: structured relationships, joins and ACID transactions with strong consistency. **NoSQL** (DynamoDB, MongoDB) suits rapidly changing data, high write throughput and massive scale, with a flexible schema and horizontal scaling, but no complex joins and usually eventual consistency. A mixed answer is fine, and common for an e-commerce system. The trade-off for NoSQL is that you must design around your queries up front.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · There is a B-tree index on <code>email</code>, but <code>WHERE email LIKE '%@gmail.com'</code> still scans the table. Why?</summary>

A B-tree is sorted from the first character, so it can only narrow a pattern **anchored at the start**, such as `LIKE 'alice%'`. A leading wildcard could match anywhere in the sort order, so the planner falls back to a scan. Fixes: store the domain in its own indexed column, index the reversed string and search for a reversed prefix, or use a text-search index built for substring matching. In PostgreSQL, even prefix `LIKE` needs a special operator class when the database does not use the C locale.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · Offset or cursor pagination for an infinite-scroll feed?</summary>

Use a **cursor**. Offset pagination (`LIMIT 20 OFFSET 10000`) makes the database walk past every skipped row, so deep pages get slower, and when new items are inserted the pages shift and users see duplicates or miss items. A cursor encodes the last item seen (for example its timestamp and ID), and the next query asks for items after it, which an index serves directly. The trade-off is that cursors cannot jump to page 50. Offset is fine for small admin tables where page numbers matter.

</details>

### ⚡ Caching and Sharding

<details>
<summary><strong>Q12 · Senior</strong> · Walk me through cache-aside and say what the speedup is.</summary>

Read: check Redis, on a hit return it, on a miss query the database, store the result with a TTL, then return it. Write: update the database, then delete the cache key. A Redis hit is about 0.5-1ms including the network. A simple indexed read is roughly 1-5ms, so the big latency win is on expensive queries (joins and aggregations of tens of milliseconds or more), and the other win is taking read load off the database. The risks are stale data between the write and the delete or expiry, and a stampede when a hot key expires. Mention the TTL as a backstop for staleness.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · What makes caching go wrong, and what should you not cache?</summary>

Three challenges: **invalidation** (keeping data fresh, with immediate invalidation, short TTLs or write-through), **stampede and cache failure** (in-process fallback, circuit breakers, request coalescing) and **choosing what to cache** (profile first, cache hot paths). Do not cache everything. Cache data that is read often and rarely changes. If it changes on every request, a cache only adds latency and complexity. The trade-off is hit rate against memory cost.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · When should you shard? What do candidates get wrong?</summary>

Consider sharding when you hit a limit: storage beyond a few TB, writes sustained above roughly 10K TPS (the point to start checking, not a hard limit), or reads that replicas can no longer absorb. The biggest mistake is **sharding too early**. A well-tuned single database with read replicas goes much further than most candidates think, so first optimize queries, add indexes, add replicas and add caching. Sharding adds cost: cross-shard queries and transactions get hard and resharding is painful. Justify why one database will not work before you shard.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · How do you choose a shard key? Compare user_id, region, tenant_id and timestamp.</summary>

Start from the most common query. **user_id**: fast user-scoped queries but slow global queries (Instagram style). **region**: low latency per region but cross-region queries are complex. **tenant_id**: ideal for B2B SaaS such as Slack but tenant sizes are uneven, so one huge tenant makes a hot shard. **timestamp**: good for time-based access but all current writes hit the newest shard, a hot spot. State the key and say which queries get fast and which get slow. That trade-off is what the interviewer is listening for.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · Name the problems sharding creates and how you would handle each.</summary>

**Cross-shard transactions** are nearly impossible: draw shard boundaries so a transaction stays in one shard, and use sagas if you cannot. **Hot spots** from uneven distribution: choose the key carefully, monitor the distribution and watch for the celebrity problem. **Resharding** moves massive amounts of data: use consistent hashing or a fixed number of logical partitions, plan for growth and over-provision shards. **Cross-shard joins**: denormalize, join in the application and accept the limits. The recurring theme is that sharding trades query flexibility for scale.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · A multi-tenant SaaS needs sharding. Hash, range or directory-based?</summary>

**Hash-based** spreads keys evenly and fits most systems, but a range scan then touches every shard, and one very busy key still makes a hot shard. **Range-based** (for example CompanyA on shard 1, CompanyB on shard 2) gives natural partitions and suits geographic or tenant splits, at the risk of hot spots. **Directory-based** uses a lookup table from key to shard, which is flexible (you can move a big tenant), but adds an extra dependency that every request must consult and that must stay available. For a SaaS with very uneven tenants, shard by `tenant_id` so each tenant's data stays together, and use a directory so a whale tenant can be moved to its own shard. Plain hashing is the default otherwise.

</details>

### 🌐 Distributed Systems and Numbers

<details>
<summary><strong>Q18 · Senior</strong> · For an e-commerce system, which parts would you make consistent and which available?</summary>

Mix models per component. **Product catalog** and **reviews** can be eventually consistent (AP), since stale descriptions or a delayed review do no harm, so a store like DynamoDB or Cassandra fits. **Inventory** and **order processing** should be strongly consistent (CP, for example Postgres with ACID transactions) to prevent overselling and lost orders. The rule of thumb is to ask "what happens if the data is stale?". Money, bookings and stock mean CP. Feeds and analytics mean AP, where being down is worse than being slightly stale.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · MongoDB is often labeled CP, and Cassandra and DynamoDB AP. How far can you trust those labels?</summary>

Treat them as simplified starting points. CAP only describes behavior **during a partition**, and many databases are tunable. Cassandra lets you pick a consistency level per request, and DynamoDB offers strongly consistent reads as an option, so one system can lean either way depending on configuration. Some setups fit neither label: a single-leader database with asynchronous followers is not CAP-available (a partitioned client cannot write) and not linearizable if you read from followers. Redis with Sentinel likewise can lose acknowledged writes on failover. So state the behavior you need ("reads of inventory must be strongly consistent") and then name how the chosen database provides it, rather than reciting a label.

</details>

<details>
<summary><strong>Q20 · Staff</strong> · CAP only covers partitions. What trade-off do you make when the network is healthy?</summary>

**Latency against consistency**, a framing often called PACELC. To keep replicas in two regions strongly consistent, every write must wait for a cross-region round trip, which costs 80-200ms. Asynchronous replication acknowledges the write locally and ships it later, so writes stay fast but remote replicas lag and a failover can lose recent writes. Multi-region systems often choose asynchronous replication for this latency reason, not only to survive partitions. Say which data needs the synchronous path, such as payments, and which can lag.

</details>

<details>
<summary><strong>Q21 · Mid</strong> · You expect 50,000 requests per second and one server handles about 5,000. How many servers?</summary>

50,000 ÷ 5,000 gives 10 servers at exactly full load. That leaves no room, so add headroom for spikes and failures: deploying 15 servers gives 50% headroom. Then monitor CPU, memory, latency and error rates. Do this math when a decision depends on it, such as an interviewer asking "how many servers do we need", not at the start.

</details>

<details>
<summary><strong>Q22 · Staff</strong> · 100M users post 10 times a year at 1KB each. Do you shard?</summary>

That is 1B posts a year, so about 1TB a year and about 5TB over 5 years. A single Postgres handles a few TB easily, so storage alone does not force sharding yet, though 5TB is near the edge. Shard if you expect to grow to 50TB or more, have high write throughput, or need geographic distribution. Otherwise first use replicas, indexes and caching. Answer with the numbers, then say what would change your mind.

</details>

<details>
<summary><strong>Q23 · Senior</strong> · Using the latency numbers, why does a cache help, and why does geography matter?</summary>

An in-process hit is about 0.01ms, and a Redis GET in the same zone is around 1ms including the network hop. A database read costs a few milliseconds when it is indexed and in memory, and 20-50ms when it has to go to disk. So a remote cache saves several to tens of times per read, and an in-process cache far more. A cross-region network call costs 80-200ms, and the speed of light cannot be optimized away. So serve data from the user's region (replicas, CDN, regional cache) rather than just adding a faster cache in the wrong place.

</details>

### 🪤 Spot the Mistake

Each claim below is common in system design explainers, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "Redis Cluster and Kafka both use consistent hashing."</summary>

Neither uses a hash ring. Redis Cluster maps each key to one of 16,384 fixed slots with `CRC16(key) mod 16384`, and moves whole slots between nodes. Kafka's default partitioner takes `murmur2(key)` modulo the partition count, which is plain modulo hashing, so adding partitions remaps keys. Memcached clients, Cassandra and Dynamo are the classic ring users.

</details>

<details>
<summary><strong>M2</strong> · "CAP means you pick any two of consistency, availability and partition tolerance."</summary>

Partition tolerance is not a choice, because networks do drop and delay messages. The real choice is what to give up **while a partition lasts**: consistency or availability. The terms are also narrow. C means linearizability, not ACID consistency, and many real systems, such as single-leader databases with asynchronous followers, are neither CP nor AP.

</details>

<details>
<summary><strong>M3</strong> · "Hash-based sharding avoids hot spots."</summary>

Hashing spreads **keys** evenly, not **traffic**. A celebrity's account or a viral hashtag is one key, so it lands on one shard however good the hash is. You still need key design (for example a suffix to split a hot key's writes), caching or replication for hot reads. Plain `hash % N` also makes resharding move most of the data.

</details>

<details>
<summary><strong>M4</strong> · "Adding a cache makes reads 20-50x faster."</summary>

That holds only against slow queries. An indexed read that hits the database's buffer pool can take about 1ms, close to a Redis GET at about 0.3-2ms once you count the network. The large gains come from expensive queries, cold reads from disk (20-50ms), and taking load off the database. So justify a cache by what it replaces, not by a fixed multiplier.

</details>

### 📖 Sources

- PostgreSQL, [Indexes: Introduction](https://www.postgresql.org/docs/current/indexes-intro.html) and [Index Types](https://www.postgresql.org/docs/current/indexes-types.html). Cover why indexes avoid full scans, their write overhead, B-tree vs hash, and anchored `LIKE` patterns.
- Martin Kleppmann, [Please stop calling databases CP or AP](https://martin.kleppmann.com/2015/05/11/please-stop-calling-databases-cp-or-ap.html). Covers the narrow CAP definitions, linearizability, single-leader systems that are neither CP nor AP, and latency as the real reason for asynchronous replication.
- AWS, [DynamoDB read consistency](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.ReadConsistency.html) and [partition key design](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-design.html). Cover eventual vs strong reads, GSI consistency and designing for even traffic across keys.
- Redis, [Redis Cluster specification](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/). Covers the 16,384 hash slots and per-primary replicas.
- Apache Kafka, [BuiltInPartitioner source](https://raw.githubusercontent.com/apache/kafka/trunk/clients/src/main/java/org/apache/kafka/clients/producer/internals/BuiltInPartitioner.java). Shows the default keyed partitioner, `murmur2(key) % numPartitions`.

---

## Additional Resources

- [Networking Essentials Deep Dive](https://www.hellointerview.com/learn/system-design/core-concepts/networking-essentials)
- [API Design Guide](https://www.hellointerview.com/learn/system-design/core-concepts/api-design)
- [Data Modeling Patterns](https://www.hellointerview.com/learn/system-design/core-concepts/data-modeling)
- [Database Indexing Strategies](https://www.hellointerview.com/learn/system-design/core-concepts/db-indexing)
- [Caching Patterns](https://www.hellointerview.com/learn/system-design/core-concepts/caching)
- [Sharding Techniques](https://www.hellointerview.com/learn/system-design/core-concepts/sharding)
- [Consistent Hashing Explained](https://www.hellointerview.com/learn/system-design/core-concepts/consistent-hashing)
- [CAP Theorem in Practice](https://www.hellointerview.com/learn/system-design/core-concepts/cap-theorem)
- [Performance Numbers Reference](https://www.hellointerview.com/learn/system-design/core-concepts/numbers-to-know)
