# 🧮 Data Structures for Big Data

> **Overview**: Some systems need to process absolutely massive amounts of data, and simple scaling by adding more machines is often insufficient — you need specialized, probabilistic data structures. This deep dive builds your arsenal of approaches (Bloom filters, Count-Min Sketch, HyperLogLog, and approximate quantiles), shows where each is commonly used, and calls out the pitfalls so you don't over-engineer. The core theme: these structures trade a little accuracy for dramatic memory savings, and knowing *when* to use them (and when not!) shows real depth.

## 📋 Table of Contents

- [🧒 Layman's Explanation](#-laymans-explanation)
- [🔬 Bloom Filter](#-bloom-filter)
- [🔬 Count-Min Sketch](#-count-min-sketch)
- [🔬 HyperLogLog](#-hyperloglog)
- [🔬 Approximate Quantiles](#-approximate-quantiles)
- [📝 Conclusion](#-conclusion)
- [🎓 Key Takeaways](#-key-takeaways)
- [📚 Related Concepts](#-related-concepts)

---

## 🧒 Layman's Explanation

Imagine an amusement park with too many visitors to write down every name. Instead, the staff keep a few cheap tricks. A shared **stamp sheet** answers "has this person been here?" with a firm no or a probable yes (**Bloom filter**). **Marble buckets** give a safe upper bound on how often someone visited (**Count-Min Sketch**). A **coin-flip streak** estimates how many different people came (**HyperLogLog**). A **tally of ride times** per wait range gives typical and worst-case waits (**approximate quantiles**). Every trick swaps a small, controlled error for a huge saving in memory.

```mermaid
flowchart LR
    A["Huge crowd<br/>(data stream)"] --> B["Stamp sheet<br/>(Bloom filter)"]
    A --> C["Marble buckets<br/>(Count-Min Sketch)"]
    A --> D["Coin-flip streak<br/>(HyperLogLog)"]
    A --> E["Wait-time tally<br/>(approximate quantiles)"]
    style A fill:#FFE4B5
    style B fill:#90EE90
    style C fill:#90EE90
    style D fill:#90EE90
    style E fill:#90EE90
```

## 🧭 Overview

Learn about data structures for processing and storing large amounts of data in System Design interviews.

Watch the author walk through the problem step-by-step

Watch the author walk through the problem step-by-step

Some systems need to process absolutely massive amounts of data. These problems disproportionately show up in system design interviews as a way to try to stress test the depth of your knowledge. For these problems, simple scaling and adding more machines may be insufficient — you'll need to lean on specialized data structures to solve the problem.

But most system design interviews don't actually require you to implement data structures on the fly and aren't focused at this low level, so why bother? Well, in many cases utilizing a specialized data structure will actually change the _shape_ of the solution and make the surrounding system fundamentally different. Understanding these differences is a super power and can help you design systems that are more efficient, scalable, and performant.

The catch is that these data structures are uncommon for a reason. Employing a bloom filter when a simple hash table would suffice is a red flag for an interviewer. So this is good knowledge to have, but don't forget to keep it simple!

In this deep dive we'll do a few things:

1. We'll build out your arsenal of potential approaches, expanding your view of available data structures.
2. We'll highlight specific scenarios where these data structures are commonly used.
3. Finally, we'll point out some common pitfalls and places where you might get tripped up or tempted to over-engineer.

Let's do it.

Each structure answers a different question about a massive, space-constrained stream — pick by the question you're asking:

```mermaid
graph TB
    Q{"What do you need<br/>to know about a<br/>huge dataset?"}
    Q -->|"Is X in the set?"| BF["Bloom Filter<br/>probabilistic membership<br/>definite 'no', probable 'yes'"]
    Q -->|"How many times<br/>has X appeared?"| CMS["Count-Min Sketch<br/>approximate counts<br/>upper bound"]
    Q -->|"How many UNIQUE<br/>items are there?"| HLL["HyperLogLog<br/>cardinality estimation"]
    Q -->|"What's the p95 /<br/>distribution?"| AQ["Approximate Quantiles<br/>bucketed histograms"]

    style Q fill:#FFF6C9
    style BF fill:#DDF3EC
    style CMS fill:#DDF3EC
    style HLL fill:#DDF3EC
    style AQ fill:#DDF3EC
```

> 💡 While occasionally useful for mid-level system design interviews, I would not recommend starting here if you're relatively new to system design. There is much higher ROI in mastering core concepts and key technologies first. A candidate who nails the implementation of Count-Min Sketch but hasn't internalized things like caching, load balancing, and partitioning is going to struggle to design a performant system architecture. Don't stress out about these details!

## 🔬 Bloom Filter

Our first data structure is probably the most well-known and a great starting point for our discussion. A bloom filter is a probabilistic data structure which is analogous to a set (refresher: sets allow you to insert elements and check their membership).

The most common implementation of a set uses a hash table. With a hash table we can insert elements in `O(1)` time and check membership in `O(1)` time. Very fast! Unfortunately, we need to have memory for each possible element in a hash table, which is infeasible for very large sets. Imagine we had trillions of items and we wanted to keep track of all their ids.

Bloom filters help us here by making a compromise. They are dramatically more memory efficient than hash tables but relax the guarantees of a set. Bloom filters can tell you:

- Whether an element is likely in a set, with some configurable probability
- When an element is definitely **not** in a set

This sounds a bit unusual, so let's take a step back to build up some intuition before explaining how it works.

### Intuition

Pretend we have a village with 1,000 people each with a very simple but unique stamp they use to mark documents. We want to keep track of who attended a meeting but we only have a single pad of paper and no pens, only stamps!

![Villager Stamps](assets/djl9zefmrjgJ.38_u-sqpockam.svg)

Because we're so nice, we want to send treats as a thank you to those who attended the meeting. But while we're generous and ok if we send a few treats to people who didn't actually attend, but we want to minimize the treats we waste on the absentees (boo them). To solve this problem we're going to have all of our villagers stamp a single piece of paper for the meeting with their stamps.

To figure out who _definitely_ didn't attend the meeting, our approach is pretty simple: we can look at the shape of each villager's stamp and see if ink covers all of the grooves of their stamp. If it is, they might have attended. If it's not, there's no way they could have stamped the paper - no treats for them!

Here's an example of what the pad may have looked like after the meeting:

![Final paper without Christina's stamp](assets/TdTUSSxxTrtZ.31vo57ds0u8o_.svg)

Let's analyze it. In this case:

- Albert's circle and plus lines are present, so he probably attended
- Bryan's circle and diagonal line are present, so he probably attended
- Christina's vertical line is present but her square **is not**, so she definitely did not attend

For Albert and Bryan, it's likely they attended the meeting, so we'll send them treats. We can conclude that Christina definitely did not attend the meeting because the upper-right square is not present, so we don't need to send her treats.

Cool! Instead of needing 1000 pads of paper for the villagers to stamp, we only needed 1 and we were able to prove that Christina didn't attend the meeting. This is the essence of a bloom filter!

Now to test this analogy a bit more, let's consider what happens if the paper looked like this:

![Saturated paper](assets/dDT0npkbkTdC.1_ls335u4xg9d.svg)

In this case we can't say anything with certainty about Christina! It's possible she attended, but it's also possible that 1 person with a lower-left square and 1 person with an upper-right square stamped the paper. Or someone with a completely solid stamp attended. We don't know.

In this case we have to send treats to everyone and we fail to save any treats - our approach fails.

We see a few things here:

1. By using overlapping stamps we can make some statements about the membership of the set (i.e. the people who failed to attend the meeting).
2. While we can sometimes prove that an element is _not_ in the set, we can never prove it _is_ in the set. There's always a chance stamps from others overlap with the one we're testing.
3. We want our "stamps" to be both unique and limited. A stamp which is a solid square breaks our approach!

### How it Works

This is the basic idea behind a bloom filter! Instead of stamps, we can use hash functions.

For each element we insert, we'll hash its value `k` times, using `k` different hash functions.

![Villager Hashes](assets/CjvfGaS_-L-R.3mfxhv8n1ef5c.svg)

If we set the bit to 1 at each of these positions, we get a [bitmask](https://en.wikipedia.org/wiki/Mask_(computing)). And it kind of looks like our stamps!

![Villager Hashes](assets/vOVAdyaSNqCm.3whkvtboitsf9.svg)

By only setting a single bit for each bit vector, we avoid the "solid stamp" problem above, and by having many hash functions we maximize the uniqueness of each member and minimize the chance of overlap.

Now we can "stamp" our bloom filter with the bitmask by using a bitwise `OR` operation (or basically setting the bits to 1).

Our bloom filter starts empty, like this:

![Bloom Filter with 0 Elements](assets/t7_zk88hsYN1.3qp3z_6p9zqu3.svg)

Then when Albert is added, we take the bits from his hashes and set the bits in our bloom filter:

![Bloom Filter with 1 Element](assets/XSQjWYS2YPTU.2k1p_1zckyu_g.svg)

And finally when Bryan is added, we take the bits from his hashes and set the bits in our bloom filter:

![Bloom Filter with 2 Elements](assets/3gS2L_6ML4LJ.0j5gz-gxhvs5d.svg)

To check if an element is in the set, we again hash it `k` times and check if all the bits are set. If any of them are not, we know for certain the element is not in the set. If all of them are set, we say the element is in the set with a certain probability.

Since the first bit of the Hash 1 and the second bit of the Hash 2 are set, we know that Albert _might_ be in the set. Since the second bit of Hash 1 is not set, we know that Christina is _definitely not_ in the set.

As more bits are set, our bloom filter becomes less useful and less certain. If we set every single bit, we can't make any statements about the presence of any elements - just like the saturated stamp pad.

In practice, a bloom filter needs to be sized correctly by carefully choosing `m` and `k` above. We can always add more bits, but doing so increases the size of the bloom filter — and saving space is the entire reason we're using it in the first place!

The math for choosing `m` and `k` is pretty simple, but I'll spare you the details. You can read more on [the Wikipedia page](https://en.wikipedia.org/wiki/Bloom_filter#Probability_of_false_positives).

> One important thing to realize is that the required size of a bloom filter is probably larger than you'd think. If we want to store 1B 4-byte elements with a 1% false positive rate (that being: the bloom filter tells us an element is present when it isn't), we need a bloom filter which is approximately 1GB in size! For a well-optimized hash table, we'd likely need around 5GB. This is a large savings (80%) but you shouldn't expect that your Bloom filter is going to be several orders of magnitude smaller than a hash table. It's not a small data structure!

### Use-Cases and Pitfalls

The use-cases for a bloom filter meet three conditions:

1. You need to be querying for membership in a set.
2. You need to be space constrained (otherwise just use a hash table!).
3. You need to be able to tolerate a false positive rate.

In practice, while (1) is common, (2) is rarer for many systems as a hard constraint, and (3) is difficult to design around. The most common use-cases in an interview setting we see overlap with caching.

Another thing to note is that standard bloom filters do **not** support removing elements. The "stamp" is permanent! As a result, they're not great for sets where items are updated or removed commonly.

#### Web Crawling

With [web crawling](https://www.hellointerview.com/learn/system-design/problem-breakdowns/web-crawler), we're traversing a gigantic graph of web pages. We want to make sure we're not wasting work crawling the same page over and over, but don't want to waste excessive memory storing all the pages we've already seen.

URLs can be large and the set of all crawled URLs can be massive, so storing all of the visited URLs in a hash table can be cumbersome. Additionally, missing a page may be acceptable for our crawler, we can tolerate some false positives. This is a great use-case for a bloom filter.

Instead of keeping a hash table of all the visited URLs, we can have a centralized bloom filter. This will allow us to make a statement like "we've probably seen this URL before" without having to store the full URL itself.

#### Cache Optimizations

With most caches, we're storing the result of an expensive calculation in a cache, using a distributed cache like Redis or Memcached. A common pattern is to first check the cache to see if it has the result we're looking for and, if it doesn't, we can fire off the expensive calculation, store the result in the cache, and then return it to the user.

![Cache Miss with a Cache Guarding Expensive Operation](assets/hUXWHXZyTZmG.3cbgc_5ht-4dj.svg)

Most caches are very fast (single digit millisecond latency), but even so we're adding a small amount of time to _all_ requests to check the cache. This dramatically speeds up cache hits and saves our expensive operation from being run needlessly, but adds even more latency to cache misses. If the time to hit the cache is `C` milliseconds, and the time for the expensive operation is `E` milliseconds, cache misses take `C+E` milliseconds.

Can we improve this? Behold our trusty bloom filter. When we get a request we can check our bloom filter. If the item is definitely not in the cache, we can skip straight to running our expensive operation directly. If it's possible it's in the cache, we fall back to the previous behavior of checking the cache first.

```mermaid
graph LR
    R["Request"] --> BF{"Bloom filter:<br/>possibly cached?"}
    BF -->|"definitely NOT"| E["Run expensive<br/>operation directly<br/>skip cache check"]
    BF -->|"probably yes"| C[("Check cache")]
    C -->|"hit"| Ret["Return result"]
    C -->|"miss"| E
    E --> Store["Store result<br/>in cache"] --> Ret

    style BF fill:#FFF6C9
    style C fill:#EAF5FD
    style E fill:#FCE5EA
    style Ret fill:#DDF3EC
    style Store fill:#EAF5FD
```

> Two things should be noted here. First: most caches support an eviction policy like a Time to Live ( TTL ). Our bloom filter explicitly does not support removal of items so will become less accurate over time. Secondly: most caches have multiple clients/writers. If we're using a bloom filter to shortcut cache checks, we may be missing out on potential cache hits where other clients have already written the result to the cache. Tradeoffs!

## 🔬 Count-Min Sketch

Bloom filters tell us about whether an item exists in a set of items, but many more use-cases require more than just presence or absence. We want counts!

Enter count-min sketch. This funny sounding data structure is a natural extension of bloom filters which allows us to estimate the number of times an item has appeared in a stream of data — or, more accurately, allows us to put an upper bound on the number of times and item has appeared in a stream of data.

### Intuition

With a bloom filter we used a hash function to create a unique signature for an item. Then we flipped all the bits to 1 which were set in that signature. This allowed us to see whether a given signature had been seen before. What if instead of setting a bit to 1, we _incremented_ a counter.

Let's play this out with our meeting example as before. Instead of trying to figure out who had come to the meeting, we want to figure out how many times a given person has attended multiple meetings.

To do this we'll dig some numbered holes. Each villager will be assigned a set of holes and, when they attend a meeting, will drop 1 marble in each. Let's pretend these are the hole assignments.

![Hole Assignments](assets/ke-7ifZ9RpoT.1qd5qpc0l7pkm.svg)

Let's work this through for a few attendances to get the picture.

After Albert attends his first meeting, he drops 1 marble into holes 2 and 4.

![Albert's First Meeting](assets/pDeko14jzSgy.2-smy3adg0iak.svg)

After Albert attends his second meeting, he does the same thing.

![Albert's Second Meeting](assets/UzTQR8dQH7Ny.0qv9x6ok7u2v-.svg)

After Bryan attends his first meeting, he drops marbles into holes 2 and 3.

![Albert's Second Meeting](assets/CIY_oJbOswUa.0k2zodza82tvi.svg)

Now, let's try to figure out how many meetings Albert, Bryan, and Christina have attended. To do this, we can look at the _minimum_ of the number of marbles in each hole assigned to a given user.

- Albert was assigned holes 2 and 4 where the marble counts are 3 and 2 respectively. We can interpret this to mean that Albert must have attended no more than 2 meetings. If he had attended more, hole 4 would have had more marbles!
- Bryan was assigned holes 2 and 3 where the counts are 3 and 1 respectively. This means Bryan must have attended no more than 1 meeting. If he had attended more, hole 3 would have had more marbles!
- Lastly Christina was assigned holes 1 and 3 where the counts were 0 and 1 respectively. We know for certain Christina did not attend any meetings, as her attendance has to be <= 0.

I hope that's clear. By taking the minimum of the counts associated with the positions assigned to each user, we can put an upper bound on the number of times that user has been incremented in our count-min sketch.

Now, just to finish off this intuition, let's imagine we only had 1 hole for all of our people. Albert drops 2 marbles into the hole and Bryan drops 1. The best we can say in this instance is that all of Albert, Bryan, and Christina attended <= 3 meetings — that doesn't tell us much!

![1 Hole is Useless](assets/97JKUZmprktt.1hd7rprot0m2x.svg)

Similarly assume we had N holes for N users. In this case we can actually just count the attendance for each. If Albert has his own hole, Bryan has his own, and Christina has her own - we know the exact number. But we used as much space as just counting for each user, which is useless!

Count-min sketch allows us to make statements where the number of counts is significantly less than the number of unique IDs we want to count. It helps us to save space!

### How It Works

In Count-Min Sketch, the "sketch" is the holes and "count-min" is the way that we can arrive at an upper bound on the number of times an item has been counted. Instead of holes, we'll use a 2d array of counters. And instead of keeping a list of assignments, we'll use an array of hash functions.

Let's use the same hashes as before for our villagers:

Now, after Albert has attended 2 meetings and Bryan has attended 1 our sketch looks like this:

![Sketch after 3 attendances](assets/09H8zT1Jwoa9.1yt31jt7-1knp.svg)

The math works pretty much the same way. To find an upper bound on the number of times Albert has been incremented in the sketch, we grab the values of every counter where Albert has a positive bit in the hash. In this case, we see 3 and 2. We then take the minimum of these two numbers to establish our upper bound!

Just like with a bloom filter, the number of hashes we use and the width of those hashes control the space-accuracy tradeoff.

- Width w: Controls collision probability. More width = fewer collisions = better accuracy
- Depth d: Controls confidence in the estimate. More depth = higher confidence

The error in the count-min sketch has mathematically-defined bounds which are a function of the width and depth.

The key tradeoff is that we get approximate counts using bounded space, versus exact counts that would require space proportional to the number of unique items.

![A count-min sketch of a stream of items: each estimate is the lowest of the item's counters, and with few columns every estimate comes out above the true count.](../../../content/visuals/sandbox-count-min-big-data.svg)

### Use-Cases and Pitfalls

Count-min sketch can work great when you have a huge volume of data and not enough storage to count every item. It's a great way to get a quick and dirty count of your data. Three properties need to be in place for it to be a good fit:

1. You need to be querying for counts.
2. We need to have _known_ items — our sketch does not tell us which items are present after we hash them.
3. You need to be space constrained (otherwise just use a hash table!).
4. You need to be able to tolerate an approximation (specifically, an upper-bound).

In your interview, don't forget that count-min sketch still requires a non-trivial amount of memory even though we're saving some!

If you encounter a problem where you need to count a very large number of items, there's a good chance you can use count-min sketch to help. But the caveat is that you'll likely need to bend your requirements to make it work! Let's talk about a couple examples.

#### Top K

One example of this is if we want to keep a sorted list of the top K YouTube videos. Since there are billions of YouTube videos and billions of daily views, this can involve a ton of data.

To get to a strong approximate solution, we can use count-min sketch.

1. We'll set up a sorted list of the top K videos.
2. When each view comes in for a `videoId`, we can increment that count in our count-min sketch.
3. After incrementing, we can check the count for this video ID. If this video is present in our sorted list (or larger than the smallest video in our sorted list), we can add/update it to our sorted list.

This approach gives us a good approximation of the top K videos and requires a significantly smaller amount of space than a full hash table!

#### Caching

Another use-case is in caching. Caches often want to know which items are most popular. The "Least Frequently Used" (LFU) cache eviction policy is common for removing items from the cache that aren't being used frequently (and thus unlikely to be used soon).

If we want to keep track of the most popular items in our cache, we can use a count-min sketch to count the number of hits each item gets. When our counts update, we can update a sorted list or heap to keep track of the most popular items. Items not on this list are candidates for eviction.

> One common pitfall for count-min sketch is when other parts of the system depend on the counts. Saving some bytes may not be as important when all parts of the system benefit from precision. In Redis' instance, they don't use count-min sketch! They actually keep a pseudo-counter in 16 bits alongside each key that incorporates both recency information and frequency information. This makes it easier to implement both LRU and LFU eviction policies!

## 🔬 HyperLogLog

Where count-min sketch is great for counting raw values, frequently we want to know the number of unique items in a dataset. For example, knowing how many users visited a page is one of the most common use-cases for product analytics.

HyperLogLog (HLL) is a probabilistic data structure designed to solve this problem: counting unique elements in a dataset (known as cardinality estimation). While this might sound simple, traditional approaches like using a HashSet become impractical when dealing with billions of items, as the memory requirements grow linearly with the number of unique elements.

![HyperLogLog](assets/YfxE5u-PcMta.0e50lusx66w0o.svg)

### Intuition

Let's develop an intuition for how HyperLogLog works through a thought experiment. Imagine you're flipping coins and counting how many flips it takes to get heads. If you do this many times, you'll notice something interesting about the longest streak of tails you encounter.

If you've only flipped the coin 4 times:

- Getting 1 tail before heads is common
- Getting 2 tails is less common
- Getting 3 tails would be quite rare (12.5% chance)

But if you've flipped it 1000 times:

- Seeing a streak of 8 or 9 tails becomes quite likely
- The longest streak you've seen gives us a rough idea of how many flips you've done

This is the key insight behind HyperLogLog. When we look at the binary representation of numbers:

- A number starting with 1 occurs 50% of the time
- Starting with 01 occurs 25% of the time
- Starting with 001 occurs 12.5% of the time
- And so on...

By looking at the longest streak of zeros in a set of hashed values, we can estimate how many unique values we've seen!

### How it Works

The actual implementation is more sophisticated than just counting zeros. Because we don't want our estimates to get thrown off by a single accidentally rare hash, we're going to build some redundancy into our estimates by using multiple buckets.

Each incoming element is hashed to get a uniform binary string. The first `b` bits of the hash are used as a bucket index, and the remaining bits are used for the counting process. Using 2^b buckets helps improve (reduce variance) our estimates.

For each bucket, we maintain a register that stores the maximum number of leading zeros (plus one) seen in that bucket. We're basically partitioning the space of possible hashes.

When a new element arrives, we only update if we see more leading zeros than what's currently stored in the register.

The resulting estimate is the harmonic mean of the registers, with some corrections for large and small ranges where it's easier to know the true values.

![HyperLogLog Visualized](assets/SsR3Nq03PL0m.3ssg5ra2vp9p4.svg)

> The accuracy vs. memory tradeoff in HyperLogLog is remarkably efficient: 1.5KB of memory → ~2% error for billions of items 3KB of memory → ~1.6% error 6KB of memory → ~1.2% error
> The error rate scales with 1/√m where m is the number of registers.

### Use-Cases and Pitfalls

HyperLogLog is perfect when you need to:

1. Count unique items in a very large dataset
2. Have limited memory available
3. Can tolerate small estimation errors

There are dozens of implementations, but both Redis and PostgresSQL support HyperLogLog out of the box.

The main pitfalls to watch for:

1. Don't use HLL if you require exact counts — it won't provide that answer.
2. If you expect a small number of unique items, HLL will add overhead with no benefit. Use a hash set!

#### Analytics and Metrics Systems

Modern analytics systems frequently use HyperLogLog for metrics like:

- Daily/Monthly Active Users (DAU/MAU)
- Unique visitors per page
- Distinct search terms
- Unique IP addresses

By using HyperLogLog we can get a great approximation of these values without requiring a lot of memory. Either (a) we can keep pre-calculations which are updated in a streaming fashion as new data arrives, or (b) we can scan the data and use HyperLogLog to efficiently estimate the cardinality.

#### Security

A powerful signal to many security systems is the _entropy_ of the inputs. As one example, consider an anti-scraping system. We need to find IP addresses which are scraping our site and stealing user data. We could clearly look at the IP addresses which are making the most requests and block them, but what if those are just large corporate proxies with many users? We could have a lot of collateral damage!

HyperLogLog might provide some better signals here. If we expect real users to re-visit some popular pages on the site but scrapers to only focus on net-new pages, we can look at the number of distinct URLs by IP address to find them.

HyperLogLog can help us to estimate the proportion of requests which are being made to unique URLs without requiring a gigantic hash table of all the URLs this IP has visited.

#### Cache Sizing and Analysis

When designing caching systems, understanding your working set size is crucial:

- How many unique keys are accessed?
- What's the turnover rate of unique items?
- Should we partition the cache?

HLL helps answer these questions without excessive memory overhead.

## 🔬 Approximate Quantiles

When you need to understand the distribution of your data, knowing percentiles and quantiles becomes critical. Questions like "What's the 95th percentile response time?" are common in system design interviews. But calculating exact quantiles requires storing and sorting all values, which becomes impossible with massive datasets.

Histogram-based approaches solve this by grouping values into ranges and maintaining counts for each bucket. This lets us approximate quantiles with bounded memory usage, regardless of how much data flows through our system.

### Intuition

Imagine you're running a website and want to track response times to understand user experience. Instead of storing every single response time (which could be millions per day), you create buckets:

- Bucket 1: 0-10ms (count: 1,000)
- Bucket 2: 10-50ms (count: 8,000)
- Bucket 3: 50-100ms (count: 800)
- Bucket 4: 100-500ms (count: 180)
- Bucket 5: 500ms+ (count: 20)

With 10,000 total requests, you can now see that:

- 98% of requests are under 100ms (9,800 out of 10,000)
- The 95th percentile is somewhere between 100-500ms
- The median (50th percentile) falls in the 10-50ms bucket

This gives you meaningful insights about your system's performance without storing every individual measurement.

### How it Works

The basic algorithm maintains an array of counters, where each counter represents a range of values. When a new value arrives:

1. Determine which bucket it belongs to based on the value
2. Increment the counter for that bucket
3. To estimate a quantile, sum counters until you reach the desired percentage

![Bucket Algorithm Visualization](assets/eJ7G0UVZwKQW.3_r-bu547hg1k.svg)

> Some systems will store cumulative counts for each bucket (e.g. for Bucket 2, we'd count all requests under 50ms, not just the 10-50ms bucket). This means more writes (the worst case is to frequently have values in the largest bucket, requiring writes to every bucket), but makes querying easier. Now we don't have to sum on the reads!

There are several variations of bucket algorithms:

#### Fixed-Width Buckets

The simplest approach uses equal-width ranges (e.g., 0-10, 10-20, 20-30). This works well when you know the expected range of values and they're relatively uniformly distributed.

#### Exponential Buckets

For data with wide ranges or power-law distributions (common in latency measurements), exponential buckets work better. Each bucket covers a range that's a multiple of the previous one (e.g., 1-2ms, 2-4ms, 4-8ms, 8-16ms).

#### Dynamic Histograms

More sophisticated approaches can adjust bucket boundaries based on the incoming data distribution, providing better accuracy for unknown or changing data patterns. Of course, this means we need to rebalance and recalculate the buckets periodically which adds a lot of complexity which is usually not worth it.

> Bucket algorithms trade accuracy for memory efficiency. The error in quantile estimates is bounded by the bucket width - if your bucket covers 10ms, your 95th percentile estimate could be off by up to 10ms.

### Use-Cases and Pitfalls

Bucket algorithms shine when you need to:

1. Track percentiles or quantiles over large datasets
2. Have bounded memory requirements
3. Can tolerate approximation errors
4. Need real-time streaming analysis

Common pitfalls include:

- Choosing bucket boundaries poorly for your data distribution
- Not accounting for data that falls outside expected ranges
- Forgetting that accuracy decreases at the extremes (very high/low percentiles)

#### Performance Monitoring

Modern observability systems heavily rely on bucket algorithms:

- Application Performance Monitoring (APM) tools track response time percentiles
- Infrastructure monitoring tracks CPU, memory, and disk usage distributions
- Database systems track query execution time percentiles

Popular tools like [Prometheus](https://prometheus.io/) use histogram metrics that are essentially bucket algorithms, allowing you to calculate percentiles across distributed systems without centralized storage.

#### Service Level Objectives (SLOs)

When defining SLOs like "99% of requests should complete within 100ms", bucket algorithms let you monitor compliance efficiently:

```
p99_latency = calculate_percentile(histogram_buckets, 0.99)
slo_compliance = (p99_latency < 100) ? "PASS" : "FAIL"
```

#### A/B Testing and Analytics

User behavior analytics often need to understand distributions:

- Session duration percentiles
- Revenue per user distributions
- Feature usage patterns

Bucket algorithms allow real-time analysis of these metrics without storing individual user events.

#### Load Balancing and Auto-scaling

Auto-scaling decisions often depend on percentile-based metrics:

- Scale up when 95th percentile CPU usage exceeds threshold
- Route traffic based on response time distributions
- Detect anomalies when percentiles shift dramatically

> Be careful about bucket selection! If you're tracking response times and create buckets like [0-1s, 1s-10s, 10s+], you'll lose a lot of precision in the common case where most responses are under 100ms. Consider logarithmic or exponential bucket spacing for better accuracy across the full range.

## 📝 Conclusion

If you need to count items, check membership, or estimate cardinality/quantiles and can tolerate some error, these data structures will dramatically increase the scalability of your design. Knowing when to use them (and when not!) is a great way to show off depth in system design interviews.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **Trade accuracy for memory.** Every structure here relaxes a guarantee — probable membership, upper-bound counts, estimated cardinality, bucketed percentiles — to fit billions of items in a fraction of the space a hash table would need.
- **Match the structure to the question:** membership → **Bloom filter**, item counts → **Count-Min Sketch**, unique/distinct counts → **HyperLogLog**, percentiles/quantiles → **bucketed histograms**.
- **Bloom filters give firm "no", probable "yes"** and don't support removal — great for web-crawler dedup and cache-miss shortcuts, but they drift out of sync with TTL-based, multi-writer caches.
- **They're not as small as you'd think.** A Bloom filter for 1B elements at 1% false-positive rate is ~1GB (vs ~5GB for a hash table) — a real 80% saving, but still a big structure; Count-Min Sketch and HLL also require non-trivial memory.
- **Don't over-engineer.** Reaching for a Bloom filter or sketch where a simple hash table would do is a red flag to interviewers — these structures earn their place only under genuine space constraints with tolerable error.
- **They're already in your tools:** Redis and PostgreSQL support HyperLogLog out of the box; Prometheus histograms are bucket algorithms; and Redis notably skips Count-Min Sketch in favor of a per-key recency+frequency counter for LRU/LFU eviction.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What is a probabilistic data structure, and why would a system use one?</summary>

It answers a question about a huge dataset **approximately**, using far less memory than an exact structure. You accept a small, known error in exchange. Pick it by the question you are asking:

- "Is X in the set?" → **Bloom filter**.
- "How often has X appeared?" → **Count-Min Sketch**.
- "How many distinct items?" → **HyperLogLog**.
- "What is the p95?" → **bucketed histogram**.

For example, an exact set of a billion user IDs needs gigabytes, while a Redis HyperLogLog counts them in at most 12 KB with about 0.81% standard error.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · How does a Bloom filter work, and what can it never tell you?</summary>

It is a bit array plus `k` hash functions. To insert, set the `k` bits the element hashes to. To check, test those `k` bits: one unset bit proves the element is **definitely not** in the set, and all set means it is **probably** in it. It can never prove membership, because other elements' bits may overlap with the ones you check. It also cannot remove elements in its standard form.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What does a Count-Min Sketch estimate, and why is the answer an upper bound?</summary>

It estimates how many times an item appeared in a stream. Each item hashes to one counter per row, and you take the **minimum** of those counters. Other items can share a counter and inflate it, so the minimum can overestimate but never underestimate. It also cannot list which items it has seen, so you must already know what to ask about.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · You need daily unique visitors for every page on a huge site. What do you use and why?</summary>

Use **HyperLogLog**, which does cardinality estimation. It hashes each visitor ID and records, in each of many buckets, the longest run of leading zeros seen. Long runs are rare, so they reveal roughly how many distinct values have passed. A hash set would grow linearly with the number of unique visitors, while HLL needs only kilobytes, for example about 1.5KB for roughly 2% error. Redis and PostgreSQL support it natively. The trade-off is that the count is approximate.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · What does "p95 latency is 200 ms" mean, and why is it hard to compute exactly on a busy service?</summary>

95% of requests finished in 200 ms or less, and 5% took longer. Teams watch it because an average hides the slow tail that users notice. An exact percentile needs every value kept and sorted, which is impossible at millions of requests per minute. So production systems **estimate** percentiles in fixed memory and accept a small, bounded error.

</details>

### 🔍 Bloom Filters

<details>
<summary><strong>Q6 · Mid</strong> · When is a Bloom filter the right choice over a plain hash set?</summary>

Only when all three conditions hold: you need set membership queries, you are genuinely **space constrained**, and you can **tolerate false positives**. If memory is not a hard limit, use a hash table. Reaching for a Bloom filter where a hash table would do is a red flag to interviewers.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · How much memory does a Bloom filter need for 1 billion 4-byte elements at a 1% false positive rate?</summary>

About **1.2GB**, so roughly a gigabyte. At 1% a well-sized filter needs about 9.6 bits per element, whatever the element's size. A well-optimized hash table would need around 5GB for the same data. That is a large saving, but not orders of magnitude, so the filter is not a small structure. If you insert more elements than you sized it for, the false positive rate climbs.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · How would you use a Bloom filter to speed up a cache in front of an expensive operation, and what can go wrong?</summary>

Check the filter first. If the item is definitely not cached, skip the cache lookup and run the expensive operation directly, which saves the cache round trip on misses. If it might be cached, check the cache as usual. Two issues: caches evict by TTL but the filter cannot remove items, so it grows less accurate over time. And with several writers, the filter can miss hits that other clients already cached.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Why does an LSM-tree database such as Cassandra keep a Bloom filter for every SSTable?</summary>

A read for one key might otherwise have to search every SSTable on disk. The Bloom filter says "definitely not here" for most files without touching the disk, so the read only opens the few SSTables that might hold the key. A false positive costs one wasted disk lookup, never a wrong answer, so the error is harmless. Bigtable, HBase and Cassandra all use Bloom filters this way.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Why is a Bloom filter acceptable for web crawler deduplication?</summary>

The crawler needs "have we probably seen this URL?" over a huge set of URLs, and storing every URL in a hash table is expensive. A false positive only means the crawler skips a page it has not actually visited, which is usually acceptable for a crawler. A false negative never happens, so a URL that was seen is not crawled again.

</details>

<details>
<summary><strong>Q11 · Staff</strong> · Your set has frequent deletions or expirations. Does a Bloom filter still fit?</summary>

A standard one fits poorly. It cannot remove elements, because clearing a bit could erase another element's bit and create a false negative, so bits only accumulate. Options:

- A **counting Bloom filter** replaces each bit with a small counter you decrement on delete. It uses 3 to 4 times the space.
- A **cuckoo filter** supports deletion with better locality.
- Or rebuild the filter periodically, or use an exact structure if memory allows.

</details>

### 🔢 Count-Min Sketch

<details>
<summary><strong>Q12 · Senior</strong> · Design a top-K most viewed videos feature with billions of daily views.</summary>

Keep a Count-Min Sketch and a sorted list of the top K videos. On each view of a `videoId`, increment the sketch, then read its estimated count. If the video is already in the list, or beats the smallest entry, add or update it. This gives a good approximation in far less space than a full hash table. The cost is that counts are upper bounds, so rankings near the cutoff can be slightly off.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · What do the width and depth of a Count-Min Sketch control?</summary>

**Width** controls collision probability, so more width means fewer collisions and better accuracy. **Depth** controls confidence in the estimate, so more depth means higher confidence. Formally, the overestimate stays within ε times the total stream size with probability 1 − δ, where width grows with 1/ε and depth with ln(1/δ). Because the error is relative to the whole stream, heavy hitters are counted well and rare items poorly, which is why sketches suit top-K.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · Why does Redis not use a Count-Min Sketch for LFU eviction, and what does that teach you?</summary>

Redis already stores a small metadata field in every key's header, so it keeps the counter there: in LFU mode an 8-bit logarithmic frequency counter plus a 16-bit access time in minutes, which together carry frequency and recency. That costs no extra memory, needs no extra hashing, and lets counts decay over time, which a Count-Min Sketch cannot easily do. The lesson: a sketch pays off only when you would otherwise need a separate per-item table, and it is a poor fit when other parts of the system depend on precise counts.

</details>

### 👥 HyperLogLog and Quantiles

<details>
<summary><strong>Q15 · Senior</strong> · When should you not use HyperLogLog?</summary>

When you need exact counts, because it cannot give them. Also when you expect only a small number of unique items, where HLL adds overhead with no benefit and a hash set is simpler. Accuracy improves with more registers: the standard error is about `1.04/√m` for `m` registers.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · How could you detect scrapers hiding behind a large corporate proxy IP?</summary>

Request volume alone would block legitimate proxies with many users. Instead look at the share of distinct URLs per IP: real users revisit popular pages, scrapers tend to visit net-new pages. HyperLogLog estimates distinct URLs per IP without a huge hash table of every URL each IP visited. It is a signal, not proof, so combine it with other checks.

</details>

<details>
<summary><strong>Q17 · Senior</strong> · How do you track p95 latency across millions of requests without storing every value?</summary>

Use a **histogram of buckets**. Increment the counter for each value's range, then sum counters until you reach the target percentage. Error is bounded by bucket width. Choose **exponential** buckets for latency, since most responses are fast and coarse buckets would hide the common case. Accuracy drops at the extremes, and Prometheus histograms work this way.

</details>

<details>
<summary><strong>Q18 · Senior</strong> · Each of 20 servers reports its own p95. How do you get the p95 for the whole service?</summary>

You cannot average the 20 values: percentiles do not combine that way, and a busy server's tail would count the same as an idle one's. Have every server record a **histogram with the same bucket boundaries**, add the bucket counts across servers, then compute p95 from the combined histogram. Prometheus histograms are built for this, while Prometheus summaries, which compute quantiles on each server, cannot be aggregated.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · You count unique visitors per page on 50 servers and need global daily and weekly uniques. How do you combine them?</summary>

Keep a **HyperLogLog** per page on each server and ship the sketches, not the counts, to an aggregator. HLLs are **mergeable**: taking the register-wise maximum of two sketches gives the sketch of the union, so the merged result is as accurate as one HLL that saw every event (Redis does this with `PFMERGE`). For weekly uniques, merge the seven daily sketches. You cannot add daily unique counts, because the same visitor would be counted on every day they return. The trade-off is that you must store sketches per page per day to answer new time ranges later.

</details>

### 🪤 Spot the Mistake

Each claim below is a common shortcut in explanations of these structures, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "A Bloom filter can give false negatives as well as false positives."</summary>

A standard Bloom filter never gives a false negative. Inserting an element sets all its bits, and bits are never cleared, so a later check always finds them. False negatives appear only if you add deletion by clearing bits, which is exactly why the standard filter forbids it.

</details>

<details>
<summary><strong>M2</strong> · "A Bloom filter is orders of magnitude smaller than a hash table."</summary>

It depends on what you store. The filter needs about 9.6 bits per element at a 1% false positive rate, whatever the element's size. For a billion 4-byte IDs that is about 1.2GB against roughly 5GB for a hash table, a several-fold saving, not a thousand-fold one. The saving only grows large when the elements themselves are large, such as long URLs.

</details>

<details>
<summary><strong>M3</strong> · "Redis tracks LFU with a 16-bit pseudo-counter per key."</summary>

Redis reuses the 24-bit LRU field in each object. In LFU mode it splits it into a 16-bit access time, kept in minutes so the counter can decay, and an **8-bit** logarithmic counter, a Morris counter that runs from 0 to 255.

</details>

<details>
<summary><strong>M4</strong> · "HyperLogLog gets less accurate as the number of distinct items grows."</summary>

Its standard error is relative and depends on the number of registers, about `1.04/√m`, not on the cardinality. The same 1.5KB sketch gives about 2% error whether it has seen a million items or more than a billion. Small cardinalities need extra corrections, which implementations apply.

</details>

<details>
<summary><strong>M5</strong> · "To get the fleet-wide p99, average each server's p99."</summary>

Percentiles do not average. One overloaded server can hold most of the slow requests, and averaging would hide them. Merge the underlying histograms, which must share bucket boundaries, and compute the percentile from the merged counts.

</details>

### 📖 Sources

- Wikipedia, [Bloom filter](https://en.wikipedia.org/wiki/Bloom_filter). Covers no false negatives, about 9.6 bits per element at 1%, counting and cuckoo filters for deletion, and Bloom filters in Bigtable, HBase and Cassandra.
- Wikipedia, [Count-min sketch](https://en.wikipedia.org/wiki/Count%E2%80%93min_sketch). Covers the width and depth formulas, the εN error bound, and why the estimate never undercounts.
- Philippe Flajolet et al., [HyperLogLog: the analysis of a near-optimal cardinality estimation algorithm](https://algo.inria.fr/flajolet/Publications/FlFuGaMe07.pdf). The original paper: standard error of about 1.04/√m, and 2% error for cardinalities beyond 10^9 in 1.5 KB.
- Redis, [HyperLogLog](https://redis.io/docs/latest/develop/data-types/probabilistic/hyperloglogs/), [Key eviction](https://redis.io/docs/latest/develop/reference/eviction/) and the [evict.c source](https://raw.githubusercontent.com/redis/redis/unstable/src/evict.c). Covers the 12 KB and 0.81% Redis HLL, `PFMERGE`, the Morris counter behind LFU eviction, and its 16-bit plus 8-bit layout.
- Prometheus, [Histograms and summaries](https://prometheus.io/docs/practices/histograms/). Covers bucketed histograms, why summaries' quantiles cannot be aggregated, and quantile estimation error.

## 📚 Related Concepts

- [Caching](../../CoreConcepts/Caching.md) — the most common interview home for Bloom filters (cache-miss shortcuts) and Count-Min Sketch (LFU popularity tracking).
- [Redis](Redis.md) — supports HyperLogLog natively and uses a custom recency/frequency counter instead of Count-Min Sketch for eviction.
- [Data Indexing](../../CoreConcepts/DataIndexing.md) — how databases avoid full scans, the classic exact-lookup counterpart to these probabilistic structures.
- [Web Crawler](../ProblemBreakdowns/WebCrawler.md) — uses a centralized Bloom filter to avoid re-crawling seen URLs.
- [YouTube Top K](../ProblemBreakdowns/YoutubeTopK.md) — Count-Min Sketch for approximate top-K video views at massive scale.
- [Metrics Monitoring](../ProblemBreakdowns/MetricsMonitoring.md) — bucketed histograms / approximate quantiles for latency percentiles and SLOs.
