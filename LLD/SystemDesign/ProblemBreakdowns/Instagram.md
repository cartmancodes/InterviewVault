# 📸 Instagram

Practice with guided hints and real-time feedback

> **Overview**: Instagram is a social media platform focused on visual content, letting users share photos and videos with their followers. This breakdown designs the core experience — creating posts, following users, and viewing a chronological feed — for a system serving 500M DAU with 100M posts per day. The central challenges are feed generation at scale (fan-out strategies) and low-latency delivery of large media.

## 📋 Table of Contents
- [Understanding the Problem](#understanding-the-problem)
- [Layman's Explanation](#laymans-explanation)
- [The Set Up](#the-set-up)
- [High-Level Design](#high-level-design)
- [Potential Deep Dives](#potential-deep-dives)
- [What is Expected at Each Level?](#what-is-expected-at-each-level)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Imagine a neighborhood bulletin board where you only want flyers from friends you follow. Running to every friend's house to ask "anything new?" is slow when you follow a thousand people (**fan-out on read**). So when someone posts, a helper drops a copy of the flyer into each follower's **mailbox**, and your board is already full when you look (**fan-out on write**). A celebrity with millions of followers would need millions of mailboxes filled, so you visit their single house at read time instead. The photos sit in a **warehouse** (S3) with copies in **local lockers** (a CDN).

```mermaid
flowchart LR
    A["Regular friend posts<br/>(post created)"] --> B["Helper fills mailboxes<br/>(feed fan-out service)"]
    B --> C["Your mailbox<br/>(precomputed feed in Redis)"]
    D["Celebrity posts<br/>(over 100,000 followers)"] --> E["Celebrity's single house<br/>(Posts table)"]
    C --> F["Your bulletin board<br/>(merged feed)"]
    E --> F
    G["Photo warehouse<br/>(S3)"] --> H["Local lockers<br/>(CDN)"]

    style A fill:#f3e5f5
    style B fill:#FFE4B5
    style C fill:#e1f5ff
    style D fill:#FFB6C1
    style E fill:#e1f5ff
    style F fill:#90EE90
    style G fill:#e1f5ff
    style H fill:#FFE4B5
```

## 🎯 Understanding the Problem

> 📖 **What is Instagram?** Instagram is a social media platform primarily focused on visual content, allowing users to share photos and videos with their followers.

Designing Instagram is one of the most common system design interview questions asked not just at Meta, but across all FAANG and FAANG-adjacent companies. It has a lot of similarities with our breakdowns of [FB News Feed](https://www.hellointerview.com/learn/system-design/problem-breakdowns/fb-news-feed) and [Dropbox](https://www.hellointerview.com/learn/system-design/problem-breakdowns/dropbox), but given the popularity and demand, we decided this warranted its own breakdown.

### [Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#1-functional-requirements)

**Core Requirements**

1. Users should be able to create posts featuring photos, videos, and a simple caption.
2. Users should be able to follow other users.
3. Users should be able to see a chronological feed of posts from the users they follow.

**Below the line (out of scope):**

- Users should be able to like and comment on posts.
- Users should be able to search for users, hashtags, or locations.
- Users should be able to create and view stories (ephemeral content).
- Users should be able to go live (real-time video streaming).

### [Non-Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#2-non-functional-requirements)

> If you're someone who often struggles to come up with your non-functional requirements, take a look at this list of common non-functional requirements that should be considered. Just remember, most systems are all these things (fault tolerant, scalable, etc) but your goal is to identify the unique characteristics that make this system challenging or unique.

Before defining your non-functional requirements in an interview, it's wise to inquire about the scale of the system as this will have a meaningful impact on your design. In this case, we'll be looking at a system with 500M DAU with 100M posts per day.

**Core Requirements**

1. The system should be [highly available](https://www.hellointerview.com/learn/system-design/deep-dives/cap-theorem), prioritizing availability of photos/videos over consistency (eventual consistency is fine, up to 2 minutes).
2. The system should deliver feed content with low latency (< 500ms end-to-end response time for feed requests).
3. The system should render photos and videos instantly (low latency media delivery).
4. The system should be scalable to support 500M DAU.

**Below the line (out of scope):**

- The system should be secure and protect user data (authentication, authorization, encryption).
- The system should be fault-tolerant and highly reliable (no data loss).
- The system should provide analytics on user behavior and engagement.

Here's how it might look on your whiteboard:

![IG Requirements](assets/CzUYE-iTRCtb.2sz_qxnnauuz1.svg)

> Adding features that are out of scope is a "nice to have". It shows product thinking and gives your interviewer a chance to help you reprioritize based on what they want to see in the interview. That said, it's very much a nice to have. If additional features are not coming to you quickly, don't waste your time and move on.

## 🔑 The Set Up

### [Defining the Core Entities](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#core-entities-2-minutes)

Let's start by identifying the core entities we'll need. I prefer to begin with a high-level overview before diving into specifics - this helps establish the foundation we'll build upon. That said, if you're someone who finds value in outlining the complete schema upfront with all columns and relationships defined, that's perfectly fine too! There's no single "right" approach - do what works best for you. The key is to have a clear understanding of the main building blocks we'll need.

To satisfy our key functional requirements, we'll need the following entities:

1. **User:** This entity will store user information like username, profile details, etc. (We'll keep it minimal for now).
2. **Post:** This will include a reference to the media file, a caption, and the user who created it. Crucially, a single Post entity will handle BOTH photos and videos.
3. **Media:** Represents the actual bytes of the media file. We'll use S3 for this.
4. **Follow:** Represents the relationship between two users, where one user (the follower) is following another user (the followee). This captures the uni-directional "follow" relationship.

In the actual interview, this can be as simple as a short list like this. Just make sure you talk through the entities with your interviewer to ensure you are on the same page.

![IG Entities](assets/HTd2xaT9geUP.2puzaubsui__z.svg)

### 🔌 [API or System Interface](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#api-or-system-interface-5-minutes)

The API is the main way users will interact with Instagram. Defining it early helps us structure the rest of our design. We'll start simple and, as always, we can add more detail as we go. I'll just create one endpoint for each of our core requirements.

First, users need to create posts. We'll use a `POST` request for that:

```
POST /posts -> postId
{
  "media": {photo or video bytes},
  "caption": "My cool photo!",
}
```

> We're going to handle the actual upload of the photo or video separately, using a pre-signed URL. I'll get into the details of why we do that later, when we talk about handling large files. For now, I'm just focusing on the basic API to create the post metadata. We can assume the client gets a postId back, which it'll use later.

Next, users need to follow other users. We'll model this as a relationship resource:

```
POST /follows
{
  "followedId": "123"
}
```

> The follower's ID will be extracted from the authentication token (JWT or session), so we don't need to specify it in the request body. This is both more secure and follows the principle of least privilege. In practice, it's fine to include here, you'll just need to compare it to the session before following.

Finally, users need to see their feed. This is a GET request:

```
GET /feed?cursor={cursor}&limit={page_size} -> Post[]
```

We'll use a `cursor` for pagination, and a `limit` to control the page size. I'm keeping the details of the posts array vague for now – we can fill that in later. The important thing is that we return an array of posts, and a `next_cursor` for getting the next page.

## 🏗️ [High-Level Design](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#high-level-design-10-15-minutes)

For our high-level design, we're simply going to work one-by-one through our functional requirements.

### 1) Users should be able to create posts featuring photos, videos, and a simple caption

When a user is active on instagram, they should see a big button somewhere to create a post. Clicking it will take them to a new page or modal that asks for the media they want to upload and a caption which will trigger our `POST /posts` endpoint.

We can lay out the core components necessary to handle this request while making the initial assumption that our media is small enough to be uploaded directly via a single request.

![Create Post](assets/W9d2MWvi7HR7.07lou9y6__9t6.svg)

1. **Clients:** Users will interact with the system through the clients website or app. All client requests will be routed to the system's backend through an API Gateway.
2. **API Gateway:** This serves as an entry point for clients to access the different microservices of the system. It's primarily responsible for routing requests to the appropriate services but can also be configured to handle cross-cutting concerns like authentication, rate limiting, and logging.
3. **Post Service:** Our first microservice is responsible for handling post creation requests. It will receive the media and caption, store the post metadata in the database, the actual bytes on the media in a blob store, and return a `postId` to the client.
4. **Posts DB:** Stores metadata about each post including who created it, when it was created, the caption, and a link to the media in the blob store.
5. **Blob Store:** Stores the actual bytes of the media. We'll use S3 in our case as it's the most popular solution.

Quickly, let's go over what happens when a user uploads a post.

1. The client makes a POST request to the API Gateway with the media and caption.
2. The API Gateway routes the request to the Post Service.
3. The Post Service receives the media and caption, stores the post metadata in the database, and the actual bytes on the media in a blob store.
4. The Post Service returns a `postId` to the client.

Easy enough!

### 2) Users should be able to follow other users

Instagram is social! In order to see the posts of the people we follow, we need to be able to follow other users in the first place.

Importantly, this is a unidirectional relationship. For example, I follow @leomessi, but he (sadly) doesn't follow me back. Thus, I'll see his posts in my feed, but he won't see mine.

We can model this relationship with just a Followers table in our database that stores the `followerId` and `followedId`. Each time we receive a new `POST /follows` request, we'll insert a single new row into our table.

![Followers](assets/h_hHnG2LS_4E.3o6fu1eu4a-2z.svg)

We've added a dedicated Follow Service to handle follow/unfollow operations separately from the Post Service. Since following users happens less frequently than posting and viewing content, this separation lets us optimize and scale each service based on its specific needs.

> We get a lot of comments about people concerned about two services writing to the same database. While some claim that each service should own its data exclusively, this is arguably more academic than practical. Many production systems at FAANG and other large tech companies do have multiple services writing to the same database. The tradeoffs are worth understanding: Separate databases per service:
> ✅ Stronger encapsulation and isolation
> ✅ Independent scaling of database resources
> ✅ Freedom to choose different database technologies per service
> ❌ Requires distributed transactions or eventual consistency for cross-service operations
> ❌ Increases operational complexity (more databases to maintain)
> ❌ Potentially higher infrastructure costs Shared database:
> ✅ Simpler transactions across domain boundaries
> ✅ Easier to maintain referential integrity
> ✅ Often simpler operationally and developmentally
> ❌ Tighter coupling between services
> ❌ Risk of one service's queries affecting another's performance
> ❌ Schema changes require more coordination In practice, many organizations start with shared databases and evolve toward more isolated data stores as specific needs arise. For our Instagram design, having both the Post Service and Follow Service access the same database is a perfectly valid approach, especially since they're dealing with related domain concepts and the coupling between them is natural.

### 3) Users should be able to see a chronological feed of posts from the users they follow

Last up from our core functional requirements is the need to view a chronological feed of posts from the users we follow. Let's start with the simplest approach, and then we'll identify its limitations and improve it in our deep dives. Initially, we could:

1. Get followees: Query the `Follow` table to get a list of `user_id`s that the current user follows.
2. Get Posts: For _each_ of those followed users, query the `Post` table to get their recent posts.
3. Merge and Sort: Combine all the retrieved posts and sort them chronologically (by timestamp or `postId`).
4. Return: Return the sorted posts to the client.

I'm going to opt to have the post service handle this for now rather than creating a new service, but there is no right or wrong answer. You're trading off between the complexity of the system and the cost of the operations.

Note that these queries would be incredibly slow if we needed to look through every single Followers row for every user and then search through every Post row to find the ones we want. To avoid these full table scans, we can add a few [indexes to our database](https://www.hellointerview.com/learn/system-design/deep-dives/db-indexing).

Since we're about to discuss indexing, it's an appropriate time to also choose a database technology. Given the scale, limited number of relationships, and the fact that eventual consistency is acceptable, I'm going to go with [DynamoDB](https://www.hellointerview.com/learn/system-design/deep-dives/dynamodb). That said, [PostgreSQL](https://www.hellointerview.com/learn/system-design/deep-dives/postgres) or most other databases would be equally valid choices, you'll just want to be able to justify your decision.

> Fun fact: Instagram uses PostgreSQL as its main Post metadata database. This is interesting because if you were following the SQL vs NoSQL debates of yesteryear you may be convinced that a SQL DB could not scale to support our 500M DAU. Clearly not the case!

Back to indexing, given we're opting for DynamoDB, we'll need to add a few indexes to our tables to avoid full table scans. For the Follower table, we'll make the partition key the `followerId` and the sort key the `followedId`. This allows us to efficiently query for all users that a given user follows.

For the Post table, we'll make the partition key the `userId` since most of our queries will be to get the posts of a given user. We can make the sort key a composite of `createdAt` and `postId` to ensure chronological ordering while maintaining uniqueness.

![Feed Generation](assets/LCF1r18AyvBv.0wgjk_j8bg_0o.svg)

So here is what happens with our simple approach.

1. The client makes a GET request to the API Gateway with the `cursor` and `limit`.
2. The API Gateway routes the request to the Post Service.
3. The Post Service queries the `Follow` table to get the followed users of the current user.
4. The Post Service queries the `Post` table for each followed user to get their recent posts.
5. The Post Service combines and sorts the posts and returns them to the client, limited by the `cursor` and `limit`.

> You're probably thinking, "wait a minute, what if I'm following thousands of people? This will be crazy slow, even with indexes, right?" And you're right! This is exactly the kind of problem we'll solve in our deep dives.

## 🔬 [Potential Deep Dives](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#deep-dives-10-minutes)

At this point, we have a basic, functioning system that satisfies the core functional requirements of Instagram - users can upload photos/videos, follow other users, and view a chronological feed. However, our current design has significant limitations, particularly around feed generation performance and media delivery at scale. Let's look back at our non-functional requirements and explore how we can improve our system to handle 500M DAU with low latency and global distribution.

### 1) The system should deliver feed content with low latency (< 500ms )

We'll start our deep dives right where we left off with our high-level design -- feed generation. Our current "fan-out on read" approach could work for a small app, but it's not going to scale to 500M DAU.

Let's first understand why in the context of the database we chose.

Our first concern would be that for users following 1,000+ accounts, we need 1,000+ queries to the Posts table to get posts from each of their followed accounts.

DynamoDB does offer batch operations, but each batch is limited to 100 items and 16MB of data. For a user following 1,000 accounts, we'd need at least 10 separate batch operations to query recent posts. While these can operate in parallel, it still creates several major problems.

1. Read Amplification: Every time a user refreshes their feed, we generate a large number of database reads. With 500M daily active users refreshing their feeds multiple times per day, this quickly becomes unsustainable. This is going to get expensive fast.
2. Repeated Work: If two users follow many of the same accounts (which is common), we're repeatedly querying for the same posts. At Instagram's scale, popular posts might be retrieved millions of times.
3. Unpredictable Performance: The latency of a feed request would vary dramatically based on how many accounts a user follows and how active those accounts are. This makes consistent performance nearly impossible.

Let's put this in perspective with some numbers:

- Each feed refresh might need to process 10,000 posts (1,000 followed accounts × 10 posts/day)
- With 500M DAU, if each user refreshes their feed 5 times daily, that's 2.5 billion feed generations per day
- During peak usage (e.g., evenings, major events), we might see 150,000+ feed requests per second

With these numbers, it's evident that even with a well-architected DynamoDB implementation, we'd struggle to maintain our 500ms latency target. We'd either:

1. Need to massively overprovision our database capacity, making the system prohibitively expensive, or
2. Accept higher latencies during peak usage, violating our requirements

This inefficiency is inherent to the fan-out on read model. The core issue is that we're postponing the computational work until read time, which is precisely when users expect immediate results.

Instagram showcases the perfect **scaling reads** scenario - users view hundreds of posts daily but post only occasionally. This extreme read-to-write ratio demands [sharding](https://www.hellointerview.com/learn/system-design/core-concepts/sharding) by user ID for posts, vertical partitioning for different data types (profiles, posts, analytics), and hierarchical storage for older content.

Let's analyze some alternatives. The deep dive walks through a natural evolution — each step fixes a limitation of the previous one:

```mermaid
graph LR
    A["Fan-out on read<br/>query every followee<br/>at read time"] -->|"read amplification<br/>unpredictable latency"| B["+ Redis cache<br/>feed:{user}:{cursor}<br/>-> postIds"]
    B -->|"still fans out<br/>treats symptom"| C["Fan-out on write<br/>precompute feed<br/>into Redis ZSET"]
    C -->|"celebrity<br/>write amplification"| D["Hybrid<br/>write for regulars<br/>read-merge for celebs"]

    style A fill:#FCE5EA
    style B fill:#FFF6C9
    style C fill:#FFF6C9
    style D fill:#DDF3EC
```

The most obvious improvement to the fan-out on read approach is adding a cache in front of the `Posts` table to cache each users recent posts. We can use Redis for this. The idea is simple: before querying the database for a user's followed users' posts, we check the cache. If the posts are in the cache, we return them. If not, we query the database and then store the results in the cache for future requests.

We can key the cache by a combination of the `user_id` and a `cursor` (or timestamp). This lets us get a specific "page" of the feed from the cache. An example key would be: `feed:{user_id}:{cursor}`. The value would be a list of `postId`s.

![Feed Generation with Simple Cache](assets/YUqOIghWyt4a.3_s-2e98vcc3t.svg)

Caching helps but doesn't fundamentally solve our scalability challenges. The cache needs to be massive to achieve a meaningful hit rate at Instagram's scale, and we still perform expensive fan-out reads to aggregate posts from all followed users for every feed request. While caching is a useful optimization, it's treating the symptom rather than addressing the root problem of our fan-out read architecture.

A much better approach is to precompute the feeds. Instead of generating the feed when the user requests it (fan-out on read), we generate it when a user posts (fan-out on write).

Here's how it works: When a user creates a new post, we query the `Follows` table to get all users who follow the posting user. For this to be efficient, we need a Global Secondary Index (GSI) on the `Follows` table with `followedId` as the partition key and `followerId` as the sort key. This lets us quickly find all followers of a user who just posted. For each follower, we prepend the new `postId` to their precomputed feed. This precomputed feed can be stored in a dedicated `Feeds` table (in DynamoDB, for example) or in a cache like Redis.

Let's use Redis. It provides very fast read and write access, perfect for feeds. We can store each user's feed as a sorted set (ZSET in Redis). The members are `postId`s, and the scores are timestamps (or `postId`s, if they are chronologically sortable).

![Precomputed Feeds](assets/BNyN6jJ50YWB.0hu68hteitzal.svg)

**Data Model (Redis):**

- Key: `feed:{user_id}`
- Type: Sorted Set (ZSET)
- Members: `postId`
- Scores: `timestamp` (or `postId`)

When a user requests their feed, we read the top N posts from their sorted set in Redis, which is a single, fast operation. However, we still need to hydrate the posts based on these `postId`s. To do this we have 3 options:

1. For each postId in the cache, go fetch the metadata from the `Posts` table in DynamoDB. This is simple but requires an additional database query for every feed request.
2. Rather than caching the postId, we could cache the entire post metadata in Redis. This way we don't have to make a second query to the `Posts` table to get the post metadata. This is faster but uses more memory and introduces data consistency challenges.
3. Use a hybrid approach with two Redis data structures: one for the feed's postIds (ZSET) and another for a short-lived post metadata cache (HASH). When we need to hydrate posts:
  - First, try to get all post metadata from the Redis post cache
  - For any cache misses, batch fetch from DynamoDB using BatchGetItem
  - Update the Redis post cache with the fetched metadata
  - Return the combined results

The hybrid approach (option 3) gives us the best balance of performance and resource usage. We can tune the TTL of the post metadata cache based on our memory constraints and consistency requirements. For example, if a post were to get updated, like a change to the caption, we would just invalidate the cache for that post and it would be updated in the next feed request.

To recap, here is what happens when a new post is created.

1. We store the post metadata in the `Posts` table and the media in the blob store like before.
2. We put the postId onto a queue to be asynchronously processed by the Feed Fan-out service.
3. The feed fan-out service will query the `Follows` table to get all users who follow the posting user.
4. For each follower, it will prepend the new `postId` to their precomputed feed.
5. The feed fan-out service will store the new feed in Redis.

Then, when a user requests their feed, we:

1. Read the top N posts from their sorted set in Redis.
2. Hydrate the posts based on these `postId`s. We first check if the post metadata is in the Redis post cache. If it is, we use that. If it's not, we batch fetch from DynamoDB using BatchGetItem.
3. Combine the results and return them to the user.

The two halves of this flow — the asynchronous write path that precomputes feeds and the fast read path that hydrates them — look like this over time:

```mermaid
sequenceDiagram
    participant Poster
    participant PostSvc as Post Service
    participant Queue
    participant Fanout as Feed Fan-out Service
    participant Follows as Follows Table
    participant Redis as Redis (ZSET + post cache)
    participant Ddb as Posts DB (DynamoDB)
    participant Reader

    Note over Poster,Ddb: Write path (asynchronous)
    Poster->>PostSvc: create post
    PostSvc->>Ddb: store post metadata
    PostSvc->>Queue: enqueue postId
    Queue->>Fanout: deliver postId
    Fanout->>Follows: get followers of poster
    Fanout->>Redis: prepend postId to each follower feed

    Note over Reader,Ddb: Read path (single fast query + hydrate)
    Reader->>Redis: read top N postIds from feed ZSET
    Redis-->>Reader: postIds
    Reader->>Redis: get post metadata from post cache
    Redis-->>Reader: hits
    Reader->>Ddb: BatchGetItem for cache misses
    Ddb-->>Reader: metadata
    Reader->>Reader: combine and return feed
```

This 'fan-out on write' approach significantly improves read performance, making feed retrieval a fast, single Redis query (plus metadata lookups). However, we've traded read-time complexity for write-time complexity and increased storage. The primary challenge is write amplification, especially the 'celebrity problem'. A single post by a user with millions of followers triggers millions of writes to Redis, potentially overwhelming our system and increasing write latency for popular users. This is because we need to update the feed cache for the millions of people following them.

We can address the main limitation of the precompute approach, that celebrities will result in massive write amplification, by using a hybrid approach. We combine fanout-on-write for most users with fanout-on-read for popular accounts. This provides a good balance: fast reads for most users and manageable write amplification.

Here's how it works: We define a threshold for the number of followers. Let's say, 100,000 followers. For users with fewer than 100,000 followers, we precompute their followers' feeds just like in the "good" approach above. For users with more than 100,000 followers (the "celebrities"), we DON'T precompute their posts into their followers' feeds.

Instead:

1. When a "celebrity" posts, we add the post to the `Posts` table and do not trigger an asynchronous feed update for their followers.
2. When a user requests their feed: We fetch the precomputed portion of their feed from Redis (posts from users with < 100,000 followers). Then, we also query the `Posts` table for recent posts from the "celebrities" they follow. We then merge the precomputed feed with the recent posts from celebrities, chronologically and return the merged feed.

Thus, we end up with an effective mix between pre-computation and real-time merging.

1. Fanout-on-write for the majority of users (follower count < 100,000)
2. Fanout-on-read for the few "celebrity" users (follower count > 100,000)

```mermaid
graph TB
    P["New post created"] --> T{"Poster follower count<br/>&gt; 100,000?"}
    T -->|"No (regular user)"| W["Fan-out on write<br/>prepend postId to each<br/>follower feed in Redis"]
    T -->|"Yes (celebrity)"| S["Skip fan-out<br/>store in Posts table only"]

    R["Feed request"] --> M["Read precomputed feed<br/>from Redis ZSET"]
    M --> Q["Query Posts table for<br/>recent celebrity posts"]
    S -.->|"read time"| Q
    W -.->|"read time"| M
    Q --> MG["Merge chronologically<br/>and return"]

    style W fill:#DDF3EC
    style S fill:#FFF6C9
    style M fill:#EAF5FD
    style Q fill:#EAF5FD
    style MG fill:#DDF3EC
    style T fill:#FFF6C9
```

As is always the case, more complexity comes with its own tradeoffs. The 100,000 follower threshold needs to be carefully tuned - set it too low and we don't solve the write amplification problem, set it too high and we impact read performance for too many users.

Users following many celebrities will experience slower feed loads than those who don't, creating an inconsistent user experience. We'll need to set clear SLAs for different user segments and potentially implement additional caching specifically for celebrity posts. We also introduce storage complexity by maintaining two separate systems - the precomputed feeds in Redis for regular users and the real-time query system for celebrity posts. This increases operational complexity and requires careful monitoring of both systems.

Despite these challenges, this hybrid approach has proven effective in practice. Instagram actually uses a similar approach in production, demonstrating that the benefits outweigh the added complexity.

The fanout on write is a good example of the pattern **managing long-running tasks**. When a user posts, we need to update the feeds of all their followers. This is a long-running task that can take a while to complete and need to happen asynchronously.

> When proposing Redis as a feed storage solution in your system design, make sure to proactively address durability concerns. Some interviewers could rightfully question what happens if your Redis instances go down. Without proper persistence configuration, you could lose all cached feed data, causing service degradation and poor user experience. In your interview, you could explain that you'd implement Redis Sentinel for high availability with automatic failover, potentially use Redis Cluster for data sharding across multiple nodes, and configure persistence options like AOF (Append-Only File) or RDB snapshots to recover data after failures. A thoughtful statement like "We'd implement Redis with AOF persistence and Sentinel for failover to handle node failures with minimal data loss" demonstrates you've considered potential failure modes and aren't treating Redis as a magical black box.

### 2) The system should render photos and videos instantly, supporting photos up to 8mb and videos up to 4GB

There are two key challenges to large media files.

1. Upload efficiency.
2. Download/viewing latency.

Lets take these one at a time.

First, as we discuss in both [DropBox](https://www.hellointerview.com/learn/system-design/problem-breakdowns/dropbox) and [YouTube](https://www.hellointerview.com/learn/system-design/problem-breakdowns/youtube), uploading large media files requires chunking. This is because a single HTTP request is usually constrained to a max payload size < 2GB. Thus, in order to upload a 4GB video, we would need to send at least 2 (in practice, more given metadata) requests.

A common solution is to use AWS S3's multipart upload API. At a high-level, here is how it works:

1. First, we will call `POST /posts` to create the post metadata and get a `postId` as before, but now it will also return a pre-signed URL that can be used to upload the media. This URL is valid for a limited time (e.g., 1 hour) and allows the user to upload directly to S3 without having to go through our servers.
2. Client side, we use the multipart upload API to upload the file in chunks to the pre-signed URL.
3. S3 will automatically handle reassembling the chunks and store the final file in S3.

Instagram's approach to handling large media files demonstrates the **large-blobs pattern** used across many interviews. The combination of presigned URLs for direct uploads, chunked uploads for reliability, and CDN distribution for global access appears in many systems handling substantial file transfers, from video platforms to file storage services.

When we initially uploaded the post metadata, we would include a media upload status field originally set to `pending`. Once the media is uploaded, we update the post metadata with the S3 `object_key` and update the media upload status to `complete`.

There are two main ways to handle the post metadata update after upload completion:

1. Client-driven approach: The client sends a PATCH request to update the post metadata with the S3 `object_key` and sets the media upload status to `complete` once the multipart upload finishes.
2. Server-driven approach: We configure S3 event notifications to trigger a Lambda function or background job when the multipart upload completes. This job then updates the post metadata automatically.

The client-driven approach (Option 1) is simpler to implement but less reliable since we have to trust clients to properly report upload completion. The server-driven approach (Option 2) is more complex but provides better data consistency guarantees since our backend maintains full control over the metadata updates. Most production systems opt for Option 2 despite the added complexity.

![Upload](assets/IWaC_rTcexs0.0nq5rx0aetl0n.svg)

Now that we have all our media uploaded and in S3, let's talk about how we get it to render quickly when a user views it.

The simplest approach would be to serve media directly from S3. When a user views a post, we return the S3 URL for the media file, and their client downloads it directly from S3. This is straightforward to implement and works fine for small applications, but it doesn't scale well for a global application like Instagram.

![Direct S3 Serving](assets/QknYCZ33yhvZ.00p1mp9m5lvjl.svg)

This approach falls short in several ways. First, users far from our S3 bucket's region will experience high latency when loading media. A user in Singapore accessing media stored in us-east-1 might wait seconds for images to load. Second, every request hits S3 directly, which becomes expensive at scale and doesn't take advantage of any caching. Finally, we're serving the same high-resolution files to all users regardless of their device or network conditions, wasting bandwidth and slowing down the user experience.

A significant improvement is to put a CDN like CloudFront in front of our S3 bucket. The CDN maintains a global network of edge locations that cache our media files closer to users. When a user requests media, they're automatically routed to the nearest edge location. If the media isn't cached there, the CDN fetches it from S3 and caches it for future requests.

This way, instead of our Singaporean user waiting seconds to load an image originally stored on the US East Coast, they can load it from a server in the region closest to them.

We can configure the CDN to cache files based on their type and popularity. For example, we might cache images for 24 hours at edge locations since they rarely change once uploaded. This dramatically reduces latency for users and load on our origin S3 bucket. We can also use the CDN's built-in compression to reduce file sizes during transfer.

![Global CDN Distribution](assets/LwtPHEQb4LUM.27v5o30gfly4p.svg)

While this solves our global distribution problem, we're still serving the same files to all users. A user on a mobile device with a slow connection receives the same high-resolution image as someone on a fast desktop connection. We also have limited control over the caching strategy, which means popular media might get evicted from edge locations due to cache size limits, leading to unnecessary origin fetches.

The most effective solution combines CDN distribution with dynamic media optimization. When media is uploaded, we use a media processing service (like Cloudinary or Imgix) to generate multiple variants optimized for different devices and network conditions. For images, this includes different resolutions and formats like WebP for supported browsers. For videos, we create multiple quality levels and use adaptive streaming (more details in the [YouTube](https://www.hellointerview.com/learn/system-design/problem-breakdowns/youtube) breakdown).

The CDN then serves these optimized variants based on the requesting device and network conditions. Mobile users automatically receive appropriately sized images, while desktop users get higher resolution versions. The client includes device information and network conditions in its requests, allowing the CDN to serve the most appropriate variant.

We also implement intelligent caching strategies. Popular media is cached more aggressively at edge locations, while less accessed content might have shorter TTLs. For viral content that suddenly gains popularity, we can proactively warm caches in regions where we predict high viewership.

![CDN with Dynamic Media Optimization](assets/sOm9c9LhdJ_6.3ki0epe13y7ec.svg)

This approach significantly improves user experience but introduces more complexity in our system. We need to manage multiple versions of each media file, increasing storage costs and complexity. The media processing pipeline adds latency to uploads and requires careful monitoring. Despite these challenges, this is the approach most large-scale media platforms use as it provides the best balance of performance and manageability.

### 3) The system should be scalable to support 500M DAU

We've been keeping scale in mind throughout our deep dives, but let's summarize the key design choices that enable us to efficiently serve 500M daily active users while maintaining performance and reliability.

1. Precomputed Feeds (Hybrid Approach): The cornerstone of our scalable feed generation is the hybrid approach. By precomputing feeds for the vast majority of users (those following accounts with fewer than our defined threshold of followers), we drastically reduce read-time load. The real-time merging for "celebrity" posts is a carefully considered trade-off to manage write amplification.
2. Content Delivery Network (CDN): Using a CDN like CloudFront for media delivery is essential for global scalability and low-latency access. Dynamic media optimization further improves performance for diverse devices and network conditions.
3. Chunked Uploads: For large files (especially videos), chunking uploads improves reliability and user experience, and allows for parallel uploads.
4. Database Choice and Indexing: Our choice of DynamoDB (or a similarly scalable NoSQL database) provides horizontal scalability for metadata storage. The careful use of partition keys and sort keys ensured efficient queries.

Let's do some math and determine whether our existing scaling strategies are sufficient.

For the media files themselves, we can assume an average media size of ~2MB, so `100M * 2MB = 200TB` of binary data each day.

Starting with the media, this is about 750 PB of data over 10 years. S3 can handle this, but it's not cheap. If we worry about cost, we can always move the media that has not been accessed in a long time to cheaper storage like [Glacier](https://aws.amazon.com/pm/s3-glacier).

For the metadata, we're looking at `100M * 1KB = 100GB` of new (non-binary) data created each day. Similarly, if we grow concerned about the price of DynamoDB, we can move infrequently accessed data over to S3.

> This is a common pattern. The warmer the storage, the more expensive it is. Working back from CDN -> Cache/Memory -> SSD -> HDD -> Tape, we can always take data that is infrequently accessed and move it "down a level" to save money.

When it comes to throughput, as always, we can dynamically horizontally scale our microservices to handle the load. This happens automatically with most cloud providers and is triggered based on either CPU or memory usage thresholds. Each set of horizontally scaled microservices thus implicitly has a load balancer in front of it to distribute the traffic.

After all is said and done, you might have a design that looks something like this:

## 🎤 [What is Expected at Each Level?](https://www.hellointerview.com/blog/the-system-design-interview-what-is-expected-at-each-level)

So, what am I looking for at each level?

### Mid-level

At mid-level, I'm looking for a candidate's ability to create a working, high-level design that addresses the core requirements of Instagram. They should understand the basic components needed for photo/video upload, user follows, and feed generation. I expect them to propose a simple database schema and explain how posts would be stored and retrieved. While they might initially suggest a naive fan-out on read approach, with some hints they should be able to recognize its limitations and arrive at a fan-out on write solution. I want to see them problem-solve through performance bottlenecks when prompted. They should also grasp basic media storage concepts like using S3 and understand why a CDN might be necessary, even if they don't dive into the details of media optimization.

### Senior

For senior candidates, I expect you to nail the majority of the deep dives, particularly around feed generation optimization and media delivery. You should understand the tradeoffs between fan-out on read, fan-out on write, and hybrid approaches, and be able to articulate why Instagram would choose a hybrid model to solve the "celebrity problem." I expect knowledge of efficient media upload handling for large files, and strong justifications for your technology choices. You should be able to discuss database indexing strategies in detail and understand how to optimize for our read-heavy workload. You likely would not have time to cover all the deep dives we did here, but if asked, you should be able to articulate the key tradeoffs and arrive at a reasonable solution.

### Staff+

For staff candidates, I'm evaluating your ability to identify the true scalability bottlenecks and propose elegant solutions that balance complexity against real needs. You should quickly recognize that feed generation and media delivery are the key challenges and focus your design accordingly. I expect you to discuss system evolution over time - how would we handle growing from 1M to 500M users? Rather than immediately jumping to complex distributed systems, you should be able to articulate where simpler solutions suffice and precisely when we'd need to evolve to more sophisticated approaches. Staff candidates demonstrate a keen understanding of operational concerns, anticipate failure modes, and propose robust solutions that prioritize user experience above all.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **Feed generation is the core challenge.** With 500M DAU and an extreme read-to-write ratio, fan-out on read collapses under read amplification, repeated work, and unpredictable latency — precomputing feeds (fan-out on write) moves the work to write time when users aren't waiting.
- **Precompute into Redis, but watch the celebrity problem.** Store each feed as a sorted set (ZSET of `postId`s scored by timestamp) and hydrate metadata via a hybrid Redis-cache + DynamoDB `BatchGetItem` lookup. A single celebrity post fans out to millions of writes.
- **The hybrid model is the production answer.** Fan-out on write for users under ~100K followers, fan-out on read (merge at query time) for celebrities above the threshold — a tunable trade-off that Instagram uses in practice.
- **Media needs its own pipeline.** Presigned URLs + S3 multipart (chunked) uploads handle large files (photos up to 8MB, videos up to 4GB); server-driven completion (S3 events) keeps metadata consistent.
- **A CDN with dynamic media optimization is essential** for global, low-latency delivery — serve device- and network-appropriate variants (resolution, WebP, adaptive streaming) from edge locations instead of hitting S3 directly.
- **Scale with the right primitives:** shard by user ID, index carefully (partition + sort keys), horizontally scale stateless services behind load balancers, and tier cold media/metadata down to cheaper storage (Glacier, S3) to control cost.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: The Building Blocks

<details>
<summary><strong>Q1 · Mid</strong> · What is a CDN, and what happens when a user asks for a photo the nearest edge does not have yet?</summary>

A **CDN** is a network of edge servers (points of presence) that keep cached copies of content close to users. DNS sends the request to the nearest edge. On a **hit**, the edge returns the file at once. On a **miss**, it fetches the file from the origin (here an S3 bucket), streams it to the user and keeps a copy for the next request. So the first viewer in Singapore of a photo stored in us-east-1 pays the long trip, and the viewers after them get it from the Singapore edge. Photos suit this well because they never change once uploaded.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is a pre-signed URL, and why do clients upload media through one instead of through your API?</summary>

A **pre-signed URL** is a link your backend signs with its own credentials. It lets whoever holds it perform one specific action, such as a `PUT` to one object key, until it expires. The client sends the bytes straight to S3, so app servers only hand out the URL and record metadata. They never carry gigabytes of video. The URL can do no more than its creator is allowed to do, and only for the key and time window you set. For example, `POST /posts` returns a URL that accepts one upload to that post's key for the next hour.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What is a Redis sorted set, and why is it a good shape for a precomputed feed?</summary>

A **sorted set** holds unique members, each with a numeric score, and keeps them ordered by score. Redis stores it as a skip list plus a hash table, so `ZADD` costs O(log N) and reading the newest N entries needs no sorting at read time. For a feed, the key is `feed:{userId}`, each member is a `postId` and the score is the post time. Members are unique, so adding the same post twice only rewrites its score and never duplicates it. `ZREMRANGEBYRANK` trims old entries so each feed stays bounded.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · Why does the Post Service put new posts on a queue instead of updating followers' feeds itself?</summary>

A **message queue** holds work durably until a separate worker takes it. The Post Service saves the post, enqueues its `postId` and returns. The fan-out service then reads the queue at its own pace. Post latency no longer depends on follower count, bursts are absorbed, and a failed fan-out is retried instead of lost. The cost is that followers see the post a little later, which the 2-minute freshness budget allows. For example, an account with 50,000 followers gets its response in milliseconds while 50,000 feed writes drain in the background.

</details>

### 📐 Requirements and Data Model

<details>
<summary><strong>Q5 · Mid</strong> · What are the requirements and scale for an Instagram design?</summary>

Functional: create posts with photos or videos and a caption, follow users, and see a chronological feed of posts from people you follow. Non-functional: availability over consistency (eventual consistency up to **2 minutes**), feed responses under **500ms**, instant media rendering and **500M DAU** with 100M posts per day. Likes, comments, search, stories and live are out of scope.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · What are the core entities, and how do you key the tables?</summary>

User, Post (one entity for photos and videos), Media (the bytes in S3) and Follow (one-directional). In DynamoDB, the Follow table uses `followerId` as partition key and `followedId` as sort key, to list who a user follows. The Post table uses `userId` as partition key and a composite of `createdAt` and `postId` as sort key, for chronological order and uniqueness. A GSI on Follow with `followedId` as partition key and `followerId` as sort key finds followers. Instagram itself shards post data across PostgreSQL servers, so SQL can scale to this.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · Should the Post Service and the Follow Service share a database?</summary>

It is a trade-off. Separate databases give isolation, independent scaling and technology freedom, but need distributed transactions or eventual consistency and add operations. A shared one gives simpler transactions and integrity, but tighter coupling and the risk that one service's queries hurt the other. Many production systems start shared and separate later. Here sharing is fine, since the domains are related. Note that separate services do not require separate databases: the Follow Service is split out because following happens less often than posting and viewing, so each service scales on its own while both use one store.

</details>

### 📰 Feed Generation

<details>
<summary><strong>Q8 · Senior</strong> · Why does fan-out on read fail at 500M DAU?</summary>

A user following 1,000 accounts needs recent posts from 1,000 partitions on every refresh. DynamoDB's `BatchGetItem` cannot help: it fetches up to 100 items (16MB) by exact primary key, and "latest posts of user X" is a range query, so each followee costs its own `Query`. The problems are **read amplification** on every refresh, **repeated work** since users share followees, and **unpredictable latency** that grows with follow count. At 500M DAU refreshing 5 times a day that is **2.5 billion feed generations per day**, peaking above 150,000 requests per second. You would either overprovision hugely or break the 500ms target.

</details>

<details>
<summary><strong>Q9 · Mid</strong> · A cache in front of the Posts table seems easy. Why isn't it enough?</summary>

You can key it as `feed:{user_id}:{cursor}` to a list of post IDs. But the cache must be massive to get a good hit rate at this scale, and misses still do the expensive fan-out reads over all followed users. It treats the symptom, not the cause, which is doing the work at read time, when users expect immediate results.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Walk me through fan-out on write, including the Redis data model.</summary>

When a post is created, store its metadata and media as before, and put the `postId` on a **queue**. The Feed Fan-out Service reads the Follows table (using the GSI on `followedId`) and adds the postId to each follower's feed. Each feed is a Redis **sorted set** at `feed:{user_id}`, with `postId` members scored by timestamp. A feed read becomes one fast Redis read. The cost is write amplification and extra storage, much of it spent on followers who rarely open the app. That is why the standard texts favor pull for inactive users and celebrities.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · How do you turn the list of postIds into a full feed response?</summary>

Three options. Fetch each post from DynamoDB, which adds a query per feed request. Cache full metadata in the feed, which is faster but uses more memory and causes consistency issues. Or a **hybrid**: feed IDs in a ZSET plus a short-lived post metadata cache in a Redis HASH. Read metadata from Redis, batch-fetch the misses from DynamoDB with `BatchGetItem` (which works here because you now know each post's exact key) and update the cache. That balances performance and memory. If a caption changes, invalidate that post's cache entry.

</details>

<details>
<summary><strong>Q12 · Staff</strong> · How do you handle celebrities, and how do you pick the threshold?</summary>

A post by an account with millions of followers triggers millions of Redis writes. Use a **hybrid**. Above a threshold such as **100,000 followers**, do not fan out. Just store the post in the Posts table. On a feed read, take the precomputed feed from Redis, query the Posts table for recent posts from the celebrities this user follows, merge chronologically and return. Tuning cuts both ways. Set the threshold too high and few accounts are skipped, so large accounts still cause heavy write amplification. Set it too low and many accounts are merged at read time, which slows feeds for too many users. Users who follow many celebrities get slower feeds, so set SLAs per segment and consider extra caching for celebrity posts.

</details>

<details>
<summary><strong>Q13 · Staff</strong> · An interviewer asks what happens if your Redis feed store goes down.</summary>

State it before being asked. Without persistence you lose every precomputed feed and fall back to slow reads. Run replicas with automatic failover: **Redis Sentinel** does this for a non-clustered primary, and **Redis Cluster** shards the data and handles its own failover, so you pick one, not both. Add AOF persistence if a cold restart must not lose feeds; with the default fsync every second, a crash loses about one second of writes. Because a feed is a view derived from the Posts and Follows tables, the last resort is rebuilding it with fan-out on read.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · A fan-out worker crashes after writing to half of a user's 50,000 followers. What happens?</summary>

The queue redelivers the message, because the worker never acknowledged it, and another worker starts the fan-out again. That is safe only if each feed write is **idempotent**. With a sorted set it is: `ZADD` of a `postId` that is already present just sets the same score again, so the first 25,000 followers do not get a duplicate. A Redis list would need a check before each push. For very large follower lists, split the fan-out into batches with their own messages, so a crash repeats one batch rather than the whole job.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · The page says the feed score can be a timestamp or a time-sortable <code>postId</code>. Which do you use?</summary>

Use the timestamp in milliseconds and keep the ID as the member. Redis stores scores as 64-bit floating point numbers, which hold integers exactly only up to 2^53. A 64-bit time-sortable ID, such as Instagram's (41 bits of milliseconds, 13 bits of shard ID, 10 bits of sequence), goes far past that, so the score is only a rounded copy of the ID and IDs created in the same millisecond can share one score. Time order survives, because rounding never reorders values and the millisecond sits in the top bits, but the score no longer names one post, so a score-based cursor can skip or repeat entries. A millisecond timestamp is exact and fits easily. Posts with equal scores are ordered by member, so page with the pair (score, postId).

</details>

### 🖼️ Media

<details>
<summary><strong>Q16 · Senior</strong> · How do you upload a 4GB video?</summary>

Use **multipart upload**. A single S3 `PUT` tops out at 5GB, and AWS recommends multipart from 100MB, because one long request over a phone network fails often and must restart from zero. `POST /posts` creates the metadata with an upload status of `pending`. The backend starts a multipart upload and returns a **pre-signed URL for each part**. The client uploads the parts in parallel and retries only the parts that fail, then the upload is completed and S3 joins the parts. Parts are 5MiB to 5GiB, with at most 10,000 per object.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · Who marks the upload complete, the client or the server?</summary>

A client PATCH is simple but less reliable, since you trust the client to report completion. The better choice is **server-driven**. Subscribe to the `s3:ObjectCreated:CompleteMultipartUpload` event, which triggers a Lambda or background job that writes the `object_key` and sets the status to `complete`. It is more complex but gives stronger consistency, and most production systems choose it. S3 delivers these events at least once and not always in order, so make the handler idempotent, for example a conditional update from `pending` to `complete`.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · How do you make photos and videos render instantly worldwide?</summary>

Serving directly from S3 is slow for distant users (for example Singapore versus us-east-1), expensive and sends the same huge file to every device. Put a **CDN** such as CloudFront in front so media is cached at the nearest edge. Better, run a media processing service on upload to create variants, such as different resolutions and WebP for images and multiple quality levels with adaptive streaming for video. The CDN serves the variant that fits the device and network. The cost is more storage and upload-pipeline latency. For viral content, warm caches ahead of time in regions where you predict high viewership.

</details>

### 📈 Capacity and Evolution

<details>
<summary><strong>Q19 · Senior</strong> · Estimate the storage you need.</summary>

Media: 100M posts per day * ~2MB = **200TB per day**, about **750PB over 10 years**. S3 can hold it, but it is expensive, so move rarely accessed media to cheaper storage such as Glacier. Metadata: 100M * 1KB = **100GB per day**, and cold data can move to S3 if DynamoDB cost is a concern. The general rule is that warmer storage costs more, so move infrequently used data down a level.

</details>

<details>
<summary><strong>Q20 · Staff</strong> · You would not build all of this on day one. How does the design evolve from 1M to 500M DAU, and what tells you it is time for each step?</summary>

Start simple: fan-out on read over well-indexed tables in one database (Instagram itself runs post data on sharded PostgreSQL), S3 for media behind a CDN, and presigned uploads. Add **precomputed Redis feeds** when feed latency or read cost from fan-out on read threatens the 500ms target. Add the **celebrity hybrid** when large accounts make fan-out writes spike and fall behind the 2-minute freshness window. Add **media variants** and adaptive streaming when mobile and distant users dominate traffic and bandwidth cost. Tier cold media to Glacier once storage cost matters, at about 200TB of new media a day. Each step adds operational cost, so tie it to a measured symptom rather than adding it up front.

</details>

### 📖 Sources

- Instagram Engineering, [Sharding & IDs at Instagram](https://web.archive.org/web/2023if_/https://instagram-engineering.com/sharding-ids-at-instagram-1cf5a71e5a5c) (archived copy). Covers sharding post data across PostgreSQL and the 64-bit time-sortable ID: 41 bits of time, 13 bits of shard ID, 10 bits of sequence.
- Alex Xu, ByteByteGo, [Design a News Feed System](https://bytebytego.com/courses/system-design-interview/design-a-news-feed-system). Covers fanout on write vs read, the hybrid for celebrities, wasted work on inactive users, and storing only IDs in the feed cache.
- Redis, [Sorted sets](https://redis.io/docs/latest/develop/data-types/sorted-sets/), [ZADD](https://redis.io/docs/latest/commands/zadd/), [Sentinel](https://redis.io/docs/latest/operate/oss_and_stack/management/sentinel/) and [Persistence](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/). Covers the skip list plus hash table, O(log N) adds, the 2^53 score precision limit, Sentinel being for non-clustered Redis, and AOF fsync every second.
- AWS, [Multipart upload](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html), [its limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html), [Uploading objects](https://docs.aws.amazon.com/AmazonS3/latest/userguide/upload-objects.html), [presigned URLs per part](https://aws.amazon.com/blogs/compute/uploading-large-objects-to-amazon-s3-using-multipart-upload-and-transfer-acceleration/) and [S3 event types](https://docs.aws.amazon.com/AmazonS3/latest/userguide/notification-how-to-event-types-and-destinations.html). Covers the 5GB single PUT limit, 100MB guidance, part sizes, the completion event and at-least-once event delivery.
- AWS, [How CloudFront delivers content](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/HowCloudFrontWorks.html) and [BatchGetItem](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_BatchGetItem.html). Covers edge hits and misses, and that a batch fetches up to 100 items or 16MB by primary key.

## 📚 Related Concepts

- [Scaling Reads](../Patterns/ScalingReads.md) — the pattern this design showcases; fan-out strategies and caching for read-heavy feeds.
- [Managing Long-Running Tasks](../Patterns/ManagingLongRunningTasks.md) — the asynchronous fan-out-on-write pipeline (queue + fan-out service).
- [Handling Large Blobs](../Patterns/HandlingLargeBlobs.md) — presigned URLs, chunked uploads, and CDN distribution for media.
- [Sharding](../../CoreConcepts/Sharding.md) — sharding by user ID and partition/sort key design.
- [Caching](../../CoreConcepts/Caching.md) — cache keys, TTLs, and invalidation used for feeds and post metadata.
- [Redis](../DeepDives/Redis.md) — the ZSET-backed feed store, plus Sentinel/persistence for durability.
- [DynamoDB](../DeepDives/Dynamodb.md) — the metadata store with GSIs powering the Follows and Posts tables.
- [FB News Feed](FbNewsFeed.md) — the closely related feed-generation breakdown referenced throughout.
