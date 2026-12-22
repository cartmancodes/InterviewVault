# 🗺️ Delivery Framework

> **Overview**: The Delivery Framework is a fixed sequence of steps and time budgets — Requirements, Core Entities, API/Interface, (optional) Data Flow, High-Level Design, and Deep Dives — for structuring a system design interview. Built by FAANG managers and staff engineers, its purpose is to keep you focused on what your interviewer cares about most and to guarantee you actually deliver a working system instead of getting lost. Failing to deliver is the single most common reason mid-level candidates fail, and it usually hides behind the label "time management."

## 📋 Table of Contents
- [🧒 Layman's Explanation](#-laymans-explanation)
- [🎯 Requirements (~5 minutes)](#-requirements-5-minutes)
- [🔑 Core Entities (~2 minutes)](#-core-entities-2-minutes)
- [🔌 API or System Interface (~5 minutes)](#-api-or-system-interface-5-minutes)
- [🔄 [Optional] Data Flow (~5 minutes)](#-optional-data-flow-5-minutes)
- [🏗️ High Level Design (~10-15 minutes)](#-high-level-design-10-15-minutes)
- [🔬 Deep Dives (~10 minutes)](#-deep-dives-10-minutes)
- [🎓 Key Takeaways](#-key-takeaways)
- [📚 Related Concepts](#-related-concepts)

---

## 🧒 Layman's Explanation

Think of the interview as cooking a full meal for a judge in under an hour. Diving for the fancy sauce means running out of time with nothing edible. So you follow a recipe with a clock: agree on what dish you are making (**requirements**), list the core ingredients (**entities**), decide how it will be served (**API**), get a simple whole plate on the table (**high level design**), and only then refine the trickiest parts (**deep dives**). The point is not rigidity. At every checkpoint you already hold something servable, so even if nerves hit, the judge still gets a complete meal.

```mermaid
flowchart LR
    A["Agree on the dish<br/>(requirements)"] --> B["List ingredients<br/>(core entities)"]
    B --> C["Decide how to serve<br/>(API)"]
    C --> D["Plate a simple meal<br/>(high level design)"]
    D --> E["Refine the hard parts<br/>(deep dives)"]
    style A fill:#EAF5FD
    style B fill:#FFF6C9
    style C fill:#EDE8FA
    style D fill:#DDF3EC
    style E fill:#FFF6C9
```

## 🧭 Overview

The easiest way to sabotage your chances of getting an offer in your system design interview is to fail to deliver a working system. This is the most common reason that mid-level candidates fail these interviews and it often manifests as the opaque "time management". This issue isn't (always) that you need to work twice as fast — many times you just need to focus on the right things.

![Overall Structure](assets/yS4v6zcGjYkN.3p6o56omxuec2.svg)

Our delivery framework is a sequence of steps and timings we recommend for your interview. By structuring your interview in this way, you'll stay focused on the bits that are most important to your interviewer. An added benefit is that you'll have a clear path to fall back if you're overwhelmed. Many candidates are (understandably!) nervous in their interview. It's easy to get lost if you aren't building up a solution in a linear way.

> While a firm structure to your approach is important and your interviewer is not trained specifically to assess you on your delivery (often this gets bucketed into "communication"), in practice we've seen many candidates that perform significantly better by following a structure which both keeps them from getting stuck and ensures they deliver a working system.

Here's the framework!

![Recommended system design interview structure](assets/_JOUN9WEOkj5.0u4398u53ksb_.svg)

## 🎯 Requirements (~5 minutes)

The goal of the requirements section is to get a clear understanding of the system that you are being asked to design. To do this, we suggest you break your requirements into two sections.

### 1) Functional Requirements

Functional requirements are your "Users/Clients should be able to..." statements. These are the core features of your system and should be the first thing you discuss with your interviewer. Oftentimes this is a back and forth with your interviewer. Ask targeted questions as if you were talking to a client, customer, or product manager ("does the system need to do X?", "what would happen if Y?") to arrive at a prioritized list of core features.

For example, if you were designing a system like Twitter, you might have the following functional requirements:

- Users should be able to post tweets
- Users should be able to follow other users
- Users should be able to see tweets from users they follow

A cache meanwhile might have requirements like:

- Clients should be able to insert items
- Clients should be able to set expirations
- Clients should be able to read items

> Keep your requirements targeted! The main objective in the remaining part of the interview is to develop a system that meets the requirements you've identified -- so it's crucial to be strategic in your prioritization. Many of these systems have hundreds of features, but it's your job to identify and prioritize the top 3. Having a long list of requirements will hurt you more than it will help you and many top FAANGs directly evaluate you on your ability to focus on what matters.

### 2) Non-functional Requirements

Non-functional requirements are statements about the system qualities that are important to your users. These can be phrased as "The system should be able to..." or "The system should be..." statements.

For example, if you were designing a system like Twitter, you might have the following non-functional requirements:

- The system should be highly available, prioritizing availability over consistency
- The system should be able to scale to support 100M+ DAU (Daily Active Users)
- The system should be low latency, rendering feeds in under 200ms

> It's important that non-functional requirements are put in the context of the system and, where possible, are quantified. For example, "the system should be low latency" is obvious and not very meaningful—nearly all systems should be low latency. "The system should have low latency search, < 500ms," is much more useful as it identifies the part of the system that most needs to be low latency and provides a target.

Coming up with non-functional requirements can be challenging, especially if you're not familiar with the domain. Here is a checklist of things to consider that might help you identify the most important non-functional requirements for your system. You'll want to identify the top 3-5 that are most relevant to your system.

1. **CAP Theorem**: Should your system prioritize consistency or availability? Note, partition tolerance is a given in distributed systems.
2. **Environment Constraints**: Are there any constraints on the environment in which your system will run? For example, are you running on a mobile device with limited battery life? Running on devices with limited memory or limited bandwidth (e.g. streaming video on 3G)?
3. **Scalability**: All systems need to scale, but does this system have unique scaling requirements? For example, does it have bursty traffic at a specific time of day? Are there events, like holidays, that will cause a significant increase in traffic? Also consider the read vs write ratio here. Does your system need to scale reads or writes more?
4. **Latency**: How quickly does the system need to respond to user requests? Specifically consider any requests that require meaningful computation. For example, low latency search when designing Yelp.
5. **Durability**: How important is it that the data in your system is not lost? For example, a social network might be able to tolerate some data loss, but a banking system cannot.
6. **Security**: How secure does the system need to be? Consider data protection, access control, and compliance with regulations.
7. **Fault Tolerance**: How well does the system need to handle failures? Consider redundancy, failover, and recovery mechanisms.
8. **Compliance**: Are there legal or regulatory requirements the system needs to meet? Consider industry standards, data protection laws, and other regulations.

### 3) Capacity Estimation

Many guides you've read will suggest doing back-of-the-envelope calculations at this stage. We believe this is _often_ unnecessary. Instead, perform calculations only if they will directly influence your design. In most scenarios, you're dealing with a large, distributed system – and it's reasonable to assume as much. Many candidates will calculate storage, DAU, and QPS, only to conclude, "ok, so it's a lot. Got it." As interviewers, we gain nothing from this except that you can perform basic arithmetic.

Our suggestion is to explain to the interviewer that you would like to skip on estimations upfront and that you will do math while designing when/if necessary. When would it be necessary? Imagine you are designing a TopK system for trending topics in FB posts. You would want to estimate the number of topics you would expect to see, as this will influence whether you can use a single instance of a data structure like a min-heap or if you need to shard it across multiple instances, which will have a big impact on your design.

> Regardless of how you end up using it in the interview, learning to estimate relevant quantities quickly will help you quickly reason through design trade-offs in your design. Don't worry if you're not good at mental arithmetic under pressure, most people aren't.

## 🔑 Core Entities (~2 minutes)

Next you should take a moment to identify and list the core entities of your system. This helps you to define terms, understand the data central to your design, and gives you a foundation to build on. These are the core entities that your API will exchange and that your system will persist in a Data Model. In the actual interview, this is as simple as jotting down a bulleted list and explaining this is your first draft to the interviewer.

Why not list the entire data model at this point? Because you don't know what you don't know. As you design your system, you'll discover new entities and relationships that you didn't anticipate. By starting with a small list, you can quickly iterate and add to it as you go. Once you get into the high level design and have a clearer sense of exactly what state needs to update upon each request you can start to build out the list of relevant columns/fields for each entity.

For our Twitter example, our core entities are rather simple:

- User
- Tweet
- Follow

A couple useful questions to ask yourself to help identify core entities:

- Who are the actors in the system? Are they overlapping?
- What are the nouns or resources necessary to satisfy the functional requirements?

> Aim to choose good names for your entities. While most problems are small enough that you could probably sub in foo and bar for any entity in your system, some interviewers use this as an opportunity to see whether you're any good at one of the hardest problems in computer science .

## 🔌 API or System Interface (~5 minutes)

Before you get into the high-level design, you'll want to define the contract between your system and its users. Oftentimes, especially for full product style interviews, this maps directly to the functional requirements you've already identified (but not always!). You will use this contract to guide your high-level design and to ensure that you're meeting the requirements you've identified.

You have a quick decision to make here -- which API protocol should you use?

**REST (Representational State Transfer)**: Uses HTTP verbs (GET, POST, PUT, DELETE) to perform CRUD operations on resources. This should be your default choice for most interviews.

**GraphQL**: Allows clients to specify exactly what data they want to receive, avoiding over-fetching and under-fetching. Choose this when you have diverse clients with different data needs.

**RPC (Remote Procedure Call)**: Action-oriented protocol (like gRPC) that's faster than REST for service-to-service communication. Use for internal APIs when performance is critical.

```mermaid
graph TB
    Start{Which API<br/>protocol?} -->|Default choice| REST["REST<br/>HTTP verbs + CRUD<br/>on resources"]
    Start -->|"Diverse clients,<br/>varied data needs"| GQL["GraphQL<br/>client picks fields<br/>avoids over/under-fetch"]
    Start -->|"Internal, perf-critical<br/>service-to-service"| RPC["RPC / gRPC<br/>action-oriented<br/>faster than REST"]
    REST -->|"Real-time features"| RT["Add WebSockets<br/>or Server-Sent Events<br/>(design core API first)"]

    style REST fill:#DDF3EC
    style GQL fill:#FFF6C9
    style RPC fill:#FFF6C9
    style RT fill:#EAF5FD
```

Don't overthink this. Default to REST unless you have a specific reason not to. For real-time features, you'll also need WebSockets or Server-Sent Events, but design your core API first.

For Twitter, we would choose REST and design our endpoints using our core entities as resources. Resources should be plural nouns that represent things in your system:

```
POST /v1/tweets
body: {
  "text": string
}

GET /v1/tweets/{tweetId} -> Tweet

POST /v1/follows
body: {
  "followee_id": string
}

GET /v1/feed -> Tweet[]
```

> Notice how we use plural resource names ( tweets , not tweet ). The current user is derived from the authentication token in the request header, not from request bodies or path parameters.

> Never rely on sensitive information like user IDs from request bodies when they should come from authentication. Always authenticate requests and derive the current user from the auth token, not from user input.

## 🔄 [Optional] Data Flow (~5 minutes)

For some backend systems, especially data-processing systems, it can be helpful to describe the high level sequence of actions or processes that the system performs on the inputs to produce the desired outputs. If your system doesn't involve a long sequence of actions, skip this!

We usually define the data flow via a simple list. You'll use this flow to inform your high-level design in the next section.

For a [web crawler](https://www.hellointerview.com/learn/system-design/problem-breakdowns/web-crawler), this might look like:

1. Fetch seed URLs
2. Parse HTML
3. Extract URLs
4. Store data
5. Repeat

## 🏗️ High Level Design (~10-15 minutes)

Now that you have a clear understanding of the requirements, entities, and API of your system, you can start to design the high-level architecture. This consists of drawing boxes and arrows to represent the different components of your system and how they interact. Components are basic building blocks like servers, databases, caches, etc. This can be done either in person on a whiteboard or virtually using whiteboarding software like [Excalidraw](https://excalidraw.com/). The [Key Technologies](https://www.hellointerview.com/learn/system-design/in-a-hurry/key-technologies) section will give you a good sense of the most common components you'll need to know.

> Ask your recruiter what software you'll be using for your interview and practice with it ahead of time. You don't want to be fumbling with the software during your interview.

Don't over think this! Your primary goal is to design an architecture that satisfies the API you've designed and, thus, the requirements you've identified. In most cases, you can even go one-by-one through your API endpoints and build up your design sequentially to satisfy each one.

> Stay focused! It's incredibly common for candidates to start layering on complexity too early, resulting in them never arriving at a complete solution. Focus on a relatively simple design that meets the core functional requirements, and then layer on complexity to satisfy the non-functional requirements in your deep dives section. It's natural to identify areas where you can add complexity, like caches or message queues, while in the high-level design. We encourage you to note these areas with a simple verbal callout and written note, and then move on.

As you're drawing your design, you should be talking through your thought process with your interviewer. Be explicit about how data flows through the system and what state (either in databases, caches, message queues, etc.) changes with each request, starting from API requests and ending with the response. When your request reaches your database or persistence layer, it's a great time to start documenting the relevant columns/fields for each entity. You can do this directly next to your database visually. This helps keep it close to the relevant components and makes it easy to evolve as you iterate on your design. No need to worry too much about types here, your interviewer can infer and they'll only slow you down.

> Don't waste your time documenting every column/field in your schema. For example, your interviewer knows that a User table has a name, email, and password hash so you don't need to write these down. Instead, focus on the columns/fields that are particularly relevant to your design.

For our simple Twitter example, here is how you might build up your design, one endpoint at a time:

![High Level Design (~10-15 minutes)](assets/w0weLaJiB662.3kq003jbogr99.svg)

## 🔬 Deep Dives (~10 minutes)

Astute readers probably noticed that our simple, high-level design of Twitter is going to be woefully inefficient when it comes to fetching users' feeds. No problem! That's exactly the sort of thing you'll iterate on in the deep dives section. Now that you have a high-level design in place you're going to use the remaining 10 or so minutes of the interview to harden your design by:

- Ensuring it meets all of your non-functional requirements
- Addressing edge cases
- Identifying and addressing issues and bottlenecks
- Improving the design based on probes from your interviewer.

The degree to which you're proactive in leading deep dives is a function of your seniority. More junior candidates can expect the interviewer to jump in here and point out places where the design could be improved. More senior candidates should be able to identify these places themselves and lead the discussion.

So for example, one of our non-functional requirements for Twitter was that our system needs to scale to >100M DAU. We could then lead a discussion oriented around horizontal scaling, the introduction of caches, and database sharding -- updating our design as we go. Another was that feeds need to be fetched with low latency. In the case of Twitter, this is actually the most interesting problem. We'd lead a discussion about fanout-on-read vs fanout-on-write and the use of caches.

> A common mistake candidates make is that they try to talk over their interviewer here. There is a lot to talk about, sure, and for senior candidates being proactive is important, however, it's a balance. Make sure you give your interviewer room to ask questions and probe your design. Chances are they have specific signals they want to get from you and you're going to miss it if you're too busy talking. Plus, you'll hurt your evaluation on communication and collaboration.

## 🎓 Key Takeaways

- **Deliver a working system above all else.** Failing to reach a complete design is the top reason mid-level candidates fail; the framework's timed structure exists to guarantee you always have a servable solution to fall back on.
- **Prioritize ruthlessly in Requirements.** Identify the top ~3 functional requirements and top 3–5 quantified non-functional requirements — a long, unprioritized list hurts you more than it helps.
- **Skip upfront capacity math unless it changes the design.** Do calculations only when they directly influence a decision (e.g. whether a data structure fits on one instance or must be sharded).
- **Start small, then layer complexity.** List a minimal set of core entities, default to REST for the API, and build a simple high-level design one endpoint at a time before hardening it in deep dives.
- **Note complexity, don't build it early.** When you spot a cache or queue during high-level design, make a quick verbal + written callout and move on — layering complexity too early prevents you from finishing.
- **Balance leadership with listening in deep dives.** Seniority dictates how proactively you drive, but talking over your interviewer costs you communication and collaboration signal.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: What Each Stage Is For

<details>
<summary><strong>Q1 · Mid</strong> · Walk me through the delivery framework and the time you give each step.</summary>

The steps are **Requirements (~5 min)**, **Core Entities (~2 min)**, **API or System Interface (~5 min)**, an optional **Data Flow (~5 min)**, **High Level Design (~10-15 min)**, and **Deep Dives (~10 min)**. The structure exists so you always hold something servable. Failing to deliver a working system is the most common reason mid-level candidates fail, and it shows up as 'time management'. Layer complexity on top of a complete simple design, not before it.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is the difference between a functional and a non-functional requirement? Give one of each for Twitter.</summary>

A **functional requirement** says what users can do, treating the system as a black box: "users should be able to post tweets". It describes what to build, not how and not at what scale. A **non-functional requirement** says how well the system must do it: "render feeds in under 200ms" or "prioritize availability over consistency". Functional requirements drive the API and the high level design. Non-functional requirements drive the deep dives, because they are where the simple design falls short.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Why list only a few core entities up front instead of drawing the full data model?</summary>

Because **you don't know what you don't know**. New entities and relationships appear as you design. Start with a short bulleted list (for Twitter: User, Tweet, Follow), explain it is a first draft, and extend it. Once the high level design shows what state each request changes, add only the fields that matter next to the database. Do not write every column, since your interviewer knows a User table has a name, email, and password hash.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · How does each stage feed the next?</summary>

Each stage's output is the next stage's input:

- **Requirements** decide what must work.
- **Core entities** are the nouns those requirements need (User, Tweet, Follow).
- **The API** turns each functional requirement into an endpoint, using the entities as resources (`POST /v1/tweets`).
- **The high level design** is built one endpoint at a time until every endpoint works.
- **Deep dives** take each non-functional requirement the design does not yet meet.

If a box on your diagram serves no endpoint, or an endpoint serves no requirement, something is off.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · What belongs in the high level design, and what waits for the deep dives?</summary>

The high level design is the **simplest set of components that makes every API endpoint work**, so it satisfies the functional requirements. Talk through what state each request changes. Deep dives **harden** that design: meet the non-functional requirements, handle edge cases, remove bottlenecks, and answer the interviewer's probes. For Twitter, the high level design can build the feed by reading follows and tweets at request time. Whether to precompute feeds (fanout-on-write) is a deep dive, driven by the feed latency requirement.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · When do you include the optional data flow step, and when do you skip it?</summary>

Include it for **data-processing systems** where the work is a long sequence of steps on an input. A web crawler is the example: fetch seed URLs, parse HTML, extract URLs, store data, repeat. A short numbered list is enough, and it shapes the high level design. Skip it for request-response products such as Twitter or a booking site, where the API already describes what happens.

</details>

### ⏱️ Running the Interview

<details>
<summary><strong>Q7 · Mid</strong> · The interviewer asks for 'low latency'. How do you turn that into a good non-functional requirement?</summary>

**Quantify it and point it at the part that matters.** 'The system should be low latency' is nearly meaningless because almost every system should be. 'Low latency search, under 500ms' names the critical path and gives a target. For Twitter, a good one is rendering feeds in under 200ms. Pick the top 3-5 from the checklist (CAP, environment, scalability, latency, durability, security, fault tolerance, compliance) that fit the system.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · You are asked to "design Twitter", which has hundreds of features. How do you scope it in five minutes?</summary>

Ask targeted questions as you would ask a product manager ("does it need search?", "do we support DMs?"), then propose a **prioritized list of about three core features**: post tweets, follow users, see a feed. Say out loud what you are leaving out, and confirm it with the interviewer, so nobody expects it later. A long list hurts, because the rest of the interview is spent building what you listed. Many interviewers score your ability to focus on what matters.

</details>

### 📐 Estimation, Entities and API

<details>
<summary><strong>Q9 · Senior</strong> · Should you do capacity estimation at the start of the interview?</summary>

Usually not. Calculating storage, DAU, and QPS only to conclude 'ok, so it's a lot' shows nothing beyond arithmetic. Tell the interviewer you will **do the math when it affects a decision**. For a TopK trending-topics system, estimate the number of topics, because that decides whether one min-heap instance works or you must shard it across instances. If asked how many servers you need, walk through the math aloud rather than reciting numbers.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · While drawing the high level design you notice you will need a cache and a queue. What do you do?</summary>

**Make a quick verbal call-out, jot a note, and move on.** Starting with a simple design that meets the core functional requirements keeps you from never reaching a complete solution, which is a common failure. Then address the non-functional requirements in deep dives, where the cache and queue get their proper treatment. Build the design one API endpoint at a time and talk through what state changes with each request.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · Sketch the API for a Twitter-like system. What do you get wrong if you are careless?</summary>

Default to **REST** with plural noun resources from your entities: `POST /v1/tweets`, `GET /v1/tweets/{tweetId}`, `POST /v1/follows`, `GET /v1/feed`. The careless mistake is taking the current user's ID from the request body or path. Derive it from the **authentication token in the header** and never trust sensitive IDs from user input. Choose GraphQL only for diverse clients with varied data needs, and RPC such as gRPC for performance-critical internal calls. Design the core API before WebSockets or SSE.

</details>

### 🔬 Deep Dives and Leadership

<details>
<summary><strong>Q12 · Staff</strong> · Your simple Twitter design is on the board. What do you choose to deep dive on, and why?</summary>

Pick the non-functional requirements the design does not meet yet. Scaling to over 100M DAU leads to horizontal scaling, caches, and database sharding. Feed latency (feeds under 200ms) is the most interesting problem for Twitter, and it leads to **fanout-on-read versus fanout-on-write** and the use of caches. Fanout-on-write precomputes feeds so reads are cheap, but one post from an account with millions of followers becomes millions of writes, which is why designs often fan out on read for those accounts. The high level design is woefully inefficient at fetching feeds, so leading with that shows you can find bottlenecks yourself, as long as you update the diagram as you go.

</details>

<details>
<summary><strong>Q13 · Staff</strong> · How does your behavior in deep dives change with seniority, and what is the trap?</summary>

At mid-level and below, the interviewer usually drives and points out weaknesses, so follow where they take you. Senior candidates are expected to **identify the issues and lead the discussion**. The trap is talking over the interviewer. They often have specific signals to collect, and leaving no room to probe hurts the communication and collaboration score. Be proactive but pause, invite questions, and respond to probes by improving the design.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · You get a banking system and a social network. How do their non-functional requirements differ, and how do you say so?</summary>

Walk the checklist. **Durability** is the sharpest contrast: a social network can tolerate some data loss, a banking system cannot. On **CAP**, partition tolerance is a given, so the real choice is consistency versus availability: the social network can prioritize availability, while balances need strong consistency. Banking adds security and compliance, and a social network adds scale, such as 100M+ DAU and bursty traffic. State each as a quantified, system-specific requirement and keep to the top 3-5.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · Halfway through, the interviewer changes a requirement, for example "now users can edit tweets". How do you respond?</summary>

Treat it as a test of how you adapt, not as a sign you were wrong. Restate the new requirement and its effect: a new endpoint, a new field or entity, and maybe a consistency question (do caches and precomputed feeds show the edit?). Then **trace it through the design** you already have and change only the parts it touches. Name the trade-off of the change instead of defending the old design. Keep the diagram current so the interviewer can see the system still works end to end.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · You are 35 minutes in and the high level design is still incomplete. How do you recover?</summary>

**Close the loop first.** Get one simple path working for every core endpoint, even if the storage is naive, so you have a complete system on the board. Then name the two or three deep dives you would do, tied to the non-functional requirements, and ask the interviewer which one they want. A complete simple design with one good deep dive beats a detailed design that never handles a core requirement. Running out of time on a half-built system is the failure the framework exists to prevent.

</details>

### 📖 Sources

- interviewing.io, [A Senior Engineer's Guide to the System Design Interview](https://interviewing.io/guides/system-design-interview) and [Part 3: a 3-step framework](https://interviewing.io/guides/system-design-interview/part-three). Cover functional requirements as "what, not how", non-functional requirements as quality attributes, who drives the interview at each level, and interviewers changing the requirements mid-session.
- Donne Martin, [The System Design Primer](https://github.com/donnemartin/system-design-primer). Its "How to approach a system design interview question" section lays out the same arc: clarify use cases and constraints, sketch a high level design, design core components, then find and address bottlenecks.

## 📚 Related Concepts

- [API Design](../CoreConcepts/ApiDesign.md) — REST vs GraphQL vs RPC in depth, and how to design endpoints from core entities.
- [CAP Theorem](../CoreConcepts/CapTheorem.md) — the consistency-vs-availability trade-off that anchors your non-functional requirements.
- [Numbers to Know](../CoreConcepts/NumbersToKnow.md) — the reference figures behind quick, decision-driving capacity estimates.
- [Data Modelling](../../CoreConcepts/DataModelling.md) — turning core entities into the persisted data model you evolve during high-level design.
- [Key Technologies](KeyTechnologies.md) — the common building blocks (servers, databases, caches, queues) you assemble in the high-level design.
- [Web Crawler](../ProblemBreakdowns/WebCrawler.md) — a worked example of the optional data-flow step (fetch → parse → extract → store → repeat).
