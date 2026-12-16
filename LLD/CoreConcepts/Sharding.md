# 🔀 Sharding

> **Core Concept**: Sharding is horizontal partitioning across multiple machines. When a single database can't handle your scale, you split data across multiple independent databases to increase storage capacity and throughput.

## 📋 Table of Contents
- [Overview](#overview)
- [Partitioning vs Sharding](#partitioning-vs-sharding)
- [How to Shard Your Data](#how-to-shard-your-data)
- [Sharding Strategies](#sharding-strategies)
- [Challenges of Sharding](#challenges-of-sharding)
- [Sharding in Modern Databases](#sharding-in-modern-databases)
- [Interview Strategy](#interview-strategy)
- [Conclusion](#conclusion)

---

## 🎯 Overview

### The Scaling Problem

```mermaid
graph TB
    START[Growing Application]
    
    START --> PROB1[💾 Storage Limit<br/>Single DB maxes at 256TB]
    START --> PROB2[⚡ Write Bottleneck<br/>Too many writes/sec]
    START --> PROB3[🔍 Query Slowdown<br/>Large table scans]
    START --> PROB4[💰 Vertical Scaling Limit<br/>Can't upgrade further]
    
    PROB1 --> SOLUTION[Sharding]
    PROB2 --> SOLUTION
    PROB3 --> SOLUTION
    PROB4 --> SOLUTION
    
    style PROB1 fill:#FCE5EA
    style PROB2 fill:#FCE5EA
    style PROB3 fill:#FCE5EA
    style PROB4 fill:#FCE5EA
    style SOLUTION fill:#DDF3EC
```

### Evolution of Database Scaling

```mermaid
graph LR
    SINGLE[Single Database<br/>Small Scale]
    VERTICAL[Vertical Scaling<br/>Bigger Machine]
    REPLICAS[Read Replicas<br/>Scale Reads]
    SHARD[Sharding<br/>Scale Writes & Storage]
    
    SINGLE -->|Upgrade CPU/RAM| VERTICAL
    VERTICAL -->|Add replicas| REPLICAS
    REPLICAS -->|Split data| SHARD
    
    style SINGLE fill:#FFF6C9
    style VERTICAL fill:#FFF6C9
    style REPLICAS fill:#FFF6C9
    style SHARD fill:#DDF3EC
```

---

## 🧒 Layman's Explanation

Imagine a phone book (the **database**) so heavy you can't lift it. So you split it by first letter into four thin volumes: A to F, G to M, N to S, T to Z. Each volume is a **shard**. To find someone, a receptionist first decides which volume to grab, and that receptionist is the **routing layer**. The trap is that splitting the book evenly does not split the work evenly: if most lookups are for "Smith", the N to S volume is swamped while the others sit idle. That is a **hot shard**, and it is why the choice of split rule (the **shard key**) matters so much.

```mermaid
flowchart LR
    Q["Caller<br/>(client query)"] --> R["Receptionist picks a volume<br/>(routing layer)"]
    R -->|"A to F"| V1["Volume 1<br/>(shard 1)"]
    R -->|"G to M"| V2["Volume 2<br/>(shard 2)"]
    R -->|"N to S"| V3["Volume 3<br/>(shard 3, swamped by Smith)"]
    R -->|"T to Z"| V4["Volume 4<br/>(shard 4)"]

    style Q fill:#FFFFFF
    style R fill:#EAF5FD
    style V1 fill:#DDF3EC
    style V2 fill:#DDF3EC
    style V3 fill:#FCE5EA
    style V4 fill:#DDF3EC
```

---

## 📊 Partitioning vs Sharding

### Partitioning (Single Machine)

> **Definition**: Splitting a large table into smaller pieces within a single database instance

```mermaid
graph TB
    subgraph "Single Database Server"
        TABLE[Orders Table<br/>500M rows, 2TB]
        
        TABLE --> P1[Partition 1<br/>2020 Orders]
        TABLE --> P2[Partition 2<br/>2021 Orders]
        TABLE --> P3[Partition 3<br/>2022 Orders]
        TABLE --> P4[Partition 4<br/>2023 Orders]
    end
    
    QUERY[Query: Orders from 2023]
    QUERY -->|Only scans| P4
    
    style TABLE fill:#EAF5FD
    style P4 fill:#DDF3EC
```

#### Horizontal Partitioning

**Split rows**: Same columns, fewer rows per partition

```mermaid
graph LR
    FULL[Full Table<br/>All Years]
    
    FULL --> H1[Partition 1<br/>2020 rows]
    FULL --> H2[Partition 2<br/>2021 rows]
    FULL --> H3[Partition 3<br/>2022 rows]
    
    NOTE[Same columns<br/>Different rows]
    
    style FULL fill:#EAF5FD
    style H1 fill:#DDF3EC
    style H2 fill:#DDF3EC
    style H3 fill:#DDF3EC
```

#### Vertical Partitioning

**Split columns**: Same rows, fewer columns per partition

```mermaid
graph LR
    FULL[Full Table<br/>All Columns]
    
    FULL --> V1[Partition 1<br/>id, email, name]
    FULL --> V2[Partition 2<br/>id, bio, preferences]
    
    NOTE[Same rows<br/>Different columns]
    
    style FULL fill:#EAF5FD
    style V1 fill:#DDF3EC
    style V2 fill:#DDF3EC
```

**Benefits**:
- ✅ Faster queries (scan less data)
- ✅ Easier maintenance (smaller indexes)
- ✅ Better performance (parallel operations)

**Limitation**: Still on one machine - doesn't solve storage/throughput limits

---

### Sharding (Multiple Machines)

> **Definition**: Horizontal partitioning across multiple independent database servers

```mermaid
graph TB
    APP[Application Layer]
    ROUTER[Shard Router]
    
    APP --> ROUTER
    
    ROUTER --> S1[(Shard 1<br/>Orders 1-1M<br/>Independent DB)]
    ROUTER --> S2[(Shard 2<br/>Orders 1M-2M<br/>Independent DB)]
    ROUTER --> S3[(Shard 3<br/>Orders 2M-3M<br/>Independent DB)]
    ROUTER --> S4[(Shard 4<br/>Orders 3M+<br/>Independent DB)]
    
    NOTE[Each shard = separate<br/>CPU, Memory, Storage]
    
    style ROUTER fill:#EAF5FD
    style S1 fill:#DDF3EC
    style S2 fill:#DDF3EC
    style S3 fill:#DDF3EC
    style S4 fill:#DDF3EC
```

**Key Difference**:

| Aspect | Partitioning | Sharding |
|--------|--------------|----------|
| **Location** | Single machine | Multiple machines |
| **Independence** | Logical split | Physical split |
| **Scalability** | Limited by one machine | Scales horizontally |
| **Complexity** | Low | High |
| **Storage** | One pool | Multiple pools |
| **Throughput** | One machine's limit | Multiplied across shards |

---

## 🔑 How to Shard Your Data

### Choosing Your Shard Key

> **Critical Decision**: The shard key determines data distribution and query patterns

```mermaid
flowchart TB
    START[Choose Shard Key]
    
    START --> Q1{High<br/>Cardinality?}
    Q1 -->|No| BAD1[❌ Bad Choice<br/>Boolean, status fields]
    Q1 -->|Yes| Q2{Even<br/>Distribution?}
    
    Q2 -->|No| BAD2[❌ Bad Choice<br/>Country with 90% in US]
    Q2 -->|Yes| Q3{Aligns with<br/>Queries?}
    
    Q3 -->|No| BAD3[❌ Bad Choice<br/>Many cross-shard queries]
    Q3 -->|Yes| GOOD[✅ Good Shard Key!]
    
    style BAD1 fill:#FCE5EA
    style BAD2 fill:#FCE5EA
    style BAD3 fill:#FCE5EA
    style GOOD fill:#DDF3EC
```

#### Characteristics of Good Shard Keys

```mermaid
mindmap
    root((Good Shard Key))
        High Cardinality
            Millions of unique values
            user_id ✅
            order_id ✅
            boolean ❌
        Even Distribution
            No data skew
            Values spread evenly
            Avoid geographic bias
        Query Alignment
            Most queries hit 1 shard
            Avoid cross-shard queries
            Match access patterns
        Growth Friendly
            Scales with system
            No hotspots
            Predictable distribution
```

#### Good Shard Key Examples

**🟢 user_id for User-Centric App**:
```mermaid
graph LR
    KEY[user_id as Shard Key]
    
    KEY --> C1[✅ High Cardinality<br/>Millions of users]
    KEY --> C2[✅ Even Distribution<br/>Users spread naturally]
    KEY --> C3[✅ Query Alignment<br/>Get user profile<br/>Get user orders<br/>All hit 1 shard]
    
    style KEY fill:#DDF3EC
    style C1 fill:#DDF3EC
    style C2 fill:#DDF3EC
    style C3 fill:#DDF3EC
```

**🟢 order_id for E-commerce**:
```mermaid
graph LR
    KEY[order_id as Shard Key]
    
    KEY --> C1[✅ High Cardinality<br/>Millions of orders]
    KEY --> C2[✅ Even Distribution<br/>Orders over time]
    KEY --> C3[✅ Query Alignment<br/>Get order details<br/>Update order status<br/>All scoped to 1 order]
    
    style KEY fill:#DDF3EC
    style C1 fill:#DDF3EC
    style C2 fill:#DDF3EC
    style C3 fill:#DDF3EC
```

#### Bad Shard Key Examples

**🔴 is_premium (Boolean)**:
```mermaid
graph TB
    KEY[is_premium as Shard Key]
    
    KEY --> S1[Shard 1: Premium Users<br/>10% of users]
    KEY --> S2[Shard 2: Free Users<br/>90% of users]
    
    NOTE[❌ Only 2 shards possible<br/>❌ Massive imbalance<br/>❌ Defeats purpose]
    
    style KEY fill:#FCE5EA
    style S1 fill:#FFF6C9
    style S2 fill:#FCE5EA
```

**🔴 created_at for Growing Table**:
```mermaid
sequenceDiagram
    participant App
    participant S1 as Shard 1 (2020)
    participant S2 as Shard 2 (2021)
    participant S3 as Shard 3 (2022)
    participant S4 as Shard 4 (2023)
    
    Note over App,S4: All new writes go to latest shard
    
    App->>S4: INSERT new order
    App->>S4: INSERT new order
    App->>S4: INSERT new order
    
    Note over S1,S3: Old shards sit idle
    Note over S4: 🔥 Hotspot!
```

---

## 🎯 Sharding Strategies

```mermaid
mindmap
    root((Sharding Strategies))
        Range-Based
            Continuous ranges
            Simple logic
            Good for range scans
            Risk of hotspots
        Hash-Based
            Hash function
            Even distribution
            DEFAULT CHOICE
            Resharding complexity
        Directory-Based
            Lookup table
            Maximum flexibility
            Extra lookup cost
            Single point of failure
```

---

### 1️⃣ Range-Based Sharding

> **Concept**: Group records by continuous ranges of values

```mermaid
graph TB
    ROUTER[Shard Router]
    
    QUERY[user_id = 750000]
    
    QUERY --> ROUTER
    
    ROUTER --> S1[(Shard 1<br/>Users 1 - 1M)]
    ROUTER --> S2[(Shard 2<br/>Users 1M - 2M)]
    ROUTER --> S3[(Shard 3<br/>Users 2M - 3M)]
    ROUTER --> S4[(Shard 4<br/>Users 3M+)]
    
    ROUTER -.->|Routes to| S1
    
    style ROUTER fill:#EAF5FD
    style S1 fill:#DDF3EC
    style S2 fill:#FFF6C9
    style S3 fill:#FFF6C9
    style S4 fill:#FFF6C9
```

#### How It Works

```
Shard 1 → User IDs 1 – 1M
Shard 2 → User IDs 1M – 2M  
Shard 3 → User IDs 2M – 3M
Shard 4 → User IDs 3M+
```

**Routing Logic**:
```python
def get_shard(user_id):
    if user_id <= 1_000_000:
        return "shard_1"
    elif user_id <= 2_000_000:
        return "shard_2"
    elif user_id <= 3_000_000:
        return "shard_3"
    else:
        return "shard_4"
```

#### Range Scan Example

```mermaid
sequenceDiagram
    participant App
    participant Router
    participant S2 as Shard 2 (1M-2M)
    
    App->>Router: Get users 500K - 600K
    Note over Router: All in range 1-1M<br/>Routes to Shard 1
    Router->>S2: Query range
    S2-->>Router: Results
    Router-->>App: Users 500K-600K
    
    Note over App,S2: ✅ Only 1 shard queried!
```

#### The Hotspot Problem

```mermaid
graph TB
    subgraph "Time-Based Range Sharding"
        S1[Shard 1: 2020<br/>❄️ Mostly idle]
        S2[Shard 2: 2021<br/>❄️ Mostly idle]
        S3[Shard 3: 2022<br/>❄️ Mostly idle]
        S4[Shard 4: 2023<br/>🔥 ALL new writes!]
    end
    
    WRITES[New Orders]
    WRITES -->|100%| S4
    
    style S1 fill:#EAF5FD
    style S2 fill:#EAF5FD
    style S3 fill:#EAF5FD
    style S4 fill:#FCE5EA
```

✅ **Pros**:
- Simple logic
- Efficient range queries
- Easy to understand

❌ **Cons**:
- Uneven distribution (hotspots)
- New writes hit latest shard
- Requires careful range planning

**When to Use**: Multi-tenant systems where each tenant queries their own range

---

### 2️⃣ Hash-Based Sharding (Default)

> **Concept**: Use hash function to evenly distribute records

```mermaid
graph TB
    USERS[User IDs: 42, 99, 123, 456]
    
    HASH[Hash Function<br/>hash mod 4]
    
    USERS --> HASH
    
    HASH --> R1[hash 42 mod 4 = 2<br/>→ Shard 2]
    HASH --> R2[hash 99 mod 4 = 3<br/>→ Shard 3]
    HASH --> R3[hash 123 mod 4 = 1<br/>→ Shard 1]
    HASH --> R4[hash 456 mod 4 = 0<br/>→ Shard 0]
    
    R1 --> S2[(Shard 2)]
    R2 --> S3[(Shard 3)]
    R3 --> S1[(Shard 1)]
    R4 --> S0[(Shard 0)]
    
    style HASH fill:#EAF5FD
    style S0 fill:#DDF3EC
    style S1 fill:#DDF3EC
    style S2 fill:#DDF3EC
    style S3 fill:#DDF3EC
```

#### Hash Distribution

```python
def get_shard(user_id, num_shards=4):
    # Hash and modulo for even distribution
    return hash(user_id) % num_shards

# Examples:
get_shard(42)   # → 2
get_shard(99)   # → 3
get_shard(123)  # → 1
get_shard(456)  # → 0
```

#### Even Distribution

```mermaid
graph LR
    subgraph "User Distribution"
        U1[25% of users]
        U2[25% of users]
        U3[25% of users]
        U4[25% of users]
    end
    
    U1 --> S1[(Shard 1)]
    U2 --> S2[(Shard 2)]
    U3 --> S3[(Shard 3)]
    U4 --> S4[(Shard 4)]
    
    NOTE[✅ Even distribution<br/>✅ No hotspots]
    
    style S1 fill:#DDF3EC
    style S2 fill:#DDF3EC
    style S3 fill:#DDF3EC
    style S4 fill:#DDF3EC
```

#### The Resharding Problem

```mermaid
sequenceDiagram
    participant Old as 4 Shards (mod 4)
    participant New as 5 Shards (mod 5)
    
    Note over Old: user 42 → hash % 4 = 2
    Note over Old: user 99 → hash % 4 = 3
    
    Note over Old,New: Add 1 shard...
    
    Note over New: user 42 → hash % 5 = 3 ❌
    Note over New: user 99 → hash % 5 = 4 ❌
    
    Note over Old,New: Most data must move!
```

**Solution**: Use **Consistent Hashing** to minimize data movement

```mermaid
graph TB
    PROBLEM[Resharding Problem]
    
    PROBLEM --> SIMPLE[Simple Modulo<br/>hash mod N]
    PROBLEM --> CONSISTENT[Consistent Hashing<br/>Minimal movement]
    
    SIMPLE --> BAD[❌ 90% data moves<br/>when adding shard]
    CONSISTENT --> GOOD[✅ Only 1/N data moves<br/>when adding shard]
    
    style SIMPLE fill:#FCE5EA
    style CONSISTENT fill:#DDF3EC
    style BAD fill:#FCE5EA
    style GOOD fill:#DDF3EC
```

✅ **Pros**:
- Even distribution
- No hotspots
- Predictable load
- Most common strategy

❌ **Cons**:
- Resharding complexity (use consistent hashing)
- No range query support
- Random data placement

> **💡 Interview Tip**: This is the DEFAULT strategy. Use unless specific requirements demand otherwise.

---

### 3️⃣ Directory-Based Sharding

> **Concept**: Use lookup table to map keys to shards

```mermaid
graph TB
    APP[Application]
    DIR[Directory Service<br/>Lookup Table]
    
    APP -->|1. Where is user 15?| DIR
    DIR -->|2. Shard 1| APP
    APP -->|3. Query| S1
    
    S1[(Shard 1)]
    S2[(Shard 2)]
    S3[(Shard 3)]
    S4[(Shard 4)]
    
    DIR -.-> S1
    DIR -.-> S2
    DIR -.-> S3
    DIR -.-> S4
    
    style DIR fill:#EAF5FD
    style S1 fill:#DDF3EC
```

#### Lookup Table

```
user_to_shard mapping:
------------------------
User 15   → Shard 1
User 87   → Shard 4
User 204  → Shard 2
User 567  → Shard 3
...
```

#### The Flexibility Advantage

```mermaid
sequenceDiagram
    participant Admin
    participant Directory
    participant S1 as Shard 1
    participant S5 as Shard 5 (VIP)
    
    Note over Admin: Taylor Swift's account<br/>is creating hotspot
    
    Admin->>Directory: Move user:taylorswift → Shard 5
    Directory->>Directory: Update mapping
    Note over Directory: user:taylorswift → Shard 5
    
    Note over S5: Dedicated shard<br/>for VIP users
```

#### The Single Point of Failure

```mermaid
graph TB
    APP1[App Server 1]
    APP2[App Server 2]
    APP3[App Server 3]
    
    DIR[Directory Service<br/>💥 DOWN]
    
    S1[(Shard 1<br/>✅ Healthy)]
    S2[(Shard 2<br/>✅ Healthy)]
    S3[(Shard 3<br/>✅ Healthy)]
    
    APP1 -->|Can't lookup| DIR
    APP2 -->|Can't lookup| DIR
    APP3 -->|Can't lookup| DIR
    
    DIR -.-x|Blocked| S1
    DIR -.-x|Blocked| S2
    DIR -.-x|Blocked| S3
    
    NOTE[❌ Directory down = System down<br/>Even though shards are healthy!]
    
    style DIR fill:#FCE5EA
    style S1 fill:#DDF3EC
    style S2 fill:#DDF3EC
    style S3 fill:#DDF3EC
```

✅ **Pros**:
- Maximum flexibility
- Can move hot keys
- Complex sharding logic possible
- Easy rebalancing

❌ **Cons**:
- Extra lookup latency (every request)
- Single point of failure
- Additional infrastructure
- More complexity

**When to Use**: Rarely! Only when you need dynamic shard assignment for specific use cases

> **⚠️ Interview Warning**: Introduces SPOF and latency. Will prompt many follow-up questions. Avoid unless necessary.

---

## ⚠️ Challenges of Sharding

```mermaid
mindmap
    root((Sharding Challenges))
        Hot Spots
            Celebrity problem
            Time-based writes
            Uneven load
        Cross-Shard Queries
            Query all shards
            Aggregate results
            High latency
        Consistency
            Multi-shard transactions
            2PC complexity
            Eventual consistency
        Operational
            Monitoring
            Resharding
            Backups
```

---

### 1️⃣ Hot Spots and Load Imbalance

> **Problem**: Some shards handle way more traffic than others

```mermaid
graph TB
    subgraph "Unbalanced Load"
        S1[Shard 1<br/>Regular Users<br/>10 req/sec]
        S2[Shard 2<br/>Regular Users<br/>12 req/sec]
        S3[Shard 3<br/>Taylor Swift<br/>🔥 10,000 req/sec]
        S4[Shard 4<br/>Regular Users<br/>11 req/sec]
    end
    
    NOTE[❌ Shard 3 is bottleneck<br/>❌ Other shards underutilized<br/>❌ Defeats sharding purpose]
    
    style S1 fill:#DDF3EC
    style S2 fill:#DDF3EC
    style S3 fill:#FCE5EA
    style S4 fill:#DDF3EC
```

#### The Celebrity Problem

```mermaid
sequenceDiagram
    participant Users as Millions of Users
    participant Router
    participant S3 as Shard 3 (Taylor Swift)
    participant Other as Other Shards
    
    Note over Users: Everyone viewing Taylor Swift
    
    Users->>Router: GET user:taylorswift
    Router->>S3: Query (x1,000,000)
    Note over S3: 💥 Overloaded!
    S3-->>Router: Slow/Timeout
    
    Note over Other: 😴 Mostly idle
```

#### Solution Strategies

```mermaid
flowchart TB
    HOTSPOT[Hot Spot Detected]
    
    HOTSPOT --> S1[Isolate to Dedicated Shard]
    HOTSPOT --> S2[Compound Shard Key]
    HOTSPOT --> S3[Dynamic Splitting]
    
    S1 --> S1A[Move VIP users<br/>to dedicated shards]
    S2 --> S2A[hash user_id + date<br/>Spread over time]
    S3 --> S3A[Auto-split hot shards<br/>MongoDB balancer]
    
    style HOTSPOT fill:#FCE5EA
    style S1 fill:#DDF3EC
    style S2 fill:#DDF3EC
    style S3 fill:#DDF3EC
```

**Solutions**:

1. **Isolate Hot Keys**:
```python
# Special routing for celebrities
if user_id in VIP_USERS:
    return "shard_vip"
else:
    return hash(user_id) % num_shards
```

2. **Compound Shard Key**:
```python
# Spread single user across shards by date
shard = hash(user_id + date) % num_shards
```

3. **Dynamic Splitting**: Database auto-splits hot shards (MongoDB, Vitess)

---

### 2️⃣ Cross-Shard Operations

> **Problem**: Queries needing data from multiple shards are expensive

```mermaid
sequenceDiagram
    participant App
    participant S1 as Shard 1
    participant S2 as Shard 2
    participant S3 as Shard 3
    participant S4 as Shard 4
    
    Note over App: Query: Top 10 most popular posts globally
    
    App->>S1: Get top posts
    App->>S2: Get top posts
    App->>S3: Get top posts
    App->>S4: Get top posts
    
    S1-->>App: Top 10 from Shard 1
    S2-->>App: Top 10 from Shard 2
    S3-->>App: Top 10 from Shard 3
    S4-->>App: Top 10 from Shard 4
    
    App->>App: Merge & Sort 40 posts
    App->>App: Return top 10
    
    Note over App,S4: ❌ 4x network calls<br/>❌ 4x latency<br/>❌ Complex aggregation
```

#### Query Alignment

```mermaid
graph TB
    QUERY{Query Type}
    
    QUERY -->|Single user| GOOD[✅ Single Shard<br/>user_id = 123]
    QUERY -->|Global aggregate| BAD[❌ All Shards<br/>Top 10 posts]
    
    GOOD --> FAST[Fast: 10ms]
    BAD --> SLOW[Slow: 40ms+]
    
    style GOOD fill:#DDF3EC
    style BAD fill:#FCE5EA
    style FAST fill:#DDF3EC
    style SLOW fill:#FCE5EA
```

#### Solution Strategies

```mermaid
flowchart TB
    CROSS[Cross-Shard Query]
    
    CROSS --> S1{Is it<br/>frequent?}
    
    S1 -->|Yes, hot query| CACHE[Cache Results<br/>5-min TTL]
    S1 -->|Yes, but complex| PRECOMP[Precompute<br/>Background job]
    S1 -->|No, rare admin| ACCEPT[Accept Cost<br/>Okay if infrequent]
    
    CACHE --> CACHE2[First query expensive<br/>Next 1000 hit cache]
    PRECOMP --> PRECOMP2[Update every 5 min<br/>Serve from cache]
    
    style CROSS fill:#FCE5EA
    style CACHE fill:#DDF3EC
    style PRECOMP fill:#DDF3EC
    style ACCEPT fill:#FFF6C9
```

**Solutions**:

1. **Cache Results**:
```python
# Cache expensive cross-shard queries
def get_trending_posts():
    cached = cache.get("trending_posts")
    if cached:
        return cached
    
    # Query all shards (expensive)
    results = query_all_shards()
    cache.set("trending_posts", results, ttl=300)
    return results
```

2. **Denormalize Data**:
```python
# Store post preview on user's shard
users_shard = {
    "user_id": 123,
    "posts_preview": [post1, post2, post3]  # Denormalized
}
```

3. **Precompute with Background Jobs**:
```python
# Cron job every 5 minutes
def update_trending():
    results = query_all_shards()
    cache.set("trending", results)
```

---

### 3️⃣ Maintaining Consistency

> **Problem**: Transactions across multiple shards are complex

```mermaid
sequenceDiagram
    participant App
    participant S1 as Shard 1 (User A)
    participant S2 as Shard 2 (User B)
    
    Note over App: Transfer $100: A → B
    
    App->>S1: Deduct $100 from A
    S1-->>App: OK
    
    App->>S2: Add $100 to B
    S2-->>App: ❌ FAIL (network error)
    
    Note over S1,S2: 💥 Inconsistent!<br/>Money lost in system
```

#### Two-Phase Commit (2PC) - Avoid!

```mermaid
sequenceDiagram
    participant Coordinator
    participant S1 as Shard 1
    participant S2 as Shard 2
    
    Note over Coordinator: Phase 1: Prepare
    Coordinator->>S1: Prepare to commit
    Coordinator->>S2: Prepare to commit
    S1-->>Coordinator: OK, ready
    S2-->>Coordinator: OK, ready
    
    Note over Coordinator: Phase 2: Commit
    Coordinator->>S1: Commit
    Coordinator->>S2: Commit
    S1-->>Coordinator: Done
    S2-->>Coordinator: Done
    
    Note over Coordinator,S2: ⚠️ Slow & fragile<br/>If coordinator fails = stuck!
```

#### Better Solution: Saga Pattern

```mermaid
sequenceDiagram
    participant App
    participant S1 as Shard 1 (User A)
    participant S2 as Shard 2 (User B)
    
    Note over App: Transfer $100: A → B
    
    App->>S1: Step 1: Deduct $100 from A
    S1-->>App: OK
    
    App->>S2: Step 2: Add $100 to B
    S2-->>App: ❌ FAIL
    
    Note over App: Compensating action
    App->>S1: Refund $100 to A (rollback)
    S1-->>App: OK
    
    Note over App,S2: ✅ Eventual consistency<br/>No money lost
```

#### Best Solution: Avoid Cross-Shard Transactions

```mermaid
graph TB
    DESIGN[System Design]
    
    DESIGN --> GOOD[✅ Keep Related Data Together]
    DESIGN --> BAD[❌ Frequent Cross-Shard Writes]
    
    GOOD --> EX1[User's account balance<br/>+ transaction history<br/>= Same shard]
    
    BAD --> PROBLEM[Wrong shard key choice<br/>Redesign needed]
    
    style GOOD fill:#DDF3EC
    style BAD fill:#FCE5EA
    style EX1 fill:#DDF3EC
```

**Solutions**:

1. **Design to Avoid** (Best):
   - Keep related data on same shard
   - Shard by user_id, all user data together

2. **Saga Pattern** (When needed):
   - Sequential steps with compensating actions
   - Eventual consistency

3. **Accept Eventual Consistency**:
   - For non-critical operations (follower counts, likes)
   - Tolerate brief inconsistency

---

## 🔧 Sharding in Modern Databases

```mermaid
graph TB
    MANUAL[Manual Sharding<br/>❌ Complex, error-prone]
    
    AUTO[Auto-Sharding Databases]
    
    MANUAL --> AUTO
    
    AUTO --> NOSQL[NoSQL Databases]
    AUTO --> SQL[SQL Sharding Layers]
    AUTO --> CLOUD[Cloud Native]
    
    NOSQL --> N1[Cassandra<br/>Consistent hashing]
    NOSQL --> N2[DynamoDB<br/>Auto partition]
    NOSQL --> N3[MongoDB<br/>Range chunks + balancer]
    
    SQL --> S1[Vitess<br/>MySQL sharding]
    SQL --> S2[Citus<br/>PostgreSQL sharding]
    
    CLOUD --> C1[AWS Aurora<br/>Built-in sharding]
    CLOUD --> C2[Google Spanner<br/>Global distribution]
    
    style MANUAL fill:#FCE5EA
    style AUTO fill:#DDF3EC
    style N1 fill:#DDF3EC
    style N2 fill:#DDF3EC
    style N3 fill:#DDF3EC
    style S1 fill:#DDF3EC
    style S2 fill:#DDF3EC
    style C1 fill:#DDF3EC
    style C2 fill:#DDF3EC
```

### Database-Specific Approaches

| Database | Mechanism | Type |
|----------|-----------|------|
| **Cassandra** | Consistent hashing with virtual nodes | Hash-based |
| **DynamoDB** | Auto partition splitting | Hash-based |
| **MongoDB** | Range chunks + balancer | Range or Hash |
| **Vitess** | Operator-driven resharding | Range or Hash |
| **Citus** | Table sharding | Hash-based |

> **💡 Interview Tip**: You don't need to implement sharding from scratch. Say: "We'll use MongoDB with user_id as the shard key" or "We'll use Vitess for MySQL sharding."

---

## 🏭 Production Sharding: How Companies Actually Do It

### Instagram: Sharding PostgreSQL with Django

Instagram's 2012 sharding approach became an industry reference. They sharded PostgreSQL before moving to Cassandra:

```mermaid
graph TB
    subgraph "Instagram's Approach (2012)"
        PK[Photo ID = Shard Key]
        PK --> SHARD_ID[Shard ID embedded in ID]
        PK --> LOCAL_ID[Local ID within shard]
        PK --> TIME[Timestamp milliseconds]

        NOTE[ID = timestamp + shard_id + local_sequence<br/>64-bit integer, globally unique, sortable]
    end

    subgraph "ID Anatomy"
        BIT64[64-bit Photo ID]
        BIT64 --> B1[Bits 63-23: Epoch ms<br/>41 bits = 69 years]
        BIT64 --> B2[Bits 22-10: Shard ID<br/>13 bits = 8192 shards]
        BIT64 --> B3[Bits 9-0: Sequence<br/>10 bits = 1024/ms/shard]
    end

    style NOTE fill:#DDF3EC
```

**The key insight**: The shard ID is baked into every primary key. You never need a separate lookup table — just extract bits from the ID to find the shard.

```python
def get_shard(photo_id, num_shards=2048):
    # Extract shard bits from ID
    shard_id = (photo_id >> 10) & 0x1FFF  # Bits 10-22
    return shard_id % num_shards
```

This is how Twitter's Snowflake ID works too (Twitter open-sourced it in 2010).

---

### Discord: Cassandra for Messages at Scale

Discord stores 4 billion messages and handles 120+ million users. Their sharding story:

```mermaid
graph TB
    subgraph "Discord Message Storage"
        CK[Compound Key: channel_id + message_id]
        CK --> PART[Partition Key: channel_id<br/>All messages in one channel → one node]
        CK --> CLUSTER["Clustering Key: message_id (time-ordered UUID)<br/>Messages sorted chronologically within partition"]

        QUERY["Query: Last 50 messages in #general"]
        QUERY -->|Hits exactly ONE Cassandra partition| FAST[Fast single-partition query]
    end

    subgraph "Challenges They Faced"
        HOT[🔥 Hot Channels: 50k+ members all reading same channel]
        HOT --> SOL[Solution: Local in-process cache per gateway server<br/>+ dedicated Cassandra nodes for largest guilds]
    end

    style FAST fill:#DDF3EC
    style HOT fill:#FCE5EA
```

**Discord's lesson**: Sharding by `channel_id` means all reads for a channel hit one Cassandra partition. Perfect for the "get latest messages" query. But massive public channels (game announcements, etc.) create hot partitions.

---

### Shopify: Vitess for MySQL Sharding

Shopify shards MySQL using Vitess (YouTube's open-source MySQL sharding layer):

```mermaid
graph TB
    subgraph "Shopify's Shard Architecture"
        TENANT[Shard Key: shop_id]
        TENANT --> VGATE[VTGate: Query Router<br/>Transparent to application]
        VGATE --> S1[(MySQL Shard 1<br/>Shop 1-10K)]
        VGATE --> S2[(MySQL Shard 2<br/>Shop 10K-20K)]
        VGATE --> SN[(MySQL Shard N<br/>...)]

        NOTE[Vitess handles cross-shard queries<br/>scatter-gather for analytics]
    end

    subgraph "Multi-Tenant Isolation"
        BIG[Large merchant: Gymshark<br/>10M orders → dedicated shard]
        SMALL[Small merchants: 1K shops<br/>shared shard]
    end

    style NOTE fill:#DDF3EC
```

**Key trick**: Shopify allocates small merchants to shared shards but moves large merchants to dedicated shards. This prevents one Gymshark Black Friday event from killing other merchants.

---

### Online Resharding with gh-ost and pt-online-schema-change

The hardest part of sharding is doing it without downtime. Two battle-tested tools:

**gh-ost** (GitHub's Online Schema Tool for MySQL):
```bash
# Doubles writes during migration (shadow table + triggers)
# Throttles to keep replication lag < 1s
gh-ost \
  --host=db-primary \
  --database=shopify \
  --table=orders \
  --alter="ADD COLUMN shard_id INT" \
  --execute \
  --max-lag-millis=1000 \    # Throttle if replica lag > 1s
  --chunk-size=1000           # Migrate 1000 rows at a time
```

**How it works**:
1. Creates a `_orders_gho` shadow table with new schema
2. Copies rows in chunks (throttled)
3. Uses MySQL binary log to replay concurrent writes to shadow table
4. Atomic rename: `RENAME TABLE orders TO orders_old, _orders_gho TO orders`

**Zero downtime**: The rename is a microsecond atomic operation in MySQL.

---

### Consistent Hashing in Practice: Over-Sharding

**Production trick**: Create 10x more logical shards than physical machines. This lets you add machines without resharding:

```mermaid
graph TB
    subgraph "Initial Setup: 4 Machines, 256 Logical Shards"
        M1[Machine 1<br/>Shards 0-63]
        M2[Machine 2<br/>Shards 64-127]
        M3[Machine 3<br/>Shards 128-191]
        M4[Machine 4<br/>Shards 192-255]
    end

    subgraph "Add Machine 5 (No Resharding!)"
        M1B[Machine 1<br/>Shards 0-50]
        M2B[Machine 2<br/>Shards 64-114]
        M3B[Machine 3<br/>Shards 128-178]
        M4B[Machine 4<br/>Shards 192-242]
        M5[Machine 5<br/>Shards 51-63, 115-127, 179-191, 243-255]
    end

    NOTE[Logical shard assignments change<br/>but NO DATA MOVES between formats<br/>Just update the routing table]

    style M5 fill:#DDF3EC
    style NOTE fill:#DDF3EC
```

**Companies that do this**: DynamoDB (auto-partitions), MongoDB (configurable chunk count), Cassandra (token ranges).

---

### Shard Monitoring: What to Watch

```mermaid
graph TB
    MONITOR[Shard Health Monitoring]

    MONITOR --> M1[📊 Shard Size Distribution<br/>Alert if any shard > 2x average]
    MONITOR --> M2[⚡ Write Throughput per Shard<br/>Alert if one shard > 3x average]
    MONITOR --> M3[🔄 Replication Lag per Shard<br/>Alert if replica lag > 5s]
    MONITOR --> M4[📈 Connection Count per Shard<br/>Alert if near max_connections]
    MONITOR --> M5[💾 Storage per Shard<br/>Alert if > 70% full]

    style M1 fill:#EAF5FD
    style M2 fill:#FFF6C9
    style M3 fill:#FCE5EA
    style M4 fill:#FFF6C9
    style M5 fill:#FCE5EA
```

```bash
# Example: Check shard sizes in MySQL with Vitess
SELECT
    shard,
    SUM(data_length + index_length) / 1024 / 1024 AS size_mb
FROM vtgate_schema_info
GROUP BY shard
ORDER BY size_mb DESC;

# Alert if max_shard_size > 2 * avg_shard_size
```

---

### The Pre-Splitting Trick

Before you have much data, create all your future shards upfront:

```
MongoDB: mongos --numInitialChunks=256
DynamoDB: Request 128+ partitions upfront via AWS support for large tables
Cassandra: Set num_tokens=256 per node from the start
```

**Why**: Empty shards are cheap. Moving data to new shards later is expensive. If you know you'll need 128 shards in 2 years, start with 128 (even if most are empty).

---

### Sharding Anti-Patterns from Production

```mermaid
graph TB
    ANTI[Real Production Anti-Patterns]

    ANTI --> A1[❌ Sharding by created_at<br/>All new writes → hotspot on latest shard<br/>Fix: Hash the timestamp or use compound key]

    ANTI --> A2[❌ Sharding a small table<br/>10GB data doesn't need sharding<br/>Fix: Single DB + read replicas handles this]

    ANTI --> A3[❌ Cross-shard foreign keys<br/>Referential integrity breaks across shards<br/>Fix: Enforce in application code or denormalize]

    ANTI --> A4[❌ Changing the shard key later<br/>All data must move → major incident<br/>Fix: Choose your shard key very carefully upfront]

    ANTI --> A5[❌ Too few shards<br/>'We'll start with 4 and add more'<br/>Fix: Start with 64+ for any serious system]

    style A1 fill:#FCE5EA
    style A2 fill:#FFF6C9
    style A3 fill:#FCE5EA
    style A4 fill:#FCE5EA
    style A5 fill:#FFF6C9
```

---

## 🎤 Interview Strategy

### When to Mention Sharding

```mermaid
flowchart TB
    START[System Design]
    
    START --> CALC[Calculate Requirements]
    
    CALC --> Q1{Storage > 256TB?}
    CALC --> Q2{Writes > 50K/sec?}
    CALC --> Q3{Reads > 100K/sec<br/>even with replicas?}
    
    Q1 -->|Yes| SHARD[✅ Need Sharding]
    Q2 -->|Yes| SHARD
    Q3 -->|Yes| SHARD
    
    Q1 -->|No| CHECK[Continue designing...]
    Q2 -->|No| CHECK
    Q3 -->|No| CHECK
    
    style SHARD fill:#DDF3EC
    style CHECK fill:#FFF6C9
```

**Common Mistake**: ❌ Introducing sharding before proving it's necessary

**Correct Approach**: ✅ Show the math first

**Example**:
> "We have 500M users with 5KB each = 2.5TB. A single Postgres can handle that. But if we grow 10x to 5B users, that's 25TB - we'll need to shard."

---

### Interview Framework

```mermaid
graph TB
    STEP1[1. Prove Necessity]
    STEP2[2. Choose Shard Key]
    STEP3[3. Pick Strategy]
    STEP4[4. Address Trade-offs]
    STEP5[5. Plan for Growth]
    
    STEP1 --> STEP2 --> STEP3 --> STEP4 --> STEP5
    
    STEP1 --> D1[Show calculations<br/>Storage/throughput limits]
    STEP2 --> D2[Based on access patterns<br/>user_id, order_id, etc]
    STEP3 --> D3[Hash-based default<br/>Consistent hashing]
    STEP4 --> D4[Cross-shard queries?<br/>Hot spots?]
    STEP5 --> D5[Start with N shards<br/>Resharding plan]
    
    style STEP1 fill:#EAF5FD
    style STEP2 fill:#EAF5FD
    style STEP3 fill:#DDF3EC
    style STEP4 fill:#FFF6C9
    style STEP5 fill:#FFF6C9
```

### Example Interview Script

**Step 1: Prove Necessity**
> "We're expecting 50K writes per second during peak. A single database will struggle with that write load, so we should shard."

**Step 2: Choose Shard Key**
> "For this social media app, most queries are user-centric - loading feeds, posts, followers. Everything is scoped to a single user. So I'd shard by `user_id`."

**Step 3: Pick Strategy**
> "I'd use hash-based sharding with consistent hashing. Hash the `user_id` to distribute users evenly across shards."

**Step 4: Address Trade-offs**
> "The trade-off is that global queries like 'trending posts' become expensive - we'd have to query all shards. We can handle that by caching trending content and precomputing it with a background job."

**Step 5: Plan for Growth**
> "We'll start with 64 shards, which gives us room to grow. Consistent hashing makes it easier to add shards later without resharding all the data."

---

## 🎓 Key Takeaways

```mermaid
mindmap
    root((Sharding Essentials))
        When
            Storage limit
            Write bottleneck
            Read at scale
        What Key
            High cardinality
            Even distribution
            Query alignment
        How
            Hash-based default
            Consistent hashing
            Avoid cross-shard ops
        Challenges
            Hot spots
            Cross-shard queries
            Consistency
```

### Decision Matrix

| Scenario | Shard Key | Strategy | Notes |
|----------|-----------|----------|-------|
| Social media | user_id | Hash-based | User-centric queries |
| E-commerce orders | order_id | Hash-based | Order-scoped queries |
| Multi-tenant SaaS | tenant_id | Range-based | Natural isolation |
| Time-series logs | timestamp | Range-based | Time-based queries |
| Gaming leaderboard | game_id | Hash-based | Game-scoped queries |

### Quick Reference

```mermaid
flowchart TB
    Q[Need to Shard?]
    
    Q --> YES{Yes}
    
    YES --> KEY[Choose Shard Key]
    KEY --> CARD{High Cardinality?}
    CARD -->|Yes| DIST{Even Distribution?}
    DIST -->|Yes| ALIGN{Query Alignment?}
    ALIGN -->|Yes| HASH[Use Hash-Based<br/>with Consistent Hashing]
    
    HASH --> IMPL[Modern DB:<br/>MongoDB/DynamoDB/Vitess]
    
    style Q fill:#EAF5FD
    style HASH fill:#DDF3EC
    style IMPL fill:#DDF3EC
```

---

## 📝 Conclusion

### Core Trade-off

```mermaid
graph LR
    SHARD[Sharding]
    
    SHARD --> PROS[✅ Benefits]
    SHARD --> CONS[❌ Costs]
    
    PROS --> P1[Horizontal scalability]
    PROS --> P2[Unlimited storage]
    PROS --> P3[Higher throughput]
    
    CONS --> C1[Complex operations]
    CONS --> C2[Cross-shard queries]
    CONS --> C3[Consistency challenges]
    CONS --> C4[Operational overhead]
    
    style PROS fill:#DDF3EC
    style CONS fill:#FCE5EA
```

### Remember

> **Sharding is what you do when a single database can't handle your scale anymore.**

**Critical Points**:
1. ✅ **Prove necessity first** - Don't shard prematurely
2. ✅ **Choose shard key carefully** - High cardinality, even distribution, query alignment
3. ✅ **Default to hash-based** - With consistent hashing
4. ✅ **Minimize cross-shard queries** - Design around shard boundaries
5. ✅ **Use modern databases** - Don't implement from scratch

**Most Important**:
- Hash-based sharding is the default
- Shard key determines everything
- Avoid cross-shard transactions
- Modern DBs handle most complexity

### Anti-Patterns

❌ Sharding too early (most common mistake)
❌ Wrong shard key (leads to hotspots)
❌ Ignoring cross-shard query costs
❌ Using directory-based without strong reason
❌ Not planning for resharding

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🔑 Keys and Strategies

<details>
<summary><strong>Q1 · Mid</strong> · What is the difference between partitioning and sharding?</summary>

**Partitioning** splits a large table into smaller pieces inside one database instance, which helps query speed but is still limited by that single machine. **Sharding** is horizontal partitioning across multiple independent database servers, so storage and throughput scale with the number of machines. The trade-off is much higher complexity: routing, cross-shard queries and resharding.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · How do you decide whether you need to shard at all?</summary>

Show the math before proposing it. Shard when one machine cannot keep up: sustained writes beyond what one tuned node takes after batching (roughly 10-20K simple writes/sec, depending on hardware and query shape, so start checking around 10K and expect to shard well before 50K), reads above about 100K/sec even with replicas, or data too large for one node to store, back up and restore comfortably. For example, 500M users at 5KB each is 2.5TB and fits on one Postgres, while 10x growth to about 25TB is a reasonable point to plan sharding, because backup and restore times bite well before the hard storage ceiling. Exhaust vertical scaling and read replicas first, because sharding is a one-way door that adds complexity everywhere.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What makes a good shard key?</summary>

It needs **high cardinality**, even distribution of both data and traffic, and alignment with your common queries so they hit one shard. `user_id` for a user-centric app and `order_id` for orders are good. `is_premium` is bad: only two shards, with 10% of users on one and 90% on the other. A bad key is very costly to change later because all the data has to move.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · Why is <code>created_at</code> a bad shard key for a growing table?</summary>

With range-style sharding by time, all new writes go to the latest shard, so that shard becomes a hot spot while older shards sit nearly idle. Write throughput is then that of one machine, which defeats the purpose of sharding. Use hashing or a compound key instead. The trade-off is that time-range scans then touch several shards.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · Why is directory-based sharding rarely recommended?</summary>

A **lookup table** maps each key to a shard, which gives full flexibility to move keys. But the directory becomes a **single point of failure** and adds a lookup on every request, and it must scale and stay consistent itself. Avoid it unless you need dynamic assignment, because interviewers will probe those weaknesses.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · Hash-based or range-based sharding: how do you choose?</summary>

Default to **hash-based**: it spreads data evenly and avoids hotspots, with the cost that range queries must hit all shards and placement looks random. Choose **range-based** when queries scan contiguous ranges or you want natural tenant isolation, as in a multi-tenant SaaS or time-based queries. The risk of range is hotspots when new data piles into the last range.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · Walk me through choosing the shard key for a social media app.</summary>

Look at the dominant access pattern: loading feeds, posts and followers, all scoped to one user. So shard by **`user_id`** with a hash so users spread evenly and a user's data lives together. The trade-off is that global queries such as trending posts must query all shards, which you handle with caching and precomputation. Finish by naming the hot-key risk (celebrities) and how you would handle it.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · Why is <code>hash(key) % N</code> a problem when you add a shard, and how do you fix it?</summary>

Changing N changes the result for most keys, so a large share of data must move: about N/(N+1) of keys, for example 75% for 3→4 shards and about 90% for 10→11. **Consistent hashing** moves only about 1/N of the data. In practice many systems **over-shard**: create many more logical shards than machines (for example 256 logical shards on 4 machines) and add a machine by reassigning some logical shards. The routing table changes, though the data of the reassigned shards still has to be copied.

</details>

### 🔥 Hot Spots and Growth

<details>
<summary><strong>Q9 · Senior</strong> · One celebrity account melts its shard. What are your options?</summary>

First **isolate** the hot key: route VIP users to dedicated shards so they stop hurting their neighbours. A dedicated shard is still one machine, so if a single account outgrows it, spread its writes with a **compound shard key** such as `hash(user_id + date)`, at the cost of fan-out when reading that user's whole history. **Shard splitting** (MongoDB splits automatically, and Vitess supports operator-driven online resharding) helps a hot range of keys but cannot split one key, whose rows always map to one place. For read-heavy hot keys, cache in front, as Discord does with in-process caches for busy channels.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Discord shards messages by <code>channel_id</code>. Why, and what breaks?</summary>

Messages are partitioned by `channel_id` with a time-ordered `message_id` as the clustering key, so the common query, the last 50 messages in a channel, hits one partition already sorted by time. In Discord's real schema the partition key is `channel_id` plus a **time bucket** (about 10 days), so a busy channel's partition cannot grow forever. The weakness is huge channels, such as ones with 50K+ members, which create hot partitions. Mitigations include an in-process cache on gateway servers and dedicated Cassandra nodes for the largest guilds.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · In a multi-tenant SaaS like Shopify, how do you stop one big tenant hurting the others?</summary>

Shard by **`shop_id`** (the tenant) so a tenant's data and queries stay on one shard, with Vitess routing queries. Put small merchants on shared shards and move large merchants to **dedicated shards**, so a Black Friday spike for one big merchant cannot starve the rest. The trade-off is operational: you must watch for tenants outgrowing shared shards and migrate them.

</details>

<details>
<summary><strong>Q12 · Staff</strong> · How do you reshard a live system without downtime?</summary>

Avoid doing it at all by **over-sharding or pre-splitting** up front (for example 64+ shards), because empty shards are cheap and moving data later is expensive. When you must move data, copy in throttled chunks, replay concurrent writes from the change log, verify that source and target match, then cut over reads and writes and keep the old copy for rollback. Online schema-change tools such as gh-ost use the same copy-and-replay pattern on a single table: shadow table, chunked copy, binlog replay and an atomic rename, throttled on replica lag. Vitess applies the pattern across shards for resharding. Throttling protects production traffic at the price of a longer migration.

</details>

<details>
<summary><strong>Q13 · Staff</strong> · How many shards do you start with, and what is wrong with starting at 4?</summary>

Start higher than today's needs: 64+ for any serious system, and pre-splits of 128 or 256 are common. Empty shards are cheap, while splitting later forces data movement and risks an incident. Starting with 4 and adding more later means repeated resharding. The cost of many shards is more connections, more monitoring and more operational surface, so it is a balance.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · Which shard-level metrics would you alert on?</summary>

Watch for imbalance and saturation per shard. Useful thresholds: shard size over 2x the average, write throughput over 3x the average, replica lag over 5s, connection count near `max_connections`, and storage over 70% full. Imbalance alerts catch a hot key or bad shard key early. Storage and connection alerts give you time to split before an outage.

</details>

### 🔀 Cross-Shard Operations

<details>
<summary><strong>Q15 · Senior</strong> · A query like trending posts needs data from every shard. How do you handle it?</summary>

Scatter-gather across all shards is expensive, so avoid doing it on the hot path. For frequent queries, **cache** the result (for example a 5-minute TTL) or **precompute** it with a background job. You can also **denormalize**, for example storing a post preview on the user's shard. Rare admin queries can simply accept the cost. The trade-off in each case is bounded staleness.

</details>

<details>
<summary><strong>Q16 · Senior</strong> · Transfer money between two users on different shards. How?</summary>

Best is to **avoid cross-shard transactions** by keeping related data on one shard. If unavoidable, **two-phase commit** gives atomicity but is slow and fragile: if the coordinator fails, participants are stuck holding locks. A **saga** runs steps in sequence with compensating actions: deduct from A, add to B, and if that fails refund A. It gives eventual consistency and no lost money, at the cost of temporary inconsistency and more code to write.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · Orders are sharded by <code>user_id</code>, but support needs to look up an order by <code>order_id</code>. What do you do?</summary>

Without the user, you would have to query every shard. Options: embed the shard in the ID so it can be decoded, as Instagram does. Or keep a **lookup table** from order to shard, accepting the directory's extra hop and availability concerns. Or denormalize an index onto a smaller, separately sharded table. Choosing the order key up front is best, since cross-shard foreign keys also lose referential integrity and must be enforced in the application.

</details>

<details>
<summary><strong>Q18 · Senior</strong> · How does Instagram's ID scheme avoid a lookup table?</summary>

Each 64-bit ID packs 41 bits of epoch milliseconds, 13 bits of shard ID (8,192 shards) and 10 bits of sequence (1,024 per millisecond per shard). The shard is decoded from the ID with a bit shift and mask, so routing needs no lookup. IDs are globally unique and roughly time-sortable, as with Twitter's Snowflake. The trade-off is that the shard is fixed in the ID, so a record can never change shard without a new ID. Instagram softened this by making those bits name one of thousands of **logical** shards, which can move between physical servers without changing any ID.

</details>

### 🎤 Interview Walk-throughs

<details>
<summary><strong>Q19 · Staff</strong> · Walk me through your sharding answer for a system expecting 50K writes per second.</summary>

Follow five steps. **Prove necessity**: 50K writes/sec at peak is several times what one tuned database node takes (roughly 10-20K simple writes/sec, depending on hardware and query shape). **Choose the key** from access patterns: for user-centric queries, `user_id`. **Pick the strategy**: hash-based with consistent hashing for even distribution. **Address trade-offs**: global queries like trending become expensive, so cache and precompute, and name hot keys. **Plan growth**: start with 64 shards so adding capacity does not mean resharding everything.

</details>

<details>
<summary><strong>Q20 · Staff</strong> · You are storing high-volume logs that are almost always queried by time range. Would you range-shard by timestamp?</summary>

Not on the raw timestamp. Range-by-time makes a time-range scan touch few shards and makes retention cheap (drop the oldest shard), but every current write lands on the newest shard, the same hotspot as a `created_at` key. Use a **compound key**: hash a source ID (or a small random bucket) to pick the shard, and keep data ordered or partitioned by time within each shard. Writes then spread across all shards, and a time-range query fans out to every shard but reads only the matching time slice on each. Pure range-by-time is fine only when the write rate fits on one machine.

</details>

## 📚 Related Concepts

- [Consistent Hashing](./ConsistentHashing.md) - Minimize resharding cost
- [Database Indexing](./DataIndexing.md) - Optimize queries within shards
- [Caching](./Caching.md) - Reduce cross-shard query costs
- [Data Modeling](./DataModelling.md) - Design for single-shard operations
- [Replication](../SystemDesign/Patterns/ScalingReads.md#read-replicas) - Combine with sharding for HA

---

**Last Updated**: December 2024

> **💡 Final Tip**: A well-tuned single database can get you surprisingly far. Don't shard until you've proven you need to!
