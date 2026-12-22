# 🔍 FB Post Search

> **Overview**: This breakdown designs the keyword-search experience for Facebook posts under an explicit constraint — no search engine (Elasticsearch) or pre-built full-text index is allowed — so the focus is on the fundamentals of data layout, indexing, and scaling. The system must return searches fast (median < 500ms), make new posts searchable within a minute, and absorb a write-heavy load that is actually dominated by likes rather than searches. The central tool is a hand-rolled **inverted index** kept in Redis, then extended with caching, sharding, and tiered cold storage.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [Understanding the Problem](#understanding-the-problem)
- [Scale estimations](#scale-estimations)
- [The Set Up](#the-set-up)
- [High-Level Design](#high-level-design)
- [Potential Deep Dives](#potential-deep-dives)
- [What is Expected at Each Level?](#what-is-expected-at-each-level)

---

## 🧒 Layman's Explanation

Imagine a library with trillions of notes pinned to the walls, and someone asks for every note mentioning "Taylor". Reading every note (a `LIKE` scan) takes forever. So the librarian keeps a **card catalog** with one card per word, and each card lists every note containing that word (an **inverted index**, kept in fast Redis memory). There are two catalogs per word, one newest-first and one most-liked-first. Common searches are kept by the front door (**cache** and **CDN**), and rarely used cards go to a cheap archive (**blob storage**).

```mermaid
flowchart LR
    A["Visitor asks about a word<br/>(search query)"] --> B["Front door stack of common answers<br/>(CDN and search cache)"]
    B --> C["Card for the word<br/>(inverted index in Redis)"]
    C --> D["Newest-first list<br/>(creation index)"]
    C --> E["Most-liked-first list<br/>(likes index)"]
    C --> F["Back-room archive of rare cards<br/>(blob storage)"]

    style A fill:#f3e5f5
    style B fill:#FFE4B5
    style C fill:#e1f5ff
    style D fill:#e1f5ff
    style E fill:#e1f5ff
    style F fill:#90EE90
```

## 🎯 Understanding the Problem

> 🔍 What is Facebook ? Facebook is a social network centered around “posts” (messages). Users consume posts via a timeline composed of posts from users they follow or more recently, that the algorithm predicts they will enjoy. Posts can be replied, “liked”, or “shared” (sometimes with commentary).

For this problem, we're zooming in on the search experience for Facebook. This question is primed for infrastructure-style interviews where your interviewer wants to understand how deeply you understand data layout, indexing, and scaling.

We're going to assume our interviewer has explicitly told us that **we're not allowed to use a search engine like Elasticsearch or a pre-built full-text index** (like Postgres Full-Text) for this problem.

> This practice of disallowing specific technologies is common enough that you should be prepared for it. The intent here is to test your knowledge of the fundamentals of data organization and indexing, rather than the specifics of a particular technology. Yes, this actually happens!

### [Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#1-functional-requirements)

For our requirements, we not only want to get an idea of what the system will do but also what we don't need it to do. While explicitly enumerating out-of-scope requirements isn't necessary, asking detailed questions about what functionality _might_ be included will help to make sure you avoid any last-minute surprises from your interviewer.

**Core Requirements**

1. Users should be able to create and like posts.
2. Users should be able to search posts by keyword.
3. Users should be able to get search results sorted by recency or like count.

**Below the line (out of scope)**

- Support fuzzy matching on terms (e.g. search for "bird" matches "ostrich").
- Personalization in search results (i.e. the results depend on details of the user searching).
- Privacy rules and filters.
- Sophisticated relevance algorithms for ranking.
- Images and media.
- Realtime updates to the search page as new posts come in.

> By de-scoping personalization, we dramatically simplify the problem and make caching much more effective. It's a good idea to ask if it's a firm requirement for the system!

### [Non-Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#2-non-functional-requirements)

In infrastructure-focused questions, non-functional requirements tend to take center stage as your interviewer is looking to see how you identify and solve bottlenecks. For this problem, we know we want search to be fast but we also need to think about how posts are created and made searchable.

**Core Requirements**

1. The system must be fast, median queries should return in < 500ms.
2. The system must support a high volume of requests (we'll estimate this later).
3. New posts must be searchable in a short amount of time, < 1 minute.
4. All posts must be discoverable, including old or unpopular posts. (we can take more time for these)
5. The system should be highly available.

> If you have a lot of data in your system, there's a good chance you'll have "hot" and "cold" data. Hot data is readily accessed and needs to be served quickly, often from memory. Cold data is infrequently accessed and can be served from disk, a remote database, or even tape. In this case the non-functional requirement that we can take more time for old or unpopular posts is foreshadowing a potential design decision later in the interview.

Here's how these might be shorthanded in an interview. Note that out-of-scope requirements usually stem from questions like "do we need to handle privacy?". Interviewers are usually comfortable with you making assertions "I'm going to leave privacy out of scope for the start" and will correct you if needed.

![Requirements](assets/d6okFYifTNjq.1yjmx9rtklqxn.svg)

## 📊 Scale estimations

For this problem, it's obvious we're dealing with a large-scale system. What we need to know in order to make informed design decisions is a few parameters: how much data are we storing, how often are we writing to the system, and how frequently are we reading from it?

A common mistake here is to fixate on the _search_ aspect of this problem and assume reads are the most important part. So let's do a bit of estimates to come up with ballpark numbers which will help us decipher the nature of the system we're designing.

We'll assume Facebook has 1B users. On average each user produces 1 post per day (maybe 20% do 5 posts and 80% do 0 posts) and Likes 10 posts. For ease of calculation, we'll assume 100k seconds in a day (rounding up for convenience).

First let's look at the volume of writes:

```
Posts created: 1B * 1 post/day / (100k seconds/day) = 10k posts/second
Likes created: 1B * 10 likes/day / (100k seconds/day) = 100k likes/second
```

Noteworthy here is that the number of likes is significantly more than the number of post creations. I'm going to note that for my interviewer so they see how I'm thinking about the problem.

Now let's look at reads.

```
Searches: 1B * 1 search/day / (100k seconds/day) = 10k searches/second
```

While this is a lot (and may burst the 10x this value or more), our system is write-heavy vs read-heavy. Another thing to note.

Finally let's evaluate the storage requirements of the system. First let's assume Facebook is 10 years old and that the full post metadata is 1kb (probably an overestimate).

```
Posts searchable: 1B posts/day * 365 days/year * 10 years = 3.6T posts
Raw size: 3.6T posts * 1kb/post = 3.6 PB
```

Wow, that's a lot of storage! We're going to need to find some way to constrain this in our search system.

For this particular problem, doing these estimations helps us to determine the nature of the design. Reflections like those above help your interviewer understand how your estimations are affecting your design and demonstrate your experience - don't estimate for the sake of estimation!

![Scale Estimates](assets/gIsLWlha26zt.3atny9bhtw8hg.svg)

## 🔑 The Set Up

### Planning the Approach

As we progress in the interview, we'll want to refer back to the requirements to ensure that we're covering everything we established we need to cover. We'll solve each of our functional requirements one by one and then come back to address scale and our non-functional requirements as deep-dives.

### [Defining the Core Entities](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#core-entities-2-minutes)

We'll start by identifying the core entities we'll be working with. Fortunately, for this problem, the core entities are very simple:

1. **User**: This entity creates posts.
2. **Post**: This is the thing that we're searching! It has a `content`, is created by a `user`, and implicitly has a like count.
3. **Like**: Likes are created when a user likes a post, but for this problem we mostly care about the _count_ of likes.

We don't need to spend extra time here because the entities in this problem are purposefully simple, let's keep going.

### [API or System Interface](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#api-or-system-interface-5-minutes)

Getting a handle on the APIs for our system is going to provide a scaffolding for the rest of our solution. Most of the time, our job is to make the connection between APIs and storage systems or dependencies, and this case is no different.

Our APIs are straightforward. We have two paths: a query path for searching and a write path for creating posts and likes.

In a real system we might be consuming from a Kafka stream or some other event bus for both of these events, but for clarity we'll create separate API endpoints for each and can let our interviewer know that we'd elect to merge these into the rest of the system as appropriate.

![API](assets/zAfL7aMpAqjr.2ogk8-j6btnoq.svg)

With these APIs defined, we can start to see the shape of our system. Writes come in via the two write endpoints and are written to a database. Queries come in via the search endpoint and read from the database. Good start!

## 🏗️ [High-Level Design](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#high-level-design-10-15-minutes)

Remember, for our high-level design we're walking through our functional requirements and trying to build a simple system that satisfies them before we go deep into optimizations in our deep dive. Starting simple will avoid rabbit-holing on unimportant pieces and by covering our requirements quickly we can guarantee the system doesn't have any missing pieces.

### 1) Users should be able to create and like posts.

Our first requirement is on the write path, allowing users to create and like posts. We need to be able to accept these calls and write them to our database.

Our search system is just a part of the larger social network product, so it's reasonable to assume the existence of an internal "Post Service" and "Like Service" that are responsible for taking client requests. Since we're only designing search, we take for granted that these other services exist and are working as expected.

![Simple ingestion-side design](assets/afNAVO9J0Svt.20q-xqcbueh3t.svg)

While we had previously calculated that the scale of Likes and Post creation was very different, the operation of our Ingestion service is very simple at this time, so we'll leave it as a single service and note the potential concern to our interviewer.

> It's a good idea to acknowledge for your interviewer that this solution is obviously over-simplified and that you'll come back to solve its problems. Interviewers are going to be critiquing your design and looking for flaws - the longer you leave them with unacknowledged issues, the more they assume you didn't see them!

### 2) Users should be able to search posts by keyword.

Next, we need to allow users to actually search. To do this we need to set up the read leg of our system. We'll start by adding the basic machinery necessary to serve the user requests: an API gateway for authentication and rate limiting and a horizontally scaled search service which accepts the request then queries the index.

![Allow Search](assets/LY5BrDdUjVUS.3hxbwqqy7wrxn.svg)

The Index is doing a lot of the work for search here. Let's talk about that a bit more. In order to allow users to search posts by keyword, we need to be able to find all of the posts which _contain_ that keyword. With trillions of posts and petabytes of data, this is not a small feat! What are our options?

The naive solution to this problem is to keep all of the posts in a relational database and use a query like `SELECT * FROM Posts LIKE '%$keyword%';`. This would technically return the correct results for a given query!

![Single Node MySQL](assets/3pE9d_o2mPFo.06rigl6fjk4ki.svg)

Unfortunately, it's terribly slow because our database needs to look at every post and try to see if its contents contain the keyword _at query time_. Database systems work best when the data is organized to match the requests that are coming in and, without an index, we're in for a world of hurt here searching through petabytes of data.

Some candidates might see the problem here and think that they can solve this via sharding or replication. This marginally improves performance: if we needed to look at N posts and we have M nodes, we now only have to look at N/M posts for each node. But it's still dramatically too slow. This is a dead-end.

This is a canonical use case for an [Inverted Index](https://www.hellointerview.com/learn/system-design/deep-dives/elasticsearch#inverted-index). You can read more about [inverted indices](https://www.hellointerview.com/learn/system-design/deep-dives/elasticsearch#inverted-index) in the linked Deep Dive for Elasticsearch, but the most important idea behind an inverted index is that we can create a dictionary which maps keywords to the documents that contain them. In this case, we'll create a map from keywords to posts!

![Inverted Index Illustration](assets/A-I0VWYgCXwT.1v57liml13pv3.svg)

When it comes time for search, we can simply grab the key associated with the keyword from the DB and return the associated posts! So far so good.

To keep things simple and fast, let's use Redis for this. Redis will keep these inverted indexes in memory which makes their queries blazing fast. There are obviously durability concerns with this, but they are surmountable and we can handle them with a durable alternative like MemoryDB or in a deep-dive.

We'll keep a list of all the IDs for posts which match a given keyword as a list in Redis. When posts are created, we'll break them apart inside the Ingestion Service into each keyword that could possibly match (a process known as "tokenization") and then append that post's ID to each keyword contained.

Note that these post ID lists are going to get very large, especially for common keywords. We'll have to address this later.

We also need to write to many keys for every post since a given post might have 10-1,000 keywords. We'll need to handle some of the scaling challenges associated with this.

![Inverted Index](assets/fFfHZMPTE5lb.338cvw11202kv.svg)

### 3) Users should be able to get search results sorted by recency or like count.

Next we'll move to our last requirement which is to be able to sort the results by either recency or like count - that is, if we search for "Taylor" and sort by recency, we want to be able to show the most recent posts that were created. If we sort by likes, we want to see the top liked posts.

Again, we have options here!

The most naive solution we can employ is to grab all of the post IDs for a given keyword, look up the timestamp or like count, then sort those in memory.

![Request-Time Sorting](assets/fDSlCYEbEVjy.3snjvxpivenrk.svg)

Assuming we're sorting by recency, let's walk through an example. We're going to first make a request to our index for a given keyword. It will return to us a list of Post IDs. For each of these post IDs we'll query the `Post Service` for the created timestamp. Once we retrieve these timestamps, we can sort the posts in the Search Service and return to the user.

This is ... not great.

The biggest problem with this approach is that the number of Post IDs might be very large for common keywords. If a keyword like "Taylor" has 10s of millions of results, we could easily have payloads returned from our index which are 100s of megabytes. In addition, for each of these results we need to make a lookup - 10s of millions of them. Finally, sorting millions of items at request time adds unnecessary latency to our system.

A different approach would be to have two separate indexes: one sorted by the creation time and one sorted by the like count (I'll refer to these as the `creation index` and `likes index` going forward). Using our Redis-based approach from earlier, we can have separate keys depending on whether we're sorting by Likes or Creation date.

For the `creation index` keys, we can use a standard Redis list. We're always going to appending to this list and our queries will only be taking from the last elements.

For the `likes index`, each key can use a [Redis sorted set](https://www.hellointerview.com/learn/system-design/deep-dives/redis#redis-for-leaderboards). The sorted set allows us to keep a list of items ordered by a score in the same way that a priority queue or sorted list might work, with the same time complexity of insertions and queries.

When a new post is created, we'll add it to both indexes for every keyword it contains. When a like event happens, we'll update the score in our sorted set for the `likes index`.

![Multiple Indexes](assets/eS17q6bf1vPL.3gwj6-wmsyijr.svg)

We've doubled the amount of storage required for our indexes here. This is a valid tradeoff for the massive improvement in query performance, but it does cost more.

We also introduced a new problem: likes are happening quite frequently. Each like event requires us to update many scores so that the like indexes are up-to-date. This puts a lot of stress on our system, which we'll both note for our interviewer and plan to address later.

## 🔬 [Potential Deep Dives](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#deep-dives-10-minutes)

With the core functional requirements met, it's time to dig into the non-functional requirements and other optimizations via deep dives.

> Ideally, you've identified potential scaling bottlenecks and issues up to this point. Those make excellent anchor points for your deep dives. You should prepare to be quizzed by your interviewer about various relevant aspects of the system, but some interviewers will expect you to spot your own deficiencies and resolve them.

### 1) How can we handle the large volume of requests from users?

Our in-memory reverse-index based system is quite fast, but we're going to be handling a lot of traffic. We had some convenient requirements earlier that might make our job even easier. Two requirements in particular:

1. We do not have personalization, so if you and I are searching for the same thing with the same parameters, we should get the same results!
2. We have up to 1 minute before a post needs to appear in the search results.

Caching sticks out here as the obvious tool for us! Any time we can tolerate stale data and we have duplicate requests coming through, we should consider whether caching is appropriate.

Caching is a powerful tool to use for systems where we need to scale reads. Read our breakdown on this pattern for more strategies when you're designing a system for heavy read traffic.

One option for us is to add a distributed cache alongside our search service. This cache would be responsible for storing the most recent results for a given search query. When a search is performed, the service would first check the cache to see if the results are available. If they are, the service would return the results from the cache. If they are not, the service would perform a full search and store the results in the cache for future requests.

We'll want to put an eviction policy on our cache to ensure stale results don't stick around. Since we have up to 1 minute SLA on new posts, we can institute a TTL of < 1 minute on our cache. This will guarantee we're never serving results that might not contain newly created posts.

![Search Cache](assets/3eM3ZfIpYXkJ.00lbvaj1f-gsk.svg)

In addition to the Redis search cache, we can also utilize edge caching via a Content Delivery Network (CDN) like Cloudflare or AWS Cloudfront. Most CDNs operate like a big set of geographically-spread HTTP caches. You configure an "origin" or target for the cache and configure DNS to route through the CDN. If the cache has the item the user is looking for, it can return it faster than almost any alternative option: most CDNs have locations very close to most users. If it doesn't hit the cache, the CDN will proxy the request back to your servers to handle.

Using the CDN here is simple: on the response to our `/search` endpoint, we can add `cache-control` headers which tell our CDN when and for how long to cache a result. When a user tries to hit our search service, they'll first go through a geographically local CDN host. In the case of a cache hit, these users will get results in 10s of milliseconds vs the 100s which might have been required if they had to go through our API gateway, to the search service, via a call to the search cache, and back through. If it's not in the cache, we get a request as usual.

![CDN](assets/i-DeykypvMaG.27_jjj1gpnsw9.svg)

### 2) How can we handle multi-keyword, phrase queries?

While sometimes our users might be searching for a single word like "Dog", they may also be searching for strings like "Taylor Swift" or even full excerpts like "All your base are belong". Many search engines support an entire boolean language for specifying queries like "+Taylor +Swift -Red" - let's assume the request here is simple: how can we answer queries for multi-word phrases?

The least invasive change we can make is to look at the set intersection between every keyword in our query. For a query of "Taylor Swift", sorted by Likes, we would:

1. Request the postIds from "Taylor" and "Swift".
2. Intersect them - that is, find all the postIds which are in both "Taylor" and "Swift".
3. Grab the post contents for each of these postIds and ensure they actually contain "Taylor Swift" and not a disconnected string like "My friend Taylor made a swift exit".
4. Return the posts that pass the filter in (3), in order.

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Search Service
    participant I as Index (Redis)
    participant P as Post Service
    C->>S: search "Taylor Swift"
    S->>I: get postIds for "Taylor"
    S->>I: get postIds for "Swift"
    I-->>S: two postId lists
    S->>S: intersect lists (keep postIds in both)
    S->>P: fetch contents for intersected postIds
    P-->>S: post contents
    S->>S: filter to true phrase "Taylor Swift"
    S-->>C: matching posts, in order
```

The biggest challenges with this approach is that the Post ID set for "Taylor" and "Swift" may be very large, which makes it prohibitive to pass over the network and to intersect. If there are millions of posts for each keyword, we could be transferring megabytes of data which need to be put into a hash table and intersected. This can be hard to do while meeting our 500ms SLA.

In the worst case if the keywords are heavily overlapping but the keywords don't appear next to each other as a phrase, we may be filtering out a ton of results which is going to be quite computationally intensive.

We can improve the read-time efficiency by indexing "bigrams" or "shingles" (in Lucene parlance). The idea is simple: in this sentence:

"I saw Taylor Swift at the concert"

We can create tokens for each pair of words:

- "I saw"
- "saw Taylor"
- "Taylor Swift"
- "Swift at"
- "at the"
- "the concert"

These can be inserted into our "Likes" and "Creation" indexes. When we want to search for "Taylor Swift", instead of grabbing "Taylor" and "Swift", then intersecting the results, we can go straight to the "Taylor Swift" entry and grab the relevant postIds directly.

The biggest problem with this approach is that it dramatically increases the size of our indexes. While the number of bigrams in a sentence is linear with the number of words in the sentence, the bigrams are far more unique. "Swift at" is far less likely to occur in other posts, which makes it sparse. So instead of 10m single-word keywords, we might end up with 100m+ indexed keys.

One potential remediation here is to only extract bigrams that are likely to be searched, and fallback to the intersection approach when there is no entry in our index. We might use count min sketch or other probabilistic structures to determine the frequency of occurrence for bigrams across indexed posts.

But these all introduce more complexity and challenges!

### 3) How can we address the large volume of writes?

The write volume for our system is very high. We have two sources of writes: post creation and likes on those posts. Let's talk about them separately.

#### Post Creation

When a post is created we call to the ingestion service which tokenizes the post (breaks it down into keywords) and then writes the postId to the Creation and Likes indexes. If a post has 100 words, we might trigger 100+ writes, one for each word.

If a lot of posts are created simultaneously, our ingestion service might get overwhelmed. In the worst case, we might lose posts or events.

We can address this by adding more capacity to our ingestion service and partitioning the incoming requests. By using a log/stream like Kafka, we can fan out the creation requests to multiple ingestion instances and partition the load. We can also buffer requests so that we can handle bursts of post creation. Finally, we can scale out our index by sharding the indexes by keyword. This way writes to the indexes are spread across many Redis instances.

![Scaling Ingestion](assets/hmCMKuCPoizi.2oeddpih6k1yp.svg)

Scaling writes is a frequent deep-dive question across interviews. It's good to have a toolkit to use for handling these scenarios. In our Scaling Writes pattern breakdown, we walk you through the options for handling these scenarios.

#### Like Event

We've partly handled the ingestion of new posts, but our need to index like counts is still the elephant in the room. With the existing system we need to make many writes to our indexes every time a like happens, and, as we discussed earlier, likes happen far more frequently than post creations.

This is a low-hanging opportunity to optimize our system. How can we reduce the number of writes we have to do to our indexes?

The progression below previews how each idea in this section chips away at the like-write volume — ending in the two-stage design that trades an approximate index for a precise re-rank at read time.

```mermaid
graph LR
    A["Write every like<br/>1 write per like"] --> B["Batch over a window<br/>~30s, 1 write per window"]
    B --> C["Milestone writes<br/>only at powers of 2 or 10"]
    C --> D["Two-stage re-rank<br/>approx index, then fresh<br/>Like Service lookup"]
    style A fill:#FCE5EA
    style B fill:#FFF6C9
    style C fill:#FFF6C9
    style D fill:#DDF3EC
```

One approach we can take is to batch the writes for likes. Instead of writing every like update to our indexes, we can batch likes for a given postId over a period (like 30 seconds). Then, instead of needing to write 500 times for a particularly viral post, we can make 1 update with an increment of 500.

To do this we’ll need a secondary "batcher" service which accepts like events and aggregates them over a fixed window (maybe 30 seconds) before writing them back to Kafka to be consumed by the ingestion service.

![Batch Likes](assets/QX9VFXYoQW39.1qvy91433vb2p.svg)

While this approach will significantly improve on the like volume of the most viral posts, it won’t drastically reduce the volume of writes overall since _most posts aren't viral_. If a post receives 1 like per minute uniformly over a day, even though it receives 1,440 likes over that day we don't get any benefit from the batcher since we still have to write 1 like per minute. Worse, we introduce some additional overhead.

We can do even better by only updating the like count in our indexes when it passes specific milestones like powers of 2 or 10. So we would write to the index when the post has 1 like, 2 likes, 4 likes, etc. This reduces the number of writes exponentially - we no longer have to make 1000 writes for 1000 likes, we only have to make 10.

But this isn't without a tradeoff! This would mean our index is _inherently stale_ - the data cannot be completely trusted. But the **ordering** is _approximately correct_. The post with 10k likes will definitely be in front of the post with 0 or 1 like.

If we want to retrieve N posts for a given query, we grab the top N*2 posts from the Like index. For each post in that list, we query the `Like Service` for the up-to-date like count. Then we sort using that fresh like count before returning to the user.

In this case our storage is an approximation but our end result is precise - it has the most recent data. This style of [two-architecture, where we have an approximately correct service that is backed by a more expensive re-ranking](https://www.hellointerview.com/learn/system-design/in-a-hurry/patterns#two-stage-architecture) is very common in information retrieval and recommendation systems.

![Two Stage](assets/efOJYK6P_Jqa.2h9mwv--5abm1.svg)

1. This approach is more complex than the others and will require more engineering effort to implement.
2. This necessarily changes the semantics of the like counts within Elasticsearch. We might name them "logLikes" or "approxLikes" to make this clear to developers.

### 4) How can we optimize storage of our system?

This system is indexing an impressive amount of data, but our users are likely only interested in a vanishingly small portion of it. How can we optimize storage?

First, we can put caps and limits on each of our inverted indexes. We probably won't need all 10M posts with "Mark" contained somewhere in their contents. By keeping our indexes to 1k-10k items, we can reduce the necessary storage by orders of magnitude.

Next, most keywords won't be searched often or even at all. Based on our search analytics, we can run a batch job to move rarely used keywords to a less frequently accessed but ultimately cheaper storage. One way to do this is to move these keyword indexes to cold, blob storage like S3 or R2.

On a regular basis we'll determine which keywords were rarely (or not at all) accessed in the past month. We'll move these indexes from our in-memory Redis instance to a blob in our blob storage. When the index needs to be queried, we'll first try to query Redis. If we don't get our keyword there, we can query the index from our blob storage with a small latency penalty.

![Blob Storage for Cold Indexes](assets/EbV88bKiKl26.33cl0x3fp8p1j.svg)

Our full design might look like this, although most candidates (especially Mid-level) won't get through all of these deep dives.

![Full Design](assets/9eVgh-ya2jzK.3735lz37ufrop.svg)

## 🎤 [What is Expected at Each Level?](https://www.hellointerview.com/blog/the-system-design-interview-what-is-expected-at-each-level)

There’s a lot of meat to this question! Your interviewer may even have you go deeper on specific sections. What might you expect in an actual assessment?

### Mid-Level

**Breadth vs. Depth**: A mid-level candidate will be mostly focused on breadth. As an approximation, you’ll show 80% breadth and 20% depth in your knowledge. You should be able to craft a high-level design that meets the functional requirements you've defined, but the optimality of your solution will be icing on top rather than the focus.
**Probing the Basics**: Your interviewer will spend some time probing the basics to confirm that you know what each component in your system does. For example, if you're using a cache, expect to be asked about your eviction policy. Your interviewer will not be taking anything for granted with respect to your knowledge.
**Mixture of Driving and Taking the Backseat**: You should drive the early stages of the interview in particular, but your interviewer won't expect that you are able to proactively recognize problems in your design with high precision. Because of this, it’s reasonable that they take over and drive the later stages of the interview while probing your design.
**The Bar for Post Search**: For this question, interviewers expect a mid-level candidate to have clearly defined the API endpoints and data model, and created both the sides of the system: ingestion and query. In instances where the candidate uses a “Bad” solution, the interviewer will expect a good discussion but not that the candidate immediately jumps to a great (or sometimes even good) solution.

### Senior

**Depth of Expertise**: As a senior candidate, your interviewer expects a shift towards more in-depth knowledge — about 60% breadth and 40% depth. This means you should be able to go into technical details in areas where you have hands-on experience.
**Advanced System Design**: You should be familiar with advanced system design principles. Certain aspects of this problem should jump out to experienced engineers (write volume, storage, lots of duplicate inputs) and your interviewer will be expecting you to have reasonable solutions.
**Articulating Architectural Decisions**: Your interviewer will want you to clearly articulate the pros and cons of different architectural choices, especially how they impact scalability, performance, and maintainability. You should be able to justify your decisions and explain the trade-offs involved in your design choices.
**Problem-Solving and Proactivity**: You should demonstrate strong problem-solving skills and a proactive approach. This includes anticipating potential challenges in your designs and suggesting improvements. You need to be adept at identifying and addressing bottlenecks, optimizing performance, and ensuring system reliability.
**The Bar for Post Search**: For this question, a senior candidate is expected to speed through the initial high level design so we can spend time discussing, in detail, how to optimize the critical paths. At a bare minimum the solution should have both ingestion and query detailed, with a proper reverse index, and appropriate caching strategy.

### Staff+

**Emphasis on Depth**: As a staff+ candidate, the expectation is a deep dive into the nuances of system design — the interviewer is looking for about 40% breadth and 60% depth in your understanding. This level is all about demonstrating that "been there, done that" expertise. You should know which technologies to use, not just in theory but in practice, and be able to draw from your past experiences to explain how they’d be applied to solve specific problems effectively. Your interviewer knows you know the small stuff (REST API, data normalization, etc) so you can breeze through that at a high level so we have time to get into what is interesting.
**High Degree of Proactivity**: At this level, your interviewer expects an exceptional degree of proactivity. You should be able to identify and solve issues independently, demonstrating a strong ability to recognize and address the core challenges in system design. This involves not just responding to problems as they arise but anticipating them and implementing preemptive solutions.
**Practical Application of Technology**: You should be well-versed in the practical application of various technologies. Your experience should guide the conversation, showing a clear understanding of how different tools and systems can be configured in real-world scenarios to meet specific requirements.
**Complex Problem-Solving and Decision-Making**: Your problem-solving skills should be top-notch. This means not only being able to tackle complex technical challenges but also making informed decisions that consider various factors such as scalability, performance, reliability, and maintenance.
**Advanced System Design and Scalability**: Your approach to system design should be advanced, focusing on scalability and reliability, especially under high load conditions. This includes a thorough understanding of distributed systems, load balancing, caching strategies, and other advanced concepts necessary for building robust, scalable systems.
**The Bar for Post Search**: For a staff+ candidate, expectations are set high regarding depth and quality of solutions, particularly for the complex scenarios discussed earlier. Your interviewer will be looking for you to be getting through several of the deep dives, showcasing not just proficiency but also innovative thinking and optimal solution-finding abilities. A crucial indicator of a staff+ candidate's caliber is the level of insight and knowledge they bring to the table. A good measure for this is if the interviewer comes away from the discussion having gained new understanding or perspectives. There are a lot of different ways to solve this problem.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **This is a write-heavy system, not a read-heavy one.** The estimates flip the intuition: ~100k likes/sec dominates ~10k posts/sec and ~10k searches/sec — so the hardest problems live on the ingestion path, not the query path.
- **The inverted index is the heart of the design.** Instead of scanning petabytes with `LIKE '%keyword%'`, map each keyword to the list of postIds that contain it, tokenizing posts at ingestion time. Keep it in Redis for in-memory speed (with a durable alternative like MemoryDB for safety).
- **Keep two indexes to serve both sort orders cheaply.** A Redis list ordered by creation time (the `creation index`) and a Redis sorted set scored by likes (the `likes index`) let you sort by recency or popularity without re-sorting at request time — at the cost of doubled storage.
- **De-scoped personalization + a 1-minute staleness SLA make caching very effective.** A distributed search cache with a sub-1-minute TTL, plus a CDN with `cache-control` headers, cut read latency to tens of milliseconds and shield the index from duplicate queries.
- **Tame the write volume with batching, milestones, and a two-stage read.** Buffer ingestion through Kafka and shard indexes by keyword; batch likes over a window and only write at milestones (powers of 2/10) so the index is *approximately* ordered, then re-rank the top N×2 with fresh counts from the Like Service for a precise result.
- **Constrain storage aggressively.** Cap each inverted index to ~1k–10k items, and tier rarely-searched keyword indexes out of Redis into cold blob storage (S3/R2), falling back to it only on a Redis miss.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: The Index Behind the Search

<details>
<summary><strong>Q1 · Mid</strong> · What is an inverted index, and why can't an ordinary database index answer <code>LIKE '%taylor%'</code>?</summary>

An **inverted index** maps each word to the list of posts that contain it, called its **posting list**. It flips the data around: the posts table answers "which words are in post 42?", and the inverted index answers "which posts contain taylor?" in one lookup. A B-tree index keeps whole column values in sorted order, so it only helps when the pattern is anchored at the start. Postgres can use it for `LIKE 'foo%'` but not for `LIKE '%bar'`, so a leading wildcard scans every row, and sharding over M nodes only divides that scan by M. Example: post 1 "Taylor sings" and post 2 "Taylor Swift live" give `taylor → [1, 2]` and `swift → [2]`.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is a Redis sorted set, and why does it fit "the most-liked posts for a keyword"?</summary>

A **sorted set** holds unique members, each with a numeric score, kept in score order. Redis builds it from a **skip list plus a hash table**: the hash table finds a member's score directly, and the skip list keeps the order. Adding or re-scoring a member (`ZADD`, `ZINCRBY`) costs O(log N), and reading a range costs O(log N + M) for M returned members. Example: `likes:taylor` holds post IDs scored by like count, so the top 20 come back from one `ZREVRANGE` with no sorting at request time. A plain list can't do this, because every change in a like count would mean finding the entry and moving it by hand.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What does a cache TTL guarantee, and how does a <code>Cache-Control</code> header let a CDN cache search results?</summary>

A **TTL** caps how long a cached copy may be served before it is fetched again, so it bounds staleness. Over HTTP, the origin sets it on the response. `max-age=N` keeps the response fresh for N seconds, and `s-maxage=N` sets the lifetime for shared caches such as a CDN, overriding `max-age` there. Example: `/search?q=taylor&sort=recent` returning `Cache-Control: public, s-maxage=20` lets every edge reuse that response for 20 seconds before asking the origin again. This only works because results are not personalized. A per-user response must be marked `private`, and a CDN won't share it.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · A search index can be split across machines by term or by document. Which does this design use, and what does each cost?</summary>

- **By term** (this design, sharding by keyword): all of `taylor`'s posting list lives on one shard. A one-word search hits one shard. But a post with 100 words writes to up to 100 shards, a hot word overloads its shard, and a multi-word query must pull lists from several shards to intersect them.
- **By document**: each shard holds a complete small index for its own subset of posts. A post's writes stay on one shard, but every query goes to all shards and the results are merged (scatter-gather).

Facebook's Unicorn, which serves its search, partitions by document. Its paper gives two reasons: a dead machine then costs some results instead of all of them, and intersections run on each shard instead of higher up.

</details>

### 📐 Requirements and Estimates

<details>
<summary><strong>Q5 · Mid</strong> · What are the requirements, and why does the "no search engine" constraint matter?</summary>

Functional: create and like posts, search by keyword, and sort results by recency or like count. Non-functional: median queries under **500ms**, new posts searchable within **1 minute**, all posts discoverable (older ones may be slower) and high availability. The interviewer disallows Elasticsearch or built-in full-text indexes to test whether you understand data layout and indexing fundamentals. Personalization, privacy, fuzzy matching and ranking are out of scope, and dropping personalization makes caching far more effective.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · Estimate the read and write load and the storage. What does it tell you?</summary>

With 1B users, 1 post per day on average and 10 likes per day, using 100k seconds per day: **10k posts per second, 100k likes per second and 10k searches per second**. The system is write-heavy, and likes outnumber posts. Storage is 1B posts per day * 365 * 10 years = 3.6T posts, at 1KB each is **3.6PB**. That forces you to constrain what the search index holds.

</details>

### 🔎 Index Design

<details>
<summary><strong>Q7 · Mid</strong> · Describe the inverted index design and its main risks.</summary>

The Ingestion Service tokenizes each post into keywords and appends the post ID to a **Redis list per keyword**, so lookups are served from memory. Risks: durability, since Redis is in memory, which can be handled with a durable option like MemoryDB. Lists for common keywords grow huge. And a post with 10-1,000 keywords means many writes per post.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · How do you support sorting by recency or by likes without sorting at request time?</summary>

Sorting at request time means fetching all post IDs, looking up each timestamp or like count, and sorting. For a word like "Taylor" with tens of millions of results that means payloads of hundreds of megabytes and tens of millions of lookups. Keep **two indexes per keyword**. The creation index is a Redis list that is only appended to and read from the end. The likes index is a **Redis sorted set** scored by like count. This doubles index storage in exchange for a large query speedup, and every like must update scores.

</details>

<details>
<summary><strong>Q9 · Staff</strong> · How do you answer a phrase query such as "Taylor Swift"?</summary>

- **Intersect, then filter:** intersect the post ID lists for "Taylor" and "Swift", fetch the contents and keep only true phrases, which rules out "My friend Taylor made a swift exit". With millions of posts per word, moving and intersecting those sets is hard to do inside 500ms.
- **Bigrams (shingles):** index "Taylor Swift" as its own key. Bigrams are far more unique, so the key count grows from perhaps 10m to 100m+. A remedy is to index only likely-searched bigrams, found with a count-min sketch, and fall back to intersection.
- **Positional index:** store each word's positions in the post inside its posting list, so the adjacency check runs on the index without fetching post bodies. This is how search engines answer phrases by default. Elasticsearch indexes positions for text fields for exactly this reason.

</details>

### ⚡ Read and Write Scale

<details>
<summary><strong>Q10 · Senior</strong> · How do you serve 10k searches per second, with bursts above that?</summary>

Use caching, because there is no personalization (same query, same results) and a 1 minute freshness allowance. Put a distributed cache next to the search service storing results per query. Keep its **TTL well under 1 minute**, because ingestion lag spends part of the same budget. Add a CDN using `cache-control` headers, so a hit returns in tens of milliseconds instead of hundreds through the gateway, search service and cache.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · Ingestion through Kafka takes up to 20 seconds, the search cache TTL is 55 seconds and the CDN also caches. Does a new post meet the 1-minute searchability SLA?</summary>

No. The delays **add up**. In the worst case the post reaches the index after 20 seconds, just after a result was cached, and that stale result is served for another 55 seconds, which is already past a minute before the CDN adds its own TTL. Treat 1 minute as a budget shared by ingestion lag, the search cache TTL and the CDN TTL, for example about 20 seconds each. Shorter TTLs lower the hit rate, so measure ingestion lag under burst load before deciding how much of the budget caching can have.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · How do you absorb the high post-creation write volume?</summary>

A post with 100 words causes 100+ index writes, and a burst can overwhelm ingestion and even lose posts. Put a log such as **Kafka** in front, so creation requests fan out to many ingestion instances and bursts are buffered. Scale ingestion by partitioning requests, and **shard the index by keyword** so writes spread over many Redis instances.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · Likes are 100k per second. How do you cut the index write volume?</summary>

Writing every like updates many sorted-set scores. **Batch** likes per post over about 30 seconds in a batcher service, so 500 likes become one increment of 500. That helps viral posts, but a post with 1 like per minute gets no benefit and the batcher only adds overhead. The stronger option is to write only at **milestones** such as powers of 2 or 10, so 1,000 likes cost about 10 writes.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · Milestone writes make the like count stale. How do you still return correctly ordered results?</summary>

The index is inherently stale, but its **ordering is approximately correct**, since a post with 10k likes still outranks one with 0 or 1. Use a two-stage design. To return N posts, take the top N*2 from the likes index, ask the **Like Service** for each fresh count and sort on those. The costs are more engineering effort and changed semantics for the stored value, so name it something like `approxLikes`. The follow-up: re-ranking fixes the order inside the 2N window, but a post whose stored score lags far behind can sit outside the window until its next milestone write. A wider window buys recall with latency.

</details>

### 💾 Storage

<details>
<summary><strong>Q15 · Senior</strong> · 3.6PB of posts is too much to index in memory. How do you shrink it?</summary>

Users care about a tiny slice. First, **cap the in-memory part of every inverted index** at 1k-10k items, since nobody pages through all 10M posts containing "Mark", which saves orders of magnitude. Simply dropping the tail would break the requirement that every post stays discoverable, so spill the older entries to cheaper storage instead of deleting them. Second, a batch job uses search analytics to find keywords not searched in the past month and moves their indexes from Redis to **blob storage** such as S3 or R2. A query tries Redis first and falls back to blob storage with a small latency penalty. This matches the requirement that old or unpopular posts may take longer.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · The inverted index lives in Redis memory. A shard holding thousands of keywords is lost. How do you recover, and what do you design for up front?</summary>

The index is **derived data**: posts are the source of truth, so it can always be rebuilt by re-tokenizing posts. Up front, either use a durable Redis-compatible store such as MemoryDB, or run replicas with persistence so a failover loses little. For a full rebuild, replay recent post events from Kafka if retention covers them, and backfill older keywords from the post store in a batch job, starting with the most searched keywords. Cold keywords already in blob storage are unaffected. While the shard rebuilds, searches on its keywords return partial results, which an available-over-consistent design can accept for a short window. Name that trade-off to the interviewer.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · Facebook's real posts index held over a trillion posts. How did it serve them, and what does that suggest for this design?</summary>

Facebook launched posts search in 2013 on **Unicorn**, its inverted-index system, with about a billion new posts a day and more than a trillion in the index, hundreds of terabytes in all. Earlier search indexes were served entirely from RAM. Keeping more than 700 TB in RAM spread the index over many racks, and the machines spent too much effort coordinating. So most of the index moved to **flash**, with the most frequently accessed structures kept in RAM. Updates came from subscribing to MySQL changes through a system called Wormhole, the same idea as change data capture. For this design: an all-Redis index does not survive that scale, so tier it, with hot keywords in memory and the rest on SSD or blob storage.

</details>

### 📖 Sources

- Facebook Engineering, [Under the hood: Building posts search](https://engineering.fb.com/2013/10/24/core-infra/under-the-hood-building-posts-search/) and Curtiss et al., [Unicorn: A System for Searching the Social Graph](https://www.vldb.org/pvldb/vol6/p1150-curtiss.pdf) (VLDB 2013). The real posts index (a trillion posts, RAM to flash, updates via Wormhole), and why Unicorn partitions by document instead of by term.
- Redis, [Sorted sets](https://redis.io/docs/latest/develop/data-types/sorted-sets/) and [ZRANGE](https://redis.io/docs/latest/commands/zrange/). The skip list plus hash table behind sorted sets, and the O(log N) and O(log N + M) costs.
- PostgreSQL, [Index Types](https://www.postgresql.org/docs/current/indexes-types.html). Why a B-tree serves `LIKE 'foo%'` but not `LIKE '%bar'`.
- MDN, [Cache-Control](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control). `max-age`, `s-maxage` for shared caches such as CDNs, and `private` for per-user responses.
- Elastic, [index_options](https://www.elastic.co/docs/reference/elasticsearch/mapping-reference/index-options) and [Shingle token filter](https://www.elastic.co/docs/reference/text-analysis/analysis-shingle-tokenfilter). Positions in the posting list for phrase queries (the default), and shingles as a phrase speed-up.

## 📚 Related Concepts

- [Elasticsearch](../DeepDives/Elasticsearch.md) — the inverted-index deep dive behind the core idea (even though we hand-roll our own here).
- [Redis](../DeepDives/Redis.md) — in-memory lists and sorted sets used for the creation and likes indexes.
- [Kafka](../DeepDives/Kafka.md) — the log/stream used to fan out and buffer high-volume ingestion.
- [Scaling Reads](../Patterns/ScalingReads.md) — the caching and CDN strategies applied to the query path.
- [Scaling Writes](../Patterns/ScalingWrites.md) — the toolkit for the ingestion and like-write volume problems.
- [Data Indexing](../../CoreConcepts/DataIndexing.md) — indexing fundamentals that motivate the inverted index.
- [Caching](../../CoreConcepts/Caching.md) — eviction, TTLs, and cache design for the search cache.
- [Sharding](../../CoreConcepts/Sharding.md) — sharding indexes by keyword to spread write load.
