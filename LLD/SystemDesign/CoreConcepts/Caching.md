# 🗄️ Caching

Learn about caching and when to use it in system design interviews.

> **Overview**: Caching keeps frequently accessed data in fast memory so most reads skip the database entirely — turning a 50ms Postgres read into a 1ms Redis read. It shows up at every layer of a system (browser, CDN, application, external cache), and mastering it means knowing not just the speed win but the new challenges it creates around invalidation, consistency, and failure handling.

## 📋 Table of Contents

- [🧒 Layman's Explanation](#-laymans-explanation)
- [🏗️ Where to Cache](#️-where-to-cache)
- [🔬 Cache Architectures](#-cache-architectures)
- [🗑️ Cache Eviction Policies](#️-cache-eviction-policies)
- [⚠️ Common Caching Problems](#️-common-caching-problems)
- [🎤 Caching in System Design Interviews](#-caching-in-system-design-interviews)
- [📝 Conclusion](#-conclusion)
- [🎓 Key Takeaways](#-key-takeaways)
- [📚 Related Concepts](#-related-concepts)

---

## 🧒 Layman's Explanation

Imagine you work a busy reference desk in a library. Every question *could* send you to the back **archive** (the **database**), which is accurate but slow. If a hundred people ask the same thing, that is a hundred trips. So you keep a small **notepad** on your desk with the answers people ask for most (the **cache**). You glance at it first. If the answer is there, you reply without leaving your chair. If not, you walk to the archive, answer, and copy it onto the notepad. The notepad is small, so you erase the answer nobody has wanted in a while (**eviction**). And when a fact changes in the archive, your notepad still shows the old answer until you cross it out (a **stale** entry).

```mermaid
flowchart LR
    A["Person asking<br/>(client)"] --> N["Notepad on the desk<br/>(cache)"]
    N -->|"answer found"| A
    N -->|"not on the notepad"| R["Back archive<br/>(database)"]
    R -->|"copy answer onto notepad"| N
    E["Eraser for old answers<br/>(eviction and TTL)"] --> N
    style A fill:#f3e5f5
    style N fill:#e1f5ff
    style R fill:#FFE4B5
    style E fill:#FFB6C1
```

## 🧭 Overview

In system design interviews, caching comes up almost every time you need to handle high read traffic. Your database becomes the bottleneck, latency starts creeping up, and the interviewer is waiting for you to say the word: cache.

Reading a user profile from Postgres may take 50 milliseconds, but reading from an in-memory cache like Redis takes just 1 millisecond. That's a 50x improvement in latency. Databases store data on disk, and every query pays the cost of disk access. Memory sits much closer to the CPU and avoids that entirely.

Caches are essential for scalable systems. They reduce load on the database and cut latency dramatically. But they also create new challenges around invalidation and failure handling.

This breakdown covers the basics of caching, when and where to use it, common pitfalls, and how to talk about caching clearly in interviews.

## 🏗️ Where to Cache

When most engineers hear caching, they immediately think of Redis or Memcached sitting between the application and the database. It is the most common type of cache and the one interviewers care about the most.

But caching shows up in multiple layers of a system. Browsers cache. CDNs cache. Applications cache. Even databases have built-in caching layers.

A request can be answered — and short-circuited — at any of these layers before it ever reaches the database:

```mermaid
graph TB
    U["User request"] --> CS["Client-Side Cache<br/>browser · mobile · client library"]
    CS -->|"miss"| CDN["CDN Edge Cache<br/>static media · public responses"]
    CDN -->|"miss"| APP["Application Server"]

    subgraph "Application-Layer Caching"
        APP --> IP["In-Process Cache<br/>local memory · hot keys"]
        IP -->|"miss"| EXT["External Cache<br/>Redis / Memcached<br/>shared across servers"]
    end

    EXT -->|"miss"| DB[("Database<br/>disk · source of truth")]

    style CS fill:#EAF5FD
    style CDN fill:#EDE8FA
    style IP fill:#EAF5FD
    style EXT fill:#DDF3EC
    style DB fill:#FCE5EA
```

Let's look at the main places you can cache data, why each one exists, and when it makes sense to use it.

### External Caching

An external cache is a standalone cache service that your application talks to over the network. This is what most people think of when they hear caching. You store frequently accessed data in something like [Redis](https://www.hellointerview.com/learn/system-design/deep-dives/redis) or [Memcached](https://memcached.org/) so you do not have to hit the database every time.

![External Caching](assets/i-fdmuqwKz7t.2y32e8ylfd7zm.svg)

External caches scale well because every application server can share the same cache. They also support eviction policies like LRU and expiration via TTL so your memory footprint stays controlled.

> In system design interviews, external caching with Redis is the default answer when discussing caching strategies. Interviewers expect you to mention it for any high-traffic system. Start here, then layer on other caching types such as CDN or client-side caching only if the problem calls for them.

### CDN (Content Delivery Network)

A CDN is a geographically distributed network of servers that caches content close to users. Instead of every request traveling to your origin server, a CDN stores copies of your content at edge servers around the world.

> Modern CDNs like Cloudflare, Fastly, and Akamai can cache much more than static files. They can also cache public API responses, HTML pages, and even run edge logic to personalize content or enforce security rules before requests reach your servers. But the most common and most impactful use of a CDN is still media delivery.

How it works:

1. A user requests an image from your app.
2. The request goes to the nearest CDN edge server.
3. If the image is cached there, it is returned immediately.
4. If not, the CDN fetches it from your origin server, stores it, and returns it.
5. Future users in that region get the image instantly from the CDN.

![CDN Caching](assets/8-VTEX8ILxuC.1qposik0ha4oq.svg)

Without a CDN, every image request travels to your origin. If your server is in Virginia and the user is in India, that adds 250–300 ms of latency per request. With a CDN, the same image is served from a nearby edge server in 20–40 ms. That is a massive performance difference.

> Even though modern CDNs can cache API responses and dynamic content, in system design interviews the safest time to introduce a CDN is when your system serves static media at scale. Start with that reason first, then expand only if the problem calls for more.

### Client-Side Caching

Client-side caching stores data close to the requester to avoid unnecessary network calls. This usually means the user's device, like a browser (HTTP cache, localStorage) or mobile app using local memory or on-device storage.

But it can also mean caching within a client library. For example, Redis clients cache cluster metadata like which nodes are in the cluster and which slots are assigned to them. That way, the client can route requests directly to the right node without querying the cluster on every operation.

For user-facing caching, you have limited control from the backend. Data can go stale and invalidation is harder. The [Strava app](https://www.hellointerview.com/learn/system-design/problem-breakdowns/strava) keeps your run data on the device while you are offline and syncs it later. A browser reusing a previously downloaded image from disk is also caching.

![Client-Side Caching](assets/rCCAPLqdCG10.3jjqfty1czxwl.svg)

### In-Process Caching

Most candidates, and engineers, overlook the fact that servers run on machines with a lot of memory. As hardware improves, this becomes increasingly true. You can use that memory to cache data directly inside the application process instead of always calling out to Redis or the database.

The idea is simple: if your service keeps requesting the same small pieces of data again and again, store them in a local cache inside the process. Reads from local memory are even faster than reads from Redis because they avoid any network call.

This light-weight form of caching makes sense for small pieces of data that are requested frequently like:

- Configuration values
- Feature flags
- Small reference datasets
- Hot keys
- Rate limiting counters
- Precomputed values

![In-Process Caching](assets/SElGEsWUAM_-.402yv8qq8u703.svg)

In-process caching is blazing fast, but it comes with obvious limitations. Each instance of your application has its own cache, so cached data is not shared across servers. If one instance updates or invalidates a cached value, the others will not know.

> Use in-process caching for small, frequently accessed values that rarely change. It is great for speed but not a replacement for Redis. In system design interviews, mention this only as an optimization layer after you have already introduced an external cache.

## 🔬 Cache Architectures

Not all caching works the same way. How you read from and write to the cache changes performance, consistency, and complexity. These are the four core cache patterns you should know for system design interviews.

### Cache-Aside (Lazy Loading)

This is the most common caching pattern and the one you should default to in interviews.

How it works:

1. Application checks the cache.
2. If the data is there, return it.
3. If not, fetch from the database, store it in the cache, and return it.

![Cache-Aside](assets/rps7cY2Z78dC.2hte0db5lfbvr.svg)

![Cache-aside hit and miss paths across memory and durable storage.](../../../content/visuals/cache-aside-tiers.svg)

*A hit returns directly. On a miss, the application reads the database, fills the cache with a TTL, and returns the value. The optional walkthrough highlights the authored steps; the complete static figure is shown above.*

Cache-aside only caches data when needed, which keeps the cache lean. The downside is that a cache miss causes extra latency.

> If you only remember one caching pattern for interviews, make it cache-aside.

### Write-Through Caching

With write-through caching, the application writes only to the cache. The cache then synchronously writes to the database before returning to the application. The write operation does not complete until both the cache and database are updated.

In practice, this requires a cache implementation that supports write-through, like a caching library with a data store plugin. When you write to the cache, the library handles calling your database write logic before acknowledging the write. Redis itself does not natively support write-through, so you need application code or a framework to implement this pattern.

![Write-Through](assets/0sCq9wO17cwY.0w-chlnxgaxlp.svg)

The tradeoff is slower writes because the application must wait for both the cache update and the database write to complete. Write-through can also pollute the cache with data that may never be read again.

Write-through still suffers from the dual-write problem. If the cache update succeeds but the database write fails, or vice versa, the systems can end up inconsistent. You need retry logic, error handling, or eventually accept that perfect consistency is difficult without distributed transactions.

In system design interviews, write-through is less common than cache-aside because it requires specialized caching infrastructure and still has consistency edge cases.

Use this when **reads must always return fresh data** and your system can tolerate slightly slower writes.

### Write-Behind (Write-Back) Caching

With write-behind caching, the application writes only to the cache. The cache batches and writes the data to the database asynchronously in the background.

![Write-Behind](assets/EeFY1o-NsaC6.3jue8v55es_mo.svg)

This makes writes very fast, but introduces risk. If the cache crashes before flushing, you can lose data. This is best for workloads where occasional data loss is acceptable.

Use this when **you need high write throughput** and **eventual consistency is acceptable**. Common in analytics and metrics pipelines.

### Read-Through Caching

With read-through caching, the cache acts as a smart proxy. Your application never talks to the database directly. On a cache miss, the cache itself fetches from the database, stores the data, and returns it.

This is the read equivalent of write-through. In both patterns, the cache acts as an intermediary that handles database operations. Read-through manages reads, write-through manages writes. Systems often combine both patterns.

![Read-Through](assets/_HDdSiMZHoWQ.3zwz0jqx7amir.svg)

This centralizes caching logic but adds complexity and usually requires a specialized caching library or service. It is less common in practice than cache-aside.

CDNs are a form of read-through cache. When a CDN gets a cache miss, it fetches from your origin server, caches the result, and returns it. But for application-level caching with Redis, cache-aside is far more common.

Generally speaking, there are very few reasons to propose this pattern in system design interviews unless you're discussing CDNs or similar infrastructure.

## 🗑️ Cache Eviction Policies

Caches have limited memory, so they need a strategy for deciding which entries to remove when full. These strategies are called eviction policies.

### LRU (Least Recently Used)

LRU evicts the item that has not been accessed for the longest time. It tracks access order using a linked list or ring buffer so the least recently used item can be removed in constant time.

It is the default in many systems because it adapts well to most workloads where recently used data is likely to be used again.

### LFU (Least Frequently Used)

LFU evicts the item that has been accessed the least. It maintains a counter for each key and removes the one with the lowest frequency. Some implementations use approximate LFU to avoid the cost of precise frequency tracking.

This works well when certain keys are consistently popular over time, like trending videos or top playlists.

### FIFO (First In First Out)

FIFO evicts the oldest item in the cache based only on insertion time. It can be implemented with a simple queue, but it ignores usage patterns.

Because it may evict items that are still hot, it is rarely used in real systems beyond simple caching layers.

### TTL (Time To Live)

TTL is not an eviction policy by itself. Instead, it sets an expiration time for each key and removes entries that are too old. It is often combined with LRU or LFU to balance freshness and memory usage.

TTL is a must have when data must eventually refresh, like API responses or session tokens.

## ⚠️ Common Caching Problems

Caching makes systems faster, but it also introduces new failure modes. These problems show up in real systems at scale, and interviewers often use them to test whether you understand the trade-offs of caching, not just the benefits. If you bring up caching in an interview, you should also show that you can handle these edge cases.

### Cache Stampede (Thundering Herd)

A cache stampede happens when a popular cache entry expires and many requests try to rebuild it at the same time. There is a brief window, even if only a second, where every request misses the cache and goes straight to the database. Instead of one query, you suddenly have hundreds or thousands, which can overload the database.

![Cache Stampede](assets/HwQJEtYDMm14.35h3zejev60q7.svg)

For example, imagine your system caches the homepage feed with a TTL of 60 seconds. When the cache expires at exactly 12:01:00, every request at that moment misses the cache and queries the database. If traffic is high, this spike can overwhelm the database and cause cascading failures.

How to handle it:

- **Request coalescing (single flight):** Allow only one request to rebuild the cache while others wait for the result. This is the most effective solution.
- **Cache warming:** Refresh popular keys proactively before they expire. This only helps when using TTL-based expiration. If you invalidate cache on writes instead, warming does not prevent stampedes.

### Cache Consistency

Cache consistency problems are some of the most commonly discussed in system design interviews. They happen when the cache and database return different values for the same data. This is common because most systems read from the cache but write to the database first. That creates a window where the cache still holds stale data.

For example, if a user updates their profile picture, the new value is written to the database but the old value might still be in the cache. Other users may see the outdated profile picture until the cache eventually refreshes.

There is no perfect solution. You choose a strategy based on how fresh the data must be.

How to handle it:

- **Cache invalidation on writes:** Delete the cache entry after updating the database so it gets repopulated with fresh data.
- **Short TTLs for stale tolerance:** Let slightly stale data live temporarily if eventual consistency is acceptable.
- **Accept eventual consistency:** For feeds, metrics, and analytics, a short delay is usually fine.

### Hot Keys

A hot key is a cache entry that receives a huge amount of traffic compared to everything else. Even if the cache hit rate is high, a single hot key can overload one cache node or one Redis shard and become a bottleneck.

For example, if you are building Twitter and everyone is viewing Taylor Swift’s profile, the cache key for her user data (user:taylorswift) may receive millions of requests per second. That one key can overload a single Redis node even though everything is working “correctly.”

How to handle it:

- **Replicate hot keys:** Store the same value on multiple cache nodes and load balance reads across them.
- **Add a local fallback cache:** Keep extremely hot values in-process to avoid pounding Redis.
- **Apply rate limiting:** Slow down abusive traffic patterns on specific keys.

Hot key scenarios in distributed caches is not limited to just caches. It is a common problem in distributed systems when millions of users simultaneously request the same viral content, traditional caching assumptions break down.

## 🎤 Caching in System Design Interviews

Caching comes up in nearly every system design interview, so it's important to know when to bring it up and how to walk through it systematically.

### When to Bring Up Caching

Don't jump straight to caching. You need to establish why it's necessary first.

Bring up caching when you identify one of these problems:

Read-heavy workload: "We're serving 10M daily active users, each making 20 requests per day. That's 200M reads hitting the database. Even with indexes, we're looking at 20-50ms per query. A cache drops that to under 2ms and takes most of the load off the database."

Expensive queries: "Computing a user's personalized feed requires joining posts, followers, and likes across multiple tables. That query takes 200ms. We can cache the computed feed for 60 seconds and serve it in 1ms from Redis."

High database CPU: "Our database CPU is hitting 80% during peak hours just serving reads. The same queries run over and over. Caching the hot queries will cut database load by 70-80%."

Latency requirements: "We need sub-10ms response times for the API. Database queries are taking 30-50ms. We have to cache."

The pattern is simple. Identify the performance problem, quantify it with rough numbers, and explain how caching solves it. You can use our [Numbers to Know](https://www.hellointerview.com/learn/system-design/core-concepts/numbers-to-know) to get a sense of reasonable database and cache latencies.

### How to Introduce Caching

Once you've established the need for caching, walk through your caching strategy systematically:

```mermaid
graph LR
    S1["1 · Identify<br/>the bottleneck<br/>what's slow &amp; why"] --> S2["2 · Decide<br/>what to cache<br/>read-heavy · rarely changes"]
    S2 --> S3["3 · Choose<br/>architecture<br/>cache-aside default"]
    S3 --> S4["4 · Set eviction<br/>policy<br/>LRU + TTL"]
    S4 --> S5["5 · Address<br/>downsides<br/>invalidation · failures · stampede"]

    style S1 fill:#FCE5EA
    style S2 fill:#FFF6C9
    style S3 fill:#FFF6C9
    style S4 fill:#FFF6C9
    style S5 fill:#DDF3EC
```

**1. Identify the bottleneck**

Start by pointing to the specific problem caching will solve. Is it database load? Query latency? Expensive computations? Be specific about what's slow and why.

"User profile queries are hitting the database 500 times per second during peak hours. Each query takes 30ms. That's our bottleneck."

**2. Decide what to cache**

Not everything should be cached. Focus on data that is read frequently, doesn't change often, and is expensive to fetch or compute.

"We'll cache user profiles since they're read on every page load but only updated when users edit their settings. We'll also cache the trending posts feed since it's computed from expensive aggregations but only needs to refresh every minute."

Think about cache keys. How will you look up cached data? For user profiles, the key might be `user:123:profile`. For trending posts, it could be `trending:posts:global`.

**3. Choose your cache architecture**

Pick a caching pattern that matches your consistency requirements. Write-through makes sense when you need strong consistency. Write-behind works for high-volume writes where you can tolerate some risk.

"I'll use cache-aside. On a read, we check Redis first. If it's there, return it. If not, query the database, store the result in Redis, and return it."

If you're dealing with static content like images or videos, mention CDN caching. If you have extremely hot keys that get hammered, mention in-process caching as an optimization layer.

**4. Set an eviction policy**

Explain how you'll manage cache size. LRU is the safe default answer. TTL is essential for preventing stale data.

"We'll use LRU eviction with Redis and set a TTL of 10 minutes on user profiles. That keeps the cache from growing unbounded while ensuring profiles don't get too stale. If a user updates their profile, we'll invalidate the cache entry immediately."

**5. Address the downsides**

Caching introduces complexity. Show you've thought about the trade-offs.

Cache invalidation: How do you keep cached data fresh? Do you invalidate on writes, rely on TTL, or accept eventual consistency?

"When a user updates their profile, we'll delete the cache entry so the next read fetches fresh data from the database."

Cache failures: What happens if Redis goes down? Will your database get crushed by the sudden traffic spike?

"If Redis is unavailable, requests will fall back to the database. We'll add circuit breakers so we don't overwhelm the database with a stampede. We might also consider keeping a small in-process cache as a last-resort layer."

Thundering herd: What happens when a popular cache entry expires and 1000 requests try to refetch it simultaneously?

"For extremely popular keys, we can use probabilistic early expiration or request coalescing so only one request fetches from the database while others wait for that result."

> Don't list every possible problem. Pick one or two that are relevant to the system you're designing and explain how you'd handle them. For staff-level candidates, focus on the important but non-obvious scenarios rather than burning time on things the interviewer can already assume.

## 📝 Conclusion

Caching is what you do when reading from the database is too slow or too expensive. It keeps frequently accessed data in fast memory so you can skip the database entirely for most reads.

The core trade-off is simple. Caches make reads faster and reduce load on whatever is behind them, but they introduce complexity around staleness and invalidation. Cached data can fall out of sync with the database. Cache failures can crush your database if you're not prepared. Hot keys can create bottlenecks even in distributed caches.

In interviews, bring up caching after you've identified a database bottleneck. Walk through what you'll cache, which caching pattern you'll use, how you'll handle eviction, and what happens when things go wrong. CDN caching works for static media, and in-process caching can make sense for extremely hot keys.

Most importantly, don't cache everything. Show you understand when caching is worth the complexity and when a well-indexed database is enough.

Answer the question below to find your gaps.

Get a quick-reference sheet for this topic, perfect for last-minute review.

## 🎓 Key Takeaways

- **Bring up caching only after you've found a bottleneck.** Identify the read-heavy workload, expensive query, high DB CPU, or latency requirement first, quantify it, then explain how caching solves it — don't lead with "add a cache."
- **Caching lives at many layers.** External (Redis/Memcached) is the interview default; CDNs handle static media at scale; client-side and in-process caches are optimization layers you mention *after* the external cache.
- **Cache-aside (lazy loading) is your default architecture.** Write-through, write-behind, and read-through exist for stronger consistency, high write throughput, or CDN-style proxies respectively — but each needs specialized infrastructure and has consistency edge cases.
- **Eviction + TTL keep memory bounded.** LRU is the safe default; LFU suits consistently popular keys; FIFO ignores usage and is rarely used; TTL isn't an eviction policy but is essential for freshness.
- **The hard part is the failure modes.** Cache stampedes (fix with request coalescing / cache warming), consistency and staleness (invalidate on write, short TTLs, accept eventual consistency), and hot keys (replicate, local fallback, rate limit) are what interviewers probe.
- **Don't cache everything.** Show judgment about when caching's complexity is worth it and when a well-indexed database is enough.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What is a cache, and what problem does it solve?</summary>

A **cache** is a small, fast copy of data whose real home, the **source of truth**, is somewhere slower, usually the database. It exists because many systems read the same data over and over, and going back to the database each time costs latency and database capacity. A read that finds the data in the cache is a **hit**. One that does not is a **miss** and must go to the database. For example, caching a feed that takes a 200 ms join to build lets later reads get it from Redis in about a millisecond, and the database stops running that join for every viewer.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is the hit ratio, and why does a small change in it matter so much?</summary>

The **hit ratio** is the share of reads the cache answers without the database. The database only sees the misses, so its load depends on the miss ratio. At 10,000 reads per second, a 90% hit ratio sends 1,000 reads per second to the database, while 99% sends only 100. Going from 90% to 99% looks small but cuts database reads tenfold. That is why cache sizing, TTLs and key design are judged by what they do to the hit ratio.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Walk me through cache-aside. Why is it the default, and what is its downside?</summary>

The application checks the cache first. On a hit it returns the value. On a miss it reads the database, stores the result in the cache with a TTL and returns it. On a write it updates the database, then deletes the cache entry. It is the default because it only caches data that is actually requested, which keeps the cache lean, and it works with a plain cache like Redis without special infrastructure. If the cache dies, reads still work from the database. The downside is that every miss pays a cache check plus a database read, and the first read after a write or a restart is always a miss.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · The cache is full and a new item arrives. What happens, and how is that different from a TTL expiring?</summary>

When memory is full, the cache **evicts** an existing entry to make room, and the **eviction policy** picks which one, for example LRU drops the entry nobody has read for longest. A **TTL** removes an entry after a set time whether or not memory is short. They solve different problems. Eviction keeps memory bounded, and TTL bounds how stale an entry can get. Most caches use both, such as LRU eviction plus a 10-minute TTL on user profiles.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · What does it mean for cached data to be stale, and why can't a cache avoid it completely?</summary>

**Stale** data is a cached value that no longer matches the database. It happens because the cache is a second copy, and updating the database and the cache are two separate steps, so there is always a moment when they disagree. For example, a product's price changes in the database but the cache still shows the old price until the entry is deleted or its TTL runs out. Every caching design therefore states how stale it can be: invalidate on write for data that must be fresh, a TTL for data that can lag a little.

</details>

### 🧭 When and Where to Cache

<details>
<summary><strong>Q6 · Mid</strong> · You add a cache to your design and the interviewer asks "why do you need it?" How do you justify it?</summary>

Not by reflex. First establish the problem, then quantify it. Four triggers justify one: a **read-heavy workload**, **expensive queries** (such as a 200 ms feed join), **high database CPU** (such as 80% at peak just serving repeated reads) and a **latency requirement** the database cannot meet (sub-10 ms against 30-50 ms queries). Then explain how caching solves that specific number. Be careful with simple lookups: an indexed primary-key read takes roughly 1-5 ms (often sub-millisecond on the database host, because the row is in the buffer cache), and a Redis hit still pays a network round trip of about 0.5-1 ms, so caching a cheap read buys little latency. The large gains come from caching expensive queries (joins and aggregations of 50-200 ms or more) and from taking read QPS off the primary.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · Your app has 10M daily active users, each making 20 requests a day. Estimate the read load and explain why you need a cache.</summary>

10M users times 20 requests is **200M reads per day**, which is roughly 2,300 reads per second on average (200M divided by about 86,400 seconds), and peak will be higher. A simple indexed read takes roughly 1-5 ms, so a few thousand of them per second is within one tuned database's reach. The case for a cache rests on peaks several times the average, on reads that are really joins or aggregations costing tens of milliseconds, and on keeping headroom on the primary. A cache hit at about 0.5-1 ms serves most reads and takes that load off the database. The trade-off to name is the new complexity: invalidation and what happens when the cache fails.

</details>

<details>
<summary><strong>Q8 · Mid</strong> · When is a CDN the right caching layer, and what does it buy you?</summary>

The safest time to introduce a **CDN** is when you serve **static media at scale**, such as images and video. A request goes to the nearest edge server, which returns its copy on a hit or fetches from your origin on a miss and stores it. Without a CDN, a server in Virginia serving a user in India adds 250-300 ms per request, while an edge server answers in 20-40 ms. Modern CDNs can also cache public API responses and HTML, but start with the media reason and expand only if the problem calls for it.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · You already have Redis. Why would you also add an in-process cache, and what goes wrong?</summary>

An **in-process cache** reads from local memory with no network call, so it is faster than Redis. It suits small, frequently read, rarely changing data such as configuration, feature flags, small reference datasets and hot keys. The cost is that every application instance has its own copy, so data is not shared. If one instance updates or invalidates a value, the others do not know and can serve stale data. Keep the TTL short so copies converge, or broadcast invalidations to every instance. Mention it only as an optimization layer after the external cache, not as a replacement for it.

</details>

<details>
<summary><strong>Q10 · Mid</strong> · What do you decide to cache, and how do you design the keys?</summary>

Cache data that is **read frequently, changes rarely and is expensive to fetch or compute**. User profiles fit, since they are read on every page load but edited rarely. A trending-posts feed fits because it comes from expensive aggregations but only needs a refresh every minute. Do not cache everything, because each cached item adds invalidation work. Keys should be predictable lookups, such as `user:123:profile` or `trending:posts:global`.

</details>

### 🔬 Architectures and Eviction

<details>
<summary><strong>Q11 · Senior</strong> · Compare write-through and write-behind. When would you choose each?</summary>

**Write-through**: the application writes to the cache, which synchronously writes to the database before acknowledging. Recently written data is already in the cache, but writes are slower and the cache can fill with data that is never read. Choose it when data is read back soon after it is written, so a warm, current cache entry is worth slower writes. **Write-behind**: the cache acknowledges immediately and flushes to the database asynchronously in batches. Writes are very fast, but if the cache crashes before flushing you lose data. Choose it for high write throughput where eventual consistency and occasional loss are acceptable, such as analytics and metrics pipelines.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · In a write-through design the cache update succeeds but the database write fails. What happens, and how do you deal with it?</summary>

This is the **dual-write problem**: the cache and database can end up inconsistent, and the same applies if the database succeeds and the cache fails. You need retry logic and error handling, or you accept that perfect consistency is hard without distributed transactions. Put a TTL on the entries as a backstop so a missed update eventually heals. Note also that Redis does not natively support write-through, so you need application code or a caching library with a data store plugin. These edge cases are why write-through is less common than cache-aside in interviews.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · How does read-through differ from cache-aside, and when would you actually propose it?</summary>

In **read-through** the application never touches the database. The cache is a smart proxy that fetches from the database on a miss, stores the value and returns it. That centralizes the caching logic, but it adds complexity and usually needs a specialized caching library or service. In cache-aside, the application owns that logic. A CDN is a form of read-through cache, because on a miss it fetches from your origin. For application-level caching with Redis, cache-aside is far more common, so propose read-through mainly when discussing CDNs or similar infrastructure.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · Which eviction policy do you choose, and how do you set it in Redis?</summary>

**LRU** is the safe default: it evicts the item not accessed for the longest time and suits workloads where recent data is likely to be reused. **LFU** fits consistently popular keys, such as trending videos or top playlists. **FIFO** ignores usage and can evict hot items, so it is rarely used. In Redis you must choose: set `maxmemory` and a `maxmemory-policy` such as `allkeys-lru`, because the open-source default is `noeviction`, which rejects new writes once memory is full. Redis LRU and LFU are approximations that sample a few keys rather than tracking exact order. Add a **TTL** for freshness, since eviction alone never refreshes a value.

</details>

### ⚠️ Failure Modes

<details>
<summary><strong>Q15 · Staff</strong> · The homepage feed is cached with a 60-second TTL. At the moment it expires, thousands of requests arrive. What happens and how do you prevent it?</summary>

That is a **cache stampede** (thundering herd): for a brief window every request misses and hits the database, so one query becomes hundreds or thousands, which can overload the database and cascade. The most effective fix is **request coalescing** (single flight): only one request rebuilds the entry while the others wait for its result. **Probabilistic early expiration** has each reader, shortly before expiry, decide at random to refresh early, with the chance rising as expiry nears, so usually one request rebuilds it ahead of time. **Cache warming** refreshes popular keys before they expire. When many keys share one TTL, add random jitter to the TTL so they do not all expire in the same moment.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · A user changes their profile picture, but other users keep seeing the old one. Why, and how do you fix it?</summary>

Most systems write to the database first, so there is a window where the cache still holds the old value. There is no perfect solution, so choose by how fresh the data must be. **Invalidate on write**: delete the cache entry after updating the database so the next read repopulates it. **Short TTLs** let slightly stale data live briefly. For feeds, metrics and analytics you can **accept eventual consistency**. For a profile, a good example is a 10-minute TTL plus deleting the entry immediately when the user edits.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · You delete the cache key after every database write, yet a stale value still sometimes stays in the cache until its TTL. How?</summary>

It is a **stale set**, a race between a reader and a writer. A reader misses and reads the old row from the database. A writer then updates the row and deletes the key. Finally the slow reader writes the old value it already read into the cache, and it stays there. The TTL bounds how long it lasts. Facebook's memcache fixes this with **leases**: a miss hands the reader a token, a delete invalidates that token, and the cache refuses a set whose token is no longer valid. The same leases also limit stampedes, because by default the cache hands out a token for a key only once every 10 seconds and tells other readers to wait briefly and retry.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · Everyone is viewing one celebrity's profile and a single Redis node is melting even though the hit rate is high. What do you do?</summary>

That is a **hot key**: the whole cache is working correctly, but one key such as `user:taylorswift` can get millions of requests per second and overload the single node or shard that owns it. Options: **replicate the hot key** on several cache nodes and load-balance reads across them, add a **local in-process fallback cache** so Redis is not pounded, and **rate limit** abusive patterns on that key. Adding more shards does not help, because the key still lives on one node.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · What happens if your Redis cluster goes down, and how do you design for it?</summary>

Requests fall back to the database, which can be crushed by the sudden spike of misses. Add **circuit breakers** so you do not overwhelm it, and use request coalescing so many requests for one key trigger one database read. A small in-process cache can serve as a last-resort layer. When the cache comes back, or a new cache node joins, it is empty, so **prewarm** the hottest keys before sending it full traffic. Staff-level answers should focus on this kind of non-obvious failure and pick one or two relevant problems instead of listing everything.

</details>

### 🪤 Spot the Mistake

Each claim below is common in caching tutorials and interview answers, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "Redis evicts the least recently used keys by default."</summary>

Open-source Redis defaults to `noeviction`. When it reaches `maxmemory` it does not drop anything. It returns errors on commands that would add data, while reads still work. To use it as a cache, set a policy such as `allkeys-lru`. Managed services can differ: ElastiCache, for example, defaults to `volatile-lru`, which only evicts keys that have a TTL.

</details>

<details>
<summary><strong>M2</strong> · "Reading from Redis is 50x faster than reading from the database, so caching always pays off."</summary>

That compares a cache hit with a slow query. An indexed primary-key read takes roughly 1-5 ms and is often sub-millisecond on the database host, because the row is already in its buffer cache. A Redis hit still pays a network round trip of about 0.5-1 ms. The big wins come from caching expensive joins and aggregations and from taking read load off the database, not from caching cheap lookups.

</details>

<details>
<summary><strong>M3</strong> · "Write-through keeps the cache and the database perfectly consistent."</summary>

Write-through is still two writes to two systems. If one succeeds and the other fails, they disagree, and concurrent writers can reach the two stores in different orders. Write-through narrows the stale window on writes. It does not give a transaction across both stores, so you still need retries and a TTL as a backstop.

</details>

<details>
<summary><strong>M4</strong> · "On a write, update the cached value instead of deleting it, so readers never miss."</summary>

Updating is risky when writes overlap. Two writers can update the database in one order and the cache in the other, leaving the older value cached with nothing to correct it. Deleting is **idempotent**, so a repeated or reordered delete leaves the same result, and the next read reloads the current row. Facebook's memcache deletes on write for exactly this reason. Pay one extra miss to avoid a stale value that never heals.

</details>

### 📖 Sources

- Redis, [Key eviction](https://redis.io/docs/latest/develop/reference/eviction/) and the reference [redis.conf](https://raw.githubusercontent.com/redis/redis/unstable/redis.conf). The eviction policies, `maxmemory`, the `noeviction` default and the sampled, approximated LRU.
- AWS, [Caching Best Practices](https://aws.amazon.com/caching/best-practices/). Lazy caching (cache-aside) and write-through compared, TTLs on every key, deleting keys when unsure, the thundering herd, prewarming new nodes, adding randomness to TTLs, and the ElastiCache default `volatile-lru`.
- Nishtala et al. (Facebook), [Scaling Memcache at Facebook](https://www.usenix.org/system/files/conference/nsdi13/nsdi13-final170_update.pdf), NSDI 2013. Memcache as a look-aside cache, delete instead of update because deletes are idempotent, and leases that prevent stale sets and thundering herds.
- Vattani, Chierichetti and Lowenstein, [Optimal Probabilistic Cache Stampede Prevention](https://www.vldb.org/pvldb/vol8/p886-vattani.pdf), VLDB 2015. Probabilistic early expiration (XFetch) for stampede prevention.

## 📚 Related Concepts

- [Caching (deep notes)](../../CoreConcepts/Caching.md) — handwritten companion notes on caching internals.
- [Redis (deep notes)](../../CoreConcepts/Redis.md) — the in-memory store behind most external caches, including eviction and single-threaded model.
- [Consistent Hashing](../../CoreConcepts/ConsistentHashing.md) — how distributed caches spread keys across nodes and handle hot shards.
- [Redis Deep Dive](../DeepDives/Redis.md) — data structures, clustering, and cluster metadata caching in clients.
- [Scaling Reads](../Patterns/ScalingReads.md) — where caching fits in the broader read-scaling progression.
- [Numbers to Know](NumbersToKnow.md) — the latency figures (disk vs. memory) that justify caching in interviews.
- [Distributed Cache](../ProblemBreakdowns/DistributedCache.md) — building a Redis-style cache as a full system design problem.
