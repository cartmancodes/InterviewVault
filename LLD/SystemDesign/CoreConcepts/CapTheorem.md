# ⚖️ CAP Theorem

Master the fundamental tradeoffs between consistency and availability in distributed systems.

> **Overview**: CAP theorem states that a distributed system can guarantee only two of three properties — Consistency, Availability, and Partition tolerance. Because network partitions are unavoidable in the real world, the practical decision collapses to a single question: do you prioritize consistency or availability *when a partition occurs*? Getting this right belongs at the very top of the non-functional requirements discussion in a system design interview.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [What is CAP Theorem?](#what-is-cap-theorem)
- [Understanding CAP Theorem Through an Example](#understanding-cap-theorem-through-an-example)
- [CAP Theorem in System Design Interviews](#cap-theorem-in-system-design-interviews)
- [Advanced CAP Theorem Considerations](#advanced-cap-theorem-considerations)
- [Conclusion](#conclusion)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Imagine one guestbook kept by two librarians, one in the USA and one in Europe. They normally phone each other after every signature so both copies match. One day the phone line goes down (a **network partition**). A visitor in Europe asks for the latest entry, and the local librarian has two honest answers. "Come back when the line is fixed" never shows anything that might be wrong, which is choosing **consistency**. "Here is what I have, it may be a few minutes old" always answers, which is choosing **availability**. There is no third answer where both copies agree while the line is dead. For a guestbook name, stale beats an error. For "is this the last seat on the flight?", you would rather refuse than sell it twice.

```mermaid
flowchart LR
    L1["Librarian in the USA<br/>(node)"] -.->|"phone line down"| L2["Librarian in Europe<br/>(node)"]
    V["Visitor asks for the latest entry<br/>(read request)"] --> L2
    L2 --> A["Come back later<br/>(choose consistency)"]
    L2 --> B["Maybe stale answer<br/>(choose availability)"]
    style L1 fill:#e1f5ff
    style L2 fill:#e1f5ff
    style V fill:#f3e5f5
    style A fill:#FFB6C1
    style B fill:#90EE90
```

## 🎯 What is CAP Theorem?

At its core, CAP theorem states that in a distributed system, you can only have two out of three of the following properties:

- **Consistency**: All nodes see the same data at the same time. When a write is made to one node, all subsequent reads from any node will return that updated value.
- **Availability**: Every request to a non-failing node receives a response, without the guarantee that it contains the most recent version of the data.
- **Partition Tolerance**: The system continues to operate despite arbitrary message loss or failure of part of the system (i.e., network partitions between nodes).

> ⚠️ Note that consistency in the context of the CAP theorem is quite different from the consistency guaranteed by ACID databases. Confusing, I know.

Here's the key insight that makes CAP theorem much simpler to reason about in interviews: In any distributed system, partition tolerance is a must. Network failures will happen, and your system needs to handle them.

This means that in practice, CAP theorem really boils down to a single choice: Do you prioritize consistency or availability when a network partition occurs?

Let's explore what this means through a practical example.

## 🔎 Understanding CAP Theorem Through an Example

Imagine you're running a website with two servers - one in the USA and one in Europe. When a user updates their public profile (let's say their display name), here's what happens:

1. User A connects to their closest server (USA) and updates their name
2. This update is replicated to the server in Europe
3. When User B in Europe views User A's profile, they see the updated name

![Basic Replication](assets/kDCiksyGIusv.1b9ceu0wl0-ni.svg)

Everything works smoothly until we encounter a network partition - the connection between our USA and Europe servers goes down. Now we have a critical decision to make:

When User B tries to view User A's profile, should we:

- Option A: Return an error because we can't guarantee the data is up-to-date (choosing consistency)
- Option B: Show potentially stale data (choosing availability)

![Network Partition](assets/ui_Mdimd0FfA.29o8_fa8_bcar.svg)

This is where CAP theorem becomes practical - we must choose between consistency and availability.

In the case, the answer is rather clear: we would rather show a user in Europe the old name of User A, rather than show an error. Seeing a stale name is better than seeing no name at all.

Let's look at some other real-world examples of this choice:

### When to Choose Consistency

Some systems absolutely require consistency, even at the cost of availability:

1. **Ticket Booking Systems**: Imagine if User A booked seat 6A on a flight, but due to a network partition, User B sees the seat as available and books it too. You'd have two people showing up for the same seat!
2. **E-commerce Inventory**: If Amazon has one toothbrush left and the system shows it as available to multiple users during a network partition, they could oversell their inventory.
3. **Financial Systems**: Stock trading platforms need to show accurate, up-to-date order books. Showing stale data could lead to trades at incorrect prices.

### When to Choose Availability

The majority of systems can tolerate some inconsistency and should prioritize availability. In these cases, eventual consistency is fine. Meaning, the system will eventually become consistent, but it may take a few seconds or minutes.

1. **Social Media**: If User A updates their profile picture, it's perfectly fine if User B sees the old picture for a few minutes.
2. **Content Platforms (like Netflix)**: If someone updates a movie description, showing the old description temporarily to some users isn't catastrophic.
3. **Review Sites (like Yelp)**: If a restaurant updates their hours, showing slightly outdated information briefly is better than showing no information at all.

> 💡 The key question to ask yourself is: "Would it be catastrophic if users briefly saw inconsistent data?" If the answer is yes, choose consistency. If not, choose availability.

## 🎤 CAP Theorem in System Design Interviews

Understanding CAP theorem matters because it should be one of the first things you discuss in a system design interview as it will have a meaningful impact on how you design your system.

In a system design interview, you typically begin by:

1. Aligning on functional requirements (features)
2. Defining non-functional requirements (system qualities)

When discussing non-functional requirements, CAP theorem should be your starting point. You need to ask the all important question: "Does this system need to prioritize consistency or availability?"

The choice cascades directly into your architecture and technology selection:

```mermaid
graph TB
    P["Network partition<br/>occurs"] --> Q{"Prioritize<br/>consistency or<br/>availability?"}
    Q -->|"catastrophic if<br/>users see stale data"| C["Consistency"]
    Q -->|"stale data is<br/>tolerable"| A["Availability"]

    subgraph "Consistency-first design"
        C --> C1["Distributed transactions<br/>two-phase commit"]
        C --> C2["Single-node solution<br/>single source of truth"]
        C --> C3["RDBMS · Google Spanner<br/>DynamoDB (strong mode)"]
    end

    subgraph "Availability-first design"
        A --> A1["Multiple read replicas<br/>async replication"]
        A --> A2["Change Data Capture<br/>(CDC)"]
        A --> A3["Cassandra · Redis clusters<br/>DynamoDB (multi-AZ)"]
    end

    style P fill:#FCE5EA
    style Q fill:#FFF6C9
    style C fill:#DDF3EC
    style A fill:#DDF3EC
    style C3 fill:#EAF5FD
    style A3 fill:#EAF5FD
```

If you prioritize consistency, your design might include:

- **Distributed Transactions**: Ensuring multiple data stores (like cache and database) remain in sync through two-phase commit protocols. This adds complexity but guarantees consistency across all nodes. This means users will likely experience higher latency as the system ensures data is consistent across all nodes.
- **Single-Node Solutions**: Using a single database instance to avoid propagation issues entirely. While this limits scalability, it eliminates consistency challenges by having a single source of truth.
- **Technology Choices**:
  - Traditional RDBMSs ([PostgreSQL](https://www.hellointerview.com/learn/system-design/deep-dives/postgres), MySQL)
  - Google Spanner
  - [DynamoDB](https://www.hellointerview.com/learn/system-design/deep-dives/dynamodb) (in strong consistency mode)

On the other hand, if you prioritize availability, your design can include:

- **Multiple Replicas**: Scaling to additional read replicas with asynchronous replication, allowing reads to be served from any replica even if it's slightly behind. This improves read performance and availability at the cost of potential staleness.
- **Change Data Capture (CDC)**: Using CDC to track changes in the primary database and propagate them asynchronously to replicas, caches, and other systems. This allows the primary system to remain available while updates flow through the system eventually.
- **Technology Choices**:
  - [Cassandra](https://www.hellointerview.com/learn/system-design/deep-dives/cassandra)
  - [DynamoDB](https://www.hellointerview.com/learn/system-design/deep-dives/dynamodb) (in multiple availability zone configuration)
  - [Redis](https://www.hellointerview.com/learn/system-design/deep-dives/redis) clusters

> 💡 Most modern distributed databases offer configuration options for both consistency and availability. The key is understanding which to choose for your use case.

## 🔬 Advanced CAP Theorem Considerations

> 📖 If you're a junior or mid-level candidate, the previous sections are sufficient for most interviews. The following section covers more advanced concepts that might be relevant for senior and staff-level discussions.

As systems grow in complexity, the choice between consistency and availability isn't always binary. Modern distributed systems often require nuanced approaches that vary by feature and use case. Let's explore these advanced considerations.

Real-world systems frequently need both availability and consistency - just for different features. Let's look at two examples:

#### Example 1: Ticketmaster

[Ticketmaster](https://www.hellointerview.com/learn/system-design/problem-breakdowns/ticketmaster) needs different consistency models for different features within the same system:

- **Booking a seat at an event**: Requires strong consistency to prevent double-booking as we discussed in the previous section.
- **Viewing event details**: Can prioritize availability (showing slightly outdated event descriptions is acceptable)

In an interview, you might say: "For this ticketing system, I'll prioritize consistency for booking transactions but optimize for availability when users are browsing and viewing events."

#### Example 2: Tinder

Similarly, [Tinder](https://www.hellointerview.com/learn/system-design/problem-breakdowns/tinder) has mixed requirements:

- **Matching**: Needs consistency. If both users swipe right at about the same time, they should both see the match immediately.
- **Viewing a users profile**: Can prioritize availability. Seeing a slightly outdated profile picture is acceptable if a user just updated their image.

In an interview, you might say: "For this dating app, I'll prioritize consistency for matching but optimize for availability when users are viewing profiles."

### Different Levels of Consistency

When discussing consistency in CAP theorem, people usually mean strong consistency - where all reads reflect the most recent write. However, understanding the spectrum of consistency models can help you make more nuanced design decisions:

```mermaid
graph LR
    S["Strong<br/>all reads = latest write<br/>most expensive"] --> CA["Causal<br/>related events<br/>stay ordered"]
    CA --> RY["Read-your-own-writes<br/>you see your own<br/>updates immediately"]
    RY --> EV["Eventual<br/>converges over time<br/>most relaxed"]

    style S fill:#FCE5EA
    style CA fill:#FFF6C9
    style RY fill:#FFF6C9
    style EV fill:#DDF3EC
```

**Strong Consistency**: All reads reflect the most recent write. This is the most expensive consistency model in terms of performance, but is necessary for systems that require absolute accuracy like bank account balances. This is what we have been discussing so far.

**Causal Consistency**: Related events appear in the same order to all users. This ensures logical ordering of dependent actions, such as ensuring comments on a post must appear after the post itself.

**Read-your-own-writes Consistency**: Users always see their own updates immediately, though other users might see older versions. This is commonly used in social media platforms where users expect to see their own profile updates right away.

**Eventual Consistency**: The system will become consistent over time but may temporarily have inconsistencies. This is the most relaxed form of consistency and is often used in systems like DNS where temporary inconsistencies are acceptable. This is the default behavior of most distributed databases and what we are implicitly choosing when we prioritize availability.

## 📝 Conclusion

CAP theorem is important. It sets the stage for how you approach your design in an interview and should not be overlooked.

But it doesn't need to be complicated. Just ask yourself: "Does every read need to read the most recent write?" If the answer is yes, you need to prioritize consistency. If the answer is no, you can prioritize availability.

Answer the question below to find your gaps.

Get a quick-reference sheet for this topic, perfect for last-minute review.

## 🎓 Key Takeaways

- **Partition tolerance is non-negotiable** in any distributed system — network failures are a given, so CAP really reduces to a *binary choice between consistency and availability during a partition*.
- **Ask one question**: "Would it be catastrophic if users briefly saw inconsistent data?" Yes → consistency (ticket booking, inventory, financial systems). No → availability (social media, content platforms, review sites).
- **CAP consistency ≠ ACID consistency** — a common source of confusion; CAP consistency is about all nodes agreeing on the latest value.
- **The choice drives your architecture**: consistency-first leans on distributed transactions, single-node designs, and RDBMS/Spanner/DynamoDB-strong; availability-first leans on read replicas, CDC, and Cassandra/Redis clusters/DynamoDB multi-AZ.
- **It's not always binary** — mature systems mix models per feature (Ticketmaster: consistent bookings, available browsing; Tinder: consistent matching, available profiles).
- **Consistency is a spectrum** — strong → causal → read-your-own-writes → eventual — pick the weakest model your requirements can tolerate to buy back performance and availability.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🎯 The Core Trade-off

<details>
<summary><strong>Q1 · Mid</strong> · CAP says you get only two of three properties. Why do interviewers treat it as a choice between just consistency and availability?</summary>

Because **partition tolerance** is a must in any distributed system: network failures will happen and the system has to keep operating through them. That leaves one real decision, made when a partition occurs: do you prioritize **consistency** (all reads return the latest write) or **availability** (every request to a non-failing node gets a response, possibly stale)?

</details>

<details>
<summary><strong>Q2 · Mid</strong> · Is "consistency" in CAP the same as the consistency in ACID?</summary>

No, they are different. **CAP consistency** is about all nodes agreeing on the latest value, so a read after a write returns that write from any node. ACID consistency is about a transaction moving the database from one valid state to another. The page calls the naming confusing, so say which one you mean when you use the word.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · A site has servers in the USA and Europe, and the link between them breaks. A European user views a profile that was just renamed in the USA. What do you show, and why?</summary>

Show the **old name** (choose availability). Seeing a stale name is better than seeing no name, and the replica catches up when the partition heals. Contrast that with seat 6A on a flight: if a partitioned replica shows it as free and sells it again, two people show up for one seat. The ask-yourself question is whether it would be catastrophic if users briefly saw inconsistent data. If yes, choose consistency. If not, choose availability.

</details>

### 🏗️ Design Consequences

<details>
<summary><strong>Q4 · Senior</strong> · You decide the system must be consistent. What does the design look like, and what does it cost?</summary>

Options are **distributed transactions** such as two-phase commit across stores like the cache and database, or a **single-node** database with one source of truth. Technologies include traditional RDBMSs (PostgreSQL, MySQL), Google Spanner and DynamoDB in strong consistency mode. The costs are higher latency, since the system makes sure all nodes agree before answering, and for the single node, limited scalability. The benefit is that propagation problems disappear or stay bounded.

</details>

<details>
<summary><strong>Q5 · Senior</strong> · You decide availability matters more. What do you build, and what do users experience?</summary>

Use **read replicas with asynchronous replication**, so reads can be served from any replica even if it lags. Use **Change Data Capture (CDC)** to propagate changes from the primary to replicas, caches and other systems asynchronously, so the primary stays available. Technology examples are Cassandra, Redis clusters and DynamoDB with its default eventually consistent reads (or global tables replicating across regions). Users may see **stale data** for seconds or minutes, which is eventual consistency. It is the default of most distributed databases, and what you implicitly choose when you favor availability.

</details>

<details>
<summary><strong>Q6 · Senior</strong> · For a ticketing system like Ticketmaster, do you pick CP or AP?</summary>

Both, per feature. **Booking a seat** needs strong consistency to prevent double-booking. **Viewing event details** can favor availability, because a slightly outdated description is acceptable. A good interview line is "consistency for booking transactions, availability for browsing". The same pattern fits Tinder: matching is consistent (two users who swipe right at about the same time should both see the match) while profile viewing is available.

</details>

<details>
<summary><strong>Q7 · Staff</strong> · An interviewer asks "is your database CP or AP?" and you are using DynamoDB. How do you answer?</summary>

Say it is a configuration choice, not a fixed label. Most modern distributed databases offer options for both consistency and availability. DynamoDB reads are **eventually consistent by default**, which favors availability and costs half the read capacity, and you can ask for a **strongly consistent read** per request on the paths that need it. Every DynamoDB table already replicates across three availability zones, so "multi-AZ" is not the availability switch; the read setting is. So the real answer ties back to the requirement: per feature, ask whether stale reads would be catastrophic, then choose the setting and say what it costs in latency or staleness.

</details>

### 🎚️ The Consistency Spectrum and the Interview

<details>
<summary><strong>Q8 · Senior</strong> · Name the consistency models between strong and eventual, and give a use case for each.</summary>

From strictest to most relaxed: **strong** (all reads reflect the latest write, the most expensive, needed for things like bank balances), **causal** (related events appear in the same order for everyone, such as a comment never appearing before its post), **read-your-own-writes** (you see your own updates immediately, though others may see older versions, common for profile edits on social media) and **eventual** (converges over time, as in DNS). Pick the weakest model your requirements tolerate, so you buy back performance and availability.

</details>

<details>
<summary><strong>Q9 · Staff</strong> · Users on a social app edit their profile photo and then see the old one after refresh, but strong consistency for everyone is too expensive. What do you do?</summary>

You do not need strong consistency, only **read-your-own-writes**: the author sees their own update immediately while other users may see the old photo for a while (eventual consistency). That keeps the system available and fast for everyone else. The page does not detail the mechanism, but the standard ones are: route a user's reads to the **primary** for a short window after they write (for example, a few seconds tracked in their session), or have the client remember the write's version or timestamp and only accept a replica that has caught up to it. The point of the answer is choosing the weakest model that fixes the visible problem.

</details>

<details>
<summary><strong>Q10 · Staff</strong> · Partitions are rare. If the network is healthy almost all the time, does the consistency trade-off still matter day to day?</summary>

Yes. CAP only describes behavior during a partition, but even with a healthy network, a consistent read or write has to wait for replicas to agree, which is the **higher latency** the page attributes to consistency-first designs. So the everyday trade-off is **latency versus consistency**, often called PACELC (a well-established extension, not covered on the page). Synchronous replication or quorum reads give fresh data but slower requests, while asynchronous replicas answer fast but may be stale. Make that choice per feature too: pay the latency on booking and payment paths, and take fast, possibly stale reads for browsing and feeds.

</details>

## 📚 Related Concepts

- [Sharding](../../CoreConcepts/Sharding.md) — how data is partitioned and replicated across nodes, where partition tolerance becomes concrete.
- [Consistent Hashing](../../CoreConcepts/ConsistentHashing.md) — the technique that maps keys to replicas in availability-first distributed stores.
- [Distributed Locking](../../CoreConcepts/DistributedLocking.md) — a consistency mechanism used to serialize access and prevent the double-booking problem.
- [PostgreSQL](../DeepDives/Postgresql.md) — a strong-consistency RDBMS choice for consistency-first designs.
- [DynamoDB](../DeepDives/Dynamodb.md) — tunable per request: strong consistency mode vs. multi-AZ availability.
- [Cassandra](../DeepDives/Cassandra.md) — an availability-first store built around eventual consistency.
- [Redis](../DeepDives/Redis.md) — the in-memory store behind availability-first caching and replica clusters.
- [Ticketmaster](../ProblemBreakdowns/Ticketmaster.md) — mixes strong-consistent bookings with available browsing.
- [Tinder](../ProblemBreakdowns/Tinder.md) — consistent matching alongside available profile viewing.
