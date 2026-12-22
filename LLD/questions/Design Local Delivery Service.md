# 🛒 Design Local Delivery Service (GoPuff-style)

> **Pattern**: Geospatial / Inventory
> **Difficulty**: Medium

> **Summary**: A GoPuff-style service delivers from small "dark store" micro-fulfillment DCs, showing each user only the items that can physically reach them within roughly one hour. Two problems intertwine: a *geospatial* one (which DCs can serve this location?) and an *inventory-consistency* one (never sell the same physical unit twice). The design answers reads with PostGIS polygon-containment for nearby-DC search plus a Redis browse cache and Postgres read replicas to absorb ~20k availability QPS, and answers writes with an optimistic-lock (`UPDATE ... WHERE available > 0`) commit on a single relational store, evolving to regional sharding and CQRS with CDC as write contention and read volume grow.

---

## 📋 Table of Contents

1. [Understanding the Problem](#understanding-the-problem)
   - [Functional Requirements](#functional-requirements)
   - [Non-Functional Requirements](#non-functional-requirements)
2. [Layman's Explanation](#laymans-explanation)
3. [Core Entities](#core-entities)
4. [API Design](#api-design)
5. [High-Level Design](#high-level-design)
6. [Deep Dives](#deep-dives)
   1. [Nearby-DC Search with Travel Time](#1-nearby-dc-search-with-travel-time)
   2. [Inventory Consistency and Avoiding Overselling](#2-inventory-consistency-and-avoiding-overselling)
   3. [Scaling Availability Reads at 20k QPS](#3-scaling-availability-reads-at-20k-qps)
   4. [Geospatial Indexing Strategies](#4-geospatial-indexing-strategies)
   5. [Regional Sharding and Partitioning](#5-regional-sharding-and-partitioning)
7. [Scaling Journey: 0 to infinity](#scaling-journey-0-to-infinity)
   - [Stage 1: 0 to 100 Users (MVP)](#stage-1-0-to-100-users-mvp)
   - [Stage 2: 100 to 1,000 Users](#stage-2-100-to-1000-users)
   - [Stage 3: 1K to 100K Users](#stage-3-1k-to-100k-users)
   - [Stage 4: 100K to 10M Users](#stage-4-100k-to-10m-users)
   - [Stage 5: 10M+ Users](#stage-5-10m-users)
8. [Insider Tips and Tricks](#insider-tips-and-tricks)
9. [Expected Depth by Level](#expected-depth-by-level)
10. [Related Concepts](#related-concepts)

---

## 🎯 Understanding the Problem

GoPuff-style local delivery is an e-commerce system that operates out of small "dark stores" or micro-fulfillment distribution centers (DCs). Users in a geographic area open the app, see only the items that can reach them within roughly one hour, place an order, and have it delivered quickly. The challenge is that inventory is physical, finite, and localized: what a user in Manhattan sees differs from what a user in Brooklyn sees, and two users cannot both buy the last box of Cheetos at the same DC.

The problem sits at the intersection of two system-design patterns. The first is geospatial: we need to know which DCs can serve a given location quickly. The second is inventory management: we need strong consistency on stock decrements so we never promise an item we cannot deliver.

### Functional Requirements

**In scope:**
- A user can query item availability for their current location; the system returns items deliverable within one hour.
- A user can place an order containing one or more items. The order must succeed atomically or fail cleanly.

**Out of scope (by explicit design):**
- Product search and catalog browse.
- Payment processing.
- Driver dispatch and routing.
- Cancellations, refunds, and returns.
- User accounts, authentication, and profile management.

### Non-Functional Requirements

- **Latency**: Availability queries must return in under 100 ms at p99 so the app feels instant as the user scrolls.
- **Consistency**: Strong consistency on inventory writes. We must never sell the same physical unit twice.
- **Scale targets**:
  - 10,000 distribution centers.
  - 100,000 catalog items (SKUs).
  - ~10 million orders per day (~115 orders/sec average, likely several times that at peak).
  - ~20,000 availability queries/second (assuming a 10% conversion and 10x page views per order).
- **Availability**: The app must degrade gracefully; read paths should survive partial failure.
- **Freshness**: Availability results can be seconds stale, but order commits must reflect truth instantly.

---

## 🧒 Layman's Explanation

Imagine a neighbourhood with many tiny **corner shops** (the **distribution centers**), each with its own **shelf of stock** (the **inventory**). Each shop's delivery area is **drawn on a map** (the **delivery zone polygon**), and the app shows you only what the shops covering your doorstep have on their shelves. Browsing is like glancing at a **chalkboard in the window** that may be a few seconds old (the **cache**). Buying is different: the shopkeeper checks the real shelf and takes the item off it, so two people cannot both get the last bag of chips (the **atomic inventory decrement**).

```mermaid
flowchart LR
    A["You at your door<br/>(lat, lng)"] --> B["Map of shop areas<br/>(delivery polygons)"]
    B --> C["Window chalkboard<br/>(Redis cache and replicas)"]
    A -->|"buy"| D["Shopkeeper checks the real shelf<br/>(primary Postgres)"]
    D -->|"last item gone"| E["Sorry, sold out<br/>(409 Conflict)"]

    style B fill:#EAF5FD
    style C fill:#FFF6C9
    style D fill:#DDF3EC
    style E fill:#FCE5EA
```

---

## 🔑 Core Entities

| Entity | Description | Notes |
|---|---|---|
| **Item** | A catalog SKU (e.g., "Cheetos 8oz bag"). Identified by `itemId`. | Globally unique; shared across all DCs. |
| **Inventory** | Physical quantity of a specific `itemId` at a specific `dcId`. | Compound key `(itemId, dcId)`. Quantity is an integer; decrements on order. |
| **DistributionCenter** | A physical micro-fulfillment store with a lat/long, delivery zone polygon, and operating hours. | The unit of geospatial placement. |
| **Order** | A user's purchase. Contains a list of `(itemId, quantity, dcId)` tuples, a user reference, a delivery address, and a status. | One order may pull from one or multiple DCs, though single-DC is the common case. |

The data model is deliberately small. The tricky piece is that `Inventory` is the thing that gets contended on writes, while `DistributionCenter` (rarely changing) is what drives the geospatial read path.

```mermaid
erDiagram
    ITEM ||--o{ INVENTORY : "stocked as"
    DISTRIBUTIONCENTER ||--o{ INVENTORY : "holds"
    ORDER }o--|| ITEM : "references"
    ORDER }o--|| DISTRIBUTIONCENTER : "fulfilled by"

    ITEM {
        string itemId PK
        string name
    }
    INVENTORY {
        string itemId PK
        string dcId PK
        int available
    }
    DISTRIBUTIONCENTER {
        string dcId PK
        float lat
        float lng
        polygon delivery_zone
        string operating_hours
    }
    ORDER {
        string orderId PK
        string userId
        string delivery_address
        string status
    }
```

*Read path (hot) is driven by `DistributionCenter` geometry; write contention concentrates on `Inventory` rows.*

---

## 🔌 API Design

```
GET /availability?lat={lat}&lng={lng}&limit=20
-> 200 OK
   [
     { "itemId": "...", "name": "...", "quantity": 12, "dcId": "..." },
     ...
   ]
```

Returns items available from any DC that can deliver to `(lat, lng)` within one hour. `quantity` is an aggregate across eligible DCs; the client does not need to know which DC fulfills it.

```
POST /orders
Body: {
  "userId": "...",
  "lat": ..., "lng": ...,
  "items": [ { "itemId": "...", "quantity": 2 }, ... ]
}
-> 201 Created { "orderId": "...", "status": "CONFIRMED", "items": [...] }
-> 409 Conflict if any item is unavailable or insufficient.
```

Ordering takes a location so the server can re-validate that the resolved DC is still within range and has stock. The client does not pick the DC; the server does.

Out of scope but mentioned in passing: `GET /orders/{id}` for status, `GET /search` for catalog search.

---

## 🏗️ High-Level Design

The system decomposes into a few services and a single authoritative store for inventory and orders.

```mermaid
graph TB
    subgraph Clients
        APP[User App]
    end

    subgraph Services
        AS[Availability Service<br/>GET /availability<br/>aggregate qty per item]
        NS[Nearby Service<br/>ST_Contains polygon<br/>+ in-memory zone cache]
        OS[Orders Service<br/>POST /orders<br/>optimistic-lock decrement]
    end

    subgraph Stores
        PG[(Primary Postgres + PostGIS<br/>Item · Inventory · Order · DC)]
        RR[(Read Replicas<br/>availability reads)]
    end

    TT[Travel-Time API<br/>Google Distance Matrix / HERE]

    APP -->|availability| AS
    APP -->|order| OS
    AS -->|which DCs?| NS
    AS -->|read inventory| RR
    NS -->|shortlist ETA| TT
    NS -.->|ST_Contains| PG
    OS -->|check + decrement + write| PG
    PG -.->|replication| RR

    style PG fill:#EAF5FD
    style RR fill:#EAF5FD
    style TT fill:#EDE8FA
    style OS fill:#DDF3EC
    style AS fill:#DDF3EC
```

1. **Availability Service** handles `GET /availability`. It first asks the Nearby Service for DCs whose delivery polygon contains the user's coordinates, then queries inventory for those DCs and aggregates quantities per item.

2. **Nearby Service** answers "which DCs can deliver to `(lat, lng)`?" It stores DC delivery zones as GeoJSON polygons in PostGIS. It performs a polygon containment query (`ST_Contains`) to find eligible DCs, then optionally refines further with a travel-time API call on the surviving short list. Because DC zone geometries change infrequently, the service can cache the full polygon dataset in memory and refresh every few minutes.

3. **Orders Service** handles `POST /orders`. It opens a transaction against the primary database that (a) checks stock for every line item, (b) decrements inventory using an optimistic lock (`UPDATE ... WHERE available > 0`), and (c) writes the order row. Either all steps commit or nothing does.

4. **Primary Database (Postgres with PostGIS)** holds `Item`, `Inventory`, `Order`, and `DistributionCenter` with spatial geometry columns. Colocating inventory and orders in one relational store is the simplest path to strong consistency without distributed locking. Read replicas fan out for availability queries.

The read path (availability) is hot and can tolerate slight staleness. The write path (orders) is cooler and must be exact. This asymmetry drives every subsequent scaling decision: we scale reads aggressively (replicas, caches, indexes) while keeping writes on a narrow, strongly-consistent path.

---

## 🔬 Deep Dives

### 1. Nearby-DC Search with Travel Time

A naive Haversine-distance filter is wrong for two independent reasons. First, road networks and traffic dominate delivery time in dense urban areas; 10 miles across Manhattan at 5 PM is not the same as 10 miles in suburbia. Second, and less obvious, a radius query returns DCs that are geographically close but may be unreachable by road — a DC across a river with no nearby bridge, or on the other side of a divided highway, can show as 0.5 miles away but be 15 minutes of drive time. Calling a travel-time API against all 10k DCs per request is also wrong: cost and latency explode.

The right answer is three-stage filtering. Stage one performs a PostGIS `ST_Contains(delivery_zone_polygon, user_point)` query to return only DCs whose hand-drawn delivery polygon actually includes the user's location. Delivery zone polygons are maintained by operations teams and stored as GeoJSON; they already encode road-reachability implicitly because operations draws them to follow streets, rivers, and barriers. Stage two applies a coarse Haversine radius filter as a bounding-box prefilter to limit how many polygons the database must test. Stage three calls the travel-time provider (Google Distance Matrix, HERE, or similar) on the handful of surviving candidates to get a true drive-time estimate for ETA purposes. DC zone geometries change rarely, so the Nearby Service can cache the full polygon dataset in memory and refresh every five minutes; only the travel-time leg hits the external network per request.

```mermaid
graph LR
    U[User point<br/>lat,lng] --> S1[Stage 1<br/>ST_Contains<br/>delivery polygons]
    S1 --> S2[Stage 2<br/>Haversine radius<br/>bounding-box prefilter]
    S2 --> S3[Stage 3<br/>Travel-Time API<br/>on shortlist only]
    S3 --> R[Eligible DCs<br/>+ true drive-time ETA]

    style S1 fill:#EAF5FD
    style S2 fill:#FFF6C9
    style S3 fill:#EDE8FA
    style R fill:#DDF3EC
```

> ⚠️ **A naive Haversine radius query is wrong.** A DC across a river with no nearby bridge, or on the far side of a divided highway, can show as 0.5 miles away yet be 15 minutes of drive time. Hand-drawn delivery polygons encode road-reachability implicitly; only the surviving shortlist ever hits the external travel-time provider, so cost and latency stay bounded.

When no polygon-based zones exist yet (early stage), fall back to a configurable radius and document the known shortcoming. The migration path to polygons is an operational concern, not a code rewrite.

### 2. Inventory Consistency and Avoiding Overselling

The tempting but broken design puts orders in one database and inventory in another (say, Redis for speed). This introduces a distributed transaction problem: a crash between "write order" and "decrement inventory" leaves the two stores out of sync. Compensating logic and distributed locks follow, and deadlocks appear when two orders touch overlapping items.

The clean answer is to keep `Inventory` and `Order` in the same relational database and use a two-phase write pattern. At checkout initiation the Orders Service soft-reserves items by decrementing a `reserved` counter without touching `available`. The reservation row carries a TTL; a background job (or Postgres `pg_cron`) expires and releases it after 10 minutes if payment never completes. At payment success the service hard-commits: it decrements `available`, increments `sold`, and deletes the reservation row. If payment fails or the session times out the release path fires. This two-phase pattern means no DB lock is held during the external payment call — a potentially slow operation — while still guaranteeing that stock cannot be double-sold.

```mermaid
stateDiagram-v2
    [*] --> Available
    Available --> Reserved: checkout init<br/>(reserved++, 10-min TTL)
    Reserved --> Committed: payment success<br/>(available--, sold++)
    Reserved --> Available: payment fail /<br/>timeout / TTL expiry<br/>(release)
    Committed --> [*]
```

*Soft-reserve holds no DB row lock during the slow external payment call; the TTL guarantees abandoned carts return stock to the pool automatically.*

For the final decrement, use optimistic locking rather than a row lock:

```sql
UPDATE inventory
SET available = available - 1
WHERE sku_id = ? AND available > 0;
```

Check rows affected: if the result is 0, the item sold out between the inventory check and the commit. Return a 409 to the user. No lock was held; the conflict is detected at write time. If two users simultaneously pass the inventory check for the last unit, exactly one of their UPDATE statements will match `available > 0`; the other returns 0 rows affected and loses cleanly. This is safer than SERIALIZABLE isolation for hot items because it does not produce serialization failures that require retry logic; the conflict path is explicit and deterministic.

```mermaid
sequenceDiagram
    participant A as User A
    participant B as User B
    participant PG as Postgres (last unit)

    A->>PG: UPDATE ... WHERE available > 0
    B->>PG: UPDATE ... WHERE available > 0
    PG-->>A: 1 row affected -> 201 Created
    PG-->>B: 0 rows affected -> 409 Conflict
    Note over PG: available decremented exactly once<br/>no lock held, no deadlock
```

### 3. Scaling Availability Reads at 20k QPS

Twenty thousand availability queries per second is well beyond what a single Postgres primary handles. Two layers relieve it, and they serve different consistency tiers deliberately.

The first layer is a Redis cache keyed by something coarse like `(h3_cell, itemId_batch)` with a short TTL of 30 to 60 seconds. Browse-time inventory — the count a user sees while scrolling the app — can be eventually consistent. A 30-second stale count is acceptable because it does not commit to selling anything; it merely sets user expectation. This layer collapses most of the 20k QPS down to a handful of origin fetches per TTL window. When the Orders Service commits a write, it publishes an invalidation for the affected cache keys so the cache does not serve oversold state for longer than the TTL even in the worst case.

The second layer is Postgres read replicas. Availability cache misses read from replicas (lag of a few seconds is fine on this path). Writes always go to the primary. These two layers together mean the primary only sees cache-miss traffic, which at a 30-second TTL and 20k QPS is a small fraction of origin requests.

Checkout-time inventory is a different story entirely. The `POST /orders` write path never reads from cache or replicas. It reads from the primary via the optimistic `UPDATE ... WHERE available > 0` pattern described above. Strong consistency is enforced precisely because real money is at stake. The two tiers — eventually consistent browse cache and strongly consistent checkout write — are an intentional design choice, not an oversight.

```mermaid
graph TB
    BROWSE[Browse read<br/>GET /availability<br/>~20k QPS] --> CACHE[(Redis cache<br/>h3_cell + item batch<br/>30-60s TTL)]
    CACHE -->|hit| BROWSE
    CACHE -->|miss| RR[(Read Replicas<br/>few-sec lag OK)]
    RR --> PG[(Primary Postgres)]

    CHECKOUT[Checkout write<br/>POST /orders] -->|bypass cache + replicas| PG
    PG -.->|invalidate keys on commit| CACHE

    style CACHE fill:#EAF5FD
    style RR fill:#EAF5FD
    style PG fill:#EAF5FD
    style BROWSE fill:#FFF6C9
    style CHECKOUT fill:#DDF3EC
```

> 💡 **Two consistency tiers, one inventory number.** The browse path collapses ~20k QPS to a handful of origin fetches per TTL window and tolerates a 30-second stale count (it commits to nothing). The checkout path bypasses cache and replicas entirely and hits the primary with a strongly consistent write — real money is at stake. On commit, the Orders Service publishes key invalidations so the cache never serves oversold state longer than the TTL.

### 4. Geospatial Indexing Strategies

At small scale, an in-memory list of 10k DCs with a Haversine scan works; 10k comparisons is nothing. As DC count grows or per-query latency tightens, the standard choices are:

- **PostGIS `GIST` spatial index**: works natively in Postgres, supports polygon containment (`ST_Contains`), bounding-box queries (`&&` operator), and distance ordering (`<->`). The right default choice for this problem because inventory already lives in Postgres; adding a spatial index on the DC table is one line of DDL. Polygon containment queries against a GIST index run in O(log n) and handle hand-drawn delivery zones directly as GeoJSON geometries.
- **Geohash bucketing**: encode lat/long as a string prefix; query by expanding to neighboring cells. Cheap and cache-friendly. Critical caveat: always query the 8 neighboring cells plus the user's own cell. A user sitting at the boundary between two geohash cells may be equidistant from two DCs, each in a different cell; querying only the user's own cell misses one DC entirely. Libraries like `geohash-neighbors` return the 8 adjacent cells in O(1). This neighbor expansion is a standard pattern, not a performance concern.
- **H3 (Uber's hex grid)**: hex cells are more isotropic than square geohashes, which reduces edge-case distortion for "within N minutes" queries whose real shape is irregular. H3 also gives a natural shard key for regional partitioning. Prefer H3 over raw geohash once geospatial queries become a bottleneck or when sharding by geography.
- **Elasticsearch `geo_shape`**: supports polygon containment queries natively (`geo_shape` filter with `relation: contains`) and can combine geospatial filtering with full-text catalog search in a single query. Useful if availability ever merges with catalog search since Elasticsearch handles both in one round trip. Higher operational overhead than PostGIS.

For this problem, start with PostGIS because inventory already lives in Postgres. Migrate to Elasticsearch only when the geospatial layer becomes the bottleneck or when catalog search is folded into the availability response.

### 5. Regional Sharding and Partitioning

Once the single Postgres primary becomes the write bottleneck, the natural shard key is geography. A user in Los Angeles never orders from a DC in Boston, so there is no cross-shard transaction in the common case. Sharding by H3 resolution-4 cell (or by the first three digits of zip code) produces dozens to hundreds of shards, each independently scalable.

DC selection within a region requires more nuance than "nearest DC." If DC-A is 2 km away but 90% inventory-full and DC-B is 3 km away and 20% full, DC-B may fulfill and dispatch faster. The DC selection query must join user location (converted to a DC-distance metric), DC distance, and item availability at each candidate DC simultaneously. A capacity-weighted scoring function — combining distance penalty and current fill ratio — outperforms naive nearest-first selection under high-demand conditions and reduces the probability of a "nearest DC is sold out" scenario during peak hours.

Catalog (`Item`) stays globally replicated since it is small and read-heavy. Inventory and orders follow the shard key. The Orders Service routes writes by resolving the DC's region first; if an order ever spans two regions (rare: the user is near a shard boundary), the service rejects multi-DC fulfillment or uses a two-phase commit. The correct engineering choice is to design away from cross-shard orders rather than implement 2PC for an edge case that represents a fraction of a percent of traffic.

The Item catalog and the Inventory table are also separate data domains and should be treated as such. Catalog data (name, description, images, category) changes on a timescale of days to weeks. Inventory data (stock count, price per DC, availability flag) changes per second. Mixing them in one table forces inventory updates — which happen on every order — to touch the same rows as catalog reads, creating unnecessary lock contention and making caching strategies for each domain harder to tune independently. Separate tables with separate caching TTLs is the operationally correct decomposition.

---

## 📈 Scaling Journey: 0 to infinity

Each stage below states its goal, the architecture in play, what we deliberately skip, and the specific failure that pushes us to the next stage. Scaling here is dominated by two pressures: availability-read QPS, and inventory-write contention. The stages track how those pressures force structural change.

```mermaid
graph LR
    S1["Stage 1<br/>0–100<br/>Monolith + 1 Postgres<br/>single DC"]
    S2["Stage 2<br/>100–1K<br/>Nearby Svc + PostGIS<br/>polygons + travel-time"]
    S3["Stage 3<br/>1K–100K<br/>Redis cache + replicas<br/>split services + Kafka"]
    S4["Stage 4<br/>100K–10M<br/>Regional sharding<br/>H3 + soft-reserve"]
    S5["Stage 5<br/>10M+<br/>Per-DC partitions<br/>CQRS + CDC + ML ETA"]

    S1 -->|"2nd DC: location matters"| S2
    S2 -->|"read QPS crowds out writes"| S3
    S3 -->|"single primary write bottleneck"| S4
    S4 -->|"per-DC write hotspots"| S5

    style S1 fill:#FCE5EA
    style S3 fill:#FFF6C9
    style S5 fill:#DDF3EC
```

### Stage 1: 0 to 100 Users (MVP)

**Goal**: Prove the concept in one neighborhood with one DC. Make end-to-end ordering work.

**Architecture**: A single monolith (Rails or Django will do) behind a load balancer, one Postgres instance, one DC's inventory manually seeded. Availability is computed by a simple query: "give me all items at DC 1 with quantity > 0." There is no Nearby Service because there is only one DC; every user is implicitly assigned to it. Orders execute with an optimistic `UPDATE ... WHERE available > 0` check plus an Order row insert. No cache, no replicas, no queue.

**What you skip**: Geospatial logic, travel-time calls, caching, read replicas, sharding, rate limiting, multi-DC assignment, cross-region routing. Payments are stubbed.

**Failure mode that pushes to next stage**: A second DC opens. Now "which items can this user buy?" depends on the user's location and the system has no way to answer it. A hardcoded DC also produces absurd results for users at the edge of the delivery radius.

### Stage 2: 100 to 1,000 Users

**Goal**: Support a small set of DCs in one metro area and correctly route users to the nearest serviceable one.

**Architecture**: Introduce a **Nearby Service** (or a `/nearby` endpoint in the monolith) that keeps the DC table in memory, initially using Haversine radius filtering. Add delivery-zone polygons stored as GeoJSON in Postgres and use PostGIS `ST_Contains` for containment checks. Add a travel-time call (Google Distance Matrix) on the shortlist to refine ETA. Availability queries now take `(lat, lng)`, resolve to candidate DCs, and aggregate inventory across them. Postgres still runs as a single primary; total inventory rows are `items x DCs` which is tiny. Add a basic read replica for reporting but not yet for the hot read path.

**What you skip**: Caching (QPS is still low), sharding, geohash neighbor expansion (10 DCs scan trivially in memory), multi-region replication.

**Failure mode that pushes to next stage**: Read QPS on `/availability` spikes as marketing drives more users to the app. Users scroll the homepage repeatedly, each scroll re-hitting the database. Postgres primary CPU climbs past 60% on reads alone, and write latency for orders starts to creep up because reads are crowding out writes.

### Stage 3: 1K to 100K Users

**Goal**: Absorb the read spike without putting inventory consistency at risk. Start serving multiple metros.

**Architecture**:
- Add a **Redis cache** in front of availability, keyed by `(H3 cell, item-batch)` with a 30-60 second TTL. Browse-time queries hit cache; checkout-time writes bypass it entirely and go to the primary. The Orders Service publishes invalidations to specific keys after each commit so stale-positive reads clear quickly.
- Add **Postgres read replicas**. Availability cache misses read from replicas (eventual consistency is fine on this path); orders continue to write to the primary.
- Ensure **PostGIS GIST indexes** are in place on the DC geometry columns so polygon containment queries are index scans rather than full-table scans, now that DC counts are growing toward the hundreds.
- Split the monolith into three services: **Availability**, **Orders**, **Nearby**. This lets each scale independently; Availability grows horizontally while Orders stays modest.
- Add an async **event bus** (Kafka or SQS) for post-order work: emailing receipts, notifying the DC picker app, updating analytics. The order transaction itself stays synchronous.

**What you skip**: Regional sharding (still one primary), multi-region failover, ML-based ETA. Do not start precomputing all availability; the cache TTL plus invalidation is simpler and correct.

**Failure mode that pushes to next stage**: The single Postgres primary becomes the write bottleneck. At high order rates with optimistic lock retries on hot items, p99 order latency exceeds 1 second. Cross-region latency also hurts: a user in LA talking to a primary in us-east-1 pays 70 ms of network RTT per transaction. The cache can no longer hide write-path problems.

### Stage 4: 100K to 10M Users

**Goal**: Operate nationally across thousands of DCs and millions of orders per day without a single-primary bottleneck.

**Architecture**:
- **Regional sharding** of inventory and orders by geography. Shard key is the DC's region (H3 resolution-4 cell or zip3 prefix). Each region runs its own Postgres primary plus replicas. Because a user almost always orders from a DC in their own region, nearly all transactions are single-shard. Capacity-weighted DC selection (distance + fill ratio score) is evaluated per region at routing time.
- The **Item catalog** stays globally replicated (it is small, ~100k rows, and reads dominate). Inventory rows reference a global `itemId` but live in the region's shard. The catalog service uses a long TTL cache because product metadata changes slowly.
- **Orders Service** routes by resolving the DC first, then opening the transaction on the owning shard. Cross-region orders are rejected at the API layer; we do not introduce 2PC for an edge case.
- **Nearby Service** now holds several thousand DCs; upgrade to an H3-indexed in-memory structure or an Elasticsearch `geo_shape` index for sub-5ms polygon containment lookups.
- **Multi-region deployment**: place each shard's primary near its users (us-east, us-west, etc.) to cut order-path RTT. Availability cache nodes live in every region.
- Introduce a **rate limiter** in front of `/availability` (token bucket per user/IP) to protect the cache from scrapers.
- Full **soft-reserve / hard-commit** pattern for all checkouts: soft-reserve at cart initiation (10-minute TTL), hard-commit at payment success, automatic release on payment failure or timeout.

**What you skip**: Cross-region consistency (regions are independent by design), global coordination services, ML demand forecasting, predictive prewarming.

**Failure mode that pushes to next stage**: International expansion and extreme per-DC write hotspots. A single DC in a dense urban area hits more writes per second than its shard's primary can serialize. The business also wants personalized availability and ETA predictions, which cannot be served by raw inventory queries.

### Stage 5: 10M+ Users

**Goal**: Sustain extreme per-DC write contention, deliver personalized and predictive experiences, and operate globally with per-country regulatory isolation.

**Architecture**:
- **Per-DC partitioning within a region**: for hotspot DCs, split inventory across sub-partitions by `itemId` hash so hot items do not all land on one row group. Optimistic lock contention drops because competing `UPDATE` statements span fewer conflicting rows per transaction.
- **CQRS on inventory**: the write path remains a transactional Postgres commit with optimistic locking; the read path is fed by a change-data-capture stream (Debezium into Kafka) that materializes denormalized `(h3_cell, itemId) -> quantity` views in a fast KV store (DynamoDB or Aerospike) and into a search index (Elasticsearch). Availability queries hit the materialized view; they never touch Postgres. This decouples read scaling from write scaling entirely.
- **ML-based ETA**: replace static averages with models trained on historical picker times, pack times, and rider transit times per DC, time of day, and order size. ETA is surfaced as the sum of three independent estimates, each with its own model.
- **Predictive prewarming**: a batch job forecasts demand per DC per hour and suggests inventory relocations. DCs rarely oversell on forecasted-hot items because stock gets moved proactively.
- **Per-country deployment** with data-residency guarantees (GDPR, etc.). Each country is a fully independent cell; the catalog service replicates globally with regional overrides for locale and pricing.
- **Chaos and blast-radius controls**: circuit breakers on the travel-time provider (fall back to polygon-only containment check if the provider is slow), per-region feature flags, automated shard failover.
- **Observability**: p99 dashboards per shard, per DC, and per item. Overselling events are critical business alerts wired to on-call, not debug metrics buried in logs.

**What you skip**: There is no next stage from a system-design standpoint; further growth is a product and cost problem, not a structural one. Do not introduce a global inventory service; locality is the core invariant that made this system work.

**Failure mode**: At this point, failure modes are organizational (team coordination across cells, deployment velocity) rather than technical, and the architecture accommodates them with cell independence.

---

## 💡 Insider Tips and Tricks

### Delivery Zones Are Polygons, Not Circles

A radius query returns DCs that are geographically close but physically unreachable — a DC across a river with no nearby bridge or on the wrong side of a divided highway can show as 0.5 miles away yet be 15 minutes of drive time. Real delivery zones are hand-drawn polygons maintained by operations teams, reflecting actual road-network reachability. Store them as GeoJSON geometries in Postgres and use PostGIS `ST_Contains(zone_polygon, user_point)` for containment queries, or Elasticsearch `geo_shape` with `relation: contains` if the geospatial layer lives in ES. The polygon approach eliminates an entire class of "DC selected but unreachable" bugs that radius-based systems hit in production.

### Inventory Has Two Consistency Tiers

Browse-time inventory — the count shown while a user scrolls the catalog — can be eventually consistent. A 30-second stale count is acceptable because it does not commit to selling anything; it merely guides the user. Cache these counts in Redis with a short TTL and read from Postgres replicas on cache miss. Checkout-time inventory is a different contract entirely: two users cannot both buy the last unit. The checkout write path must bypass the cache and the replicas, hitting the primary with a strongly consistent write. Conflating these two tiers into one caching policy is a common design mistake — it either over-engineers the browse path (adding expensive strong reads for no user benefit) or under-engineers the checkout path (allowing overselling).

### The Soft Reserve / Hard Commit Pattern

At checkout initiation, soft-reserve the items by decrementing a `reserved` counter on the inventory row — not the `available` counter. The reservation carries a TTL (10 minutes is common) managed by a background expiry job or `pg_cron`. At payment success, hard-commit: decrement `available`, increment `sold`, and release the reservation. If payment fails, times out, or the user abandons the cart, the soft reserve expires and the stock returns to the pool automatically. This two-phase pattern prevents overselling without holding a database row lock during the entire payment processing window, which can last seconds and would throttle order throughput severely under load.

### The Last-Item Race Condition Requires Optimistic Locking

Two users simultaneously pass the inventory availability check for the last unit. A naive implementation lets both proceed to decrement, producing a quantity of -1 and an oversell. The fix is an optimistic lock baked into the UPDATE itself:

```sql
UPDATE inventory
SET available = available - 1
WHERE sku_id = ? AND available > 0;
```

Check rows affected after execution. If the result is 0, the item sold out between the check and the commit — return a 409 "out of stock" to that user. No lock is held; conflict is detected at write time. This is strictly preferable to `SELECT FOR UPDATE` for hot items because it does not serialize all contending transactions through a lock queue; each transaction attempts the update independently and the database resolves the conflict atomically. At extreme scale, the loser simply retries or fails fast — no deadlock is possible.

### DC Selection When a User Is Between Two DCs

Nearest-first DC selection is a trap under load. If DC-A is 2 km away but 90% inventory-full and DC-B is 3 km away and 20% full, DC-B will likely fulfill and dispatch faster. The DC selection query must evaluate user location, DC distance, and current item availability at each candidate DC simultaneously. Use a capacity-weighted scoring function that penalizes distance and fill ratio together. Additionally, item availability differs by DC — a SKU may be in stock at DC-B but sold out at DC-A — so the query must join all three dimensions in one pass rather than picking the nearest DC first and then checking availability second. A two-step approach can produce "nearest DC has no stock" errors that frustrate users even when a slightly farther DC is fully stocked.

### Product Catalog vs Inventory Are Separate Data Domains

Product catalog data (name, description, images, category, brand) changes on a timescale of days to weeks. Inventory data (stock count, price, availability flag per DC) changes per second on every order. Storing them in the same table — a common shortcut — forces every inventory decrement to touch the same rows that catalog reads lock, unnecessarily inflating write amplification and making it harder to apply distinct caching strategies. Separate them into distinct services with distinct schemas: a Catalog Service with a long-TTL cache (hours) backed by a CDN for images, and an Inventory Service with a short-TTL cache (30 seconds) with write-through invalidation. This decomposition also allows the Catalog Service to be globally replicated cheaply since it is append-dominant, while the Inventory Service remains regionally sharded because it is write-heavy.

### ETA Is a Combination of Three Independent Estimates

Showing "delivery in 15 minutes" requires summing three independently variable durations. Picker time is how long a DC employee takes to locate and pull each item from shelves; it varies with order size, DC layout, and current picker workload. Pack time is roughly constant but bounded by DC staffing. Rider transit time depends on distance, live traffic conditions, and how many riders are currently available in the area. Early systems use static averages per DC (acceptable for MVP). Mature systems train separate ML models for each component on historical fulfillment data, keyed by DC, time of day, order composition, and weather. The three estimates are summed with uncertainty bounds so the app can display "15-20 minutes" rather than a falsely precise single number.

### Geohash Bucket Boundary Problem

A user standing exactly at the boundary between two geohash cells may be equidistant from two DCs, each falling in a different cell. A query that fetches only the user's own geohash cell misses one of those DCs entirely, producing incorrect "no nearby DC" results for a nontrivial fraction of users (boundary zones are not rare in a dense city). The fix is always query the 8 neighboring cells in addition to the user's own cell — 9 cells total. Libraries such as `geohash-neighbors` return all 8 adjacent cells in O(1) time. This is a standard, expected pattern in any geohash-based proximity system. Candidates who know this detail signal real geospatial experience; candidates who propose geohash without mentioning neighbor expansion are demonstrating incomplete knowledge of the technique.

---

## 🎓 Expected Depth by Level

| Level | Breadth vs Depth | What interviewers want to see | Specific expectations for this problem |
|---|---|---|---|
| **Mid-level** | ~80% breadth, 20% depth | A clear, working design end-to-end. | Correct API shapes, sensible entities, a single Postgres with optimistic locking for orders, an in-memory DC list for the Nearby step. Candidate should recognize availability is read-heavy but may not drive the cache design without prompting. |
| **Senior** | ~60% breadth, 40% depth | Proactive identification of bottlenecks and justified trade-offs. | Candidate brings up read/write asymmetry unprompted, proposes Redis (browse tier) + replica reads for availability, explains why optimistic locking beats distributed locks at the inventory decrement step, and handles the Nearby-with-travel-time deep dive cleanly. Should discuss regional sharding at least at a conceptual level. Bonus: mentions delivery zones as polygons rather than radii. |
| **Staff+** | ~40% breadth, 60% depth | Novel insights, failure-mode anticipation, deep ownership of 2-3 areas. | Candidate anticipates hotspot DCs, discusses CQRS with CDC for extreme read scale, reasons about geospatial index choice (PostGIS polygon containment vs H3 vs Elasticsearch geo_shape) with trade-offs, and addresses cross-region consistency, the soft-reserve / hard-commit pattern, and blast-radius containment. Unprompted: the two inventory consistency tiers (browse vs checkout), the geohash neighbor-expansion requirement, capacity-weighted DC selection, and separation of catalog from inventory as distinct data domains. Should also talk about operational concerns: invalidation correctness, monitoring for overselling as a business-critical alert, and graceful degradation when the travel-time provider is unavailable. |

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What is a geohash, and why must a nearby search also check the eight neighbouring cells?</summary>

A **geohash** encodes a latitude and longitude as a short string by halving the map again and again, so each extra character names a smaller cell. Points that share a long prefix are close together, which turns "nearby" into a cheap prefix or key lookup in an ordinary index or cache. The reverse does not hold: two points a few metres apart on either side of a cell border can share a short prefix or none. A user near the edge of their cell can be closer to a DC in the next cell than to any DC in their own. So query the user's cell plus its **8 neighbours**, which libraries compute directly.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · How does a spatial index such as PostGIS GiST answer "which delivery polygons contain this point?"</summary>

In two passes. The index is an **R-tree** that stores each polygon's bounding box, not the polygon, so it quickly returns the zones whose box contains the point. The database then runs the exact `ST_Contains` test only on those candidates. For example, the user's point may fall inside the boxes of three DC zones but inside the real polygon of only one, because that zone's edge follows a river. `ST_Contains` uses the index automatically once it exists. Without one, every polygon is tested.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What is the difference between pessimistic and optimistic locking, and where does <code>UPDATE … WHERE available &gt; 0</code> fit?</summary>

**Pessimistic** locking takes a lock before reading, for example `SELECT ... FOR UPDATE`, and other writers wait until the transaction ends. **Optimistic** locking reads without a lock and checks at write time that nothing changed, often with a version column (`... WHERE id = ? AND version = ?`), so it suits low contention: under heavy contention many writers lose and must retry. The conditional decrement borrows the optimistic shape (the rule lives in the `WHERE` clause and the caller checks rows affected), but no lock spans the earlier read, and it still takes a row lock for the update itself. Unlike a version check, a writer that waits on that lock re-checks `available > 0` against the new value. With 5 units left, two concurrent buyers both succeed, and a buyer fails only when stock has truly run out.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What is a cache-aside (lazy-loading) cache, and what does its TTL bound?</summary>

The service checks Redis first. On a **miss** it reads the database (a replica here), writes the result into the cache with a time to live, and returns it. Later readers get the cached copy until it expires. The TTL caps how long a stale value can survive when an invalidation is missed: with a 30 to 60 second TTL, a browse count is at most about a minute old. The costs are extra round trips on every miss and data only as fresh as the last fill, which is why this design pairs the TTL with invalidation on order commits.

</details>

### 📐 Requirements and Data Model

<details>
<summary><strong>Q5 · Mid</strong> · What is the core of a GoPuff-style design, and what scale numbers do you work with?</summary>

Two patterns meet: **geospatial** (which DCs can reach this user within about an hour) and **inventory** (never sell the same physical unit twice). In scope are availability queries for a location and atomic order placement. Targets are 10,000 DCs, 100,000 SKUs, about 10M orders a day (roughly 115 per second on average, several times that at peak) and about 20,000 availability queries per second, with p99 under 100 ms on reads. Availability results may be seconds stale, but order commits must reflect the truth.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · What are the entities, and which one is contended?</summary>

`Item` is the global SKU, `DistributionCenter` has a location, delivery zone polygon and hours, `Inventory` is the quantity of an item at a DC keyed by `(itemId, dcId)`, and `Order` is the purchase. `DistributionCenter` rarely changes and drives the hot read path. `Inventory` rows take the write contention, one decrement per order line. Catalog and inventory are kept as separate data domains because catalog changes over days while inventory changes per second.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · Why does <code>POST /orders</code> take a location, and why doesn't the client choose the DC?</summary>

The server re-validates that the resolved DC still covers the location and has stock at commit time, since the browse results may be stale. The client sees only aggregate `quantity` across eligible DCs, so the server owns DC selection. A failed check returns `409 Conflict`, and the order either succeeds atomically or fails cleanly.

</details>

### 🗺️ Geospatial Search

<details>
<summary><strong>Q8 · Senior</strong> · Why is a plain Haversine radius query wrong for finding nearby DCs?</summary>

Straight-line distance ignores roads and barriers. A DC across a river with no nearby bridge can be 0.5 miles away yet 15 minutes by road, and traffic changes drive time a lot in dense cities. Calling a travel-time API for all 10K DCs per request would be far too costly and slow. Filter in stages instead: a cheap bounding-box or radius prefilter (served by the spatial index) to shortlist candidate DCs, then `ST_Contains` against their hand-drawn delivery polygons (which encode road reachability), then a travel-time API call on the few survivors for a true ETA. The prefilter must run before the polygon test, because its job is to limit how many polygons get tested.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Compare PostGIS, geohash, H3 and Elasticsearch for the geospatial index.</summary>

**PostGIS with a GiST index** is the default here: inventory already lives in Postgres, its R-tree narrows candidates by bounding box before the exact polygon test, and it needs one line of DDL. **Geohash** is cheap and cache-friendly, but you must query the user's cell plus the 8 neighbours, or a user near a cell boundary misses a DC. **H3** hexagons have six neighbours all at the same distance, which suits "within N minutes" shapes, and give a natural shard key. **Elasticsearch `geo_shape`** supports polygon containment and can combine with catalog search, at higher operational cost. Start with PostGIS and move only if the geo layer becomes a bottleneck or search is folded in.

</details>

### 🔒 Inventory Consistency

<details>
<summary><strong>Q10 · Senior</strong> · Why keep orders and inventory in the same database instead of Redis for inventory?</summary>

Splitting them creates a distributed transaction: a crash between "write order" and "decrement inventory" leaves them out of sync. Fixing that needs compensating logic and distributed locks, and overlapping items can deadlock. Putting `Inventory` and `Order` in one relational store gives a single ACID transaction that checks stock, decrements and writes the order, committing together or not at all. That is the simplest route to strong consistency without distributed locking.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · Two users buy the last unit at the same moment. Walk through what happens.</summary>

Use a conditional decrement: `UPDATE inventory SET available = available - 1 WHERE ... AND available > 0`. Exactly one statement matches, so one user gets `1 row affected` and a `201`, and the other sees `0 rows affected` and gets a `409`. In Postgres the second `UPDATE` waits on the first one's row lock until that transaction commits, then re-checks `available > 0` against the new value and matches nothing. The row lock lasts until commit, so keep the order transaction short. No lock is held across a separate read and write, and the conflict path is explicit and deterministic. For hot items this is preferable to `SERIALIZABLE` isolation, which produces serialization failures that need retry logic.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · How does the soft reserve and hard commit pattern work, and what does it buy you?</summary>

At checkout initiation the service soft-reserves by incrementing a `reserved` counter, with a TTL (for example 10 minutes), without touching `available`. The reserve must itself be a conditional update that succeeds only if `available - reserved` still covers the quantity, or reservations could exceed stock. On payment success it hard-commits: decrement `available`, increment `sold`, delete the reservation. On failure, timeout or TTL expiry the reservation is released by a background job. This avoids holding a DB lock during a slow external payment call while still preventing double-sells, and abandoned carts return stock automatically. It extends the basic single-transaction decrement for when a slow payment step sits between checkout and commit, which is otherwise out of scope.

</details>

### ⚡ Read Scaling and Sharding

<details>
<summary><strong>Q13 · Senior</strong> · How do you serve 20K availability queries per second?</summary>

Two layers, deliberately on a weaker consistency tier. First, a **Redis cache** keyed by something coarse like `(h3_cell, itemId_batch)` with a 30 to 60 second TTL, which collapses most of the load into a few origin fetches per window. Second, **Postgres read replicas** serve cache misses, where a few seconds of lag is fine. Writes always go to the primary. The browse count commits to nothing, so staleness is acceptable.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · The cache says 5 left but the item is sold out. How do you keep the system honest?</summary>

Browse and checkout are **two consistency tiers over one inventory number**. A stale browse count only sets expectations. `POST /orders` never reads cache or replicas and uses the primary's conditional write, so an oversold item is rejected with a `409` at write time. To limit staleness, the Orders Service publishes invalidations for affected cache keys on commit, so most stale counts clear at once. The invalidation is not a hard bound: a miss right after it can refill the key from a replica that has not yet replayed the commit, and that stale count then lives for another full TTL. Refilling from the primary just after a write, or deleting the key a second time once replication catches up, closes that gap. The UX cost is an occasional "sorry, gone" at checkout.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · The single Postgres primary becomes the write bottleneck. How do you shard?</summary>

Shard by **geography**, for example by H3 resolution-4 cell or the first three digits of the zip code, giving dozens to hundreds of shards. A user in Los Angeles never orders from a DC in Boston, so there is no cross-shard transaction in the common case. Catalog stays globally replicated since it is small and read-heavy, while inventory and orders follow the shard key. Route order writes by resolving the DC's region first. For the rare order that spans regions near a boundary, reject multi-DC fulfillment (or use two-phase commit), and the better recommendation is to design away from cross-shard orders instead of building 2PC for a fraction of a percent of traffic.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · A user sits between two DCs. How do you pick which one fulfils the order?</summary>

Not simply nearest-first. If DC-A is 2 km away but 90 percent full and DC-B is 3 km away at 20 percent full, DC-B may fulfil and dispatch faster. Use a **capacity-weighted score** combining a distance penalty with the current fill ratio, and evaluate item availability at each candidate DC in the same query. This lowers the chance that the nearest DC is sold out at peak. The trade-off is a more complex selection query and a score that needs tuning.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · What are the failure modes and how does the design degrade gracefully?</summary>

Read paths survive partial failure because they rest on cache and replicas, and the in-memory polygon cache (refreshed about every five minutes) means only the travel-time lookup depends on an external call. If that provider is slow, fall back to polygon-only eligibility. If the cache is cold or down, replicas serve reads at higher latency. Orders are the strict path: they need the primary, and a failed or conflicting decrement returns a clean `409` instead of a partial order because everything is in one transaction. Early on, with no polygons, fall back to a configurable radius and document the shortcoming.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · How would CQRS with change data capture change the availability read path, and what does it cost?</summary>

The write side stays a Postgres transaction with the conditional decrement. A **CDC** tool such as Debezium reads the database's change log and publishes each inventory change to Kafka, and consumers keep a denormalised `(h3_cell, itemId) -> quantity` view in a fast key-value store. Availability reads hit only that view, so read scaling no longer touches Postgres. The costs: the view lags the primary, so checkout must still use the primary's write; the pipeline is one more system to run and rebuild; and Martin Fowler warns that for most systems CQRS adds risky complexity. Reach for it only once the cache and replicas stop being enough.

</details>

### 📖 Sources

- Wikipedia, [Geohash](https://en.wikipedia.org/wiki/Geohash). How prefixes name nested cells, and why points close together near a cell edge can share no prefix.
- PostGIS workshop, [Spatial Indexing](https://postgis.net/workshops/postgis-intro/indexing.html). The R-tree over bounding boxes and the two-pass query: index filter first, exact test second.
- PostgreSQL, [Transaction Isolation](https://www.postgresql.org/docs/current/transaction-iso.html) and [Explicit Locking](https://www.postgresql.org/docs/current/explicit-locking.html). How a concurrent `UPDATE` waits and re-checks its `WHERE` clause, and that row locks are held until the transaction ends.
- AWS, [Caching strategies for Memcached](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/Strategies.html). Lazy loading, write-through and adding a TTL, with the cost of each.
- Martin Fowler, [CQRS](https://martinfowler.com/bliki/CQRS.html). Separate models for updates and reads, and why CQRS adds risky complexity for most systems.

---

## 📚 Related Concepts

- [Sharding](../CoreConcepts/Sharding.md) — regional sharding of inventory and orders by geography (H3 res-4 / zip3), keeping transactions single-shard.
- [Caching](../CoreConcepts/Caching.md) — the browse-tier availability cache with short TTL and write-through invalidation.
- [Redis](../CoreConcepts/Redis.md) — the `(h3_cell, item batch)` browse cache that collapses ~20k QPS to a few origin fetches.
- [Data Indexing](../CoreConcepts/DataIndexing.md) — PostGIS `GIST` spatial index for `ST_Contains` polygon-containment queries in O(log n).
- [Data Modelling](../CoreConcepts/DataModelling.md) — separating slow-changing catalog from per-second inventory as distinct data domains.
- [Proximity Search](../SystemDesign/DeepDives/ProximitySearch.md) — geospatial index choices (geohash neighbor expansion, H3 hex grid, PostGIS) in depth.
- [PostgreSQL](../SystemDesign/DeepDives/Postgresql.md) — the primary store colocating inventory and orders for strong consistency.
- [Elasticsearch](../SystemDesign/DeepDives/Elasticsearch.md) — `geo_shape` polygon containment when geospatial merges with catalog search.
- [Kafka](../SystemDesign/DeepDives/Kafka.md) — the async event bus for post-order work and the CDC (Debezium) stream feeding CQRS read views.
- [Dealing With Contention](../SystemDesign/Patterns/DealingWithContention.md) — optimistic locking (`UPDATE ... WHERE available > 0`) to resolve the last-item race without deadlocks.
- [Scaling Reads](../SystemDesign/Patterns/ScalingReads.md) — the cache + read-replica layers that shield the primary from availability QPS.
- [Local Delivery Service (HelloInterview breakdown)](../SystemDesign/ProblemBreakdowns/LocalDeliveryService.md) — the source breakdown this doc expands on.
- [Uber](../SystemDesign/ProblemBreakdowns/Uber.md) — sibling geospatial-matching problem with H3 cells and dispatch exclusivity.
