# 📰 FB News Feed

> **Overview**: Facebook pioneered the News Feed, a product that shows recent stories from users in your social graph. This breakdown designs a News Feed that lets users create posts, follow others, and view a reverse-chronological feed at massive scale (2B users). The central challenge is **fan-out** — efficiently delivering posts when users follow many accounts or are followed by many, which we solve by trading between computing feeds on read versus on write.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [Understanding the Problem](#understanding-the-problem)
- [The Set Up](#the-set-up)
- [High-Level Design](#high-level-design)
- [Potential Deep Dives](#potential-deep-dives)
- [What is Expected at Each Level?](#what-is-expected-at-each-level)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Imagine everyone has a **mailbox** (their feed). When you post, a helper drops a copy into each follower's mailbox, so it is already full when they open it (**fan-out on write**). A celebrity with 90+ million followers would take forever to deliver, so their posts stay on their own **shelf** (the post table). Each reader's feed then grabs the latest from the shelf when they open it and merges it in (**fan-out on read**). Normal accounts are delivered, celebrities are fetched, and that **hybrid** is the heart of the design.

```mermaid
flowchart LR
    A["Normal friend posts<br/>(post created)"] --> B["Helpers deliver copies<br/>(queue and feed workers)"]
    B --> C["Follower mailbox<br/>(precomputed feed table)"]
    D["Celebrity posts<br/>(high-follow account)"] --> E["Celebrity shelf<br/>(post table and cache)"]
    C --> F["Reader opens mailbox<br/>(feed service merges and sorts)"]
    E --> F

    style A fill:#f3e5f5
    style B fill:#FFE4B5
    style C fill:#e1f5ff
    style D fill:#FFB6C1
    style E fill:#e1f5ff
    style F fill:#90EE90
```

## 🧭 Overview

Practice with guided hints and real-time feedback

Watch the author walk through the problem step-by-step

Watch the author walk through the problem step-by-step

## 🎯 Understanding the Problem

> 📰 What is Facebook's News Feed Facebook is a social network which pioneered the News Feed , a product which shows recent stories from users in your social graph.

This is a classic system design problem dealing with fan-out and data management. For this problem, let's assume we're handling uni-directional "follow" relationships as opposed to the bi-directional "friend" relationships which were more important for the earliest versions of Facebook.

Let's start by defining our requirements.

### [Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#1-functional-requirements)

**Core Requirements**

1. Users should be able to create posts.
2. Users should be able to friend/follow people.
3. Users should be able to view a feed of posts from people they follow, _in reverse chronological order_ (newest first).
4. Users should be able to page through their feed.

**Below the line (out of scope):**

- Users should be able to like and comment on posts.
- Posts can be private or have restricted visibility.

For the sake of this problem (and most system design problems for what it's worth), we can assume that users are already authenticated and that we have their user ID stored in the session or JWT.

### [Non-Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#2-non-functional-requirements)

**Core Requirements**

1. The system should be highly available (prioritizing availability over consistency). We'll tolerate up to 1 minute of post staleness (eventual consistency).
2. Posting and viewing the feed should be fast, returning in < 500ms.
3. The system should be able to handle a massive number of users (2B).
4. Users should be able to follow an unlimited number of users, users should be able to be followed by an unlimited number of users.

> Having quantities on your non-functional requirements will help you make decisions during your design. A system which is single-digit millisecond fast requires a dramatically different architecture than a "fast" system which can take a second to respond.

Here's how it might look on your whiteboard:

![Facebook News Feed Requirements](assets/0T5jOOhg98yD.0i4wk-zw-d2qf.svg)

## 🏗️ The Set Up

### Planning the Approach

The hard part of this design is going to be dealing with the potential of users who are following a massive number of people, or people with lots of followers (a problem known as "fan out"). We'll want to move quickly to satisfy the base requirements so we can dive deep there. For this problem (like many!), following our functional requirements in order provides a natural structure to the interview, so we'll do that.

### [Defining the Core Entities](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#core-entities-2-minutes)

Starting with core entities gives us a set of terms to use through the rest of the interview. This also helps us to understand the data model we'll need to support the functional requirements later.

For the News Feed, the primary entities are easy. We'll make an explicit entity for the link between users:

1. **User**: A user in our system.
2. **Follow**: A uni-directional link between users in our system.
3. **Post**: A post made by a user in our system. Posts can be made by any user, and are shown in the feed of users who follow the poster.

In the actual interview, this can be as simple as a short list like this. Just make sure you talk through the entities with your interviewer to ensure you are on the same page.

![Core Entities](assets/UqWfiTe_Sdv5.0dc_3xl71lpz2.svg)

### [API or System Interface](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#api-or-system-interface-5-minutes)

The API is the primary interface that users will interact with. It's important to define the API early on, as it will guide your high-level design. We can build our API by defining the endpoints necessary for each of our functional requirements.

For our first requirement, we need to create posts:

```
POST /posts 
{
    "content": { }
}
// -> 200 OK
{
    "postId": // ...
}
```

We'll leave the content empty to account for rich content or other structured data we might want to include in the post. For authentication, we'll tell our interviewer that authentication tokens are included in the header of the request and avoid going into too much detail there unless requested.

Moving on, we need to be able to follow people. Let's use a simple RESTFUL PUT endpoint for this. The authenticated user (from their JWT) is the one doing the following, and `[id]` is the user they want to follow.

```
PUT /users/[id]/follow
{ }
// -> 200 OK
```

Here the follow action is binary. By using PUT we can ensure it is idempotent so it doesn't fail if the user clicks follow twice. Unfollowing (out of scope) would be accomplished with a DELETE. We don't need a body but we'll include a stub just in case and keep moving.

Our last requirement is to be able to view our feed and page through it.

```
GET /feed?pageSize={size}&cursor={timestamp?}
{
    items: Post[],
    nextCursor: string
}
```

This can be a simple GET request. We've included some parameters to allow the user to page through their feed. Since our requirements are to return posts in reverse chronological order, when users page through their feed they'll be looking at increasingly older posts. We'll use a timestamp as a "cursor" to represent the oldest post they've seen so far, so each page will return N posts older than that timestamp.

We'll avoid diving into the structure of Posts for the moment to give ourselves time for the juicier parts of the interview.

> Especially for more senior candidates, it's important to focus your efforts on the "interesting" aspects of the interview. Spending too much time on obvious elements both deprives you of time for the more interesting parts of the interview but also signals to the interviewer that you may not be able to distinguish more complex pieces from trivial ones: a critical skill for senior engineers. "I'll come back if I have time for this" is a great strategy!

Ok, we now have some API's, let's work on building the high-level design behind them.

## 🏗️ [High-Level Design](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#high-level-design-10-15-minutes)

### 1. Users should be able to create posts.

In our first requirement, we need to create posts and have them accessible by their ID. We're going to start very basic here and build up complexity as we go.

To start, and since we know this is going to scale, we'll put a [horizontally scaled service behind an API gateway/load balancer](https://www.hellointerview.com/learn/system-design/core-concepts/api-design). We can skip the caching aspect since we'll get to that later. By having the API gateway and load balancer, we can scale up our service with more traffic by adding additional hosts. Since each host is _stateless_ as it's only writing to the database (and we're not dealing with reads yet), this is really easy to scale by just adding more hosts!

Users hit our API gateway with a new post request, this gets passed to one of the post service endpoints which creates an insert event that is sent to our database. Easy.

![Simple Post Creation](assets/GSvCEXs3aSaa.3tj-1wx5c0wsk.svg)

For our database, we can use any key-value store. For this application, let's use DynamoDB for its simplicity and scalability. DynamoDB allows us to provision extremely high throughput provided we spread our load evenly across our partitions.

Great, we can create posts. Onward.

### 2. Users should be able to friend/follow people.

Functionally, following or friending a person is establishing a relationship between two users. This is a many-to-many relationship, and we can model it as a graph. Typically, for a graph you'll use a purpose-built graph database (like Neo4j) or a [triple store](https://en.wikipedia.org/wiki/Triplestore). However, for our purposes, we can use a simple key-value store and model the graph ourselves.

> Graph databases can be more useful when you need to do traversals or comprehensions of a graph. This usually requires stepping between different nodes, like capturing the friends of your friends or creating an embedding for a recommendation system. We only have simple requirements in this problem so we'll keep our system simple and save ourselves from scarier questions like "how do you scale Neo4j?" We don't need a full-fledged graph database for this problem.

To do this, we'll have a simple `Follow` table using the entire relation with `userFollowing` as the partition key and `userFollowed` as the sort key. We can also create a Global Secondary Index (GSI) with the reverse relationship (e.g. partition key of `userFollowed` and sort key of `userFollowing`) to allow us to look up all the followers of a given user.

This allows us to query for the important pieces:

- If we want to check if the user is following another user, we query with both the partition key and the sort key (e.g. `userFollowing:userFollowed`). This is a simple lookup!
- If we want to get all the users a given user is following, we query with the partition key (e.g. `userFollowing`). This is a range query.
- If we want to get all the users who are following a given user, we query the GSI with its partition key (e.g. `userFollowed`). This is a range query.

We can put this data in another DynamoDB table for simplicity. In practice, AWS recommends [single-table design](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-table-design.html) for DynamoDB, but using separate tables here keeps our discussion clearer and is totally fine for an interview.

![Following Service](assets/T50TalHjNI6j.03bjkru43jb9z.svg)

We're off to a good start. Let's keep going.

### 3. Users should be able to view a feed of posts from people they follow.

The challenge of viewing a feed of posts can be broken down into steps, which we can do with our present design with only a few changes:

1. First, we get all of the users who a given user is following.
2. Next, we get all of the posts from those users.
3. Finally, we sort _all_ those posts by time and return them to the user.

We'll start by adding a feed service to do this work. It's going to be read-heavy and have very different query patterns than the Post and Follow services, so separating it out makes sense.

News feed generation is quintessentially read-intensive - users check their feeds constantly but post rarely. This makes **scaling reads** essential through pre-computing feeds for active users, caching recent posts from followed users, and smart pagination. The key is that users typically only read the first few items, so aggressive caching of recent content delivers massive performance gains.

Finding all the posts from a given user is tricky with the existing Posts table: while we have an index on our follow table to quickly look up all the users a user is following, we don't have an index on our post table to quickly look up all the posts from a set of users. We can solve this by adding a GSI to the `Post` table with the `creatorID` as the partition key and the post's creation timestamp `createdAt` as the sort key. This will allow us to quickly pull all the posts from a set of users in chronological order.

![Naive Feed Service](assets/JnvQzzz5V0Jr.2-p01f36ten8s.svg)

That seems to work. For a given user, we first request all of the users they follow from the `Follow` table. Then we request all the posts from those N users from the `Post` table via its GSI. Then we sort all of those posts by timestamp and return the results to the user!

Now alarm bells may be ringing for you and that's good. Several flags emerge here and your interviewer is going to expect you to see them quickly, so it's good to note them verbally:

1. Our user may be following lots of users.
2. Each of those users may have lots of posts.
3. The total set of posts may be very large because of (1) or (2).

We'll need to solve those before we wrap things up! But before we dive into these complexities let's polish off our functional requirements.

> In a real interview, I'd explain this to the interviewer exactly like that "I know this is not going to scale but I'm going to start with a naive solution and then solve the scaling problems separately". A very common failure mode for candidates we work with is that they get lost in the weeds of a particular scaling problem before having a (mostly) complete design. By covering the breadth of our requirements before we go into depth we can avoid this situation - as long as we keep moving quickly!

### 4. Users should be able to page through their feed.

We want to be able support an "infinite scroll" -like experience for our users. To do this, we need to know what they've already seen in their feed and be able to quickly pull the next set of posts. Fortunately, "what they've already seen in their feed" can be described fairly concisely: a timestamp of the oldest post they've looked at. Since users are viewing posts from youngest to oldest, that one timestamp tells us where they've stopped and provides a great cursor for the next set of posts.

Since we already have a GSI on the post table which sorts posts by creation timestamp, we can use that directly to return only posts older than the cursor. This looks just like the previous functional requirement with one addition:

1. First, we get all of the users who a given user is following.
2. Next, we get all of the posts from those users **that are older than the input timestamp**.
3. Finally, we sort _all_ those posts by time and return them to the user.

Great! We have a working system that allows a small number of users to follow a small number of users with a small number of posts and view their feeds!

Now let's circle back so some of the issues we flagged earlier in our deep dives.

## 🔬 [Potential Deep Dives](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#deep-dives-10-minutes)

### 1) How do we handle users who are following a large number of users?

First, if a user is following a large number of users, the queries to the `Follow` table will take a while to return. Once we get each of the people they're following, we'll be making a large number of queries to the `Post` table to build their feed. This is called **fan-out on read** — a single read request fans out to create many more requests. Especially when latency is a concern, fan-out on read can be a real problem, so it makes for a good discussion point in system design interviews.

It's not uncommon to generate 10s to 100s of requests to satisfy an incoming request, but it is rarer to have to generate 1000's of requests, especially for a service that needs to serve users with low latency.

So what can we do instead? Your instinct here should be to think about ways that we can compute the feed results on _write_ or post creation rather than at the time we want to read their feed. This is called **fan-out on write** — instead of assembling the feed when a user asks for it, we precompute feeds when posts are created. And in fact this is a good line of thinking!

> While this particular question begs the question of how to handle a large number of follows, a sensible question for your interviewer might be "can we adjust the product in these instances?" Facebook, for example, sets the max number of friends as 5,000. Setting a max number of follows, or having a slightly different experience for these users is a very common approach for production systems like this. Is your user with 100k follows really going to notice if their posts are appearing a couple minutes late?

For users following a large number of users we can keep a `PrecomputedFeed` table. Instead of querying the `Follow` and `Post` tables, we'll be able to pull from this precomputed table. Then, when a new post is created, we'll simply add to the relevant feeds.

Each entry in the `PrecomputedFeed` table is keyed by `userId` and its value is a list of post IDs in reverse chronological order, limited to a small number of posts (say 200 or so). We want each entry to be compact so we can minimize the amount of space we require. Since we only ever access this table by user ID, we don't need to deal with any secondary indexes.

> People frequently wonder "what about if users page back 100 pages into {their feed, search results, etc}?" While this is a fair question, most systems will simply just not support this (try to go a few dozen pages deep into Google) because real users aren't doing this. At the end of the day, this fixed 200 number here could be increased or decreased by how much it impacts those tail users and the relative tradeoff in cost. We can always fall back to our naive solution of querying the base Follow and Post tables if we need to get more content for users who have reached the end of their feed.

![Adding a Feed Table](assets/AFCdTqxylRfd.3u7ar6_gra04_.svg)

Let's quickly gut-check the storage required of this solution before we move on. Let's assume each postID is 10 bytes, to store 200 posts per user we'd need 2KB per user. If we have 2B users, we need 4TB of storage for all these feeds. This is quite reasonable for a modern system.

> One useful rule-of-thumb is to ask how much a given user, tenant, or item is going to cost in dollars. 2kb of data is a fraction of a cent per month and Facebook earns something like $100 per year for US-based users. So this is pretty reasonable.

While this dramatically improved read performance, it creates a new problem: when a user with a lot of followers creates a post, we need to write to millions of feeds efficiently. So let's dive into that next.

### 2) How do we handle users with a large number of followers?

When a user has a large number of followers we have a similar fanout problem when we create a post: we need to _write_ to millions of `Feed` records!

Because we chose to allow some inconsistency in our non-functional requirements, we have a short window of time (< 1 minute) to perform these writes.

The naive approach is simply to blast out all the requests at once from our Post Service when the post is created. This will fail.

In the worst case, we're trying to write to millions of feeds with the new Post entry.

This approach is basically unworkable both due to limitations in the number of connections that can be made from our single Post Service host as well as the latency available. In the best case that it _does_ function, the load on our Post Service becomes incredibly uneven: one Post Service host might be writing to millions of feeds while another is basically idle. This makes the system difficult to scale.

A better option would be to make use of async workers behind a queue. Since our system tolerates some delay between when the post is written and when the post needs to be available in feeds, we can queue up write requests and have a fleet of workers consume these requests and update feeds.

Any queue will work here so long as it support at-least-once delivery of messages and is highly scalable. Amazon's Simple Queue Service (SQS) will work great here.

When a new post is created we create an entry in the SQS queue with the post ID and the creator user ID. Each worker will look up all the followers for that creator and prepend the post to the front of their feed entry.

![Async Workers for Post Creates](assets/_IOUCHcjJT2r.04t-h2u_e4n7n.svg)

The throughput of the feed workers will need to be enormous. For small accounts with limited followers, this isn't much of a problem: we'll only be writing to a few hundred feeds. For mega accounts with millions of followers, the feed workers have a lot of work to do. We consider this in our Great solution.

Also, we need to be aware of the variable amount of work for each entry in the queue. One item which is to push posts for a user with 1M followers is dramatically more work than the one which is only to push to 1k followers. We may need to break up these tasks.

A great option would extend on Async Workers outlined above. We'll create async feed workers that are working off a shared queue to write to our precomputed feeds.

![Async Workers for Post Creates](assets/zgd45nfdWhjT.1ehq7t00yyah6.svg)

But we can be more clever here: we can choose which accounts we'd like to pre-calculate into feeds and which we do not.

For Justin Bieber (and other high-follow accounts), instead of writing to 90+ million followers we can instead add a flag onto the Follow table which indicates that this particular follow _isn't_ precomputed. In the async worker queue, we'll ignore requests for these users.

On the read side, when users request their feed via the Feed Service, we can grab their (partially) precomputed feed from the Feed Table and merge it with recent posts from those accounts which aren't precomputed.

This hybrid approach allows us to choose whether we fan out on read or fan out on write on a per-account basis, and for most users we'll do a little of both. This is a great system design principle! In most situations we don't need a one-size-fits-all solution, we can instead come up with clever ways to solve for different types of problems and combine them together.

Doing the merging of feeds at read time vs at write time means more computation needs to be done in the Feed Service. We can tune the threshold over which an account is ignored in precomputation.

The hybrid approach ties the two deep dives together — the write path fans out on write for normal accounts, while high-follow accounts are skipped and merged in on the read path:

```mermaid
graph TB
    subgraph "Write Path (Post Created)"
        NP["New Post"] --> Q["SQS Queue<br/>postId + creatorId"]
        Q --> W["Feed Workers"]
        W -->|"normal account<br/>fan-out on write"| PF["Precomputed Feed Table<br/>~200 postIds per user"]
        W -->|"high-follow account<br/>flagged, not precomputed"| SK["Skip precompute"]
    end
    subgraph "Read Path (Feed Requested)"
        FS["Feed Service"] --> PF
        FS -->|"merge recent posts from<br/>non-precomputed accounts"| PT["Post Table"]
        PF --> M["Merge + sort<br/>reverse chronological"]
        PT --> M
        M --> U["User Feed"]
    end

    style PF fill:#EAF5FD
    style PT fill:#EAF5FD
    style SK fill:#FCE5EA
    style M fill:#DDF3EC
    style U fill:#DDF3EC
```

### 3) How can we handle uneven reads of Posts?

To this point, our feed service has been reading directly from the Post table whenever a user requests to get their feed. For the vast majority of posts, they will be read for a few days and never read again. For some posts (especially those from accounts with lots of followers), the number of reads the post experiences in the first few hours will be _massive_.

DynamoDB, like many key-value stores, can scale to very high throughput _provided certain conditions are met_. One of the more important conditions is there being even load across the keyspace. Under the covers DynamoDB has physical machines with real limitations like any other database. If Post1 gets 500 requests per second and Post2 through Post 1000 get 0 requests per second, this is not even load!

Fortunately for us, Posts are far more likely to be created than they are to be edited. But how do we solve the issue of hot keys in our Post Table?

A good solution for this problem is to insert a distributed cache between the readers of the Post table and the table itself. Since posts are very rarely edited, we can keep a long time to live (TTL) on the posts and have our cache evict posts that are least recently used (LRU). As long as our cache is big enough to house most recent posts, the vast majority of requests to the Post Table will instead hit our cache. If we have N hosts with M memory, our cache can fit as many posts as fit in N*M.

When posts are edited (not created!) we simply invalidate the cache for that post ID.

![Distributed Post Cache](assets/Wp8y4I3a0LZl.2sk_xgrw-jfn-.svg)

We can use Redis for this and key off the post ID so we can evenly distribute posts across our cluster.

The biggest challenge with the Post Cache is it has the [same hot key problem that the Post Table did](https://www.hellointerview.com/learn/system-design/deep-dives/redis#hot-key-issues)! For the unlucky shard/partition that has multiple viral posts, the hosts that support it will be getting an unequal distribution of load (again) which makes this cache very hard to scale. Many of the hosts will be underutilized.

![Hot key issue](assets/I3pRXtpMO9wN.0q_wkbcdq8ms9.svg)

Like the Distributed Post Cache above, a great solution for this problem is to insert a cache between the readers of the Post table and the table itself. Since posts are very rarely edited, we can keep a long time to live (TTL) on the posts and have our cache evict posts that are least recently used (LRU). As long as our cache is big enough to house our most popular posts, the vast majority of requests to the Post Table will instead hit our cache.

The key difference from the previous approach: instead of a **sharded** cache (where each post lives on exactly one node), we use **replicated** cache instances where every instance can serve any post. A load balancer distributes requests across these instances, so each one independently handles a fraction of the total traffic. _These cache instances don't need to coordinate_. Each instance can service the same postID, which means a viral post's read traffic gets spread across all N instances instead of hammering a single shard.

This does mean we may have more cache misses initially (for a very viral post, with N cache instances, we might have N requests to the database instead of 1 if we had sharded the cache by postID). But N requests is much, much smaller than the millions of requests we'd need to handle if we didn't have a cache in the first place.

Both solve the problem, but this solution means we have N times the throughput for a hot key without any additional coordination required.

![Redundant Post Cache](assets/wgNaIlU3icyI.36q1_kbm6rorw.svg)

In this case, we will have a smaller number of posts across our cache than if we chose to distribute or partition the posts. This is probably ok since our DynamoDB backing store can handle _some_ variability in read throughput and is still fast.

## 🎤 [What is Expected at Each Level?](https://www.hellointerview.com/blog/the-system-design-interview-what-is-expected-at-each-level)

Ok, that was a lot. You may be thinking, “how much of that is actually required from me in an interview?” Let’s break it down.

### Mid-level

**Breadth vs. Depth:** A mid-level candidate will be mostly focused on breadth (80% vs 20%). You should be able to craft a high-level design that meets the functional requirements you've defined, but many of the components will be abstractions with which you only have surface-level familiarity.

**Probing the Basics:** Your interviewer will spend some time probing the basics to confirm that you know what each component in your system does. For example, if you add an API Gateway, expect that they may ask you what it does and how it works (at a high level). In short, the interviewer is not taking anything for granted with respect to your knowledge.

**Mixture of Driving and Taking the Backseat:** You should drive the early stages of the interview in particular, but the interviewer doesn’t expect that you are able to proactively recognize problems in your design with high precision. Because of this, it’s reasonable that they will take over and drive the later stages of the interview while probing your design.

**The Bar for News Feed:** For this question, an E4 candidate will have clearly defined the API endpoints and data model, and landed on a high-level design that is functional and meets the requirements. While they may have some of the "Good" solutions, they would not be expected to cover all the possible scaling edge cases in the Deep Dives.

### Senior

**Depth of Expertise**: As a senior candidate, expectations shift towards more in-depth knowledge — about 60% breadth and 40% depth. This means you should be able to go into technical details in areas where you have hands-on experience. It's crucial that you demonstrate a deep understanding of key concepts and technologies relevant to the task at hand.

**Advanced System Design**: You should be familiar with advanced system design principles. For example, knowing approaches for handling fan-out is essential. You'll also be expected to iteratively diagnose performance bottlenecks and suggest improvements. Your ability to navigate these advanced topics with confidence and clarity is key.

**Articulating Architectural Decisions**: You should be able to clearly articulate the pros and cons of different architectural choices, especially how they impact scalability, performance, and maintainability. You justify your decisions and explain the trade-offs involved in your design choices.

**Problem-Solving and Proactivity**: You should demonstrate strong problem-solving skills and a proactive approach. This includes anticipating potential challenges in your designs and suggesting improvements. You need to be adept at identifying and addressing bottlenecks, optimizing performance, and ensuring system reliability.

**The Bar for News Feed:** For this question, E5 candidates are expected to speed through the initial high level design so you can spend time discussing, in detail, at least 2 of the deep dives. They should also be able to discuss the pros and cons of different architectural choices, especially how they impact scalability, performance, and maintainability. They would be expected to proactively surface some of the potential issues around fanout and performance bottlenecks.

### Staff+

**Emphasis on Depth**: As a staff+ candidate, the expectation is a deep dive into the nuances of system design — I'm looking for about 40% breadth and 60% depth in your understanding. This level is all about demonstrating that, while you may not have solved this particular problem before, you have solved enough problems in the real world to be able to confidently design a solution backed by your experience.

You should know which technologies to use, not just in theory but in practice, and be able to draw from your past experiences to explain how they’d be applied to solve specific problems effectively. The interviewer knows you know the small stuff (REST API, data normalization, etc) so you can breeze through that at a high level so you have time to get into what is interesting.

**High Degree of Proactivity**: At this level, an exceptional degree of proactivity is expected. You should be able to identify and solve issues independently, demonstrating a strong ability to recognize and address the core challenges in system design. This involves not just responding to problems as they arise but anticipating them and implementing preemptive solutions. Your interviewer should intervene only to focus, not to steer.

**Practical Application of Technology**: You should be well-versed in the practical application of various technologies. Your experience should guide the conversation, showing a clear understanding of how different tools and systems can be configured in real-world scenarios to meet specific requirements.

**Complex Problem-Solving and Decision-Making**: Your problem-solving skills should be top-notch. This means not only being able to tackle complex technical challenges but also making informed decisions that consider various factors such as scalability, performance, reliability, and maintenance.

**Advanced System Design and Scalability**: Your approach to system design should be advanced, focusing on scalability and reliability, especially under high load conditions. This includes a thorough understanding of distributed systems, load balancing, caching strategies, and other advanced concepts necessary for building robust, scalable systems.

**The Bar for News Feed:** For a staff+ candidate, expectations are high regarding depth and quality of solutions, particularly for the complex scenarios discussed earlier. A staff candidate will likely cover all of the deep dives (and/or some that we haven't enumerated). They would be expected to surface potential issues in the system and talk about performance tuning for this problem.

- 2024/07/22: Initial version
- 2025/06/03: Made updates to address common questions in comments
- 2026/02/17: Fixed reverse chronological order terminology, corrected storage calculation, removed erroneous "Redis again" reference, clarified follow API endpoint, added fan-out on read/write terminology, improved cache strategy descriptions, noted DynamoDB single-table design best practice, and various grammar fixes.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **Fan-out is the whole problem.** Building a feed is trivial at small scale; the design lives or dies on how you handle users who follow many accounts (fan-out on read) and users who are followed by many (fan-out on write).
- **Precompute on write, but cap it.** A `PrecomputedFeed` table keyed by `userId` holding ~200 post IDs turns feed reads into a single lookup — ~2KB/user, ~4TB for 2B users, a fraction of a cent per user.
- **Async workers absorb the write amplification.** Blasting millions of feed writes from the Post Service directly fails; an SQS queue plus a worker fleet spreads the load and exploits the <1 minute staleness budget.
- **Go hybrid per-account.** Flag high-follow accounts (e.g. Justin Bieber's 90M+) as *not precomputed*, skip them in the workers, and merge their recent posts in at read time. Choosing read-vs-write fan-out per account is the heart of the design.
- **Hot posts break even caches.** A viral post creates a hot key; a *replicated* post cache (every instance serves any post behind a load balancer) beats a *sharded* one because a single shard can't absorb the traffic — N instances give N× throughput with no coordination.
- **Lean on eventual consistency.** Prioritizing availability and tolerating up to 1 minute of staleness is what makes precomputation, queued fan-out, and aggressive caching viable.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: Push, Pull and the Stores Behind Them

<details>
<summary><strong>Q1 · Mid</strong> · What do "fan-out on write" and "fan-out on read" mean? Trace one post and one feed read under each.</summary>

They decide **when** the feed is assembled. Take Ana, who has 300 followers, and Ben, who follows 300 accounts.

- **Fan-out on write (push):** when Ana posts, a worker writes her post ID into each of her 300 followers' precomputed feeds. When Ben opens the app, his feed is one lookup.
- **Fan-out on read (pull):** Ana's post is written once, to her own posts. When Ben opens the app, the service queries the posts of all 300 accounts he follows and merges them by time.

Push makes reads cheap and pays on every post. Pull makes writes cheap and pays on every read. Which wins depends on the read-to-write ratio and on how skewed follower counts are.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is a DynamoDB global secondary index, and why does this design need two of them?</summary>

A **global secondary index (GSI)** is a second copy of a table's items, organized under a different partition key and sort key, which DynamoDB keeps in sync for you. A table can only be queried efficiently by its own key, so each extra access pattern needs an index. Here, `Follow` is keyed by follower, and a GSI keyed by `userFollowed` answers "who follows Ana?". `Post` is keyed by post ID, and a GSI on `creatorID` plus `createdAt` answers "Ana's latest posts". The catch is that GSIs are updated **asynchronously**: changes usually arrive within a fraction of a second, but a read right after a write can miss it, and GSI reads are only eventually consistent.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Why does a key-value store need load spread evenly across keys? What happens when one post goes viral?</summary>

DynamoDB splits a table into **partitions** by hashing the partition key, and each partition has a fixed ceiling: AWS documents 3,000 read units and 1,000 write units per second. One read unit is one strongly consistent read, or two eventually consistent reads, of an item up to 4 KB. Every read of one post ID lands on the same partition, however many partitions the table has. So a post read millions of times a second cannot be served by the table alone, even if the rest of the table is idle. That is why hot posts get a cache in front.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What does a queue such as SQS give the fan-out, and what does at-least-once delivery mean for the workers?</summary>

The queue lets the Post Service **hand off** the fan-out and return at once, absorbs bursts, and lets a fleet of workers share the work. SQS hides a received message for a **visibility timeout** (30 seconds by default). If the worker doesn't delete it in time, because it crashed or ran slow, the message becomes visible and another worker gets it. Standard queues can also, rarely, deliver a copy twice. So "at least once" means a worker must be **idempotent**: inserting the same post ID into a feed twice must leave one entry.

</details>

### 📐 Requirements and Data Model

<details>
<summary><strong>Q5 · Mid</strong> · What are the requirements for a news feed, and which numbers matter?</summary>

Functional: create posts, follow people (one-directional), view a feed of posts from people you follow in reverse chronological order, and page through it. Non-functional: **availability over consistency** with up to 1 minute of staleness, feed and post in under 500ms, 2B users, and unlimited follows and followers. The quantities matter, because a single-digit-millisecond system looks very different from one that may take a second.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · How do you model follows, and why not a graph database?</summary>

A `Follow` table with `userFollowing` as partition key and `userFollowed` as sort key, plus a **GSI** with the reverse key. That answers three queries: is A following B (exact key lookup), who does A follow (range on partition key), and who follows B (range on the GSI). Graph databases earn their keep for traversals such as friends of friends, and we only have simple requirements. It also avoids questions like how to scale Neo4j.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · Walk me through the naive feed and how you page through it.</summary>

Get the users the person follows, get their posts from the `Post` table through a GSI with `creatorID` as partition key and `createdAt` as sort key, then sort by time. For paging, the cursor is **the timestamp of the oldest post seen**, and each page asks for posts older than it. New posts arrive at the top, so an offset would shift between pages and repeat posts, while a timestamp does not. This works for small cases but breaks when users follow many accounts or those accounts have many posts, which motivates the deep dives.

</details>

<details>
<summary><strong>Q8 · Mid</strong> · Why is a key-value store like DynamoDB a good fit for posts and follows, and what must be true for it to scale?</summary>

Every access pattern is a key lookup or a range on a key: a post by ID, follows by follower, followers through the GSI, and a user's posts by `creatorID` and `createdAt`. There are no joins or multi-row transactions to need a relational database. DynamoDB can provide very high throughput **provided load is spread evenly across partitions**. That condition is exactly what viral posts break, which is why hot posts get their own cache later.

</details>

### 🔀 Fan-Out Strategies

<details>
<summary><strong>Q9 · Senior</strong> · Why is fan-out on read a problem, and what do you do about it?</summary>

A single feed request becomes one `Follow` query plus many `Post` queries, one per followed user. Tens or hundreds of requests per call is common, but thousands is rare and bad for low latency. Move the work to write time with **fan-out on write** and a `PrecomputedFeed` table keyed by `userId`, holding a list of post IDs in reverse chronological order, capped at about 200. A product answer also helps: cap how many accounts one user can follow, as Facebook caps the number of friends a profile can have.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Estimate the storage for precomputed feeds. Is it reasonable?</summary>

Assume 10 bytes per post ID, so 200 posts is 2KB per user. For 2B users that is **4TB**, which is quite reasonable. A useful framing is what a user costs in dollars. 2KB is a fraction of a cent per month, against something like $100 a year of revenue for a US user. Users who page past 200 can fall back to the naive query over `Follow` and `Post`.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · A user with millions of followers posts. How do you write to all their feeds?</summary>

Blasting the writes from the Post Service fails. It hits connection limits and latency, and load becomes uneven across hosts. Put an **SQS queue** (at-least-once, highly scalable) between post creation and a fleet of async workers. The queue entry carries the post ID and creator ID, and a worker looks up the followers and prepends the post to each feed. Staleness up to 1 minute is allowed, which makes this safe. Work per entry varies a lot (1M followers versus 1k), so break large tasks into chunks of followers that separate workers handle in parallel.

</details>

<details>
<summary><strong>Q12 · Staff</strong> · What do you do for celebrity accounts with 90+ million followers?</summary>

Don't precompute them. Flag the follow as **not precomputed** on the `Follow` table and have the workers ignore those accounts. At read time the Feed Service takes the partially precomputed feed and **merges** in recent posts from the flagged accounts, so fan-out is chosen per account. The cost is more computation at read time in the Feed Service. The threshold for ignoring an account can be tuned. Twitter described the same move in 2013: its fan-out to a million followers took about 3.5 seconds at the median, and celebrity fan-outs could take minutes, so it planned to merge their tweets at read time.

</details>

<details>
<summary><strong>Q13 · Staff</strong> · Why not use one strategy for everyone? What are the failure modes of each?</summary>

Pure fan-out on write breaks for huge accounts, since one post means millions of feed writes inside a 1 minute window. Pure fan-out on read breaks for users who follow many accounts, since each feed request becomes thousands of queries. Each failure is on a different side, so the hybrid is a general lesson. Don't pick a one-size-fits-all approach when different cases can be handled differently and combined.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · Facebook's own News Feed backend assembles feeds at read time. Why can pull work for Facebook when push suited Twitter's home timeline?</summary>

Facebook's **Multifeed** keeps each user's recent actions indexed in memory on "leaf" servers. On a feed request, an aggregator looks up the user's friends, fetches their recent actions from the leaves, then ranks and filters. Pull fits because Facebook **ranks** the feed: it scores more than 1,000 candidate posts per user per day and narrows them to about 500 in a first pass, so it must gather candidates at read time anyway. Friend counts are capped, which bounds the gather. Twitter's 2013 home timeline was reverse chronological and read-dominated, at 300K read requests per second against about 6,000 writes, so precomputing each timeline paid off. The interview lesson: the read-to-write ratio and whether you rank decide push or pull.

</details>

### 🔥 Hot Posts and Caching

<details>
<summary><strong>Q15 · Senior</strong> · Why do hot posts hurt DynamoDB, and how do you cache them?</summary>

Every read of a viral post lands on the one partition that holds its key, and that partition's throughput ceiling does not grow with the table. Most posts are read for a few days and never again, while viral ones get massive reads in the first hours. Insert a **distributed cache** such as Redis keyed by post ID. Posts rarely change, so use a long TTL with LRU eviction, and invalidate the entry when a post is edited.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · A sharded cache still has hot-key shards for viral posts. What would you do?</summary>

Sharding by post ID puts all traffic for a viral post on one node and underuses the rest. Use **replicated** cache instances behind a load balancer, where each can serve any post and they do not coordinate. A viral post's reads spread across all N instances, giving N times the throughput for that key. The cost is more cache misses at first, as up to N requests may reach the database instead of 1, and fewer distinct posts fit across the cache. That is small compared with millions of reads without a cache, and DynamoDB tolerates some variability.

</details>

<details>
<summary><strong>Q17 · Senior</strong> · A user opens the feed. Walk through the read path in the final design.</summary>

The Feed Service reads the user's `PrecomputedFeed` row, which has about 200 post IDs. It merges recent posts from flagged high-follow accounts through the Post table's `creatorID` + `createdAt` GSI, sorts in reverse chronological order, and hydrates the posts through the cache before hitting DynamoDB. The cursor timestamp drives the next page.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · The queue delivers at-least-once. What does that mean for feed writes?</summary>

A worker may process the same post twice, so prepending must not leave **duplicate entries** in a feed. Make the write idempotent by skipping a post ID that is already anywhere in the list. Other posts may have been prepended since the first attempt, so checking only the front is not enough. The feed is a bounded list of about 200 IDs, so the check is cheap. Several workers may also update the same feed at once, so use a conditional write (a version check) and retry, or a lost update silently drops a post. At-least-once delivery is fine here because the system tolerates delay and the writes are repeat-safe.

</details>

### 📖 Sources

- High Scalability, [The Architecture Twitter Uses to Deal with 150M Active Users](https://highscalability.com/the-architecture-twitter-uses-to-deal-with-150m-active-users/). A summary of Twitter's "Timelines at Scale" talk: 300K reads against 6,000 writes per second, fan-out into Redis, delivery times, and the plan to merge celebrity tweets at read time.
- Facebook Engineering, [Serving Facebook Multifeed](https://engineering.fb.com/2015/03/10/production-engineering/serving-facebook-multifeed-efficiency-performance-gains-through-redesign/) and [News Feed ranking, powered by machine learning](https://engineering.fb.com/2021/01/26/core-infra/news-feed-ranking/). The aggregator and leaf design that builds feeds at read time, and the ranking passes over 1,000+ candidates.
- AWS, [DynamoDB partition key design](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-design.html) and [Global secondary indexes](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/GSI.html). Per-partition throughput limits, and how GSIs are kept in sync asynchronously.
- AWS, [SQS visibility timeout](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html) and [at-least-once delivery](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues-at-least-once-delivery.html). Redelivery after the timeout and why consumers must be idempotent.

## 📚 Related Concepts

- [Scaling Reads](../Patterns/ScalingReads.md) — pre-computing feeds and caching recent posts, the pattern this feed leans on.
- [Scaling Writes](../Patterns/ScalingWrites.md) — the complementary side: fanning a single post out to millions of feeds.
- [Managing Long-Running Tasks](../Patterns/ManagingLongRunningTasks.md) — queue + async worker fleets like the SQS-driven feed fan-out.
- [Caching](../../CoreConcepts/Caching.md) — TTL/LRU eviction and cache strategies behind the Post Cache.
- [Redis](../DeepDives/Redis.md) — the in-memory store for the post cache and its hot-key issues.
- [DynamoDB](../DeepDives/Dynamodb.md) — the key-value store backing the Post, Follow, and PrecomputedFeed tables (GSIs, partitioning).
- [Sharding](../../CoreConcepts/Sharding.md) — partitioning keys evenly to avoid the hot-partition problem DynamoDB and caches face here.
