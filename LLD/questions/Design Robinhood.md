# 📈 Design Robinhood

> **Pattern**: Trading / Real-time Prices
> **Difficulty**: Hard

> **Summary**: Robinhood is a retail brokerage that runs two very different data paths at once. The **price feed** is a read-heavy firehose: exchange trade events must fan out over WebSocket to millions of phones under ~200 ms p95. **Order management** is write-heavy and strongly consistent: money is real, so orders need idempotency, cash/share holds, and a durable audit trail. Keeping these two paths separate is the central architectural choice. The hardest moment is the 9:30 AM market-open spike, when volume jumps 10–50x and the system must absorb the flood without dropping an order or quoting a stale price.

---

## 📋 Table of Contents

1. [Understanding the Problem](#-understanding-the-problem)
   - [Functional Requirements](#functional-requirements)
   - [Non-Functional Requirements](#non-functional-requirements)
2. [Layman's Explanation](#-laymans-explanation)
3. [Core Entities](#-core-entities)
4. [API Design](#-api-design)
5. [High-Level Design](#-high-level-design)
6. [Deep Dives](#-deep-dives)
   1. [Order Routing to the Exchange](#1-order-routing-to-the-exchange)
   2. [Real-Time Price Feed Fanout](#2-real-time-price-feed-fanout)
   3. [Consistency of Balances and Positions](#3-consistency-of-balances-and-positions)
   4. [Market-Open Bursts and Load Shedding](#4-market-open-bursts-and-load-shedding)
7. [Scaling Journey: 0 to Infinity](#-scaling-journey-0-to-infinity)
   - [Stage 1: 0 to 100 Users (MVP)](#stage-1-0-to-100-users-mvp)
   - [Stage 2: 100 to 1,000 Users](#stage-2-100-to-1000-users)
   - [Stage 3: 1K to 100K Users](#stage-3-1k-to-100k-users)
   - [Stage 4: 100K to 10M Users](#stage-4-100k-to-10m-users)
   - [Stage 5: 10M+ Users](#stage-5-10m-users)
8. [Insider Tips and Tricks](#-insider-tips-and-tricks)
9. [Expected Depth by Level](#-expected-depth-by-level)
10. [Related Concepts](#-related-concepts)

---

## 🎯 Understanding the Problem

Robinhood is a retail brokerage app: users watch prices tick in real time and submit market or limit orders that are ultimately filled at an external exchange (NYSE, Nasdaq, or a market maker). The design is hard for two reasons: (1) price data is a firehose that must be fanned out with sub-second latency to millions of phones, and (2) orders touch money, so we need strong consistency and idempotency even when the system is under market-open stress. Critically, we are not building the exchange; we are the broker that holds user accounts, routes orders, and displays state.

### Functional Requirements

**Core**
- Users can view live prices for stocks they follow, updated as trades happen on the exchange.
- Users can place orders: both market orders (fill at best available price) and limit orders (fill only at or better than a target price).
- Users can cancel open orders before they are filled.
- Users can see the status of their orders (pending, partially filled, filled, canceled, rejected) and their resulting positions.

**Out of scope (below the line)**
- Trading outside regular market hours (pre/post-market).
- Options, ETFs, mutual funds, and cryptocurrency.
- Full order-book depth visibility (Level 2 data).
- Margin, short selling, and complex derivatives.
- Tax lots, wash-sale tracking, and regulatory reporting beyond core trade records.

### Non-Functional Requirements

**Core**
- Price fanout latency from exchange trade event to client UI under ~200 ms at the p95.
- Strong consistency on balances and positions: a user must never spend the same cash twice or sell shares they do not own.
- High availability during market hours (9:30 AM to 4:00 PM ET); the cost of an outage is direct dollar loss and regulatory exposure.
- Durability of every order and fill event; audit trail must survive any single-node failure.
- Elastic capacity for the market-open spike, when order volume can be 10x a normal minute.
- Idempotent order submission so retries from a flaky mobile network never double-place an order.

**Out of scope**
- Ultra-low-latency HFT-grade order routing (microseconds). Robinhood is retail; milliseconds are fine.
- Multi-region active-active for US equities (exchange is in NY, so single-region active with DR is acceptable).

---

## 🧒 Layman's Explanation

Think of a lemonade stand that buys from a wholesale market. Customers place orders at the stand, and the stand passes them on to the wholesaler. That stand is **Robinhood**, a broker, and the wholesale market is the **exchange**. The stand has two jobs. A scoreboard shows the latest price to every watcher (the **price feed**, pushed over WebSocket). An order desk reserves the customer's money before passing the order on (a **cash hold**), so the same cash is never spent twice. The hardest moment is the morning rush at 9:30 AM, when the market opens and traffic jumps 10 to 50 times.

```mermaid
flowchart LR
    A["Customer<br/>(mobile app)"] -->|"places order"| B["Order desk<br/>(order service + cash hold)"]
    B --> C["Wholesale market<br/>(exchange)"]
    C -->|"price changes"| D["Scoreboard<br/>(price feed)"]
    D --> A
    style A fill:#EAF5FD
    style B fill:#DDF3EC
    style C fill:#EDE8FA
    style D fill:#FFF6C9
```

---

## 🔑 Core Entities

- **User / Account** - identity, KYC status, buying power (cash available), total equity. One user typically has one brokerage account.
- **Stock (Symbol)** - reference data about a ticker: symbol, name, exchange, lot size. Relatively static.
- **Quote (Tick)** - the latest trade event for a symbol: last price, size, timestamp, bid, ask. High write, high read, short shelf life.
- **Order** - a user's intent to buy or sell: userId, symbol, side (buy/sell), type (market/limit), quantity, limitPrice, status, createdAt, clientOrderId (for idempotency), externalOrderId (from the exchange).
- **Fill (Execution)** - a partial or full execution of an order: orderId, price, quantity, timestamp. An order can have multiple fills.
- **Position** - a user's current holding for a symbol: userId, symbol, quantity, averageCost. Derived from the stream of fills.
- **Balance Ledger Entry** - append-only record of cash movements: debit on buy fill, credit on sell fill, holds on open buy orders. The source of truth for buying power.

```mermaid
erDiagram
    ACCOUNT ||--o{ ORDER : places
    ACCOUNT ||--o{ POSITION : holds
    ACCOUNT ||--o{ LEDGER_ENTRY : records
    STOCK ||--o{ QUOTE : "ticks"
    STOCK ||--o{ ORDER : "is for"
    STOCK ||--o{ POSITION : "is for"
    ORDER ||--o{ FILL : "executed by"

    ACCOUNT {
        string userId
        string kycStatus
        decimal buyingPower
        decimal equity
    }
    STOCK {
        string symbol
        string name
        string exchange
        int lotSize
    }
    QUOTE {
        string symbol
        decimal lastPrice
        int size
        decimal bid
        decimal ask
        timestamp ts
    }
    ORDER {
        string orderId
        string clientOrderId
        string externalOrderId
        string side
        string type
        int quantity
        decimal limitPrice
        string status
    }
    FILL {
        string orderId
        decimal price
        int quantity
        timestamp ts
    }
    POSITION {
        string userId
        string symbol
        int quantity
        decimal averageCost
    }
    LEDGER_ENTRY {
        string userId
        string kind
        decimal amount
        timestamp ts
    }
```

---

## 🔌 API Design

All APIs are HTTPS and authenticated with a session token. Price streaming is a separate WebSocket channel.

```
GET  /v1/stocks/{symbol}
     -> static reference data plus the latest cached quote

GET  /v1/stocks/{symbol}/quote
     -> one-shot latest price (for cold loads)

WS   /v1/stream/prices
     client subscribes: { action: "subscribe", symbols: ["AAPL", "TSLA"] }
     server pushes: { symbol, price, size, bid, ask, ts }

POST /v1/orders
     body: { clientOrderId, symbol, side, type, quantity, limitPrice? }
     -> { orderId, status: "pending" }
     Header: Idempotency-Key: <clientOrderId>

GET  /v1/orders/{orderId}
     -> full order state with fills

GET  /v1/orders?status=open
     -> list user's open orders

DELETE /v1/orders/{orderId}
     -> attempts cancel; returns updated status

GET  /v1/positions
     -> list of { symbol, quantity, averageCost, currentPrice }

GET  /v1/account
     -> { cash, buyingPower, equity }
```

The POST /v1/orders endpoint is synchronous from the client's perspective but internally it only guarantees the order is durably accepted; the actual fill arrives asynchronously over the WebSocket (or by polling GET /v1/orders/{orderId}).

---

## 🏗️ High-Level Design

There are two fundamentally different data paths, and keeping them separate is the central architectural choice.

```mermaid
graph TB
    subgraph Clients
        APP[Mobile App]
    end

    subgraph "Path A — Price Fanout (read-heavy, eventual)"
        ING[Market Data Ingestor<br/>persistent exchange feed]
        BUS[[Price Bus<br/>Kafka / Redis Pub-Sub<br/>keyed by symbol]]
        WSG[WebSocket Gateway<br/>interest maps]
        QC[(Quote Cache<br/>Redis · latest tick)]
    end

    subgraph "Path B — Order Management (write-heavy, strong)"
        GW[API Gateway<br/>auth + rate limit]
        OS[Order Service<br/>validate + hold]
        AS[Account Service]
        PG[(Postgres<br/>orders · holds · ledger)]
        OR[Order Router<br/>FIX / broker REST]
        EH[Execution Handler<br/>consumes fills]
    end

    EX[Exchange / Market Maker<br/>NYSE · Nasdaq · Citadel]

    APP -->|WS subscribe| WSG
    APP -->|GET /quote| QC
    APP -->|POST /orders| GW
    ING --> BUS
    ING --> QC
    BUS --> WSG
    WSG -.push ticks + order events.-> APP
    GW --> OS
    OS --> AS
    AS --> PG
    OS --> OR
    OR -->|FIX NewOrderSingle| EX
    EX -->|fill events| EH
    EH --> PG
    EH -.order event.-> WSG

    style ING fill:#DDF3EC
    style BUS fill:#FFF6C9
    style QC fill:#EAF5FD
    style PG fill:#EAF5FD
    style OS fill:#DDF3EC
    style EX fill:#EDE8FA
```

**Path A: Price Fanout (read-heavy, eventually consistent)**
1. A **Market Data Ingestor** holds persistent connections to the exchange's trade feed (e.g., SIP / direct exchange feeds).
2. Each trade event is normalized and published to a **Price Bus** (Kafka topic keyed by symbol, or Redis Pub/Sub for lowest latency).
3. **WebSocket Gateway** nodes subscribe to the bus and push updates to connected clients that have registered interest in specific symbols.
4. The last tick per symbol is also written to a **Quote Cache** (Redis) so cold HTTP reads get sub-10ms latency.

**Path B: Order Management (write-heavy, strongly consistent)**
1. **API Gateway** authenticates and rate-limits.
2. **Order Service** validates the order (symbol exists, user has buying power / shares) against the **Account Service** and its **Postgres** store, inside a transaction. A cash hold is placed for buy orders, a share hold for sells.
3. The accepted order is durably written and then forwarded to the **Order Router**, which speaks FIX (or the broker's REST API) to the exchange or market maker.
4. The exchange asynchronously sends back fill events. An **Execution Handler** consumes these, updates the order, writes fills to the ledger, and moves cash/shares from "held" to "settled."
5. A notification is pushed to the user over the same WebSocket gateway used for prices.

The two paths share only the WebSocket gateway layer, which multiplexes price ticks and per-user order events over a single connection.

---

## 🔬 Deep Dives

### 1. Order Routing to the Exchange

**The problem.** Robinhood is a broker, not an exchange. After we accept an order, we must hand it off to an external venue (NYSE, Nasdaq, Citadel, Virtu) and track its lifecycle. Network failures and partial outages cannot produce duplicate or lost orders.

**Approach.**
- **Idempotency at the edge.** The client generates a UUID `clientOrderId` and sends it with every retry. The Order Service uses it as a unique constraint in Postgres, so retries collapse into a single insert.
- **Durable accept before route.** We commit the order row (status=NEW) and a cash/share hold in the same Postgres transaction, then publish an `order.accepted` event to Kafka using the **outbox pattern**: a separate `outbox` table row is written in the same transaction, and a relay process tails that table to produce to Kafka. This guarantees the event is published if and only if the DB commit succeeded — no lost messages, no phantom publishes, even if the process crashes between the commit and a direct Kafka produce call. Only after the commit do we respond 200 to the user.
- **Full order state machine.** The Order Router tracks every state the exchange surfaces: `New → PendingNew → Accepted → PartiallyFilled → Filled / Canceled / Rejected`. The `PendingNew` state — the window after we've sent the FIX `NewOrderSingle` message but before the exchange has acknowledged it — is particularly dangerous for cancels. If a user cancels while the order is `PendingNew`, we must **queue** the cancel request locally rather than sending a `OrderCancelRequest` to the exchange, because the exchange does not yet know the order exists. Once the exchange ack arrives (moving to `Accepted`), the queued cancel is immediately flushed.
- **FIX protocol as the integration layer.** The Order Router communicates over FIX sessions. Every FIX message carries a `ClOrdID` that maps back to our internal `orderId`. The router maintains a bidirectional correlation map `(FIX session, ClOrdID) ↔ orderId`. All exchange callbacks — `ExecutionReport`, `OrderCancelReject`, etc. — arrive on this session and are dispatched via the correlation map.
- **Exchange acks are the source of truth for fills, not for acceptance.** Our DB says the order exists; the exchange tells us what actually traded. We reconcile the two with a periodic drop-copy feed and a nightly recon job.
- **Cancel races.** A user can tap cancel after the order has already been filled. The router sends the cancel, but the exchange may reply "too late, filled." We treat the exchange's response as authoritative and surface the outcome.

The durable-accept-before-route flow, with the outbox pattern guaranteeing the Kafka publish happens if and only if the Postgres commit succeeded:

```mermaid
sequenceDiagram
    participant C as Client
    participant OS as Order Service
    participant PG as Postgres
    participant RLY as Outbox Relay
    participant K as Kafka
    participant OR as Order Router
    participant EX as Exchange

    C->>OS: POST /orders { clientOrderId }
    OS->>PG: BEGIN
    Note over OS,PG: unique constraint on clientOrderId<br/>collapses retries into one insert
    OS->>PG: insert order (status=NEW) + cash/share hold + outbox row
    OS->>PG: COMMIT
    OS-->>C: 200 { orderId, status: pending }
    RLY->>PG: tail outbox table
    RLY->>K: produce order.accepted
    K->>OR: consume
    OR->>EX: FIX NewOrderSingle (ClOrdID)
    EX-->>OR: ExecutionReport (Accepted / Filled)
    OR->>PG: update order state via correlation map
```

The full order state machine tracks every state the exchange surfaces. `PendingNew` — after the FIX `NewOrderSingle` is sent but before the exchange acknowledges — is the dangerous window where cancels must be **queued locally**, not sent to the exchange:

```mermaid
stateDiagram-v2
    [*] --> New
    New --> PendingNew: FIX NewOrderSingle sent
    PendingNew --> Accepted: exchange ack
    PendingNew --> Rejected: exchange reject
    Accepted --> PartiallyFilled: partial execution
    Accepted --> Filled: full execution
    PartiallyFilled --> Filled: remaining filled
    PartiallyFilled --> Canceled: cancel accepted
    Accepted --> Canceled: cancel accepted
    Filled --> [*]
    Canceled --> [*]
    Rejected --> [*]

    note right of PendingNew
        Cancel requests here are
        queued locally and flushed
        once the exchange ack arrives
    end note
```

**Why not call the exchange synchronously from the request handler?** Because exchange RTT can spike to seconds, and tying the user's HTTP connection to the exchange socket couples two very different SLAs. Kafka-in-the-middle lets us accept orders at 99.99% availability even when the exchange is slow.

### 2. Real-Time Price Feed Fanout

**The problem.** A single symbol like TSLA can produce thousands of ticks per second. We have millions of clients, each subscribed to a handful of symbols. Naive broadcast to every client for every tick would melt the fleet.

**Approach.**
- **Single writer per symbol.** To avoid reorder, each symbol is owned by exactly one ingestor instance (consistent hashing over symbol). This instance is the only one that publishes ticks for that symbol to the bus.
- **Pub/Sub with sharded topics.** Ticks go into Kafka or Redis Pub/Sub topics partitioned by symbol. WebSocket Gateways subscribe only to the topics for symbols their connected clients care about, minimizing cross-traffic.
- **Interest maps on the gateway.** Each gateway maintains an explicit `symbol → [connectionIds]` map. When a tick arrives for a symbol, the gateway walks only that map entry — no broadcast, no full-scan. For hot symbols (TSLA, AAPL, NVDA) where the list can contain hundreds of thousands of connection IDs, we shard by `hash(connectionId) % N` so multiple gateway instances each own a slice of subscribers. A coordinator (or consistent-hash ring over gateway hostnames) ensures a new subscriber is directed to the correct owning gateway shard for a given symbol.
- **Coalescing under pressure.** If a client is slow (mobile on 3G) and cannot consume ticks as fast as they arrive, the correct answer is **coalescing, never unbounded buffering**. We keep only the latest tick per symbol for that connection and silently drop superseded ones. Buffering unbounded ticks would cause memory exhaustion and delayed delivery of stale prices, which is worse than a momentary gap. Users need the current price, not a replay of intermediate states.
- **Quote cache.** The latest tick per symbol lives in Redis with a short TTL so HTTP `GET /quote` does not need to hit the bus.
- **Binary framing.** At scale, JSON over WebSocket is wasteful. Protobuf (or a compact custom binary frame) cuts payload size by 3–5x compared to JSON, directly reducing gateway egress bandwidth and CPU time spent on serialization. JSON is kept only for debug/admin endpoints where human readability matters.

> 💡 **Coalesce, never buffer, for slow clients.** For a price feed, the current price is the only price that matters. A slow connection should drop superseded ticks and keep just the latest per symbol — unbounded buffering trades memory exhaustion and stale delivery for data nobody wants.

The fanout path — single-writer ingestion, symbol-partitioned bus, and per-gateway interest maps with hot-symbol subscriber sharding:

```mermaid
graph TB
    EX[Exchange Trade Feed<br/>SIP / direct feeds]
    subgraph "Ingestion (single writer per symbol)"
        I1[Ingestor A<br/>owns TSLA, AAPL]
        I2[Ingestor B<br/>owns NVDA, MSFT]
    end
    BUS[[Price Bus<br/>topics partitioned by symbol]]
    subgraph "WebSocket Gateways (interest maps)"
        G1[Gateway 1<br/>symbol to connIds]
        G2[Gateway 2<br/>hot-symbol shard<br/>hash connId % N]
    end
    QC[(Quote Cache<br/>Redis · short TTL)]
    C1[Client subscribers]

    EX --> I1
    EX --> I2
    I1 --> BUS
    I2 --> BUS
    I1 --> QC
    I2 --> QC
    BUS -->|subscribe owned symbols| G1
    BUS -->|subscribe owned symbols| G2
    G1 -.push tick.-> C1
    G2 -.push tick.-> C1

    style EX fill:#EDE8FA
    style BUS fill:#FFF6C9
    style QC fill:#EAF5FD
    style I1 fill:#DDF3EC
    style I2 fill:#DDF3EC
```

### 3. Consistency of Balances and Positions

**The problem.** Money is real. If two buy orders race for the same $1,000 of buying power, at most one must succeed. After a fill, the position must reflect the new share count without drift, even if components crash mid-update.

**Approach.**
- **Two-phase hold pattern.** When an order is accepted, the cash (or shares for a sell) are **held** — subtracted from available buying power but not yet permanently deducted — in the same DB transaction that creates the order row. This is effectively a two-phase commit without a distributed coordinator: the hold and the order existence are atomically co-located in one Postgres row group. Only when a fill confirmation arrives does the Execution Handler **release** the hold and permanently debit the cash (or credit shares). If the order is canceled, the hold is released instead. This prevents the classic double-spend: two concurrent orders cannot both pass the `cash - held_cash >= order_value` check because the first hold is visible to the second check within the same serializable transaction.
- **Account Service with a relational core.** Postgres (or a similar ACID store) holds the canonical account row: `cash`, `held_cash`, `version`. Every order placement is a serializable transaction: read current balance, verify `cash - held_cash >= order_value`, bump `held_cash`, insert the order row, bump `version`. Optimistic concurrency (version check) handles retries cleanly.
- **Event sourcing for the ledger.** Rather than mutate position rows in place, we append immutable events: `order_placed`, `cash_held`, `fill_received`, `cash_released`, `shares_credited`. The current position and cash are computed by **folding** (reducing) these events in order. This gives us a complete audit trail and makes it trivial to replay history, reconstruct state at any point in time, or investigate disputes by re-running the fold up to a given timestamp.
- **Materialized views for reads.** A projection process consumes the event stream and maintains a denormalized `positions` and `account_snapshot` table for fast `GET /positions` reads. The user tolerates a second or two of lag on this view; the authoritative ledger fold is always consistent.
- **Fills are reconciled, not trusted blindly.** The execution handler processes exchange fill messages idempotently (keyed by exchange fill ID). If a fill arrives for $100 but we only held $90 (due to price slippage between placement and fill for a market order), we have explicit policy: accept the overage if within the pre-sized buffer, or otherwise flag for risk review.
- **Nightly reconciliation against the clearing firm.** Clearing firms (DTCC/DTC in the US) send a daily position file listing every account's shares and cash balances as of end-of-day. We run an automated reconciliation job comparing our internal ledger totals against this file. Any discrepancy — whether a miscredited share, a miscounted cash event, or a silently dropped fill — is treated as a bug and escalates to on-call. Regulators require this. It also serves as a safety net for silent corruption in the event-sourcing projection.

The two-phase hold lifecycle — hold on accept, release-and-settle on fill, or release-only on cancel:

```mermaid
sequenceDiagram
    participant C as Client
    participant OS as Order Service
    participant PG as Postgres Account
    participant EH as Execution Handler
    participant EX as Exchange

    C->>OS: POST /orders (buy)
    OS->>PG: BEGIN (serializable)
    OS->>PG: check cash - held_cash >= order_value
    OS->>PG: held_cash += order_value, insert order, bump version
    OS->>PG: COMMIT
    Note over PG: hold is visible to any<br/>concurrent balance check
    OS-->>C: accepted (pending)
    alt Fill confirmation
        EX-->>EH: fill event (idempotent, keyed by fill ID)
        EH->>PG: release hold, permanently debit cash, credit shares
    else Cancel
        C->>OS: DELETE /orders/{id}
        OS->>PG: release hold (no debit)
    end
```

### 4. Market-Open Bursts and Load Shedding

**The problem.** At 9:30:00 AM ET, order and quote volume can be 10-50x baseline. Many users pre-queue orders overnight. A naive system will saturate its DB connections, exhaust its Kafka producers, and take down both the order path and the price path.

**Approach.**
- **Pre-warm everything.** Auto-scaling groups for API, Order Service, and WebSocket Gateways scale up on a schedule starting at 8:45 AM. Cold-start lag at market open is catastrophic, so we pay for headroom.
- **Staggered order release with jitter.** Overnight-queued limit orders from thousands of users cannot all be sent to the exchange at exactly 9:30:00.000 ET. This creates a thundering herd both internally and at the exchange, which enforces its own FIX session rate limits per participant. We release queued orders over a randomized window (e.g., 9:30:00 to 9:30:30) with per-order jitter drawn from a uniform distribution. This smooths internal queue depth, prevents FIX session saturation, and avoids our routing being flagged by the exchange for abnormal burst patterns.
- **Asynchronous pipeline with bounded queues.** The Order Service's only synchronous work is validation, hold placement, and Kafka publish. Routing to the exchange is async. This shields the user-facing path from exchange slowness.
- **Kafka producer backpressure.** If Kafka producer ack lag exceeds the configured threshold (indicating the broker is behind), the Order Service returns **503 with a `Retry-After` header** rather than accepting orders it cannot durably commit. This makes backpressure explicit and surfaceable to the client, which can implement exponential backoff. Silent acceptance followed by eventual loss is far worse than a transparent 503.

> ⚠️ **Never accept an order you cannot durably commit.** When the broker is behind, reject with an explicit `503 + Retry-After` so the client can back off. Silently accepting an order that later evaporates is the worst possible failure mode in a system where the missing order is real money.
- **Per-user rate limits.** A single user cannot submit 1,000 orders per second. Token bucket per userId at the API gateway, enforced in Redis.
- **Priority queues for order pipeline.** Cancel orders get their own Kafka topic / partition with higher consumer priority, because a stuck cancel has regulatory consequences. New orders are best-effort fast.
- **Load shedding on the price path.** If WebSocket Gateways approach CPU limits, we shed by (a) reducing tick frequency per symbol to a cap (e.g., 10/sec even if the exchange ticks 500/sec), (b) temporarily disconnecting idle clients, (c) serving HTTP quote reads from the stale Redis cache with a banner.
- **Kill switches per subsystem.** Each major subsystem — Execution Handler, Order Router, Market Data Ingestor — has an operational kill switch (a feature flag backed by a distributed config store like ZooKeeper or etcd). If the Execution Handler starts misprocessing fills from one exchange, we can stop consuming that feed without taking down the rest of the platform. Kill switches are a first-class operational lever: they must be documented, tested in staging, and exercised in drills so on-call engineers can act within seconds during an incident.
- **Clear user-visible degradation.** If we cannot accept a new order, we say so. Silent failure or a spinner during market open destroys trust.

---

## 📈 Scaling Journey: 0 to Infinity

This is my own walkthrough of how I would evolve a Robinhood-style broker from weekend prototype to a venue serving tens of millions of active traders. Each stage names the bottleneck that forced the next step.

```mermaid
graph LR
    S1["Stage 1<br/>0–100<br/>Monolith + Postgres<br/>poll quotes, sync route"]
    S2["Stage 2<br/>100–1K<br/>Ingestor + Redis<br/>WebSocket + job queue"]
    S3["Stage 3<br/>1K–100K<br/>Split services + Kafka<br/>WS gateway fleet"]
    S4["Stage 4<br/>100K–10M<br/>User-hash + symbol shard<br/>event-sourced ledger"]
    S5["Stage 5<br/>10M+<br/>Pre-scale + load shed<br/>warm DR + kill switches"]

    S1 -->|"per-symbol polling stalls"| S2
    S2 -->|"Redis Pub/Sub drops, hot Postgres"| S3
    S3 -->|"market-open overwhelms shared PG"| S4
    S4 -->|"queueing delays + reconciliation"| S5

    style S1 fill:#FCE5EA
    style S3 fill:#FFF6C9
    style S5 fill:#DDF3EC
```

### Stage 1: 0 to 100 Users (MVP)

**Goal.** Prove the product: a user can see a price and place an order that actually hits an exchange.

**Architecture.** One monolith behind a load balancer. A single Postgres holds users, orders, fills, and positions. A single worker polls the exchange's REST quote endpoint every second for each watched symbol and stores the latest price in Postgres. Order placement is a synchronous HTTP call from the monolith to the exchange's REST API; we block the user until we get an accept back. The mobile app long-polls `/positions` and `/quotes`.

**What you skip.** No Kafka. No Redis. No WebSockets. No event sourcing. No separate services.

**Failure mode that forces the next stage.** Polling the exchange every second per symbol does not scale past a few dozen symbols, and the UI feels laggy compared to real trading apps. We need push, not pull.

### Stage 2: 100 to 1,000 Users

**Goal.** Make prices feel live and decouple order routing from the user request.

**Architecture.** Introduce a **Market Data Ingestor** process that holds a streaming connection to the exchange's trade feed and writes the latest tick per symbol into **Redis** (one key per symbol). The API server reads quotes from Redis. Add a simple **WebSocket server** that clients connect to; it also subscribes to Redis Pub/Sub on symbol channels and pushes ticks to interested clients. Orders still go through the monolith, but exchange calls move into a background worker fed by a Postgres-backed job queue; the HTTP handler now just persists the order with status=PENDING and returns immediately.

**What you skip.** Still no Kafka. Still one Postgres. No sharding, no event sourcing, no multi-region.

**Failure mode that forces the next stage.** The single monolith and single Postgres start to get hot. More importantly, synchronous order placement with a DB-polled job queue has terrible latency and recovery semantics, and Redis Pub/Sub drops messages under load with no replay.

### Stage 3: 1K to 100K Users

**Goal.** Split the read and write paths, make the order pipeline durable, and survive component failures.

**Architecture.** Break the monolith into **Account Service**, **Order Service**, **Execution Handler**, and **Market Data Service**. Introduce **Kafka** as the spine: Order Service writes order-accepted events to a Kafka topic, Order Router consumers read and send FIX to the exchange, the Execution Handler consumes the exchange fill stream and writes to Postgres. Price ticks move from Redis Pub/Sub to Kafka for durability and replay, with Redis still caching the latest tick per symbol for HTTP reads. WebSocket Gateways become a dedicated fleet behind a load balancer with sticky sessions. Postgres gets a read replica for GET-heavy endpoints. Introduce idempotency-key support on POST /orders.

**What you skip.** Still single-writer Postgres for orders. No event sourcing yet. No per-symbol single-writer sharding of the ingestor. No multi-region.

**Failure mode that forces the next stage.** Market-open spikes start overwhelming the shared Postgres. Hot symbols like TSLA create hotspots in the price fanout - one Kafka partition for that symbol means one consumer and one WebSocket node becomes a bottleneck. Balance-verification transactions block each other under contention.

### Stage 4: 100K to 10M Users

**Goal.** Shard by user for the write path, shard by symbol for the price path, and make the ledger an event-sourced system of record.

**Architecture.**
- **Account sharding.** Partition the Account Service's Postgres by `userId` hash. Each shard owns a slice of users, their orders, holds, and balances. Cross-user operations are rare in trading, so this works cleanly.
- **Event sourcing for the ledger.** All cash and share movements become immutable events in Kafka. The account DB is a projection of the event log; positions and balances are materialized views maintained by a projector service. This gives us audit, replay, and the ability to reconstruct any user's state at any point in time.
- **Per-symbol single writer.** The Market Data Ingestor is sharded: a symbol has exactly one owning instance using consistent hashing. This eliminates out-of-order ticks without cross-node coordination.
- **WebSocket Gateway tier scales independently.** Gateways subscribe to Kafka topics for symbols their connected clients care about. For hot symbols, we fan out to many gateway instances via a broadcast-style consumer group configuration.
- **Redis Cluster** for quote cache and per-user rate limiting.
- **Dedicated cancel path** with its own Kafka partition and consumer group, prioritized over new orders.

**What you skip.** Still single-region (US equities trade in one region; DR is cold-standby cross-region, not active-active). No user-facing options/crypto. No custom exchange of our own.

**Failure mode that forces the next stage.** Market-open still produces queueing delays that users notice. Hot-symbol fanout approaches gateway CPU ceilings. Regulators and finance demand second-by-second reconciliation.

### Stage 5: 10M+ Users

**Goal.** Keep p95s sane during the 9:30 AM spike, saturate network before CPU, and harden against correlated failures.

**Architecture.**
- **Scheduled pre-scaling** of all tiers starting 45 minutes before market open.
- **Load shedding policies** at each layer: tick-rate caps per symbol on the gateway, per-user order rate limits at the API, 503-with-retry when Kafka producer lag exceeds SLO.
- **Queued-order smoothing.** Overnight-queued orders are released over a randomized 30-second window starting at 9:30:00 so we do not create a thundering herd.
- **Binary wire protocol** (protobuf or custom) on the WebSocket to cut bandwidth per client by 3-5x; JSON remains for debug endpoints.
- **Cross-region warm standby** for the order stack with continuous Kafka mirroring so we can fail over within minutes if the primary region goes dark mid-session.
- **Real-time reconciliation pipeline** comparing our internal event log to the clearing broker's drop-copy feed every few seconds, flagging drift to an on-call queue.
- **Tiered quote service.** Free users get ticks coalesced to 1/sec per symbol. Paid / active users get full tick rate. This is both a business model and a load-management lever.
- **Kill switches** per subsystem. If the Execution Handler goes haywire, we can stop consuming fills from a specific exchange without dropping the rest of the platform.

At this point the interesting engineering is less about scale and more about safety: the system is large enough that any change is a potential market incident, and the deploy and rollback story matters as much as the code.

---

## 💡 Insider Tips and Tricks

### Cash Holds Are a Two-Phase Commit Without the Protocol
When a buy order is submitted, reserve (hold) the buying power immediately in the same DB transaction that creates the order row. Only release the hold on fill confirmation or explicit cancellation. If you deduct buying power on fill instead, two concurrent orders can both pass the balance check and both get placed — the account goes negative after fills land.

### Market Orders Need a Slippage Buffer on the Hold
For limit orders, the hold is exact (quantity × limit price). For market orders, the fill price is unknown at submission time. Hold a buffer — typically 5–10% above the last quote. At fill time, hold is reduced to actual fill amount and the surplus is released. The buffer sizing is a product decision: too small and you over-commit; too large and users see phantom buying-power reductions.

### FIX Protocol Error Codes Are the Exchange's Ground Truth
The FIX protocol (the standard messaging protocol connecting brokers to exchanges) has dozens of order rejection reason codes: `OrdRejReason=0` (broker/exchange option), `3` (too late to enter), `6` (duplicate order), etc. Your execution handler must map every FIX reason code to a user-visible message and an internal state transition. Silently treating all rejections as "rejected" loses information that matters for retry logic and regulatory audit.

### Nightly Reconciliation Against the Clearing Firm Is Non-Negotiable
Clearing firms (DTCC/DTC in the US) send a daily "position file" listing every account's shares and cash balances as of end-of-day. You must run a nightly reconciliation comparing your internal ledger to this file. Any discrepancy is a bug — either you miscredited shares, miscounted cash, or dropped a fill event. Regulators require this. It also catches silent corruption in your event sourcing projection.

### Market-Open Order Release Must Be Staggered
Overnight limit orders queued by thousands of users cannot all be sent to the exchange at 9:30:00.000 ET. This creates a thundering herd both in your system and at the exchange, which has its own rate limits per participant. Release queued orders in a randomized window (e.g., 9:30:00 to 9:30:30) with jitter. This smooths queue depth, prevents FIX session saturation, and avoids your routing being flagged by the exchange for abnormal order burst patterns.

### Pattern Day Trader (PDT) Rule Must Be Enforced at the Broker Level
FINRA Rule 4210 requires brokers to restrict accounts with under $25,000 in equity that execute 4+ day trades (open and close same position in same day) in a rolling 5-business-day window. You need a day-trade counter per account, updated in real time when a fill closes an intraday position. Getting this wrong results in regulatory action. The tricky part is tracking "same security, same day" across partial fills where an order might be filled across multiple executions.

### Exchange Order State Machines Have More States Than You Think
The lifecycle of an order at an exchange is: New → PendingNew → Accepted → PartiallyFilled → Filled / Canceled / Rejected. Your internal state machine must track all of these, not just "pending" and "done." PendingNew is particularly important: the order was sent but the exchange has not yet acknowledged it — cancels submitted in this window must be queued, not sent to the exchange (which doesn't know about the order yet).

### Payment for Order Flow (PFOF) Is Why Retail Brokerage Is "Free"
Robinhood routes retail orders not directly to exchanges but to market makers (Citadel, Virtu, etc.) who pay for the right to fill them. This is called payment for order flow. From a systems perspective, it means your order router must implement smart order routing (SOR) logic: choose among multiple market makers based on fill quality metrics, not just availability. Regulators require you to demonstrate "best execution" — the fill price must be at or better than the national best bid/offer (NBBO) at time of routing.

---

## 🎓 Expected Depth by Level

| Area | Mid-level | Senior | Staff+ |
| --- | --- | --- | --- |
| Functional scoping | Cover prices, orders, cancels. | Call out market vs limit, idempotency, partial fills, the broker-vs-exchange distinction. | Explicitly negotiate out-of-scope (options, crypto, after-hours) with reasoning; surface regulatory and reconciliation requirements. |
| API design | REST for orders and account; note WebSocket for prices. | Clean idempotency keys, status transitions, separate read endpoints for positions vs orders, auth and rate limiting. | Design the WebSocket envelope, subscription model, binary framing, and backpressure semantics; discuss clock sync and event ordering contracts. |
| Core architecture | One service, Postgres, Redis, WebSocket. | Two distinct paths (price fanout vs order management), Kafka between order accept and exchange routing. | Sharding strategy (user-hash vs symbol-hash), event sourcing for the ledger, per-symbol single-writer ingestor, kill switches and deploy safety. |
| Real-time prices | Mention WebSockets and a quote cache. | Pub/Sub fanout, interest maps on the gateway, coalescing slow clients, Redis for latest tick. | Hot-symbol sharding, protobuf framing, tick-rate caps as a load-shedding lever, cross-region failover for the feed. |
| Consistency | Note ACID Postgres for balances. | Cash holds on order placement, idempotent fill processing, optimistic concurrency on accounts. | Event-sourced ledger as system of record, reconciliation against clearing broker, policy for slippage and overfills, replay for disputes. |
| Market-open / scaling | Acknowledge spikes exist. | Async order pipeline, rate limits, pre-warming. | Randomized release of queued orders, priority queues for cancels, tiered quote rates by user class, end-to-end load-shedding playbook. |
| Failure modes | Handles "server crashes." | Retries, exchange timeouts, duplicate-order prevention via clientOrderId. | Partial exchange outages, cancel-vs-fill races, multi-region DR strategy, per-subsystem kill switches, observability and on-call runbooks. |

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: Orders, Push and Retries

<details>
<summary><strong>Q1 · Mid</strong> · A stock trades at $105 and a user places a limit buy at $100. What happens, and what would a market buy have done instead?</summary>

The **limit order** waits on the exchange until a seller meets $100 or better, and it may never fill. A limit order guarantees the price, not the execution. A **market order** fills right away at the best price available, which can be worse than the last quote the user saw. That gap is why the cash hold for a limit buy is exact (quantity times $100), while a market buy needs a buffer above the last quote.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is a WebSocket, and why does this design use one for prices rather than SSE?</summary>

A **WebSocket** starts as an HTTP request that is upgraded into a long-lived, **two-way** channel, so both sides can send messages at any time without polling. Here the client does talk back: it sends messages such as `{ action: "subscribe", symbols: ["AAPL", "TSLA"] }` and later unsubscribes, and the gateway carries both price ticks and the user's order events on the same connection. SSE would push just as well but would need a separate HTTP call for every subscription change. One cost to know: WebSocket has no built-in backpressure, so the gateway must handle slow clients itself.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · The price bus can be Redis Pub/Sub or a Kafka topic. What is the basic difference in what each one keeps?</summary>

**Redis Pub/Sub** pushes a message to whoever is subscribed at that instant and stores nothing. Delivery is at-most-once, so a gateway that restarts misses those ticks for good. **Kafka** appends every message to a retained log, and each consumer reads from its own offset, so a restarted consumer can resume or replay. For prices, losing a tick is tolerable because the next one replaces it and the quote cache holds the latest. For order events, it is not, which is why the order path always runs through a durable log.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · A mobile client retries <code>POST /orders</code> after a timeout. How do you make sure the order is not placed twice?</summary>

Use an **idempotency key**: a unique ID the client attaches so the server can recognize a retry of the same request. The client generates a UUID `clientOrderId` and sends it on every retry (also as the `Idempotency-Key` header). The Order Service stores it under a unique constraint in Postgres, so a retry's insert hits the constraint and the service returns the order that already exists instead of creating a second one. The trade-off is that the client must persist the ID across retries, otherwise a fresh ID defeats the protection.

</details>

### 🎯 Scope and Architecture

<details>
<summary><strong>Q5 · Mid</strong> · What are the two data paths in a brokerage like Robinhood, and why keep them separate?</summary>

The **price feed** is read-heavy and eventually consistent: exchange ticks fan out over WebSocket to millions of phones within about 200 ms at p95. **Order management** is write-heavy and strongly consistent, because the money is real. They have opposite scaling and correctness needs, so one failure or spike in the price firehose must not block order acceptance. They share only the WebSocket gateway layer, which carries both price ticks and per-user order events on one connection.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · What non-functional requirements would you state first, and which ones drive the design?</summary>

Price fanout under about 200 ms at p95, strong consistency on balances and positions, high availability during market hours (9:30 AM to 4:00 PM ET), durability of every order and fill, elasticity for the market-open spike, and idempotent order submission. Consistency and idempotency shape the order path (Postgres, holds, unique `clientOrderId`). The latency target shapes the price path (push over WebSocket, quote cache). Out of scope are microsecond HFT routing and multi-region active-active, since the exchange is in one region.

</details>

<details>
<summary><strong>Q7 · Staff</strong> · Robinhood's brokerage really did outgrow a single Postgres. How did it shard, and what does sharding by user cost?</summary>

Peak load rose from about 100k requests per second in December 2019 to 750k in June 2020, so Robinhood split the system into **user shards**. Each shard has its own application servers, database and deploy pipeline, and a routing layer maps each request to a user and the user to a shard through durable, cacheable mapping records. The cost is every query that spans users: an **aggregation layer** fans those out to all shards and merges the results, even paginating with a cursor that holds a position per shard. The gain is isolation: a failure is limited to one shard, and capacity grows by adding shards (1 at the start of 2020, 10 by mid-2021).

</details>

### 📬 Order Routing

<details>
<summary><strong>Q8 · Senior</strong> · Why put Kafka between accepting an order and sending it to the exchange, instead of calling the exchange from the request handler?</summary>

Exchange round-trip time can spike to seconds, and a synchronous call ties the user's HTTP connection to the exchange's SLA. With Kafka in the middle, the Order Service only validates, places the hold, commits and publishes, so it can keep accepting orders even when the exchange is slow. The cost is that the fill arrives asynchronously, so the client gets `pending` immediately and learns the result over the WebSocket or by polling `GET /orders/{id}`. During a burst, time spent in the queue also adds to time-to-exchange, so the router consumers must be scaled ahead of the open.

</details>

<details>
<summary><strong>Q9 · Staff</strong> · The order row is committed in Postgres, then the process crashes before it publishes to Kafka. How do you avoid a lost or phantom order?</summary>

Use the **outbox pattern**. In the same Postgres transaction, write the order row, the cash or share hold, and an `outbox` row. A relay process tails the outbox table and produces `order.accepted` to Kafka. The event is then published if and only if the commit succeeded, even if the service dies right after commit. The trade-off is at-least-once publishing, so downstream consumers such as the Order Router must be idempotent, and there is some added latency from the relay.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · A user cancels an order that is in <code>PendingNew</code>. What do you do?</summary>

`PendingNew` means the FIX `NewOrderSingle` has been sent but the exchange has not acknowledged it. FIX does define a cancel for an order that is not yet acknowledged, including the case where the ack and the cancel cross, but the venue may not have the order yet and can reject the cancel as unknown. The simplest safe choice is to queue the cancel locally and send it as soon as the ack arrives (in FIX terms an `ExecutionReport` with `OrdStatus` New, which this page calls `Accepted`). If the exchange rejects the order instead, the cancel is moot. Either way the internal state machine must track every exchange state, not just "pending" and "done".

</details>

<details>
<summary><strong>Q11 · Senior</strong> · The user taps cancel, but the order has already filled at the exchange. How should the system behave?</summary>

The router still sends the cancel, and the exchange answers with an `OrderCancelReject` whose reason is "too late to cancel". The exchange's response is authoritative, so we show the fill, not a cancelled order. Our database is the source of truth that the order exists, while the exchange is the source of truth for what actually traded. A periodic drop-copy feed and a nightly reconciliation job catch any disagreement.

</details>

<details>
<summary><strong>Q12 · Staff</strong> · Most retail orders go to market makers that pay for the flow. What does best execution require of the order router?</summary>

**Payment for order flow** is a rebate a wholesaler (market maker) pays the broker for routing retail orders to it, and it is legal in the US. It does not lift the duty of **best execution** under FINRA Rule 5310: the most favorable terms for the customer under prevailing market conditions. So the broker must periodically compare the venues and market makers it could use, weighing price improvement (a fill better than the current quote) against the time it takes to get it. For the router, that means measuring execution quality per venue and routing on it, not simply on the biggest rebate.

</details>

### 💰 Balances and Consistency

<details>
<summary><strong>Q13 · Mid</strong> · Two buy orders race for the same $1,000 of buying power. How do you prevent a double spend?</summary>

Place a **cash hold** in the same Postgres transaction that creates the order. The transaction reads the account row, checks `cash - held_cash >= order_value`, bumps `held_cash`, inserts the order and bumps `version`. Two concurrent transactions cannot both commit on the same stale read: under serializable isolation (or the `version` check) the loser aborts, retries, then sees the first hold and fails the check. A single conditional `UPDATE` that raises `held_cash` only where the balance covers the order does the check and the hold in one atomic step. Releasing happens on fill (permanent debit) or cancel (hold dropped). If you only deduct cash at fill time, both orders pass the check and the account goes negative.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · For a market order the fill price is unknown at submission. How much do you hold?</summary>

Hold a buffer above the last quote, typically 5 to 10 percent. For limit orders the hold is exact (quantity times limit price). At fill time the hold shrinks to the actual amount and the surplus is released. Sizing is a product trade-off: too small and you over-commit, too large and users see phantom drops in buying power. If a fill still exceeds the hold, accept the overage when it is within the pre-sized buffer, otherwise flag it for risk review.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · Why model the ledger as an event log instead of updating position rows in place, and how do you know it is correct?</summary>

Append immutable events (`order_placed`, `cash_held`, `fill_received`, `cash_released`, `shares_credited`) and **fold** them to get cash and positions. You get a full audit trail, replay, and the ability to rebuild state at any timestamp to investigate a dispute. A projection keeps `positions` and `account_snapshot` tables for fast reads, tolerating a second or two of lag. Correctness is checked against the outside world: fill processing is idempotent by exchange fill ID, and a nightly job compares our ledger with the clearing side's end-of-day records. Any discrepancy is treated as a bug that pages on-call.

</details>

### 📡 Price Feed and Market Open

<details>
<summary><strong>Q16 · Senior</strong> · TSLA produces thousands of ticks per second and has hundreds of thousands of watchers. How do you fan it out?</summary>

Give each symbol a single writer (an ingestor chosen by consistent hashing on the symbol) so ticks are never reordered, and publish to a bus partitioned by symbol. Each WebSocket gateway keeps a `symbol → connectionIds` interest map and only walks that entry per tick. For hot symbols, shard the subscriber list by `hash(connectionId) % N` so several gateways each own a slice. Add binary framing such as protobuf, which the page estimates cuts payload size by 3 to 5 times against JSON.

</details>

<details>
<summary><strong>Q17 · Mid</strong> · A client on a slow mobile connection cannot keep up with the tick rate. Do you buffer the ticks?</summary>

No. **Coalesce**: keep only the latest tick per symbol for that connection and drop superseded ones. Unbounded buffering exhausts gateway memory and delivers stale prices late, and users only want the current price, not a replay of intermediate states.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · Walk me through how you survive the 9:30 AM open, when volume jumps 10 to 50 times.</summary>

Pre-scale on a schedule from about 8:45 AM instead of relying on reactive autoscaling. Release overnight-queued orders over a randomized window (for example 9:30:00 to 9:30:30) with per-order jitter, which avoids a thundering herd internally and at the exchange's per-participant FIX rate limits. Keep the order path asynchronous with bounded queues, apply per-user token-bucket limits, and give cancels their own higher-priority topic. On the price path, shed load by capping tick rate per symbol (for example 10 per second), dropping idle clients, or serving stale cached quotes with a banner. Per-subsystem kill switches let you stop one misbehaving component without taking down the rest.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · Kafka producer lag crosses your threshold during the open. Do you keep accepting orders?</summary>

No. Return **503 with a `Retry-After` header** so the client backs off. Accepting an order you cannot durably commit risks silently losing it, which in a brokerage is real money and regulatory exposure. An explicit, visible rejection is far better than a spinner or a silent drop. The trade-off is lower order acceptance during the incident, which is why the capacity work, pre-scaling and per-user rate limits matter.

</details>

### 📖 Sources

- Robinhood, [How we scaled Robinhood's brokerage system for greater reliability](https://robinhood.com/us/en/newsroom/how-we-scaled-robinhoods-brokerage-system-for-greater-reliability/). The move from one Postgres server to user shards, with its routing layer, aggregation layer and shard-aware Kafka consumption.
- OnixS FIX dictionary, [OrdStatus (39)](https://www.onixs.biz/fix-dictionary/4.4/tagNum_39.html), [CxlRejReason (102)](https://www.onixs.biz/fix-dictionary/4.4/tagNum_102.html) and [Appendix D: Order State Change Matrices](https://www.onixs.biz/fix-dictionary/4.4/app_d.html). FIX order states, the "too late to cancel" reject, and the defined scenarios for cancelling an order that is not yet acknowledged.
- Congressional Research Service, [Payment for Order Flow (PFOF) and Broker-Dealer Regulation](https://www.everycrsreport.com/reports/IF12594.html). How PFOF works with wholesalers, and the best execution duty under FINRA Rule 5310 that it must not override.
- Chris Richardson, microservices.io, [Pattern: Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html). Publishing if and only if the transaction commits, and why consumers must be idempotent.
- Redis, [Redis Pub/Sub](https://redis.io/docs/latest/develop/pubsub/). At-most-once delivery, so a disconnected subscriber loses the messages it missed.

---

## 📚 Related Concepts

- [Redis](../CoreConcepts/Redis.md) — the quote cache (latest tick per symbol, short TTL), Pub/Sub price fanout, and per-user token-bucket rate limiting.
- [Consistent Hashing](../CoreConcepts/ConsistentHashing.md) — per-symbol single-writer ingestion and routing subscribers to the owning gateway shard.
- [Sharding](../CoreConcepts/Sharding.md) — user-hash sharding of the account/order write path vs symbol-hash sharding of the price path.
- [Caching](../CoreConcepts/Caching.md) — serving cold `GET /quote` reads from Redis so HTTP loads never hit the bus.
- [Networking](../CoreConcepts/Networking.md) — WebSocket push for ticks and order events, binary framing, and backpressure/coalescing for slow clients.
- [Kafka](../SystemDesign/DeepDives/Kafka.md) — the price bus and the durable order pipeline (outbox → topic → router), plus prioritized cancel partitions.
- [Postgresql](../SystemDesign/DeepDives/Postgresql.md) — the ACID account store: serializable balance checks, cash/share holds, and the idempotency unique constraint.
- [Dealing With Contention](../SystemDesign/Patterns/DealingWithContention.md) — the two-phase hold pattern and optimistic concurrency that stop two orders from double-spending the same buying power.
- [Real-Time Updates](../SystemDesign/Patterns/Real-TimeUpdates.md) — the push-over-WebSocket fanout model behind sub-200ms price delivery.
- [Payment System](../SystemDesign/ProblemBreakdowns/PaymentSystem.md) — event-sourced ledgers, idempotent processing, and reconciliation as the money-movement backbone.
- [Robinhood (HelloInterview breakdown)](../SystemDesign/ProblemBreakdowns/Robinhood.md) — the source breakdown this doc expands on.
