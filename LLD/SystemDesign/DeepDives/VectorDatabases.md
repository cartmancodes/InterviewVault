# 🧭 Vector Databases

> **Overview**: Vector databases power *similarity search* — finding things that are similar to other things, fast — which underpins semantic search, recommendations, and RAG. They store **embeddings** (arrays of numbers where similar items land close together) and use **approximate nearest neighbor (ANN)** indexes like HNSW to trade a little recall for a lot of speed. This deep dive covers what they are, how the indexing works under the hood, and — most usefully for interviews — when to reach for a dedicated vector DB versus a simple extension to a database you already run.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [What's a Vector Anyway?](#whats-a-vector-anyway)
- [Similarity Metrics](#similarity-metrics)
- [The Nearest Neighbor Problem](#the-nearest-neighbor-problem)
- [How Vector Databases Work](#how-vector-databases-work)
- [Vector Database Options](#vector-database-options)
- [Using Vector Databases in Your Interview](#using-vector-databases-in-your-interview)
- [Gotchas and Limitations](#gotchas-and-limitations)
- [Summary](#summary)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

Learn how vector databases power similarity search, recommendations, and AI applications in system design.

If you've been paying attention to anything in tech over the past few years, you've noticed "embeddings" everywhere. Search engines that actually understand what you mean. Recommendation systems that surface eerily relevant content. Chatbots that can retrieve information from massive document collections. All of these rely on the same underlying primitive: finding things that are _similar_ to other things, fast.

This isn't actually a new concept. Vector databases and their related techniques have been around for a long time in recommendation systems. But the power of vector databases has been amplified by the rise of new machine learning techniques and it unlocks a cool new set of infra applications.

Traditional databases are great at exact lookups. Give me the user with ID 12345. Find all orders placed on January 1st. But ask a traditional database "find me documents similar to this one" and you're in trouble. That's where vector databases come in.

This deep dive will cover what vector databases are, how they work under the hood, and most importantly, how to use them effectively in a system design interview. We'll go deep on the indexing algorithms that make similarity search fast, but we'll also be practical about when you actually need a dedicated vector database versus when a simple extension to your existing database will do the job.

> If the detail here is frightening to you, skip to the applications section at the end and work backwards. Most system design interviews won't cover vector databases. Those that do often don't care that you know the internals of vector databases as much as they care about you knowing how and where to use them.

## 🧒 Layman's Explanation

Imagine a gigantic library where the librarian doesn't shelve books alphabetically. She places each book on a floor-map by what it is about, so cookbooks cluster in one corner and a book on diapers lands next to one on baby bottles. A book's spot on the map is its list of coordinates (its **vector** or **embedding**). When someone asks for "books like this one," walking to every book and measuring the distance works but is far too slow (**exact search**). So the library hangs signposts overhead, express lanes that carry you across the floor to the right neighborhood in a few hops (**HNSW**). Then you look around locally. You might miss a book that was barely closer, but you find nearly all of them far faster (**approximate nearest neighbor** search).

```mermaid
flowchart LR
  A["Book placed by what it is about<br/>(embedding stored as a vector)"] --> B["Floor-map of the library<br/>(vector database)"]
  C["Someone holds up a book<br/>(query vector)"] --> D["Signposts overhead jump you across<br/>(HNSW layers)"]
  D --> B
  B --> E["A few nearby books, almost all correct<br/>(approximate nearest neighbors)"]
  style A fill:#f3e5f5
  style B fill:#e1f5ff
  style C fill:#FFE4B5
  style D fill:#FFB6C1
  style E fill:#90EE90
```

## 🎯 What's a Vector Anyway?

Before we talk about databases that store vectors, we need to understand what we're actually storing.

A **vector** (or **embedding**) is just an array of numbers that represents something. That "something" could be a word, a sentence, an image, a user, a product, or really anything you can feed into a machine learning model. The magic is that similar things end up with similar vectors.

```
// Two sentences that mean similar things
"The cat sat on the mat"   → [0.12, -0.34, 0.78, ..., 0.45]  // 1536 numbers
"A feline rested on a rug" → [0.11, -0.32, 0.79, ..., 0.44]  // very similar!

// A sentence with different meaning
"The stock market crashed" → [-0.89, 0.12, -0.45, ..., 0.23] // very different
```

The typical embedding has somewhere between 128 and 1536 dimensions (OpenAI's `text-embedding-3-large` uses 3072). Each dimension captures some aspect of the meaning, though the individual dimensions aren't usually interpretable by humans. What matters is that the geometric relationships between vectors reflect semantic relationships between the things they represent.

![Vector Similarity with just 2 dimensions for visualization (real embeddings have many more!)](assets/aFpX8IGXd_7x.0ecm8axbc7w5d.svg)

> Note we're being a bit hand-wavey about "similarity" here. Does similar mean the same color? Or excerpts from the same book? Or a similar concept? Well, that actually depends a bit on the embedding model you're using. Many applications will use a pre-trained embedding model. For text, this might be something like OpenAI's embedding API, Sentence Transformers, or BERT . For images, models like CLIP or ResNet. These models are trained on diverse tasks such that the notion of similarity you care about is probably captured by the embedding model. Think of it like a very vague "semantic" similarity. For these, to you the embedding model is an expensive GPU function: data goes in, fixed-length vector comes out. But "similarity" can be much more precise for the application. A very common application for recommendation systems is to find items that are likely to be purchased together. Diapers and bottles are only vaguely similar in the sense they're both related to babies, but profoundly similar in that they're things that new parents are often buying. In these cases, a custom ML model can create these embeddings specifically targeting this idea of "similarity".

## 📐 Similarity Metrics

Once you have vectors, you need a way to measure how similar two vectors are. There are a few common approaches:

**Euclidean distance (L2)** is the straight-line distance between two points in space. If you remember the Pythagorean theorem from high school, that's essentially what we're doing, just extended to hundreds of dimensions. Smaller distance means more similar. This metric cares about both direction and magnitude.

**Cosine similarity** measures the angle between two vectors, ignoring their magnitudes. Two vectors pointing in the same direction have cosine similarity of 1, perpendicular vectors have 0, and opposite vectors have -1. This is great when you've normalized your embeddings (which most embedding models do).

**Dot product** is similar to cosine similarity but doesn't normalize for magnitude. It's essentially cosine similarity multiplied by the lengths of both vectors. Some systems use this because it's slightly faster to compute.

**Hamming distance** counts the number of positions where two binary vectors differ. This is extremely fast (just XOR the bits and count), which is why it's popular in certain indexing schemes like Locality Sensitive Hashing.

> For an infra-style system design interview, the choice of similarity metric usually doesn't appear much at all. You can mention "we'd use a cosine similarity or some appropriate similarity metric" and come ahead of most candidates. In an ML system design interview, the choice might be more significant depending on your embedding model and use case. If your embedding model is trained on a specific task, you'll use that (e.g. minimizing the dot product between two items that are bought together, that's your distance metric).

## 🔎 The Nearest Neighbor Problem

Now, once we have a bunch of vectors and a similarity metric, we can start to ask questions. These are usually framed in terms of a "query vector" which you can think of like your search term. For most applications the query vector is the embedding of the item to which you're trying to find similar things.

The K-Nearest Neighbors (KNN) problem is: given a query vector, give me the K most similar vectors in your collection. Or, given an item, find the K most similar items in your collection.

![KNN Search for Similar Items](assets/lbZB2x7pyySq.42sbrh5-k5y1c.svg)

The naive approach KNN search is simple. Compare your query against every vector in the database, compute similarity scores, sort, return the top K. This is **exact** KNN and it's effectively `O(n)` where `n` is the number of vectors (`k` is typically very small, so we can ignore it).

```
# Python Pseudocode
def exact_knn(query_vector, all_vectors, k):
    heap = []  # min-heap by similarity
    
    for vector in all_vectors:
        similarity = compute_similarity(query_vector, vector)
        if len(heap) < k:
            heapq.heappush(heap, (similarity, vector.id))
        elif similarity > heap[0][0]:
            heapq.heapreplace(heap, (similarity, vector.id))
    
    return sorted(heap, reverse=True)
```

For a million vectors with 1536 dimensions, that's about 6 billion floating point operations per query. This can get _expensive_ and is too slow for many applications.

> Astute readers might note that my pseudocode here can be optimized. On a CPU, SIMD (Single Instruction Multiple Data) instructions can be used to compute the similarity scores for multiple vectors (2 to 8, depending on the CPU) at once. On a GPU, vectorized operations can be used to compute the similarity scores for thousands of vectors at once. So if exact KNN is required, there's ways to make it faster! But most applications can tolerate a bit of inaccuracy to gain a lot of speed.

But what if we don't need to find the _exact_ nearest neighbors? What if we're okay with finding vectors that are _probably_ the nearest neighbors most of the time? This is **Approximate** Nearest Neighbor (ANN) search, and it's the foundation of every practical vector database. With ANN, we trade off accuracy for speed. We don't always find the exact nearest neighbors, but we find a lot of close ones quickly.

The key metric for ANN quality is **recall**: of the true top-K nearest neighbors, what fraction did we actually find? A recall of 0.95 means we found 95% of the true nearest neighbors. For most applications, that's plenty good enough.

And this forms the underpinning of all vector databases. Vector databases allow you to make a smooth tradeoff between these three things:

- **Recall**: How accurate are our results?
- **Latency**: How fast can we return results?
- **Memory**: How much space does our index consume (especially RAM)?

## 🏗️ How Vector Databases Work

So we've got vectors, we've got similarity metrics, and we know that brute-force search doesn't scale. How do vector databases actually make this fast? It comes down to clever data structures that let us skip most of the comparisons. We'll look at the indexing algorithms that power approximate nearest neighbor search, then cover the practical concerns: filtering, updates, and scaling to billions of vectors.

### Indexing Strategies

The key to making a vector database work is computing **indexes** on the vectors you have stored. These indexes make the retrieval faster and often require some tradeoffs as described above, often compromising _recall_ for big reductions in _latency_. They also introduce complexity for inserts, updates, and deletion of vectors which we'll get into a bit. First, let's talk about some of the main indexing strategies.

> There are a lot of indexing strategies for approximate nearest neighbor search. The tradeoffs between them are hard to reason about without actually running experiments on your data, it's not often the case that you can look at an application and prove that one indexing strategy will be superior to another. In fact, this is one of the main benefits of using a vector database: it lets you swap between indexing strategies and tune parameters without rewriting your application. You'd typically have an evaluation set (queries with known good results) and measure recall/latency tradeoffs to find what works for your use case. What follows are a description of some algorithms. Keep in mind that most interviews will rarely approach this level of detail. The important thing is not that you can implement these algorithms, but you have an intuition about how they work.

#### HNSW (Hierarchical Navigable Small World)

HNSW is the most popular algorithm in production vector databases. If you remember one indexing strategy, make it this one.

The intuition is similar to skip lists. In a regular linked list, finding an element requires scanning through every node, it's `O(n)`. Skip lists solve this by adding "express lane" layers above the base list. The bottom layer has all elements, but higher layers skip over most elements, keeping only a random subset. To search, you start at the top express lane and zoom forward until you'd overshoot, then drop down a level and continue. This gets you `O(log n)` search in a linked list.

![Skip list structure - express lanes let you skip over elements](assets/ARpIMth7JCQF.2max24yk03cb1.svg)

HNSW applies the same idea to graph-based nearest neighbor search. It builds a multi-layer graph where each node is a vector. But what does that actually mean?

Think of it this way: when you insert a vector into an HNSW index, it becomes a node. The index then finds the vectors most similar to your new vector and creates edges connecting them. So if you insert an embedding for "Taylor Swift", it gets connected to nearby embeddings like "Beyoncé" and "Ed Sheeran"—not because anyone manually linked them, but because their vectors are geometrically close in the embedding space.

The result is a graph where you can "walk" from any vector to similar vectors by following edges. And crucially, if two vectors are similar, there's _likely_ a short path between them through the graph.

![HNSW Structure - a multi-layer graph with sparse upper layers and dense lower layers](assets/RLxsUjFh2fYe.3x5gcq8klbncx.svg)

The same idea from skip lists appears here. The bottom layer (Layer 0) contains _all_ vectors, each connected to their nearest neighbors. But searching this dense graph is still slow for large datasets. So HNSW adds "express lane" layers on top. Each vector has some probability of being "promoted" to higher layers. The result is a hierarchy: Layer 0 has millions of nodes densely connected to their neighbors, Layer 1 might have tens of thousands, Layer 2 might have hundreds, and so on. Vectors in higher layers act as "long-range" connections that let you jump across the space quickly.

**Searching HNSW** works by starting at the top and working down:

1. **Start at the top layer** with a random entry point
2. **Greedy search**: Move to whichever neighbor is closest to your query vector
3. **Repeat** until you can't get any closer at this layer
4. **Drop down** to the next layer (which has more nodes) and continue greedy search
5. **At Layer 0**, do a more thorough local search to find the K nearest neighbors

![HNSW Search - navigating from sparse top layer down to dense bottom layer](assets/JqaHLdNkHTqE.43lcocqfv44v7.svg)

The top layers let you quickly "zoom in" to the right region of the space. By the time you reach Layer 0, you're already in the right neighborhood and only need to explore locally. This gives `O(log n)` search complexity with excellent recall—HNSW consistently achieves 95%+ recall with low latency, which is why it's become the default choice.

But this isn't free. HNSW indexes are memory-hungry. You need to store the graph structure (all those edges) on top of the vectors themselves—roughly 2x the memory of raw vectors. Building the index is slow since you're constructing this elaborate graph structure. And inserts are relatively expensive because each new vector needs to find its place in the graph and establish connections at each layer. We'll get into this in a second.

> When your interviewer asks "how does the vector database find similar items quickly?", HNSW is usually the answer. You can explain it as: "It builds a multi-layer graph where vectors are nodes. Search starts at a sparse top layer and greedily navigates toward the target, dropping to denser layers as it gets closer. It's like skip lists but for high-dimensional space."

#### IVF (Inverted File Index)

IVF takes a different approach. Instead of building a graph, it partitions your vectors into clusters using [k-means clustering](https://en.wikipedia.org/wiki/K-means_clustering). Each cluster has a centroid (the center point), and vectors are assigned to their nearest centroid.

At query time, you first find the closest centroids to your query vector, then only search within those clusters. If you have 1000 clusters and search 10 of them, you've eliminated 99% of comparisons.

> You might be thinking to yourself: why can't I just search the "right" cluster? The problem, like geospatial indexing , is the edges. If our search query is nearby the edge of a cluster, then we need to grab the adjacent clusters in order to make sure we're not missing anything. In 2d space there's plenty of room to be on an "edge". In 1536d space, there's a lot more edges!

The parameter `nprobe` controls how many clusters you search. Higher nprobe means better recall but slower queries. This gives you a nice knob to tune the recall/latency tradeoff.

> These probes are easily parallelized, so for a single query you don't necessarily need to take a latency hit as nprobe increases. But for real systems under load, you've got enough requests to saturate compute. This means a latency hit for the the average request.

IVF is faster to build than HNSW and handles inserts more gracefully (you just assign the new vector to a cluster). It uses less memory since you're only storing cluster assignments, not a full graph. The downside is typically lower recall for the same latency, especially if your data isn't clustered naturally.

#### Locality Sensitive Hashing (LSH)

LSH takes a fundamentally different approach: instead of building a graph or clustering, it uses hash functions designed so that similar vectors are likely to hash to the same bucket. Regular hash functions try to _avoid_ collisions. LSH hash functions are designed to _cause_ collisions for similar items.

The most common approach for cosine similarity uses random hyperplanes (hyperplane is just a fancy word for a plane in a high-dimensional space). Imagine drawing a random line through your vector space. Every vector is either "above" or "below" that line—that's one bit of your hash. Do this with, say, 8 random hyperplanes and you get an 8-bit hash. Vectors that are close together will likely be on the same side of most hyperplanes, so they'll have similar (or identical) hashes.

![LSH uses random hyperplanes to partition vector space - similar vectors end up in the same hash bucket](assets/gwbAgJ4wWYYa.0a1hef0vxjnxu.svg)

We make this more robust by using _multiple hash tables_ with different random hyperplanes. A single table might miss similar vectors that happen to fall on opposite sides of one hyperplane. But with multiple tables, the probability that similar vectors share _at least one_ bucket goes up dramatically.

At query time, you hash your query vector in all tables, collect all candidates from matching buckets, then compute exact distances only on this (hopefully small) candidate set. The tradeoff is clear: more tables and more bits means better recall but more memory and slower queries.

LSH was popular before HNSW became dominant. It's simple to implement, handles high dimensions well, and has nice theoretical guarantees. But in practice, HNSW usually achieves better recall for the same latency. LSH is still useful when you need:

- Very fast index building (just compute hashes)
- Streaming data where vectors arrive continuously
- Hamming distance similarity (LSH is natural here)

#### Annoy

Like LSH, the idea of cutting up the vector space using random hyperplanes can be extended to tree-based structures. **Annoy** (Approximate Nearest Neighbors Oh Yeah, from Spotify) builds a forest of random projection trees. The idea is beautifully simple: recursively split your vector space with random hyperplanes until each leaf node contains a small number of vectors.

To build a tree, you pick two random vectors and draw a hyperplane equidistant between them. All vectors on one side go into the left subtree, all vectors on the other side go into the right subtree. Repeat recursively until each leaf has few enough vectors (say, 100). The result is a binary tree where nearby vectors tend to end up in the same leaf or nearby leaves.

To search, you traverse the tree toward the leaf that matches your query vector. But a single tree can make mistakes—your true nearest neighbor might have ended up on the other side of an early split. So Annoy builds a _forest_ of many trees (typically 10-100), each with different random splits. At query time, you search all trees, collect candidate leaves, and compute exact distances on the union of candidates.

> If you're familiar with classical ML approaches, there is a strong analog to the Random Forest algorithm here!

The killer feature of Annoy is **memory mapping**. The entire index is stored as a single file that can be mmap'd into memory. `mmap` is a low-level system call that maps a file into memory and it's very efficient compared to the alternative of orchestrating file reads and writes from userspace. This means:

- Multiple processes can share the same index without copying
- You can work with indexes larger than RAM (the OS pages in what you need)
- Index loading is instant (just mmap, no deserialization)

The downside is that Annoy indexes are **immutable**. Once built, you can't add or remove vectors—you have to rebuild the entire index. This makes it great for static datasets (like Spotify's music catalog that updates in batches) but unsuitable for real-time applications where vectors arrive continuously.

Annoy was the go-to solution at many companies before HNSW took over. You'll still see it in production systems where the dataset is static and memory mapping is valuable.

### Filtering and Hybrid Search

Ok, still with me? Now you're an expert on indexing vectors. To summarize: vector search opens up a way to retrieve "similar" items from a database, and we can make that efficient (albeit slightly inaccurate) using algorithms like HNSW, IVF, and LSH. But what about when we want to retrieve items that are not similar, but match a specific query?

Real applications rarely want "find the 10 most similar items" without constraints. You usually want "find the 10 most similar items _that are in stock_" or "_that are in the user's price range_" or "_that were published this year_".

This is called filtered vector search, and it can get trickier than it sounds. You have two options:

**Post-filtering**: Find the top-N similar vectors (where N >> K), then filter down to K results. The problem is if your filter is restrictive, you might not find K results. You can increase N, but then you're doing more work.
**Pre-filtering**: Filter first, then search only within the filtered set. The problem is you might not be able to use your fancy index structures on an arbitrary subset of data.

> Which one is best depends entirely on the data, which makes it very hard to make sweeping statements about what is right for a particular application. So in general it's safe to remind your interviewer "this is going to depend heavily on the data, I'd probably set up a benchmark with real data and see which one works best". That said, when we can make coarse statements (e.g. if you only are doing vector search for a tiny subset of your data), pre-filtering is probably better and interviewers like to find edge-cases like this to test your intuition. Same sort of problems we tackled in problems like FB Post Search , with a multi-dimensional twist.

Now just because something is hard doesn't mean the underlying databases aren't going to try to take the heavy lifting off your shoulders. Most vector databases use hybrid approaches. Some maintain multiple indexes for common filter combinations. Others integrate filtering directly into the index traversal. Let's look at how three popular systems handle this:

[Postgres](https://www.hellointerview.com/learn/system-design/deep-dives/databases/postgres)'s **pgvector** relies on Postgres's query planner. You write a normal SQL query with both a `WHERE` clause and an `ORDER BY` using vector distance. The planner decides whether to use the vector index, a B-tree index on your filter column, or some combination. For highly selective filters, it often skips the vector index entirely and does brute-force similarity on the filtered rows—which is actually faster. The catch is that pgvector doesn't do true "filtered HNSW traversal"—it's either/or, so you can get suboptimal plans when the filter selectivity is in an awkward middle ground.

[Elasticsearch](https://www.hellointerview.com/learn/system-design/deep-dives/elasticsearch) has tighter integration. Its kNN search supports a `filter` parameter that applies during index traversal, not after. Under the hood, it uses a combination of HNSW and filtered candidate generation. When you search, ES first identifies candidate vectors from the HNSW graph, then applies your filter, then continues exploring until it has enough filtered results. This means highly restrictive filters slow down the search (you have to traverse more of the graph to find K matching results), but you're guaranteed K results if they exist. ES also supports hybrid search natively—you can combine BM25 keyword scoring with vector similarity using `sub_searches` or `rescore`.

Finally, purpose-built vector databases like [Pinecone](https://www.pinecone.io/) treat metadata filtering as a first-class feature. Every vector can have arbitrary metadata (up to 40KB), and filters are applied during the ANN search, not before or after. Pinecone builds specialized index structures to support this by basically maintaining inverted indexes on metadata fields alongside the vector index. When you query with filters, it intersects the metadata filter results with the vector search in a single operation. Pinecone also lets you tune the "filter effort" parameter to trade off between filter precision and latency.

All to say. There are options.

Finally, to add even more complexity there's a class of searches where we want to do both full-text search and vector search at the same time, often called "hybrid search". A query like "red running shoes" might use keyword matching for "red" and "running shoes" while using vector similarity to find semantically related products. This often gives better results than either approach alone. This can be accomplished by doing both searches in parallel and merging the results, or by clever merging strategies.

### Inserts, Updates, and Index Maintenance

Vector databases are generally optimized for read-heavy workloads. Writes are more complicated, especially with sophisticated indexes like HNSW.

Inserts can work in real-time, but it's often compute-expensive to do so. Adding a new vector to an HNSW graph means finding its place and updating connections. And if you're doing many inserts, the graph structure can degrade over time (new vectors might not be as well-connected as vectors that were present during initial build). Similarly, with IVF over time you may need to rebuild the index as clusters move and evolve or risk performance degradation.

Many systems handle this by maintaining a small "hot" index for recent inserts and a larger "cold" index for older data. Queries search both and merge results. Periodically, the hot index gets merged into the cold index with a full rebuild. The "hot" index need not be a full index at all, it can also be just a dumb list of entries that haven't been indexed which we exhaustively search.

![Hot and Cold Index](assets/56SEp2PizHWj.0atbqho_mnwvm.svg)

> This pattern is useful in more places than just vector databases. As an example, if your system needs to handle deletions of items but those deletions rarely happen, it might be easier to maintain a small index of deleted items that you can check before returning results to user. Then, you have time to do all of the cleanup necessary to make sure that item doesn't exist anymore in caches, precomputations, etc.

**Updates** are usually implemented as delete + insert. Most systems use soft deletes (marking vectors as deleted) rather than actually removing them from the index. This means deleted vectors still consume space and slow down queries until you rebuild or compact the index.

**Index rebuilds** can be slow. Building an HNSW index over millions of vectors can take hours. You need to plan for this. Some strategies:

- Rolling rebuilds where you build a new index alongside the old one, then swap
- Partitioned indexes where you can rebuild one partition at a time
- Background reindexing that doesn't block queries

If your embeddings change frequently (maybe you're updating your ML model, or your underlying data changes rapidly), you'll want to think carefully about your update strategy. Batch updates with periodic rebuilds are often more practical than real-time updates.

> The expensive index maintenance is one major difference between vector databases and traditional databases. Traditional databases can usually handle updates in real-time because they're designed to be able to handle a lot of writes. Vector databases are oftentimes not. In interviews, this means you're thinking (and discussing) more deliberately about a rebuild strategy including things like a side "hot" index as discussed above.

## 🏭 Vector Database Options

When it comes to choosing a vector database, there's a lot of choices. More than this, the field is moving quite quickly and solutions that were popular a few years ago are starting to show their age.

So here's practical advice: start simple. Counter-intuitively, you probably don't need a purpose-built vector database. Extensions to databases you're already using will handle millions of vectors just fine, and you avoid the operational overhead of another system. Only reach for a dedicated vector DB when scale or features demand it.

```mermaid
graph LR
    A["Start here<br/>pgvector · ES kNN<br/>Redis · S3 Vector"] -->|"~100M+ vectors,<br/>or scale/features demand"| B["Purpose-built vector DB<br/>Pinecone · Weaviate<br/>Milvus · Qdrant · Chroma"]

    style A fill:#DDF3EC
    style B fill:#FFF6C9
```

### Vector Extensions for Traditional DBs and Stores (Start Here)

If you're bolting on some functionality to an existing architecture, you probably shouldn't mangle your design with too much additional complexity. Extensions to databases we already recommend like [Postgres](https://www.hellointerview.com/learn/system-design/deep-dives/databases/postgres) and [Elasticsearch](https://www.hellointerview.com/learn/system-design/deep-dives/elasticsearch) are often a good starting point.

**pgvector** is the first thing to try if you're already on PostgreSQL. It supports both HNSW and IVF indexes and handles millions of vectors without breaking a sweat. The real advantage is everything else you get for free: ACID transactions, familiar tooling, and the ability to join vector results with your relational data. Need to find similar products that are also in stock and in the user's region? One query.

**Elasticsearch kNN** is great if you already have Elasticsearch for search. Adding vector search is straightforward, and you get excellent hybrid search (keyword + vector) out of the box. The downside is that ES is already operationally complex, but if you're running it anyway, adding vectors is incremental.

**Redis Vector Search** fits well if you need real-time, low-latency requirements. Redis is already a common part of most architectures, and the vector extension is simple to use. The index options are simpler than dedicated vector DBs, but for many use cases that's fine.

**S3 Vector** is a relatively new offering from AWS that enables you to store vectors in S3 and query them using the S3 API. It's a good option if you're already using S3 for other purposes and don't want to add the complexity of a dedicated vector database.

### Purpose-Built Vector DBs (When You Need Scale)

There will be some designs where you're dealing with massive scale and the problem specifically centers around a retrieval or recommendation problem. These are the times when you should consider a purpose-built vector database. A good rule of thumb is if you're dealing with more than 100 million vectors, you should consider a purpose-built vector database.

**Pinecone** is fully managed and serverless. You don't run any infrastructure; you just call an API. It's the easiest to operate, which is worth a lot. The tradeoff is cost and less control.

**Weaviate** is open source with good hybrid search support and a GraphQL API. It's a reasonable middle ground between DIY and fully managed. Easier to operate than some alternatives but still gives you control.

**Milvus** is open source and built for serious scale. It can handle billions of vectors. The flip side is operational complexity. You're running a distributed system with multiple node types.

**Qdrant** is open source, written in Rust, and has particularly good filtering support. Worth considering if complex filtered queries are central to your use case.

**Chroma** is lightweight and great for prototyping. It's increasingly popular in the LLM/RAG space because it's easy to get started with.

## 🎤 Using Vector Databases in Your Interview

### Common Interview Scenarios

Vector databases show up in a bunch of system design questions, almost exclusively adjacent to AI/ML. You're rarely going to be surprised by interviews like this, you'll know that either you're interviewing for a team close to AI/ML or the entire company is focused on this. If so, there's a few patterns of questions you'll see which effectively mandate a vector database:

**Semantic search**: "Design a document search system" or "Design a code search tool". Users enter natural language queries, you find relevant documents. Classic embedding + vector search.
**Recommendations**: "Design a product recommendation system" or "Design a content recommendation feed". Find items similar to what the user has engaged with. Often combined with collaborative filtering.
**Image/video similarity**: "Design reverse image search" or "Design a similar videos feature". Same pattern: embed the media, search for similar embeddings.
**RAG systems**: "Design a knowledge base Q&A system" or anything involving LLMs with custom data. Vector search retrieves relevant documents, LLM synthesizes an answer.
**Deduplication**: "Design a near-duplicate detection system". This could be detecting plagiarism, finding similar support tickets, or identifying duplicate listings. Embed items, find items within some similarity threshold.
**Anomaly detection**: "Design a fraud detection system". Embed transactions, find transactions that are dissimilar to normal patterns.

If you don't have an ML background, you may still benefit from reading the high level design of the ML System Design breakdowns for some of these systems. This will give you some intuition about where vector databases.

### Architecture Patterns

There are a few common ways to wire up vector search in a system:

**Pattern 1: Vector DB as a separate service**. This is the most common. Your application generates or retrieves an embedding, sends it to the vector service, gets back IDs of similar items, then fetches full item details from your primary database. Clean separation of concerns.

```mermaid
graph TB
    App[Application] -->|"1 · embed / retrieve<br/>query vector"| VS[(Vector Service<br/>ANN index)]
    VS -->|"2 · IDs of<br/>similar items"| App
    App -->|"3 · fetch full details<br/>by ID"| DB[(Primary Database<br/>source of truth)]
    DB -->|"item records"| App

    style App fill:#DDF3EC
    style VS fill:#EAF5FD
    style DB fill:#EAF5FD
```

**Pattern 2: Hybrid search**. Query goes to both a keyword index (like Elasticsearch) and a vector index. Results get merged with some ranking function. Good for search applications where both exact matches and semantic similarity matter.

**Pattern 3: Two-stage retrieval**. Vector search returns a large candidate set (maybe top 1000), then a more sophisticated (but slower) model reranks them to pick the final results. [Common in recommendation systems](https://www.hellointerview.com/learn/ml-system-design/problem-breakdowns/video-recommendations#high-level-design) where the reranker can use features the embedding doesn't capture.

![Multi-Stage Architecture for Video Recommendations](assets/y0y4z2XYB6NX.2t5e3bv3ej425.svg)

> Remember that unless the question is specifically focused on this task, you're more likely to rabbit hole into a world of new and challenging problems than you are to impress the interviewer with your depth by adding unnecessary complexity. Stick with Pattern 1 for most problems!

### Key Design Decisions to Discuss

When you introduce vector search in an interview, you'll want to address:

**Consistency requirements**. Vector search results are usually okay to be slightly stale. New items might not be searchable for a few seconds or even minutes. Mention this explicitly: "Vector search can be eventually consistent; we don't need the embedding immediately searchable after insert."

**Update strategy**. How do embeddings get into the system? Real-time as items are created? Batch job that runs hourly? This depends on your latency requirements.

**Filtering strategy**. If your query involves filters, how do you handle them? Pre-filter, post-filter, or hybrid? This is especially important if filters are selective.

Far less common for an infra-style interview would be discussions around:

**Embedding model selection**. What model produces your embeddings? This affects dimension size, quality, and latency. For text, mention something like "we'd use a sentence transformer model" or "OpenAI's embedding API". You don't need to go deep unless it's an ML system design interview.

**Index type**. "We'd use HNSW for best query performance" is usually the right answer unless you have specific constraints (very write-heavy, extremely large scale, memory constraints).

**Embedding updates**. Occasionally you'll change or refresh the embedding model. This will mean a massive rebuild and can sometimes require some careful orchestration to pull off. Ensuring that your APIs include details about which model produced the embedding will ensure you're not searching with the wrong embeddings.

### Numbers to Know

Some rough numbers that are useful in interviews:

- **Embedding dimensions**: 128-1536 typical. OpenAI uses 1536, many open-source models use 384 or 768.
- **Memory per vector**: 4 bytes per dimension for float32. A 1536-dim vector is about 6KB raw. (Bigger than you might think!)
- **1 million vectors @ 1536 dims**: About 6GB just for vectors, more with index overhead (HNSW roughly doubles it).
- **Query latency**: Sub-10ms is achievable for well-tuned systems. 1-5ms is common.
- **Recall targets**: 95%+ is usually acceptable. 99%+ is achievable but costs more in latency or memory.
- **Throughput**: Tens of thousands of queries per second per node is realistic for in-memory indexes.

## ⚠️ Gotchas and Limitations

A few things to keep in mind and potentially mention in interviews:

**Vector databases are not transactional databases**. Don't try to use them as your source of truth. They're great at similarity search but terrible at everything else databases do. Your authoritative data lives elsewhere; the vector DB is an index.

**Embedding drift** is a real operational concern. If you change your embedding model, all your old embeddings are now incompatible. You either need to re-embed everything (expensive) or maintain multiple indexes during a transition. This is worth planning for.

**Cold start** is a problem for personalization. If you're embedding user behavior to find similar users, new users have no behavior to embed. You need fallback strategies.

**Dimensionality vs. performance** is a tradeoff. Higher-dimensional embeddings capture more nuance but are slower to search and use more memory. For some applications, 128 dimensions is plenty. Don't assume you need the biggest embedding your model can produce.

**Index building takes time**. Building an HNSW index over 10 million vectors can take an hour or more. This affects how quickly you can deploy changes or recover from failures.

**Exact match is not what vector search does**. If you need to find an exact document by ID, use a regular database. Vector search finds _similar_ things, not identical things. Sometimes you want both.

## 📝 Summary

Vector databases enable a new class of applications built on semantic similarity rather than exact matching. The core technology is approximate nearest neighbor search, with HNSW being the most common algorithm in production systems.

The practical advice is to start simple. If you're running PostgreSQL, try pgvector first. Only graduate to a purpose-built vector database when you've outgrown what extensions can provide. The complexity of operating another system is often underestimated.

In interviews, vector databases are increasingly relevant for search, recommendations, and anything involving AI/ML. Know what problem they solve (find similar things fast), how they solve it (ANN indexes like HNSW), and when they're the right tool (semantic similarity, not exact match). Start with the simple architecture and add complexity only when the requirements demand it.

The field is evolving fast. New indexing algorithms, tighter database integrations, and better tooling appear regularly. But the fundamentals of embedding data, measuring similarity, and making tradeoffs between recall, latency, and memory will remain relevant regardless of which specific technology wins.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **Vectors are coordinates for meaning.** An embedding is an array of numbers (typically 128–1536 dims) where similar items land geometrically close, so "find similar" becomes "find nearby."
- **Exact KNN is `O(n)` and too slow at scale.** Vector databases run **approximate nearest neighbor (ANN)** search instead, trading a little **recall** for big wins in **latency** and **memory** — the three knobs you're always balancing.
- **HNSW is the default answer.** A multi-layer graph (like skip lists for high-dimensional space) gives `O(log n)` search and 95%+ recall, at the cost of ~2x memory and expensive inserts. IVF (clustering), LSH (hashing), and Annoy (random-projection trees) are the alternatives, each with different build/insert/memory trade-offs.
- **Filtering is the real-world wrinkle.** Pre-filter vs. post-filter vs. integrated filtered traversal all depend on data and filter selectivity — pgvector, Elasticsearch, and Pinecone each handle it differently, and the honest interview answer is "benchmark it."
- **Writes and rebuilds are the hard part.** Unlike traditional databases, vector indexes degrade with churn; hot/cold indexes, soft deletes, and periodic rebuilds are the standard playbook.
- **Start simple.** Reach for pgvector / Elasticsearch kNN / Redis first; only graduate to a purpose-built vector DB (Pinecone, Milvus, Qdrant…) past ~100M vectors. And never treat a vector DB as your source of truth — it's an index, not a transactional database.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What is an embedding, and what problem does a vector database solve?</summary>

An **embedding** is a fixed-length array of numbers that a model produces for a piece of content, placed so that similar things land close together. "The cat sat on the mat" and "A feline rested on a rug" get nearby vectors, while "The stock market crashed" lands far away. A **vector database** stores those vectors and answers "which stored items are nearest to this query vector?" quickly. Ordinary indexes answer exact matches and ranges, so they can't do this. It powers semantic search, recommendations, deduplication and retrieval for RAG.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · Why can't you just compare the query vector to every stored vector?</summary>

That is **exact KNN**, effectively `O(n)`. For a million vectors of 1536 dimensions, one dot product per vector is about 1.5 billion multiply-adds per query, which is too slow for many applications at high query rates. SIMD on CPUs and vectorized GPU operations can speed it up, and exact search is still the right call for small or heavily filtered sets. Most applications tolerate a little inaccuracy, so vector databases use **approximate nearest neighbor (ANN)** indexes to skip most comparisons.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What is recall and what trade-off does an ANN index make?</summary>

**Recall** is the fraction of the true top-K neighbors your search actually returns, so 0.95 means 95%. A vector database lets you trade three things against each other: recall, latency and memory. 95% or higher recall is usually acceptable, and 99% or more is achievable but costs more latency or memory. In practice you tune with an evaluation set of queries with known good results.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · Which similarity metric would you use, and does it matter in a system design interview?</summary>

**Cosine similarity** measures the angle and ignores magnitude. **Dot product** skips the normalization and is slightly faster, **Euclidean (L2)** uses straight-line distance, and **Hamming** counts differing bits and suits binary vectors and LSH. If the embeddings are normalized to length 1, which many models do, cosine, dot product and L2 rank results the same way. In an infra-style interview, saying "cosine or an appropriate metric" is enough. If your embedding model was trained for a specific objective, use the metric it was trained with.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · How does an ANN index avoid comparing against every vector? Name the main families.</summary>

Each one builds a structure that narrows the search to a small candidate set, then compares exactly within it.

- **Graph (HNSW):** vectors are nodes linked to their neighbors, and search walks the graph toward the query.
- **Clusters (IVF):** k-means groups the vectors, and search scans only the clusters nearest the query.
- **Hashing (LSH):** hash functions put similar vectors in the same bucket.
- **Trees (Annoy):** random hyperplanes split space, and search follows the query's side of each split.

Each trades a little recall for skipping most of the data.

</details>

### 🏗️ Indexes and Filtering

<details>
<summary><strong>Q6 · Senior</strong> · Estimate the memory needed for 100 million 1536-dimension vectors. What does it imply?</summary>

float32 uses 4 bytes per dimension, so one vector is about 6 KB. 100 million vectors is therefore roughly 600 GB of raw vectors. HNSW adds graph edges on top, about `M × 2` neighbor IDs per vector at the bottom layer, so 128 bytes at the common `M = 16`. At 1536 dimensions the total stays in the 600 to 700 GB range. The edge overhead is relatively much larger for low-dimension vectors. That is far beyond a simple extension on one node and is around the point to consider a purpose-built vector database. Options to reduce it include lower-dimension embeddings, quantization, and partitioned or distributed indexes.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · How does HNSW search work, and what does it cost?</summary>

HNSW is a multi-layer graph, like a skip list for high-dimensional space. Each vector's top layer is picked at random with exponentially falling odds, so upper layers are sparse. Search starts at the top layer, greedily moves to the neighbor closest to the query, drops down a layer when it can't get closer, and at layer 0 does a wider local search for the K nearest. This gives roughly logarithmic search with high recall. The costs are memory (the graph and the vectors usually sit in RAM), slow index builds and relatively expensive inserts, since each new vector must find and link to neighbors on every layer it belongs to.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · Recall is too low on your HNSW index. Which knobs do you turn, and what does each cost?</summary>

- **`ef_search`** (query time): how many candidates the search keeps. Raising it improves recall and slows each query. It is the cheapest knob because it needs no rebuild. pgvector's default is 40.
- **`M`** (build time): links per node. More links improve recall and cost memory and build time. pgvector's default is 16.
- **`ef_construction`** (build time): candidate list size while building. Higher gives a better graph and a slower build. pgvector's default is 64.

Tune `ef_search` first against an evaluation set, and change `M` or `ef_construction` only with a rebuild.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · When would you choose IVF over HNSW?</summary>

**IVF** clusters vectors with k-means and, at query time, searches only the clusters nearest the query (`nprobe` controls how many). It builds faster, handles inserts more gracefully (assign the new vector to a cluster) and uses less memory because it stores no graph. The downsides are typically lower recall for the same latency, a training step to find the centroids, and the **edge problem**: a query near a cluster boundary needs adjacent clusters, so higher `nprobe` improves recall at the cost of latency. Clusters also drift as data changes, so you may need to retrain and rebuild.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · The vectors don't fit in RAM. How does quantization help, and what does it cost?</summary>

**Quantization** stores a compressed code instead of each full float32 vector. **Scalar quantization** stores each dimension in fewer bits, for example half precision or 8-bit. **Product quantization** splits the vector into chunks and stores a small codebook ID per chunk, so a vector costs a few dozen bytes. **Binary quantization** keeps one bit per dimension. The cost is recall, because distances are now approximate, so systems usually search the compressed index for extra candidates and **re-rank** them with the full vectors, kept on disk or in cheaper storage.

</details>

<details>
<summary><strong>Q11 · Staff</strong> · Compare Annoy and LSH, and say when you'd actually use each over HNSW.</summary>

**Annoy** builds a forest of random-projection trees and is stored as one memory-mapped file, so many processes share it, it can exceed RAM and it loads instantly. But it is **read-only** once built, so any change means a rebuild, which suits static catalogs updated in batches, like a music library. **LSH** uses hash functions that deliberately collide similar vectors, builds very fast and suits streaming data and Hamming distance. HNSW usually gets better recall for the same latency, so these two are for specific constraints: static data with mmap, or very fast builds and streaming inserts.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · Users want the 10 most similar products that are in stock and in their price range. How do you handle the filter?</summary>

This is filtered vector search. **Post-filtering** takes the top N (N much larger than K) and filters down, but a restrictive filter may leave fewer than K results. **Pre-filtering** filters first and searches only the subset, which works well when the subset is small enough to scan exactly. Real systems differ. pgvector can use a B-tree on the filter column for exact search, or an HNSW scan with iterative index scans that keep reading until enough rows pass the filter. Elasticsearch applies the filter during HNSW traversal, so you get K results if they exist. The honest answer is that it depends on filter selectivity, so benchmark with real data.

</details>

<details>
<summary><strong>Q13 · Staff</strong> · A restrictive filter makes your top-K results come back with fewer than K items. What do you do?</summary>

Post-filtering fails here because the filter discards most of the top-N candidates. Raising N helps but does more work per query. If the filtered subset is tiny, **pre-filter** and brute-force the subset, which is exact and often faster than using the index. If a few filter values dominate, build a partial index or partition per value. Otherwise use a system that filters during traversal or scans iteratively, accepting that restrictive filters make it explore more of the graph and slow down.

</details>

### 🏭 Operating and Designing with Vector Search

<details>
<summary><strong>Q14 · Mid</strong> · Do you need a dedicated vector database for a new feature?</summary>

Probably not at first. Extensions like **pgvector**, Elasticsearch kNN or Redis Vector Search handle millions of vectors and avoid another system to run. pgvector adds ACID, familiar tooling and joins with relational data, so "similar, in stock and in the user's region" is one query. Consider a purpose-built database (Pinecone, Weaviate, Milvus, Qdrant) around 100 million or more vectors, or when scale or features demand it. The trade-off is operational overhead versus headroom.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · Vector indexes are expensive to write to. How do you handle continuous inserts, updates and deletes?</summary>

HNSW inserts are compute-heavy and the graph can degrade after many inserts, and IVF may need rebuilds as clusters move. A common pattern is a small **hot index** (or even an unindexed list searched exhaustively) for recent inserts plus a large **cold index**, searching both and merging, with periodic merges via a rebuild. Updates are delete plus insert, and deletes are usually soft, so deleted vectors keep taking space until compaction. Rebuilds can take hours, so use rolling rebuilds or partitioned indexes.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · You must switch to a new embedding model. How do you migrate without breaking search?</summary>

Embeddings from different models are incompatible, so this is **embedding drift**. Re-embedding everything is expensive, so build a new index alongside the old one, with items tagged by which model produced the embedding. Serve queries from the matching index until the new one is complete, then swap. Mixing query embeddings from one model with stored vectors from another gives wrong results. Budget for re-embedding cost and the time to build, since a big HNSW build can take an hour or more at 10 million vectors.

</details>

<details>
<summary><strong>Q17 · Senior</strong> · You run keyword search and vector search in parallel. How do you merge the two result lists?</summary>

The scores aren't comparable: a BM25 score and a cosine similarity live on different scales. A standard answer is **Reciprocal Rank Fusion (RRF)**, which ignores raw scores and adds `1 / (k + rank)` for each list a document appears in. Elasticsearch's default `k` is 60. A document ranked well in both lists rises to the top, and no score normalization is needed. The alternative is a weighted sum of normalized scores, which you can tune but must recalibrate when either side changes.

</details>

<details>
<summary><strong>Q18 · Senior</strong> · Design semantic document search or a RAG knowledge base. Where does the vector database fit?</summary>

Use the common pattern: the application embeds the query, sends it to the vector service, gets back IDs of similar items, then fetches full records from the primary database. The vector database is an index, not the source of truth, since it isn't a transactional database. State that results can be eventually consistent, so a new item may take seconds or minutes to become searchable, and decide whether embeddings are created in real time or by a batch job. For RAG, the retrieved documents are passed to the LLM to synthesize the answer. Keep it simple and avoid extra patterns unless required.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · Design a recommendation feed with strict latency limits. Why would you add a second stage, and what new problems appear?</summary>

Use **two-stage retrieval**: vector search returns a large candidate set (maybe the top 1000) cheaply, then a slower, richer model reranks it using features the embedding doesn't capture. This keeps the expensive model off the full corpus. New problems: **cold start**, because new users have no behavior to embed, so you need fallbacks, and the extra complexity, which isn't worth it unless the question focuses on this. You can also combine keyword and vector results in a hybrid search for queries like "red running shoes".

</details>

### 🪤 Spot the Mistake

Each claim below is a common shortcut about vector databases, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "An HNSW index roughly doubles the memory of the raw vectors."</summary>

The graph adds about `M × 2` neighbor IDs per vector at the bottom layer. Faiss gives HNSW memory as `d × 4 + M × 2 × 4` bytes per vector. With 1536 dimensions and `M = 16`, that is 6,144 bytes of vector plus 128 bytes of links, about 2% extra. The overhead only becomes large for low-dimension vectors.

</details>

<details>
<summary><strong>M2</strong> · "pgvector can't combine a filter with an HNSW search. It uses either the vector index or the filter's index."</summary>

This is outdated. pgvector added **iterative index scans**, which keep reading the HNSW index until enough rows pass the `WHERE` clause, and pgvector 1.0 turns them on by default for HNSW. Partial indexes and partitioning per filter value are other options.

</details>

<details>
<summary><strong>M3</strong> · "A vector index returns the true nearest neighbors, just faster."</summary>

ANN indexes are approximate. Recall below 1 means some true neighbors are missed, and you trade recall against latency and memory. For exact results, scan every vector (or every vector in a filtered subset).

</details>

<details>
<summary><strong>M4</strong> · "Post-filtering is fine: if K matching items exist, you'll get K results."</summary>

Post-filtering applies the filter after the ANN step returns its top candidates. With a selective filter most candidates are dropped, so you can get fewer than K results even when enough matching items exist. Filtering during the search, or pre-filtering a small subset, avoids this.

</details>

<details>
<summary><strong>M5</strong> · "Always use the largest embedding the model offers. More dimensions means better results."</summary>

Memory and search cost grow with dimension: 1536 float32 dimensions are about 6 KB per vector. For many applications 384, 768 or even 128 dimensions are plenty. Measure recall on your own evaluation set before paying for the biggest size.

</details>

### 📖 Sources

- Malkov and Yashunin, [Efficient and robust approximate nearest neighbor search using Hierarchical Navigable Small World graphs](https://arxiv.org/abs/1603.09320). Covers HNSW's layers, random level assignment and logarithmic search.
- Faiss wiki, [Guidelines to choose an index](https://github.com/facebookresearch/faiss/wiki/Guidelines-to-choose-an-index). Covers the HNSW memory formula, `M` and `efSearch`, IVF, and PQ and scalar quantization.
- pgvector, [README](https://github.com/pgvector/pgvector). Covers HNSW and IVFFlat parameters and defaults, filtering, iterative index scans and binary quantization with re-ranking.
- Elastic, [Filtered kNN search](https://www.elastic.co/docs/solutions/search/vector/knn/filtered-knn-search) and [Reciprocal rank fusion](https://www.elastic.co/docs/reference/elasticsearch/rest-apis/reciprocal-rank-fusion). Covers filtering during the search vs post-filtering, and the RRF formula with its default constant of 60.
- Spotify, [Annoy](https://github.com/spotify/annoy). Covers random-projection tree forests, read-only memory-mapped index files and the no-adds-after-build rule.

## 📚 Related Concepts

- [Postgresql](Postgresql.md) — home of **pgvector**, the "start here" option for vector search on a relational store.
- [Elasticsearch](Elasticsearch.md) — kNN search with filtered traversal and native hybrid (keyword + vector) scoring.
- [Redis](Redis.md) — Redis Vector Search for low-latency, real-time similarity lookups.
- [Proximity Search](ProximitySearch.md) — geospatial indexing shares the "cluster edges" problem that motivates IVF's `nprobe`.
- [Data Indexing](../../CoreConcepts/DataIndexing.md) — how indexes trade write cost for read speed, the same tension vector indexes live under.
- [ChatGPT](../ProblemBreakdowns/Chatgpt.md) — a canonical RAG system where vector search retrieves documents for the LLM to synthesize.
- [FB Post Search](../ProblemBreakdowns/FbPostSearch.md) — the filtered-search problem this doc references, with a multi-dimensional twist.
