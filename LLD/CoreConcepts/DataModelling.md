# 📊 Data Modeling

> **Core Concept**: Data modeling is the process of defining how your application's data is structured, stored, and related. In system design interviews, you need to create clear, functional schemas aligned with your system's requirements.

## 📋 Table of Contents
- [Overview](#overview)
- [Database Model Options](#database-model-options)
- [Schema Design Fundamentals](#schema-design-fundamentals)
- [Best Practices](#best-practices)
- [Conclusion](#conclusion)

---

## 🎯 Overview

### What is Data Modeling?

Data modeling involves deciding:
- **What entities exist** in your system
- **How they're identified** (primary keys)
- **How they connect** to one another (relationships)

### Interview Context

In system design interviews:
- ✅ **Expected**: Clear, functional schema aligned with requirements
- ❌ **Not Expected**: Complete normalized database diagrams
- 🎯 **Focus**: Design something that won't crumble under expected usage

### When It Comes Up

```mermaid
graph TB
    RG[Requirements Gathering]
    CE[Core Entities<br/>2 minutes]
    HLD[High-Level Design<br/>10 minutes]
    SD[Schema Design]
    
    RG --> CE
    CE --> HLD
    HLD --> SD
    
    style CE fill:#EAF5FD
    style SD fill:#FFF6C9
```

1. **Requirements Gathering**: Identify core entities (usually map 1:1 with tables)
2. **High-Level Design**: Sketch basic schema with key fields, relationships, indexes

---

## 🧒 Layman's Explanation

Data modelling is choosing a **filing system** before the paperwork piles up. Say you file invoices in one **drawer per client** (the **schema**). "Show me all of Acme's invoices" is a five-second walk to one drawer, which is an **indexed read**. But "show me every invoice from March" means opening every drawer, which is a **full scan** (or a **cross-shard query** once the cabinet is split across rooms). Every filing choice makes some questions cheap and others painful, so you pick it from the questions you expect to ask most.

```mermaid
flowchart LR
    A["Drawer per client<br/>(schema design)"] --> B["Acme's invoices<br/>(query by customer)"]
    B --> C["Walk to one drawer<br/>(fast indexed read)"]
    A --> D["March invoices<br/>(query by date)"]
    D --> E["Open every drawer<br/>(full scan or cross-shard query)"]
    style A fill:#e1f5ff
    style C fill:#90EE90
    style E fill:#FFB6C1
```

---

## 🗄️ Database Model Options

```mermaid
graph LR
    DB[Database Types]
    
    DB --> SQL[Relational/SQL]
    DB --> DOC[Document]
    DB --> KV[Key-Value]
    DB --> WC[Wide-Column]
    DB --> GRAPH[Graph]
    
    SQL --> REC1[✅ Most Problems]
    DOC --> REC2[⚠️ Rare]
    KV --> REC3[⚠️ Caching Layer]
    WC --> REC4[⚠️ Very Specific]
    GRAPH --> REC5[❌ Almost Never]
    
    style SQL fill:#DDF3EC
    style DOC fill:#FFF6C9
    style KV fill:#FFF6C9
    style WC fill:#FFF6C9
    style GRAPH fill:#FCE5EA
```

> **💡 Interview Tip**: Default to PostgreSQL unless requirements clearly signal a specialized model.

---

### 1️⃣ Relational Databases (SQL)

**Structure**: Tables with fixed schemas, rows represent entities, columns represent attributes

**Key Features**:
- Foreign keys enforce relationships
- ACID guarantees for transactions
- Complex query support with JOINs

#### Example Schema

```mermaid
erDiagram
    USERS ||--o{ POSTS : creates
    USERS ||--o{ COMMENTS : writes
    USERS ||--o{ LIKES : gives
    POSTS ||--o{ COMMENTS : has
    POSTS ||--o{ LIKES : receives
    
    USERS {
        int id PK
        string username
        string email
        timestamp created_at
    }
    
    POSTS {
        int id PK
        int user_id FK
        text content
        timestamp created_at
    }
    
    COMMENTS {
        int id PK
        int post_id FK
        int user_id FK
        text content
        timestamp created_at
    }
    
    LIKES {
        int user_id FK
        int post_id FK
        timestamp created_at
    }
```

#### Sample Tables

**Users Table**:
| id | username | email | created_at |
|----|----------|-------|------------|
| 1 | john_doe | john@example.com | 2024-01-01 10:00:00 |
| 2 | jane_doe | jane@example.com | 2024-01-01 10:05:00 |
| 3 | bob_smith | bob@example.com | 2024-01-01 10:10:00 |

**Posts Table**:
| id | user_id | content | created_at |
|----|---------|---------|------------|
| 1 | 1 | Hello, world! | 2024-01-01 10:00:00 |
| 2 | 1 | My first post | 2024-01-01 10:05:00 |
| 3 | 2 | Another post | 2024-01-01 10:10:00 |

**Likes Table**:
| user_id | post_id | created_at |
|---------|---------|------------|
| 1 | 1 | 2024-01-01 10:00:00 |
| 2 | 1 | 2024-01-01 10:05:00 |
| 2 | 3 | 2024-01-01 10:10:00 |

#### When to Use

```mermaid
flowchart TB
    START[Choose Database]
    Q1{Need strong<br/>consistency?}
    Q2{Complex<br/>relationships?}
    Q3{Complex<br/>queries?}
    SQL[✅ Use SQL]
    MAYBE[Maybe Other Options]
    
    START --> Q1
    Q1 -->|Yes| SQL
    Q1 -->|No| Q2
    Q2 -->|Yes| SQL
    Q2 -->|No| Q3
    Q3 -->|Yes| SQL
    Q3 -->|No| MAYBE
    
    style SQL fill:#DDF3EC
```

✅ **Best For**:
- Strong consistency requirements (payments, inventory)
- Complex queries with JOINs
- Clear entity relationships
- Most system design problems

⚠️ **Watch Out**:
- Multi-table JOINs can become performance traps at scale
- May need denormalized views, caching, or pre-computed results

**Technologies**: PostgreSQL, MySQL, SQLite

---

### 2️⃣ Document Databases

**Structure**: JSON-like documents with flexible schemas

**Key Features**:
- Schema flexibility
- Nested/embedded data
- No JOINs required

#### Example Structure

```mermaid
graph TB
    subgraph "Document Store"
        USER1[User Document 1]
        USER2[User Document 2]
    end
    
    subgraph "User 1 Document"
        U1ID[_id: 507f1f77...]
        U1NAME[username: john_doe]
        U1EMAIL[email: john@example.com]
        U1POSTS[posts: Array]
        POST1[Post 1: Hello world]
        POST2[Post 2: My first post]
    end
    
    USER1 --> U1ID
    USER1 --> U1NAME
    USER1 --> U1EMAIL
    USER1 --> U1POSTS
    U1POSTS --> POST1
    U1POSTS --> POST2
    
    style USER1 fill:#EAF5FD
    style U1POSTS fill:#FFF6C9
```

#### Sample Document

```json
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

#### When to Use

✅ **Consider When**:
- Schema changes frequently
- Deeply nested data requiring many JOINs in SQL
- Different records have vastly different structures
- User profiles with varying detail levels

⚠️ **Trade-offs**:
- Updating a post requires modifying entire user document
- More aggressive denormalization
- Trades storage space and update complexity for read performance

❌ **Interview Reality**: System design interviews have concise, stable requirements - unlikely to need schema flexibility

**Technologies**: MongoDB, Firestore, CouchDB

---

### 3️⃣ Key-Value Stores

**Structure**: Simple key → value lookups

**Key Features**:
- Extremely fast lookups
- Limited query capabilities
- Simple operations

```mermaid
graph LR
    subgraph "Key-Value Store"
        K1[user:1001] --> V1[User Object]
        K2[session:abc123] --> V2[Session Data]
        K3[cart:xyz789] --> V3[Cart Items]
    end
    
    APP[Application] -->|GET key| K1
    APP -->|SET key, value| K2
    APP -->|GET key| K3
    
    style K1 fill:#EAF5FD
    style K2 fill:#EAF5FD
    style K3 fill:#EAF5FD
```

#### Common Pattern: Cache + SQL

```mermaid
sequenceDiagram
    participant Client
    participant Cache as Redis Cache
    participant DB as SQL Database
    
    Client->>Cache: GET user:1001
    alt Cache Hit
        Cache-->>Client: User data
    else Cache Miss
        Cache->>DB: SELECT * FROM users WHERE id=1001
        DB-->>Cache: User data
        Cache->>Cache: SET user:1001
        Cache-->>Client: User data
    end
```

#### When to Use

✅ **Best For**:
- Caching hot data
- Session storage
- Feature flags
- High-write scenarios with simple lookups

⚠️ **Data Modeling Impact**:
- Very flat schema
- Heavy denormalization
- Duplicate data across multiple keys for different access patterns
- Great for reads, terrible for consistency

> **💡 Key Insight**: "Over SQL" is misleading - use BOTH together. SQL as source of truth, key-value cache for hot data.

**Technologies**: Redis, DynamoDB, Memcached

---

### 4️⃣ Wide-Column Databases

**Structure**: Column families where rows can have different columns

**Key Features**:
- Optimized for massive write-heavy workloads
- Time-series data
- Append-only operations

```mermaid
graph TB
    subgraph "Wide-Column Store"
        ROW[User Row: john_doe]
        CF1[Column Family: Posts]
        CF2[Column Family: Activity]
        
        ROW --> CF1
        ROW --> CF2
        
        CF1 --> C1[2024-01-01:post1]
        CF1 --> C2[2024-01-02:post2]
        CF1 --> C3[2024-01-03:post3]
        
        CF2 --> A1[2024-01-01:login]
        CF2 --> A2[2024-01-02:like]
        CF2 --> A3[2024-01-03:comment]
    end
    
    style ROW fill:#EAF5FD
    style CF1 fill:#FFF6C9
    style CF2 fill:#FFF6C9
```

#### When to Use

✅ **Consider When**:
- Enormous write volumes
- Time-series data
- Analytics workloads
- Event logging, IoT sensor data, telemetry

⚠️ **Data Modeling Impact**:
- Design around query patterns more than SQL
- Duplicate data across column families
- Time becomes first-class citizen

**Technologies**: Cassandra, HBase

---

### 5️⃣ Graph Databases

**Structure**: Nodes and edges optimizing for relationship traversal

```mermaid
graph TB
    U1((User 1))
    U2((User 2))
    U3((User 3))
    U4((User 4))
    
    U1 -->|follows| U2
    U1 -->|follows| U3
    U2 -->|follows| U3
    U2 -->|follows| U4
    U3 -->|follows| U4
    U4 -->|follows| U1
    
    style U1 fill:#EAF5FD
    style U2 fill:#EAF5FD
    style U3 fill:#EAF5FD
    style U4 fill:#EAF5FD
```

#### When to Use

❌ **Interview Reality**: Almost never!

**Why?**
- Even Facebook uses MySQL for social graph
- LinkedIn and Twitter use SQL for core relationships
- Adds unnecessary operational complexity
- Common mistake showing off sophistication

> **⚠️ Warning**: Graph databases sound sophisticated but are a red flag in most interviews.

**Technologies**: Neo4j, Amazon Neptune

---

## 🏗️ Schema Design Fundamentals

### Step 1: Start with Requirements

```mermaid
flowchart TB
    REQ[Requirements]
    
    REQ --> VOL[Data Volume]
    REQ --> ACCESS[Access Patterns]
    REQ --> CONS[Consistency Requirements]
    
    VOL --> VOL1[Where data physically lives]
    VOL --> VOL2[Single vs multiple stores]
    
    ACCESS --> ACC1[How data is queried]
    ACCESS --> ACC2[Which indexes needed]
    
    CONS --> CON1[ACID guarantees needed?]
    CONS --> CON2[Eventual consistency OK?]
    
    style REQ fill:#EAF5FD
    style VOL fill:#FFF6C9
    style ACCESS fill:#DDF3EC
    style CONS fill:#FFF6C9
```

#### Three Key Factors

**1. Data Volume**
- Determines where data can physically live
- Drives schema partitioning decisions
- Millions of users might need distributed stores

**2. Access Patterns** ⭐ *Most Important*
- How will data be queried?
- Drives index design
- Comes naturally from API endpoints

**3. Consistency Requirements**
- Strong consistency (ACID) → same database
- Eventual consistency → can distribute across systems

> **💡 Interview Tip**: Explicitly tie schema choices back to these factors:
> 
> *"Since we need to load feeds quickly and likes can be eventually consistent, I'll denormalize like counts into the posts table."*

---

### Step 2: Entities, Keys & Relationships

```mermaid
erDiagram
    USERS ||--o{ POSTS : "creates (1:N)"
    POSTS ||--o{ COMMENTS : "has (1:N)"
    USERS ||--o{ COMMENTS : "writes (1:N)"
    USERS }o--o{ POSTS : "likes (N:M)"
    
    USERS {
        int id PK "System-generated"
        string username
        string email "UNIQUE, NOT NULL"
        timestamp created_at
    }
    
    POSTS {
        int id PK "System-generated"
        int user_id FK "References users.id"
        text content "NOT NULL"
        timestamp created_at
    }
    
    COMMENTS {
        int id PK "System-generated"
        int post_id FK "References posts.id"
        int user_id FK "References users.id"
        text content "NOT NULL"
        timestamp created_at
    }
    
    LIKES {
        int user_id FK "References users.id"
        int post_id FK "References posts.id"
        timestamp created_at
        PRIMARY_KEY user_id_post_id "Composite PK"
    }
```

#### Primary Keys (PK)

✅ **Use**: System-generated IDs (user_id, post_id)
❌ **Avoid**: Business data (email addresses)

**Why?** System-generated keys stay stable even when business rules change.

#### Relationships

```mermaid
graph TB
    subgraph "One-to-Many (1:N)"
        U1[User]
        P1[Post 1]
        P2[Post 2]
        P3[Post 3]
        U1 --> P1
        U1 --> P2
        U1 --> P3
    end
    
    subgraph "Many-to-Many (N:M)"
        UA[User A]
        UB[User B]
        PA[Post X]
        PB[Post Y]
        UA -.->|likes| PA
        UA -.->|likes| PB
        UB -.->|likes| PA
        UB -.->|likes| PB
    end
    
    subgraph "One-to-One (1:1)"
        UC[User]
        PROF[Profile]
        UC --- PROF
        NOTE[Rare - usually merge tables]
    end
    
    style U1 fill:#EAF5FD
    style UA fill:#EAF5FD
    style UB fill:#EAF5FD
    style UC fill:#EAF5FD
```

**Types**:
- **One-to-Many (1:N)**: User has many posts, post has many comments
- **Many-to-Many (N:M)**: Users like many posts, posts liked by many users
- **One-to-One (1:1)**: Rare, often means tables should merge

#### Foreign Keys

**Benefits**:
- Enforce referential integrity
- Prevent orphaned records (post referencing non-existent user)

**Trade-offs**:
- Write performance cost (validation overhead)
- At large scale, some drop them and enforce in application

#### Constraints

```sql
-- Examples
email VARCHAR(255) UNIQUE NOT NULL
price DECIMAL(10,2) CHECK (price > 0)
username VARCHAR(50) NOT NULL
```

Benefits: Protect data quality at database level
Cost: Add write overhead

---

### Step 3: Indexing for Access Patterns

```mermaid
graph TB
    Q[Query Requirements]
    
    Q --> Q1[GET /users/:id/posts]
    Q --> Q2[GET /feed/recent]
    Q --> Q3[GET /users/:id/posts/recent]
    
    Q1 --> I1[Index: posts.user_id]
    Q2 --> I2[Index: posts.created_at]
    Q3 --> I3[Composite Index:<br/>posts.user_id, created_at]
    
    style Q fill:#EAF5FD
    style I1 fill:#DDF3EC
    style I2 fill:#DDF3EC
    style I3 fill:#FFF6C9
```

#### How Indexes Work

Think of indexes like a book's index:
- Without index: Read every page to find "normalization"
- With index: Jump directly to page 149

#### Index Strategy

```mermaid
sequenceDiagram
    participant API as API Endpoint
    participant IDX as Index Design
    participant DB as Database
    
    Note over API: GET /users/123/posts?sort=recent
    API->>IDX: What indexes needed?
    IDX->>IDX: user_id needed for filtering
    IDX->>IDX: created_at needed for sorting
    IDX->>DB: Create composite index<br/>(user_id, created_at)
    DB-->>API: Fast query execution
```

**Example Indexes**:

| Query | Index |
|-------|-------|
| All posts by user | `posts.user_id` |
| Recent posts chronologically | `posts.created_at` |
| User's recent posts | `(user_id, created_at)` composite |

> **💡 Interview Tip**: Connect indexes directly to API endpoints:
> 
> *"The GET /users/{id}/posts endpoint needs an index on posts.user_id"*

---

### Step 4: Normalization vs Denormalization

```mermaid
graph TB
    START[Data Design]
    
    START --> NORM[Normalized<br/>One source of truth]
    START --> DENORM[Denormalized<br/>Duplicated data]
    
    NORM --> NORMP[✅ No duplication<br/>✅ Consistent updates<br/>❌ JOINs needed]
    DENORM --> DENORMP[✅ Fast reads<br/>❌ Update complexity<br/>❌ Consistency risk]
    
    style NORM fill:#DDF3EC
    style DENORM fill:#FFF6C9
```

#### Normalized Schema

Each piece of information stored **exactly once**:

**Users Table**:
| id | username | email |
|----|----------|-------|
| 1 | john_doe | john@example.com |
| 2 | jane_doe | jane@example.com |

**Posts Table**:
| id | user_id | content | created_at |
|----|---------|---------|------------|
| 1 | 1 | Hello, world! | 2024-01-01 10:00:00 |
| 2 | 1 | My first post | 2024-01-01 10:05:00 |

✅ **Pros**: Update username once, consistent everywhere
❌ **Cons**: Need JOIN to get username with post

#### Denormalized Schema

**Posts Table** (with duplicated user data):
| id | user_id | username | email | content | created_at |
|----|---------|----------|-------|---------|------------|
| 1 | 1 | john_doe | john@example.com | Hello, world! | 2024-01-01 10:00:00 |
| 2 | 1 | john_doe | john@example.com | My first post | 2024-01-01 10:05:00 |

✅ **Pros**: No JOIN needed for display
❌ **Cons**: Must update ALL posts if username changes

#### Decision Framework

```mermaid
flowchart TB
    START[Should I Denormalize?]
    
    START --> Q1{Strong consistency<br/>required?}
    Q1 -->|Yes| NORM1[❌ Stay Normalized]
    Q1 -->|No| Q2{High read volume?}
    
    Q2 -->|No| NORM2[❌ Stay Normalized]
    Q2 -->|Yes| Q3{Data changes<br/>frequently?}
    
    Q3 -->|Yes| CACHE[✅ Use Cache Layer<br/>Normalized DB + Denormalized Cache]
    Q3 -->|No| Q4{Need for specific<br/>use case?}
    
    Q4 -->|Analytics/Reporting| DENORM1[✅ Denormalize]
    Q4 -->|Event Logs/Audit| DENORM2[✅ Denormalize<br/>Point-in-time snapshot]
    Q4 -->|Search Systems| DENORM3[✅ Denormalize<br/>Read-optimized]
    Q4 -->|General Use| NORM3[❌ Stay Normalized]
    
    style NORM1 fill:#FCE5EA
    style NORM2 fill:#FCE5EA
    style NORM3 fill:#FCE5EA
    style CACHE fill:#DDF3EC
    style DENORM1 fill:#FFF6C9
    style DENORM2 fill:#FFF6C9
    style DENORM3 fill:#FFF6C9
```

#### Interview Strategy

✅ **Default**: Start with normalized model
⚠️ **Denormalize only when**:
- Analytics/reporting (infrequent data changes)
- Event logs/audit trails (point-in-time snapshots)
- Read-optimized systems like search (consistency less critical)

> **💡 Best Practice**: Keep source of truth normalized, use cache layer for denormalized fast reads.

---

### Step 5: Scaling and Sharding

When data exceeds single database capacity:

```mermaid
graph TB
    subgraph "Single Database"
        SD[Limited by:<br/>Storage capacity<br/>CPU<br/>Memory<br/>I/O throughput]
    end
    
    subgraph "Sharded by User ID"
        LB[Load Balancer/<br/>Router]
        S1[Shard 1<br/>Users 1-10000]
        S2[Shard 2<br/>Users 10001-20000]
        S3[Shard 3<br/>Users 20001-30000]
        
        LB --> S1
        LB --> S2
        LB --> S3
    end
    
    style SD fill:#FCE5EA
    style LB fill:#EAF5FD
    style S1 fill:#DDF3EC
    style S2 fill:#DDF3EC
    style S3 fill:#DDF3EC
```

#### Shard Key Selection

```mermaid
flowchart TB
    START[Choose Shard Key]
    
    START --> Q1{Primary access<br/>pattern?}
    
    Q1 -->|Posts by user| USER[Shard by user_id<br/>Keeps user data together]
    Q1 -->|Recent posts<br/>across users| TIME[Shard by time ranges<br/>Enables time-based queries]
    Q1 -->|Geographic<br/>queries| GEO[Shard by region<br/>Locality benefits]
    
    USER --> USERP[✅ User's posts on same shard<br/>❌ Cross-user queries expensive]
    TIME --> TIMEP[✅ Recent data queries fast<br/>❌ User data scattered]
    GEO --> GEOP[✅ Regional queries fast<br/>❌ Global queries expensive]
    
    style USER fill:#DDF3EC
    style TIME fill:#FFF6C9
    style GEO fill:#FFF6C9
```

#### Cross-Shard Query Problem

```mermaid
sequenceDiagram
    participant Client
    participant Router
    participant S1 as Shard 1<br/>(User A posts)
    participant S2 as Shard 2<br/>(User B posts)
    participant S3 as Shard 3<br/>(User C posts)
    
    Note over Client: GET /feed<br/>(posts from users A, B, C)
    
    Client->>Router: Query feed
    Router->>S1: Get User A posts
    Router->>S2: Get User B posts
    Router->>S3: Get User C posts
    S1-->>Router: Results
    S2-->>Router: Results
    S3-->>Router: Results
    Router->>Router: Merge & Sort
    Router-->>Client: Combined feed
    
    Note over Router: ⚠️ Expensive!<br/>Multiple network calls<br/>Merge complexity
```

#### Best Practices

✅ **Do**:
- Shard by primary access pattern
- Keep related data together
- Choose permanent shard key carefully

❌ **Avoid**:
- Cross-shard queries when possible
- Frequent re-sharding (expensive)
- Shard keys causing hotspots

> **⚠️ Warning**: Shard key choice is often permanent and affects every query.

---

## ✅ Best Practices

### Interview Checklist

```mermaid
flowchart TB
    START[Data Modeling in Interview]
    
    START --> S1[1. Determine Database Type]
    S1 --> S2[2. List Entities & Columns]
    S2 --> S3[3. Specify Keys & Relationships]
    S3 --> S4[4. Add Indexes]
    S4 --> S5[5. Consider Denormalization]
    S5 --> S6[6. Plan Sharding if Needed]
    
    S1 --> S1A[Default: PostgreSQL]
    S2 --> S2A[Map from functional requirements]
    S3 --> S3A[PKs, FKs, constraints]
    S4 --> S4A[Based on access patterns]
    S5 --> S5A[Only for performance]
    S6 --> S6A[Shard key matches access pattern]
    
    style START fill:#EAF5FD
    style S1 fill:#DDF3EC
    style S2 fill:#DDF3EC
    style S3 fill:#DDF3EC
    style S4 fill:#DDF3EC
    style S5 fill:#FFF6C9
    style S6 fill:#FFF6C9
```

### Final Whiteboard Example

```mermaid
erDiagram
    USERS ||--o{ POSTS : creates
    USERS ||--o{ FOLLOWS : follower
    USERS ||--o{ FOLLOWS : followed
    POSTS ||--o{ LIKES : receives
    USERS ||--o{ LIKES : gives
    
    USERS {
        int id PK
        string username "INDEX"
        string email "UNIQUE"
        timestamp created_at
        string bio
    }
    
    POSTS {
        int id PK
        int user_id FK "INDEX"
        text content
        timestamp created_at "INDEX"
        int like_count "Denormalized"
    }
    
    FOLLOWS {
        int follower_id FK "Composite INDEX"
        int followed_id FK "Composite INDEX"
        timestamp created_at
    }
    
    LIKES {
        int user_id FK
        int post_id FK
        timestamp created_at
    }
```

**Notes on Schema**:
- **Database**: PostgreSQL
- **Indexes**:
  - `users.username` for lookups
  - `posts(user_id, created_at)` composite for user's recent posts
  - `follows(follower_id)` for finding who user follows
  - `follows(followed_id)` for finding followers
- **Denormalization**: `like_count` in posts table (eventual consistency OK)
- **Sharding**: Shard by `user_id` (keeps user's content together)

### Common Mistakes to Avoid

```mermaid
graph TB
    MISTAKES[Common Mistakes]
    
    MISTAKES --> M1[❌ Choosing Exotic DBs]
    MISTAKES --> M2[❌ Over-Normalization]
    MISTAKES --> M3[❌ Under-Normalization]
    MISTAKES --> M4[❌ Ignoring Indexes]
    MISTAKES --> M5[❌ Wrong Shard Key]
    MISTAKES --> M6[❌ Graph Databases]
    
    M1 --> M1A[Stick to PostgreSQL]
    M2 --> M2A[Denormalize for performance]
    M3 --> M3A[Start normalized first]
    M4 --> M4A[Tie to API endpoints]
    M5 --> M5A[Match access patterns]
    M6 --> M6A[Even Facebook uses MySQL]
    
    style M1 fill:#FCE5EA
    style M2 fill:#FCE5EA
    style M3 fill:#FCE5EA
    style M4 fill:#FCE5EA
    style M5 fill:#FCE5EA
    style M6 fill:#FCE5EA
```

---

## 🎯 Conclusion

### Key Takeaways

```mermaid
mindmap
    root((Data Modeling))
        Database Choice
            Default to SQL
            PostgreSQL recommended
            Avoid exotic types
        Schema Design
            Start with requirements
            Define entities clearly
            Use system-generated keys
        Performance
            Index access patterns
            Start normalized
            Cache for speed
        Scaling
            Shard by access pattern
            Avoid cross-shard queries
            Choose permanent shard key
```

### Interview Strategy

**Goal**: Show you can design a reasonable schema that supports requirements, then move on.

**Steps**:
1. ✅ Outline core entities early
2. ✅ Choose database type (default: PostgreSQL)
3. ✅ List columns fulfilling functional requirements
4. ✅ Specify primary and foreign keys
5. ✅ Determine indexes based on access patterns
6. ✅ Consider denormalization only for performance
7. ✅ Plan sharding if needed with appropriate shard key

**Time Allocation**:
- Core entities: 2 minutes (during requirements)
- Schema design: Part of 10-minute high-level design
- Don't spend too long - it's not the focus!

### Remember

> **💡 Data modeling is NOT the focus of system design interviews, but it IS a core part. Design something clear and functional that supports your requirements, tie decisions back to requirements, then move forward confidently.**

---

## 🏭 Production Data Modeling Tricks

### UUID vs Auto-Increment IDs

```mermaid
graph LR
    subgraph "Auto-Increment (1, 2, 3...)"
        A1[✅ Smaller storage: 8 bytes]
        A2[✅ Sequential writes: better B-tree]
        A3[❌ Exposes business data: 'order #1001']
        A4[❌ Shard hotspot: all inserts go to last page]
        A5[❌ Merge conflicts across databases]
    end

    subgraph "UUID v4 (random)"
        B1[❌ Larger: 16 bytes or 36-char string]
        B2[❌ Random writes: B-tree fragmentation]
        B3[✅ Opaque: no business leakage]
        B4[✅ Shard-safe: distributes naturally]
        B5[✅ Merge-safe: globally unique]
    end

    subgraph "UUID v7 (time-ordered)"
        C1[❌ Larger: 16 bytes]
        C2[✅ Sequential in time: good B-tree]
        C3[✅ Opaque]
        C4[✅ Shard-safe]
        C5[✅ Sortable by creation time]
        C6[🌟 Best of both worlds]
    end

    style C6 fill:#DDF3EC
```

**Production recommendation**: Use **UUID v7** (time-ordered UUID) for new systems. It's globally unique (safe for sharding), roughly sequential (good for B-tree inserts), and sortable. Available in PostgreSQL 17+ and most modern UUIDs libraries.

```sql
-- PostgreSQL: Use gen_random_uuid() for v4 or install pg_uuidv7 for v7
CREATE TABLE orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- or with UUID v7: DEFAULT uuid_generate_v7()
    user_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

### Soft Deletes — Never Delete, Always Archive

```sql
-- ❌ Hard delete: permanent, breaks audit trails, can't recover
DELETE FROM users WHERE id = 123;

-- ✅ Soft delete: mark as deleted, keep the row
ALTER TABLE users ADD COLUMN deleted_at TIMESTAMPTZ;

-- "Delete" a user
UPDATE users SET deleted_at = NOW() WHERE id = 123;

-- Query active users (add to all queries or use a view)
SELECT * FROM users WHERE deleted_at IS NULL;

-- Partial index for active users (avoid indexing deleted rows)
CREATE INDEX idx_users_active_email ON users(email)
WHERE deleted_at IS NULL;
```

**When to use soft deletes**:
- Regulatory compliance (GDPR requires data retention periods)
- Audit trails (finance, healthcare)
- Undo functionality

**When NOT to use**: High-write tables (logs, events) where soft deletes bloat the table. Use archival tables instead.

---

### Zero-Downtime Schema Migrations (Expand/Contract)

Adding NOT NULL columns or renaming columns breaks live deployments. The safe pattern:

```mermaid
graph LR
    P1[Phase 1: Expand<br/>Add new column nullable<br/>Deploy code that writes to both]
    P2[Phase 2: Backfill<br/>Populate new column<br/>for existing rows]
    P3[Phase 3: Constrain<br/>Add NOT NULL after backfill<br/>Update reads to use new column]
    P4[Phase 4: Contract<br/>Remove old column<br/>Cleanup old code]

    P1 --> P2 --> P3 --> P4

    style P1 fill:#EAF5FD
    style P2 fill:#FFF6C9
    style P3 fill:#FFF6C9
    style P4 fill:#DDF3EC
```

```sql
-- Phase 1: Add column nullable (instant, no lock)
ALTER TABLE users ADD COLUMN phone_number VARCHAR(20);

-- Phase 2: Backfill in batches (throttled to avoid DB overload)
UPDATE users SET phone_number = 'UNKNOWN'
WHERE id BETWEEN 1 AND 10000 AND phone_number IS NULL;
-- ... repeat in batches ...

-- Phase 3: Add constraint (only safe after full backfill)
ALTER TABLE users ALTER COLUMN phone_number SET NOT NULL;

-- Phase 4: Deploy code that no longer uses old column, then drop
ALTER TABLE users DROP COLUMN old_phone;
```

**Tools**: Flyway, Liquibase, gh-ost (GitHub's online schema change tool for MySQL), pgroll for PostgreSQL.

---

### Denormalized Counters — Keep Them Async

Storing counts in the parent row (e.g., `like_count` on posts) is a denormalization trick:

```sql
-- ❌ Slow: count query on every page load
SELECT COUNT(*) FROM likes WHERE post_id = 123;

-- ✅ Fast: read pre-computed count
SELECT like_count FROM posts WHERE id = 123;
-- But how do you keep it accurate?
```

**Safe async update pattern**:

```python
# On like:
# 1. Insert into likes table (source of truth)
db.execute("INSERT INTO likes (user_id, post_id) VALUES (?, ?)", user_id, post_id)

# 2. Async increment counter (via message queue or direct Redis)
redis.incr(f"like_count:{post_id}")

# 3. Background job periodically syncs Redis → DB
# (handles Redis failures)
def sync_like_counts():
    for post_id in redis.scan("like_count:*"):
        count = redis.get(f"like_count:{post_id}")
        db.execute("UPDATE posts SET like_count = ? WHERE id = ?",
                   count, post_id)
```

**Shopify** uses this pattern for order counts per storefront. **Instagram** pre-computes like counts and stores them in a separate table updated via background workers.

---

### Event Sourcing — Store What Happened, Not Current State

Instead of storing the current state, store every change as an immutable event:

```mermaid
graph LR
    subgraph "Traditional (State-Based)"
        T1[orders table]
        T1 --> TR1["{id: 1, status: delivered, total: 50}"]
        NOTE1[One row per order<br/>History lost on update]
    end

    subgraph "Event Sourcing"
        E1[order_events table]
        E1 --> EV1["{order_id: 1, type: created, data: ...}"]
        E1 --> EV2["{order_id: 1, type: paid, data: ...}"]
        E1 --> EV3["{order_id: 1, type: shipped, data: ...}"]
        E1 --> EV4["{order_id: 1, type: delivered, data: ...}"]
        NOTE2[Replay events to get current state<br/>Full audit trail built-in]
    end

    style NOTE1 fill:#FFF6C9
    style NOTE2 fill:#DDF3EC
```

```sql
CREATE TABLE order_events (
    id          BIGSERIAL PRIMARY KEY,
    order_id    UUID NOT NULL,
    event_type  VARCHAR(50) NOT NULL,  -- 'created', 'paid', 'cancelled'
    event_data  JSONB NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Current state = replay of all events for that order
SELECT event_type, event_data, created_at
FROM order_events
WHERE order_id = '...'
ORDER BY created_at;
```

**When to use**: Financial ledgers, order management, audit systems.
**When NOT to use**: Simple CRUD with no history requirements (adds complexity).

**Companies using event sourcing**: Shopify (order events), financial institutions (transaction ledgers), any GDPR-compliant audit system.

---

### CQRS — Different Models for Reads and Writes

Command Query Responsibility Segregation separates the write model (normalized, consistent) from the read model (denormalized, fast):

```mermaid
graph TB
    subgraph "Write Side (Command)"
        CMD[Create Order Command]
        WRITE_DB[(Normalized PostgreSQL<br/>Source of truth)]
        CMD --> WRITE_DB
        WRITE_DB -->|Events| MQ[Message Queue<br/>Kafka]
    end

    subgraph "Read Side (Query)"
        MQ -->|Project events| READ_DB[(Denormalized<br/>Elasticsearch / Redis<br/>Precomputed views)]
        QUERY[Get My Feed Query]
        QUERY --> READ_DB
    end

    NOTE[Writes: consistent, normalized<br/>Reads: fast, denormalized<br/>Eventually consistent]

    style WRITE_DB fill:#EAF5FD
    style READ_DB fill:#DDF3EC
```

**Twitter's feed**: Writes go to a normalized DB. A background fan-out process writes tweet IDs to each follower's timeline cache (Redis sorted set). Reads come from the cache, not the DB. This is CQRS in practice.

---

### Time-Series Data Modeling

IoT, metrics, and logs need special modeling:

```sql
-- ❌ Wrong: all data in one table, millions of rows
CREATE TABLE metrics (
    id         BIGSERIAL PRIMARY KEY,
    sensor_id  INT,
    value      FLOAT,
    timestamp  TIMESTAMPTZ
);

-- ✅ Right: partition by time + use TimescaleDB or native partitioning
CREATE TABLE metrics (
    sensor_id  INT,
    value      FLOAT,
    timestamp  TIMESTAMPTZ NOT NULL
) PARTITION BY RANGE (timestamp);

-- PostgreSQL creates separate physical tables per partition
CREATE TABLE metrics_2026_01 PARTITION OF metrics
FOR VALUES FROM ('2026-01-01') TO ('2026-02-01');

-- Or use TimescaleDB (automatic partitioning + compression)
SELECT create_hypertable('metrics', 'timestamp', chunk_time_interval => INTERVAL '1 day');
```

**Rules for time-series**:
- Partition by time — queries on recent data only touch recent partitions
- Drop old partitions instead of DELETE (instant, no vacuum needed)
- Compress old chunks (TimescaleDB achieves 90%+ compression)
- Index on `(sensor_id, timestamp)` for per-sensor time range queries

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: Entities, Keys and Relationships

<details>
<summary><strong>Q1 · Mid</strong> · Walk me through how you get from the requirements to a first schema.</summary>

List the **core entities** from the requirements early, since each usually becomes one table. Give each a system-generated primary key, add the key fields, and draw the relationships: 1:N as a foreign key on the child, N:M as a join table. Then read each API endpoint's access pattern to choose indexes, and pick the database from the consistency needs. Aim for a clear, functional schema that matches the requirements, not a fully normalized diagram of everything, and tie each choice back to a requirement.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is the difference between a primary key and a foreign key, and why use a system-generated primary key instead of something like email?</summary>

A **primary key** uniquely identifies each row in its own table, such as `users.id`. A **foreign key** is a column that points at another table's primary key, such as `posts.user_id`, and the database rejects a value that has no matching row. Use a system-generated ID as the primary key because it stays stable when business data changes, such as a user changing their email. If email were the key, every table that references it would need updating. Keep email as a `UNIQUE NOT NULL` column instead.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · How do you represent one-to-many and many-to-many relationships? Use "users like posts" as the example.</summary>

**One-to-many** puts a foreign key on the "many" side: each post carries `user_id`. **Many-to-many** needs a **join table**, because neither side can hold a list of the other. For likes, create `likes(user_id, post_id, created_at)` with foreign keys to both tables and a **composite primary key** `(user_id, post_id)`, which also stops a user liking the same post twice. **One-to-one** is rare and usually means the two tables could merge.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What problem does normalization solve? Give an example.</summary>

Normalization stores **each fact once**, so it can't go out of sync. Suppose every post row also held the author's username. Renaming the user means updating every one of their posts, and any row the update misses now disagrees with the rest. That is an **update anomaly**. Normalizing moves the username to `users` and leaves only `user_id` on posts, so a rename is one write. The cost is a JOIN on read. Third normal form is enough for most applications.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · A <code>posts.user_id</code> foreign key references <code>users</code>. What happens when you delete a user who still has posts?</summary>

By default (`NO ACTION`) PostgreSQL rejects the delete with an error, because the posts would point at a missing user. You choose the behaviour on the constraint: `ON DELETE CASCADE` deletes the posts too, `ON DELETE SET NULL` keeps them with no author, and `RESTRICT` always blocks the delete. Pick by meaning: an order's line items cascade, but a product that orders reference should be restricted. PostgreSQL does not index the referencing column for you, so add an index on `posts.user_id` or every delete of a user scans `posts`.

</details>

### 🗄️ Choosing a Database

<details>
<summary><strong>Q6 · Mid</strong> · Which database do you default to in a system design interview, and why?</summary>

**PostgreSQL**, unless requirements clearly point elsewhere. It gives ACID transactions, foreign keys and JOINs, which fit strong consistency needs like payments and inventory and most clearly relational problems. Mention the watch-out: multi-table JOINs can become performance traps at scale, so you may add denormalized views, caching or precomputed results.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · When would you choose a document database over SQL?</summary>

When the schema changes frequently, data is deeply nested and would need many JOINs in SQL, or records have very different structures, like varied user profiles. The trade-offs: data copied into several documents must be updated in every copy, and arrays that grow without bound push a document toward MongoDB's 16 MB limit. Interview requirements are usually stable, so SQL is the safer default.

</details>

<details>
<summary><strong>Q8 · Mid</strong> · Should a key-value store replace SQL for hot data?</summary>

Use both. SQL stays the **source of truth** and a key-value cache such as Redis holds hot data: on a miss the app reads SQL and sets the key. Key-value stores shape the data model as flat and heavily denormalized, with data duplicated across keys per access pattern, which is great for reads but weak for consistency.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · In MongoDB, when do you embed related data and when do you reference it?</summary>

**Embed** when the child is read and updated together with the parent and stays small, such as an order's line items. One read returns everything, and a write to one document is atomic. **Reference** when the child side is large or **unbounded**, such as a product's reviews, when children are written at different times, or when they exist on their own. A middle path is the **subset pattern**: embed the few items the page shows, such as the latest three reviews, and keep the rest in their own collection.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · When would you reach for a wide-column store like Cassandra?</summary>

For enormous write volumes and append-heavy workloads such as time-series, event logging, IoT telemetry and analytics. Modelling is **query-first**: you design one table per query and duplicate data across tables, because Cassandra has no JOINs and no foreign keys. Time is usually part of the key. You give up ad hoc queries and relational integrity, so adding a new query often means adding a new table.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · Model "messages in a chat, newest first" in Cassandra. What are the partition key and clustering columns?</summary>

Use `PRIMARY KEY ((chat_id), sent_at, message_id)` with the clustering order descending on `sent_at`. The **partition key** `chat_id` is hashed to choose the nodes, so one chat's messages live together and a read touches one partition. The **clustering columns** sort rows inside the partition, so "the latest page of messages" is one sequential read. `message_id` breaks ties: Cassandra writes are upserts, so two messages with the same `sent_at` and no tie-breaker would overwrite each other. The follow-up is partition size: a very busy chat grows without limit, so add a time bucket to the partition key, such as `((chat_id, day), sent_at, message_id)`, and read the newest bucket first.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · An interviewer says "it's a social network, so use a graph database?" How do you respond?</summary>

Push back politely. A graph-shaped problem does not need a graph database. Facebook models its social graph as objects and associations, serves it through **TAO**, a graph-aware cache, and stores it in sharded MySQL. Model follows as a `follows(follower_id, followed_id)` table with indexes on both columns, which answers one-hop questions quickly. Say you would revisit only if deep multi-hop traversal, such as friends-of-friends recommendations, were a core requirement.

</details>

### 🏗️ Schema, Indexes and Scaling

<details>
<summary><strong>Q13 · Senior</strong> · What drives your schema choices for a new system, and which factor matters most?</summary>

**Data volume** (where data can physically live and whether to partition), **access patterns** and **consistency requirements**. Access patterns matter most because they come directly from the API endpoints and drive indexing. Strong consistency points to one ACID database, while eventual consistency lets you spread data across systems. Example: "Since likes can be eventually consistent and feeds must load fast, I'll denormalize like counts onto posts."

</details>

<details>
<summary><strong>Q14 · Senior</strong> · Normalize or denormalize? How do you decide?</summary>

Start **normalized**, with each fact stored once, so updates (a username change) happen in one place. Denormalize only for a measured reason: analytics and reporting, event logs and audit trails that need point-in-time snapshots, or read-optimized systems like search where consistency is less critical. Best practice is to keep the source of truth normalized and put denormalized fast reads in a cache layer.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · Do you use foreign keys in a high-scale system?</summary>

Foreign keys enforce referential integrity and prevent orphans, such as a post pointing to a missing user. The cost is a lookup on every write, and they cannot span shards, since each database checks only its own rows. At very large scale some teams drop them and enforce integrity in application code. Default to using them, and say you would reconsider if write cost or sharding made them impractical.

</details>

<details>
<summary><strong>Q16 · Senior</strong> · Which indexes does <code>GET /users/{id}/posts?sort=recent</code> need?</summary>

A composite index on `posts(user_id, created_at)`. `user_id` filters to one user's posts and `created_at` provides the sort. A single index on `user_id` alone would find the rows but force a sort. Link each index to an endpoint, and avoid indexing columns no query uses.

</details>

<details>
<summary><strong>Q17 · Senior</strong> · You shard posts by <code>user_id</code>. What breaks, and how do you handle the home feed?</summary>

A user's own content lives on one shard, but a feed merges posts from many followed users on different shards. That means several network calls and a merge and sort in the router, which is expensive. Avoid cross-shard queries on hot paths, for example by precomputing feeds into a cache (the CQRS read side). Say that the trade-off is more complexity and slightly stale feeds.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · How do you pick a shard key, and why is it risky?</summary>

Shard by the **primary access pattern** and keep related data together, such as user_id for user-centric reads. The key is hard to change and touches every query, and re-sharding is expensive. Avoid keys that create hotspots (one shard taking most of the traffic) and avoid designs that need frequent cross-shard queries. Choose carefully up front, and state the access pattern that justifies the key.

</details>

### 🏭 Production Patterns

<details>
<summary><strong>Q19 · Senior</strong> · Auto-increment, UUID v4 or UUID v7 for primary keys?</summary>

Prefer **UUID v7** for new systems. It is globally unique, which is safe for sharding, and time-ordered, so B-tree inserts stay mostly sequential. PostgreSQL 18 generates it natively with `uuidv7()`. Auto-increment is compact and sequential, but it needs one counter across shards and exposes business volume in IDs such as `order #1001`. Random UUID v4 is unique but inserts land all over the index, which hurts write locality.

</details>

<details>
<summary><strong>Q20 · Senior</strong> · When do you use soft deletes, and what are the downsides?</summary>

Use a `deleted_at` column when you need audit trails (finance, healthcare), undo or a retention period. Every query must filter `deleted_at IS NULL`, ideally through a view, and a partial index on active rows keeps lookups fast. Avoid soft deletes on high-write tables like logs and events, since they bloat the table. Use archival tables there instead. A soft-deleted row still holds the personal data, so it does not satisfy a GDPR erasure request: plan a hard delete or anonymisation once any legal retention period ends.

</details>

<details>
<summary><strong>Q21 · Staff</strong> · How do you add a NOT NULL column to a huge live table without downtime?</summary>

Use the **expand and contract** pattern. First add the column as nullable. In PostgreSQL that changes only metadata, with no table rewrite, but it still takes a brief `ACCESS EXCLUSIVE` lock, so set a short `lock_timeout` in case a long transaction is holding the table. Deploy code that writes the column on every new row, then backfill existing rows in throttled batches. A plain `SET NOT NULL` scans the whole table under that exclusive lock, so first add `CHECK (col IS NOT NULL) NOT VALID` and `VALIDATE` it separately. `SET NOT NULL` then skips the scan. Finally switch reads over and drop any old column. If one constant suits every existing row, skip the backfill: PostgreSQL 11+ stores a non-volatile `DEFAULT` in the table's metadata, so adding the column with it needs no rewrite. Tools include Flyway, Liquibase, gh-ost and pgroll.

</details>

<details>
<summary><strong>Q22 · Staff</strong> · How do you keep a <code>like_count</code> column accurate and fast under heavy traffic?</summary>

Counting rows on every page load is slow, so store the count on the post. Write the like to the `likes` table first as the source of truth, then increment the counter asynchronously, for example in Redis. A background job periodically syncs the counts to the database. Because the likes table is authoritative, a lost counter can be recomputed. The trade-off is that the count is eventually consistent, which the feed use case tolerates.

</details>

<details>
<summary><strong>Q23 · Staff</strong> · When would you use event sourcing, and what does it cost?</summary>

Use it where history matters: financial ledgers, order management and audit systems. You store every change as an immutable event, such as created, paid or cancelled, and rebuild the current state by replaying an order's events. Long histories make replay slow, so keep periodic **snapshots** and replay only the events after the latest one. The cost is complexity, since reads need replay or a derived view, so avoid it for simple CRUD with no history requirement.

</details>

<details>
<summary><strong>Q24 · Staff</strong> · Explain CQRS using a social feed.</summary>

**CQRS** separates the write model from the read model. Writes go to a normalized, consistent database. A background fan-out process then writes post IDs into each follower's timeline cache (a Redis sorted set), and feed reads come from that cache. Reads are fast and cheap, while the price is eventual consistency and two models to keep in sync. Apply it to the part of the system that needs it, such as the feed, not to every CRUD screen.

</details>

<details>
<summary><strong>Q25 · Staff</strong> · How do you model metrics or sensor data at scale in PostgreSQL?</summary>

Don't put everything in one table. **Partition by time** (native range partitioning or TimescaleDB hypertables) so queries on recent data touch only recent partitions. Drop or detach old partitions instead of running `DELETE`, which is far faster and avoids the vacuum work a bulk delete leaves behind. Compress old chunks, and index `(sensor_id, timestamp)` for per-sensor range queries.

</details>

### 🪤 Spot the Mistake

Each claim below is common advice about data modelling, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "NoSQL databases don't support transactions, so use SQL whenever two writes must succeed together."</summary>

Outdated. MongoDB has supported multi-document transactions on replica sets since 4.0 and on sharded clusters since 4.2, and a write to a single document has always been atomic. Many NoSQL stores offer some form of transaction now. The real question is the scope and cost of the guarantee, not whether one exists.

</details>

<details>
<summary><strong>M2</strong> · "Adding a nullable column in PostgreSQL is instant and takes no lock."</summary>

It is fast because it changes only metadata and does not rewrite the table. It still takes an `ACCESS EXCLUSIVE` lock, briefly. If a long-running transaction holds a lock on the table, the `ALTER` waits, and new queries can queue behind it. Set a `lock_timeout` and retry instead of letting it stall traffic.

</details>

<details>
<summary><strong>M3</strong> · "Soft deletes keep you GDPR compliant, because GDPR requires data retention."</summary>

Backwards. GDPR's **storage limitation** principle says personal data should be kept no longer than necessary, and the **right to erasure** lets people ask for deletion. A soft-deleted row still holds the data. Retention duties come from other laws, such as tax or financial rules, and even then the data must be deleted or anonymised once the period ends.

</details>

<details>
<summary><strong>M4</strong> · "MongoDB is schemaless, so you can skip schema design and store whatever the app sends."</summary>

A **flexible schema** means the database does not force every document into one shape. It does not remove the design work. You still decide what to embed and what to reference from how the app reads and writes the data, and a poor choice shows up later as unbounded documents or extra round trips. MongoDB's own guidance is to plan the schema early, and it offers **schema validation** rules to enforce a structure once it settles.

</details>

<details>
<summary><strong>M5</strong> · "Store prices as <code>FLOAT</code>, since it's compact and fast."</summary>

Floating-point types are inexact, so sums of prices drift by fractions of a cent. Use `NUMERIC` (or `DECIMAL`), which PostgreSQL recommends for monetary amounts, or store integer minor units such as cents in a `BIGINT`.

</details>

### 📖 Sources

- Apache Cassandra, [Data Modeling: Introduction](https://cassandra.apache.org/doc/latest/cassandra/developing/data-modeling/intro.html). Covers query-driven modelling, denormalization across tables, partition keys and clustering columns.
- MongoDB, [Best Practices for Data Modeling](https://www.mongodb.com/docs/manual/data-modeling/best-practices/). Covers planning a schema early, when to embed or reference related data, how to handle duplicated data and schema validation.
- PostgreSQL Global Development Group, [ALTER TABLE](https://www.postgresql.org/docs/current/sql-altertable.html). Covers the locks each form takes, fast column adds, `NOT VALID` constraints and when `SET NOT NULL` scans the table.
- Meta Engineering, [TAO: The power of the graph](https://engineering.fb.com/2013/06/25/core-infra/tao-the-power-of-the-graph/). Covers Facebook's objects-and-associations graph model served by TAO and stored in sharded MySQL.
- Martin Fowler, [CQRS](https://martinfowler.com/bliki/CQRS.html). Covers separate read and write models and why to apply them only to parts of a system.

---

## 📚 Related Concepts

- [Sharding](./Sharding.md) - Horizontal partitioning strategies
- [Database Indexing](./DataIndexing.md) - Index types and strategies
- [Caching](./Caching.md) - Cache layers for denormalized reads
- [PostgreSQL Deep Dive](../SystemDesign/DeepDives/Postgresql.md) - SQL database internals
- [Redis Deep Dive](./Redis.md) - Key-value store patterns

---

**Last Updated**: December 2024
