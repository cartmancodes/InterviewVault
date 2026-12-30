# 📍 Proximity Search

> **Overview**: Proximity search is about querying by location instead of by ID or value — drivers near a rider, restaurants near a user, people near a place. A plain B-tree index fails at this because a one-dimensional sort order can't preserve two-dimensional closeness, so production systems fall back to one of two families: custom spatial trees (quadtree, k-d/BKD, R-tree) for geometric data, or encoded keys (geohash, S2, H3) that flatten each point into a single sortable value an ordinary index already handles. Either way, the index only ever hands you a cheap candidate set — you always finish with exact distance or geometry math.

## 📋 Table of Contents
- [🧒 Layman's Explanation](#-laymans-explanation)
- [🌳 Custom Spatial Trees](#-custom-spatial-trees)
- [🔑 Encoded Keys](#-encoded-keys)
- [🎤 Which Should You Use?](#-which-should-you-use)
- [🎓 Key Takeaways](#-key-takeaways)
- [📚 Related Concepts](#-related-concepts)

---

## 🧒 Layman's Explanation

Imagine a library that files every reader's card by age. "Everyone between 20 and 30" is easy, because those cards sit side by side in one drawer (a **B-tree** sorting one number). But "everyone living within two kilometers of the door" is hard, because an address has two numbers (**latitude and longitude**) and no single filing order keeps two-dimensional neighbors together. Systems recover that closeness in two ways. One keeps chopping the map into smaller boxes until each holds a handful of people (a **spatial tree**). The other gives every place a postal-code-like string, where a longer shared prefix means nearer (an **encoded key** such as geohash, S2 or H3). Either way, the map only narrows you to the right block. You still walk it and measure each door (the **exact distance check**).

```mermaid
flowchart LR
  A["Address has two numbers<br/>(latitude and longitude)"] --> B["Chop the map into boxes<br/>(spatial tree)"]
  A --> C["Postal-code-like string<br/>(encoded key, geohash or S2 or H3)"]
  B --> D["Walk the block, measure each door<br/>(exact distance check)"]
  C --> D
  style A fill:#FFB6C1
  style B fill:#FFE4B5
  style C fill:#e1f5ff
  style D fill:#90EE90
```

## 🧭 Why a Plain Index Fails at Location

Proximity search is one of those oddly specific topics that's somehow become a regular in system design interviews. It shows up anytime you're searching by location instead of by ID or value, like drivers near a rider, restaurants near a user, or people near a location.

At first glance this doesn't seem too hard, since databases are great at sorting. For example, we can ask our database to find every user between the ages of 20 and 25 and it'll come back in milliseconds. So why doesn't it work to find every driver within 2 kilometers of a rider? The two queries hit the same database over the same volume of data, yet one returns instantly and the other turns into a full table scan.

The age query is fast because a [B-tree](https://www.hellointerview.com/learn/system-design/core-concepts/db-indexing) keeps sorted keys packed together on disk. 20 sits next to 21 which sits next to 22, all packed onto the same page, so asking for "everyone between 20 and 30" turns into a single seek followed by a short sequential read, which is about the easiest thing you can ask a modern database to do.

![Age B-three](assets/uTgOImGtJPJX.38dx_uh_rv_4d.svg)

Location doesn't work the same way. You have two numbers, latitude and longitude, and what you actually care about is the straight-line distance between points. A single B-tree only knows how to sort on one of those numbers at a time. Index on latitude and you get a horizontal strip of the earth. Index on longitude and you get a vertical strip. Even a composite index on both columns can't save you, because a B-tree sorts by the first column and only breaks ties with the second, so the database still effectively sorts on a single dimension, and the strip it pulls back still holds millions of rows, none of them ranked by distance from the rider. So it falls back to the brute-force version, computing the real distance from each driver to the rider one row at a time and discarding everyone past 2 kilometers.

The root problem is that a one-dimensional sort order can't preserve two-dimensional closeness. Flatten the map down to a single sorted axis and points that are neighbors on the ground can land far apart in the index. The rest of this article is about the two ways production systems recover enough of that closeness to make an index useful again.

Almost every system you'll reach for in an interview takes one of two approaches, and which one fits comes down to the shape of your data. If your data is geometric, full of polygons, roads, and delivery zones where containment and intersection matter, you want a custom tree that understands shapes, which is what PostGIS and Elasticsearch give you. If your data is mostly points that move constantly, like drivers or live user locations, you want to flatten each location into a single sortable key that an ordinary index already handles, which is the trick behind Redis geospatial, geohash, S2, and H3. Once you know which approach a system takes, its tradeoffs fall right out.

> 💡 One more idea ties the whole field together. A spatial index almost never produces the final answer on its own. What it does is turn "check every row" into "check a small candidate set," and then you finish the job with exact distance or geometry math on that handful of candidates. Every structure we're about to look at is just a different way to generate that candidate set cheaply.

The shared shape of every spatial query, whichever structure you pick:

```mermaid
graph LR
    Q["Query point<br/>(rider location)"] --> I["Spatial index<br/>tree or encoded key"]
    I --> C["Small candidate set<br/>a patch of the map"]
    C --> P["Post-filter<br/>exact distance /<br/>geometry math"]
    P --> A["Final answer<br/>nearby drivers"]

    style Q fill:#FCE5EA
    style I fill:#FFF6C9
    style C fill:#EAF5FD
    style P fill:#FFF6C9
    style A fill:#DDF3EC
```

## 🌳 Custom Spatial Trees

The first approach builds a purpose-made tree for spatial data. The trick that makes these work in a database, rather than just in memory, is shaping the tree to behave like a B-tree on disk, with balanced page-sized nodes and predictable depth. We'll walk through three of them, and each one solves a problem the previous design couldn't, so the progression reads as a clean chain of fixes rather than a pile of unrelated structures.

```mermaid
graph LR
    Q["Quadtree<br/>four-way split<br/>at cell midpoint"] -->|"splits at midpoint →<br/>depth blows up on<br/>dense clusters"| K["k-d tree<br/>alternate x/y<br/>split at median"]
    K -->|"pointers don't map<br/>onto disk pages"| B["BKD tree<br/>points packed into<br/>page-sized blocks"]
    B -->|"needs shapes +<br/>cheap updates"| R["R-tree / R*-tree<br/>minimum bounding<br/>rectangles"]

    style Q fill:#FCE5EA
    style K fill:#FFF6C9
    style B fill:#FFF6C9
    style R fill:#DDF3EC
```

### Quadtrees

The quadtree came first, and it's still the cleanest way to build intuition for the whole problem. The trick is to turn the map itself into a tree. The whole map is the root node. You split it into four quadrants, and each quadrant becomes one of its four children. Any quadrant that still holds too many points gets split into four again, growing another level beneath it, and you keep recursing until every leaf holds few enough points to scan directly. That four-way split at every node is where the name quadtree comes from, and the points themselves live only in the leaves.

![Quadtree](assets/baAeBcHjtOFS.3yknn8lvni22c.svg)

To search it, you walk down from the root, at each node comparing your query point to the cell's midpoint, north or south and east or west, and dropping into the matching quadrant until you reach a leaf. The points in that leaf, plus the handful in the neighboring leaves so you don't miss anyone sitting just across a boundary, are your candidate set, and exact distance math on that small set picks the winners.

One of the nicest things about a quadtree is that it adapts to the density of your data. A neighborhood like Manhattan, packed with pins, turns into a deep tree, while a lake upstate stays a single coarse cell because there's nothing up there worth indexing, so you never waste space subdividing empty water.

The trouble starts to show up at scale, in two ways. The first is depth. Splits always land at the geometric midpoint of a cell, never where the data sits, so a dense cluster like Manhattan keeps getting halved until the points finally separate. You might burn ten or more levels reaching a leaf downtown while a query in rural Vermont finishes in two. Latency now depends on where you're looking, and the busiest regions are the slowest, so you can't reason about worst-case performance easily.

The second is disk. A quadtree is a pointer structure, so every node sits at an arbitrary address holding pointers to its children. That's fine when the whole tree lives in RAM, where following a pointer is a cheap memory lookup, but a database can't assume that. It reads from disk in fixed-size pages, and each pointer you follow risks a random read for a page that isn't loaded yet, so a few hops in you're mostly waiting on the disk instead of doing work.

Quadtrees are still everywhere in memory, from Google Maps tiles to game-engine collision detection, but for an index that has to live on disk and stay fast when it overflows RAM, we need something sturdier.

### k-d Trees and BKD Trees

Next comes the binary cousin, the k-d tree.

Instead of splitting on every dimension at once into four quadrants, a k-d tree alternates between them. The first level of the tree splits on the x coordinate, the next level splits on y, the level after that goes back to x, and so on, cycling through one dimension at each step as you descend. What you end up with is a binary tree for multi-dimensional data, balanced as long as you always split at the median, and it was the workhorse for nearest-neighbor search for decades.

That median split is the whole difference from a quadtree, and it's worth making concrete. Picture ten drivers strung along one street, nine of them bunched at the east end and a single straggler out west. A quadtree cuts at the geometric middle of the block, so its first split drops the lone western driver on one side and leaves all nine crammed together on the other. Now the crowded half has to be split again, and again, each cut slicing through mostly empty space to pry the cluster apart. That's the Manhattan problem from before. A k-d tree cuts at the median instead, the fifth driver counting from the west, so the dividing line lands right in the thick of the crowd where the separating actually needs to happen, and five drivers end up on each side however lopsided the street is. Every cut halves the number of points rather than the area, which is what keeps a k-d tree balanced at depth `log(n)` whether you're indexing a packed downtown or an empty stretch of highway.

It inherits the same disk problem as the quadtree, though. It's pointers all the way down, with no clean mapping onto disk pages, which makes it fast in memory and painful the moment it has to live somewhere larger than RAM.

The modern fix is the BKD tree, short for block k-d tree. Rather than one point per node, points get packed into blocks sized to a disk page, and the whole tree is built once from a batch of data. That makes a BKD tree essentially write-once, built for a chunk of data that doesn't change, which is a constraint we'll come back to when we talk about moving drivers.

This is what Elasticsearch uses for its geo fields today. So a geo query in [Elasticsearch](https://www.hellointerview.com/learn/system-design/deep-dives/elasticsearch) is really the same k-d tree idea, repackaged into the kind of disk-friendly, block-structured index a database can lean on.

### R-trees

The R-tree was the first spatial index built from the ground up for on-disk database use, and it solved two problems the earlier trees couldn't.

The first was the problem of shapes. Every index we'd looked at until now assumed your data was a point, something that lives at a single latitude and longitude, like a driver, a pin, or a user's location. Real geographic data isn't always so cooperative. A highway is a line, a county is a polygon, and even a Starbucks, which is itself a point, has a delivery zone that's a polygon. You can't meaningfully drop a county into a single quadtree cell, because a county doesn't sit at one spot, it sprawls across many.

![R-tree](assets/-nWlGG6zpcs1.10h4c-06m_jnm.svg)

The second was the problem of disk, the same constraint that had defeated every structure before it. A database index needs the spatial equivalent of a B-tree, something that stays balanced as the data changes, reads quickly off disk, and updates cheaply every time a driver moves. The pointer-heavy, in-memory structures that came before just weren't going to cut it for something that has to live on disk.

The R-tree's answer was the minimum bounding rectangle. The idea is to wrap every object in the smallest rectangle that fully contains it, with the sides held parallel to the latitude and longitude axes. A point becomes a degenerate rectangle with zero width and height, a highway becomes a long thin sliver, and a county becomes a big sprawling box. Once everything is wrapped, nearby rectangles get grouped inside a larger enclosing rectangle, those groups get enclosed in bigger ones, and the nesting carries all the way up to the root.

What makes this work as a database index is that the tree stays balanced, exactly like a B-tree. Every leaf sits at the same depth, so any query touches the same predictable number of pages, and every node is sized to fit inside a single disk page. Inserts and deletes keep the whole thing balanced by splitting and merging those pages, the same way a regular B-tree does.

Unlike quadtree cells, R-tree rectangles can overlap, and that overlap is the tradeoff to watch. If your query point lands inside two bounding rectangles at once, you have to descend both branches and check both subtrees. A sloppy insertion strategy produces lots of overlap, which means lots of branches to follow, which drags performance down. The fix everyone actually ships is the R*-tree, a refinement that keeps overlap low through smarter insertion heuristics, and those heuristics are what almost every modern R-tree implementation is built on.

R-trees are the workhorse of production spatial indexes. [PostGIS](https://www.hellointerview.com/learn/system-design/deep-dives/postgres) builds its spatial indexes on Postgres's GiST framework, which gives you R-tree-style bounding-box behavior, while SQLite and Oracle Spatial ship their own R-tree variants. If your problem involves real geometry, like "does this delivery zone contain this address" or "does this road cross this county," this is the approach you want.

## 🔑 Encoded Keys

Every spatial tree we just looked at is a custom structure, and they all work, but they're a lot of machinery to carry around. Your database needs special indexing code, special query code, special tooling, and usually a dedicated spatial extension installed before any of it runs.

The encoded-key approach skips the custom tree entirely. Instead, you turn each latitude and longitude into a cell ID or a sortable key that an ordinary index (like a B-tree) can use to narrow the search down to a small patch of the map.

This approach is popular because it reuses infrastructure every database already ships.

### Geohash

Geohash takes decades-old space-filling-curve math and turns it into something you can compute in a few lines of code. A space-filling curve is just a single line threaded through two-dimensional space so that points close on the map stay close along the line.

The idea is simple enough to hold in your head. You divide the whole world into a grid of 32 cells and label each one with a single character. Your location falls into one of them, and that's your first character. Now take that cell and divide it into 32 smaller cells. Your location falls into one of those, and that's your second character. Keep recursing as deep as you want. Each additional character zooms in further, so a five-character geohash is roughly five kilometers across, and nine characters gets you down to about five meters.

![Geohash](assets/Qhm__K-jUKko.0bwsmur9-4sou.svg)

Underneath the string, a geohash is just bits. Each character picks one of 32 options, which is exactly 5 bits, so the string `dr5ru` is 25 bits grouped into five letters for humans to read. Read the same 25 bits straight through as a number and you've got an integer with the same bits in the same order. That's why Redis can store a geohash as a 52-bit integer and Postgres can store it as text, and both indexes behave identically.

The payoff is that keys sharing a prefix are usually near each other. That drops straight out of the construction. Two points share a prefix only if they fell into the same cell at every level that prefix covers, and each extra shared character shrinks that shared cell. If two points share their first five characters, they sit inside the same five-kilometer box, and if they share six, that shrinks to about a kilometer. That predictable locality is what lets you run a proximity query on any sorted index, in any database. `WHERE geohash LIKE 'dr5ru%'` is a regular B-tree prefix scan, the same kind of scan you'd run on any text column.

The same idea shows up in [Redis](https://www.hellointerview.com/learn/system-design/deep-dives/redis) geo commands. When you call `GEOADD`, Redis interleaves the latitude and longitude into a 52-bit geohash integer and stores it as the score in a sorted set. A nearby query becomes a `ZRANGEBYSCORE` over those scores, which is the prefix-scan idea from a moment ago wearing different syntax.

> ⚠️ There's one catch you have to know, because it bites people. Geohashes have edge cases at cell boundaries. Two points a meter apart can land in completely different cells, and get completely different prefixes, if they happen to straddle a boundary. Picture a rider standing right on the edge of cell `dr5ru`. The closest driver might be ten meters away in the neighboring cell `dr5rg`, and a naive prefix scan over `dr5ru` would miss them entirely.

The standard fix is the 3x3 trick. You compute the cell your query point lands in, then walk to the eight neighboring cells, and query all nine as a unit. Now you can't miss anyone within one cell's distance of you, no matter how close to a boundary you are. Then you post-filter the results by exact distance to drop the corners that are technically inside your query window but actually too far away. Almost every encoded-key index in production does some version of this query-the-ring-and-post-filter dance.

![A search on a cell border that reads only its own cell: places inside the radius, just across the border, are missed.](../../../content/visuals/sandbox-geo-cells-proximity-search.svg)

### S2

Geohash works beautifully for a single city, but it starts to hurt across the whole globe, because it treats latitude and longitude as a flat rectangle and the earth isn't flat. A degree of longitude is about 111 kilometers at the equator and shrinks toward zero at the poles, so one geohash cell is a fat square near the equator and a thin sliver up north. At planet scale you want cells of roughly equal area everywhere, and an ordering that respects distance on a sphere instead of a rectangle.

Google's S2 is the spherical cousin of geohash. It wraps the globe in a cube and projects onto the six faces, which lets it carve out cells that stay roughly the same size anywhere on earth, each with a 64-bit hierarchical ID you can truncate to get a parent cell. Because S2 actually understands the sphere, it handles cases a flat grid mangles, like a polygon that crosses the antimeridian (the 180-degree longitude line where coordinates wrap from +180 to -180). It's the cell system underneath MongoDB's 2dsphere index.

### H3

Uber open-sourced H3 and runs it for dispatch and surge pricing. Its twist is hexagons instead of squares. A square cell has two kinds of neighbors. Four sit across its edges, and four sit across its corners, farther away. That lopsidedness makes "everything within N rings of me" queries and heat maps messy. A hexagon has six neighbors, all roughly the same distance away, which is much cleaner for the ring-based analytics Uber runs constantly. Like geohash and S2, each cell is a 64-bit hierarchical ID.

H3 differs in one way that matters. Geohash and S2 lay their cells along a space-filling curve, so a numeric range scan sweeps up a neighborhood in one shot. H3 doesn't, so close IDs aren't reliably close on the map. Instead it hands you cheap grid math to compute the ring of cells around any cell directly, and you look those exact IDs up.

The dispatch pattern falls right out of that. Snap each driver to an H3 cell, say a 200-meter one, and when a rider opens the app, take their cell plus the surrounding ring, grabbing another ring out if you need a wider net. Then you run `WHERE h3_cell IN (list of cell IDs)`, a plain lookup on an ordinary integer index, and post-filter by exact distance. It's all cheap writes and cheap candidate generation with no spatial extension anywhere, which is the shape you want when location updates are arriving constantly.

> 💡 In an interview, you rarely need to name H3 versus S2 versus geohash to score the point. What lands is explaining why a plain index fails on lat/long, then reaching for the boring production option and walking the tradeoff out loud. Name the specific library if you know it, but the reasoning is what tells your interviewer you actually understand the problem.

## 🎤 Which Should You Use?

Most production systems you're likely to reach for fall into one of the two approaches we've covered, a custom spatial tree or an encoded key, and choosing between them comes down to the shape of your data.

```mermaid
graph TB
    D{"What shape is<br/>your data?"}
    D -->|"Geometric:<br/>polygons, roads,<br/>delivery zones"| T["Custom spatial tree"]
    D -->|"Points that<br/>move constantly:<br/>drivers, devices"| E["Encoded cells"]

    subgraph "Custom spatial tree"
        T --> T1["Understands shapes<br/>containment / intersection"]
        T1 --> T2["Needs spatial extension<br/>pricier writes / rebalancing"]
        T2 --> T3["PostGIS · Elasticsearch"]
    end

    subgraph "Encoded cells"
        E --> E1["Cheap writes:<br/>one integer update"]
        E1 --> E2["Query a ring of<br/>neighbor cells"]
        E2 --> E3["Redis · geohash · S2 · H3"]
    end

    T3 --> F["Index hands you candidates →<br/>always post-filter by<br/>exact distance / geometry"]
    E3 --> F

    style D fill:#FFF6C9
    style T fill:#EDE8FA
    style E fill:#EAF5FD
    style T3 fill:#EDE8FA
    style E3 fill:#EAF5FD
    style F fill:#DDF3EC
```

Reach for a custom spatial tree when your data is geometric, full of polygons, roads, delivery zones, and questions of containment or intersection. You need the database to understand shapes, and you're willing to pay for a spatial extension and pricier writes to get it. PostGIS, with its R-tree-style GiST index, is the usual default, and an R-tree handles points, lines, and polygons alike. The catch is writes. Rebalancing rectangles is real work, and the BKD variant Elasticsearch uses is essentially write-once, so neither loves data that churns.

Reach for encoded cells when your data is mostly points that move constantly, like drivers, users, devices, or live locations. Here you care far more about cheap writes and fast candidate generation than about polygon math, and a geohash, S2, or H3 value on an ordinary index gives you exactly that. A moving driver is a single integer update, which is why this approach scales to millions of writes a second. The price you pay is that you're mostly limited to points, and the cell boundaries mean you always query a ring of neighbors rather than one exact cell.

Again, whichever one you land on, the index only ever hands you candidates. It narrows "check every row" down to a small patch of the map, and you still finish the query with exact distance or geometry math on that handful. Once that clicks, the specific library barely matters.

Spatial tree for shapes. Encoded cells for moving points. And always, always post-filter.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **A plain B-tree can't do proximity.** A one-dimensional sort order can't preserve two-dimensional closeness — index on latitude or longitude and you get a strip of the earth with millions of unranked rows, forcing a brute-force distance check on every one.
- **Two families, chosen by data shape.** Custom spatial trees (quadtree → k-d/BKD → R-tree) for geometric data with polygons and containment; encoded keys (geohash, S2, H3) for points that move constantly.
- **The tree lineage is a chain of fixes.** Quadtrees split at the midpoint (deep on dense clusters); k-d trees split at the median (balanced at `log n`); BKD trees pack points into disk-page blocks (but are write-once); R-trees add minimum bounding rectangles for shapes and stay B-tree-balanced on disk.
- **Encoded keys reuse infrastructure you already have.** A geohash prefix scan, a Redis `ZRANGEBYSCORE`, or an `h3_cell IN (...)` lookup all run on an ordinary index — no spatial extension required — and a moving driver is a single integer update.
- **Boundaries always leak, so query the ring.** Points a meter apart can land in different cells with different prefixes, so you query your cell plus its neighbors (the 3×3 / ring trick) and then post-filter.
- **The index only ever gives candidates.** Every structure just turns "check every row" into "check a small patch," and you always finish with exact distance or geometry math. Spatial tree for shapes, encoded cells for moving points, and always post-filter.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · Why can't a normal database index answer "find all drivers within 2 km of this rider"?</summary>

A **B-tree** sorts on one key, so it keeps 20, 21 and 22 together but can't keep two-dimensional neighbors together. Indexing latitude gives a horizontal strip of the earth, longitude a vertical strip, and even a composite index sorts mainly on the first column. The strip still holds millions of rows unranked by distance, so the database falls back to computing distance row by row. The root problem is that a one-dimensional order can't preserve two-dimensional closeness.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What are the two families of spatial index, and which kind of data suits each?</summary>

- **Custom spatial trees** (quadtree, k-d and BKD trees, R-tree) split space into nested regions. They suit **geometric** data, such as polygons, roads and delivery zones, where containment and intersection matter. Example: PostGIS's GiST index.
- **Encoded keys** (geohash, S2, H3) turn each point into one sortable value or cell ID that an ordinary index already handles. They suit **points that move constantly**, such as drivers. Example: Redis `GEOADD`.

The rule of thumb is a spatial tree for shapes and encoded cells for moving points.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What is a space-filling curve, and why does it let a one-dimensional index answer a two-dimensional question?</summary>

A **space-filling curve** is one line threaded through 2D space so that points close along the line are close on the map. Number every cell by its position on the curve and a map region becomes a few ranges of numbers, which a B-tree or sorted set can scan. Geohash follows a **Z-order (Morton)** curve and S2 follows a **Hilbert** curve. The guarantee is one-way: close on the curve means close on the map, but two points close on the map can sit far apart on the curve.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · Explain how geohash works and why shared prefixes mean nearby points.</summary>

Geohash divides the world into 32 cells labeled by one character, then divides your cell into 32 smaller cells for the second character, and so on. Each character is 5 bits of interleaved latitude and longitude. Each extra character zooms in: roughly 5 km across at five characters and about 5 m at nine. Two points share a prefix only if they fell in the same cell at every level, so a longer shared prefix means a smaller shared cell. That lets a plain B-tree prefix scan like `LIKE 'dr5ru%'` act as a proximity query.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · Every spatial index ends with an exact distance calculation. Why is the index alone not enough?</summary>

The index only turns "check every row" into "check a small **candidate set**", a patch of the map. That patch is a box or a set of cells, not a circle, so it contains points that are inside the box but too far away. You **post-filter** the candidates with exact distance or geometry math to get the real answer. PostGIS works the same way: the index compares bounding boxes, then functions like `ST_Intersects` test the real geometry.

</details>

### 🌳 Spatial Trees

<details>
<summary><strong>Q6 · Senior</strong> · Why does a quadtree struggle on real city data, and how does a k-d tree fix it?</summary>

A quadtree always splits a cell at its geometric midpoint, so a dense area like Manhattan keeps getting halved until the points separate. You may need ten or more levels downtown but two in rural Vermont, so latency depends on where you look. A **k-d tree** alternates x and y and splits at the **median**, which halves the number of points instead of the area. That keeps it balanced at depth `log n` however lopsided the data is.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · Quadtrees and k-d trees are fast in memory. Why aren't they used directly as database indexes?</summary>

They are pointer structures, so each node sits at an arbitrary address. In RAM that's cheap, but a database reads fixed-size disk pages, and each pointer hop risks a random read of an unloaded page. The fixes are the **BKD tree** and the **R-tree**. Lucene's BKD tree, which Elasticsearch uses for geo points, stops splitting once a cell is small enough and writes those points as one leaf block on disk, with a small index that points to the blocks. The R-tree stays balanced with page-sized nodes like a B-tree. The BKD tree is write-once per segment, so changed points go into new segments that are later merged.

</details>

<details>
<summary><strong>Q8 · Staff</strong> · Your data is delivery zones (polygons) and roads, and you must answer "which zone contains this address". What index do you pick and what are its costs?</summary>

Use an **R-tree**, typically PostGIS on Postgres's GiST framework. It indexes each object's minimum bounding rectangle, so points, lines and polygons all fit, and the tree stays balanced with page-sized nodes. A query runs in two steps: the index finds zones whose boxes contain the point, then `ST_Contains` tests the real polygon. Costs: rectangles can overlap, so one point may force you down several branches, which the R*-tree reduces with better insertion heuristics. Writes split and merge pages, so it handles constantly moving points less cheaply than encoded keys.

</details>

### 🔑 Encoded Keys and Choosing

<details>
<summary><strong>Q9 · Senior</strong> · A rider stands on the edge of a geohash cell and the nearest driver is 10 m away in the next cell. Your prefix query misses them. What happened and how do you fix it?</summary>

Geohash cells have boundaries, so two points a meter apart can get completely different prefixes. The fix is the **3x3 trick**: compute the query cell, add its eight neighbors, query all nine, then post-filter by exact distance to drop the corners that are inside the window but too far. This only works if a cell is at least as wide as the search radius, which is the follow-up question on choosing precision.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · How do you choose the geohash precision for a 2 km radius search?</summary>

Pick the **longest prefix whose cell is at least as large as the radius**, so the query cell plus its eight neighbors covers the whole circle. For 2 km that is five characters (about 5 km), not six (about 1 km). Too fine a precision and the circle spills past the 3x3 ring, so you need many more cells. Too coarse and the nine cells return far more candidates than you need, which makes the post-filter expensive.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · How does Redis answer a nearby-drivers query?</summary>

`GEOADD` interleaves latitude and longitude into a **52-bit geohash integer** and stores it as the score in a sorted set. `GEOSEARCH` covers the search shape with the center cell plus its eight neighbors, turns each into a score range on the sorted set, then drops members outside the exact radius or box. The appeal is cheap writes, since a moving driver is just one score update. Results come back unsorted unless you pass `ASC`, and areas very near the poles can't be indexed.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · The product wants the 5 nearest drivers, not every driver within 2 km. How does the query change?</summary>

This is a **k-nearest-neighbor** query, which has no fixed radius. With encoded cells, search the rider's cell and its ring, and widen ring by ring until you have at least k candidates. Then search one more ring, because a driver in the next ring can be closer than the farthest one you found, and sort by exact distance. Redis has no unbounded nearest query, so run `GEOSEARCH` with a radius, `ASC` and `COUNT 5`, and widen the radius if fewer than five come back. PostGIS uses the `<->` "order by distance" operator with `ORDER BY ... LIMIT 5`, which the GiST index can serve directly.

</details>

<details>
<summary><strong>Q13 · Staff</strong> · Design nearby-driver dispatch where drivers update their location constantly. Which approach do you choose and why?</summary>

Choose **encoded cells**, such as H3. Snap each driver to a cell (say 200 m), so a location update is a single integer update with no tree rebalancing. When a rider opens the app, take their cell plus the surrounding ring, widen by another ring if needed, run `WHERE h3_cell IN (...)` on an ordinary index, and post-filter by exact distance. The price is that you're mostly limited to points and you always query a ring of cells. A tree would be the pick only if you needed polygon containment.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · One Redis geo key holds every driver in the country and it is getting hot. How do you scale the location index?</summary>

**Shard by geography**: one key per city or per coarse cell, so writes and queries spread across nodes. A query near a shard border must read every shard its ring of cells touches, then merge and post-filter. Drivers who stop sending updates also need removing. A Redis TTL applies to a whole key, not to one sorted-set member, so store a last-seen time and prune old members on a schedule. The trade-off is that a busy city can still be a hot shard, so split hot regions into finer cells.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · Why might a global product choose S2 or H3 over geohash, and what does each give up?</summary>

Geohash treats latitude and longitude as a flat rectangle, but a degree of longitude is about 111 km at the equator and shrinks toward zero at the poles, so cells are fat near the equator and thin slivers up north. **S2** projects the globe onto a cube so cells stay roughly equal in area, and it handles polygons crossing the antimeridian. Its square cells still have two kinds of neighbors, across edges and across corners. **H3** uses hexagons whose six neighbors are all edge neighbors, which suits ring analytics and surge pricing. Its IDs aren't laid along a space-filling curve, so a neighborhood is not one numeric range: you compute the ring of cells with grid math and look those IDs up. Its children also only approximately fit inside their parent.

</details>

### 🪤 Spot the Mistake

Each claim below is a common shortcut about proximity search, and each is wrong or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "Two points that are close together always share a long geohash prefix."</summary>

Only the reverse holds. A long shared prefix means the points are close, but two points a meter apart can share no prefix at all if they sit on opposite sides of a cell boundary, the equator, the prime meridian or the 180° meridian. That is why proximity queries search the neighboring cells too.

</details>

<details>
<summary><strong>M2</strong> · "A composite index on <code>(lat, lng)</code> solves proximity search."</summary>

A composite B-tree sorts by the first column and only breaks ties with the second. A radius query still reads a whole latitude strip and checks the longitude of every row in it. You need a spatial tree or an encoded key that keeps both dimensions together.

</details>

<details>
<summary><strong>M3</strong> · "Redis <code>GEOSEARCH</code> returns the nearest drivers first."</summary>

By default the results are unsorted. Pass `ASC` to sort nearest first. `COUNT n ANY` returns as soon as it finds n matches, so those may not be the n nearest.

</details>

<details>
<summary><strong>M4</strong> · "A geohash cell of a given length is the same size everywhere on Earth."</summary>

Geohash splits degrees, not kilometers. A degree of longitude shrinks from about 111 km at the equator toward zero at the poles, so the same prefix length covers a narrower cell the farther you go from the equator. S2 and H3 exist partly to keep cell areas close to equal.

</details>

<details>
<summary><strong>M5</strong> · "H3 cells nest exactly inside their parent cell, just like S2 cells."</summary>

Hexagons can't be split exactly into seven smaller hexagons, so an H3 parent only approximately contains its seven children. Truncating an H3 index to a coarser resolution is therefore approximate. S2's square cells split exactly into four, so its parent always contains the point.

</details>

### 📖 Sources

- Redis, [GEOADD](https://redis.io/docs/latest/commands/geoadd/) and [GEOSEARCH](https://redis.io/docs/latest/commands/geosearch/). Covers the 52-bit interleaved geohash score, the 1+8 cell search, the pole limit, sorting with `ASC` and `COUNT ... ANY`.
- Wikipedia, [Geohash](https://en.wikipedia.org/wiki/Geohash). Covers the Z-order construction, cell sizes per length, and why close points can share no prefix.
- Michael McCandless (Elastic), [Multi-dimensional points, coming in Apache Lucene 6.0](https://www.elastic.co/blog/lucene-points-6-0). Covers the block k-d tree, its on-disk leaf blocks and its write-once per-segment design.
- PostGIS, [Spatial Indexing](https://postgis.net/workshops/postgis-intro/indexing.html) and [Nearest-Neighbour Searching](https://postgis.net/workshops/postgis-intro/knn.html). Covers R-tree bounding-box indexes on GiST, the two-step filter, and `<->` for k-nearest queries.
- H3 and S2 docs, [H3 vs S2](https://h3geo.org/docs/comparisons/s2), [H3 indexing](https://h3geo.org/docs/highlights/indexing/) and [S2 cell hierarchy](https://s2geometry.io/devguide/s2cell_hierarchy). Covers hexagon vs square neighbors, approximate H3 parent containment, and S2's cube faces, Hilbert curve and 64-bit cell IDs.

## 📚 Related Concepts

- [Database Indexing](../../CoreConcepts/DataIndexing.md) — why B-trees make range scans cheap and why they can't rank by 2D distance.
- [Redis](Redis.md) — the in-memory store whose geo commands (`GEOADD`, `ZRANGEBYSCORE`) implement the geohash-as-sorted-set trick.
- [Elasticsearch](Elasticsearch.md) — uses BKD trees for its geo fields.
- [PostgreSQL](Postgresql.md) — PostGIS builds R-tree-style spatial indexes on Postgres's GiST framework.
- [Data Structures for Big Data](DataStructuresForBigData.md) — companion tour of specialized indexing structures.
- [Sharding](../../CoreConcepts/Sharding.md) — geographic sharding pairs naturally with spatial partitioning of location data.
