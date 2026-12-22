# 🛵 Local Delivery Service

Practice with guided hints and real-time feedback

> **Overview**: Gopuff-style local delivery aggregates item availability across 500+ micro distribution centers (DCs) and lets customers order items deliverable within 1 hour of their location. The design hinges on two hard problems: serving fast (<100ms) availability reads that are the *union* of inventory across nearby DCs, and placing strongly-consistent orders without ever double-booking the same physical product.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [Understanding the Problem](#understanding-the-problem)
- [Set Up](#set-up)
- [High-Level Design](#high-level-design)
- [Deep Dives](#deep-dives)
- [What is Expected at Each Level?](#what-is-expected-at-each-level)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Imagine a chain of corner stores across your city. When you ask "what can reach me in the next hour?", the answer is the *combined* shelves of every store close enough by **drive time**, found by a **nearby service**. At checkout, the cashier sets your exact items aside, records the order and removes them from stock in one **atomic transaction**, so the same bag of chips is never promised to two people.

```mermaid
flowchart LR
    A["Shopper asks<br/>(availability request)"] --> B["Which stores can reach me in 1 hour<br/>(nearby service)"]
    B --> C["Add up their shelves<br/>(inventory read replicas + cache)"]
    D["Checkout<br/>(order request)"] --> E["Hold items and record order in one step<br/>(atomic Postgres transaction)"]

    style A fill:#f3e5f5
    style B fill:#FFE4B5
    style C fill:#e1f5ff
    style D fill:#f3e5f5
    style E fill:#90EE90
```

## 🎯 Understanding the Problem

> ‍💨 What is Gopuff ? Gopuff delivers goods typically found in a convenience store via rapid delivery and 500+ micro distribution centers (DCs).

### [Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#1-functional-requirements)

We'll start by asking our interviewer about the extent of the functionality we need to build. Our goal for this section is to produce a concise set of functionalities that the system needs to support. In this case, we need to be able to query availability of items in our Distribution Centers (DCs) and place orders.

**Core Requirements**

1. Customers should be able to query availability of items, deliverable in 1 hour, by location (i.e. the effective availability is the union of all inventory nearby DCs).
2. Customers should be able to order multiple items at the same time.

**Below the line (out of scope)**

- Handling payments/purchases.
- Handling driver routing and deliveries.
- Search functionality and catalog APIs. (The system is strictly concerned with availability and ordering).
- Cancellations and returns.

> For this problem, the emphasis is on aggregating availability of items across local distribution centers and allowing users to place orders without double booking. In other problems you may be more concerned with the product catalog, search functionality, etc.

### [Non-Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#2-non-functional-requirements)

**Core Requirements**

1. Availability requests should be fast (<100ms) to support use-cases like search.
2. Ordering should be strongly consistent: two customers should not be able to purchase the same physical product.
3. System should be able to support 10k DCs and 100k items in the catalog across DCs.
4. Order volume will be O(10m orders/day)

**Below the line (out of scope)**

- Privacy and security.
- Disaster recovery.

Here's how these might be shorthanded in an interview. Note that out-of-scope requirements usually stem from questions like "do we need to handle privacy?". Interviewers are usually comfortable with you making assertions "I'm going to leave privacy out of scope for the start" and will correct you if needed.

![Requirements](assets/fJOBrgvwe33w.08ceimkh1_bj3.svg)

## 📐 Set Up

### 🧭 Planning the Approach

Before we go forward with designing the system, we'll think briefly through the approach we'll take.

For this problem, our requirements are fairly straightforward, so we'll take our default approach. We'll start by designing a system which simply supports our functional requirements without much concern for scale or our non-functional requirements. Then, in our deep-dives, we'll bring back those concerns one by one.

To do this we'll start by enumerating the "nouns" of our system, build out an API, and then start drawing our boxes.

### 🔑 [Defining the Core Entities](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#core-entities-2-minutes)

Core entities are the high level "nouns" for the system. We're not (yet) designing a full data model - for that, we'll need to have a better idea of how the system fits together overall. But by figuring out the entities we'll have the right blocks to build the rest of the system. Getting the right entities is particularly important for designing a good REST API as resources are the central anchor point for a REST API - which are very tightly related to our core entities.

![Core Entities](assets/3bUBYKfFHtS5.3al8sdp5umvw0.svg)

One important thing to note for this problem is the distinction between `Item` and `Inventory`. You might think of this like the difference between a Class and an Instance in object-oriented programming. While our API consumers are strictly concerned with items that they might see in a catalog (e.g. Cheetos), we need to keep track of where the **physical** items are actually located. Our `Inventory` entity is a physical item at a specific location.

The remaining entities should be more obvious: we need `DistributionCenter` to keep up with where our inventory is physically located and and `Order` entity to keep track of the items being ordered.

- **Inventory**: A physical instance of an item, located at a DC. We'll sum up Inventory to determine the quantity available to a specific user for a specific `Item`.
- **Item**: A type of item, e.g. Cheetos. These are what our customers will actually care about.
- **DistributionCenter**: A physical location where items are stored. We'll use these to determine which items are available to a user. `Inventory` are stored in DCs.
- **Order**: A collection of `Inventory` which have been ordered by a user (and shipping/billing information).

> Particularly in product design, outlining the identity of the entities in your system is important. By starting with the most concrete physical or business entities (e.g. items, users, etc.) and working your way up to more abstract entities (e.g. orders, carts, etc.) you can ensure that you don't miss any important entities.

### 🔌 Defining the API

Next, we can start with the APIs we need to satisfy, which should track closely to our functional requirements. There are a lot of extraneous details we could shove into these APIs, but we're going to start simple to avoid burning unnecessary time in the interview (a common mistake in practice!).

To meet our requirements we only need two APIs: the first API allows us to get availability of items given a location (and maybe a keyword), and the second API allows us to place an order. We'll include pagination in our availability API to avoid overwhelming the client with more data than it needs.

![API](assets/j9pCXxzhIn9e.1kf5g8frbfdw6.svg)

> Note here that we're passing our location to both APIs: before the order can be processed by the backend we'll need to confirm the inventory is available close enough to the user's location to deliver within 1 hour.

## 🏗️ [High-Level Design](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#high-level-design-10-15-minutes)

### 🔎 1) Customers should be able to query availability of items

Let's move to the first requirement: customers should be able to query availability of items by location.

To do this, we have two steps. First, we need to find the DCs that are close enough to deliver in 1 hour. All of our inventory _lives_ in a DC, so we can shortcut having to check every item in our system. Next, once we have the list of serviceable DCs, we can check the inventory of them and return the union to the user. We need each step to be reasonably fast since our end-to-end latency should be less than 100ms.

To find nearby DCs, we can build a simple internal API which takes a LAT and LONG and returns a list of DCs within 1 hour. Let's assume we have a table of DCs with their lat/long. Crudely, we can measure the distance to the user's input with some simple math. A very basic version might use Euclidean distance while a more sophisticated example might use the Haversine formula to take into account the curvature of the Earth. Taking a simple threshold on this query would give us DCs within X distance as the crow flies. This isn't quite satisfying our functional requirement, but we'll come back to this in our deep dive.

![Primitive Nearby Service](assets/V8i_micnRVtZ.3yuzo7_ciqqh_.svg)

Next we need to check the inventory of the DCs we found. We can do this by querying our Inventory table and Items table. Let's assume we're using a Postgres database for these tables which will allow us to join this inventory table with our Item table to get the item name and description before returning with the quantity.

> In many e-commerce systems the "Catalog" is stored separately from the inventory because of the different consumers and workloads. We'll store them in the same database here to make our job easier and to adhere to our requirements, but we might note to our interviewer that we'd ideally separate these, add a search index (like Elasticsearch) to allow searching the catalog, etc.

![Inventory Lookup](assets/1ELIxGJW-Own.0ci0hw183xrcy.svg)

We now have:

1. **Availability Service** handles requests from our users for availability given a specific location.
2. **Nearby Service** syncs with the database of nearby DCs and uses an external "Travel Time Service" to calculate travel times from DCs (potentially including traffic).
3. **Inventory Table** a replicated SQL database table which returns the inventory available for each item and DC.

Putting it all together we have:

![All Together](assets/j0RehZ8stYtb.2aqvri08sr0vz.svg)

When a user makes a request to get availability for items A, B, and C from latitude X and longitude Y, here's what happens:

1. We make a request to the **Availability Service** with the user's location X and Y and any relevant filters.
2. The availability service fires a request to the **Nearby Service** with the user's location X and Y.
3. The nearby service returns us a list of DCs that can deliver to our location.
4. With the DCs available, the availability service query our database with those DC IDs.
5. We sum up the results and return them to our client.

Great! Our availability requirement is (mostly) satisfied.

### 🛒 2) Customers should be able to order items.

The last thing we need to complete our requirements is for us to enable placing orders. For this, we require _strong consistency_ to make sure two users aren't ordering the same item. To do this we need to check inventory, record the order, and update the inventory together atomically.

While latency is not a big concern here (our users will tolerate more latency here than they will on the reads), we definitely want to make sure we're not promising the same inventory to two users. How do we do this?

This idea of ensuring we're not "double booking" is a common one across system design problems. To ensure we don't allow two users to order the same inventory, we need some form of locking. The idea being that we need to "lock" the inventory while we're checking it and recording the order in a such a way that only one user can hold the lock at a time.

We can have separate databases for orders and inventory. When an order to placed we'll lock the relevant inventory records, create the order record, decrement the inventory, and release the lock.

This is a good solution because it allows us to use the best data store for each use case. For example, we can use a key-value store for inventory and a relational database for orders. But ...

It has some nasty failure modes!

- What if our service crashes after we created the order but before we decremented the inventory? A subsequent user might order the inventory we had promised to the first user. We'll need to sweep for these failures and reverse them.
- What if two orders have overlapping inventory requirements? We might deadlock if both User1 and User2 are trying to buy A and B, but User1 has the lock for A and User2 has the lock for B - neither can proceed.

If you go this route you'll need to be able to address each of these failure modes.

By putting both orders and inventory in the same database, we can take advantage of the ACID properties of our Postgres database. Using a singular transaction with isolation level `SERIALIZABLE` we can ensure that the entire transaction is atomic. This means that if two users try to order the same item at the same time, one of them will be rejected. This is because the transaction will fail to commit if the inventory is not available.

![Singular Postgres Transaction](assets/VlfESagGkerQ.0u-d_xi9hx4tb.svg)

While consolidating our data down to a single database has a lot of benefits, it's not without drawbacks. We're partly coupling the scaling of inventory and orders and we can't take advantage of the best data store for each use case.

> When atomicity of transactions is a requirement, it's helpful to have your data colocated in an ACID data store. While it's possible to manage transactions across multiple data stores (and you may want this for other reasons), the additional complexity and overhead to support it is not what we want to focus on during this interview.

By choosing the "great" option and leaning in to our existing Postgres database we can keep our system simple and still meet our requirements. For an order, the process looks like this:

1. The user makes a request to the **Orders Service** to place an order for items A, B, and C.
2. The **Orders Service** makes creates a singular transaction which we submit to our Postgres leader. This transaction:
a. Checks the inventory for items A, B, and C > 0.
b. If any of the items are out of stock, the transaction fails.
c. If all items are in stock, the transaction records the order and updates the status for inventory items A, B, and C to "ordered".
d. A new row is created in the Orders table (and OrderItems table) recording the order for A, B, and C.
e. The transaction is committed.
3. If the transaction succeeds, we return the order to the user.

Viewed as a lifecycle, a single order moves through the atomic transaction like this — either every item is reserved and the order commits, or the whole thing is rejected:

```mermaid
stateDiagram-v2
    [*] --> Requested: user places order for A, B, C
    Requested --> Checking: SERIALIZABLE transaction opens
    Checking --> Rejected: any item out of stock
    Checking --> Recorded: all items in stock, inventory marked ordered
    Recorded --> Confirmed: transaction commits
    Confirmed --> [*]
    Rejected --> [*]
```

There are some downsides to this setup. In particular, if any of the items become unavailable in the users order the entire order fails. We'll want to return a more meaningful error message to the user in this case, but this is preferable to succeeding in an order that might not make sense (e.g. a device and its battery).

### 🧩 Putting it all Together

With the two approaches listed, we can now pull everything together for a solution to our problem:

![Initial Solution](assets/FF3Fx_9CtojI.0v_nr5exerb7k.svg)

We have three services, one for Availability requests, one for Orders, and a shared service for Nearby DCs. Both our Availability and Orders service use the Nearby service to look up DCs that are close enough to the user. We have a singular Postgres database for inventory and orders, partitioned by region. Our Availability service reads via read replicas, our Orders service writes to the leader using atomic transactions to avoid double writes. A great foundation!

## 🔬 Deep Dives

### 🚗 1) Make availability lookups incorporate traffic and drive time

So far our system is only determining nearby DCs based on a simple distance calculation. But if our DC is over a river, or a border, it may be close in miles but not close in drive time. Further, traffic might influence the travel times. Since our functional requirements mandate 1 hour of drive time, we'll need something more sophisticated. What can we do?

We can put all the lat/long of our DC into a table, then measure the distance to the user’s input with some simple math. A very basic version might use Euclidean distance while a more sophisticated example might use the Haversine formula to take into account the curvature of the Earth. Taking a simple threshold on this query would give us DCs within X as the crow flies.

![Simple SQL Distance](assets/26q6WmtV5fw3.1k4zx6h3t_li4.svg)

- This is a very simple approach which doesn’t take into account traffic, road conditions, etc. It also doesn’t take into account the fact that we might have multiple DCs in the same city.

Since our DCs are rarely going to change (they're buildings!), we can sync periodically (like every 5 minutes) from a DC table to memory of our service. We can use a travel time estimation service to find the travel times from our input location to each of our DCs by iterating over all of them.

![Travel Time Estimation Service](assets/3bR15f6CjJIP.31v6elr1vth-f.svg)

We're making far too many queries to the travel time estimation service. Most of the DCs we're querying aren't close enough to ever plausibly be delivered in 1 hour.

We build on the previous solution to sync periodically (like every 5 minutes) from a DC table to memory of our service. When an input comes in, we can prune down the "candidate" DCs by taking a fixed radius (say 60 miles, the most optimistic distance we could drive over in 1 hour) and limiting ourselves to only evaluating those. We'll take these restricted candidates and then pass to the external travel time service to create our final estimate.

![Travel Time Against Nearby DCs](assets/ck2dd8gZP3z_.25ld0eqkrw2x0.svg)

The nearby-DC lookup evolves in three steps, each fixing the weakness of the last:

```mermaid
graph LR
    P["Straight-line distance<br/>Euclidean / Haversine<br/>ignores traffic and roads"] --> Q["Sync DC table to memory<br/>call travel-time service<br/>for every DC"]
    Q -->|"too many external calls"| R["Prune by fixed radius<br/>~60 miles, then travel-time<br/>only on candidate DCs"]
    style P fill:#FCE5EA
    style Q fill:#FFF6C9
    style R fill:#DDF3EC
```

### 📈 2) Make availability lookups fast and scalable

Currently, once we have nearby DCs we use those DCs to look up availability directly from our database. This introduces a lot of load onto our database. Let's briefly detour into some estimates to figure out how much throughput we might expect.

> Using quantitative estimation where you've spotted a potential bottleneck can significantly improve your interview performance. It gives you and your interviewer a common set of data from which to weigh tradeoffs and it shows you're able to make reasonable assumptions about the system.

To figure out how many queries for availability we might have, we'll back in from our orders/day requirement which we set at 10m orders per day. All-in, we might estimate that each user will look at 10 pages across search, the homepage, etc. before purchasing 1 item. In addition, maybe only 5% of these users will end up buying where the rest are just shopping.

```
Queries: 10M orders/day / (100k seconds/day) * 10 / 0.05 = 20k queries/second
```

This is pretty sizeable number of queries per second. We clearly need to think about how we can scale this. What do we do?

The scaling journey for availability reads walks from hitting the database directly to a cached, partitioned, replica-backed design:

```mermaid
graph LR
    A["Query Postgres directly<br/>~20k queries/sec"] -->|"heavy DB load"| B["Add Redis cache<br/>low TTL ~1 min<br/>Order Service expires entries"]
    B --> C["Partition by region ID<br/>first 3 zip digits<br/>+ read replicas for availability"]
    style A fill:#FCE5EA
    style B fill:#FFF6C9
    style C fill:#DDF3EC
```

Local delivery services like Gopuff demonstrate classic **scaling reads** patterns where inventory queries vastly outnumber actual purchases. With 20k queries/second for availability checks but only occasional inventory updates, aggressive caching with short TTLs becomes critical.

We can add a Redis instance to our setup. Our availability service can query the cache for a given set of inputs and, if the cache hits, return that result. If the cache misses we'll do a lookup on the underlying database and then write the results into the cache. Setting a low TTL (e.g. 1 minute) ensures that these results are fresh.

![Inventory Through Cache](assets/vmHrGKtRMLF7.1y4mmctf_-c1x.svg)

We need to ensure that the cache is always up to date with the inventory table. Our Order Service will need to expire affected cache entries when it writes to the inventory table.

Since we only ever read inventory from a nearby collection of DC’s, we can group them together with a region ID using the first 3 digits of their zipcode. Then we can partition our inventory based on this region IDs. This means all queries will go to mostly 1 or 2 partitions rather than the entire inventory dataset.

We can also use read replicas for availability since we can tolerate a small amount of inconsistency. Our orders need to be strongly consistent, so those transactions need to be sent to the Postgres leader, but our availability queries can go to our read replicas.

![Postgres Read Replicas and Partitioning](assets/0aSFMFWnP1kg.2cfxxh_b3356f.svg)

We'll need to manage the sizing of our replicas to balance with traffic. We'll also need to manage the partitioning of our data to ensure that we're not overloading any one replica.

By choosing the "great" solutions for both challenges we net out with a solution that looks something like this:

![Final Nearby Service](assets/4FgaR9e104m2.23dsz1fz0ew8c.svg)

## 🎤 [What is Expected at Each Level?](https://www.hellointerview.com/blog/the-system-design-interview-what-is-expected-at-each-level)

Your interviewer may even have you go deeper on specific sections, or ask follow-up questions. What might you expect in an actual assessment?

### Mid-Level

**Breadth vs. Depth**: A mid-level candidate will be mostly focused on breadth. As an approximation, you’ll show 80% breadth and 20% depth in your knowledge. You should be able to craft a high-level design that meets the functional requirements you've defined, but the optimality of your solution will be icing on top rather than the focus.
**Probing the Basics**: Your interviewer spend some time probing the basics to confirm that you know what each component in your system does. For example, if you use DynamoDB, expect to be asked about the indexes available to you. Your interviewer will not be taking anything for granted with respect to your knowledge.
**Mixture of Driving and Taking the Backseat**: You should drive the early stages of the interview in particular, but your interviewer won't necessarily expect that you are able to proactively recognize problems in your design with high precision. Because of this, it’s reasonable that they take over and drive the later stages of the interview while probing your design.
**The Bar for GoPuff**: For this question, interviewers expect a mid-level candidate to have clearly defined the API endpoints and data model, and created both routes: availability and orders. In instances where the candidate uses a “Bad” solution, the interviewer will expect a good discussion but not that the candidate immediately jumps to a great (or sometimes even good) solution.

### Senior

**Depth of Expertise**: As a senior candidate, your interviewer expects a shift towards more in-depth knowledge — about 60% breadth and 40% depth. This means you should be able to go into technical details in areas where you have hands-on experience.
**Advanced System Design**: You should be familiar with advanced system design principles. Certain aspects of this problem should jump out to experienced engineers (read volume, trivial partitioning) and your interviewer will be expecting you to have reasonable solutions.
**Articulating Architectural Decisions**: Your interviewer will want you to clearly articulate the pros and cons of different architectural choices, especially how they impact scalability, performance, and maintainability. You should be able to justify your decisions and explain the trade-offs involved in your design choices.
**Problem-Solving and Proactivity**: You should demonstrate strong problem-solving skills and a proactive approach. This includes anticipating potential challenges in your designs and suggesting improvements. You need to be adept at identifying and addressing bottlenecks, optimizing performance, and ensuring system reliability.
**The Bar for GoPuff**: For this question, a senior candidate is expected to speed through the initial high level design so we can spend time discussing, in detail, how to optimize the critical paths. Senior candidates would be expected to have optimized solutions for both the atomic transactions of the orders service as well as the scaling of the availability service.

### Staff+

**Emphasis on Depth**: As a staff+ candidate, the expectation is a deep dive into the nuances of system design — the interviewer is looking for about 40% breadth and 60% depth in your understanding. This level is all about demonstrating that "been there, done that" expertise. You should know which technologies to use, not just in theory but in practice, and be able to draw from your past experiences to explain how they’d be applied to solve specific problems effectively. Your interviewer knows you know the small stuff (REST API, data normalization, etc) so you can breeze through that at a high level so we have time to get into what is interesting.
**High Degree of Proactivity**: At this level, your interviewer expects an exceptional degree of proactivity. You should be able to identify and solve issues independently, demonstrating a strong ability to recognize and address the core challenges in system design. This involves not just responding to problems as they arise but anticipating them and implementing preemptive solutions.
**Practical Application of Technology**: You should be well-versed in the practical application of various technologies. Your experience should guide the conversation, showing a clear understanding of how different tools and systems can be configured in real-world scenarios to meet specific requirements.
**Complex Problem-Solving and Decision-Making**: Your problem-solving skills should be top-notch. This means not only being able to tackle complex technical challenges but also making informed decisions that consider various factors such as scalability, performance, reliability, and maintenance.
**Advanced System Design and Scalability**: Your approach to system design should be advanced, focusing on scalability and reliability, especially under high load conditions. This includes a thorough understanding of distributed systems, load balancing, caching strategies, and other advanced concepts necessary for building robust, scalable systems.
**The Bar for GoPuff**: For a staff+ candidate, expectations are set high regarding depth and quality of solutions, particularly for the complex scenarios discussed earlier. Your interviewer will be looking for you to be diving deep into at least 2-3 key areas, showcasing not just proficiency but also innovative thinking and optimal solution-finding abilities. They should show unique insights for at least a couple follow-up questions of increasing difficulty. A crucial indicator of a staff+ candidate's caliber is the level of insight and knowledge they bring to the table. A good measure for this is if the interviewer comes away from the discussion having gained new understanding or perspectives.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **Availability is a union, not a single lookup.** Find the DCs that can deliver within 1 hour first, then sum their inventory — keeping the whole path under 100ms.
- **Nearby-DC lookup evolves for correctness and cost.** Straight-line distance (Euclidean/Haversine) becomes radius-pruned candidates passed to an external travel-time service, so you don't waste calls on DCs that could never deliver in time.
- **Orders demand strong consistency.** Colocating orders and inventory in one Postgres database and using a single `SERIALIZABLE` transaction prevents double-booking — sidestepping the deadlocks and orphaned-lock failure modes of manual cross-store locking.
- **Reads vastly outnumber writes** (~20k availability QPS derived from 10m orders/day). Scale reads with a short-TTL Redis cache (invalidated by the Order Service), region partitioning by the first 3 zip digits, and read replicas for availability while orders write to the leader.
- **One ACID datastore is a deliberate trade-off.** It simplifies atomicity but couples the scaling of orders and inventory and forgoes picking the best-fit store per workload.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What is a geospatial index, and why is an ordinary B-tree index on latitude not enough to find nearby DCs?</summary>

A B-tree sorts values along one dimension. An index on latitude finds every DC in a band such as 40.6 to 40.8 degrees, a strip that circles the globe, and the database must then filter that whole strip by longitude. A second index on longitude only adds a second strip. A **geospatial index** groups points that are close in both dimensions at once: a geohash or quadtree splits the map into cells, and an R-tree (the structure behind a PostGIS GiST index) nests bounding rectangles and runs the exact distance or containment test only on the candidates it returns. With 10k DCs, this design can scan an in-memory list instead, which is why the Nearby Service syncs the DC table into memory and prunes by radius.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · A customer orders A, B and C just as B sells out. What should happen, and which database property makes it happen?</summary>

The whole order is rejected. **Atomicity**, the A in ACID, means the steps of one transaction (check stock, mark the inventory "ordered", insert the order and order items) commit together or not at all. A partial order might make no sense, such as a device without its battery, and a crash halfway through leaves no half-written order behind. The user should get a clear error that names the missing item.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What does <code>SERIALIZABLE</code> isolation guarantee, and what must the application do in return?</summary>

It guarantees that concurrent transactions that commit have the same effect as if they had run **one at a time** in some order. So two orders that both read "1 left" cannot both commit: Postgres detects the conflict and aborts one with a serialization failure (SQLSTATE `40001`). The application must catch that error and retry the whole transaction. On the retry it sees the item gone and rejects the order. The cost is retries under contention and some tracking overhead, which is why a weaker level with explicit row locks is a common alternative.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What is a read replica, and why can availability reads use one when orders cannot?</summary>

A **read replica** is a copy of the database that replays the leader's write log and serves read-only queries. Replication is usually asynchronous, so a replica lags the leader and the same query on both can briefly return different results. The Postgres docs call the standby's data eventually consistent with the primary. That is fine for browsing, where a count a few seconds old commits to nothing. An order must check and change the current stock, so it goes to the leader.

</details>

### 📐 Requirements and Data Model

<details>
<summary><strong>Q5 · Mid</strong> · What are the functional and non-functional requirements, and which one drives the hardest design choice?</summary>

Functionally: query item availability deliverable within 1 hour by location (the union of nearby DC inventory), and order several items at once. Non-functionally: availability under 100ms, strongly consistent ordering, 10k DCs and 100k items, and O(10m) orders per day. The strong consistency on ordering (no two customers buy the same physical product) drives the transaction design, while the 100ms target drives the read-scaling work.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · Why separate <code>Item</code> from <code>Inventory</code>?</summary>

`Item` is the catalog type customers see (Cheetos). `Inventory` is a physical instance at a specific DC. Think class versus instance. Availability sums `Inventory` for an `Item` across the DCs near the user, and an order reserves actual `Inventory` rows.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · Why does the order API also take the user's location?</summary>

Before processing, the backend must confirm the inventory is close enough to deliver within 1 hour. The browse result may be stale, or the user may have moved. The Orders Service uses the Nearby Service just like availability does.

</details>

### 📍 Availability and Nearby DCs

<details>
<summary><strong>Q8 · Senior</strong> · How do you find the DCs that can deliver within an hour, and why not straight-line distance?</summary>

Straight-line math (Euclidean or Haversine) ignores rivers, borders, roads and traffic, so a DC can be close in miles but far in drive time. The better design syncs the DC table into service memory every ~5 minutes since DCs rarely change, prunes candidates with a fixed radius (about 60 miles, the most optimistic distance in an hour), and sends only those candidates to an external travel-time service. Calling the travel-time service for every DC makes far too many external calls.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Estimate the availability query rate.</summary>

Work back from 10m orders per day. Assume each buyer views 10 pages before buying, and only 5% of shoppers buy. That gives `10M / 100k seconds * 10 / 0.05`, about 20k queries per second. That clearly needs caching and replicas, because reads vastly outnumber orders.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · How do you scale availability reads to 20k QPS within 100ms?</summary>

Three layers. A **Redis cache** with a short TTL (about 1 minute), where the Order Service expires affected entries when it writes inventory. **Partitioning** inventory by a region ID made of the first 3 digits of the zip code, so a query touches mostly 1 or 2 partitions. And **read replicas** for availability, since small inconsistency is tolerable there.

</details>

<details>
<summary><strong>Q11 · Staff</strong> · A customer sees an item as available, then the order fails. Is that a bug?</summary>

No, it is the designed trade-off. Availability reads use a cache with a ~1 minute TTL and read replicas, so they are slightly stale on purpose. The order path goes to the Postgres leader in a transaction and is the source of truth. The system should return a clear error on a failed order, and the cache invalidation by the Order Service narrows the window of staleness.

</details>

<details>
<summary><strong>Q12 · Staff</strong> · The Order Service deletes the cache key on every commit, yet shoppers still see the old count for a full TTL. Why?</summary>

The delete races the replica. The next read misses, refills the cache from a read replica that has not yet replayed the commit, and stores the stale count for another full TTL. Two concurrent refills can also land out of order. Fixes:

- Refill from the leader for a short window after a write, or delete the key a second time once replication has caught up.
- Reject a refill that started before the delete. Facebook's memcache **leases** do this: a delete invalidates the token the refill needs.

The TTL caps the damage, and the order path re-checks stock, so this costs freshness, not correctness.

</details>

### 🛒 Ordering and Consistency

<details>
<summary><strong>Q13 · Senior</strong> · How do you prevent two customers from buying the last item?</summary>

Put orders and inventory in the same Postgres database and run check stock, mark inventory "ordered" and insert the order and order items in one transaction at `SERIALIZABLE` isolation on the leader. If two transactions race for the same item, Postgres aborts one with a serialization failure. The service retries it, the retry sees the item gone, and that customer is rejected. A common alternative is `SELECT ... FOR UPDATE` on the inventory rows at the default isolation, locking rows in a fixed order (for example by ID) so two orders cannot deadlock.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · Why not keep inventory in a key-value store and orders in a relational database with locks?</summary>

You get the best store per workload, but the failure modes are nasty. A crash after creating the order but before decrementing inventory lets the next user buy what was promised, so you need sweeping to reverse it. Two orders needing A and B can **deadlock** if each holds one lock. Cross-store transactions are possible, but their complexity is not worth it when one database can hold both.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · The app times out on <code>POST /orders</code> and retries. How do you stop the order being placed twice?</summary>

Make the request **idempotent**. The client generates an idempotency key, such as a UUID, once per checkout and sends it with every retry. The server stores the key with a unique constraint inside the same transaction that writes the order. A retry that finds the key returns the saved order instead of decrementing stock again. Stripe's API works this way: it saves the first result for a key and returns it on retries. Keys expire after a while (24 hours at Stripe), so the window must outlast any realistic retry.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · One Postgres database holds both inventory and orders. When does that stop working, and how would you evolve it?</summary>

Do the math first: 10m orders a day is about 100 order transactions per second, comfortable for one leader, while the heavy traffic is reads, which replicas and the cache absorb. The real costs are that inventory and orders scale together and you cannot pick the best store for each, which atomicity and simplicity pay for. If writes ever outgrow one leader, shard inventory and orders together by region, since an order only touches DCs near the customer, so most transactions stay on one shard. An order that spans DCs in two regions then needs a cross-shard transaction or a rule to fulfil it from one region.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · Every availability request depends on the external travel-time service. What happens when it is slow or down?</summary>

Without a plan, a slow dependency breaks the 100ms target and an outage breaks availability entirely. Put a tight timeout and a circuit breaker on the call. Cache travel times per small area and DC, since DCs never move and traffic changes slowly, so most requests skip the call. When the service is unavailable, fall back to the radius estimate with a tighter, conservative radius, so you show slightly fewer DCs rather than promise deliveries you cannot make. The order path should re-check reachability, so a stale estimate never becomes a broken promise.

</details>

### 📖 Sources

- PostgreSQL, [Transaction Isolation](https://www.postgresql.org/docs/current/transaction-iso.html). Defines `SERIALIZABLE` as equivalent to running transactions one at a time, and says applications must retry on serialization failure.
- PostgreSQL, [Hot Standby](https://www.postgresql.org/docs/current/hot-standby.html). Explains that a standby lags the primary, so a read replica's data is eventually consistent.
- PostGIS workshop, [Spatial Indexing](https://postgis.net/workshops/postgis-intro/indexing.html). How an R-tree indexes bounding boxes instead of values, and runs the exact test only on the candidates.
- Nishtala et al., [Scaling Memcache at Facebook](https://www.usenix.org/system/files/conference/nsdi13/nsdi13-final170_update.pdf). Stale sets, leases, and why refilling a cache from a lagging replica caches stale data.
- Stripe, [Idempotent requests](https://docs.stripe.com/api/idempotent_requests). How an idempotency key makes a retried POST safe, and how long keys are kept.

## 📚 Related Concepts

- [Scaling Reads](../Patterns/ScalingReads.md) — the cache, replica, and partition progression this design applies to availability queries.
- [Dealing with Contention](../Patterns/DealingWithContention.md) — locking strategies and avoiding double-booking.
- [Distributed Locking](../../CoreConcepts/DistributedLocking.md) — the locking failure modes (deadlocks, orphaned locks) the single-transaction approach avoids.
- [Postgresql](../DeepDives/Postgresql.md) — the ACID datastore and `SERIALIZABLE` transactions behind orders.
- [Redis](../DeepDives/Redis.md) — the in-memory cache fronting availability reads.
- [Sharding](../../CoreConcepts/Sharding.md) — region-based partitioning of the inventory dataset.
- [Proximity Search](../DeepDives/ProximitySearch.md) — locating nearby DCs by latitude/longitude.
