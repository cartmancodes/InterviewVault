# 💬 FB Live Comments

Practice with guided hints and real-time feedback

Watch the author walk through the problem step-by-step

Watch the author walk through the problem step-by-step

> **Overview**: Facebook Live Comments lets viewers post and read a continuous stream of comments on a live video feed in near-real-time. The design starts simple (POST to create, cursor-paginated GET for history) and then layers on depth: moving from polling to a push-based model over Server-Sent Events, coordinating comment delivery across many servers with pub/sub, and finally rethinking delivery entirely (sampling and CDN snapshots) when a single stream goes mega-viral. Throughout, the system favors availability and low latency (< 200ms end-to-end) over strong consistency.

## 📋 Table of Contents
- [Understanding the Problem](#understanding-the-problem)
- [The Set Up](#the-set-up)
- [High-Level Design](#high-level-design)
- [Potential Deep Dives](#potential-deep-dives)
- [What is Expected at Each Level?](#what-is-expected-at-each-level)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Picture a stadium where the crowd scribbles reactions on **sticky notes** (comments) about a live game. Ushers walking the aisles asking "any new notes?" would be exhausted and late (**polling**). Better to hand each note to the crowd the moment it is written (**push over SSE**). Many ushers each face one section, and a **central bulletin board** (pub/sub) tells every usher about notes for the games their section watches. For a World Cup final, a photo of the **note board** is posted at every gate each second (a CDN snapshot).

```mermaid
flowchart LR
    A["Fan writes a sticky note<br/>(comment POST)"] --> B["Central bulletin board<br/>(pub/sub channel)"]
    B --> C["Usher for one section<br/>(realtime server with SSE)"]
    C --> D["Fans in that section<br/>(viewers)"]
    B --> E["Photo of the note board each second<br/>(CDN snapshot for mega-streams)"]
    E --> D

    style A fill:#f3e5f5
    style B fill:#e1f5ff
    style C fill:#FFE4B5
    style D fill:#f3e5f5
    style E fill:#90EE90
```

## 📖 Understanding the Problem

> 📹 What are Facebook Live Comments? Facebook Live Comments is a feature that enables viewers to post comments on a live video feed. Viewers can see a continuous stream of comments in near-real-time.

### [Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#1-functional-requirements)

**Core Requirements**

1. Viewers can post comments on a Live video feed.
2. Viewers can see new comments being posted while they are watching the live video.
3. Viewers can see comments made before they joined the live feed.

**Below the line (out of scope):**

- Viewers can reply to comments
- Viewers can react to comments

### [Non-Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#2-non-functional-requirements)

**Core Requirements**

1. The system should scale to support millions of concurrent videos and thousands of comments per second per live video.
2. The system should prioritize availability over consistency, eventual consistency is fine.
3. The system should have low latency, broadcasting comments to viewers in near-real time (< 200ms end-to-end latency under typical network conditions)

**Below the line (out of scope):**

- The system should be secure, ensuring that only authorized users can post comments.
- The system should enforce integrity constraints, ensuring that comments are appropriate (ie. not spam, hate speech, etc.)

> 🤩 Fun Fact! Humans generally perceive interactions as real-time if they occur within 200 milliseconds. Any delay shorter than 200 milliseconds in a user interface is typically perceived as instantaneous so when developing real-time systems, this is the target latency to aim for.

> 🤩 Fun Fact! The most popular Facebook Live video was called Chewbacca Mom which features a mom thoroughly enjoying a plastic, roaring Chewbacca mask. It has been viewed over 180 million times. Check it out here .

Here's how your requirements section might look on your whiteboard:

![FB Live Comments Requirements](assets/ch8ofDA7i1R7.093xgj5edrfs0.svg)

## 🎯 The Set Up

### Planning the Approach

Before you move on to designing the system, it's important to start by taking a moment to plan your strategy. Fortunately, for these common product style system design questions, the plan should be straightforward: build your design up sequentially, going one by one through your functional requirements. This will help you stay focused and ensure you don't get lost in the weeds as you go. Once you've satisfied the functional requirements, you'll rely on your non-functional requirements to guide you through layering on depth and complexity to your design.

### 🔑 [Defining the Core Entities](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#core-entities-2-minutes)

I like to begin with a broad overview of the primary entities. Initially, establishing these key entities will guide our thought process and lay a solid foundation as we progress towards defining the API. Think of these as the "nouns" of the system.

> Why just the entities and not the whole data model at this point? The reality is we're too early in the design and likely can't accurately enumerate all the columns/fields yet. Instead, we start by grasping the core entities and then build up the data model as we progress with the design.

For this particular problem, we only have three core entities:

1. **User**: A user can be a viewer or a broadcaster.
2. **Live Video**: The video that is being broadcasted by a user (this is owned and managed by a different team, but is relevant as we will need to integrate with it).
3. **Comment**: The message posted by a user on a live video.

In your interview, this can be as simple as a bulleted list like:

![FB Live Comments Core Entities](assets/SCrlExDT-ceT.2h9-bfic30doq.svg)

Now, let's carry on to outline the API, tackling each functional requirement in sequence. This step-by-step approach will help us maintain focus and manage scope effectively.

### 🔌 [API or System Interface](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#api-or-system-interface-5-minutes)

We'll need a simple POST endpoint to create a comment.

```
POST /comments/:liveVideoId
Header: JWT | SessionToken
{
    "message": "Cool video!"
} 
```

> Note that the userId is not passed in the request body. Instead, it is a part of the request header, either by way of a session token or a JWT . This is a common pattern in modern web applications. The client is responsible for storing the session token or JWT and passing it in the request header. The server then validates the token and extracts the userId from it. This is a more secure approach than passing the userId in the request body because it prevents users from tampering with the request and impersonating other users.

We also need to be able to fetch past comments for a given live video.

```
GET /comments/:liveVideoId?cursor={last_comment_id}&pageSize=10&sort=desc
```

Pagination will be important for this endpoint. More on that later when we get deeper into the design.

## 🏗️ [High-Level Design](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#high-level-design-10-15-minutes)

To get started with our high-level design, let's begin by addressing the first functional requirement.

### 1) Viewers can post comments on a Live video feed

First things first, we need to make sure that users are able to post a comment.

This should be rather simple. Users will initiate a POST request to the `POST /comments/:liveVideoId` endpoint with the comment message. The server will then validate the request and store the comment in the database.

![FB Live Comments Create Comment](assets/e662JcqFpQst.26zzyowhweo5g.svg)

1. **Commenter Client**: The commenter client is a web or mobile application that allows users to post comments on a live video feed. It is responsible for authenticating the user and sending the comment to the Comment Management Service.
2. **Comment Management Service**: The comment management service is responsible for creating and querying comments. It receives comments from the commenter client and stores them in the comments database. It will also be responsible for retrieving comments from the comments database and sending them to the viewer client -- more on that later.
3. **Comments Database**: For the comments database, we'll choose DynamoDB because it is a fast, scalable, and highly available database. It's is a good fit for our use case because we are storing simple comments that don't require complex relationships or transactions, though, other databases like Postgres or MySQL would work here as well.

Let's walk through exactly what happens when a user posts a new comment.

1. The users drafts a comment from their device (commenter client)
2. The commenter client sends the comment to the comment management service via the `POST /comments/:liveVideoId` API endpoint.
3. The comment management service receives the request and stores the comment in the comments database.

Great, that was easy, but things get a little more complicated when we start to consider how users will view comments.

### 2) Viewers can see new comments being posted while they are watching the live video.

Now that we've handled comment creation, we need to tackle the challenge of comment distribution - ensuring that when one user posts a comment, all other viewers of the live video can see it.

We can start with the simplest approach: polling.

A working, though naive, approach is to have the clients poll for new comments every few seconds. We would use the `GET /comments/:liveVideoId?since={last_comment_id}` endpoint, adding a `since` parameter to the request that points to the last comment id that the client has seen. The server would then return all comments that were posted after the `since` comment and the client would append them to the list of comments displayed on the screen.

![Polling](assets/KUA1CIW3M54P.1z0k-vvdwpi-m.svg)

This is a start, but it doesn't scale. As the number of comments and viewers grows, the polling frequency will need to increase to keep up with the demand. This will put a lot of strain on the database and will result in many unnecessary requests (since most of the times there will be no new comments to fetch). In order to meet our requirements of "near real-time" comments, we would need to poll the database every few milliseconds, which isn't feasible.

> In your interview, if you already know the more accurate, yet complex, solution, you can jump right to it. Just make sure you justify your decision and explain the tradeoffs. In the case that you are seeing a problem for the first time, starting simple like this is great and sets a foundation for you to build upon in the deep dives.

### 3) Viewers can see comments made before they joined the live feed

When a user joins a live video, they need two things:

1. They should immediately start seeing new comments as they are posted in real-time
2. They should see a history of comments that were posted before they joined

For the history of comments, users should be able to scroll up to view progressively older comments - this UI pattern is called "[infinite scrolling](https://builtin.com/ux-design/infinite-scroll)" and is commonly used in chat applications.

We can fetch the initial set of recent comments using our `GET /comments/:liveVideoId` endpoint. While we could use the `since` parameter we added earlier, that would give us comments newer than a timestamp - the opposite of what we want for loading historical comments. What we really want is something that will "give me the N most recent comments that occurred before a certain timestamp".

To do that, we can introduce pagination. Pagination is a common technique used to break up a large set of results into smaller chunks. It is typically used in conjunction with infinite scrolling to allow users to load more results as they scroll down the page.

Whenever you have a requirement that involves loading a large set of results, you should consider pagination.

When it comes to implementing pagination, there are two main approaches: offset pagination and cursor pagination.

The simplest approach is to use offset pagination. Offset pagination is a technique that uses an offset to specify the starting point for fetching a set of results. Initially, the offset is set to 0 to load the most recent comments, and it increases by the number of comments fetched each time the user scrolls to load more (known as the page size). While this approach is straightforward to implement, it poses significant challenges in the context of a fast-moving, high-volume comment feed.

Example request: `GET /comments/:liveVideoId?offset=0&pagesize=10`

First, offset pagination is inefficient as the volume of comments grows. The database must count through all rows preceding the offset for each query, leading to slower response times with larger comment volumes. Most importantly, offset pagination is not stable. If a comment is added or deleted while the user is scrolling, the offset will be incorrect and the user will see duplicate or missing comments.

A better approach is to use cursor pagination. Cursor pagination is a technique that uses a cursor to specify the starting point for fetching a set of results. The cursor is a unique identifier that points to a specific item in the list of results. Initially, the cursor is set to the most recent comment, and it is updated each time the user scrolls to load more. This approach is more efficient than offset pagination because the database does not need to count through all rows preceding the cursor for each query (assuming we built an index on the cursor field). Additionally, cursor pagination is stable, meaning that if a comment is added or deleted while the user is scrolling, the cursor will still point to the correct item in the list of results.

Example request: `GET /comments/:liveVideoId?cursor={last_comment_id}&pageSize=10`

Since we chose DynamoDB for our comments database, we can use the `last_comment_id` as the cursor. The query will look something like this:

```
{
    "TableName": "comments",
    "KeyConditionExpression": "liveVideoId = :liveVideoId AND commentId < :cursor",
    "ExpressionAttributeValues": {
        ":liveVideoId": "liveVideoId",
        ":cursor": "last_comment_id"
    },
    "ScanIndexForward": false,
    "Limit": "pageSize"
}
```

While cursor pagination reduces database load compared to offset pagination, it still requires a database query for each new page of results, which can be significant in a high-traffic environment like ours.

Cursor based pagination is a better fit for our use case. Unlike offset pagination, it's more efficient as we don't need to scan through all preceding rows. It's stable - new comments won't disrupt the cursor's position during scrolling. It works well with DynamoDB's key-based queries, and it scales better since performance remains consistent as comment volume grows.

## 🔬 [Potential Deep Dives](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#deep-dives-10-minutes)

The deep dives follow a natural escalation: we replace naive polling with a push model, then coordinate that push across many servers, and finally rethink delivery entirely once a single stream reaches mega-viral scale.

```mermaid
graph LR
    P["Polling<br/>clients guess<br/>doesn't scale"] --> PU["Push model<br/>SSE over HTTP<br/>fits read-heavy load"]
    PU --> CO["Multi-server coordination<br/>pub/sub per-channel<br/>hash(liveVideoId) % N"]
    CO --> MS["Mega-stream delivery<br/>sampling + CDN snapshots<br/>pull-based, ~1-2s latency"]

    style P fill:#FCE5EA
    style PU fill:#DDF3EC
    style CO fill:#FFF6C9
    style MS fill:#DDF3EC
```

### 1) How can we ensure comments are broadcasted to viewers in real-time?

Our simple polling solution was a good start, but it's not going to pass the interview. Instead of having the client "guess" when new comments are ready and requesting them, we can use a push based model. This way the server can push new comments to the client as soon as they are created.

There are two main ways we can implement this. Websockets and Server Sent Events (SSE). Let's weigh the pros and cons of each.

Facebook Live Comments showcases the **real-time updates pattern** at massive scale. Whether it's broadcasting comments via Server-Sent Events, distributing updates through pub/sub systems, or coordinating across multiple servers, the same principles apply to any system requiring instant data delivery, from collaborative editing to live dashboards to gaming platforms.

Websockets are a two-way communication channel between a client and a server. The client opens a connection to the server and keeps it open. The server keeps a connection open and sends new data to the client without requiring additional requests. When a new comment arrives, the Comment Management Server distributes it to all clients, enabling them to update the comment feed. This is much more efficient as it eliminates polling and enables the server to immediately push new comments to the client upon creation.

Websockets are a good solution, and for real-time chat applications that have a more balanced read/write ratio, they are optimal. However, for our use case, the read/write ratio is not balanced. Comment creation is a relatively infrequent event, so while most viewers will never post a comment, they will be viewing/reading all comments.

Because of this imbalance, it doesn't make sense to open a two-way communication channel for each viewer, given that the overhead of maintaining the connection is high.

![Websockets](assets/PGHNXr9JW1Fz.1kqroohaul-9x.svg)

A better approach is to use Server Sent Events (SSE). SSE is a persistent connection that operates over standard HTTP, making it simpler to implement than WebSockets. The server can push data to the client in real-time, while client-to-server communication happens through regular HTTP requests.

This is a better solution given our read/write ratio imbalance. The infrequent comment creation can use standard HTTP POST requests, while the frequent reads benefit from SSE's efficient one-way streaming.

SSE introduces several infrastructure challenges that need careful consideration. Some proxies and load balancers lack support for streaming responses, leading to buffering issues that can be difficult to track down. Browsers also impose limits on concurrent SSE connections per domain, which creates problems for users trying to watch multiple live videos simultaneously. The long-lived nature of SSE connections complicates monitoring and debugging efforts.

![SSE](assets/DXZnadgi-Gxa.0u_btonihsge8.svg)

Here is our updated flow:

1. User posts a comment and it is persisted to the database (as explained above)
2. In order for all viewers to see the comment, the Comment Management Service will send the comment over SSE to all connected clients that are subscribed to that live video.
3. The Commenter Client will receive the comment and add it to the comment feed for the viewer to see.

> Astute readers have probably recognized that this solution does not scale. You're right. We'll get to that in the next deep dive.

### 2) How will the system scale to support millions of concurrent viewers?

We landed on Server Sent Events (SSE) being the appropriate technology. Now we need to figure out how to scale it. With SSE, we need to maintain an open connection for each viewer. Modern servers can handle large numbers of concurrent connections, commonly in the range of 100k, but system resources like CPU, memory, and file descriptors become the bottleneck before you hit any theoretical limit. If we want to support many millions of concurrent viewers, we simply won't be able to do it on a single machine. We must scale horizontally by adding more servers.

This deep dive tackles scaling in two parts. First, we'll solve the coordination problem. When viewers of the same video are spread across multiple servers, how do those servers share comments with each other? Then we'll address what happens when a single video goes mega-viral with millions of viewers and thousands of comments per second, a scenario where even our best coordination solutions start to break down.

> Contrary to a common misconception, the capacity isn't limited to 65,535 connections. That number refers to the range of port numbers, not the number of connections a single server port can handle. Each TCP connection is identified by a unique combination of source IP, source port, destination IP, and destination port. With proper OS tuning and resource allocation, a single listening port can handle hundreds of thousands or even millions of concurrent SSE connections.

#### Part 1: Server Coordination

Let's understand the core challenge with horizontal scaling. When we add more servers to handle the load, viewers watching the same live video may end up connected to different servers:

- UserA is watching Live Video 1 and connected to Server 1
- UserB is watching Live Video 1 but connected to Server 2

Now imagine a new comment is posted on Live Video 1. If this comment request hits Server 1, it can easily send the comment to UserA since they're directly connected. But Server 1 has no way to send it to UserB, who is connected to Server 2. This is our key challenge, and we need to ensure all viewers see new comments regardless of which server they're connected to.

The first thing we need to do is separate out the write and read traffic by creating Realtime Messaging Servers that are responsible for sending comments to viewers. We separate this out because the write traffic is much lower than the read traffic and we need to scale them independently.

To distribute incoming traffic evenly across servers, we use a simple load balancing algorithm like round robin. Upon connecting to a Realtime Messaging Server, the client informs the server which live video it's watching. The server maintains a mapping in local memory:

```
{
    "liveVideoId1": ["sseConnection1", "sseConnection2"],
    "liveVideoId2": ["sseConnection3", "sseConnection4"]
}
```

When a new comment is created, how does each server learn about it? The most common solution is pub/sub. The comment management service publishes a message to a channel whenever a new comment is created, and all Realtime Messaging Servers subscribe to this channel. They then send the comment to all viewers watching that live video.

This approach works, but it's inefficient at scale. Each Realtime Messaging Server processes every comment across all live videos, even if none of its connected viewers are watching that video. This leads to wasted compute and becomes impractical at Facebook scale.

![Simple Pub/Sub](assets/vJUcEw_h216A.38_k927c4kkt3.svg)

We can improve efficiency by partitioning the comment stream into different channels. Each Realtime Messaging Server subscribes only to the channels it needs, determined by the viewers connected to it.

Since having a channel per live video would consume a lot resources (and may be infeasible with systems like Kafka), we use a hashing function to distribute across N channels: `hash(liveVideoId) % N`. This ensures a reasonable upper bound on channel count.

But there's still a problem. With round-robin load balancing, a server could end up with viewers subscribed to many different streams, forcing it to subscribe to many channels and replicating the inefficiency we tried to avoid.

The solution is intelligent routing. A Layer 7 load balancer can use [consistent hashing](https://www.hellointerview.com/learn/system-design/core-concepts/consistent-hashing) based on the `liveVideoId` to route viewers of the same video to the same server. By inspecting the request path or headers, NGINX or Envoy can ensure related viewers stay together. Alternatively, we can store a dynamic mapping of `liveVideoId` to server in a coordination service like [Zookeeper](https://www.hellointerview.com/learn/system-design/deep-dives/zookeeper), giving us more flexibility at the cost of operational complexity.

The main challenge is managing the coordination between load balancing and pub/sub subscriptions. When a server's viewer composition changes, it needs to update its subscriptions accordingly. And when servers scale up or down, the routing mappings need to stay in sync.

![Pub/Sub with Layer 7 Load Balancer](assets/ROhUEcniJuqt.0btw1o_z8rces.svg)

An alternative approach inverts the pub/sub model entirely. Instead of servers subscribing to topics and receiving comments as they're published, we introduce a Dispatcher Service that directly routes each new comment to the correct Realtime Messaging Servers.

When a new comment comes in, the comment management service asks the Dispatcher: "Which servers have viewers watching this video?" The Dispatcher maintains a dynamic map of which servers are responsible for which videos, kept in sync via heartbeats and registration protocols as servers join or leave. It then forwards the comment directly to those servers.

This approach eliminates the need to manage pub/sub subscriptions, centralizes the routing logic so it's easier to reason about, and lets us add sophisticated routing rules (like load-based routing) without changing the Realtime Messaging Servers.

Multiple Dispatcher instances can run in parallel behind a load balancer, all consulting the same coordination data (Zookeeper or etcd) for consistency.

![Dispatcher Service](assets/RECf4xB9pxiD.0-uzhixdogs97.svg)

The main challenge is keeping the Dispatcher's mapping accurate during rapid changes, like a viral stream causing a sudden influx of viewers. The Dispatcher must refresh its view of the system frequently, and multiple Dispatcher instances need coordinated cache invalidation to prevent stale mappings.

> Advanced candidates may point out the tradeoffs in different pub/sub systems. Kafka is highly scalable and fault-tolerant, but struggles with dynamic subscription patterns like users switching between videos. Redis pub/sub provides low latency and handles dynamic subscriptions well, making it a solid choice here. The fire-and-forget nature of Redis pub/sub isn't a problem because we're persisting comments to the database anyway. If a viewer misses a comment during a brief disconnect, the catch-up mechanism we'll discuss later handles recovery.

Both the pub/sub approach with viewer co-location and the dispatcher service approach are great solutions for the coordination problem. Pub/sub is typically easier with fewer corner cases, so it's the one I'd reach for in an interview.

#### Part 2: Mega-Streams

Our coordination solutions work well for typical live videos. But what happens when the World Cup final goes live and suddenly hundreds of millions of viewers are watching the same stream, with comments pouring in at thousands per second?

This is a fundamentally different problem. If a mega-stream has 5,000 comments per second and the average comment is 4 words, that's equivalent to reading War and Peace in under 30 seconds. If we show the last 20 messages on screen, each message appears for about 4 milliseconds before being pushed off. No human can actually read that fast.

When comments flow this fast, the traditional goals of real-time systems (low latency, reliable delivery of every message) become less important. Users can't meaningfully engage with individual comments anyway, instead, they're experiencing a "vibe" of collective participation rather than reading a conversation.

An improved approach to streaming over every comment is to recognize that users don't need to see every comment. They just need to see _enough_ comments to feel the energy of the crowd. We can sample the comment stream and only deliver a subset to each viewer.

As comments arrive, we maintain a sampling rate that adjusts based on comment velocity. When comments flow at 100 per second, we might sample 50%. When they hit 5,000 per second, we sample just 1-2%. Each viewer receives roughly the same number of comments per second regardless of how fast they're actually being posted, creating a consistent and readable experience.

We can get clever with our sampling strategy too. Rather than pure random sampling, we can prioritize comments from users the viewer follows, comments getting reactions, or comments from verified accounts. This ensures the "best" comments have a higher chance of being seen.

While sampling reduces load significantly, we're still maintaining persistent SSE connections to millions of concurrent viewers and pushing updates in real-time. The infrastructure costs, while reduced, remain substantial.

The most elegant solution for mega-streams is to fundamentally change our delivery model. Instead of pushing comments in real-time over SSE, we switch to a pull-based model using our existing CDN infrastructure.

The architecture works like this. On the server side, we maintain a ring buffer of the most recent 100-200 comments for each mega-stream. Every second (or more frequently), we take a snapshot of this buffer and write it to Redis or directly to our CDN origin. The CDN distributes this snapshot globally, caching it at edge locations.

On the client side, instead of maintaining an SSE connection, the app polls the CDN every second for the latest snapshot. When a new snapshot arrives, the client doesn't dump all the comments on screen at once (that would look janky). Instead, it smoothly animates the new comments, spacing them out over the polling interval to simulate a continuous stream. The client can even use the timestamps to space comments according to their actual timing, making the experience feel organic.

The nice thing about this approach is that it leverages infrastructure we already have. CDNs are designed to serve the same content to millions of users simultaneously, and that's literally their job. A comment snapshot is just another piece of cacheable content, no different from a video thumbnail.

```mermaid
sequenceDiagram
    participant C as Viewer Client
    participant S as Realtime Server<br/>(ring buffer)
    participant CDN as CDN Edge
    Note over S: Keeps last 100-200<br/>comments per mega-stream
    loop Every second
        S->>CDN: Write snapshot of ring buffer
        CDN-->>CDN: Cache snapshot at edge
    end
    loop Every second
        C->>CDN: Poll for latest snapshot
        CDN-->>C: Cached snapshot
        C->>C: Animate new comments,<br/>spaced over the interval
    end
    Note over C: Optimistically inserts the user's<br/>own comment for read-your-own-write
```

We can set the threshold dynamically too, so when a stream crosses 100,000 concurrent viewers or 500 comments per second, we automatically flip from SSE to CDN delivery. The client handles this transition seamlessly.

The tradeoff is latency. We're now delivering comments with up to 1-2 seconds of delay rather than sub-200ms. But as established earlier, this doesn't matter for mega-streams because users can't meaningfully engage with individual comments anyway.

There's also the question of "read your own write" consistency. When I post a comment, I want to see it immediately, even if others don't see it for another second. The client handles this locally by optimistically inserting the user's own comments into their feed immediately, independent of the CDN polling.

Another subtle complexity is the transition back to SSE when viewership drops. We need hysteresis in our threshold logic to prevent flapping between modes as viewership hovers around the cutoff point.

For most live videos with moderate viewership, the pub/sub approach with viewer co-location handles the coordination problem elegantly. When a single video explodes into mega-stream territory, sampling provides a middle ground, and the CDN snapshot approach offers the most scalable solution at the cost of some latency. In an interview, discussing the sampling approach demonstrates strong understanding while the CDN-based approach shows staff-level thinking because it recognizes that the requirements themselves change at extreme scale.

### 3) How do we handle client disconnections and ensure viewers don't miss comments?

Mobile networks are flaky. Users background apps, walk through tunnels, and switch between WiFi and cellular. A robust live comments system needs to handle these interruptions gracefully, ensuring users can catch up on what they missed without losing their place in the stream.

The simplest approach is to do nothing special. When a user reconnects, they simply start receiving new comments from that moment forward. Any comments posted during their disconnection are lost to them.

This creates a poor user experience, especially for brief disconnections. Imagine you're watching a tense moment in a sports stream, your WiFi hiccups for 5 seconds, and when you reconnect, you've missed all the reactions to the big play. Users will feel like they're missing out, and they'll notice the gap in their comment feed.

For longer disconnections, users might return to a feed that's completely different from where they left off, with no context about what happened in between.

SSE has a built-in mechanism for handling reconnections through the `Last-Event-ID` header. Every comment we send includes a unique event ID (the comment ID works well). When the browser detects a disconnection, it automatically reconnects and includes the last event ID it received. On the server side, when we see this header, we replay missed comments before resuming normal streaming.

For more control, the client can also track the last comment ID locally (in localStorage for web, or app storage for mobile) and explicitly request catch-up via HTTP: `GET /comments/:liveVideoId?since={last_comment_id}&limit=100`. This lets us build a better UX around reconnection. Rather than dumping missed comments on screen instantly, the client can animate them smoothly at 2-3x speed, or show "You missed 47 comments" with an option to jump to live.

For mobile, we can be smarter about battery life. When the app detects it's about to be backgrounded, it can preemptively disconnect the SSE and record its position. When foregrounded, it reconnects and catches up. This is more efficient than maintaining a connection while backgrounded, which most mobile OS's throttle anyway.

We need to set practical limits on how far back we'll replay. If a user was disconnected for an hour, sending thousands of stale comments would overwhelm them. Replaying the last 5 minutes is reasonable, with graceful degradation for longer gaps.

If the user reconnects to a different Realtime Messaging Server than before (likely, given load balancing), that server needs access to the comment history. A shared Redis cache gives any server the ability to replay recent comments for any video.

```mermaid
sequenceDiagram
    participant C as Viewer Client
    participant S as Realtime Server
    participant R as Shared Redis<br/>(recent comments)
    C--xS: Connection drops (tunnel, WiFi switch)
    Note over C: Tracks last comment ID locally
    C->>S: Reconnect with Last-Event-ID
    S->>R: Fetch comments since last ID
    R-->>S: Missed comments (bounded, ~last 5 min)
    S-->>C: Replay missed comments
    S-->>C: Resume live stream
    Note over C: Dedupe by comment ID, merge with SSE
```

The main complexity is coordinating between the SSE stream and HTTP catch-up to avoid duplicates or gaps. If comments arrive via SSE while we're processing the HTTP response, the client needs to deduplicate based on comment IDs and merge correctly.

> When discussing disconnection handling in an interview, SSE's Last-Event-ID mechanism provides the foundation, but a production system needs more. Mention the need for bounded replay (you can't replay an hour of comments), client-side tracking of position, and graceful degradation when replay isn't possible. This shows you've thought about the messy realities of mobile networks and user behavior.

## 🎤 [What is Expected at Each Level?](https://www.hellointerview.com/blog/the-system-design-interview-what-is-expected-at-each-level)

Ok, that was a lot. You may be thinking, "how much of that is actually required from me in an interview?" Let's break it down.

### Mid-level

**Breadth vs. Depth:** A mid-level candidate will be mostly focused on breadth (80% vs 20%). You should be able to craft a high-level design that meets the functional requirements you've defined, but many of the components will be abstractions with which you only have surface-level familiarity.

**Probing the Basics:** Your interviewer will spend some time probing the basics to confirm that you know what each component in your system does. For example, if you add an API Gateway, expect that they may ask you what it does and how it works (at a high level). In short, the interviewer is not taking anything for granted with respect to your knowledge.

**Mixture of Driving and Taking the Backseat:** You should drive the early stages of the interview in particular, but the interviewer doesn't expect that you are able to proactively recognize problems in your design with high precision. Because of this, it's reasonable that they will take over and drive the later stages of the interview while probing your design.

**The Bar for FB Live Comments:** For this question, I expect that candidates proactively realize the limitations with a polling approach and start to reason around a push based model. With only minor hints they should be able to come up with the pub/sub solution and should be able to scale it with some help from the interviewer.

### Senior

**Depth of Expertise**: As a senior candidate, expectations shift towards more in-depth knowledge — about 60% breadth and 40% depth. This means you should be able to go into technical details in areas where you have hands-on experience. It's crucial that you demonstrate a deep understanding of key concepts and technologies relevant to the task at hand.

**Advanced System Design**: You should be familiar with advanced system design principles. For example, knowing how to use pub/sub for broadcasting messages. You're also expected to understand some of the challenges that come with it and discuss detailed scaling strategies (it's ok if this took some probing/hints from the interviewer). Your ability to navigate these advanced topics with confidence and clarity is key.

**Articulating Architectural Decisions**: You should be able to clearly articulate the pros and cons of different architectural choices, especially how they impact scalability, performance, and maintainability. You justify your decisions and explain the trade-offs involved in your design choices.

**Problem-Solving and Proactivity**: You should demonstrate strong problem-solving skills and a proactive approach. This includes anticipating potential challenges in your designs and suggesting improvements. You need to be adept at identifying and addressing bottlenecks, optimizing performance, and ensuring system reliability.

**The Bar for FB Live Comments:** For this question, E5 candidates are expected to speed through the initial high level design so you can spend time discussing, in detail, how to scale the system. You should be able to reason through the limitations of the initial design and come up with a pub/sub solution with minimal hints. You should proactively lead the scaling discussion and be able to reason through the trade-offs of different solutions.

### Staff+

**Emphasis on Depth**: As a staff+ candidate, the expectation is a deep dive into the nuances of system design — I'm looking for about 40% breadth and 60% depth in your understanding. This level is all about demonstrating that, while you may not have solved this particular problem before, you have solved enough problems in the real world to be able to confidently design a solution backed by your experience.

You should know which technologies to use, not just in theory but in practice, and be able to draw from your past experiences to explain how they'd be applied to solve specific problems effectively. The interviewer knows you know the small stuff (REST API, data normalization, etc) so you can breeze through that at a high level so you have time to get into what is interesting.

**High Degree of Proactivity**: At this level, an exceptional degree of proactivity is expected. You should be able to identify and solve issues independently, demonstrating a strong ability to recognize and address the core challenges in system design. This involves not just responding to problems as they arise but anticipating them and implementing preemptive solutions. Your interviewer should intervene only to focus, not to steer.

**Practical Application of Technology**: You should be well-versed in the practical application of various technologies. Your experience should guide the conversation, showing a clear understanding of how different tools and systems can be configured in real-world scenarios to meet specific requirements.

**Complex Problem-Solving and Decision-Making**: Your problem-solving skills should be top-notch. This means not only being able to tackle complex technical challenges but also making informed decisions that consider various factors such as scalability, performance, reliability, and maintenance.

**Advanced System Design and Scalability**: Your approach to system design should be advanced, focusing on scalability and reliability, especially under high load conditions. This includes a thorough understanding of distributed systems, load balancing, caching strategies, and other advanced concepts necessary for building robust, scalable systems.

**The Bar for FB Live Comments:** For a staff+ candidate, expectations are high regarding depth and quality of solutions, particularly when it comes to scaling the broadcasting of comments. I expect staff+ candidates to not only identify the pub/sub solution but proactively call out the limitations around reliability or scalability and suggest solutions. They likely have a good understanding of the exact technology they would use and can discuss the trade-offs of different solutions in detail.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **Split reads from writes.** Comment creation is infrequent while reads dominate, so a simple POST persists comments to DynamoDB, and dedicated Realtime Messaging Servers handle the heavy fan-out of delivering them.
- **Push beats polling, and SSE beats WebSockets here.** Polling can't hit near-real-time targets economically; SSE's one-way streaming over standard HTTP matches the read-heavy imbalance better than a two-way WebSocket per viewer.
- **Coordination is the real scaling problem.** With viewers of one video spread across servers, pub/sub (partitioned via `hash(liveVideoId) % N`) plus consistent-hashing/L7 routing — or a Dispatcher Service — ensures every viewer sees every comment. Redis pub/sub's fire-and-forget nature is fine because comments are persisted anyway.
- **Requirements change at mega-scale.** At thousands of comments/second no human can read every one, so sampling and CDN-snapshot pull delivery (trading sub-200ms for ~1-2s latency) become the elegant answers — staff-level thinking.
- **Handle flaky clients gracefully.** SSE's `Last-Event-ID`, client-side position tracking, a shared Redis cache for replay, and bounded catch-up (~last 5 minutes) let viewers recover missed comments without duplicates.
- **Cursor pagination over offset.** For loading comment history, cursor pagination on `last_comment_id` is stable under inserts/deletes and stays efficient as volume grows, mapping cleanly onto DynamoDB key-based queries.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: Push, Pub/Sub and Cursors

<details>
<summary><strong>Q1 · Mid</strong> · What are Server-Sent Events, and how do they differ from polling and WebSockets?</summary>

**Server-Sent Events (SSE)** keep one HTTP response open and let the server write events into it as they happen. The browser opens it with the `EventSource` API and gets `text/event-stream`. With **polling**, the client asks "anything new?" again and again, and most answers are empty. With a **WebSocket**, the client upgrades the connection to a two-way channel where both sides can send at any time. SSE is one-way, server to client, and the browser reconnects on its own after a drop. That one-way shape fits live comments, where viewers mostly read and post rarely through a normal POST.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is pub/sub, and what does Redis Pub/Sub promise about delivery?</summary>

In **publish/subscribe**, a sender publishes a message to a named channel without knowing who is listening, and every subscriber connected to that channel at that moment receives it. It decouples the comment service from the servers that hold viewer connections. Redis Pub/Sub is **at-most-once**: it keeps no copy, so a subscriber that is disconnected or fails to process a message loses it for good. That is acceptable here only because each comment is already saved in the database, so a viewer can catch up from there.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · How do you load comment history, and why cursor rather than offset pagination?</summary>

Use **cursor pagination** with the last seen comment ID, for example a DynamoDB key condition `commentId < :cursor` with `ScanIndexForward: false` and a limit. Offset pagination makes the database count past all rows before the offset, which gets slower as volume grows. It is also unstable. If a comment is added or deleted while the user scrolls, the offset shifts and the user sees duplicates or gaps. A cursor stays pointed at the right item. It still costs one database query per page.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What is fan-out, and why is it the main cost in live comments?</summary>

**Fan-out** is one write turning into many deliveries. One comment on a stream with 100,000 viewers means 100,000 pushes, so the work grows with comments times viewers, not with comments alone. Writes are rare and cheap. The read side is what you scale, which is why the design splits the comment service from the realtime servers that hold connections. At 5,000 comments a second, even a stream at the 100,000-viewer switch threshold would need 500 million pushes a second, which is why sampling and CDN snapshots appear.

</details>

### 📐 Requirements and Data Model

<details>
<summary><strong>Q5 · Mid</strong> · What are the requirements, and what latency target do you set?</summary>

Functional: viewers post comments on a live video, see new comments while watching, and see comments made before they joined. Non-functional: support **millions of concurrent videos and thousands of comments per second per live video**, favor availability over consistency (eventual consistency is fine), and deliver comments in near real time, under **200ms end-to-end** under typical network conditions. Replies, reactions, authorization and moderation are out of scope.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · Sketch the API and the comments table. Why does the userId not appear in the request body?</summary>

`POST /comments/:liveVideoId` with a message, and `GET /comments/:liveVideoId?cursor={last_comment_id}&pageSize=10&sort=desc`. The userId comes from the **JWT or session token** in the header, because a body value could be tampered with to impersonate someone. Store comments in DynamoDB, keyed by `liveVideoId` and `commentId`, though Postgres or MySQL would work too since there are no complex relationships or transactions.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · Where does a comment ID come from, and why does its ordering matter?</summary>

The ID is the cursor for history, the SSE event ID for reconnects and the key for client dedup, so it must be unique and sort by time. A single database counter is a bottleneck. A **Snowflake-style ID** packs a millisecond timestamp, a machine ID and a per-machine sequence into 64 bits, so many servers generate IDs with no coordination. The catch is that such IDs are only **roughly** time-ordered: Twitter promised ordering within about a second across machines. A comment with a slightly smaller ID can therefore land after a client has read past it, so catch-up should re-read a small overlap and dedupe by ID.

</details>

### 📡 Real-Time Delivery

<details>
<summary><strong>Q8 · Mid</strong> · Why is polling a poor fit for delivering new comments?</summary>

To feel near real time you would have to poll every few milliseconds, which hammers the database and mostly returns nothing. As viewers and comments grow, the polling frequency has to rise, so load grows with the audience. It is fine as a starting point, but the answer for the interview is push.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · WebSockets or SSE for pushing comments to viewers?</summary>

**SSE.** The read/write ratio is very unbalanced, since most viewers read all comments and never post. Opening a two-way channel per viewer carries overhead that mostly goes unused. SSE is a persistent one-way connection over standard HTTP, and the rare comment write uses a normal POST. The costs are that some proxies and load balancers buffer streaming responses, and long-lived connections are harder to monitor. Over HTTP/1.1 browsers allow only six connections per domain, a problem for watching several videos. Over HTTP/2 the limit is negotiated, 100 streams by default.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · One server can't hold millions of SSE connections. Viewers of the same video are on different servers. How does a comment reach all of them?</summary>

Separate **Realtime Messaging Servers** (read side) from the comment service (write side) so each scales independently. Each realtime server keeps an in-memory map from `liveVideoId` to its SSE connections. The comment service publishes to **pub/sub** and the servers push to their viewers. Having every server receive every comment is wasteful, so partition into channels with `hash(liveVideoId) % N` (one channel per video would be too many) and have servers subscribe only to what they need. Under round-robin a server could still end up needing many channels, so a Layer 7 load balancer uses **consistent hashing on `liveVideoId`**, or a mapping in Zookeeper, to co-locate viewers of one video.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · Compare pub/sub with viewer co-location against a Dispatcher service. Which would you pick?</summary>

With a **Dispatcher**, the comment service asks which servers have viewers for this video and the Dispatcher forwards the comment directly. That removes subscription management, centralizes routing and allows rules like load-based routing. Its weakness is keeping the mapping accurate when a stream suddenly gets many viewers, which needs frequent refresh and coordinated cache invalidation across multiple Dispatcher instances backed by Zookeeper or etcd. Pub/sub is typically easier with fewer corner cases, so I would reach for it first. Its cost is keeping subscriptions in sync with load balancing as servers scale and viewers change. LinkedIn's live likes system is a real dispatcher design: each front-end node tells a dispatcher which live videos its connections watch, and the dispatcher sends each like only to those nodes.

</details>

<details>
<summary><strong>Q12 · Staff</strong> · Which pub/sub system, and is fire-and-forget a problem?</summary>

Kafka is scalable and fault tolerant but struggles with **dynamic subscriptions** such as viewers switching videos, and a topic per video may be infeasible. Redis pub/sub has low latency and handles dynamic subscriptions well, so it fits. Fire-and-forget is acceptable here because comments are persisted in the database anyway, and a viewer who misses one during a brief disconnect recovers through the catch-up mechanism. In Redis Cluster, classic pub/sub sends every message to every node, so from Redis 7.0 use **sharded pub/sub** (`SPUBLISH`/`SSUBSCRIBE`), which keeps each channel's messages within the shard that owns its slot.

</details>

<details>
<summary><strong>Q13 · Mid</strong> · Is the 65,535 limit a cap on SSE connections per server?</summary>

No. That number is the range of port numbers. A TCP connection is identified by source IP, source port, destination IP and destination port, so one listening port can hold hundreds of thousands or even millions of connections with proper OS tuning. A server commonly handles about 100k, and CPU, memory and file descriptors become the bottleneck before any theoretical limit. LinkedIn reported about 100,000 persistent connections per front-end machine for its live likes, after working through file descriptor, port and memory limits.

</details>

### 🌍 Mega-Streams

<details>
<summary><strong>Q14 · Staff</strong> · The World Cup final has 5,000 comments per second. What changes?</summary>

At that rate no one can read individual comments. Each of 20 on-screen messages would stay about 4 milliseconds, so low latency and delivering every message stop mattering. First **sample**. Pick a rate based on comment velocity (about 50% at 100 per second, 1-2% at 5,000) so each viewer gets roughly the same number per second. Prioritize comments from followed users, reacted comments or verified accounts. Sampling still leaves millions of persistent connections, so switch to a **pull model**.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · Describe the CDN snapshot design for mega-streams and its trade-offs.</summary>

Keep a **ring buffer** of the last 100-200 comments per mega-stream. Every second, write a snapshot to Redis or the CDN origin. The CDN caches it at the edge, and clients poll it every second and animate new comments spaced over the interval. It uses infrastructure built to serve identical content to millions. The cost is up to **1-2 seconds of latency** instead of sub-200ms. Users do not notice at that scale. Own comments are inserted optimistically for read-your-own-write.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · When do you flip between SSE and CDN delivery, and what can go wrong at the threshold?</summary>

Set it dynamically, for example when a stream crosses 100,000 concurrent viewers or 500 comments per second. The client handles the transition. When viewership falls, switching back needs **hysteresis**, meaning a lower threshold to switch back than to switch over, so the system does not flap between modes while viewership hovers near the cutoff. During a switch the client should dedupe by comment ID, because the last SSE events and the first snapshot can overlap. The user's own optimistic comments must survive the switch.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · The stream is watched in two data centers. How does a comment posted in one reach viewers in the other?</summary>

Either each data center's dispatchers subscribe to the others, or each new comment is published to the dispatchers in every data center. LinkedIn chose **cross-data-center publish** for live likes. The writing side sends each event to the peer dispatchers once, and each data center then fans out locally using its own subscription tables. Subscriptions stay local to each data center, so a viewer joining or leaving never crosses data centers. The cost is that every event goes to every data center, including ones with no viewers for that video.

</details>

### 🔌 Reconnects

<details>
<summary><strong>Q18 · Senior</strong> · A viewer's connection drops for 5 seconds. How do they catch up?</summary>

Doing nothing loses the comments from the gap. SSE has `Last-Event-ID`, so tag every event with the comment ID, and on reconnect the browser sends that header and the server replays what was missed. The client can also track the last ID locally and call `GET /comments/:liveVideoId?since={last_comment_id}&limit=100` for finer control. On reconnect the client dedupes by comment ID when merging catch-up with the live stream.

</details>

<details>
<summary><strong>Q19 · Senior</strong> · The viewer reconnects to a different server, or was gone for an hour. What then?</summary>

A new server has no memory of this viewer, so keep recent comments in a **shared Redis cache** that any server can replay from. Bound the replay, for example the last 5 minutes, since sending thousands of stale comments overwhelms users, and degrade gracefully for longer gaps. On mobile, disconnect SSE before backgrounding, record the position and catch up on foregrounding, which also saves battery.

</details>

### 📖 Sources

- WHATWG HTML Standard, [Server-sent events](https://html.spec.whatwg.org/multipage/server-sent-events.html), and MDN, [Using server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events). The event stream format, automatic reconnect with `Last-Event-ID`, and the HTTP/1.1 six-connection limit.
- Redis, [Pub/Sub](https://redis.io/docs/latest/develop/pubsub/). At-most-once delivery and sharded pub/sub in Redis 7.0.
- Akhilesh Gupta (LinkedIn), [Streaming a Million Likes/Second: Real-Time Interactions on Live Video](https://www.infoq.com/presentations/linkedin-play-akka-distributed-systems/) (QCon talk on InfoQ). SSE connections, in-memory subscription tables, the dispatcher tier, and cross-data-center publishing.
- Twitter, [Snowflake](https://github.com/twitter-archive/snowflake/tree/snowflake-2010). Uncoordinated 64-bit IDs from a timestamp, machine ID and sequence, ordered only to within about a second.

## 📚 Related Concepts

- [Real-Time Updates](../Patterns/Real-TimeUpdates.md) — the broader pattern behind SSE, WebSockets, and pub/sub broadcasting that this problem showcases.
- [Scaling Reads](../Patterns/ScalingReads.md) — caching and CDN strategies for the read-heavy delivery side of the system.
- [Consistent Hashing](../../CoreConcepts/ConsistentHashing.md) — the L7 routing technique that co-locates viewers of the same video on the same server.
- [Redis](../DeepDives/Redis.md) — the low-latency pub/sub and shared replay cache used for coordination and catch-up.
- [Kafka](../DeepDives/Kafka.md) — the alternative pub/sub backbone and its trade-offs for dynamic subscription patterns.
- [Zookeeper](../DeepDives/Zookeeper.md) — the coordination service that keeps Dispatcher/routing mappings in sync.
- [DynamoDB](../DeepDives/Dynamodb.md) — the scalable, highly available store chosen for persisting comments.
- [WhatsApp](Whatsapp.md) — a related real-time messaging breakdown with a more balanced read/write ratio.
