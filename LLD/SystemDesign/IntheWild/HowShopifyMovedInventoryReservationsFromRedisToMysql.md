# 📦 How Shopify Moved Inventory Reservations from Redis to MySQL

Originally published by Shopify Engineering on May 12, 2026

> **Overview**: Shopify replaced its Redis-based inventory reservation system with a MySQL design so that reserving units and permanently deducting them from the merchant's ledger can commit in a single transaction. The key move is storing one row per reservable unit in a bounded pool and leaning on MySQL 8's `SELECT ... FOR UPDATE SKIP LOCKED`, so concurrent buyers claim different rows in parallel instead of lining up behind one shared counter. The rebuilt system survived Black Friday 2025, even as merchant sales peaked at a record $5.1 million a minute.

## 📋 Table of Contents
- [The TLDR](#the-tldr)
- [Layman's Explanation](#laymans-explanation)
- [The Problem](#the-problem)
- [The Solution](#the-solution)
- [Conclusion](#conclusion)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Imagine the last few hoodies in a flash sale as numbered claim tickets in a bowl. The old way was one whiteboard saying "3 left" (a **counter**), so every buyer queued to erase and rewrite it. The whiteboard also lived in a different room (**Redis**) from the real stockroom ledger (**MySQL**), so a clerk who tripped between the two could leave them disagreeing. The new way puts real tickets in a bowl inside the ledger room (**one MySQL transaction**). Each buyer grabs a different free ticket and skips any ticket someone else holds (**SKIP LOCKED**), while a staffer tops up the bowl to at most 1,000 tickets (**replenishment**).

```mermaid
flowchart LR
    B["Buyers<br/>(checkouts)"] -->|"grab free tickets"| T["Ticket bowl<br/>(reservation_units rows)"]
    S["Stockroom ledger<br/>(MySQL inventory)"]
    T -->|"same room, one motion"| S
    R["Staffer refills bowl<br/>(replenishment)"] --> T

    style B fill:#EDE8FA
    style T fill:#FFF6C9
    style S fill:#EAF5FD
    style R fill:#DDF3EC
```

## 🎯 The TLDR

Shopify processes more than 14% of U.S. e-commerce. In order to prevent incorrectly selling the last item in stock to two buyers at the same time, every checkout is protected by a reservation system. When a buyer starts paying, Shopify reserves their items for a few minutes. If the payment succeeds, it permanently deducts them from the merchant’s record of how much inventory remains.

For years, those two steps occurred in different databases. Redis tracked how many units shoppers had temporarily reserved, while MySQL tracked how many units the merchant actually had. Since no single transaction could update both together, a crash between the two writes could leave them in disagreement, either hiding inventory that was still available or allowing Shopify to sell inventory that was already gone.

Shopify moved reservations from Redis into MySQL, so now both operations can happen in a single transaction. Instead of keeping a single row per inventory with a count of how many units are available, it uses a bounded pool of rows, with each row representing one reservable unit. They could then rely on MySQL 8’s `SKIP LOCKED` to let concurrent buyers claim different rows without waiting on each other, while a replenishment process keeps the pool from growing with the merchant’s full inventory. The rebuilt system survived Black Friday 2025, even as merchant sales peaked at a record $5.1 million a minute.

We chose this post to dig into because it's the seat-per-row move from [ticket booking](https://www.hellointerview.com/learn/system-design/problem-breakdowns/ticketmaster#1-how-do-we-improve-the-booking-experience-by-reserving-tickets), where you store one row per seat so buyers contend on different rows, proven in production at enormous scale. It also shows that a relational database with the right table design can handle workloads many engineers assume need specialized infrastructure. The [original](https://shopify.engineering/scaling-inventory-reservations) is worth your time too.

## ⚠️ The Problem

### 🎯 What oversell protection does

Picture a flash sale with one hoodie left and two buyers hitting the pay button at the same time. Shopify needs to make sure only one of them can buy it.

That is the job of oversell protection. When a buyer starts paying, the system reserves their items for a few minutes so nobody else can take them while the payment processes. If the payment succeeds, Shopify claims those items, permanently deducting them from the merchant’s inventory. If the payment fails or times out, it releases the reservation and makes them available again.

Getting either side wrong costs the merchant money. If two buyers purchase the same last hoodie, one order has to be canceled. If Shopify hides a hoodie that is still sitting in the warehouse, the merchant loses a sale. This system sits in the path of every inventory-backed checkout, so even rare mistakes become common at Shopify’s scale.

### ⚠️ Why Redis had to go

For years, Shopify stored temporary reservations in Redis, using one counter per item. Reserving or releasing units updated that counter, and because [Redis executes commands one at a time](https://www.hellointerview.com/learn/system-design/deep-dives/redis), two buyers could not both reserve the same last unit. As a concurrency mechanism, Redis worked.

The problem was that the merchant’s permanent inventory record lived in MySQL. Once a payment succeeded, Shopify had to make two changes: deduct the purchased units from MySQL and clear the temporary reservation in Redis. Those writes happened in different databases, so they could not commit together.

Suppose Shopify updates MySQL first and then crashes before clearing the reservation in Redis. The purchase is complete, but Redis still treats those units as reserved, so Shopify hides inventory that is actually available. Reverse the order and the opposite can happen. Shopify clears the reservation, crashes before updating MySQL, and makes units available again even though they were already sold.

Changing the order only changes which failure is possible. It does not remove the window between the two writes.

![Redis and MySQL](assets/_naQMdyugV09.2n12ib8xfm6r3.svg)

The standard set of fixes like two-phase commit or an outbox did not close that window either. Two-phase commit would require both databases to participate in the same coordination protocol, which Redis could not do because it doesn't speak the same language. And while an outbox or reconciliation job could eventually detect and repair a mismatch, inventory would still be wrong until that happened. In the middle of a flash sale, wrong for even a short time can mean selling the same unit twice.

## 🛠️ The Solution

### 🏗️ One row per reservable unit

Moving reservations into MySQL solved the transaction problem, but Shopify had tried (and failed) with the obvious MySQL design before: one row per item with a quantity counter.

```
-- The failed first attempt, simplified
UPDATE reservations
SET available = available - 1
WHERE inventory_item_id = 42 AND available >= 1;
```

Every checkout for a popular item had to update the same row. InnoDB, MySQL’s default storage engine, grants that row lock to one transaction at a time, so every other buyer has to wait. This meant that during a flash sale, thousands of checkouts for the same item collapsed onto a single lock, forcing the database to process them one after another which slowed things to a crawl.

The new design spreads that contention across a pool of rows. Each row in `reservation_units` represents one unit that can currently be reserved. To reserve three hoodies, Shopify selects and locks three available rows, removes them from the pool, and creates one active hold in `reserved_quantities`, all inside the same transaction.

The magic comes from MySQL 8's `SELECT ... FOR UPDATE SKIP LOCKED`, which is `SELECT ... FOR UPDATE` combined with `SKIP LOCKED`. An ordinary `FOR UPDATE` query waits when it reaches a row another transaction has locked. `SKIP LOCKED` tells MySQL to pass over that row and keep looking for an available one. So with it, two buyers reserving the same item can lock different rows and commit in parallel instead of lining up behind one shared counter.

> 💡 **Insider tip:** This is the one-row-per-seat trick from our Ticketmaster breakdown. Instead of making every buyer contend on one quantity row, you give them separate rows to claim. The broader pattern is covered in dealing with contention.

![SKIP LOCKED](assets/I8-_-v_8dlXG.2xjnwsah_4tra.svg)

```sql
BEGIN;

SELECT id FROM reservation_units
WHERE shop_id = 1
  AND inventory_item_id = 42
  AND inventory_group_id = 7
LIMIT 3
FOR UPDATE SKIP LOCKED;

-- Remove the selected units from the available pool,
-- then create one active hold in reserved_quantities.

COMMIT;
```

Each individual row therefore moves through a small lifecycle: it sits in the available pool, gets locked and held while a buyer pays, and then either gets claimed permanently or is released back into the pool.

```mermaid
stateDiagram-v2
    [*] --> Available: replenishment<br/>adds row to pool
    Available --> Held: buyer reserves<br/>(FOR UPDATE SKIP LOCKED)
    Held --> Claimed: payment succeeds<br/>deduct from ledger
    Held --> Available: payment fails<br/>or times out
    Claimed --> [*]: unit permanently sold
```

### 📈 A bounded pool

With this design, the natural challenge that emerges is that at scale, a single item could produce hundreds of thousands of mostly idle rows, and the scans would get slower as the table grew. Considering Shopify deals with millions of items, the scale makes a row per item a non-starter.

So instead, Shopify caps the number of reservation rows for any given item at 1,000 and relies on a replenishment process to keep the pool filled when it runs low.

A rush can still drain it before the background process catches up. When that happens, the reservation request refills the pool inline and then tries again. A lock ensures that only one transaction performs the refill while other requests for the same item wait, preventing them from adding the same capacity more than once. Whenever this happens, the request that triggers the refill takes longer, but Shopify does not reject a buyer when the ledger says inventory still exists just because the reservation pool has fallen behind.

The bounded pool and its two refill paths — the background replenishment process and the inline fallback — sit around the same two tables that every reservation transaction touches.

```mermaid
graph TB
    subgraph "Single MySQL Transaction"
        RU[(reservation_units<br/>bounded pool<br/>≤ 1,000 rows / item)]
        RQ[(reserved_quantities<br/>active holds)]
        RU -->|"lock N rows SKIP LOCKED,<br/>remove from pool"| RQ
    end
    REP["Replenishment process<br/>refills pool when low"] -->|"insert rows"| RU
    INLINE["Inline refill fallback<br/>single lock, then retry"] -->|"pool drained<br/>mid-rush"| RU

    style RU fill:#EAF5FD
    style RQ fill:#EAF5FD
    style REP fill:#FFF6C9
    style INLINE fill:#FCE5EA
```

> ⚠️ **The post doesn't say** how much latency this inline-refill fallback adds, or how Shopify handles orders larger than the 1,000-row pool.

### 🔬 Making the locks behave

The basic design removed the single hot row. Making it safe under production traffic required three more changes to how InnoDB acquired locks.

The first prototype used an ordinary auto-increment primary key, while reservation queries searched through a secondary index. InnoDB stores the table itself in primary-key order, so a locking query through a secondary index locks both the matching index entry and the underlying table row.

Shopify instead made the columns used by the reservation query part of the primary key:

```
PRIMARY KEY (shop_id, inventory_item_id, inventory_group_id, id)
```

The query can now scan and lock the table rows directly. That means one lock per reservation unit instead of two, cutting the lock traffic on the hottest path in half.

The second problem appeared when a pool was empty. Under REPEATABLE READ, MySQL’s default [isolation level](https://www.hellointerview.com/learn/system-design/patterns/dealing-with-contention#isolation-levels), a locking query does not only lock the rows it finds. It also locks the gaps between them so another transaction cannot insert a new row into the range while the query is running.

When the pool is empty, there are no rows to lock, so the query locks the gap at the end of the index instead. That is exactly where the replenishment process needs to insert new rows. Reservation queries could therefore block replenishment or deadlock with it.

Shopify moved these transactions to READ COMMITTED, where the scan does not take those same gap locks. It was the first time Shopify had used a non-default isolation level anywhere in its codebase.

The final issue was a classic ordering deadlock. Different code paths touched the reservation tables in different orders, so two transactions could each hold a lock the other needed.

The fix, consistent with what we recommend [here](https://www.hellointerview.com/learn/system-design/patterns/dealing-with-contention#how-do-you-prevent-deadlocks-with-pessimistic-locking), was to make every path acquire locks in the same sequence. A reservation now removes rows from `reservation_units` before inserting the hold into `reserved_quantities`, matching the order shown above. With every transaction following the same order, the cycle disappears.

## 📝 Conclusion

The requirement was that reserve and claim commit together with the ledger, and only rows living in the same database as that ledger can deliver it. Redis counted concurrent decrements correctly the whole time and still had to go, because it couldn't take part in the ledger's transactions. The post closes on "If you're reaching for Redis, Kafka, or a custom coordination layer for high-throughput mutual exclusion, your existing database might already be enough," and the useful version of that advice starts with atomicity. If a hold and the record it guards must commit together, put them in the same database. If they don't need to, a Redis counter is still the simpler tool, and nothing in this story argues against it.

None of this was possible before MySQL 8 shipped `SKIP LOCKED`, which is why the conclusion that MySQL couldn't handle this workload was correct when Shopify first reached it and wrong by the time they revisited it. If your team ruled out the plain database years ago, the reasons behind that call are worth rechecking against what the database can do today.

The bounded pool deserves a close look before you copy it, because that's where the operational cost landed. Replenishment is a new process to run, monitor, and page on, and its natural failure mode is an empty pool in the middle of a flash sale. Shopify traded a Redis cluster for that process, one moving part for another, and the trade came out ahead because the new part lives inside the transaction boundary that mattered.

[Read the original at Shopify Engineering](https://shopify.engineering/scaling-inventory-reservations)

## 🎓 Key Takeaways

- **Atomicity drives the datastore choice.** Reserve and claim had to commit together with the merchant's ledger, and only rows living in the *same* database as the ledger can do that in one transaction. Redis counted concurrent decrements correctly but couldn't join MySQL's transaction, so it had to go.
- **Spread contention across rows, not a counter.** A single quantity row serializes every checkout for a popular item behind one InnoDB lock. Storing one row per reservable unit lets buyers lock *different* rows and commit in parallel — the same one-row-per-seat trick as the Ticketmaster breakdown.
- **`SELECT ... FOR UPDATE SKIP LOCKED` is the enabling primitive.** Instead of waiting on a row another transaction holds, MySQL 8 skips it and grabs the next free one — none of this was possible before `SKIP LOCKED` shipped.
- **Bound the pool and replenish it.** Capping rows at 1,000 per item keeps scans fast; a replenishment process (plus an inline, lock-guarded refill fallback) keeps the pool from running dry mid-rush.
- **Making locks behave took three fixes:** put the query's columns in the primary key (halving lock traffic), switch these transactions to READ COMMITTED (to avoid gap locks that block replenishment), and acquire locks in a consistent order (to break the deadlock cycle).
- **The lesson generalizes:** before reaching for Redis, Kafka, or a custom coordination layer for high-throughput mutual exclusion, check whether your existing relational database — with the right table design — is already enough.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🔒 Oversell Protection and Atomicity

<details>
<summary><strong>Q1 · Mid</strong> · What does an inventory reservation system do during checkout, and what goes wrong if it fails?</summary>

When a buyer starts paying, it reserves their items for a few minutes so nobody else can take them. If payment succeeds, the items are permanently deducted from the merchant's inventory. If payment fails or times out, the reservation is released. Two failures cost money. Overselling means one of two buyers of the last unit gets a cancelled order, and hiding stock that is still in the warehouse loses a sale.

</details>

<details>
<summary><strong>Q2 · Senior</strong> · Redis counted concurrent decrements correctly. Why did Shopify still replace it?</summary>

Atomicity, not concurrency, was the problem. Reservations lived in Redis while the permanent inventory ledger lived in MySQL, so claiming a reservation needed two writes that could not commit together. If Shopify updates MySQL then crashes before clearing Redis, it hides stock that is really available. In the reverse order, it frees units that were already sold. Reordering the writes only changes which failure is possible.

</details>

<details>
<summary><strong>Q3 · Senior</strong> · Why would two-phase commit or an outbox not have closed the Redis and MySQL gap?</summary>

Two-phase commit needs both stores to take part in the same coordination protocol, and Redis cannot. An outbox or reconciliation job can detect and repair a mismatch eventually, but inventory stays wrong until it runs. During a flash sale, even a short window of wrong inventory can mean selling the same unit twice. Putting the reservation in the ledger's own database removes the gap instead of repairing it afterwards.

</details>

<details>
<summary><strong>Q4 · Staff</strong> · Would you always move reservations into the main database like Shopify did?</summary>

No. The decision hinges on whether the hold and the record it guards must commit together. If they must, put them in the same database. If they do not, a Redis counter is still the simpler tool, and nothing in the story argues against it. Shopify's case also depended on MySQL 8 shipping `SKIP LOCKED`. The old conclusion that MySQL could not handle this was right when it was made and wrong by the time they revisited it.

</details>

### 🎟️ Row-per-Unit Design

<details>
<summary><strong>Q5 · Mid</strong> · Why does a single row with a quantity counter collapse during a flash sale?</summary>

Every checkout for a popular item runs `UPDATE ... SET available = available - 1` on the same row. InnoDB grants that row lock to one transaction at a time, so thousands of checkouts queue behind one lock and the database processes them one after another. The counter becomes the bottleneck regardless of how many buyers or servers exist.

</details>

<details>
<summary><strong>Q6 · Senior</strong> · How does one row per reservable unit with <code>SKIP LOCKED</code> fix that?</summary>

Each row in `reservation_units` is one unit that can be reserved. To reserve three hoodies, the transaction selects three available rows with `FOR UPDATE SKIP LOCKED`, removes them from the pool, and creates one hold in `reserved_quantities`. An ordinary `FOR UPDATE` waits on a locked row, but **SKIP LOCKED** passes over it and takes the next free one. So two buyers lock different rows and commit in parallel. It is the same one-row-per-seat idea as a ticket-booking design.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · Why cap the pool at 1,000 rows per item, and what happens if a rush drains it?</summary>

A row per unit of the full inventory could mean hundreds of thousands of mostly idle rows for one item, and scans slow as the table grows. With millions of items that is a non-starter. A **bounded pool** of 1,000 rows plus a replenishment process fixes this. If a rush drains it first, the request refills the pool inline and retries. A lock lets only one transaction refill, so capacity is not added twice. That request is slower, but a buyer is not rejected while the ledger still shows stock.

</details>

### 🔬 Locks and Isolation

<details>
<summary><strong>Q8 · Staff</strong> · Why did Shopify put the query's columns in the primary key?</summary>

InnoDB stores the table in primary-key order. A locking query through a secondary index locks both the index entry and the underlying table row, which is two locks per unit. Making `(shop_id, inventory_item_id, inventory_group_id, id)` the primary key lets the query scan and lock table rows directly. That is one lock per reservation unit, cutting lock traffic on the hottest path in half.

</details>

<details>
<summary><strong>Q9 · Staff</strong> · Why move these transactions to READ COMMITTED?</summary>

Under REPEATABLE READ, a locking query also locks the gaps between rows to stop inserts into the range. When the pool is empty there are no rows to lock, so it locks the gap at the end of the index. That is exactly where replenishment inserts new rows, so reservations could block it or deadlock with it. READ COMMITTED does not take those gap locks. It was the first time Shopify used a non-default isolation level anywhere in its codebase.

</details>

<details>
<summary><strong>Q10 · Mid</strong> · Two code paths touch the reservation tables in different orders and deadlock. How do you fix it?</summary>

Make every path acquire locks in the same order, which breaks the cycle where each transaction holds a lock the other needs. Shopify's rule is that a reservation removes rows from `reservation_units` before inserting the hold into `reserved_quantities`. With a single global order, circular waits cannot form. The post does not say how Shopify enforces it. A common way is to route every path through one data-access function, and still retry on a deadlock error, because InnoDB rolls back one victim when it detects a cycle.

</details>

## 📚 Related Concepts

- [Redis (Core Concepts)](../../CoreConcepts/Redis.md) — the single-threaded command execution that made Redis a valid concurrency mechanism in the first place.
- [Distributed Locking](../../CoreConcepts/DistributedLocking.md) — mutual exclusion, the exact job Shopify moved from Redis into MySQL row locks and the refill lock.
- [Data Modelling](../../CoreConcepts/DataModelling.md) — why the table shape (one row per unit, columns in the primary key) is what unlocks the design.
- [Dealing with Contention](../Patterns/DealingWithContention.md) — isolation levels, gap locks, and deadlock prevention, all central to "making the locks behave."
- [Redis (Deep Dive)](../DeepDives/Redis.md) — the store this migration replaced, and when a Redis counter is still the simpler tool.
- [Ticketmaster](../ProblemBreakdowns/Ticketmaster.md) — the reserve-a-row-per-seat pattern this post is a production instance of.
