# 🚀 Caching

> **Core Concept**: Caching keeps frequently accessed data in fast memory to avoid slow database queries. It's essential for scalable systems but introduces complexity around staleness and invalidation.

## 📋 Table of Contents
- [Overview](#overview)
- [Where to Cache](#where-to-cache)
- [Cache Architectures](#cache-architectures)
- [Cache Eviction Policies](#cache-eviction-policies)
- [Common Caching Problems](#common-caching-problems)
- [Caching in System Design Interviews](#caching-in-system-design-interviews)
- [Conclusion](#conclusion)

---

## 🎯 Overview

### The Performance Problem

```mermaid
graph LR
    APP[Application]
    DB[(Database<br/>Disk Storage)]
    
    APP -->|Query| DB
    DB -->|50ms latency| APP
    
    NOTE[❌ Every read hits disk<br/>❌ 50ms per query<br/>❌ Database bottleneck]
    
    style DB fill:#FCE5EA
    style NOTE fill:#FFF6C9
```

**Without Cache**: Reading from PostgreSQL takes ~50ms (disk access cost)

### The Caching Solution

```mermaid
graph LR
    APP[Application]
    CACHE[(Redis Cache<br/>In-Memory)]
    DB[(Database<br/>Disk Storage)]
    
    APP -->|1. Check cache| CACHE
    CACHE -->|Hit: 1ms| APP
    CACHE -->|Miss| DB
    DB -->|50ms| CACHE
    CACHE -->|Return & cache| APP
    
    NOTE[✅ Cache hit: 1ms<br/>✅ 50x faster!<br/>✅ Reduced DB load]
    
    style CACHE fill:#DDF3EC
    style NOTE fill:#DDF3EC
```

**With Cache**: Reading from Redis takes ~1ms (memory access) - **50x improvement!**

### Key Benefits

```mermaid
mindmap
    root((Caching Benefits))
        Performance
            50x latency reduction
            Sub-millisecond reads
            Faster user experience
        Scalability
            Reduces DB load
            Handles high traffic
            Horizontal scaling
        Cost
            Fewer DB queries
            Lower infrastructure cost
            Better resource utilization
```

---

## 🧒 Layman's Explanation

Think of cooking dinner. The **basement pantry** holds everything, but every trip down there is slow. So you keep the salt, pepper and olive oil you grab constantly on the **kitchen counter**. The pantry is your **database**: huge, but slow to reach. The counter is your **cache**: small, but instantly in reach. Caching is deciding what earns a spot on the counter. Counter space runs out, so you push back whatever you use least (**eviction**), and anything left out too long goes stale (**TTL** expiry).

```mermaid
flowchart LR
    C["Cook<br/>(app server)"] -->|"grab first"| K["Kitchen counter<br/>(cache)"]
    K -->|"not there"| P["Basement pantry<br/>(database)"]
    P -->|"restock the counter"| K

    style C fill:#EAF5FD
    style K fill:#DDF3EC
    style P fill:#FCE5EA
```

---

## 📍 Where to Cache

```mermaid
graph TB
    USER[User]
    
    USER --> L1[Client-Side Cache<br/>Browser/Mobile App]
    L1 --> L2[CDN<br/>Edge Servers]
    L2 --> L3[Application Cache<br/>In-Process]
    L3 --> L4[External Cache<br/>Redis/Memcached]
    L4 --> L5[(Database)]
    
    style L1 fill:#EAF5FD
    style L2 fill:#FFF6C9
    style L3 fill:#FFF6C9
    style L4 fill:#DDF3EC
    style L5 fill:#FCE5EA
```

---

### 1️⃣ External Caching (Most Common)

> **Default Interview Answer**: Standalone cache service like Redis or Memcached

```mermaid
graph TB
    subgraph "Application Tier"
        APP1[App Server 1]
        APP2[App Server 2]
        APP3[App Server 3]
    end
    
    subgraph "Cache Tier"
        REDIS[Redis Cluster<br/>Shared Cache]
    end
    
    subgraph "Database Tier"
        DB[(PostgreSQL)]
    end
    
    APP1 <--> REDIS
    APP2 <--> REDIS
    APP3 <--> REDIS
    REDIS <--> DB
    
    style REDIS fill:#DDF3EC
    style DB fill:#EAF5FD
```

#### Characteristics

✅ **Pros**:
- Shared across all application servers
- Scales independently
- Supports eviction policies (LRU, LFU)
- Controlled memory footprint
- Network-accessible

❌ **Cons**:
- Network latency overhead (~1ms)
- Additional infrastructure to manage
- Single point of failure (needs redundancy)

**Technologies**: Redis, Memcached

> **💡 Interview Tip**: External caching with Redis is the default answer in system design interviews. Start here!

---

### 2️⃣ CDN (Content Delivery Network)

> **Geographic Distribution**: Cache content close to users worldwide

```mermaid
graph TB
    USER1[User in India]
    USER2[User in USA]
    USER3[User in Europe]
    
    USER1 --> EDGE1[CDN Edge<br/>Mumbai]
    USER2 --> EDGE2[CDN Edge<br/>Virginia]
    USER3 --> EDGE3[CDN Edge<br/>Frankfurt]
    
    EDGE1 <-->|Cache miss| ORIGIN[Origin Server<br/>Virginia]
    EDGE2 <-->|Cache miss| ORIGIN
    EDGE3 <-->|Cache miss| ORIGIN
    
    NOTE[✅ 20-40ms from edge<br/>❌ 250-300ms from origin]
    
    style EDGE1 fill:#DDF3EC
    style EDGE2 fill:#DDF3EC
    style EDGE3 fill:#DDF3EC
    style ORIGIN fill:#EAF5FD
```

#### How CDN Works

```mermaid
sequenceDiagram
    participant User
    participant CDN as CDN Edge Server
    participant Origin as Origin Server
    
    User->>CDN: Request image.jpg
    alt Cache Hit
        CDN-->>User: Return cached image (20-40ms)
    else Cache Miss
        CDN->>Origin: Fetch image.jpg
        Origin-->>CDN: Return image
        CDN->>CDN: Store in cache
        CDN-->>User: Return image
        Note over CDN: Future requests cached!
    end
```

#### What to Cache on CDN

```mermaid
graph TB
    CDN[CDN Cache]
    
    CDN --> STATIC[Static Assets<br/>Images, CSS, JS]
    CDN --> MEDIA[Media Files<br/>Videos, Audio]
    CDN --> API[Public API Responses<br/>Product listings]
    CDN --> HTML[HTML Pages<br/>Landing pages]
    
    style CDN fill:#EAF5FD
    style STATIC fill:#DDF3EC
    style MEDIA fill:#DDF3EC
    style API fill:#FFF6C9
    style HTML fill:#FFF6C9
```

✅ **Best For**:
- Static media (images, videos, CSS, JavaScript)
- Public API responses
- HTML pages for public content
- Global user base

**Technologies**: Cloudflare, Fastly, Akamai, AWS CloudFront

> **💡 Interview Tip**: Introduce CDN when your system serves static media at scale or has global users.

---

### 3️⃣ Client-Side Caching

> **Edge of Network**: Cache data on user's device

```mermaid
graph TB
    subgraph "Client Device"
        BROWSER[Browser<br/>HTTP Cache<br/>localStorage]
        MOBILE[Mobile App<br/>Local Storage<br/>SQLite]
    end
    
    subgraph "Examples"
        EX1[Downloaded images]
        EX2[API responses]
        EX3[User preferences]
        EX4[Offline data<br/>Strava runs]
    end
    
    BROWSER --> EX1
    BROWSER --> EX2
    MOBILE --> EX3
    MOBILE --> EX4
    
    style BROWSER fill:#EAF5FD
    style MOBILE fill:#EAF5FD
    style EX4 fill:#DDF3EC
```

#### HTTP Caching Headers

```mermaid
sequenceDiagram
    participant Browser
    participant Server
    
    Browser->>Server: GET /logo.png
    Server-->>Browser: 200 OK<br/>Cache-Control: max-age=86400<br/>ETag: "abc123"
    Note over Browser: Cache for 24 hours
    
    Browser->>Browser: Request /logo.png again
    Note over Browser: Within 24h - serve from cache
    Browser-->>Browser: Cached logo.png
    
    Note over Browser: After 24h
    Browser->>Server: GET /logo.png<br/>If-None-Match: "abc123"
    alt Not Modified
        Server-->>Browser: 304 Not Modified
    else Modified
        Server-->>Browser: 200 OK (new content)
    end
```

✅ **Pros**:
- Zero network latency
- Reduced server load
- Works offline

❌ **Cons**:
- Limited control from backend
- Difficult cache invalidation
- Data can go stale
- Storage limitations

**Use Cases**:
- Browser caching (images, scripts)
- Mobile app offline mode
- User preferences/settings
- Frequently accessed static content

---

### 4️⃣ In-Process Caching

> **Application Memory**: Cache inside the application process

```mermaid
graph TB
    subgraph "Application Server 1"
        APP1[Application Code]
        LOCAL1[Local Cache<br/>HashMap/LRU]
        APP1 --> LOCAL1
    end
    
    subgraph "Application Server 2"
        APP2[Application Code]
        LOCAL2[Local Cache<br/>HashMap/LRU]
        APP2 --> LOCAL2
    end
    
    subgraph "Application Server 3"
        APP3[Application Code]
        LOCAL3[Local Cache<br/>HashMap/LRU]
        APP3 --> LOCAL3
    end
    
    NOTE[⚠️ Each server has<br/>independent cache]
    
    style LOCAL1 fill:#DDF3EC
    style LOCAL2 fill:#DDF3EC
    style LOCAL3 fill:#DDF3EC
```

#### Performance Comparison

```mermaid
graph LR
    ACCESS[Data Access Speed]
    
    ACCESS --> IP[In-Process Cache<br/>~0.01ms]
    ACCESS --> REDIS[Redis Cache<br/>~1ms]
    ACCESS --> DB[Database<br/>~50ms]
    
    style IP fill:#DDF3EC
    style REDIS fill:#FFF6C9
    style DB fill:#FCE5EA
```

✅ **Best For**:
- Configuration values
- Feature flags
- Small reference datasets
- Hot keys (frequently accessed)
- Rate limiting counters
- Precomputed values

❌ **Limitations**:
- Not shared across servers
- Inconsistency between instances
- Limited memory per process
- Cache invalidation complexity

> **💡 Interview Tip**: Mention in-process caching only as an optimization layer AFTER introducing external cache.

---

## 🏗️ Cache Architectures

```mermaid
mindmap
    root((Cache Patterns))
        Cache-Aside
            Most common
            Lazy loading
            Default choice
        Write-Through
            Sync to DB
            Slower writes
            Fresh data
        Write-Behind
            Async to DB
            Fast writes
            Data loss risk
        Read-Through
            Cache manages DB
            Centralized logic
            Less common
```

---

### 1️⃣ Cache-Aside (Lazy Loading)

> **Most Common Pattern**: Application manages both cache and database

```mermaid
sequenceDiagram
    participant App
    participant Cache as Redis Cache
    participant DB as Database
    
    Note over App: Read Request
    App->>Cache: GET user:123
    
    alt Cache Hit
        Cache-->>App: Return cached data (1ms)
    else Cache Miss
        Cache-->>App: NULL
        App->>DB: SELECT * FROM users WHERE id=123
        DB-->>App: Return user data (50ms)
        App->>Cache: SET user:123, data
        App-->>App: Return user data
    end
    
    Note over App: Write Request
    App->>DB: UPDATE users SET name='John'
    DB-->>App: OK
    App->>Cache: DEL user:123
    Note over Cache: Next read will fetch fresh data
```

#### Implementation Flow

```mermaid
flowchart TB
    START[Request Data]
    
    START --> CHECK[Check Cache]
    CHECK --> HIT{Cache Hit?}
    
    HIT -->|Yes| RETURN1[Return Cached Data]
    HIT -->|No| QUERY[Query Database]
    
    QUERY --> STORE[Store in Cache]
    STORE --> RETURN2[Return Data]
    
    RETURN1 --> END[Response]
    RETURN2 --> END
    
    style CHECK fill:#EAF5FD
    style RETURN1 fill:#DDF3EC
    style QUERY fill:#FFF6C9
```

✅ **Pros**:
- Simple to implement
- Cache only what's needed
- Lean cache memory usage
- Application has full control

❌ **Cons**:
- Cache miss adds latency
- Potential for stale data
- Thundering herd on popular keys

**When to Use**: Default choice for most caching scenarios

> **💡 Interview Tip**: If you only remember ONE caching pattern, make it cache-aside!

---

### 2️⃣ Write-Through Caching

> **Synchronous Writes**: Cache writes to database before acknowledging

```mermaid
sequenceDiagram
    participant App
    participant Cache as Cache Layer
    participant DB as Database
    
    App->>Cache: WRITE user:123, data
    Note over Cache: Cache layer handles DB write
    Cache->>Cache: Store in cache
    Cache->>DB: Write to database
    DB-->>Cache: OK
    Cache-->>App: Write complete
    
    Note over App,DB: Read is simple
    App->>Cache: READ user:123
    Cache-->>App: Return cached data
```

#### Write-Through vs Cache-Aside

```mermaid
graph TB
    subgraph "Cache-Aside"
        CA_APP[Application]
        CA_CACHE[Cache]
        CA_DB[(Database)]
        
        CA_APP -->|1. Write| CA_DB
        CA_APP -->|2. Invalidate| CA_CACHE
    end
    
    subgraph "Write-Through"
        WT_APP[Application]
        WT_CACHE[Cache Layer]
        WT_DB[(Database)]
        
        WT_APP -->|Write| WT_CACHE
        WT_CACHE -->|Sync write| WT_DB
    end
    
    style CA_APP fill:#FFF6C9
    style WT_CACHE fill:#DDF3EC
```

✅ **Pros**:
- Cache always has fresh data
- Simpler consistency model
- No stale reads

❌ **Cons**:
- Slower writes (waits for DB)
- Can pollute cache with unread data
- Still has dual-write consistency issues
- Requires specialized infrastructure

**When to Use**: Reads must always return fresh data, can tolerate slower writes

---

### 3️⃣ Write-Behind (Write-Back) Caching

> **Asynchronous Writes**: Cache writes to database in background

```mermaid
sequenceDiagram
    participant App
    participant Cache
    participant Queue as Write Queue
    participant DB as Database
    
    App->>Cache: WRITE user:123, data
    Cache->>Cache: Store in cache
    Cache-->>App: OK (fast!)
    Cache->>Queue: Queue for DB write
    
    Note over Queue,DB: Background Process
    Queue->>DB: Batch write to database
    DB-->>Queue: OK
```

#### Architecture

```mermaid
graph TB
    APP[Application]
    CACHE[Cache Layer]
    BUFFER[Write Buffer<br/>Batch Queue]
    DB[(Database)]
    
    APP -->|Write| CACHE
    CACHE -->|Async| BUFFER
    BUFFER -->|Batch writes| DB
    
    NOTE[⚡ Fast writes<br/>⚠️ Data loss risk if cache crashes]
    
    style CACHE fill:#DDF3EC
    style BUFFER fill:#FFF6C9
    style NOTE fill:#FCE5EA
```

✅ **Pros**:
- Very fast writes
- Reduced database write load
- Can batch multiple writes
- High write throughput

❌ **Cons**:
- **Data loss risk** if cache crashes
- Eventual consistency
- Complex error handling
- Not suitable for critical data

**When to Use**: 
- High write throughput needed
- Eventual consistency acceptable
- Analytics and metrics pipelines
- Log aggregation systems

---

### 4️⃣ Read-Through Caching

> **Cache as Proxy**: Cache manages database reads

```mermaid
sequenceDiagram
    participant App
    participant Cache as Smart Cache
    participant DB as Database
    
    App->>Cache: GET user:123
    
    alt Cache Hit
        Cache-->>App: Return cached data
    else Cache Miss
        Note over Cache: Cache handles DB fetch
        Cache->>DB: Query database
        DB-->>Cache: Return data
        Cache->>Cache: Store in cache
        Cache-->>App: Return data
    end
    
    Note over App,DB: App never talks to DB directly
```

#### Comparison with Cache-Aside

```mermaid
graph TB
    subgraph "Cache-Aside"
        CA_APP[Application<br/>Manages cache & DB]
        CA_CACHE[Dumb Cache]
        CA_DB[(Database)]
        
        CA_APP <--> CA_CACHE
        CA_APP <--> CA_DB
    end
    
    subgraph "Read-Through"
        RT_APP[Application<br/>Only knows cache]
        RT_CACHE[Smart Cache<br/>Manages DB]
        RT_DB[(Database)]
        
        RT_APP <--> RT_CACHE
        RT_CACHE <--> RT_DB
    end
    
    style CA_APP fill:#FFF6C9
    style RT_CACHE fill:#DDF3EC
```

✅ **Pros**:
- Centralized caching logic
- Application code simpler
- Works well with write-through

❌ **Cons**:
- Requires specialized cache service
- Less common in practice
- Less control for application

**Examples**:
- CDN (read-through for static content)
- Some caching libraries
- Specialized cache proxies

> **💡 Interview Tip**: Read-through is less common than cache-aside for application-level caching. Mention for CDNs only.

---

## 🔄 Cache Eviction Policies

```mermaid
graph TB
    FULL[Cache Memory Full]
    
    FULL --> Q{Which Entry<br/>to Evict?}
    
    Q --> LRU[LRU<br/>Least Recently Used]
    Q --> LFU[LFU<br/>Least Frequently Used]
    Q --> FIFO[FIFO<br/>First In First Out]
    Q --> TTL[TTL<br/>Time To Live]
    
    LRU --> LRU_DESC[Evict oldest access<br/>✅ Default choice]
    LFU --> LFU_DESC[Evict lowest frequency<br/>✅ For trending content]
    FIFO --> FIFO_DESC[Evict oldest insert<br/>❌ Rarely used]
    TTL --> TTL_DESC[Evict expired entries<br/>✅ Combined with others]
    
    style FULL fill:#EAF5FD
    style LRU fill:#DDF3EC
    style LFU fill:#FFF6C9
    style FIFO fill:#FCE5EA
    style TTL fill:#DDF3EC
```

---

### 1️⃣ LRU (Least Recently Used)

> **Most Common**: Evict items not accessed for longest time

```mermaid
graph LR
    subgraph "LRU Cache State"
        HEAD[Most Recent]
        N1[user:5<br/>accessed 1s ago]
        N2[user:3<br/>accessed 5s ago]
        N3[user:7<br/>accessed 10s ago]
        TAIL[Least Recent<br/>user:1<br/>accessed 30s ago]
        
        HEAD --> N1 --> N2 --> N3 --> TAIL
    end
    
    NEW[New access:<br/>user:3]
    NEW --> MOVE[Move to front]
    
    EVICT[Cache full?<br/>Evict from tail]
    TAIL -.->|Evicted| EVICT
    
    style HEAD fill:#DDF3EC
    style TAIL fill:#FCE5EA
    style NEW fill:#EAF5FD
```

**Implementation**: Linked list + hash map for O(1) access and eviction

✅ **Best For**:
- General-purpose caching
- Temporal locality (recent data used again)
- Most workloads

**Example**: Redis default eviction policy

---

### 2️⃣ LFU (Least Frequently Used)

> **Frequency-Based**: Evict items with lowest access count

```mermaid
graph TB
    subgraph "LFU Cache State"
        K1[user:1<br/>accessed 100 times]
        K2[user:2<br/>accessed 50 times]
        K3[user:3<br/>accessed 10 times]
        K4[user:4<br/>accessed 2 times]
    end
    
    FULL[Cache Full]
    FULL -->|Evict lowest| K4
    
    NOTE[✅ Trending content stays<br/>❌ New items easily evicted]
    
    style K1 fill:#DDF3EC
    style K2 fill:#DDF3EC
    style K3 fill:#FFF6C9
    style K4 fill:#FCE5EA
```

✅ **Best For**:
- Trending content (videos, posts)
- Long-term popularity patterns
- Top playlists, popular products

❌ **Drawback**: New items hard to cache (low frequency initially)

---

### 3️⃣ FIFO (First In First Out)

> **Queue-Based**: Evict oldest insertion

```mermaid
graph LR
    QUEUE[Cache Queue]
    
    OLDEST[user:1<br/>Inserted first] --> MID[user:2] --> NEWEST[user:3<br/>Inserted last]
    
    EVICT[Full?<br/>Evict oldest]
    OLDEST -.->|Out| EVICT
    
    style OLDEST fill:#FCE5EA
    style NEWEST fill:#DDF3EC
```

❌ **Rarely Used**: Ignores usage patterns, may evict hot items

**Example**: Simple queue for non-critical caching

---

### 4️⃣ TTL (Time To Live)

> **Time-Based**: Expire entries after specified duration

```mermaid
sequenceDiagram
    participant App
    participant Cache
    
    App->>Cache: SET user:123, data, TTL=300s
    Note over Cache: Cached with 5min TTL
    
    Note over Cache: Time passes...
    
    Note over Cache: After 5 minutes
    Cache->>Cache: Auto-delete user:123
    
    App->>Cache: GET user:123
    Cache-->>App: NULL (expired)
```

#### TTL Strategy

```mermaid
graph TB
    DATA[Data Type]
    
    DATA --> STATIC[Static Content]
    DATA --> DYNAMIC[Dynamic Content]
    DATA --> SESSION[Session Data]
    
    STATIC --> TTL1[TTL: 1 day]
    DYNAMIC --> TTL2[TTL: 5-60 minutes]
    SESSION --> TTL3[TTL: 30 minutes]
    
    style STATIC fill:#DDF3EC
    style DYNAMIC fill:#FFF6C9
    style SESSION fill:#EAF5FD
```

✅ **Best For**:
- Ensuring data freshness
- Session tokens
- API responses
- Temporary data

**Often Combined**: TTL + LRU (expire old data, evict least recent when full)

---

## ⚠️ Common Caching Problems

```mermaid
mindmap
    root((Cache Problems))
        Cache Stampede
            Popular key expires
            Thousands of DB queries
            Request coalescing
        Cache Consistency
            Stale data
            Invalidation strategy
            Eventual consistency
        Hot Keys
            Single key overloaded
            Replicate hot keys
            Local cache layer
```

---

### 1️⃣ Cache Stampede (Thundering Herd)

> **Problem**: Popular cache entry expires, causing DB overload

```mermaid
sequenceDiagram
    participant Users as 1000 Users
    participant Cache
    participant DB as Database
    
    Note over Cache: Popular key expires at 12:01:00
    
    Users->>Cache: GET feed:homepage (x1000)
    Cache-->>Users: NULL (expired)
    
    Note over Users,DB: All users hit DB simultaneously!
    Users->>DB: Query homepage feed (x1000)
    Note over DB: 💥 Database overload!
    DB-->>Users: Slow/timeout responses
```

#### Without Protection

```mermaid
graph TB
    EXPIRE[Cache Entry Expires]
    
    EXPIRE --> REQ1[Request 1 → DB]
    EXPIRE --> REQ2[Request 2 → DB]
    EXPIRE --> REQ3[Request 3 → DB]
    EXPIRE --> REQN[Request N → DB]
    
    DB[(Database<br/>💥 Overloaded)]
    
    REQ1 --> DB
    REQ2 --> DB
    REQ3 --> DB
    REQN --> DB
    
    style DB fill:#FCE5EA
```

#### Solution 1: Request Coalescing (Single Flight)

```mermaid
sequenceDiagram
    participant R1 as Request 1
    participant R2 as Request 2-1000
    participant Lock as Single Flight Lock
    participant Cache
    participant DB
    
    R1->>Lock: Acquire lock
    Lock-->>R1: Granted
    R1->>DB: Query database
    
    R2->>Lock: Try acquire lock
    Lock-->>R2: Wait...
    
    DB-->>R1: Return data
    R1->>Cache: SET feed:homepage
    R1->>Lock: Release lock
    R1-->>R1: Return data
    
    Lock-->>R2: Proceed
    R2->>Cache: GET feed:homepage
    Cache-->>R2: Return cached data ✅
```

#### Solution 2: Probabilistic Early Expiration

```mermaid
graph TB
    CHECK[Check Cache]
    
    CHECK --> TTL{TTL Remaining?}
    
    TTL -->|> 10%| RETURN[Return Cached]
    TTL -->|< 10%| PROB{Random < 0.5?}
    
    PROB -->|Yes| REFRESH[Refresh Cache<br/>Proactively]
    PROB -->|No| RETURN
    
    REFRESH --> RETURN
    
    style CHECK fill:#EAF5FD
    style REFRESH fill:#DDF3EC
```

**Solutions**:
1. ✅ **Request Coalescing**: Only one request rebuilds cache, others wait
2. ✅ **Cache Warming**: Refresh popular keys before expiration
3. ✅ **Probabilistic Early Expiration**: Randomly refresh before TTL expires
4. ✅ **Long TTL with manual invalidation**: Invalidate on writes, not time

---

### 2️⃣ Cache Consistency

> **Problem**: Cache and database show different values

```mermaid
sequenceDiagram
    participant User
    participant App
    participant Cache
    participant DB
    
    Note over User,DB: User updates profile picture
    
    User->>App: Update profile
    App->>DB: UPDATE users SET photo='new.jpg'
    DB-->>App: OK
    
    Note over Cache: ⚠️ Cache still has old value!
    
    User->>App: View profile
    App->>Cache: GET user:123
    Cache-->>App: photo='old.jpg' (stale!)
    App-->>User: Show OLD photo ❌
```

#### Consistency Problem Timeline

```mermaid
graph LR
    T0[T0: Cache has<br/>photo='old.jpg']
    T1[T1: DB updated to<br/>photo='new.jpg']
    T2[T2: Cache still<br/>photo='old.jpg'<br/>INCONSISTENT!]
    T3[T3: Cache invalidated<br/>or expired]
    T4[T4: Consistency<br/>restored]
    
    T0 --> T1 --> T2 --> T3 --> T4
    
    style T2 fill:#FCE5EA
    style T4 fill:#DDF3EC
```

#### Solution Strategies

```mermaid
flowchart TB
    START[Write Operation]
    
    START --> S1[Update Database]
    S1 --> S2{Consistency<br/>Strategy?}
    
    S2 -->|Invalidate| INV[Delete Cache Entry<br/>Next read fetches fresh]
    S2 -->|Update| UPD[Update Cache<br/>Keep in sync]
    S2 -->|TTL| TTL[Short TTL<br/>Accept staleness]
    S2 -->|Accept| ACC[Eventual Consistency<br/>Tolerate delay]
    
    style INV fill:#DDF3EC
    style UPD fill:#FFF6C9
    style TTL fill:#FFF6C9
    style ACC fill:#FFF6C9
```

**Solutions**:

1. **Cache Invalidation on Writes** (Most Common):
```python
# Update flow
db.update(user_id, new_data)
cache.delete(f"user:{user_id}")  # Force refresh on next read
```

2. **Short TTL for Stale Tolerance**:
```python
cache.set(f"user:{user_id}", data, ttl=60)  # Max 60s staleness
```

3. **Accept Eventual Consistency**:
- Feeds, metrics, analytics can tolerate slight staleness
- Trade-off: Better performance for acceptable consistency

---

### 3️⃣ Hot Keys

> **Problem**: Single cache key receives massive traffic

```mermaid
graph TB
    subgraph "Problem: Single Hot Key"
        USERS[Millions of Users]
        KEY[user:taylorswift<br/>🔥 HOT KEY]
        SHARD[Single Redis Shard<br/>💥 Overloaded]
        
        USERS -->|All requests| KEY
        KEY --> SHARD
    end
    
    NOTE[⚠️ One key bottlenecks<br/>entire Redis node]
    
    style KEY fill:#FCE5EA
    style SHARD fill:#FCE5EA
```

#### Example: Viral Content

```
Taylor Swift posts on Twitter
→ user:taylorswift key receives 1M requests/second
→ Single Redis shard can't handle load
→ High latency, dropped requests
```

#### Solution 1: Replicate Hot Keys

```mermaid
graph TB
    LB[Load Balancer]
    
    HOT1[user:taylorswift:1<br/>Replica 1]
    HOT2[user:taylorswift:2<br/>Replica 2]
    HOT3[user:taylorswift:3<br/>Replica 3]
    
    LB --> HOT1
    LB --> HOT2
    LB --> HOT3
    
    NOTE[✅ Distribute load<br/>across replicas]
    
    style LB fill:#EAF5FD
    style HOT1 fill:#DDF3EC
    style HOT2 fill:#DDF3EC
    style HOT3 fill:#DDF3EC
```

#### Solution 2: Local In-Process Cache

```mermaid
graph TB
    subgraph "Application Servers"
        APP1[App Server 1<br/>Local cache: hot keys]
        APP2[App Server 2<br/>Local cache: hot keys]
        APP3[App Server 3<br/>Local cache: hot keys]
    end
    
    REDIS[Redis<br/>Reduced load]
    
    APP1 -.->|Rare refresh| REDIS
    APP2 -.->|Rare refresh| REDIS
    APP3 -.->|Rare refresh| REDIS
    
    style APP1 fill:#DDF3EC
    style APP2 fill:#DDF3EC
    style APP3 fill:#DDF3EC
```

**Solutions**:
1. ✅ **Replicate Hot Keys**: Store same value on multiple cache nodes
2. ✅ **Local In-Process Cache**: Keep extremely hot values in application memory
3. ✅ **Rate Limiting**: Throttle abusive traffic patterns
4. ✅ **CDN Layer**: Move hot static content to CDN

---

## 🏭 Production Caching Tricks

### Multi-Tier Caching (L1 + L2)

Netflix, Lyft, and Uber run two cache layers to get near-zero latency for their hottest keys:

```mermaid
graph LR
    REQUEST[Request]

    REQUEST --> L1[L1: In-Process Cache<br/>~10K entries, 0.01ms<br/>Caffeine / Guava]
    L1 -->|L1 miss| L2[L2: Redis Cluster<br/>Millions of entries, 1ms]
    L2 -->|L2 miss| DB[(Database<br/>50ms)]

    NOTE[99% hit L1 or L2<br/>DB sees <1% of traffic]

    style L1 fill:#DDF3EC
    style L2 fill:#FFF6C9
    style DB fill:#FCE5EA
```

```python
class TwoTierCache:
    def __init__(self):
        self.l1 = TTLCache(maxsize=10_000, ttl=30)    # 30s in-process
        self.l2 = redis.Redis()                         # External Redis

    def get(self, key):
        # L1 hit — near zero latency
        if key in self.l1:
            return self.l1[key]

        # L2 hit — ~1ms
        val = self.l2.get(key)
        if val:
            self.l1[key] = val    # Populate L1
            return val

        # DB hit — ~50ms
        val = db.fetch(key)
        self.l2.setex(key, 600, val)   # 10min in Redis
        self.l1[key] = val             # 30s in-process
        return val
```

**Netflix** uses this exact pattern with EVCache (Memcached) as L2. Their L1 cache (in each JVM) absorbs 90%+ of read traffic.

---

### TTL Jitter — Prevent Cache Avalanche

Never set all keys to the same TTL. When a deployment happens or a batch expires together, every key expires simultaneously → database thundering herd.

```python
import random

BASE_TTL = 600  # 10 minutes

def set_with_jitter(redis, key, value, base_ttl=BASE_TTL):
    # Add ±10% random jitter
    jitter = random.randint(0, base_ttl // 10)
    ttl = base_ttl + jitter
    redis.setex(key, ttl, value)

# Result: keys expire between 600-660 seconds
# → staggered cache misses → DB load is spread out
```

**Production rule**: Always add 10-20% random jitter to TTLs for any large batch of cached objects.

---

### Cache Penetration — Negative Caching

**Problem**: Users query for non-existent IDs (e.g., deleted users, invalid product IDs). Every request misses the cache and hits the DB.

```mermaid
sequenceDiagram
    participant Attacker
    participant Cache
    participant DB

    loop 10,000 times
        Attacker->>Cache: GET user:999999 (doesn't exist)
        Cache-->>Attacker: NULL (miss)
        Attacker->>DB: SELECT * FROM users WHERE id=999999
        DB-->>Attacker: Empty result — but DB was hit!
    end

    Note over DB: 💥 DB overloaded by "phantom" queries
```

**Solution: Cache the negative result**:

```python
NEGATIVE_SENTINEL = "__NOT_FOUND__"
NEGATIVE_TTL = 60  # 1 minute

def get_user(user_id):
    cached = redis.get(f"user:{user_id}")

    if cached == NEGATIVE_SENTINEL:
        return None  # Known miss — don't hit DB

    if cached is not None:
        return deserialize(cached)

    # DB query
    user = db.get_user(user_id)

    if user is None:
        # Cache the negative result with SHORT TTL
        redis.setex(f"user:{user_id}", NEGATIVE_TTL, NEGATIVE_SENTINEL)
        return None

    redis.setex(f"user:{user_id}", 600, serialize(user))
    return user
```

**Bloom filter alternative**: Facebook uses Bloom filters to cheaply answer "does this key definitely NOT exist?" without DB queries. False positive rate ~1% is acceptable.

---

### Cache Warming — Prevent Cold Start

After a deployment or Redis restart, you have an empty cache. First minutes see 100% miss rate:

```mermaid
graph TB
    COLD[Cold Cache After Deploy]

    COLD --> S1[Strategy 1: Lazy Warming<br/>Cache fills naturally as users request data<br/>⚠️ Slow — first users get DB latency]

    COLD --> S2[Strategy 2: Proactive Warming<br/>Background job pre-populates hot keys before traffic hits<br/>✅ Fast — no cold start penalty]

    COLD --> S3[Strategy 3: Snapshot Restore<br/>Restore Redis RDB snapshot from before deploy<br/>✅ Instant — if compatible with new code]

    style S1 fill:#FFF6C9
    style S2 fill:#DDF3EC
    style S3 fill:#DDF3EC
```

```python
# Proactive warming — run before deploying new instances
def warm_cache():
    # Get top 10,000 most-accessed user IDs from analytics
    hot_user_ids = analytics.get_top_users(limit=10_000)

    for user_id in hot_user_ids:
        user = db.get_user(user_id)
        redis.setex(f"user:{user_id}", 600, serialize(user))
        time.sleep(0.001)  # Throttle to not overwhelm DB
```

**Twitter** warms timeline caches for active users on deploys. **Instagram** pre-warms feed caches for returning users.

---

### Cache Key Design

Good key design prevents collisions, enables monitoring, and supports versioning:

```python
# ❌ Bad: Collisions, no namespace, no versioning
redis.set("user_123", data)
redis.set("123", data)  # Collides with user 123?

# ✅ Good: Namespaced, versioned, clear
KEY_VERSION = "v2"

def cache_key(entity_type, entity_id, field=None):
    parts = [KEY_VERSION, entity_type, str(entity_id)]
    if field:
        parts.append(field)
    return ":".join(parts)

# Examples:
# "v2:user:123"
# "v2:user:123:profile"
# "v2:feed:456:home"
# "v2:product:789:inventory"
```

**Version prefix trick**: When you change your data schema, increment `KEY_VERSION`. All old keys become unreachable (and eventually evicted by LRU) without needing explicit invalidation.

---

### Redis Data Structures for Common Patterns

Redis isn't just key-value. Using the right data structure is 10-100x more memory efficient:

```python
# ❌ Storing full JSON objects for a leaderboard
redis.set("score:user:1", json.dumps({"user_id": 1, "score": 9500}))
redis.set("score:user:2", json.dumps({"user_id": 2, "score": 8200}))
# Getting top 10 requires reading all keys + sorting in app

# ✅ Redis sorted set for leaderboard
redis.zadd("leaderboard:global", {
    "user:1": 9500,
    "user:2": 8200,
    "user:3": 7100,
})
# Get top 10 in O(log N + K): already sorted!
redis.zrevrange("leaderboard:global", 0, 9, withscores=True)

# ✅ Redis hash for user profile (vs JSON string)
redis.hset("user:123", mapping={
    "name": "Alice",
    "email": "alice@example.com",
    "premium": "1",
})
# Update just one field without fetching full object
redis.hset("user:123", "premium", "0")

# ✅ Redis set for "who follows who"
redis.sadd("followers:user:123", "user:456", "user:789")
redis.sismember("followers:user:123", "user:456")  # O(1) check
```

---

### Production Monitoring Metrics

Your cache is healthy only if you're watching these:

| Metric | Target | Action if Violated |
|--------|--------|--------------------|
| **Hit Rate** | > 90% | Add more cache, fix key design |
| **Eviction Rate** | < 5%/min | Increase Redis memory |
| **P99 Latency** | < 5ms | Check network, cluster health |
| **Memory Usage** | < 80% | Scale Redis or reduce TTLs |
| **Connected Clients** | < 80% of `maxclients` | Tune connection pools |

```bash
# Redis stats in production
redis-cli info stats | grep -E "keyspace_hits|keyspace_misses|evicted_keys"

# Hit rate calculation
hit_rate = hits / (hits + misses) * 100
# Target: > 90%

# Redis INFO memory
redis-cli info memory | grep -E "used_memory_human|mem_fragmentation_ratio"
```

---

## 🌍 Real-World Company Examples

```mermaid
graph TB
    subgraph "Netflix — EVCache"
        N1[Multi-tier: JVM L1 + Memcached L2]
        N2[~2 trillion cache hits/day]
        N3[Saved ~99% of metadata DB calls]
    end

    subgraph "Twitter — Twemcache"
        T1[Timeline cache: precomputed fan-out]
        T2[Hot keys replicated across shards]
        T3[Redis for rate limiting, Lua scripts]
    end

    subgraph "Facebook — Memcached + TAO"
        F1[TAO: Read-through cache for social graph]
        F2["Cache invalidation via McSqueal (MySQL binlog)"]
        F3[Thundering herd protection: lease tokens]
    end

    subgraph "Discord — Redis"
        D1[Users online status: Redis sets]
        D2[Guild member lists: Redis sorted sets]
        D3[Moved hot guilds to separate Redis shards]
    end

    style N1 fill:#EAF5FD
    style T1 fill:#FFF6C9
    style F1 fill:#DDF3EC
    style D1 fill:#FCE5EA
```

### Facebook's Lease Token (Thundering Herd Solution)

Facebook published this pattern to handle cache stampedes at scale:

```
1. Client 1 misses cache for key K
2. Cache returns a LEASE TOKEN (unique ID) to Client 1
   "You have permission to fetch from DB"
3. Clients 2, 3, 4 also miss key K
4. Cache tells Clients 2-N: "WAIT — a lease is outstanding"
5. Client 1 fetches from DB, writes to cache
6. Clients 2-N retry and get the cached value
```

This prevents thousands of simultaneous DB queries for one expired key — exactly what `singleflight` in Go and Java's Guava `LoadingCache` implement.

---

## 🎤 Caching in System Design Interviews

### When to Bring Up Caching

```mermaid
flowchart TB
    START[System Design]
    
    START --> CHECK{Caching<br/>Needed?}
    
    CHECK -->|Read-heavy<br/>10M+ reads/day| YES1[✅ Bring up caching]
    CHECK -->|Expensive queries<br/>200ms+ per query| YES2[✅ Bring up caching]
    CHECK -->|High DB CPU<br/>80%+ utilization| YES3[✅ Bring up caching]
    CHECK -->|Latency requirements<br/>Sub-10ms needed| YES4[✅ Bring up caching]
    
    CHECK -->|Low traffic<br/>Simple queries| NO[❌ Not needed yet]
    
    style YES1 fill:#DDF3EC
    style YES2 fill:#DDF3EC
    style YES3 fill:#DDF3EC
    style YES4 fill:#DDF3EC
    style NO fill:#FCE5EA
```

### Interview Framework

```mermaid
graph TB
    STEP1[1. Identify Bottleneck]
    STEP2[2. Decide What to Cache]
    STEP3[3. Choose Architecture]
    STEP4[4. Set Eviction Policy]
    STEP5[5. Address Downsides]
    
    STEP1 --> STEP2 --> STEP3 --> STEP4 --> STEP5
    
    STEP1 --> D1[Database load?<br/>Query latency?<br/>Expensive computation?]
    STEP2 --> D2[Frequently read?<br/>Rarely changes?<br/>Expensive to fetch?]
    STEP3 --> D3[Cache-aside<br/>Write-through?<br/>CDN for media?]
    STEP4 --> D4[LRU + TTL<br/>How long to cache?]
    STEP5 --> D5[Cache failures?<br/>Invalidation strategy?<br/>Hot keys?]
    
    style STEP1 fill:#EAF5FD
    style STEP2 fill:#EAF5FD
    style STEP3 fill:#DDF3EC
    style STEP4 fill:#FFF6C9
    style STEP5 fill:#FCE5EA
```

### Example Interview Script

**1. Identify Bottleneck**:
> "We're serving 10M daily active users, each making 20 requests per day. That's 200M reads hitting the database. Even with indexes, we're looking at 20-50ms per query. A cache drops that to under 2ms and takes most load off the database."

**2. Decide What to Cache**:
> "We'll cache user profiles since they're read on every page load but only updated when users edit settings. We'll also cache the trending posts feed since it's computed from expensive aggregations but only needs to refresh every minute."

**3. Choose Architecture**:
> "I'll use cache-aside with Redis. On a read, we check Redis first. If it's there, return it. If not, query the database, store in Redis with a TTL, and return it."

**4. Set Eviction Policy**:
> "We'll use LRU eviction with a 10-minute TTL on user profiles. That keeps the cache from growing unbounded while ensuring profiles don't get too stale."

**5. Address Downsides**:
> "When a user updates their profile, we'll delete the cache entry so the next read fetches fresh data. If Redis is unavailable, requests fall back to the database with circuit breakers to prevent overload."

---

## 🎓 Key Takeaways

```mermaid
mindmap
    root((Caching Essentials))
        Why Cache
            50x latency improvement
            Reduce DB load
            Handle high traffic
        Where to Cache
            External Redis default
            CDN for static media
            In-process for hot keys
        How to Cache
            Cache-aside default
            Invalidate on writes
            LRU + TTL eviction
        Problems
            Cache stampede
            Stale data
            Hot keys
```

### Decision Matrix

| Scenario | Cache Type | Pattern | TTL |
|----------|------------|---------|-----|
| User profiles | External (Redis) | Cache-aside | 10 min |
| Static images | CDN | Read-through | 24 hours |
| Trending feed | External (Redis) | Cache-aside | 1 min |
| Config values | In-process | N/A | 5 min |
| Session data | External (Redis) | Cache-aside | 30 min |
| Analytics data | External (Redis) | Write-behind | N/A |

### Quick Reference

```mermaid
graph TB
    Q[Need Caching?]
    
    Q --> Q1{Type of data?}
    
    Q1 -->|User data<br/>API responses| EXT[External Cache<br/>Redis + Cache-Aside<br/>LRU + TTL]
    
    Q1 -->|Images<br/>Videos<br/>Static files| CDN_C[CDN<br/>Cloudflare/Fastly<br/>Long TTL]
    
    Q1 -->|Config<br/>Feature flags| PROC[In-Process<br/>Local HashMap<br/>Short TTL]
    
    style EXT fill:#DDF3EC
    style CDN_C fill:#DDF3EC
    style PROC fill:#DDF3EC
```

---

## 📝 Conclusion

### Core Trade-off

```mermaid
graph LR
    CACHE[Caching]
    
    CACHE --> PROS[✅ Benefits]
    CACHE --> CONS[❌ Trade-offs]
    
    PROS --> P1[50x faster reads]
    PROS --> P2[Reduced DB load]
    PROS --> P3[Better scalability]
    
    CONS --> C1[Stale data]
    CONS --> C2[Cache invalidation]
    CONS --> C3[Additional complexity]
    
    style PROS fill:#DDF3EC
    style CONS fill:#FCE5EA
```

### Remember

> **Caching is what you do when reading from the database is too slow or too expensive.**

**Interview Strategy**:
1. ✅ Establish bottleneck FIRST (don't jump to caching)
2. ✅ Default to Redis with cache-aside
3. ✅ Explain cache keys (e.g., `user:123:profile`)
4. ✅ Choose eviction policy (LRU + TTL)
5. ✅ Address cache failures and invalidation
6. ✅ Mention CDN for static media
7. ❌ Don't cache everything - be selective!

**Most Important**:
- Cache-aside is the default pattern
- LRU + TTL is the default eviction
- Redis is the default cache
- Always address invalidation strategy

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What is a cache, and what problem does it solve?</summary>

A cache is a small, fast copy of data whose real home is a slower store, usually a database. It exists because most traffic asks for the same small set of data again and again, so keeping that set in memory saves a slow trip for most requests. For example, a user profile is read on every page load but edited rarely, so serving it from Redis at about 1ms instead of querying the database each time cuts latency and takes load off the database. Because the cache is only a copy, its entries can be evicted and rebuilt at any time. The price is that the copy can go stale.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What are a cache hit, a cache miss and the hit rate, and why does the hit rate matter so much?</summary>

A **hit** means the value was in the cache and is returned straight away. A **miss** means it was not, so the app pays the cache round trip plus the database query. The **hit rate** is hits ÷ (hits + misses), which Redis reports as `keyspace_hits` and `keyspace_misses`. It decides how much load the database still sees: at a 90% hit rate the database serves 1 read in 10, and at 99% only 1 in 100. That is also why losing the cache is dangerous, because the database suddenly takes every read.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Where can you put a cache, and which one is the default answer in an interview?</summary>

Four places: **external** (Redis or Memcached), **CDN**, **client-side** and **in-process**. Default to an **external Redis cache**. It is shared by every app server, scales on its own and supports eviction policies. The costs are about 1ms of network latency and one more system to run, which must be redundant so it is not a single point of failure. Use a CDN for static media close to users (20-40ms from the edge against 250-300ms from the origin). Use in-process only for small, extremely hot values.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · Walk me through <strong>cache-aside</strong> for reads and writes.</summary>

On a **read**, the app checks the cache. On a hit it returns the value (about 1ms including the network hop). On a miss it queries the database (a few ms for a simple indexed read, tens of ms or more for an expensive query), stores the result with a TTL and returns it. On a **write**, the app updates the database, then deletes the cache key, so the next read fetches fresh data. It is the default because it is simple, caches only what is requested, and survives a cache node failure with only extra latency. The trade-offs are extra latency on a miss, possible stale data, and a thundering herd on popular keys.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · What is the difference between expiry (TTL) and eviction?</summary>

**Expiry** removes an entry once its TTL passes, whether or not memory is tight. It exists to bound staleness, for example a 300-second TTL means a value is never more than 5 minutes old. **Eviction** removes entries only when the cache hits its memory limit, to make room, and the policy (LRU, LFU and so on) picks the victim. You normally use both. In Redis you set `maxmemory` and `maxmemory-policy`. The default policy is `noeviction`, which rejects new writes when memory is full instead of evicting, so a cache must set something like `allkeys-lru`.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · On a write, why do most designs delete the cache key instead of writing the new value into the cache?</summary>

Deleting is **idempotent** and safe to repeat, while a set can race. If two writers update the database in one order but their cache sets arrive in the other order, the cache ends up holding the older value until its TTL runs out. After a delete, the next read refills the key from the database, which holds the latest value. Facebook's memcache paper gives exactly this reason for deleting instead of updating. The cost is one guaranteed miss after each write, which matters for keys that are written very often.

</details>

### 🏗️ Where and How to Cache

<details>
<summary><strong>Q7 · Mid</strong> · The interviewer asks "should we add a cache here?" How do you decide?</summary>

Find the bottleneck first, then justify the cache with numbers. Good triggers are a read-heavy path (10M+ reads a day), expensive queries (200ms+), database CPU above 80%, or a latency target under 10ms. With low traffic and simple, indexed queries, a cache only adds invalidation problems. Saying "the database is the bottleneck, so..." beats opening with "we'll add Redis".

</details>

<details>
<summary><strong>Q8 · Senior</strong> · Why is cache-aside the default over <strong>read-through</strong>?</summary>

Both give the same read behavior. The difference is who talks to the database. In cache-aside the **application** does it and the cache is a plain store. In read-through the cache is a smart layer that loads from the database itself, so the app only knows the cache. Read-through centralizes the logic but needs a cache that can call your data source and gives the app less control. It shows up in CDNs and in cache libraries built around a loader function, such as Guava's `LoadingCache`. For a shared Redis or Memcached tier you name cache-aside, because those servers cannot query your database.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · When would you choose <strong>write-through</strong> over cache-aside, and what does it cost?</summary>

Choose it when reads must see fresh data right after a write and you can tolerate slower writes. Every write updates the database and the cache before it is acknowledged, so a read after a successful write normally sees the new value. The costs are slower writes, a cache filled with data nobody reads, and data missing from any new or replaced cache node until it is written again. It still has dual-write consistency issues, because two stores are updated and one write can fail. In practice you combine it with lazy loading for misses and a TTL to clear unread data.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · What is <strong>write-behind</strong>, and where would you refuse to use it?</summary>

The cache acknowledges the write immediately and flushes to the database in the background, often in batches. That gives very fast writes and less database write load. The risk is **data loss** if the cache crashes before the flush, plus eventual consistency and awkward error handling. Use it for analytics, metrics and log pipelines. Refuse it for critical data such as payments or orders, where an acknowledged write must not disappear.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · How do <code>Cache-Control: max-age</code>, <code>ETag</code> and a <code>304 Not Modified</code> response work together?</summary>

`max-age` says how many seconds a response stays **fresh**. Inside that window the browser or CDN reuses it without contacting the server. Once it is stale, the client **revalidates**: it sends the stored `ETag` in an `If-None-Match` header. If the resource is unchanged the server answers `304 Not Modified` with no body, and the cached copy is fresh again. Otherwise it sends `200 OK` with the new content. Revalidation still costs a round trip, but it saves resending the body.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · You cache CSS and JavaScript for a year, then ship a fix. How do users get the new file?</summary>

Change the URL, not the cache. Put a content hash or version in the file name (`app.3f9a1c.js`) and serve it with `Cache-Control: max-age=31536000, immutable`. The HTML that references it is served with a short lifetime or `no-cache`, so a deploy updates the HTML, which points at the new URL, and the old file simply stops being requested. This is **cache busting**. Purging a CDN cannot reach the copies already sitting in users' browsers, which is why changing the URL is the standard answer.

</details>

### ♻️ Eviction, TTL and Freshness

<details>
<summary><strong>Q13 · Mid</strong> · Compare LRU, LFU and FIFO eviction. Which is the usual default?</summary>

**LRU** evicts the entry not accessed for the longest time and is the default (a linked list plus a hash map gives O(1) access and eviction). **LFU** evicts the lowest access count, which suits content with lasting popularity, but new items start with a low count and get evicted easily, so Redis's LFU decays counts over time. **FIFO** evicts the oldest insert and ignores usage, so it is rarely used. In practice you combine **TTL + LRU**. Redis recommends `allkeys-lru` as a good default when a subset of keys gets most of the traffic. Its LRU is approximate: it samples a few keys (5 by default) and evicts the oldest of them, which saves memory and behaves almost like true LRU.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · Pick an eviction policy and TTL for user profiles, the trending feed and session data. Justify them.</summary>

Use LRU everywhere and vary the TTL by how fast the data changes and how wrong it may be. **User profiles**: about 10 minutes, since they are read on every page load but edited rarely, and you also delete the key on update. **Trending feed**: about 1 minute, because it is an expensive aggregation that only needs minute-level freshness. **Session data**: about 30 minutes. Static content can sit for around a day. A longer TTL raises the hit rate but widens the staleness window, and that is the trade-off to state.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · A user changes their profile photo but still sees the old one. Why, and how do you fix it?</summary>

The database was updated but the cache still holds the old value until it is invalidated or expires. Fixes, in order of preference: **invalidate on write** (delete the key so the next read refetches), a **short TTL** that caps staleness (for example 60 seconds), or **accepting eventual consistency** for data like feeds and metrics. The choice is freshness against complexity and load. Invalidation is the most common because it is cheap and precise. If the photo is a file on a CDN, also give the new photo a new URL, since deleting the Redis key does nothing to the CDN or browser copy.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · Even with "update the DB, then delete the cache key", stale data can survive. How, and what do you do about it?</summary>

There is a race. A reader misses, reads the old value from the database, then the writer updates the database and deletes the key, and finally the reader writes its old value into the cache. The stale entry now stays until the TTL runs out. Mitigations: keep a **TTL** as a backstop, use **leases** so a fill whose token was invalidated by a delete is rejected, or drive invalidation from the database's commits (Facebook's mcsqueal daemons read the statements each database commits and broadcast the deletes). You still end up with bounded staleness, not strict consistency, so say that data needing strict freshness should not rely on a cache.

</details>

<details>
<summary><strong>Q17 · Mid</strong> · How do you design cache keys, and how do you handle a schema change?</summary>

Use namespaced, readable keys such as `v2:user:123:profile`, so there are no collisions (`123` alone is ambiguous) and metrics can be grouped by entity type. Put a **version prefix** in the key. When the cached data's schema changes, bump the version. Old keys become unreachable and LRU evicts them, so you need no explicit invalidation sweep. The trade-off is a cold cache for that data right after the bump, so bump during low traffic or warm the new keys first.

</details>

### ⚡ Failure and Scale Scenarios

<details>
<summary><strong>Q18 · Senior</strong> · A hugely popular key expires and 1,000 requests hit the database at once. What is this, and how do you stop it?</summary>

It is a **cache stampede** (thundering herd). Options: **request coalescing** (single flight), where one request rebuilds the value and the rest wait for it; **cache warming**, refreshing popular keys before they expire; **probabilistic early expiration**, where requests randomly refresh the entry as the TTL nears its end; or a **long TTL with invalidation on writes**, so expiry is not the trigger, and coalesce the refill, because an invalidation also produces a miss that can start a stampede. Coalescing is the usual first answer. The trade-off is that waiting requests see added latency while the rebuild runs.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · How does Facebook's <strong>lease</strong> differ from an in-process single-flight lock?</summary>

With a lease, the **cache server itself** hands one client a 64-bit token on a miss, meaning "you may fill this key". By default it issues at most one token per key every 10 seconds, and other clients that miss in that window are told to wait briefly and retry, by which time the value is usually cached. Because the cache coordinates, it works across all app servers. An in-process single flight (Go's `singleflight`, Guava's `LoadingCache`) only collapses duplicates inside one process, so 50 app servers can still send 50 queries for one key. Facebook reports that leases cut the peak database query rate for stampede-prone keys from 17K/s to 1.3K/s. The cost is extra cache logic and a wait path in clients.

</details>

<details>
<summary><strong>Q20 · Senior</strong> · After a deploy, a whole batch of keys expires in the same second and the database spikes. What went wrong?</summary>

Every key got the same TTL, so they all expire together, a **cache avalanche**. Add **TTL jitter**: a random extra amount on top of the base TTL, for example up to 10%, so a 600s TTL becomes anything from 600s to 660s and misses spread out over time. It differs from a stampede, which is one hot key expiring, while an avalanche is many keys expiring together. Jitter costs a little extra staleness on some keys, which is almost always fine.

</details>

<details>
<summary><strong>Q21 · Senior</strong> · An attacker keeps requesting user IDs that do not exist. Every request misses the cache and hits the database. What do you do?</summary>

This is **cache penetration**. **Negative caching** stores a sentinel for "not found" with a short TTL (for example 60 seconds), so repeated bad IDs are answered from the cache. It does not help if the attacker uses a fresh random ID every time, and it fills the cache with junk. For that, put a **Bloom filter** of all existing IDs in front, which cheaply answers "definitely does not exist" without a database query. A false-positive rate around 1% is acceptable, because a false positive only means one normal lookup. The cost is keeping the filter updated on every insert, and you still rate-limit per client.

</details>

<details>
<summary><strong>Q22 · Staff</strong> · One celebrity's profile key gets 1M requests/second and overloads a single Redis shard. How do you fix it?</summary>

A **hot key** lives on one node, so adding nodes does not help. Options: **replicate the hot key** under several names (`user:x:1`, `user:x:2`, ...) and spread reads across them; add a small **in-process cache** on every app server so most reads never reach Redis; **rate-limit** abusive traffic; or push hot static content to a **CDN**. The cost is consistency. Every replica or local copy must be invalidated or expire quickly, so you accept a short staleness window for that key.

</details>

<details>
<summary><strong>Q23 · Staff</strong> · Redis restarts and the cache comes back empty during peak traffic. How do you avoid a meltdown?</summary>

An empty cache means a 100% miss rate, and the database takes the full load. Options: **proactive warming**, a background job that preloads the hottest keys (for example the top 10,000 users from analytics) with a small sleep so it does not overwhelm the database; **snapshot restore** from an RDB snapshot, which is fast but serves data as old as the snapshot and only works if the cached format still matches the new code; or **lazy warming**, which is slowest because the first users pay database latency. Pair any of them with request coalescing and a circuit breaker. Warm before shifting traffic, not after.

</details>

### 📐 Estimation and Design

<details>
<summary><strong>Q24 · Mid</strong> · 10M daily active users each make 20 requests a day. Estimate the database load and what a cache changes.</summary>

That is 200M reads a day, roughly 2,300 reads per second on average (200M ÷ 86,400), and peak will be higher. A simple indexed read costs roughly 1-5ms, and the reads worth caching (joins, aggregations, assembled profile pages) often cost tens of milliseconds under load. A cache hit costs about 0.5-1ms including the network. With a target hit rate of 90% or more, the database sees about a tenth of the reads, roughly 230 per second on average. Say that the average hides peaks, so you size for peak. Then name what to cache, such as profiles that are read constantly but edited rarely.

</details>

<details>
<summary><strong>Q25 · Staff</strong> · Your cache tier goes down. What happens, and how should the design have prepared for it?</summary>

Reads fall through to the database. If the hit rate was around 90%, the database suddenly takes about 10x its normal read load, which can topple it. Preparation: run the cache **redundantly** (it is a single point of failure otherwise), keep an **in-process L1 cache** for the hottest keys, use **circuit breakers** and request coalescing so the fallback does not stampede, and be ready to shed load. For a few failed nodes, Facebook sends misses to a small **Gutter** pool (about 1% of its memcached servers) with short-lived entries, instead of rehashing keys onto the survivors, which could overload them with hot keys. The trade-off is more layers to keep consistent.

</details>

<details>
<summary><strong>Q26 · Staff</strong> · Design a two-tier (L1 + L2) cache. What are the trade-offs?</summary>

L1 is an in-process cache in each app server: small (for example 10K entries), about 0.01ms, with a short TTL (for example 30 seconds). L2 is a shared Redis cluster with millions of entries at about 1ms and a longer TTL (10 minutes). A miss in both goes to the database (a few ms for a simple indexed read, tens of ms or more for an expensive query). On an L2 hit, populate L1. Together they serve about 99% of reads, so the database sees under 1%. The cost is consistency: each server has its own L1, so an invalidation that only deletes the Redis key can leave stale values in L1 for up to its TTL. Keep L1 TTLs short for that reason, or broadcast invalidations to every server.

</details>

### 🪤 Spot the Mistake

Each claim below is common in caching explainers, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "Redis evicts keys with LRU by default."</summary>

The default `maxmemory-policy` is `noeviction`. When memory is full, Redis returns an error for commands that add data and keeps serving reads. To use Redis as a cache you set a policy such as `allkeys-lru` (or `allkeys-lfu`) explicitly, along with `maxmemory`.

</details>

<details>
<summary><strong>M2</strong> · "Redis LRU always evicts the single least recently used key."</summary>

Redis approximates LRU. It samples a few keys (`maxmemory-samples`, 5 by default), keeps a pool of good candidates, and evicts the oldest it has seen. True LRU would need more memory per key. Redis's own tests show the approximation is close to true LRU, and raising the sample count to 10 brings it closer at some CPU cost.

</details>

<details>
<summary><strong>M3</strong> · "<code>Cache-Control: no-cache</code> stops the browser from caching the response."</summary>

`no-cache` lets the response be stored but forbids reusing it without revalidating with the server first. The directive that prevents storing is `no-store`. For data that changes often, `no-cache` with an `ETag` is usually better, because unchanged content comes back as a cheap `304`.

</details>

<details>
<summary><strong>M4</strong> · "Write-through keeps the cache and the database perfectly in sync."</summary>

It writes both stores on every write, but they are still two separate writes. If one succeeds and the other fails, they disagree. A new or replaced cache node also starts empty and misses data until it is written again. That is why write-through is usually paired with lazy loading on a miss and a TTL.

</details>

### 📖 Sources

- Redis, [Key eviction](https://redis.io/docs/latest/develop/reference/eviction/). Covers `maxmemory`, every eviction policy, `allkeys-lru` as the usual choice, hit rate from `INFO`, and the sampled LRU and LFU approximations.
- Redis, [redis.conf (self-documented example)](https://raw.githubusercontent.com/redis/redis/unstable/redis.conf). Shows that the default `maxmemory-policy` is `noeviction`.
- AWS, [Caching strategies (Amazon ElastiCache)](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/Strategies.html). Covers lazy loading (cache-aside), write-through, their failure modes and adding a TTL.
- Nishtala et al., [Scaling Memcache at Facebook (NSDI 2013)](https://www.usenix.org/system/files/conference/nsdi13/nsdi13-final170_update.pdf). Covers the look-aside cache, delete over update, leases for stale sets and thundering herds, mcsqueal invalidation and the Gutter pool.
- MDN, [HTTP caching](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Caching). Covers freshness, `max-age`, `ETag` revalidation and `304`, `no-cache` vs `no-store`, and cache busting.

---

## 📚 Related Concepts

- [Database Indexing](./DataIndexing.md) - Optimize database queries
- [Data Modeling](./DataModelling.md) - Design efficient schemas
- [Redis Deep Dive](./Redis.md) - In-memory cache internals
- [Load Balancing](./Networking.md#load-balancing) - Distribute cache traffic
- [System Design Patterns](../SystemDesign/InaHurry/CommonPatterns.md) - Scaling strategies

---

**Last Updated**: December 2024

> **💡 Final Tip**: Don't cache everything. Show you understand when caching is worth the complexity and when a well-indexed database is enough.
