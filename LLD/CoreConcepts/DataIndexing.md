# 🗂️ Database Indexing

> **Core Concept**: Database indexes are separate data structures optimized for searching that allow databases to quickly locate records without examining every row. They're essential for making queries fast and efficient.

## 📋 Table of Contents
- [Overview](#overview)
- [How Database Indexes Work](#how-database-indexes-work)
- [Types of Indexes](#types-of-indexes)
- [Index Optimization Patterns](#index-optimization-patterns)
- [Best Practices](#best-practices)

---

## 🎯 Overview

### The Problem

Imagine searching for a user's profile by email in a table with millions of records:

```mermaid
graph TB
    subgraph "Without Index - Sequential Scan"
        Q1[Query: Find email='john@example.com']
        R1[Row 1: alice@...]
        R2[Row 2: bob@...]
        R3[Row 3: ...]
        RN[Row N: john@...]
        
        Q1 --> R1
        R1 --> R2
        R2 --> R3
        R3 --> RN
        
        NOTE1[❌ Must scan ALL rows<br/>❌ Millions of disk reads<br/>❌ Painfully slow]
    end
    
    style Q1 fill:#FCE5EA
    style NOTE1 fill:#FFF6C9
```

**Without indexes**: Database checks each row sequentially - like searching through every book in a library one by one.

### The Solution

```mermaid
graph TB
    subgraph "With Index - Direct Lookup"
        Q2[Query: Find email='john@example.com']
        IDX[Email Index<br/>B-Tree Structure]
        TARGET[Row 1,337,420: john@...]
        
        Q2 --> IDX
        IDX --> TARGET
        
        NOTE2[✅ Jump directly to target<br/>✅ 2-3 disk reads only<br/>✅ Lightning fast]
    end
    
    style Q2 fill:#DDF3EC
    style IDX fill:#EAF5FD
    style NOTE2 fill:#DDF3EC
```

**With indexes**: Database uses optimized data structures to jump directly to the target - like using a book's index.

---

## 🧒 Layman's Explanation

A database index is the **index at the back of a textbook**. Without it, finding "photosynthesis" means flipping through all 1,000 pages, which is a **full table scan**. With it, you look up the word in a short, sorted list, read "pp. 234, 567" and jump straight to those pages, which is an **index lookup** that points to **rows** on disk. The catch is that every sentence you add to the book also means updating the index, which is why every index slows **writes**.

```mermaid
flowchart LR
    Q["Reader wants 'photosynthesis'<br/>(query)"] --> I["Sorted list at the back<br/>(B-Tree index)"]
    I --> P["Pages 234 and 567<br/>(rows on disk)"]
    Q -.-> S["Flip every page<br/>(full table scan)"]
    style I fill:#e1f5ff
    style P fill:#90EE90
    style S fill:#FFB6C1
```

---

## ⚙️ How Database Indexes Work

### Physical Storage Overview

```mermaid
graph TB
    subgraph "Database Storage"
        DISK[Disk Storage<br/>SSD/HDD]
        TABLE[Table Data<br/>Heap File]
        INDEX[Index Files<br/>B-Tree/Hash/etc]
        
        DISK --> TABLE
        DISK --> INDEX
    end
    
    subgraph "Query Execution"
        QUERY[Query Request]
        MEM[Memory/RAM]
        RESULT[Query Result]
        
        QUERY --> INDEX
        INDEX -->|Locate pages| TABLE
        TABLE -->|Load into| MEM
        MEM --> RESULT
    end
    
    style DISK fill:#EAF5FD
    style INDEX fill:#DDF3EC
    style MEM fill:#FFF6C9
```

### Access Pattern Comparison

```mermaid
sequenceDiagram
    participant Query
    participant Index
    participant Disk
    participant Memory
    
    Note over Query,Memory: Without Index (Sequential Scan)
    Query->>Disk: Read page 1
    Disk->>Memory: Load page 1
    Memory-->>Query: Not found
    Query->>Disk: Read page 2
    Disk->>Memory: Load page 2
    Memory-->>Query: Not found
    Query->>Disk: Read page 3...
    Note over Query,Memory: Continue for ALL pages...
    
    Note over Query,Memory: With Index (Direct Access)
    Query->>Index: Lookup key
    Index->>Index: Traverse B-Tree (2-3 nodes)
    Index-->>Query: Found at page 1,337,420
    Query->>Disk: Read page 1,337,420
    Disk->>Memory: Load page 1,337,420
    Memory-->>Query: ✅ Found!
```

### Key Concepts

**Data Storage**:
- Tables stored as **heap files** on disk
- Data written as collection of rows in no particular order
- Like a notebook where you write entries as they come

**Memory vs Disk**:
- Data lives on disk (SSD/HDD)
- Can only process data when loaded into RAM
- Every query requires disk → memory transfer

**Index Benefit**:
- Provides structured path directly to target data
- Minimizes number of pages read from storage
- Transforms random access into guided navigation

> **⚠️ Important**: Even with SSDs, random access is significantly slower than sequential. Proper indexing is critical for performance.

---

### Cost of Indexes

```mermaid
graph TB
    IDX[Database Index]
    
    IDX --> COST1[💾 Additional Disk Space<br/>Nearly as much as original data]
    IDX --> COST2[✍️ Write Performance Hit<br/>Every write updates ALL indexes]
    IDX --> COST3[🔧 Maintenance Overhead<br/>Rebalancing, compaction]
    
    subgraph "When Indexes Hurt"
        CASE1[Frequent writes, rare reads<br/>Example: Logging tables]
        CASE2[Small tables<br/>Example: Few hundred rows]
        CASE3[Too many indexes<br/>Example: 10+ indexes per table]
    end
    
    IDX --> CASE1
    IDX --> CASE2
    IDX --> CASE3
    
    style IDX fill:#FFF6C9
    style COST1 fill:#FCE5EA
    style COST2 fill:#FCE5EA
    style COST3 fill:#FCE5EA
```

#### Trade-offs

**Costs**:
- 💾 **Disk Space**: Each index requires additional storage
- ✍️ **Write Performance**: Single write operation triggers updates to all indexes
- 🔧 **Maintenance**: Database must keep indexes balanced and optimized

**When to Avoid Indexes**:
- Logging tables (frequent inserts, rare queries)
- Small tables (few hundred rows - sequential scan is faster)
- Rarely queried columns

> **💡 Pro Tip**: Modern databases have smart buffer pool management. Monitor index usage and remove unnecessary indexes.

---

## 📊 Types of Indexes

```mermaid
mindmap
    root((Index Types))
        B-Tree
            Default choice
            Range queries
            Sorted order
            PostgreSQL, MySQL
        LSM Tree
            Write-heavy workloads
            Log-structured
            Cassandra, RocksDB
        Hash
            Exact matches only
            O 1 lookups
            In-memory caches
        Geospatial
            Location data
            Quadtree, R-Tree
            Geohash
        Inverted
            Full-text search
            Elasticsearch
            Word to documents
```

---

### 1️⃣ B-Tree Indexes

> **Most Common**: Default choice for almost all database indexes. If unsure in an interview, choose B-Tree.

#### Structure

```mermaid
graph TB
    subgraph "B-Tree Index on User ID"
        ROOT[Root Node<br/>Keys: 100, 200, 300]
        
        L1A[Node<br/>10, 50, 90]
        L1B[Node<br/>150, 180]
        L1C[Node<br/>250, 280]
        L1D[Node<br/>350, 400, 450]
        
        ROOT -->|< 100| L1A
        ROOT -->|100-200| L1B
        ROOT -->|200-300| L1C
        ROOT -->|> 300| L1D
        
        LEAF1[Leaf: 5, 10, 15...]
        LEAF2[Leaf: 50, 55, 60...]
        LEAF3[Leaf: 90, 95...]
        LEAF4[Leaf: 150, 155...]
        LEAF5[Leaf: 180, 185...]
        LEAF6[Leaf: 250, 255...]
        LEAF7[Leaf: 280, 285...]
        LEAF8[Leaf: 350, 355...]
        LEAF9[Leaf: 400, 405...]
        LEAF10[Leaf: 450, 455...]
        
        L1A --> LEAF1
        L1A --> LEAF2
        L1A --> LEAF3
        L1B --> LEAF4
        L1B --> LEAF5
        L1C --> LEAF6
        L1C --> LEAF7
        L1D --> LEAF8
        L1D --> LEAF9
        L1D --> LEAF10
    end
    
    style ROOT fill:#EAF5FD
    style L1A fill:#FFF6C9
    style L1B fill:#FFF6C9
    style L1C fill:#FFF6C9
    style L1D fill:#FFF6C9
    style LEAF1 fill:#DDF3EC
    style LEAF2 fill:#DDF3EC
    style LEAF3 fill:#DDF3EC
    style LEAF4 fill:#DDF3EC
    style LEAF5 fill:#DDF3EC
    style LEAF6 fill:#DDF3EC
    style LEAF7 fill:#DDF3EC
    style LEAF8 fill:#DDF3EC
    style LEAF9 fill:#DDF3EC
    style LEAF10 fill:#DDF3EC
```

#### Search Example: Finding ID = 350

```mermaid
sequenceDiagram
    participant Q as Query
    participant R as Root Node
    participant I as Internal Node
    participant L as Leaf Node
    
    Q->>R: Find ID = 350
    Note over R: Keys: 100, 200, 300<br/>350 > 300
    R->>I: Follow pointer for > 300
    Note over I: Keys: 350, 400, 450<br/>350 = 350
    I->>L: Follow pointer for 350
    Note over L: Found ID 350!
    L-->>Q: Return row pointer
    
    Note over Q,L: Only 2-3 disk reads!
```

#### B-Tree Properties

```mermaid
graph LR
    PROPS[B-Tree Properties]
    
    PROPS --> P1[🔄 Self-Balancing<br/>All leaves at same depth]
    PROPS --> P2[📊 Sorted Order<br/>Keys kept in order]
    PROPS --> P3[🌳 Multiple Children<br/>100s per node typical]
    PROPS --> P4[💾 Disk-Optimized<br/>Node = 1 disk page 8KB]
    PROPS --> P5[⚖️ Min/Max Keys<br/>m/2 to m keys per node]
    
    style PROPS fill:#EAF5FD
    style P1 fill:#DDF3EC
    style P2 fill:#DDF3EC
    style P3 fill:#DDF3EC
    style P4 fill:#DDF3EC
    style P5 fill:#DDF3EC
```

**Rules**:
1. All leaf nodes at same depth
2. Each node contains m/2 to m keys (m = order)
3. Node with k keys has exactly k+1 children
4. Keys within node kept in sorted order
5. Each node sized to fit one disk page (typically 8KB)

#### Real-World Examples

```sql
-- PostgreSQL automatically creates B-Tree indexes
CREATE TABLE users (
    id SERIAL PRIMARY KEY,        -- B-Tree index created
    email VARCHAR(255) UNIQUE     -- B-Tree index created
);

-- MongoDB
db.users.createIndex({ "email": 1 });  // B-Tree created
```

**Databases Using B-Trees**:
- PostgreSQL: Almost everything (primary keys, unique constraints, regular indexes)
- MySQL: InnoDB storage engine
- MongoDB: All indexes (B+ tree variant)
- SQLite: Primary index structure

#### Why B-Trees Are Default

```mermaid
flowchart TB
    WHY[Why B-Trees?]
    
    WHY --> R1[✅ Sorted Order<br/>Efficient ORDER BY]
    WHY --> R2[✅ Range Queries<br/>age > 25 AND age < 50]
    WHY --> R3[✅ Equality Searches<br/>email = 'x']
    WHY --> R4[✅ Self-Balancing<br/>Predictable performance]
    WHY --> R5[✅ Disk-Optimized<br/>Minimizes I/O]
    
    style WHY fill:#EAF5FD
    style R1 fill:#DDF3EC
    style R2 fill:#DDF3EC
    style R3 fill:#DDF3EC
    style R4 fill:#DDF3EC
    style R5 fill:#DDF3EC
```

✅ **Perfect For**:
- Range queries: `age BETWEEN 25 AND 50`
- Sorted results: `ORDER BY created_at DESC`
- Equality searches: `email = 'john@example.com'`
- Prefix searches: `name LIKE 'John%'`

---

### 2️⃣ LSM Trees (Log-Structured Merge Trees)

> **Write-Optimized**: Ideal for write-heavy workloads like metrics ingestion, logging systems.

#### How LSM Trees Work

```mermaid
graph TB
    subgraph "LSM Tree Architecture"
        WRITE[Write Operation]
        MEM[MemTable<br/>In-Memory<br/>Red-Black Tree]
        
        WRITE --> MEM
        
        MEM -->|Full| FLUSH[Flush to Disk]
        
        FLUSH --> L0[Level 0<br/>SSTable 1, 2, 3...]
        
        L0 -->|Compaction| L1[Level 1<br/>Merged SSTables]
        L1 -->|Compaction| L2[Level 2<br/>Merged SSTables]
        L2 -->|Compaction| L3[Level 3<br/>Merged SSTables]
    end
    
    subgraph "Read Operation"
        READ[Read Query]
        READ --> MEM
        MEM -->|Not found| L0
        L0 -->|Not found| L1
        L1 -->|Not found| L2
        L2 --> FOUND[Found!]
    end
    
    style WRITE fill:#DDF3EC
    style MEM fill:#EAF5FD
    style READ fill:#FFF6C9
    style FOUND fill:#DDF3EC
```

#### Write Path (Fast)

```mermaid
sequenceDiagram
    participant App
    participant WAL as Write-Ahead Log
    participant Mem as MemTable
    participant Disk
    
    App->>WAL: Write data
    Note over WAL: Append-only log<br/>For crash recovery
    App->>Mem: Insert into MemTable
    Note over Mem: In-memory<br/>Sorted structure
    App-->>App: ✅ Write complete
    
    Note over Mem,Disk: Background Process
    Mem->>Disk: Flush when full
    Note over Disk: Create SSTable<br/>(Sorted String Table)
```

#### Read Path (Slower)

```mermaid
sequenceDiagram
    participant Query
    participant Mem as MemTable
    participant L0 as Level 0
    participant L1 as Level 1
    participant L2 as Level 2
    
    Query->>Mem: Search key
    Mem-->>Query: Not found
    Query->>L0: Search SSTable 1
    L0-->>Query: Not found
    Query->>L0: Search SSTable 2
    L0-->>Query: Not found
    Query->>L0: Search SSTable 3
    L0-->>Query: Not found
    Query->>L1: Search merged SSTables
    L1-->>Query: Not found
    Query->>L2: Search merged SSTables
    L2-->>Query: ✅ Found!
    
    Note over Query,L2: Multiple disk reads<br/>Read amplification
```

#### Compaction Process

```mermaid
graph LR
    subgraph "Before Compaction"
        T1[SSTable 1<br/>Keys: 1,5,9]
        T2[SSTable 2<br/>Keys: 3,7,11]
        T3[SSTable 3<br/>Keys: 2,6,10]
    end
    
    COMPACT[Compaction<br/>Merge & Sort]
    
    subgraph "After Compaction"
        T4[Merged SSTable<br/>Keys: 1,2,3,5,6,7,9,10,11]
    end
    
    T1 --> COMPACT
    T2 --> COMPACT
    T3 --> COMPACT
    COMPACT --> T4
    
    style COMPACT fill:#EAF5FD
    style T4 fill:#DDF3EC
```

![An LSM tree after 60 writes: a memtable in memory and the files it has been flushed into, level by level. Every flush adds a file a read may have to check.](../../content/visuals/sandbox-lsm-deep-notes.svg)

#### LSM Tree Trade-offs

| Aspect | B-Tree | LSM Tree |
|--------|---------|----------|
| **Writes** | ❌ Slower (in-place updates) | ✅ Faster (append-only) |
| **Reads** | ✅ Faster (direct lookup) | ❌ Slower (check multiple levels) |
| **Space** | ✅ Efficient | ❌ Write amplification |
| **Use Case** | Balanced workloads | Write-heavy systems |

✅ **Best For**:
- Metrics/telemetry ingestion (DataDog, Prometheus)
- Time-series data
- Event logging
- Write-heavy workloads

❌ **Avoid For**:
- Read-heavy applications
- Low-latency read requirements
- Range scans (slower than B-Tree)

**Technologies**: Cassandra, RocksDB, LevelDB, HBase

---

### 3️⃣ Hash Indexes

> **Exact Match Only**: Lightning-fast equality lookups, but can't handle ranges.

#### How Hash Indexes Work

```mermaid
graph TB
    subgraph "Hash Index Structure"
        KEY1[Key: 'user@email.com']
        KEY2[Key: 'john@example.com']
        KEY3[Key: 'jane@example.com']
        
        HASH[Hash Function<br/>MD5/SHA/etc]
        
        KEY1 --> HASH
        KEY2 --> HASH
        KEY3 --> HASH
        
        HASH --> BUCKET1[Bucket 0<br/>→ Row pointer]
        HASH --> BUCKET2[Bucket 7<br/>→ Row pointer]
        HASH --> BUCKET3[Bucket 3<br/>→ Row pointer]
    end
    
    NOTE[⚡ O 1 lookup time<br/>❌ No range queries<br/>❌ No sorting]
    
    style HASH fill:#EAF5FD
    style BUCKET1 fill:#DDF3EC
    style BUCKET2 fill:#DDF3EC
    style BUCKET3 fill:#DDF3EC
    style NOTE fill:#FFF6C9
```

#### Query Support

```mermaid
flowchart TB
    START[Hash Index]
    
    START --> Q1[Query: email = 'john@example.com']
    START --> Q2[Query: age > 25]
    START --> Q3[Query: name LIKE 'John%']
    START --> Q4[Query: ORDER BY created_at]
    
    Q1 --> R1[✅ Supported<br/>O 1 lookup]
    Q2 --> R2[❌ Not Supported<br/>Can't do ranges]
    Q3 --> R3[❌ Not Supported<br/>Exact match only]
    Q4 --> R4[❌ Not Supported<br/>No ordering]
    
    style Q1 fill:#DDF3EC
    style Q2 fill:#FCE5EA
    style Q3 fill:#FCE5EA
    style Q4 fill:#FCE5EA
    style R1 fill:#DDF3EC
    style R2 fill:#FCE5EA
    style R3 fill:#FCE5EA
    style R4 fill:#FCE5EA
```

#### Real-World Usage

**In-Memory Caches**:
```mermaid
graph LR
    APP[Application]
    REDIS[Redis<br/>Hash-based lookup]
    DB[Database]
    
    APP -->|1. Check cache| REDIS
    REDIS -->|Cache miss| DB
    DB -->|2. Query| DB
    DB -->|3. Return & cache| REDIS
    REDIS -->|4. Return| APP
    
    style REDIS fill:#EAF5FD
    style DB fill:#FFF6C9
```

**Session Storage**:
```
session:abc123 → Session data
user:1001 → User object
cart:xyz789 → Shopping cart
```

✅ **Use When**:
- Exact match lookups only
- In-memory data structures
- Primary key lookups
- Key-value stores

❌ **Don't Use When**:
- Need range queries
- Need sorting
- Need prefix matching

**Technologies**: Redis (primary index), Memcached, PostgreSQL (hash indexes available but rarely used)

---

### 4️⃣ Geospatial Indexes

> **Location-Based**: Optimized for queries involving geographic coordinates and proximity searches.

#### The Challenge

```mermaid
graph TB
    PROB[Find restaurants within 5km]
    
    PROB --> BAD[❌ Without Geo Index<br/>Check distance to EVERY restaurant<br/>Millions of calculations]
    
    PROB --> GOOD[✅ With Geo Index<br/>Query only nearby grid cells<br/>Few hundred candidates]
    
    style PROB fill:#EAF5FD
    style BAD fill:#FCE5EA
    style GOOD fill:#DDF3EC
```

Traditional indexes don't work well for 2D spatial queries:
- B-Tree on latitude doesn't help with longitude
- Distance calculations expensive: `sqrt((x2-x1)² + (y2-y1)²)`

#### Approach 1: Geohash

```mermaid
graph TB
    subgraph "Geohash Encoding"
        WORLD[World Map]
        
        WORLD --> D1[Divide vertically<br/>0=West, 1=East]
        D1 --> D2[Divide horizontally<br/>0=South, 1=North]
        D2 --> D3[Repeat recursively<br/>More precision]
        
        D3 --> GH1[Geohash: 1<br/>East hemisphere]
        D3 --> GH2[Geohash: 10<br/>East, South quadrant]
        D3 --> GH3[Geohash: 101<br/>More precise...]
    end
    
    subgraph "Nearby Search"
        LOC[Location: lat=37.7749, lon=-122.4194]
        LOC --> HASH[Geohash: 9q8yy]
        HASH --> SEARCH[Search prefix: 9q8*]
        SEARCH --> RESULTS[All nearby locations<br/>starting with 9q8]
    end
    
    style WORLD fill:#EAF5FD
    style HASH fill:#DDF3EC
    style RESULTS fill:#DDF3EC
```

**Geohash Example**:
```
San Francisco: 9q8yy
  9    → Large region
  9q   → California
  9q8  → Bay Area
  9q8y → San Francisco area
  9q8yy → Specific neighborhood
```

#### Approach 2: Quadtree

```mermaid
graph TB
    ROOT[Root<br/>Entire map]
    
    ROOT --> NW[NorthWest<br/>Quadrant]
    ROOT --> NE[NorthEast<br/>Quadrant]
    ROOT --> SW[SouthWest<br/>Quadrant]
    ROOT --> SE[SouthEast<br/>Quadrant]
    
    NW --> NW_NW[NW-NW]
    NW --> NW_NE[NW-NE]
    NW --> NW_SW[NW-SW]
    NW --> NW_SE[NW-SE]
    
    NE --> NE_NODES[...]
    SW --> SW_NODES[...]
    SE --> SE_NODES[...]
    
    NW_NW --> POINTS1[Points<br/>Restaurants here]
    
    style ROOT fill:#EAF5FD
    style NW fill:#FFF6C9
    style NE fill:#FFF6C9
    style SW fill:#FFF6C9
    style SE fill:#FFF6C9
    style POINTS1 fill:#DDF3EC
```

**How Quadtree Works**:
1. Divide map into 4 quadrants
2. Recursively subdivide quadrants with many points
3. Stop when quadrant has few points or max depth reached
4. Query: Only check quadrants intersecting search area

#### Approach 3: R-Tree

```mermaid
graph TB
    subgraph "R-Tree Structure"
        ROOT_R[Root Node<br/>Bounding boxes of children]
        
        ROOT_R --> BB1[Bounding Box 1<br/>Downtown area]
        ROOT_R --> BB2[Bounding Box 2<br/>Suburbs]
        ROOT_R --> BB3[Bounding Box 3<br/>Airport area]
        
        BB1 --> LEAF1[Leaf Node<br/>Restaurant A, B, C]
        BB2 --> LEAF2[Leaf Node<br/>Restaurant D, E, F]
        BB3 --> LEAF3[Leaf Node<br/>Restaurant G, H]
    end
    
    NOTE_R[Similar to B-Tree but<br/>groups by geographic proximity]
    
    style ROOT_R fill:#EAF5FD
    style BB1 fill:#FFF6C9
    style BB2 fill:#FFF6C9
    style BB3 fill:#FFF6C9
    style LEAF1 fill:#DDF3EC
    style LEAF2 fill:#DDF3EC
    style LEAF3 fill:#DDF3EC
```

#### Comparison

| Approach | Best For | Trade-offs |
|----------|----------|------------|
| **Geohash** | Simple proximity searches | Edge cases at boundaries |
| **Quadtree** | Dynamic data, uneven distribution | Memory overhead |
| **R-Tree** | Complex shapes, polygons | More complex implementation |

✅ **Use Cases**:
- Find nearby restaurants/stores
- Ride-sharing driver matching
- Real estate search by location
- Delivery zone calculations

**Technologies**: 
- PostgreSQL: PostGIS extension (R-Tree)
- MongoDB: Geospatial indexes (2d, 2dsphere)
- Elasticsearch: Geo-point, geo-shape queries

---

### 5️⃣ Inverted Indexes

> **Full-Text Search**: Maps words to documents containing them, essential for search engines.

#### How Inverted Indexes Work

```mermaid
graph TB
    subgraph "Documents"
        DOC1[Doc 1: 'The quick brown fox']
        DOC2[Doc 2: 'The lazy dog sleeps']
        DOC3[Doc 3: 'Quick brown dogs run']
    end
    
    subgraph "Inverted Index"
        WORD1[the → Doc 1, Doc 2]
        WORD2[quick → Doc 1, Doc 3]
        WORD3[brown → Doc 1, Doc 3]
        WORD4[fox → Doc 1]
        WORD5[lazy → Doc 2]
        WORD6[dog/dogs → Doc 2, Doc 3]
    end
    
    DOC1 --> WORD1
    DOC1 --> WORD2
    DOC1 --> WORD3
    DOC1 --> WORD4
    
    DOC2 --> WORD1
    DOC2 --> WORD5
    DOC2 --> WORD6
    
    DOC3 --> WORD2
    DOC3 --> WORD3
    DOC3 --> WORD6
    
    style WORD1 fill:#DDF3EC
    style WORD2 fill:#DDF3EC
    style WORD3 fill:#DDF3EC
    style WORD4 fill:#DDF3EC
    style WORD5 fill:#DDF3EC
    style WORD6 fill:#DDF3EC
```

#### Search Query Example

```mermaid
sequenceDiagram
    participant User
    participant Index as Inverted Index
    participant Results
    
    User->>Index: Search "quick brown"
    Note over Index: 1. Tokenize: ["quick", "brown"]
    Index->>Index: Lookup "quick" → Doc 1, Doc 3
    Index->>Index: Lookup "brown" → Doc 1, Doc 3
    Index->>Index: Intersect results: Doc 1, Doc 3
    Index->>Results: Rank by relevance
    Results-->>User: Doc 1, Doc 3 (sorted)
```

#### Index Structure with Positions

```mermaid
graph LR
    subgraph "Term: 'database'"
        TERM[database]
        TERM --> POST1[Doc 5, positions: 1, 15, 23]
        TERM --> POST2[Doc 7, positions: 3, 9]
        TERM --> POST3[Doc 12, positions: 2]
    end
    
    subgraph "Term: 'indexing'"
        TERM2[indexing]
        TERM2 --> POST4[Doc 5, positions: 2, 16]
        TERM2 --> POST5[Doc 7, positions: 4]
        TERM2 --> POST6[Doc 9, positions: 1, 8, 14]
    end
    
    style TERM fill:#EAF5FD
    style TERM2 fill:#EAF5FD
    style POST1 fill:#DDF3EC
    style POST2 fill:#DDF3EC
    style POST3 fill:#DDF3EC
    style POST4 fill:#DDF3EC
    style POST5 fill:#DDF3EC
    style POST6 fill:#DDF3EC
```

**Positions enable**:
- Phrase searches: "database indexing" (words must be adjacent)
- Proximity searches: "database" within 5 words of "indexing"
- Highlighting matching terms in results

#### Advanced Features

```mermaid
graph TB
    FEATURES[Inverted Index Features]
    
    FEATURES --> F1[🔤 Stemming<br/>running → run<br/>databases → database]
    FEATURES --> F2[🚫 Stop Words<br/>Remove: the, a, is, of]
    FEATURES --> F3[📊 TF-IDF Scoring<br/>Term frequency ×<br/>Inverse doc frequency]
    FEATURES --> F4[🔍 Fuzzy Matching<br/>databse → database]
    FEATURES --> F5[🌍 Language Analysis<br/>Multi-language support]
    
    style FEATURES fill:#EAF5FD
    style F1 fill:#DDF3EC
    style F2 fill:#DDF3EC
    style F3 fill:#DDF3EC
    style F4 fill:#DDF3EC
    style F5 fill:#DDF3EC
```

✅ **Use Cases**:
- Search engines (Google, Bing)
- E-commerce product search
- Document management systems
- Log analysis and searching
- Code search

**Technologies**: 
- Elasticsearch: Built entirely on inverted indexes
- Solr: Apache Lucene-based search
- PostgreSQL: Full-text search with GIN indexes
- MongoDB: Text indexes

---

## 🎯 Index Optimization Patterns

### Composite Indexes

```mermaid
graph TB
    subgraph "Single-Column Indexes"
        I1[Index on user_id]
        I2[Index on created_at]
        
        QUERY1[Query: WHERE user_id = 123<br/>AND created_at > '2024-01-01']
        
        QUERY1 --> CHOICE[Database picks ONE index<br/>Other condition filtered after]
    end
    
    subgraph "Composite Index"
        CI[Index on user_id, created_at]
        
        QUERY2[Query: WHERE user_id = 123<br/>AND created_at > '2024-01-01']
        
        QUERY2 --> FAST[✅ Both conditions use index<br/>Much faster!]
    end
    
    style I1 fill:#FFF6C9
    style I2 fill:#FFF6C9
    style CI fill:#DDF3EC
    style FAST fill:#DDF3EC
```

#### Column Order Matters

```mermaid
flowchart TB
    IDX1[Index: user_id, created_at]
    IDX2[Index: created_at, user_id]
    
    Q1[WHERE user_id = 123<br/>AND created_at > '2024-01-01']
    Q2[WHERE user_id = 123]
    Q3[WHERE created_at > '2024-01-01']
    
    IDX1 --> R1[✅ Uses full index]
    IDX1 --> R2[✅ Uses user_id part]
    IDX1 --> R3[❌ Can't use index]
    
    IDX2 --> R4[✅ Uses full index]
    IDX2 --> R5[❌ Can't use index]
    IDX2 --> R6[✅ Uses created_at part]
    
    Q1 --> IDX1
    Q2 --> IDX1
    Q3 --> IDX1
    
    Q1 --> IDX2
    Q2 --> IDX2
    Q3 --> IDX2
    
    style R1 fill:#DDF3EC
    style R2 fill:#DDF3EC
    style R3 fill:#FCE5EA
    style R4 fill:#DDF3EC
    style R5 fill:#FCE5EA
    style R6 fill:#DDF3EC
```

**Rule**: Composite index `(A, B, C)` can be used for queries on:
- ✅ `A`
- ✅ `A, B`
- ✅ `A, B, C`
- ❌ `B`
- ❌ `C`
- ❌ `B, C`

**Best Practice**: Most selective columns first (columns with highest cardinality)

---

### Covering Indexes

> **Zero Disk Reads**: Index contains ALL columns needed by query, no need to access table.

```mermaid
sequenceDiagram
    participant Query
    participant Index as Index user_id, email, name
    participant Table
    
    Note over Query: SELECT email, name<br/>WHERE user_id = 123
    
    Query->>Index: Search for user_id = 123
    Index->>Index: Found! email & name in index
    Index-->>Query: Return email, name
    
    Note over Query,Table: ✅ Never touched table!<br/>Called "index-only scan"
```

**Regular Index**:
```sql
CREATE INDEX idx_user ON users(user_id);

SELECT email, name FROM users WHERE user_id = 123;
-- 1. Search index for user_id = 123
-- 2. Get row pointer
-- 3. Fetch full row from table (disk read)
```

**Covering Index**:
```sql
CREATE INDEX idx_user_covering ON users(user_id, email, name);

SELECT email, name FROM users WHERE user_id = 123;
-- 1. Search index for user_id = 123
-- 2. All needed columns in index!
-- 3. No table access needed ✅
```

```mermaid
graph LR
    subgraph "Performance Comparison"
        REG[Regular Index<br/>2 disk reads]
        COV[Covering Index<br/>1 disk read]
    end
    
    REG -->|Slower| RESULT[Query Result]
    COV -->|Faster| RESULT
    
    style REG fill:#FFF6C9
    style COV fill:#DDF3EC
```

✅ **Use When**:
- Query frequently accesses same columns
- Read-heavy workloads
- Can afford extra storage

⚠️ **Trade-off**:
- Larger index size
- Slower writes (more data to update)

---

## ✅ Best Practices

### Index Selection Strategy

```mermaid
flowchart TB
    START[Need an Index?]
    
    START --> Q1{Query<br/>frequency?}
    Q1 -->|Rare| SKIP[❌ Skip Index]
    Q1 -->|Frequent| Q2{Query<br/>type?}
    
    Q2 -->|Exact match| Q3{Data<br/>type?}
    Q2 -->|Range/Sort| BTREE[✅ B-Tree]
    Q2 -->|Full-text| INVERTED[✅ Inverted Index]
    Q2 -->|Location| GEO[✅ Geospatial]
    
    Q3 -->|Small dataset| HASH[✅ Hash Index]
    Q3 -->|Large dataset| BTREE2[✅ B-Tree]
    
    style START fill:#EAF5FD
    style SKIP fill:#FCE5EA
    style BTREE fill:#DDF3EC
    style BTREE2 fill:#DDF3EC
    style INVERTED fill:#DDF3EC
    style GEO fill:#DDF3EC
    style HASH fill:#DDF3EC
```

### Interview Checklist

```mermaid
mindmap
    root((Index Design))
        Identify Access Patterns
            API endpoints
            Query frequency
            Read vs write ratio
        Choose Index Type
            Default: B-Tree
            Write-heavy: LSM
            Exact match: Hash
            Full-text: Inverted
            Location: Geospatial
        Optimize
            Composite indexes
            Column order
            Covering indexes
        Monitor
            Query performance
            Index usage stats
            Remove unused indexes
```

### Common Mistakes

```mermaid
graph TB
    MISTAKES[❌ Common Mistakes]
    
    MISTAKES --> M1[Too Many Indexes<br/>Kills write performance]
    MISTAKES --> M2[Wrong Column Order<br/>In composite indexes]
    MISTAKES --> M3[Indexing Low Cardinality<br/>gender, boolean fields]
    MISTAKES --> M4[Forgetting Covering Indexes<br/>For frequent queries]
    MISTAKES --> M5[Not Monitoring Usage<br/>Unused indexes waste space]
    
    style MISTAKES fill:#FCE5EA
    style M1 fill:#FFF6C9
    style M2 fill:#FFF6C9
    style M3 fill:#FFF6C9
    style M4 fill:#FFF6C9
    style M5 fill:#FFF6C9
```

### Decision Matrix

| Use Case | Index Type | Reasoning |
|----------|------------|-----------|
| User lookup by email | B-Tree | Equality + sorting support |
| Feed timeline (recent posts) | B-Tree composite | Range query on timestamp |
| Session management | Hash | Exact match lookups |
| Metrics ingestion | LSM Tree | Write-heavy workload |
| Restaurant finder | Geospatial | Location-based queries |
| Product search | Inverted | Full-text search |
| Analytics (write-once) | Columnstore/LSM | Append-only workload |

---

## 🎓 Key Takeaways

### The Essentials

```mermaid
graph TB
    CORE[Database Indexing Essentials]
    
    CORE --> K1[🎯 Purpose<br/>Fast lookups without scanning<br/>every row]
    
    CORE --> K2[🌳 B-Tree Default<br/>Works for 90% of cases<br/>Range + equality + sorting]
    
    CORE --> K3[⚖️ Trade-offs<br/>Faster reads<br/>Slower writes + more space]
    
    CORE --> K4[🔧 Optimization<br/>Composite indexes<br/>Covering indexes<br/>Match access patterns]
    
    style CORE fill:#EAF5FD
    style K1 fill:#DDF3EC
    style K2 fill:#DDF3EC
    style K3 fill:#FFF6C9
    style K4 fill:#DDF3EC
```

### Interview Strategy

**When Discussing Indexes**:
1. ✅ Start with access patterns from API design
2. ✅ Default to B-Tree unless special requirements
3. ✅ Mention composite indexes for multi-column queries
4. ✅ Consider covering indexes for hot queries
5. ✅ Acknowledge write trade-offs
6. ✅ Tie back to functional requirements

**Example Script**:
> "For the feed timeline query, I'll create a composite B-Tree index on `(user_id, created_at)`. This supports both filtering by user and sorting by time. For frequently accessed posts, we could use a covering index that includes `content` and `like_count` to avoid table lookups entirely."

---

## 🏭 Production Indexing Tricks

### Partial Indexes — Index Only What You Query

A partial index is smaller, faster, and cheaper than a full-column index when your queries target a subset:

```sql
-- ❌ Full index: indexes ALL orders (millions of rows)
CREATE INDEX idx_orders_status ON orders(status);

-- ✅ Partial index: only indexes pending orders (thousands of rows)
-- Queries like "WHERE status = 'pending'" use this tiny index
CREATE INDEX idx_orders_pending ON orders(user_id)
WHERE status = 'pending';

-- ✅ Partial index for soft-deleted records
CREATE INDEX idx_users_active ON users(email)
WHERE deleted_at IS NULL;
-- Result: 10x smaller, 10x faster for active user lookups
```

**Real example**: Shopify's order processing indexes only `status = 'processing'` orders since completed orders represent 99% of rows but are rarely queried.

---

### Functional (Expression) Indexes

Index the result of a function, not the raw column:

```sql
-- ❌ This won't use an index on email
SELECT * FROM users WHERE LOWER(email) = 'alice@example.com';

-- ✅ Create a functional index on the expression
CREATE INDEX idx_users_email_lower ON users(LOWER(email));

-- Now this query uses the index
SELECT * FROM users WHERE LOWER(email) = 'alice@example.com';

-- ✅ Index on date truncation for date-range queries
CREATE INDEX idx_events_day ON events(DATE_TRUNC('day', created_at));

-- ✅ Index on JSON field (PostgreSQL)
CREATE INDEX idx_orders_metadata_type
ON orders ((metadata->>'order_type'));
```

---

### CONCURRENTLY — Build Indexes Without Downtime

```sql
-- ❌ Blocks all writes while building (minutes on large tables!)
CREATE INDEX idx_orders_user ON orders(user_id);

-- ✅ Build in background — table stays fully writable
CREATE INDEX CONCURRENTLY idx_orders_user ON orders(user_id);
-- Takes longer, but zero downtime
```

**Important caveats**:
- Can't run inside a transaction
- Leaves an invalid index if it fails (must `DROP INDEX` and retry)
- Use `pg_stat_progress_create_index` to monitor progress

```sql
-- Monitor index build progress (PostgreSQL 12+)
SELECT phase, blocks_done, blocks_total,
       ROUND(100.0 * blocks_done / blocks_total, 1) AS pct_done
FROM pg_stat_progress_create_index;
```

---

### Covering Indexes with INCLUDE (PostgreSQL 11+)

Avoid heap fetches by including all needed columns in the index leaf:

```sql
-- Standard index — needs heap fetch for email + name
CREATE INDEX idx_users_id ON users(id);

-- SELECT email, name needs to fetch table row after finding id in index

-- Covering index — all columns available in the index itself
CREATE INDEX idx_users_id_covering ON users(id) INCLUDE (email, name);

-- SELECT email, name FROM users WHERE id = 123
-- → Index-only scan: NEVER touches the table heap!
```

**When to use**: Hot read paths where the same few columns are always fetched together. The tradeoff is larger index size and slower writes.

---

### Find and Kill Unused Indexes

Every index slows down writes. Remove indexes nobody uses:

```sql
-- Find unused indexes (reset stats after each deployment)
SELECT
    schemaname,
    tablename,
    indexname,
    idx_scan AS times_used,
    pg_size_pretty(pg_relation_size(indexrelid)) AS index_size
FROM pg_stat_user_indexes
WHERE idx_scan = 0
ORDER BY pg_relation_size(indexrelid) DESC;

-- Bloated indexes (fragmentation from many updates/deletes)
SELECT
    tablename,
    indexname,
    pg_size_pretty(pg_relation_size(indexrelid)) AS index_size
FROM pg_stat_user_indexes
WHERE idx_scan < 100   -- Rarely used
ORDER BY pg_relation_size(indexrelid) DESC;
```

**Production practice**: Run this monthly. Teams at GitHub and GitLab have found 30-40% of their indexes were unused, removing them improved write throughput by 15-20%.

---

### EXPLAIN ANALYZE — Debug Slow Queries

```sql
-- See what the query planner actually does
EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
SELECT * FROM orders WHERE user_id = 123 AND status = 'pending';

-- Key things to look for:
-- "Seq Scan" → missing index
-- "Index Scan" → good, using index
-- "Index Only Scan" → best, no heap fetch needed
-- "Bitmap Heap Scan" → acceptable for range queries
-- rows=XXX (actual) vs rows=YYY (estimated) → stale stats if far off
-- Buffers: shared hit=X read=Y → high read means cold cache

-- Fix stale statistics causing bad query plans
ANALYZE orders;
-- Or full vacuum + analyze
VACUUM ANALYZE orders;
```

---

### Index Fill Factor for Write-Heavy Tables

PostgreSQL reserves space on each B-tree page for future updates. Reducing fill factor avoids costly page splits:

```sql
-- Default fill factor = 100% (no room for updates)
-- Every update on an indexed column may cause a page split

-- For frequently-updated tables, use 70-80% fill factor
CREATE INDEX idx_orders_status ON orders(status)
WITH (fillfactor = 70);

-- Reduces page splits by leaving 30% free for in-place updates
-- Slightly larger index, but faster writes on hot rows
```

**Use when**: The indexed column is updated frequently (e.g., status columns that change from `pending` → `processing` → `complete`).

---

### Write Amplification — Indexes Have Real Cost

Every index on a table multiplies write cost:

```mermaid
graph TB
    WRITE[One INSERT into orders]

    WRITE --> T1[Write to table heap: 1 I/O]
    WRITE --> I1[Update index: user_id: 1 I/O]
    WRITE --> I2[Update index: status: 1 I/O]
    WRITE --> I3[Update index: created_at: 1 I/O]
    WRITE --> I4[Update index: email: 1 I/O]
    WRITE --> WAL["Write WAL (transaction log): 1 I/O"]

    TOTAL[Total: 6 I/Os for 1 logical write]

    style WRITE fill:#EAF5FD
    style TOTAL fill:#FCE5EA
```

**Production rule**: Don't index columns you don't query. A write-heavy table with 10 indexes can be 5x slower than the same table with 2 indexes.

**Monitoring**: Watch `pg_stat_user_tables.n_tup_upd` (updates/sec) vs index count to identify over-indexed hot tables.

---

### Real-World Indexing Failures

**GitHub (2014)**: A missing index on `pull_requests.head_sha` caused a 30-minute outage. Every PR status check triggered a full table scan on 50M rows.

**Shopify**: Periodic "why is checkout slow?" incidents traced to missing composite indexes. The fix: `(shop_id, status, created_at)` composite index dropped checkout query time from 500ms to 3ms.

**Common pattern**: Systems work fine at 1M rows, break at 10M rows when indexes weren't designed for scale.

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: From Full Scan to Index Lookup

<details>
<summary><strong>Q1 · Mid</strong> · What is a database index, what problem does it solve, and what does it cost?</summary>

An index is a **separate, sorted data structure** that maps a column's values to the rows that hold them. Without one, `WHERE email = 'john@example.com'` makes the database read every row, a **full table scan**. With one, it walks the index to the matching entry and fetches only that row. The cost is **extra disk space**, **slower writes**, because every insert, update or delete must also update each index on the table, and ongoing maintenance to keep the structure balanced.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · Walk through how a B-tree finds a key, and why it is the default index.</summary>

The lookup starts at the **root**, follows **branch** nodes down to the **leaf** that holds the key, then fetches the row. Every leaf sits at the same depth and each node fills one disk page, so the tree stays shallow: real indexes over millions of rows are only four or five levels deep. Leaves are linked in key order, so after finding the first match the database walks along the leaves for **range queries** (`BETWEEN`), **sorted output** (`ORDER BY`) and anchored prefixes (`LIKE 'John%'`). One structure handles equality, ranges and sorting, which is why PostgreSQL, MySQL InnoDB and MongoDB use it and why it is the safe choice when unsure.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What is the difference between a clustered (primary) index and a secondary index?</summary>

A **clustered index** stores the table rows themselves in key order, so the table is the index. MySQL InnoDB works this way, organised by the primary key. A **secondary index** is a separate structure whose entries point back to the rows. In PostgreSQL every index is secondary: rows live in an unordered **heap** and index entries hold each row's physical location. On a clustered table a secondary index stores the clustering key instead of a location, so a lookup walks two trees, the secondary index and then the clustered one. That is why selecting only indexed columns, an **index-only scan**, saves even more there.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · When would you use a hash index instead of a B-tree, and what can't it do?</summary>

Use it for **exact-match lookups only**, such as fetching a session or cart by key, usually in memory (Redis, Memcached). A hash index stores a hash of each value, so it answers `=` quickly but cannot do range queries, sorting or prefix matching. PostgreSQL offers hash indexes, but they are rarely used, since a B-tree covers equality too and also supports everything else.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · Which queries can a composite index on (A, B, C) serve?</summary>

Queries filtering on `A`, on `A, B` or on `A, B, C`, the **leftmost prefix**, because the index is sorted by A first, then by B within A, then by C. It cannot seek directly on `B`, `C` or `B, C` alone, since those are not a sorted prefix, much as a phone book sorted by surname cannot find everyone called "John". PostgreSQL 18+ and MySQL 8 can **skip scan** when A has few distinct values, but do not design around it. So **column order matters**: put columns compared with `=` first and the range or `ORDER BY` column last, because a range on an early column stops the later columns from narrowing the scan.

</details>

### 🔍 Index Types and When to Use Them

<details>
<summary><strong>Q6 · Mid</strong> · Name situations where adding an index is a bad idea.</summary>

Logging tables with frequent inserts and rare queries, small tables of a few hundred rows (a sequential scan is faster), and columns that are rarely queried. In each case the write and storage cost of the index outweighs the read benefit.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · There is an index on the column you filter by, yet <code>EXPLAIN</code> shows a sequential scan. What are the likely reasons?</summary>

The query wraps the column in a function (`LOWER(email)`) or casts it, so the raw index does not apply. The filter is not a leftmost prefix of a composite index, or it is a leading-wildcard `LIKE '%son'`. The table is small, or the filter matches a large share of rows (a **low-cardinality** column like a boolean), so the planner correctly judges a scan cheaper than many random index lookups. Or the statistics are stale, which `ANALYZE` fixes.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · You ingest metrics at very high write volume. B-tree or LSM tree, and how does an LSM write work?</summary>

An **LSM tree** suits write-heavy ingestion. A write is appended to a write-ahead log for crash recovery and inserted into an in-memory sorted **MemTable**. When the MemTable is full it is flushed to disk as an immutable **SSTable**. Everything is sequential appends, so writes are fast. A B-tree must find and modify the right page for every key, which means random I/O and page splits under a heavy write stream. Cassandra, RocksDB, LevelDB and HBase use LSM.

</details>

<details>
<summary><strong>Q9 · Staff</strong> · What do you pay for LSM's fast writes, and what does compaction do about it?</summary>

Reads get slower because a lookup may check the MemTable and then SSTables across several levels, which is **read amplification**. Range scans are slower than on a B-tree too. **Compaction** merges SSTables in the background, dropping overwritten and deleted keys so fewer files need checking, but it rewrites the same data several times, which is **write amplification**, and it competes with live traffic for disk I/O. Per-SSTable **Bloom filters** let point lookups skip files that cannot hold the key. The compaction strategy is the tuning knob: RocksDB's default leveled compaction favours less disk space, while universal compaction favours fewer bytes rewritten.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Design "find restaurants near me". Why won't a B-tree on latitude and longitude work well, and what do you use?</summary>

A B-tree on latitude says nothing about longitude, so a 2D proximity query still scans a whole band of the map, and computing distances is expensive. Use a **geospatial index**: **geohash** (a string prefix groups nearby places), a **quadtree** (recursively splits dense areas) or an **R-tree** (bounding boxes, good for polygons). PostGIS, MongoDB 2dsphere and Elasticsearch geo queries provide these.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · Compare geohash, quadtree and R-tree. Which would you pick for ride-sharing driver matching?</summary>

Geohash is simple and good for proximity, but has edge cases at cell boundaries, where two close points can have different prefixes. A quadtree adapts to uneven density, such as a city versus countryside, at the cost of memory overhead. An R-tree handles complex shapes like delivery zones but is more complex to implement. For drivers, who report a new location every few seconds, **geohash** is the usual pick (for example Redis `GEO` commands): an update just changes the key, while a quadtree would keep splitting and merging nodes as drivers move. Handle the boundary caveat by also searching the 8 neighbouring cells. A quadtree fits better for data that is unevenly spread but changes slowly, such as restaurants.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · How does a search for "quick brown" work on an inverted index?</summary>

The **inverted index** maps each term to the documents containing it. The query is tokenized into `quick` and `brown`, each term's document list is looked up, the lists are intersected and the survivors are ranked by relevance. Storing **positions** per term allows phrase and proximity queries. Elasticsearch is built on this, and PostgreSQL full-text search uses GIN indexes.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · Pick an index type for each: user by email, session store, metrics ingestion, product search, restaurant finder.</summary>

User by email: **B-tree** (equality plus sorting). Session store: **hash** (exact-match lookups). Metrics ingestion: **LSM tree** (write-heavy). Product search: **inverted index** (full-text). Restaurant finder: **geospatial index**. Justify each by the access pattern, and default to B-tree when none of the special cases applies.

</details>

### 🧩 Composite, Covering and Production Practice

<details>
<summary><strong>Q14 · Senior</strong> · Design the index for "a user's recent posts" (<code>WHERE user_id = ? ORDER BY created_at DESC</code>).</summary>

Create a composite B-tree index on `(user_id, created_at)`. The first column narrows to one user's rows and the second keeps them sorted by time, so the database reads the newest rows directly and can stop at the `LIMIT` without a sort. Two single-column indexes cannot give that: combining them loses the order, so a sort step is still needed. Start from the API endpoint's access pattern, then pick the index.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · Your query uses <code>WHERE LOWER(email) = 'alice@example.com'</code> but is doing a sequential scan despite an index on <code>email</code>. Why, and what's the fix?</summary>

The index is on the raw column, so a query on `LOWER(email)` cannot use it. Create an **expression index**: `CREATE INDEX ... ON users(LOWER(email))`. The query must use the same expression to match it. The cost is that the expression is computed on every insert and on updates that touch the column. The same technique covers date truncation and JSON fields such as `metadata->>'order_type'`, and a `UNIQUE` expression index can enforce case-insensitive uniqueness.

</details>

<details>
<summary><strong>Q16 · Senior</strong> · A query is slow in production. How do you find out why?</summary>

Run `EXPLAIN (ANALYZE, BUFFERS)`. A `Seq Scan` on a large table suggests a missing index, an `Index Only Scan` is the best case, and a `Bitmap Heap Scan` is acceptable for ranges. If estimated rows differ greatly from actual rows, the planner statistics are stale, so run `ANALYZE`. Many `shared read` buffers against few `shared hit` mean the pages came from disk, so the cache is cold or the working set does not fit in memory.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · How do you add an index to a huge table that is serving live traffic?</summary>

Use `CREATE INDEX CONCURRENTLY` in PostgreSQL. A plain `CREATE INDEX` blocks writes, though not reads, for the whole build, which can be minutes on a large table. The concurrent build keeps the table writable, but it scans the table twice and waits for existing transactions, so it takes longer. Caveats: it cannot run inside a transaction, and a failed build leaves an invalid index that you must drop and retry. Monitor it with `pg_stat_progress_create_index`.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · A write-heavy table has ten indexes and writes are slow. What do you do?</summary>

Every index adds work to every write: one logical insert becomes a write to the table plus one to each index. In PostgreSQL, an update that changes any indexed column also loses the **HOT** optimisation, so it must add a new entry to every index on the table. Find indexes with `idx_scan = 0` in `pg_stat_user_indexes` and drop the unused ones, but keep primary-key and unique indexes, which enforce constraints even if never scanned, and make sure the stats cover a full business cycle. Merge overlapping indexes, since `(a)` is redundant next to `(a, b)`. Review regularly, since access patterns change.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · Orders are 99% completed, but your queries only touch pending ones. How do you index?</summary>

Use a **partial index**, for example `CREATE INDEX ... ON orders(user_id) WHERE status = 'pending'`. It indexes only the small subset you query, so it is much smaller, faster and cheaper to maintain than a full index. The planner uses it only when it can prove the query's `WHERE` implies the index condition, so a prepared statement with `status = $1` will not match. The same trick works for `deleted_at IS NULL` on soft-deleted tables.

</details>

<details>
<summary><strong>Q20 · Staff</strong> · Why do systems that work fine at 1M rows often fall over at 10M, and how do you prevent it?</summary>

A full scan grows linearly with the table, while an index lookup stays at a few page reads. At 1M rows the table often fits in memory and a scan is merely slow. At 10M it spills to disk, every request on that path scans, and concurrent scans saturate I/O, so one missing or badly ordered index can take the whole database down. Prevent it by deriving indexes from each endpoint's access pattern up front, testing plans with `EXPLAIN` on production-sized data, and alerting on slow queries and sequential scans of large tables.

</details>

<details>
<summary><strong>Q21 · Staff</strong> · <code>SELECT email, name FROM users WHERE user_id = ?</code> is your hottest query. Would you make a covering index, and what does it cost?</summary>

A **covering index** holds every column the query needs, so the database can answer with an **index-only scan** and skip the table fetch. In PostgreSQL 11+, write `CREATE INDEX ... ON users(user_id) INCLUDE (email, name)` so the extra columns ride in the leaf without affecting sort order. In PostgreSQL the table is still visited for pages not yet marked all-visible by vacuum, so the gain is largest on tables that change slowly. The price is a larger index and slower writes, so use it for hot read paths, not on write-heavy tables or rarely run queries.

</details>

<details>
<summary><strong>Q22 · Senior</strong> · Why can a random UUIDv4 primary key slow down inserts on a MySQL InnoDB table?</summary>

InnoDB stores the rows in a B+tree ordered by the **primary key**. A sequential key, such as an auto-increment `BIGINT` or a time-ordered UUIDv7, always inserts along the right-most path, so the same few pages stay hot in the buffer pool. A random UUIDv4 lands on an unpredictable leaf each time, so inserts read and write pages all over the tree, and rows created together end up far apart. The key is also 16 bytes instead of 8, which means fewer keys per page, and every secondary index stores a copy of it. Use a `BIGINT` or UUIDv7 when you need ordered, unique IDs.

</details>

<details>
<summary><strong>Q23 · Staff</strong> · An append-only events table holds years of data and is queried by time range. A B-tree on <code>created_at</code> is huge. What else could you use?</summary>

A **BRIN** (block range) index in PostgreSQL. Rows arrive in time order, so each group of adjacent pages covers a narrow time window. BRIN stores only a summary per block range, such as the minimum and maximum `created_at`, so the index is tiny, and a query skips every range whose window cannot match. It is **lossy**: matching ranges are read in full and rows are rechecked. It only works while physical order tracks the column, so updates or backfills that scatter old timestamps across the table weaken it.

</details>

### 🪤 Spot the Mistake

Each claim below is a common rule of thumb about indexes, and each is wrong or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "In a composite index, put the most selective column first."</summary>

The rule that matters is **equality columns first, then the range or sort column**. A range on the leading column stops later columns from narrowing the scan, however selective it is. For `WHERE user_id = ? AND created_at > ?`, `(user_id, created_at)` is right even if `created_at` alone is more selective. Selectivity only breaks ties between columns used the same way.

</details>

<details>
<summary><strong>M2</strong> · "If an index exists for the filter, an index scan is always faster than a full table scan."</summary>

Not when the filter matches a large share of rows. Each index hit can mean a random read into the table, while a full scan reads pages sequentially in large chunks. Past some fraction of the table the scan is cheaper, so the planner picks it on purpose. A sequential scan in `EXPLAIN` is not automatically a bug.

</details>

<details>
<summary><strong>M3</strong> · "With a covering index, the query never touches the table."</summary>

In PostgreSQL an index-only scan still has to check that each row is visible to the transaction. It uses the **visibility map** to skip the heap for pages marked all-visible by vacuum, and visits the heap for the rest. On a table with many recent changes, a covering index can save little.

</details>

<details>
<summary><strong>M4</strong> · "With separate indexes on <code>user_id</code> and <code>created_at</code>, the database can only use one of them."</summary>

PostgreSQL can combine indexes. It scans each one, builds an in-memory bitmap of matching rows, and ANDs or ORs the bitmaps before visiting the table. A composite index is usually faster for queries that always filter on both, and combining loses index order, so an `ORDER BY` still needs a sort. Separate indexes suit workloads that filter on either column alone.

</details>

<details>
<summary><strong>M5</strong> · "PostgreSQL B-tree indexes default to a fill factor of 100%."</summary>

The B-tree default is **90**. The value 100 is the default for tables, not indexes. The setting leaves free space in leaf pages during the initial build and when the index grows at its right-hand end. Lowering it, for example to 70, smooths out page splits on indexes that take many inserts or updates. 100 suits only static tables.

</details>

### 📖 Sources

- PostgreSQL Global Development Group, [Index-Only Scans and Covering Indexes](https://www.postgresql.org/docs/current/indexes-index-only-scans.html). Covers secondary indexes over the heap, the visibility map and `INCLUDE` columns.
- PostgreSQL Global Development Group, [CREATE INDEX](https://www.postgresql.org/docs/current/sql-createindex.html). Covers the B-tree fill factor default of 90 and the caveats of building concurrently.
- Markus Winand, [Greater, Less and Between](https://use-the-index-luke.com/sql/where-clause/searching-for-ranges/greater-less-between-tuning-sql-access-filter-predicates). Covers indexing for equality first, then ranges, and the most-selective-first myth.
- Ben Dicken (PlanetScale), [B-trees and database indexes](https://planetscale.com/blog/btrees-and-database-indexes). Covers B+tree lookups, InnoDB's primary-key-ordered table and secondary indexes, and why random UUID keys hurt inserts.
- RocksDB wiki, [RocksDB Overview](https://github.com/facebook/rocksdb/wiki/RocksDB-Overview). Covers the memtable, write-ahead log, SSTables, compaction styles and Bloom filters in an LSM store.

---

## 📚 Related Concepts

- [Data Modeling](./DataModelling.md) - Schema design and relationships
- [Database Sharding](./Sharding.md) - Horizontal partitioning strategies
- [Caching](./Caching.md) - Reduce database load
- [PostgreSQL](../SystemDesign/DeepDives/Postgresql.md) - B-Tree implementation details
- [Query Optimization](../SystemDesign/DeepDives/Postgresql.md#query-optimization-essentials) -
  Using indexes effectively

---

**Last Updated**: December 2024

> **💡 Remember**: In interviews, if unsure which index to use, B-Tree is always a safe choice. Focus on identifying access patterns from your API design, then match the right index type to those patterns.
