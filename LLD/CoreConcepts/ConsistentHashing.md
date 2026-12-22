# ⭕ Consistent Hashing

> **Core Concept**: Consistent hashing is an algorithm that minimizes data redistribution when adding or removing servers in a distributed system. It arranges data and servers in a circular space (hash ring) to ensure only a small fraction of data needs to move when the cluster changes.

## 📋 Table of Contents
- [Overview](#overview)
- [Layman's Explanation](#-laymans-explanation)
- [The Problem with Simple Hashing](#the-problem-with-simple-hashing)
- [How Consistent Hashing Works](#how-consistent-hashing-works)
- [Virtual Nodes](#virtual-nodes)
- [Real-World Applications](#real-world-applications)
- [Interview Strategy](#interview-strategy)
- [Conclusion](#conclusion)

---

## 🎯 Overview

### The Challenge

```mermaid
graph TB
    START[Growing Distributed System]
    
    START --> P1[Need to add servers<br/>for more capacity]
    START --> P2[Servers fail and<br/>need to be removed]
    
    P1 --> PROBLEM[💥 Problem:<br/>How to redistribute data<br/>with minimal disruption?]
    P2 --> PROBLEM
    
    PROBLEM --> BAD[❌ Simple Modulo:<br/>90% data moves]
    PROBLEM --> GOOD[✅ Consistent Hashing:<br/>Only 1/N data moves]
    
    style PROBLEM fill:#FCE5EA
    style BAD fill:#FCE5EA
    style GOOD fill:#DDF3EC
```

### Evolution of Data Distribution

```mermaid
graph LR
    SINGLE[Single Server<br/>No distribution needed]
    MODULO[Multiple Servers<br/>Simple Modulo]
    CONSISTENT[Multiple Servers<br/>Consistent Hashing]
    
    SINGLE -->|Scale up| MODULO
    MODULO -->|Resharding problem| CONSISTENT
    
    style SINGLE fill:#FFF6C9
    style MODULO fill:#FCE5EA
    style CONSISTENT fill:#DDF3EC
```

---

## 🧒 Layman's Explanation

Picture a **round dinner table** with waiters standing around it. Each guest sits somewhere on the edge and is served by the next waiter **clockwise** from their seat. The table is the **hash ring**, the guests are **keys**, and the waiters are **servers**. If a waiter leaves, only their guests move to the next waiter clockwise. If a new waiter joins, they take over just the wedge of guests right before them. Everyone else keeps eating undisturbed. With **modulo hashing**, by contrast, one waiter leaving means nearly every guest is re-seated. Real systems also give each waiter many small seats scattered around the table (**virtual nodes**), so a leaver's guests spread across many neighbors.

```mermaid
flowchart LR
    G["Guest<br/>(key)"] -->|"seat position"| R["Round table<br/>(hash ring)"]
    R -->|"next waiter clockwise"| W["Waiter<br/>(server)"]
    W -->|"clocks out"| N["Next waiter<br/>(next server clockwise)"]

    style G fill:#EAF5FD
    style R fill:#FFF6C9
    style W fill:#DDF3EC
    style N fill:#DDF3EC
```

---

## ❌ The Problem with Simple Hashing

### Scenario: Ticketing System (TicketMaster)

#### Phase 1: Single Database

```mermaid
graph LR
    CLIENT1[Client 1]
    CLIENT2[Client 2]
    CLIENT3[Client 3]
    
    SERVER[Application Server]
    DB[(Single Database<br/>All Events)]
    
    CLIENT1 --> SERVER
    CLIENT2 --> SERVER
    CLIENT3 --> SERVER
    SERVER --> DB
    
    style DB fill:#DDF3EC
```

**Works great initially!** ✅

#### Phase 2: Need to Scale (Sharding)

```mermaid
graph TB
    CLIENTS[Multiple Clients]
    SERVER[Application Server]
    
    CLIENTS --> SERVER
    
    SERVER --> DB1[(Database 1<br/>Events subset)]
    SERVER --> DB2[(Database 2<br/>Events subset)]
    SERVER --> DB3[(Database 3<br/>Events subset)]
    
    QUESTION[❓ Which events<br/>go to which database?]
    
    style QUESTION fill:#FFF6C9
```

---

### Simple Modulo Hashing

> **Approach**: Hash the event ID, then modulo by number of databases

```mermaid
graph TB
    EVENT[Event ID: 1234]
    
    EVENT --> HASH[Hash Function<br/>hash 1234 = 987654]
    HASH --> MODULO[Modulo Operation<br/>987654 % 3 = ?]
    MODULO --> RESULT[Result: 1<br/>Store in Database 1]
    
    style HASH fill:#EAF5FD
    style RESULT fill:#DDF3EC
```

**Formula**: `database_id = hash(event_id) % number_of_databases`

#### Example Distribution with 3 Databases

```mermaid
graph LR
    subgraph "Events to Databases"
        E1[Event 1234<br/>hash % 3 = 1]
        E2[Event 5678<br/>hash % 3 = 0]
        E3[Event 9012<br/>hash % 3 = 2]
    end
    
    E1 --> DB1[(DB 1)]
    E2 --> DB0[(DB 0)]
    E3 --> DB2[(DB 2)]
    
    style DB0 fill:#DDF3EC
    style DB1 fill:#DDF3EC
    style DB2 fill:#DDF3EC
```

```
Event #1234 → hash(1234) % 3 = 1 → Database 1
Event #5678 → hash(5678) % 3 = 0 → Database 0
Event #9012 → hash(9012) % 3 = 2 → Database 2
```

---

### Problem 1: Adding a Server

```mermaid
sequenceDiagram
    participant System
    participant DB0 as Database 0
    participant DB1 as Database 1
    participant DB2 as Database 2
    participant DB3 as Database 3 (NEW)
    
    Note over System: Before: 3 databases (% 3)
    System->>DB1: Event 1234 stored here
    
    Note over System,DB3: Add Database 3!
    Note over System: Now: 4 databases (% 4)
    
    System->>System: Recalculate:<br/>hash(1234) % 4 = 0
    Note over System: Was DB1, now DB0!
    
    System->>DB1: Read event 1234
    System->>DB0: Move to DB0
    
    Note over System,DB3: 💥 Almost ALL data<br/>must be redistributed!
```

#### Data Movement Visualization

```mermaid
graph TB
    subgraph "Before: 3 Databases"
        B_E1[Event 1234 → DB 1]
        B_E2[Event 5678 → DB 0]
        B_E3[Event 9012 → DB 2]
    end
    
    ADD[Add Database 3<br/>Change: % 3 → % 4]
    
    subgraph "After: 4 Databases"
        A_E1[Event 1234 → DB 0 ❌]
        A_E2[Event 5678 → DB 2 ❌]
        A_E3[Event 9012 → DB 0 ❌]
    end
    
    B_E1 --> ADD
    B_E2 --> ADD
    B_E3 --> ADD
    
    ADD --> A_E1
    ADD --> A_E2
    ADD --> A_E3
    
    NOTE[90% of data must move!<br/>💥 Database overload<br/>😞 Slow response times]
    
    style ADD fill:#FCE5EA
    style NOTE fill:#FCE5EA
```

---

### Problem 2: Removing a Server

```mermaid
sequenceDiagram
    participant System
    participant DB0 as Database 0
    participant DB1 as Database 1
    participant DB2 as Database 2 (FAILED)
    
    Note over System: Before: 3 databases (% 3)
    System->>DB2: Event 9012 stored here
    
    Note over DB2: 💥 Database 2 fails!
    
    Note over System: Now: 2 databases (% 2)
    System->>System: Recalculate:<br/>hash(9012) % 2 = ?
    
    Note over System,DB2: 💥 Massive redistribution<br/>again!
```

#### The Redistribution Cascade

```mermaid
graph TB
    FAILURE[Database Failure]
    
    FAILURE --> CHANGE[Hash function changes<br/>% 3 → % 2]
    
    CHANGE --> MOVE1[Event A: DB0 → DB1]
    CHANGE --> MOVE2[Event B: DB1 → DB0]
    CHANGE --> MOVE3[Event C: DB2 → DB0]
    CHANGE --> MOVE4[Event D: DB0 → DB1]
    
    IMPACT[💥 High load on all DBs<br/>😞 Users see errors<br/>⏱️ Slow queries]
    
    MOVE1 --> IMPACT
    MOVE2 --> IMPACT
    MOVE3 --> IMPACT
    MOVE4 --> IMPACT
    
    style FAILURE fill:#FCE5EA
    style CHANGE fill:#FCE5EA
    style IMPACT fill:#FCE5EA
```

---

## ✅ How Consistent Hashing Works

### The Hash Ring Concept

> **Key Insight**: Arrange both data and servers in a circular space

```mermaid
graph TB
    subgraph "Hash Ring (0-100)"
        RING[Circular Space]
        
        RING --> P0[Position 0<br/>Database 1]
        RING --> P25[Position 25<br/>Database 2]
        RING --> P50[Position 50<br/>Database 3]
        RING --> P75[Position 75<br/>Database 4]
        
        RING --> E1[Event hashes to 10<br/>→ Goes to DB1]
        RING --> E2[Event hashes to 60<br/>→ Goes to DB4]
    end
    
    NOTE[Move clockwise to find<br/>next database]
    
    style RING fill:#EAF5FD
    style P0 fill:#DDF3EC
    style P25 fill:#DDF3EC
    style P50 fill:#DDF3EC
    style P75 fill:#DDF3EC
```

### Hash Ring Visualization

```mermaid
%%{init: {'theme':'base'}}%%
graph TB
    subgraph "Hash Ring Structure"
        direction TB
        
        TOP["Position 0<br/>🔵 Database 1"]
        RIGHT["Position 25<br/>🟢 Database 2"]
        BOTTOM["Position 50<br/>🟡 Database 3"]
        LEFT["Position 75<br/>🔴 Database 4"]
        
        TOP -.->|Clockwise| RIGHT
        RIGHT -.->|Clockwise| BOTTOM
        BOTTOM -.->|Clockwise| LEFT
        LEFT -.->|Clockwise| TOP
    end
    
    E1[Event at position 10<br/>→ Next DB clockwise = DB2]
    E2[Event at position 40<br/>→ Next DB clockwise = DB3]
    E3[Event at position 85<br/>→ Next DB clockwise = DB1]
    
    style TOP fill:#EAF5FD
    style RIGHT fill:#DDF3EC
    style BOTTOM fill:#FFF6C9
    style LEFT fill:#FCE5EA
```

### How Assignment Works

```mermaid
sequenceDiagram
    participant Event as Event ID: 1234
    participant Hash as Hash Function
    participant Ring as Hash Ring
    participant DB as Database
    
    Event->>Hash: Hash event ID
    Hash-->>Ring: Position: 15
    
    Note over Ring: Find position 15 on ring
    Note over Ring: Move clockwise
    Note over Ring: First DB found: DB2 at 25
    
    Ring->>DB: Store at Database 2
    
    Note over Event,DB: ✅ Event 1234 → Database 2
```

**Algorithm**:
1. Hash the event ID to get a position on the ring (0-100)
2. Find that position on the ring
3. Move clockwise until you hit a database
4. Store the event in that database

---

### Adding a Server (Consistent Hashing)

```mermaid
graph TB
    subgraph "Before: 4 Databases"
        B_DB1[DB1 at 0<br/>Handles 0-25]
        B_DB2[DB2 at 25<br/>Handles 25-50]
        B_DB3[DB3 at 50<br/>Handles 50-75]
        B_DB4[DB4 at 75<br/>Handles 75-100]
    end
    
    ADD[Add DB5 at position 90]
    
    subgraph "After: 5 Databases"
        A_DB1[DB1 at 0<br/>Handles 0-25<br/>✅ No change]
        A_DB2[DB2 at 25<br/>Handles 25-50<br/>✅ No change]
        A_DB3[DB3 at 50<br/>Handles 50-75<br/>✅ No change]
        A_DB4[DB4 at 75<br/>Handles 75-90<br/>⚠️ Reduced range]
        A_DB5[DB5 at 90<br/>Handles 90-100<br/>🆕 New data]
    end
    
    B_DB4 --> ADD
    ADD --> A_DB4
    ADD --> A_DB5
    
    NOTE[✅ Only 15% of data moves!<br/>From DB4 to DB5<br/>All other DBs untouched]
    
    style ADD fill:#DDF3EC
    style NOTE fill:#DDF3EC
```

#### Impact Analysis

```mermaid
graph LR
    IMPACT[Adding DB5]
    
    IMPACT --> MOVE[Only events in range<br/>75-90 move]
    IMPACT --> STAY1[DB1: 100% stays ✅]
    IMPACT --> STAY2[DB2: 100% stays ✅]
    IMPACT --> STAY3[DB3: 100% stays ✅]
    IMPACT --> PARTIAL[DB4: ~70% stays ✅<br/>~30% moves to DB5]
    
    style IMPACT fill:#EAF5FD
    style MOVE fill:#FFF6C9
    style STAY1 fill:#DDF3EC
    style STAY2 fill:#DDF3EC
    style STAY3 fill:#DDF3EC
    style PARTIAL fill:#FFF6C9
```

**Result**: Only ~15% of total data needs to move!

---

### Removing a Server (Consistent Hashing)

```mermaid
sequenceDiagram
    participant System
    participant DB1 as Database 1 (0)
    participant DB2 as Database 2 (25)
    participant DB3 as Database 3 (50)
    participant DB4 as Database 4 (75)
    
    Note over DB2: 💥 Database 2 fails!
    
    System->>System: Remove DB2 from ring
    
    Note over System: Events at 25-50<br/>need new home
    Note over System: Move clockwise from 25
    Note over System: Next DB: DB3 at 50
    
    System->>DB3: Move DB2's events to DB3
    
    Note over DB1: ✅ DB1 unchanged
    Note over DB4: ✅ DB4 unchanged
    Note over DB3: DB3 gets DB2's data
    
    Note over System: ✅ Only 25% of data moved<br/>Only from DB2 to DB3
```

#### Removal Impact

```mermaid
graph TB
    REMOVE[Remove Database 2]
    
    REMOVE --> UNCHANGED1[DB1: No change ✅]
    REMOVE --> AFFECTED[DB3: Gets DB2's data]
    REMOVE --> UNCHANGED2[DB4: No change ✅]
    
    AFFECTED --> LOAD[DB3 now handles<br/>positions 25-75<br/>2x normal load]
    
    NOTE[✅ Only 1/N data moves<br/>⚠️ Load imbalance issue]
    
    style REMOVE fill:#FCE5EA
    style UNCHANGED1 fill:#DDF3EC
    style UNCHANGED2 fill:#DDF3EC
    style AFFECTED fill:#FFF6C9
    style LOAD fill:#FCE5EA
```

---

## 🔀 Virtual Nodes

> **Problem**: When removing a server, all its load goes to one neighbor, creating imbalance

### The Load Imbalance Problem

```mermaid
graph LR
    subgraph "After Removing DB2"
        DB1[DB1: 25% load<br/>Position 0-25]
        DB3[DB3: 50% load 💥<br/>Position 25-75<br/>OVERLOADED!]
        DB4[DB4: 25% load<br/>Position 75-100]
    end
    
    NOTE[❌ DB3 has 2x load<br/>❌ Uneven distribution<br/>❌ Potential bottleneck]
    
    style DB1 fill:#DDF3EC
    style DB3 fill:#FCE5EA
    style DB4 fill:#DDF3EC
    style NOTE fill:#FCE5EA
```

---

### Solution: Virtual Nodes

> **Concept**: Place each database at multiple positions on the ring

```mermaid
graph TB
    DB1[Database 1]
    DB2[Database 2]
    DB3[Database 3]
    
    DB1 --> VN1_1[DB1-vn1 at pos 15]
    DB1 --> VN1_2[DB1-vn2 at pos 45]
    DB1 --> VN1_3[DB1-vn3 at pos 85]
    
    DB2 --> VN2_1[DB2-vn1 at pos 5]
    DB2 --> VN2_2[DB2-vn2 at pos 35]
    DB2 --> VN2_3[DB2-vn3 at pos 65]
    
    DB3 --> VN3_1[DB3-vn1 at pos 25]
    DB3 --> VN3_2[DB3-vn2 at pos 55]
    DB3 --> VN3_3[DB3-vn3 at pos 95]
    
    NOTE[Each DB appears<br/>multiple times on ring]
    
    style DB1 fill:#EAF5FD
    style DB2 fill:#EAF5FD
    style DB3 fill:#EAF5FD
```

### How Virtual Nodes Work

**Instead of**:
```
DB1 → hash("DB1") = position 0
```

**Use**:
```
DB1-vn1 → hash("DB1-vn1") = position 15
DB1-vn2 → hash("DB1-vn2") = position 45
DB1-vn3 → hash("DB1-vn3") = position 85
```

### Hash Ring with Virtual Nodes

![Virtual-node ownership: hash the key and choose the first node clockwise, wrapping around the end of the ring when needed.](../../content/visuals/virtual-node-ring.svg)

---

### Removing Server with Virtual Nodes

```mermaid
sequenceDiagram
    participant Ring as Hash Ring
    participant DB1
    participant DB2
    participant DB3
    
    Note over Ring: DB2 has virtual nodes at:<br/>5, 35, 65
    
    Note over DB2: 💥 Database 2 fails!
    
    Ring->>Ring: Remove DB2-vn1 (pos 5)
    Note over Ring: Events 5-15 → DB1
    
    Ring->>Ring: Remove DB2-vn2 (pos 35)
    Note over Ring: Events 35-45 → DB1
    
    Ring->>Ring: Remove DB2-vn3 (pos 65)
    Note over Ring: Events 65-85 → DB1
    
    Note over DB1: Gets ~33% of DB2's load
    Note over DB3: Gets ~33% of DB2's load
    Note over Ring: Other DBs get rest
    
    Note over Ring: ✅ Load distributed evenly!
```

### Load Distribution Comparison

```mermaid
graph TB
    subgraph "Without Virtual Nodes"
        W1[DB1: 25%]
        W3[DB3: 50% 💥]
        W4[DB4: 25%]
    end
    
    subgraph "With Virtual Nodes"
        V1[DB1: 33%]
        V3[DB3: 33%]
        V4[DB4: 34%]
    end
    
    NOTE1[❌ Imbalanced<br/>One DB overloaded]
    NOTE2[✅ Balanced<br/>Even distribution]
    
    W3 --> NOTE1
    V3 --> NOTE2
    
    style W3 fill:#FCE5EA
    style NOTE1 fill:#FCE5EA
    style V1 fill:#DDF3EC
    style V3 fill:#DDF3EC
    style V4 fill:#DDF3EC
    style NOTE2 fill:#DDF3EC
```

### Benefits of Virtual Nodes

```mermaid
mindmap
    root((Virtual Nodes))
        Even Distribution
            Load spread across all servers
            No single overloaded server
            Better resource utilization
        Flexibility
            Different servers different VNs
            More VNs = more balanced
            Typical: 100-200 per server
        Graceful Degradation
            Server failure distributed
            Multiple servers share load
            No single point of stress
```

**Typical Configuration**: 100-200 virtual nodes per physical server

---

## 🌍 Real-World Applications

```mermaid
graph TB
    CH[Consistent Hashing]
    
    CH --> DB[Distributed Databases]
    CH --> CACHE[Distributed Caches]
    CH --> CDN[Content Delivery]
    CH --> BROKER[Message Brokers]
    
    DB --> DB1[Apache Cassandra<br/>Data partitioning]
    DB --> DB2[Amazon DynamoDB<br/>Auto-scaling]
    
    CACHE --> C1[Redis Cluster<br/>Key distribution]
    CACHE --> C2[Memcached<br/>Cache sharding]
    
    CDN --> CDN1[Edge Server Selection<br/>Content routing]
    
    BROKER --> B1[Kafka<br/>Partition assignment]
    
    style CH fill:#EAF5FD
    style DB1 fill:#DDF3EC
    style DB2 fill:#DDF3EC
    style C1 fill:#DDF3EC
    style C2 fill:#DDF3EC
    style CDN1 fill:#DDF3EC
    style B1 fill:#DDF3EC
```

### Example: Apache Cassandra

```mermaid
graph TB
    CLIENT[Client Request]
    
    CLIENT --> HASH[Hash partition key]
    HASH --> RING[Consistent Hash Ring]
    
    RING --> N1[Node 1<br/>Token range:<br/>0 - 25]
    RING --> N2[Node 2<br/>Token range:<br/>25 - 50]
    RING --> N3[Node 3<br/>Token range:<br/>50 - 75]
    RING --> N4[Node 4<br/>Token range:<br/>75 - 100]
    
    HASH -.->|Hash = 60| N3
    
    NOTE[Data automatically<br/>rebalanced on node<br/>addition/removal]
    
    style RING fill:#EAF5FD
    style N3 fill:#DDF3EC
```

### Example: Amazon DynamoDB

```mermaid
sequenceDiagram
    participant App as Application
    participant DDB as DynamoDB
    participant P1 as Partition 1
    participant P2 as Partition 2
    participant P3 as Partition 3
    
    App->>DDB: PUT item (partition_key="user123")
    DDB->>DDB: Hash partition key
    Note over DDB: Uses consistent hashing
    DDB->>P2: Route to partition
    P2-->>DDB: Success
    DDB-->>App: Item stored
    
    Note over DDB,P3: Auto-scales partitions<br/>using consistent hashing
```

---

## 🏭 Production Implementation Details

### Cassandra: 256 Virtual Nodes

Cassandra uses Murmur3 hash and by default assigns **256 virtual nodes (vnodes)** per physical node. This number is configurable in `cassandra.yaml`:

```yaml
# cassandra.yaml
num_tokens: 256   # Virtual nodes per physical node
partitioner: org.apache.cassandra.dht.Murmur3Partitioner
```

**Why 256?** At 256 vnodes, adding or removing a node redistributes ~1/N of data across ~N neighbors, rather than dumping everything onto one neighbor.

```mermaid
graph TB
    subgraph "3-Node Cassandra Cluster"
        N1[Node 1<br/>256 tokens spread<br/>around the ring]
        N2[Node 2<br/>256 tokens spread<br/>around the ring]
        N3[Node 3<br/>256 tokens spread<br/>around the ring]
    end

    subgraph "Adding Node 4"
        N4[Node 4<br/>New 256 tokens<br/>steal ~1/4 from each existing node]
    end

    NOTE[Each of N1, N2, N3 gives<br/>~64 tokens to N4<br/>Total moved: ~25% of data]

    style N4 fill:#DDF3EC
    style NOTE fill:#EAF5FD
```

### DynamoDB: Automatic Partition Splits

DynamoDB uses consistent hashing internally but abstracts it away. Partitions split automatically when:
- **Size exceeds 10GB** per partition
- **Throughput exceeds ~3,000 RCU or 1,000 WCU** per partition

```mermaid
sequenceDiagram
    participant App
    participant DDB as DynamoDB
    participant P1 as Partition 1 (0-50)
    participant P1A as Partition 1A (0-25)
    participant P1B as Partition 1B (25-50)

    App->>DDB: Heavy writes to partition 1
    Note over P1: Approaches 10GB / 3000 RCU
    DDB->>DDB: Trigger partition split
    P1->>P1A: Keys 0-25 → Partition 1A
    P1->>P1B: Keys 25-50 → Partition 1B
    App->>DDB: Traffic now spread across 1A and 1B
    Note over App,P1B: ✅ Transparent to application
```

**Hot partition problem**: If your partition key has low cardinality (e.g., `status = 'pending'`), all writes go to one partition regardless of consistent hashing. This is the DynamoDB hot key anti-pattern.

### Nginx Consistent Hashing for Upstream Proxies

Nginx and HAProxy use consistent hashing to route requests to the same backend (sticky routing without sessions):

```nginx
upstream backend {
    consistent_hash $request_uri;   # Route based on URL path
    server backend1:8080;
    server backend2:8080;
    server backend3:8080;
}
```

**Use case**: CDN origin routing — same content URL always goes to the same origin server, improving cache efficiency.

### Ketama Algorithm (Memcached Standard)

Libmemcached and most Memcached clients use the Ketama algorithm, which is consistent hashing with a specific MD5-based implementation:

```python
import hashlib
import bisect

class KetamaRing:
    def __init__(self, nodes, replicas=150):
        self.ring = {}
        self.sorted_keys = []

        for node in nodes:
            for i in range(replicas):
                key = self._hash(f"{node}-{i}")
                self.ring[key] = node
                self.sorted_keys.append(key)

        self.sorted_keys.sort()

    def _hash(self, key):
        return int(hashlib.md5(key.encode()).hexdigest()[:8], 16)

    def get_node(self, key):
        if not self.ring:
            return None
        hash_val = self._hash(key)
        idx = bisect.bisect(self.sorted_keys, hash_val) % len(self.sorted_keys)
        return self.ring[self.sorted_keys[idx]]
```

**150 replicas** is the Ketama default — balances distribution quality vs memory overhead.

### Load Balancer Consistent Hashing (Session Affinity)

AWS ALB, GCP Load Balancer, and Nginx all support consistent hashing for session affinity:

```
Without consistent hashing:
- User's requests go to random backend
- Each backend has its own in-memory session
- Session data lost on next request

With consistent hashing:
- hash(user_ip or session_cookie) → always same backend
- Session stays consistent
- Backend crash → only that backend's users affected
```

---

## 🎤 Interview Strategy

### When to Discuss Consistent Hashing

```mermaid
flowchart TB
    START[System Design Interview]
    
    START --> Q1{Designing<br/>distributed system<br/>from scratch?}
    
    Q1 -->|Yes| DEEP[Deep Dive Required]
    Q1 -->|No| Q2{Using existing<br/>distributed DB?}
    
    Q2 -->|Yes| MENTION[Brief Mention]
    Q2 -->|No| SKIP[Not Needed]
    
    DEEP --> D1[Explain algorithm]
    DEEP --> D2[Discuss virtual nodes]
    DEEP --> D3[Handle edge cases]
    
    MENTION --> M1[DynamoDB/Cassandra<br/>uses consistent hashing]
    
    style DEEP fill:#FFF6C9
    style MENTION fill:#DDF3EC
    style SKIP fill:#EAF5FD
```

### Interview Scenarios

**Requires Deep Dive**:
- 🔴 Design a distributed database
- 🔴 Design a distributed cache
- 🔴 Design a distributed message broker
- 🔴 Infrastructure-focused interviews

**Brief Mention Sufficient**:
- 🟢 Using DynamoDB/Cassandra
- 🟢 Using Redis Cluster
- 🟢 Standard system design questions

---

### What to Explain in Interviews

```mermaid
mindmap
    root((Consistent Hashing Interview))
        The Problem
            Simple modulo fails
            90% data movement
            Cascading redistribution
        The Solution
            Hash ring concept
            Clockwise traversal
            Minimal data movement
        Virtual Nodes
            Load balancing
            Even distribution
            100-200 per server
        Trade-offs
            Complexity vs simplicity
            Memory overhead
            Rebalancing strategy
```

### Example Interview Script

**1. Identify the Problem**:
> "When we add or remove servers with simple modulo hashing, we have to redistribute almost all the data. For example, going from 3 to 4 servers changes the hash function from `% 3` to `% 4`, which remaps most keys."

**2. Introduce Consistent Hashing**:
> "Consistent hashing solves this by using a hash ring. We hash both the data keys and server IDs onto a circular space from 0 to 2^32. To find which server stores a key, we locate the key on the ring and move clockwise to the first server."

**3. Explain the Benefit**:
> "When we add a server, only the keys between the new server and its predecessor need to move - that's just 1/N of the data. When we remove a server, only its keys move to the next server clockwise."

**4. Address Virtual Nodes**:
> "To prevent load imbalance, we use virtual nodes. Each physical server is mapped to multiple positions on the ring - typically 100-200 positions. This ensures that when a server fails, its load gets distributed evenly across all remaining servers instead of overwhelming a single neighbor."

**5. Real-World Application**:
> "Systems like Cassandra and DynamoDB use consistent hashing internally to handle data distribution and rebalancing automatically."

---

## 📊 Comparison Summary

### Simple Modulo vs Consistent Hashing

```mermaid
graph TB
    subgraph "Simple Modulo Hashing"
        SM[hash key % N]
        SM --> SM1[❌ 90% data moves on resize]
        SM --> SM2[❌ All servers affected]
        SM --> SM3[✅ Simple to implement]
        SM --> SM4[✅ Even distribution]
    end
    
    subgraph "Consistent Hashing"
        CH[Hash Ring + Virtual Nodes]
        CH --> CH1[✅ Only 1/N data moves]
        CH --> CH2[✅ Minimal servers affected]
        CH --> CH3[❌ More complex]
        CH --> CH4[✅ Even distribution]
    end
    
    style SM fill:#FCE5EA
    style CH fill:#DDF3EC
```

### Performance Metrics

| Metric | Simple Modulo | Consistent Hashing | Winner |
|--------|---------------|-------------------|--------|
| **Data Movement (Add)** | 90% | 1/N (e.g., 10%) | ✅ CH |
| **Data Movement (Remove)** | 90% | 1/N (e.g., 10%) | ✅ CH |
| **Load Balance** | Even | Even (with VNs) | ✅ Tie |
| **Implementation** | Very Simple | Moderate | ⚠️ Modulo |
| **Query Routing** | O(1) | O(log N) or O(1) | ✅ Tie |
| **Memory Overhead** | Minimal | Higher (VN tracking) | ⚠️ Modulo |

---

## 🎓 Key Takeaways

```mermaid
mindmap
    root((Consistent Hashing))
        Core Concept
            Hash ring 0 to 2^32
            Clockwise traversal
            Minimal redistribution
        Key Benefits
            Only 1/N data moves
            Predictable behavior
            Scalable architecture
        Virtual Nodes
            Load balancing
            100-200 per server
            Even distribution
        Use Cases
            Distributed databases
            Distributed caches
            CDNs and load balancers
        Interview Tips
            Explain the problem first
            Draw the ring
            Mention virtual nodes
            Know when to go deep
```

### Algorithm Summary

```mermaid
flowchart TB
    START[Data Key]
    
    START --> HASH[Hash the Key]
    HASH --> POS[Get Position on Ring<br/>0 to 2^32-1]
    POS --> FIND[Find Position on Ring]
    FIND --> CLOCKWISE[Move Clockwise]
    CLOCKWISE --> SERVER[First Server Found]
    SERVER --> STORE[Store/Retrieve Data]
    
    style START fill:#EAF5FD
    style HASH fill:#FFF6C9
    style SERVER fill:#DDF3EC
    style STORE fill:#DDF3EC
```

### Quick Reference

**When Node Added**:
- ✅ Only keys between new node and predecessor move
- ✅ All other nodes unchanged
- ✅ ~1/N data movement

**When Node Removed**:
- ✅ Only that node's keys move
- ✅ Keys move to next node clockwise
- ✅ ~1/N data movement
- ⚠️ Use virtual nodes to prevent imbalance

**Virtual Nodes**:
- Each physical server = 100-200 virtual nodes
- Prevents load imbalance
- Better fault tolerance
- More even distribution

---

## 📝 Conclusion

### The Elegant Solution

```mermaid
graph LR
    PROBLEM[Distributed System<br/>Scaling Problem]
    
    PROBLEM --> SIMPLE[Simple Solution:<br/>Modulo Hashing]
    PROBLEM --> ELEGANT[Elegant Solution:<br/>Consistent Hashing]
    
    SIMPLE --> SIMPLE_ISSUE[90% data moves<br/>System overload]
    ELEGANT --> ELEGANT_WIN[1/N data moves<br/>Minimal disruption]
    
    style PROBLEM fill:#EAF5FD
    style SIMPLE fill:#FCE5EA
    style ELEGANT fill:#DDF3EC
    style SIMPLE_ISSUE fill:#FCE5EA
    style ELEGANT_WIN fill:#DDF3EC
```

### Core Principles

> **The Beauty of Consistent Hashing**: Arrange everything in a circle and walk clockwise.

**Three Key Ideas**:
1. 🔵 **Hash Ring**: Circular space where both data and servers live
2. 🔄 **Clockwise Rule**: Always move clockwise to find the next server
3. 🔀 **Virtual Nodes**: Place each server at multiple positions for balance

**The Impact**:
- 90% data movement → 10% data movement
- System-wide disruption → Localized changes
- Complex resharding → Simple addition/removal

### Remember for Interviews

✅ **Do**:
- Explain the problem first (simple modulo issues)
- Draw the hash ring visually
- Mention virtual nodes for load balancing
- Connect to real systems (Cassandra, DynamoDB)

❌ **Don't**:
- Jump straight to implementation
- Over-complicate for standard questions
- Forget to mention when NOT to discuss it
- Implement from scratch unless asked

### Final Thoughts

```mermaid
graph TB
    QUESTION[Is Consistent Hashing Needed?]
    
    QUESTION --> INFRA{Infrastructure<br/>focused interview?}
    
    INFRA -->|Yes| DEEP[Explain in detail:<br/>- Hash ring<br/>- Virtual nodes<br/>- Rebalancing]
    
    INFRA -->|No| BRIEF{Using distributed<br/>database?}
    
    BRIEF -->|Yes| MENTION[Brief mention:<br/>Cassandra/DynamoDB<br/>uses it internally]
    
    BRIEF -->|No| SKIP[Skip entirely]
    
    style DEEP fill:#FFF6C9
    style MENTION fill:#DDF3EC
    style SKIP fill:#EAF5FD
```

> **Interview Wisdom**: Most interviews just need you to know that DynamoDB and Cassandra handle this for you. Save the deep dive for infrastructure-focused roles!

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What is consistent hashing, and what problem does it solve?</summary>

Consistent hashing is a way to map keys to servers so that adding or removing a server moves only a small share of the keys, about 1/N of them, instead of nearly all. It was introduced by Karger and colleagues in 1997 for spreading web caches across many machines, and Amazon's Dynamo later used it to partition a database. For example, a cache cluster that grows from 10 to 11 nodes keeps about 10/11 of its keys where they were, so most of the cache stays warm. The price is a little more machinery than `hash(key) % N`: a sorted ring of positions and, in practice, virtual nodes.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · Why does <code>hash(key) % N</code> break down when the number of servers changes?</summary>

The server for a key depends on N itself, so changing N changes the answer for most keys and most data must be moved. Removing a server does the same. A key keeps its server only if `h % N` equals `h % (N+1)`, so about N/(N+1) of keys move when you add one server: roughly 75% going from 3 to 4 servers and roughly 90% going from 10 to 11. The result is a flood of data movement and, for a cache, a flood of misses.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Explain the hash ring and how a key finds its server.</summary>

Hash both servers and keys onto the same circular space (0 to 2^32). To find a key's server, locate the key on the ring and walk **clockwise** to the first server. If you pass the end of the ring, wrap around to the start. Each server therefore owns the arc between its predecessor and itself. Because the position of a key does not depend on N, changing the server set only affects nearby arcs.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · A ring runs from 0 to 100 with servers at 0, 25, 50 and 75. Where do keys at 10, 40 and 85 go?</summary>

Walk clockwise from each key to the first server. The key at 10 goes to the server at **25**, and the key at 40 goes to the server at **50**. The key at 85 finds no server before 100, so it **wraps around** to the server at 0. The wrap-around is the step beginners most often forget. In code it is the "modulo the array length" after the binary search.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · What moves when you add a server to the ring?</summary>

Only the keys between the new server's position and its predecessor move, and they come from the new server's clockwise neighbor. Every other server keeps its keys. On average that is about 1/N of the data. With virtual nodes the new server takes small slices from many servers instead of one big slice from a single neighbor, so no existing server loses a large share of its data at once.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · What happens to the data when a server is removed?</summary>

Only that server's keys move, and they all go to the **next server clockwise**, again about 1/N of the data. That points at the weakness of a plain ring: one neighbor absorbs the whole load. For example, with four equal databases, removing DB2 leaves DB3 with 50% of the load while the others hold 25% each, a 2x imbalance. Virtual nodes fix this.

</details>

### 🔀 Virtual Nodes and Implementation

<details>
<summary><strong>Q7 · Senior</strong> · Why do we need virtual nodes, and what do they cost?</summary>

With one random position per server, arcs come out uneven, and a failure dumps everything on one neighbor. With **virtual nodes**, each physical server appears at many ring positions. Load evens out, a departing server's slices are absorbed by many servers, and a joining server takes a roughly equal share from each. Counts vary widely: Ketama-style Memcached clients place 160 points per server, while Cassandra defaulted to 256 tokens before 4.0 and uses 16 since. The costs are more ring metadata, a larger sorted ring to search, and, in a replicated store, each node sharing data with more peers, which Cassandra notes lowers availability.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · How would you implement the ring lookup efficiently?</summary>

Hash each server's virtual-node names (`"node-0"`, `"node-1"`, and so on) and keep the positions in a **sorted array** mapped to their servers. To route a key, hash it and **binary search** for the first position at or after the hash. Use modulo the array length to wrap to the start. That is O(log P) per lookup, where P is the total number of positions. libketama does exactly this: 40 MD5 hashes per server, each split into 4 points, for 160 points per server. Adds and removes only touch that server's entries, which is why the ring is cheap to maintain.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Your cluster has machines of different sizes. How does the ring handle that?</summary>

Give bigger machines more **virtual nodes**. Each virtual node owns a share of the ring, so a server with twice the vnodes takes roughly twice the keys. Dynamo names this as one reason for virtual nodes, and libketama scales each server's point count by its share of total memory. The trade-off is that the vnode counts become configuration you must tune and keep in sync, and a very large machine failing moves more data in one go.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Redis Cluster maps keys to 16,384 hash slots instead of using a ring. How does that compare?</summary>

Every key goes to slot `CRC16(key) mod 16384`, and each primary owns a set of slots. The slot count never changes, so a key's slot never changes. Adding a node means moving some whole slots to it, and clients that ask the old owner get a `MOVED` redirect. Like a ring with virtual nodes, only the moved slots' keys move. The difference is that slot ownership is explicit state that an operator or tool rebalances, not something derived from hashing server names. Hash tags such as `{user:42}` force related keys into one slot so multi-key commands work.

</details>

### ⚡ Failure and Scale Scenarios

<details>
<summary><strong>Q11 · Senior</strong> · A cache node dies in a ring-based cluster. What happens to hit rate and the database?</summary>

Only the keys on that node are affected, about 1/N of the keyspace. They now map to the next clockwise node (or to several nodes with virtual nodes) and miss until they are refilled from the database. The other nodes' keys keep hitting. So the database sees a miss spike for that slice only. With modulo hashing the same failure would remap most keys and most of the cache would go cold at once. With virtual nodes, the extra misses and load spread across many neighbors rather than hitting one.

</details>

<details>
<summary><strong>Q12 · Staff</strong> · The analogy makes adding a node look free. What does rebalancing really cost?</summary>

Only about 1/N of keys move, but for a database the data must be physically streamed to the new node, using network bandwidth, disk and CPU while the cluster serves traffic. For example, with virtual nodes a fourth node joining three equal nodes takes about a quarter of the data, roughly a quarter of each existing node's ranges, streamed from all three at once. Dynamo reported that bootstrapping a node, which made the old owners scan their stores at low priority, took almost a day during busy season. For a cache nothing needs moving: the moved keys just miss and refill. Throttle streaming so it does not starve live requests, and add nodes before they are urgently needed.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · DynamoDB hashes the partition key, yet you still get a hot partition. Why?</summary>

Hashing spreads **distinct keys** evenly, not **traffic**. If the partition key has low cardinality (for example `status = 'pending'`), most writes hash to the same place and one partition takes the load. Each partition is designed for at most 3,000 read units and 1,000 write units per second. Choose a high-cardinality partition key, or shard a hot key by adding a suffix to spread its writes. DynamoDB adds partitions when one fills (about 10GB) or throughput outgrows them, but that cannot help when all the traffic is on one key value.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · One key gets far more traffic than the rest. Does the ring help?</summary>

No. A single key maps to a single node no matter how well the ring balances the rest, so that node is overloaded. Mitigate at another layer: **replicate** the hot key across several entries (for example suffixes) and spread reads, or add a small **local cache** on the callers. The trade-off is keeping the copies consistent. Say clearly that consistent hashing balances keys, not load.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · How can a ring stop any single server from taking more than its fair share of requests?</summary>

Use **consistent hashing with bounded loads**. Give every server a capacity of (1+ε) times the average load. Each client or request walks clockwise as usual, but if the first server is full it keeps walking to the next server with spare capacity. Every server then stays within (1+ε) of the average, and the authors prove that adding or removing one client moves only O(1/ε²) others, independent of cluster size. A small ε gives tighter balance but more movement. Vimeo added it to HAProxy and cut its cache bandwidth by a factor of almost 8.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · You use consistent hashing on the load balancer for session affinity. What are the trade-offs?</summary>

Hashing the user IP or session cookie sends the same user to the same backend, so in-memory sessions keep working without a shared store. When a backend crashes, only its users are affected, and they land on the next backend and lose their in-memory session. When a backend is added, some users move too. So it is a cache-like optimization. For anything that must survive, keep sessions in an external store and treat the hash as a performance hint.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · Two clients hold slightly different server lists for the same cache cluster. What goes wrong?</summary>

The ring is computed independently by each client (Memcached clients use Ketama), so clients with different server lists, hash functions or point counts route the same key to different nodes. Symptoms are extra misses, duplicate copies and stale reads when one client writes through a key the others never see. Fix it by distributing the membership list from one source of truth and agreeing on the hash and vnode settings, or by moving routing into a proxy or the servers.

</details>

### 📐 Interview Strategy and Estimation

<details>
<summary><strong>Q18 · Mid</strong> · With a replication factor of 3, where do a key's replicas live on the ring?</summary>

Walk **clockwise** from the key's position: the first server is the primary owner and the next two **distinct physical servers** hold the replicas. This list is what Dynamo calls the **preference list**. With virtual nodes you skip positions that belong to a physical server already chosen, otherwise two copies could land on one machine. Rack- or zone-aware placement goes further and skips servers in a rack or zone already used, so one rack failure cannot take out every copy.

</details>

<details>
<summary><strong>Q19 · Senior</strong> · How many virtual nodes per server? What goes wrong with too few or too many?</summary>

**Too few** and ownership is uneven: with one position per server, some servers own several times the average share, and a failure lands on one neighbor. **Too many** and the ring metadata and lookup table grow. In a replicated store each node also shares ranges with almost every other node, so repair and streaming touch the whole cluster, and with a replication factor of 3 almost any two simultaneous failures cost some range its quorum. A client-side cache ring can afford many points (Ketama uses 160 per server). Cassandra moved its default from 256 to 16 in version 4.0 and turned on a token allocation algorithm that keeps the balance even with fewer vnodes.

</details>

<details>
<summary><strong>Q20 · Senior</strong> · Is consistent hashing always better than modulo?</summary>

No. Modulo is simpler, uses minimal memory and routes in O(1). The ring costs more complexity and memory for virtual-node tracking, and routing is a binary search over a sorted ring. Both distribute evenly once virtual nodes are used. Modulo is fine when the number of servers is fixed and rarely changes. Consistent hashing wins as soon as servers are added, removed or fail often, because only about 1/N of the data is disturbed.

</details>

<details>
<summary><strong>Q21 · Staff</strong> · You have 10 cache nodes and add an 11th. Compare modulo hashing with a ring.</summary>

With modulo, about 10/11 of keys, roughly 90%, change servers. Almost the whole cache turns into misses at once and the database takes the full read load. With a ring, only the new node's share moves, about 1/11 or roughly 9%, so the database absorbs a modest bump and the other 10 nodes keep their hot data. State that this is an average, and that unbalanced positions can make the moved share uneven unless virtual nodes are used.

</details>

<details>
<summary><strong>Q22 · Senior</strong> · Why route CDN or proxy traffic to origins by hashing the URL?</summary>

Hashing the request URL sends the same content to the same origin server every time, so each server caches a subset of content and there is little duplicate caching, which improves cache efficiency. With a ring, adding or removing an origin only reshuffles about 1/N of the URLs. The trade-off is that a very popular URL concentrates load on one origin, so you may need replication, an upstream cache or bounded-load hashing for hot content.

</details>

<details>
<summary><strong>Q23 · Staff</strong> · Amazon's Dynamo moved from random tokens to fixed, equal-sized partitions. Why?</summary>

With random tokens, every join or leave changed many key ranges. The old owners had to scan their stores to find the keys to hand over, Merkle trees for the new ranges had to be rebuilt, and archiving meant pulling keys from every node. Dynamo's final scheme splits the hash space into Q fixed, equal partitions and gives each node Q/S of them. A partition then moves as a whole file, archiving is per partition, and the membership data each node gossips shrank by three orders of magnitude. The cost is that changing membership needs coordination to keep the assignment balanced. Redis Cluster's fixed slots follow the same idea.

</details>

### 🪤 Spot the Mistake

Each claim below is common in consistent hashing explainers, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "Going from 3 to 4 servers with <code>hash % N</code> moves about 90% of the data."</summary>

A key stays put only if `h % 3` equals `h % 4`, so about 3/4 of keys move, roughly 75%. In general about N/(N+1) of keys move when you add one server. The 90% figure fits going from 10 to 11 servers.

</details>

<details>
<summary><strong>M2</strong> · "Redis Cluster uses consistent hashing."</summary>

Redis Cluster uses 16,384 fixed hash slots: each key goes to `CRC16(key) mod 16384`, and each primary owns a set of slots. Scaling means moving slots between nodes. There is no ring of hashed server positions. It shares the goal of moving few keys, but the mechanism is different.

</details>

<details>
<summary><strong>M3</strong> · "Cassandra gives every node 256 virtual nodes by default."</summary>

That was the default before Cassandra 4.0. Since 4.0 the default `num_tokens` is 16, with `allocate_tokens_for_local_replication_factor` set to 3 so tokens are placed evenly instead of at random. Fewer tokens mean each node shares data with fewer peers, which improves availability.

</details>

<details>
<summary><strong>M4</strong> · "Consistent hashing spreads the load evenly across servers."</summary>

It spreads **keys**, and only roughly: with one random position per server, arcs vary a lot in size, which is why virtual nodes exist. Even with perfect key balance, traffic is not balanced, because a hot key still lands on one server. Capping each server's load needs an extra mechanism such as consistent hashing with bounded loads.

</details>

### 📖 Sources

- Amazon, [Dynamo: Amazon's Highly Available Key-value Store](https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf) and [DynamoDB partition key design](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-design.html). Cover the ring, virtual nodes, heterogeneity, the preference list, the move to fixed partitions, and per-partition throughput limits.
- Redis, [Redis Cluster specification](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/). Covers the 16,384 hash slots, `CRC16(key) mod 16384`, hash tags and `MOVED` redirects.
- Apache Cassandra, [Production recommendations: tokens](https://cassandra.apache.org/doc/latest/cassandra/getting-started/production.html) and [NEWS.txt](https://raw.githubusercontent.com/apache/cassandra/trunk/NEWS.txt). Cover the vnode count trade-off and the 4.0 change of `num_tokens` from 256 to 16.
- Google Research, [Consistent Hashing with Bounded Loads](https://research.google/blog/consistent-hashing-with-bounded-loads/). Covers the (1+ε) capacity cap, the O(1/ε²) movement bound and Vimeo's HAProxy result.
- Last.fm, [libketama source](https://raw.githubusercontent.com/RJ/ketama/master/libketama/ketama.c). Shows the MD5 ring with 160 points per server, weighted by memory, and the binary-search lookup.

---

## 📚 Related Concepts

- [Sharding](./Sharding.md) - Horizontal partitioning strategies
- [Load Balancing](./Networking.md#load-balancing) - Distributing requests
- [Caching](./Caching.md) - Distributed cache patterns
- [Replication](../SystemDesign/Patterns/ScalingReads.md#read-replicas) - Data redundancy strategies
- [CAP Theorem](../SystemDesign/CoreConcepts/CapTheorem.md) - Distributed system trade-offs

---

**Last Updated**: December 2024

> **💡 Final Tip**: Consistent hashing is elegant and powerful, but in most system design interviews, you just need to know it exists and when it's used. Focus on solving the problem, not memorizing the algorithm!
