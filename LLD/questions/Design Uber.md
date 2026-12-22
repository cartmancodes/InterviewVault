# 🚗 Design Uber

> **Pattern**: Geospatial Matching / Real-time
> **Difficulty**: Hard

> **Summary**: Uber is a two-sided marketplace that matches a nearby available driver to a rider in under a minute. The hard parts are ingesting ~2.5M location writes/sec, running low-latency proximity search over a planet-sized fleet, and enforcing strict single-driver exclusivity at dispatch under racing requests. The mature design leans on a Redis/H3 geo index for reads, Kafka + a durable workflow (Temporal) for crash-safe offer loops, and Postgres compare-and-swap for a linearizable ride state machine.

## 📋 Table of Contents
- [Understanding the Problem](#understanding-the-problem)
- [Layman's Explanation](#laymans-explanation)
- [Core Entities](#core-entities)
- [API Design](#api-design)
- [High-Level Design](#high-level-design)
- [Deep Dives](#deep-dives)
- [Scaling Journey: 0 → Infinity](#scaling-journey-0---infinity)
- [Insider Tips and Tricks](#insider-tips-and-tricks)
- [Expected Depth by Level](#expected-depth-by-level)
- [Related Concepts](#related-concepts)

---

## 🎯 Understanding the Problem

Uber is a two-sided marketplace that pairs nearby drivers with riders in under a minute, subject to strict geospatial constraints and exclusivity (a driver can hold at most one active ride). The core technical challenge is ingesting millions of high-frequency location pings while simultaneously running low-latency proximity searches and maintaining strict consistency during dispatch.

### Functional Requirements

**In scope (core):**
1. A rider enters a pickup and destination and receives a fare estimate with an ETA.
2. A rider confirms a request; the system matches them with a nearby available driver.
3. A driver sees the offer and can accept or decline within a bounded time window.
4. Once accepted, both parties see the active trip as it transitions through pickup, en-route, and completion.

**Out of scope:**
- Ratings and feedback after the trip.
- Scheduled rides (future bookings).
- Ride categories (UberX, XL, Comfort, Pool).
- Driver onboarding, background checks, earnings payouts.

### Non-Functional Requirements

**In scope (core):**
- **Low-latency matching:** A rider must be matched (or receive a failure) inside 1 minute.
- **Strong consistency at dispatch:** A driver can only be offered or assigned one ride at a time. No double-booking, even under racing requests.
- **High throughput on location writes and ride requests:** System must survive demand spikes (e.g., a concert letting out: 100k simultaneous requests from the same geohash).

**Out of scope:**
- GDPR / PII compliance.
- Multi-region failover and DR posture.
- Observability stack (logs, metrics, traces).
- CI/CD and deployment topology.

**Back-of-envelope numbers:**
- ~10M active drivers globally pinging every ~4s yields ~2.5M writes/sec on the location hot path.
- Match SLO: under 1 minute end to end, with per-driver accept windows of ~10s.
- Peak local density: 100k requests per city cell during events.

---

## 🧒 Layman's Explanation

Picture an old taxi dispatcher with a wall-sized city map and a magnet for every cab. A caller gives an address, and the dispatcher radios the closest free driver. **Uber** is that dispatcher at planet size: about 10 million magnets, each repainting itself every 4 seconds. Nobody can scan that wall, so each city is cut into small hexagons (the **H3 grid**), and the matcher only looks in your hex and its neighbours. The dispatcher offers the ride to one driver at a time, and if that driver says no or stays silent for about 10 seconds, the offer moves to the next closest (**dispatch**).

```mermaid
flowchart LR
    A["Magnets repainting<br/>(driver location pings)"] --> B["Wall map of hexagons<br/>(Redis geo index)"]
    C["Caller with an address<br/>(ride request)"] --> D["Dispatcher<br/>(match service)"]
    D -->|"looks nearby"| B
    D -->|"one offer at a time"| E["Radio to closest driver<br/>(offer with 10s lock)"]
    style A fill:#FCE5EA
    style B fill:#EAF5FD
    style C fill:#FFF6C9
    style D fill:#DDF3EC
    style E fill:#EDE8FA
```

---

## 🔑 Core Entities

| Entity | Purpose | Notable fields |
|---|---|---|
| **Rider** | The requesting user. | `riderId`, profile, payment method on file |
| **Driver** | The supplying side. Carries availability state. | `driverId`, `vehicleInfo`, `status` (available, offered, on_trip, offline) |
| **Fare** | A quoted price tied to a route. Short-lived; becomes a Ride on confirmation. | `fareId`, `pickup`, `destination`, `price`, `eta`, `expiresAt` |
| **Ride (Trip)** | The lifecycle object linking a rider, a driver, and a route. | `rideId`, `riderId`, `driverId`, `status`, timestamps per state |
| **Location** | A driver's last-known coordinates, updated on every ping. | `driverId`, `lat`, `lng`, `updatedAt` |

---

## 🔌 API Design

All user identity is read from the session token or JWT on the server. The client never asserts `riderId` or `driverId` in the body.

```
POST /fare
Body: { pickup: {lat, lng}, destination: {lat, lng} }
Returns: { fareId, price, etaSeconds, expiresAt }
```

```
POST /rides
Body: { fareId }
Returns: { rideId, status: "MATCHING" }
Notes: idempotency key on the header to guard retries.
```

```
POST /drivers/location
Body: { lat, lng, heading, speed }
Returns: 204
Notes: sent over a persistent websocket in the mature design, not as repeated HTTPS posts.
```

```
PATCH /rides/{rideId}
Body: { action: "ACCEPT" | "DECLINE" }
Returns: { rideId, status, pickup, destination }
Notes: called by the driver app. Server validates the offer is still outstanding.
```

```
GET /rides/{rideId}/track
Returns: streaming connection (SSE or websocket) with driver position and ETA.
```

---

## 🏗️ High-Level Design

```mermaid
graph TB
    subgraph Clients
        RA[Rider App]
        DA[Driver App]
    end

    GW[API Gateway]

    subgraph Services
        RS[Ride Service<br/>fare + state machine<br/>+ persistence]
        LS[Location Service<br/>ingest pings]
        MS[Match Service<br/>proximity search<br/>+ dispatch]
        NS[Notification Service<br/>APNs / FCM fanout]
    end

    subgraph Stores
        REDIS[(Redis Geo Index<br/>hot location store)]
        PG[(Postgres<br/>Rider · Driver · Ride · Fare)]
        KAFKA[[Kafka<br/>ride requests /<br/>dispatch workflow]]
        WF[Temporal / Step Fn<br/>durable matching workflow]
    end

    RA --> GW
    DA -->|websocket pings| LS
    GW --> RS
    GW --> MS
    RS --> PG
    RS -->|RideRequested| KAFKA
    LS -->|GEOADD| REDIS
    KAFKA --> MS
    MS -->|GEOSEARCH| REDIS
    MS -->|lock driverId| REDIS
    MS --> WF
    MS --> NS
    NS -.push offer.-> DA

    style REDIS fill:#EAF5FD
    style PG fill:#EAF5FD
    style KAFKA fill:#FFF6C9
    style WF fill:#EDE8FA
    style MS fill:#DDF3EC
```

**Write path (location ping):** driver app opens a websocket to Location Service; every 4 seconds (adaptive) it posts lat/lng; Location Service writes to Redis using `GEOADD` keyed by region.

**Read path (match):** rider posts `POST /rides`; Ride Service creates the row, emits a `RideRequested` event to Kafka. Match Service consumes, runs `GEOSEARCH` around pickup, picks the best candidate, acquires a Redis distributed lock on that `driverId` with a 10s TTL, and pushes the offer through Notification Service. On ACCEPT, lock is released, Ride row transitions to `ACCEPTED`. On timeout, workflow moves to the next candidate.

---

## 🔬 Deep Dives

### 1. Driver Location Ingestion at Scale

The naive "write every ping into Postgres with a B-tree on (lat, lng)" fails on two fronts: write amplification kills the database, and B-trees cannot efficiently answer "drivers within 3 km of this point."

**Geohashing in Redis** wins here. `GEOADD` encodes lat/lng into a 52-bit integer (a geohash variant) and stores it in a sorted set. `GEOSEARCH ... BYRADIUS` runs in near-constant time against a bounded cell. Losing a few seconds of Redis state is acceptable because drivers re-ping within 4s; AOF + Sentinel covers the rest.

**Adaptive ping rate — the battery tradeoff:** The client decides how often to ping based on motion state. Stationary drivers drop to 30s; fast-moving drivers on a highway stay at 2-4s. The 4-second default is an empirical sweet spot: 1-second pings are more accurate but drain phone batteries by 30-40% per hour of driving, making drivers avoid the app. 30-second pings are too stale for ETA accuracy. Location Service can also coalesce writes in a short window per driver before flushing to Redis, cutting raw write volume by 3-5x in dense cities.

**Handling GPS loss mid-trip:** A driver enters a tunnel — GPS blacks out for 2 minutes. If the system cancels trips on GPS loss, drivers lose income constantly in cities. The correct behavior: mark driver as "location unknown" after 30 seconds without an update, continue the trip, and resume tracking when GPS returns. The rider app shows "driver location temporarily unavailable." Only escalate to trip cancellation after an extended blackout (e.g., 15 minutes) combined with no driver activity signals at all.

**Fire-and-forget writes:** Location updates are sent as lightweight UDP-like writes. If one update is dropped, the next arrives within 4 seconds. Use the last known position for ETA calculations and interpolate the car icon position on the map between updates to give riders a smooth visual experience.

### 2. Matching Algorithm and Proximity Search

Matching is more than "nearest." A good score blends distance, driver ETA (accounting for one-way streets and traffic), driver acceptance rate, and current demand. The "phantom car" problem is critical here: a driver appearing 0.3 miles away on a straight-line map may require 1.5 miles of actual driving due to one-way streets and no-U-turn zones — showing "2 minutes away" destroys user trust. ETAs must use road-graph routing, not Euclidean distance.

The full matching pipeline:

1. `GEOSEARCH` returns the N closest drivers inside, say, a 3 km radius.
2. Filter by `status = available` and matching vehicle class.
3. Score by estimated time-to-pickup computed on the road network, not straight-line distance.
4. Offer the top candidate; on decline or timeout, move to the next.
5. Update ETA every 30 seconds as the driver's actual position and live traffic conditions change.

```mermaid
sequenceDiagram
    participant R as Rider App
    participant RS as Ride Service
    participant K as Kafka
    participant MS as Match Service
    participant GEO as Redis Geo Index
    participant D as Driver App

    R->>RS: POST /rides { fareId }
    RS->>RS: create Ride row (MATCHING)
    RS->>K: emit RideRequested
    K->>MS: consume event
    MS->>GEO: GEOSEARCH pickup, 3km
    GEO-->>MS: N nearest drivers
    MS->>MS: filter available + score by road-graph ETA
    MS->>GEO: SET NX PX 10000 lock:driverId
    MS->>D: offer ride (via Notification)
    alt Driver accepts within 10s
        D->>RS: PATCH /rides ACCEPT
        RS->>RS: CAS OFFERED → ACCEPTED
        RS-->>R: driver assigned
    else Decline or 10s timeout
        GEO-->>MS: lock TTL expires
        MS->>MS: offer next candidate
    end
```

The geospatial index must handle cell-boundary riders correctly. Scatter-gather across neighboring cells prevents riders at the edge of a cell from missing a driver 200m away in the adjacent cell.

**Dispatch must be single-writer per cell:** Without coordination, two Match Service instances could simultaneously read the same available drivers and assign both to the same rider. The invariant is enforced by sharding the dispatch service by geohash cell so exactly one instance owns each cell's write authority, or by acquiring a Redis distributed lock per `riderId` before any assignment transaction. Any given rider's assignment must be processed by exactly one writer.

**Shard by region, not by user:** Sharding dispatch by `userId` distributes users evenly but puts New York and Tokyo drivers in the same shard — they can never be matched (geographic nonsense). Shard by city or metropolitan region: every request and driver in New York routes to the New York dispatch shard. Cross-region trips (airport to a neighboring city) are handled by a special inter-region coordinator, not the normal dispatch path.

### 3. Geospatial Index Choice

Candidates in rough order of sophistication:

- **PostGIS (Postgres):** Excellent SQL ergonomics, R-tree (GiST) indexes. Great at low scale. Struggles under 2M+ write/sec on hot cells.
- **Redis geohash (GEOADD / GEOSEARCH):** In-memory, simple, city-shardable. The sweet spot for most ride-hailing workloads.
- **Google S2 / Uber H3:** Hierarchical cell coverings. H3 uses hexagons, which have a critical property squares lack: every neighbor cell center is equidistant from the center cell. Square grids have two distances (edge-adjacent = 1 unit, diagonal = 1.41 units), causing inconsistency in proximity calculations. H3's hierarchical structure also allows multi-resolution queries — find drivers at resolution 9 (~174m cells), zoom out to resolution 7 (~5.1km) if none found. This variable-resolution search replaces multiple fixed-radius queries. Used by Uber in production for surge pricing cells and fleet balancing.
- **Quadtree:** Textbook answer; fine pedagogically but rarely chosen over H3/S2 in practice.

Answer in the interview: start with PostGIS, justify moving to Redis geohash at scale, and reference H3 for the globally sharded version with variable-resolution fallback.

### 4. Ride State Machine and Strong Consistency

```mermaid
stateDiagram-v2
    [*] --> REQUESTED
    REQUESTED --> MATCHING
    MATCHING --> OFFERED
    OFFERED --> ACCEPTED: driver accepts
    OFFERED --> EXPIRED: no accept in window
    ACCEPTED --> EN_ROUTE: heading to rider
    EN_ROUTE --> IN_TRIP: rider picked up
    IN_TRIP --> COMPLETED
    ACCEPTED --> CANCELLED
    EN_ROUTE --> CANCELLED
    COMPLETED --> [*]
    EXPIRED --> MATCHING: re-queue to next driver
```

More granularly, the driver-facing states are `requested → driver_assigned → en_route_to_rider → rider_picked_up → en_route_to_destination → completed | cancelled`.

Every transition is a conditional update in Postgres: `UPDATE rides SET status = 'ACCEPTED' WHERE rideId = ? AND status = 'OFFERED'`. If zero rows change, the transition lost a race and the caller sees the current state. This gives linearizability on the ride document itself.

**Idempotency is mandatory:** Network retries can send the same transition twice. The state machine must be idempotent: applying the same transition twice from the same state must be a no-op, not an error. Use compare-and-swap (`UPDATE trips SET state='en_route' WHERE id=? AND state='driver_assigned'`) to enforce valid transitions atomically. A duplicate transition that hits the wrong source state should return the current state, not a 500.

> ⚠️ **Single-driver exclusivity is the core correctness invariant.** Two matchers must never offer the same driver at once. Postgres CAS gives linearizability on the *ride* row; a Redis lock on `driverId` gives the dispatch mutex on the *driver*. You need both — they guard different objects.

Driver exclusivity is enforced separately by a **Redis distributed lock keyed on `driverId` with a 10s TTL**. Match Service must acquire the lock before sending an offer; the lock auto-expires if the service crashes mid-dispatch. No two matchers can ever offer the same driver simultaneously. Postgres is the system of record; Redis is the dispatch mutex.

### 5. Driver Disconnections and Timeouts

Two failure modes matter:

- **Driver accepts but goes offline:** rider sees a phantom trip. Ride Service has a watchdog that expects the driver's location to keep ticking post-accept. If pings stop for 30 seconds, the driver is marked "location unknown." If blackout exceeds 15 minutes with no activity, the ride is auto-cancelled and re-queued. Short tunnels and LTE drops must not cancel active trips — only sustained, prolonged silence warrants escalation.
- **Driver never responds to an offer:** handled by the lock TTL plus the matching workflow. Encode the full "offer A, wait 10s, offer B, wait 10s, ..." loop as a **Temporal (or AWS Step Functions) workflow** so it survives Match Service crashes. Without durable execution, a pod restart mid-dispatch silently drops the request. The workflow also handles the case where the rider cancels while an offer is in-flight — the workflow must check for cancellation before issuing each successive offer.

### 6. Peak-Demand Surge Handling

Event lets out: 100k ride requests hit the same cell in 60 seconds. Defenses:

- **Kafka in front of Match Service** absorbs the burst; consumers scale horizontally on lag.
- **Partition by geohash prefix** so a single city's surge does not starve other cities' consumers.
- **Expand search radius progressively** (3 km → 5 km → 8 km) as queue depth on that cell grows, rather than holding riders hostage waiting for a perfectly local driver.
- **Surge pricing as an admission control signal, not just revenue:** When demand exceeds supply in a region, surge pricing raises prices. The dual effect: (1) some demand-insensitive riders get served faster; (2) some price-sensitive riders voluntarily defer, reducing queue depth. From a systems perspective, surge pricing is a feedback loop that adjusts input rate (ride requests) to match processing capacity (available drivers). Without it, the queue grows unboundedly during peak events. Treating surge as purely a revenue feature misses this architectural role.
- **Hot-cell autoscaling:** Kafka partitions per H3 prefix let the orchestrator spin up extra Match Service pods specifically for the surging cell, without over-provisioning the whole city.

### 7. Data Retention and Privacy

Trip data (route, fare, timestamps) can be retained for years for billing and dispute resolution. Precise driver location history is personally identifiable information (PII) and falls under GDPR/CCPA with short retention requirements — often 30 days. The systems storing these must be separate, with different retention policies, access controls, and deletion workflows. This is a compliance requirement, not a product choice: failing it results in regulatory fines. The location ingest pipeline must be designed from the start with retention TTLs and data-class tagging so compliance tooling can act on it without requiring a rewrite later.

---

## 📈 Scaling Journey: 0 → Infinity

This section is my own framing for how a ride-hailing backend concretely evolves. Each stage shows what you build, what you deliberately skip, and the failure that forces the next step.

```mermaid
graph LR
    S1["Stage 1<br/>0–100 users<br/>Monolith + PostGIS<br/>sync SQL match"]
    S2["Stage 2<br/>100–1K<br/>Location Svc + Redis<br/>websockets + lock"]
    S3["Stage 3<br/>1K–100K<br/>City-sharded Redis + H3<br/>Kafka + Temporal"]
    S4["Stage 4<br/>100K–10M<br/>Sharded Postgres<br/>hot-cell autoscale"]
    S5["Stage 5<br/>10M+<br/>Regional cells<br/>global control plane"]

    S1 -->|"PG write CPU saturates"| S2
    S2 -->|"2nd city: cross-region nonsense"| S3
    S3 -->|"single primary chokes @10M/day"| S4
    S4 -->|"data residency + global events"| S5

    style S1 fill:#FCE5EA
    style S3 fill:#FFF6C9
    style S5 fill:#DDF3EC
```

### Stage 1: 0-100 Users (One city MVP)

**Goal:** Prove a rider can hail a car in a single city at all. Two engineers, one week.

**Architecture:**
- Monolithic Rails/Node app behind a single load balancer.
- One Postgres instance with PostGIS for both Rider/Driver/Ride rows and the driver location table.
- Drivers ping `POST /location` every 5s over plain HTTPS.
- Matching is a synchronous SQL query: `ST_DWithin(pickup, driver.location, 3000)` ordered by distance, pick the first available driver, row-lock them with `SELECT ... FOR UPDATE`.
- Push notifications via APNs/FCM directly from the web process.

**What you skip:**
- No Redis. No Kafka. No workflow engine.
- No websockets; HTTPS posts are fine at this volume.
- No sharding, no replicas, no multi-region.

**Failure mode that pushes to next stage:** Postgres write CPU saturates once concurrent drivers cross ~1,000 because the location table is rewritten constantly. Lock contention on `SELECT FOR UPDATE` starts adding seconds of latency to dispatch during small local surges.

### Stage 2: 100-1,000 Users

**Goal:** Stop hammering Postgres with location writes and stop blocking the request path on match.

**Architecture:**
- Split out a **Location Service** that writes driver positions to **Redis** using `GEOADD`. Postgres no longer sees ping traffic.
- Upgrade driver app to a persistent **websocket** to Location Service (one long-lived connection per driver instead of HTTPS setup cost every 5s).
- Introduce **adaptive ping intervals** on the client: 2-4s while moving, 15-30s while parked.
- Match Service still runs synchronously but now queries Redis `GEOSEARCH` instead of PostGIS.
- Dispatch exclusivity moves off `SELECT FOR UPDATE` onto a **Redis `SET NX PX 10000`** lock keyed on `driverId`.

**What you skip:**
- Still one Postgres primary. Still one Redis. Still one region.
- No Kafka yet; the match path is request-response.
- No durable workflow; a service crash mid-offer still drops the request, but the 10s lock TTL keeps the driver from being stuck.

**Failure mode that pushes to next stage:** Launching in a second city forces a choice. Do you put LA and NYC drivers in the same Redis sorted set? The `GEOSEARCH` runtime starts scaling with total fleet size, not local fleet size. Also, a 30-second Redis outage now drops thousands of pings and a Match Service pod crash during peak loses ride requests silently.

### Stage 3: 1K-100K Users (Multi-city)

**Goal:** Treat each city as an isolated unit. Make dispatch crash-safe.

**Architecture:**
- **City-sharded Redis:** one Redis per city (or per region). Client app includes city in its login session so the gateway routes pings to the right shard.
- **Geospatial index becomes H3 cells**, not raw geohashes. Each driver is tagged with their H3 cell at resolution ~9 (~174m edge); matching scans the pickup cell plus its six neighbors. H3's hexagonal grid ensures all six neighbors are equidistant, making the neighbor scan uniform and consistent.
- **Kafka in front of Match Service.** `POST /rides` enqueues a `RideRequested` event partitioned by H3 prefix. Match Service consumers scale horizontally per partition. Consumer lag becomes the autoscaling signal.
- **Temporal workflow** owns the "offer driver A -> wait 10s -> offer driver B -> ..." loop. Survives pod restarts. Retries are free and safe.
- Postgres gets **read replicas** for rider history and driver profile reads. Writes still go to a single primary per region.

**What you skip:**
- No global dispatch yet; a rider in Tokyo cannot match a driver in Seoul (and shouldn't).
- No edge/PoP deployment; API Gateway is regional.

**Failure mode that pushes to next stage:** A single Postgres primary per region chokes at roughly 10M rides/day. Event-driven peaks (NYE, stadium events) produce 100k requests in one H3 cell in under a minute, overwhelming the consumers bound to that partition. One country's outage takes out an entire region's riders.

### Stage 4: 100K-10M Users

**Goal:** Remove the single-primary bottleneck and isolate blast radius to a single city.

**Architecture:**
- **Ride storage sharded by `rideId` hash** across many Postgres shards (Citus / Vitess / managed equivalent). Per-region routing stays the same; sharding is inside the region.
- **Location writes sharded by H3 parent cell**, not by driver. This keeps dense cells on dedicated Redis nodes and spreads load naturally.
- **Hot-cell autoscaling for consumers:** Kafka partitions per H3 prefix let the orchestrator spin up extra Match Service pods specifically for the cell that is surging, without over-provisioning the whole city.
- **Progressive radius expansion** in the matching workflow: if the queue backs up on a cell, the search radius widens from 3km to 8km automatically.
- **Per-city isolation:** a Tokyo Redis cluster failure cannot take out Seoul. Each city has its own Kafka, its own Match Service pool, its own geo index.
- **Push notifications** move behind a dedicated Notification Service with provider-specific retry logic for APNs / FCM.

**What you skip:**
- No active-active across continents. A city still belongs to exactly one region.
- No cross-region driver reuse (e.g., someone crossing a national border mid-trip is a rare edge case treated as two trips).

**Failure mode that pushes to next stage:** Global events (a new country launch, cross-border trips, consistent low latency for travelers) expose the single-region-per-city assumption. Redis AOF replication lag during regional incidents causes enough data loss to be noticeable. Regulatory pressure demands strict data residency per country.

### Stage 5: 10M+ Users (Global)

**Goal:** Global platform with regional isolation, data residency, and sub-second dispatch latency worldwide.

**Architecture:**
- **Regional cells as the unit of deployment.** Each cell is a fully self-contained stack: gateway, services, Redis H3 index, Postgres shards, Kafka, Temporal. Cells are pinned to legal regions for residency.
- **Global control plane** handles rider identity, payment methods, cross-region handoff for rare long-distance trips, and fraud. The control plane is globally replicated with eventual consistency; the dispatch plane stays strongly consistent inside a cell.
- **H3 hierarchical cells at multiple resolutions** power surge pricing (coarse cells, res 6-7) separately from dispatch (fine cells, res 9).
- **Edge PoP termination** for websockets cuts tail latency on driver pings; PoPs forward to the home cell over a backbone.
- **Chaos engineering and per-cell evacuation drills** are routine; losing any one cell degrades a city, not the planet.
- **Dynamic pricing, batching (Pool), and matching become an ML pipeline** that reads from the same Redis/H3 substrate, but feature generation and model serving are their own subsystem.

**What you skip (intentionally, forever):** A single global database. There is no operational reason to join a Tokyo ride against a New York ride in the hot path, and every attempt to build one becomes the bottleneck.

---

## 💡 Insider Tips and Tricks

### H3 Hexagonal Grid: Why Hexagons Beat Squares for Proximity
Uber's H3 library uses a hierarchical hexagonal grid. Hexagons have a critical property squares lack: every neighbor cell center is equidistant from the center cell. Square grids have two distances (edge-adjacent = 1 unit, diagonal = 1.41 units), which causes inconsistency in proximity calculations. H3's hierarchical structure also allows multi-resolution queries — find drivers at resolution 9 (~174m cells), zoom out to resolution 7 (~5.1km) if none found. This variable-resolution search replaces multiple fixed-radius queries.

### Driver Location Updates Every 4 Seconds — The Tradeoff Is Battery vs Accuracy
Updating driver GPS every 1 second gives high accuracy but drains phone battery by 30-40% per hour of driving — drivers would avoid the app. Every 30 seconds is too stale for ETAs. 4 seconds is the empirical sweet spot. The location update is a lightweight UDP-like write (fire-and-forget): if one update is lost, the next one arrives 4 seconds later. Use the last known position for ETA calculations; show the "fuzzy" car position on the map with interpolation between updates.

### The Dispatch Service Must Be Single-Writer per Cell
Assigning two drivers to the same rider is catastrophic. Without coordination, two dispatch service instances could simultaneously read the same available drivers and assign both to the same rider. Solution: the dispatch service is sharded by `geohash cell` with exactly one instance owning each cell's write authority. Alternatively, use Redis with a distributed lock per `(riderId)` for the assignment transaction. The invariant: any given rider's assignment must be processed by exactly one writer.

### Surge Pricing Is an Admission Control Signal, Not Just Revenue
When demand exceeds supply in a region, surge pricing raises prices. The intended effect is dual: (1) some demand-insensitive riders get served faster; (2) some price-sensitive riders voluntarily defer, reducing queue depth. From a systems perspective, surge pricing is a feedback loop that adjusts input rate (ride requests) to match processing capacity (available drivers). Without it, the queue grows unboundedly during peak events. Treating surge as purely a revenue feature misses this architectural role.

### Trip State Machine: Every Transition Must Be Idempotent
The trip states: `requested → driver_assigned → en_route_to_rider → rider_picked_up → en_route_to_destination → completed | cancelled`. Each transition is triggered by a driver action (accept, arrive, start, end). Network retries can send the same transition twice. The state machine must be idempotent: applying the same transition twice from the same state should be a no-op, not an error. Store the current state in the DB; use compare-and-swap (`UPDATE trips SET state='en_route' WHERE id=? AND state='driver_assigned'`) to enforce valid transitions.

### GPS Loss Mid-Trip Must Not Cancel the Trip
A driver enters a tunnel (GPS blackout for 2 minutes). If the system cancels trips on GPS loss, drivers would lose income constantly in cities. The correct behavior: mark driver as "location unknown" after 30 seconds without update, continue the trip, resume tracking when GPS returns. The rider app shows "driver location temporarily unavailable." Only escalate to trip cancellation after an extended blackout (e.g., 15 minutes) combined with no driver activity.

### Driver Location Data Has Stricter Retention Limits Than Trip Data
Trip data (route, fare, timestamps) can be retained for years for billing and dispute resolution. Precise driver location history is personally identifiable information (PII) and falls under GDPR/CCPA with short retention requirements (often 30 days). The systems for storing these must be separate, with different retention policies and access controls. This is a compliance requirement, not a product choice — failing it results in regulatory fines.

### The "Phantom Car" Problem: Map Position vs Actual Reachability
A driver appears to be 0.3 miles from a rider on the map, but the actual route (one-way streets, no U-turn zones) requires 1.5 miles of driving — 8 minutes, not 2. Showing "2 minutes away" based on straight-line distance is wrong and destroys user trust. ETAs must use road-graph routing (time on road network), not Euclidean distance. Update ETA every 30 seconds as the driver's position and traffic conditions change.

### Shard Dispatch by City/Region, Not by User
A single dispatch service for all 8 billion people on Earth is impractical. Sharding by userId distributes users but puts New York and Tokyo drivers in the same shard — they can never be matched (geographic nonsense). Shard by city or metropolitan region: every request and driver in New York routes to the New York dispatch shard. Cross-region trips (airport to neighboring city) are handled by a special inter-region coordinator, not the normal dispatch path.

---

## 🎓 Expected Depth by Level

| Level | Breadth vs Depth | What you must nail | What is bonus |
|---|---|---|---|
| **Mid (E4)** | 80 / 20 | Clean entities and APIs. A working high-level design with one DB and a separate geo index. Recognize that plain Postgres will not scale location writes. At least a "good" answer to driver exclusivity (DB status column + timeout). | Naming a specific geospatial tech (PostGIS, Redis geo). |
| **Senior (E5)** | 60 / 40 | Move fast through the basics. Deep-dive two of: Redis geohash vs PostGIS vs H3, the distributed-lock dispatch pattern, the Kafka + Temporal durable workflow for offer timeouts. Articulate trade-offs out loud (durability vs latency, strong vs eventual consistency). Proactively spot the 2M/sec write problem and propose adaptive pings + batching. | Progressive radius expansion, city-level sharding. |
| **Staff+ (L7+)** | 40 / 60 | Drive the conversation. Three or more deep dives with original angles: H3 hex adjacency properties, hot-cell partition autoscaling, surge zone ML feedback loop, data-residency-driven cell architecture, failure modes at the driver-app side (flaky LTE, background throttling). Show calibrated opinions from real experience. The interviewer should leave having learned something. | Cross-region handoff, chaos/evacuation strategy, observability for match latency SLOs. |

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: The Building Blocks

<details>
<summary><strong>Q1 · Mid</strong> · How does Redis store a driver's position so that a sorted set can answer "who is within 3 km"?</summary>

`GEOADD` interleaves the bits of latitude and longitude into a 52-bit **geohash** and stores it as the driver's score in a sorted set. Points close together mostly get close scores, so an area of the map becomes a range of scores. A radius search works out the cell under the point plus its 8 neighbors, reads those score ranges, and drops anything outside the circle. Example: driver `d42` pings and `GEOADD` overwrites its score, then `GEOSEARCH ... BYRADIUS 3 km` around the pickup reads nine small ranges instead of the whole fleet. A hexagonal grid such as H3 replaces the 8 square neighbors with 6 that are all the same distance away.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What does <code>SET lock:driverId token NX PX 10000</code> do, and why must releasing the lock check the token?</summary>

`NX` sets the key only if it does not exist, so only one matcher can take the lock. `PX 10000` makes it expire after 10 seconds, so a crashed matcher cannot hold the driver forever. The value is a random token unique to the holder. Release with a script that deletes the key only if it still holds your token. A plain `DEL` is unsafe: if matcher A stalls past the TTL and matcher B takes the lock, A's late `DEL` would remove B's lock and let a third matcher in.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · The matcher offers a driver, then crashes before committing the Kafka offset. What happens to that ride request, and what must the code do about it?</summary>

The request is delivered again. A consumer that processes first and saves its position second gets **at-least-once** delivery: nothing is lost, but a crash between the two steps replays the message. The new matcher may offer the ride a second time, possibly to another driver. So matching must be **idempotent** on `rideId`: check the ride's current state first, and make every transition a conditional update, so a replay of work already done changes nothing.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · How does Temporal bring a workflow back after its worker crashes, and why must workflow code be deterministic?</summary>

Temporal records each step of a workflow, such as an activity scheduled or completed and a timer started or fired, in an **Event History**. When a worker dies, another worker runs the workflow code again and **replays** it against that history: steps already recorded are not run again, their results are read back, and the code reaches the point where it stopped. Replay only works if the code makes the same calls in the same order every time, so workflow code must be **deterministic**. Network calls, database writes and other side effects go in **activities**, which run outside replay and are retried. Example: sending the offer push to a driver is an activity, and the 10 second wait is a persisted Temporal timer, not a `sleep` in the process.

</details>

### 🎯 Requirements and Estimates

<details>
<summary><strong>Q5 · Mid</strong> · Estimate the location write load for a ride-hailing system.</summary>

About 10M active drivers pinging every 4 seconds gives roughly 2.5M location writes per second on the hot path. Peak local density can reach 100K ride requests per city cell during an event. The match SLO is under 1 minute end to end with a driver accept window of about 10 seconds. These numbers drive the choice of an in-memory geo index and Kafka in front of matching.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · What is the core correctness invariant, and what is explicitly out of scope?</summary>

A driver can hold at most one active ride, so there is no double-booking even under racing requests. Scope out ratings, scheduled rides, ride categories, driver onboarding and payouts, plus multi-region failover and observability. In scope are fare estimate with ETA, request and match, driver accept or decline within a window, and trip tracking through pickup, en route and completion.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · Why is the driver location sent over a persistent WebSocket, and is it okay to lose some updates?</summary>

A persistent connection avoids the overhead of 2.5M HTTPS posts per second. Losing an update is fine because the next one arrives within about 4 seconds, so the system uses the last known position for ETAs and interpolates the car icon between updates. The client also adapts its ping rate: stationary drivers drop to 30 seconds while fast-moving ones stay at 2 to 4 seconds, because 1-second pings drain 30 to 40 percent of battery per hour of driving.

</details>

### 📍 Geo Index and Matching

<details>
<summary><strong>Q8 · Senior</strong> · Why not store driver locations in Postgres with a B-tree on (lat, lng)?</summary>

Write amplification from millions of pings kills the database, and a B-tree cannot efficiently answer "drivers within 3 km of this point". Redis `GEOADD` stores locations in a sorted set (a 52-bit geohash) and `GEOSEARCH ... BYRADIUS` costs O(N + log M), where N is the number of drivers in the searched box, so it depends on local density rather than fleet size. Losing a few seconds of Redis state is acceptable because drivers re-ping within 4 seconds, with AOF and Sentinel as backup. PostGIS with GiST R-tree indexes is great at low scale but struggles at 2M+ writes per second on hot cells.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Compare PostGIS, Redis geohash, H3 or S2, and a quadtree. Which do you recommend?</summary>

Start with PostGIS for ergonomics, move to Redis geohash at scale because it is in-memory, simple and city-shardable, and mention H3 for the globally sharded version. H3 hexagons have equidistant neighbors, while square grids have two distances (1 and 1.41 units) that skew proximity math. Its hierarchy allows variable-resolution search, for example resolution 9 (average edge about 200 m, area about 0.1 km²) falling back to resolution 7 (average edge about 1.4 km, area about 5.2 km²). Uber built H3 for its own data science needs, such as surge cells and fleet balancing. A quadtree is the textbook answer but rarely chosen in practice.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Walk me through the matching pipeline. Why not just pick the nearest driver?</summary>

`GEOSEARCH` returns the N closest drivers within about 3 km, filter by `available` and vehicle class, score by road-graph time-to-pickup, offer the top candidate and move on if they decline or time out, and refresh ETA every 30 seconds. Straight-line distance causes the "phantom car" problem: a car 0.3 miles away may need 1.5 miles of driving because of one-way streets, and showing "2 minutes" destroys trust. A good score also blends acceptance rate and current demand. Search neighboring cells too, so a driver 200 m away across a cell boundary is not missed.

</details>

### 🔒 Dispatch Consistency

<details>
<summary><strong>Q11 · Senior</strong> · Two match workers read the same available driver. How do you stop a double offer?</summary>

Use two mechanisms that guard different objects. A Redis lock on `driverId` (`SET NX PX 10000`, 10 second TTL) is the dispatch mutex on the driver, and it auto-expires if the matcher crashes. Postgres compare-and-swap, `UPDATE rides SET status='ACCEPTED' WHERE rideId=? AND status='OFFERED'`, gives linearizability on the ride row. You need both, because the lock does not protect the ride and the ride row does not protect the driver. Postgres is the system of record and Redis is only the mutex.

</details>

<details>
<summary><strong>Q12 · Staff</strong> · Is the Redis lock on <code>driverId</code> enough to guarantee a driver is never double-booked?</summary>

No. A lock with a TTL can expire while its holder is still working, for example during a long GC pause, and a Redis failover can lose a lock that was never copied to the replica. Either way a second matcher can lock the same driver. A driver who taps accept late can also land after the lock is gone. So put the final guard where the data lives: in the same Postgres transaction as the ride's compare-and-swap, move the driver row from `available` to `on_trip` only if it is still `available`. The general form is a **fencing token**: a number that rises with each lock grant, which the store checks so a stale holder's write is rejected. Redis's own lock guide tells you to use fencing tokens when correctness matters.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · How do you keep a retried "accept" or state transition safe?</summary>

Make every transition a conditional update on the expected source state, and make duplicates a no-op. If zero rows change, the caller reads the current state and returns it instead of a 500. The same idempotency idea applies to `POST /rides`, which carries an idempotency key header to guard retries.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · How do you shard dispatch, and why not by user ID?</summary>

Shard by city or metro region, with one dispatch writer owning each cell (or a per-rider lock before assignment), so any rider's assignment is processed by exactly one writer. Sharding by `userId` balances users but puts New York and Tokyo drivers in one shard where they can never be matched. Cross-region trips such as airport to a neighboring city go through a special inter-region coordinator, not the normal dispatch path.

</details>

### ⏱ Failures and Surges

<details>
<summary><strong>Q15 · Staff</strong> · The match service crashes in the middle of an offer loop. How do you avoid dropping the rider's request?</summary>

Encode the loop "offer A, wait 10 seconds, offer B, wait 10 seconds" as a durable workflow in Temporal (or AWS Step Functions) so a pod restart resumes it, since otherwise the request silently disappears. The workflow must also check for a rider cancellation before each new offer. The driver lock TTL already guarantees a crashed matcher does not leave a driver locked forever.

</details>

<details>
<summary><strong>Q16 · Mid</strong> · A driver goes through a tunnel and GPS drops for 2 minutes. What should happen to the trip?</summary>

Do not cancel. After 30 seconds without an update, mark the driver "location unknown", keep the trip alive and show the rider "driver location temporarily unavailable". Escalate to auto-cancel and re-queue only after an extended blackout (for example 15 minutes) with no other driver activity. Cancelling on short GPS loss would cost drivers income constantly in cities.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · A concert lets out and 100K requests hit one cell in 60 seconds. How does the system cope?</summary>

Put Kafka in front of the Match Service and partition by geohash prefix so one city's surge does not starve others, scaling consumers on lag. Expand the search radius progressively (3 km, 5 km, 8 km) as queue depth grows, and autoscale pods for the hot cell only. Treat surge pricing as an admission-control feedback loop: higher prices make price-sensitive riders defer, which keeps the queue from growing without bound. It is not just a revenue feature.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · What data-retention issue appears with location history, and how do you design for it?</summary>

Trip data (route, fare, timestamps) may be kept for years for billing and disputes, but precise driver location history is personal data. GDPR's **storage limitation** principle says personal data may be kept no longer than its purpose needs. It sets no fixed number of days, so the company picks and documents a short window, often around 30 days. Keep the two in separate systems with different retention, access controls and deletion workflows, and build TTLs and data-class tags into the ingest pipeline from day one so compliance tooling does not require a rewrite later.

</details>

### 📖 Sources

- Redis, [GEOADD](https://redis.io/docs/latest/commands/geoadd/), [GEOSEARCH](https://redis.io/docs/latest/commands/geosearch/) and [Distributed locks with Redis](https://redis.io/docs/latest/develop/clients/patterns/distributed-locks/). The 52-bit geohash score, the 1+8 cell radius search and its O(N+log(M)) cost, `SET NX PX` with a token-checked release, and the advice to use fencing tokens.
- Martin Kleppmann, [How to do distributed locking](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html). Why a lease can expire under a paused holder, and how fencing tokens make the store reject stale writes.
- H3, [Aggregation](https://h3geo.org/docs/highlights/aggregation/) and [Tables of cell statistics across resolutions](https://h3geo.org/docs/core-library/restable/). Why hexagon neighbors are equidistant, and average cell edge length and area per resolution.
- Temporal, [What is Temporal?](https://docs.temporal.io/temporal), [Workflow Definition](https://docs.temporal.io/workflow-definition) and [Timers and Start Delays](https://docs.temporal.io/workflow-execution/timers-delays). Durable execution through Event History replay, the determinism rule and activities, and persisted timers.
- GDPR, [Article 5: Principles relating to processing of personal data](https://gdpr-info.eu/art-5-gdpr/). The storage limitation principle.

---

## 📚 Related Concepts

- [Sharding](../CoreConcepts/Sharding.md) — city/region sharding of the dispatch plane and Postgres ride storage.
- [Consistent Hashing](../CoreConcepts/ConsistentHashing.md) — distributing location writes and cells across nodes.
- [Redis](../CoreConcepts/Redis.md) — the geo index (`GEOADD`/`GEOSEARCH`) and the `SET NX PX` dispatch lock.
- [Networking](../CoreConcepts/Networking.md) — websockets for driver pings vs HTTPS, SSE for rider tracking.
- [Proximity Search](../SystemDesign/DeepDives/ProximitySearch.md) — geospatial index choices (geohash, quadtree, H3/S2) in depth.
- [Kafka](../SystemDesign/DeepDives/Kafka.md) — absorbing demand bursts and partitioning by H3 prefix.
- [Uber (HelloInterview breakdown)](../SystemDesign/ProblemBreakdowns/Uber.md) — the source breakdown this doc expands on.
