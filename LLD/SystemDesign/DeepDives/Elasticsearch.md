# 🔍 Elasticsearch

> **Overview**: Elasticsearch is a purpose-built, distributed search engine for problems that outgrow a database's full-text index — search, sorting, filtering, ranking, faceting, and geospatial queries at scale. This deep dive tackles two angles: how to *use* Elasticsearch (documents, indices, mappings, the REST API, sorting, and pagination) and how it *works* under the hood (cluster architecture, Lucene segments, inverted indexes, doc values, and query planning).

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [Basic Concepts](#basic-concepts)
- [Basic Use](#basic-use)
- [How it works](#how-it-works)
- [Cluster Architecture](#cluster-architecture)
- [In Your Interview](#in-your-interview)
- [References](#references)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

Learn about how you can use Elasticsearch to solve a large number of problems in System Design.

Watch the author walk through the problem step-by-step

Watch the author walk through the problem step-by-step

Many system design problems will involve some aspect of search and retrieval: I've got a lot of "things" and I want to be able to find the right one(s). While most database systems are pretty good at this (e.g. Postgres with a full-text index is sufficient for many problems!), at a certain scale or level of sophistication you'll want to bring out a purpose-built system. And usually this involves a lot of similar requirements like sorting, filtering, ranking, faceting, etc. Enter one of the most well-known search engines: **Elasticsearch**.

From an interview perspective, this deep dive will tackle two different angles to understanding Elasticsearch:

1. First, you'll learn how to _use_ Elasticsearch. This will give you a powerful tool for your arsenal. Rarely are you going to find a search and retrieval question which is too complex for Elasticsearch. If you're interviewing for a startup or interviewing at a product architecture-style interview, knowing Elasticsearch will help. You can skip this section if you've used it before!
2. Secondly, you'll learn how Elasticsearch _works_ under the hood. As an incredible piece of distributed systems engineering, Elasticsearch brings together a lot of different concepts which can be used even outside search and retrieval problems. And some gnarly interviewers (I'm not the only one, I promise!) might ask you to pretend Elasticsearch doesn't exist and explain some of the top-level concepts yourself. This is more common for infra- heavy roles, particularly at cloud companies.

Elasticsearch is an enormous project built over more than a decade so there's a ton of features and functionality that we won't cover here, but we'll try to cover important bits in as we dig all the way in to this project. Off we go.

## 🧒 Layman's Explanation

Imagine a colossal library with a search desk. The **documents** are the books. A card catalog lists each word and the books that contain it, so finding "lazy" is a lookup instead of a walk down every shelf (the **inverted index**). A second catalog lists just the price of every book, so sorting needs no pulling books off shelves (**doc values**). The collection is split across several buildings (**shards**), the busiest buildings have identical copies (**replicas**), and the front-desk librarian sends your request to the right buildings and merges their answers into one ranked list (the **coordinating node**).

```mermaid
flowchart LR
    A["Visitor request<br/>(search query)"] --> B["Front-desk librarian<br/>(coordinating node)"]
    B --> C["Buildings<br/>(shards)"]
    B --> D["Spare copies<br/>(replicas)"]
    C --> E["Word to books card catalog<br/>(inverted index)"]
    C --> F["Price list per book<br/>(doc values)"]
    style B fill:#90EE90
    style C fill:#e1f5ff
    style D fill:#e1f5ff
    style E fill:#FFE4B5
    style F fill:#FFE4B5
```

## 🔑 Basic Concepts

Let's start with names. The important concepts of Elasticsearch from a client perspective are documents, indices, mappings, and fields.

![Key Concepts](assets/okBhfQTTFwn1.1plmb-s5zedl1.svg)

### Documents

**Documents** are the individual units of data that you're searching over. A "document" doesn't have to be a website or a blog post, so don't get too hung up on the terminology. Just think of it like any JSON object. Like books in our bookstore:

```
{
  "id": "XYZ123",
  "title": "The Great Gatsby",
  "author": "F. Scott Fitzgerald",
  "price": 10.99,
  "createdAt": "2024-01-01T00:00:00.000Z"
}
```

### Indices

An **index** is a collection of documents. Each document is associated with a unique ID and a set of fields, which are key-value pairs that contain the data you're searching over. Think of an index as a database table. Searches happen against these indices and return document results which match the search criteria.

> Note this terminology overloads the more general term "index" which is often used to describe auxilary data structures which make searches faster. We'll try to clarify which "index" we're talking about to avoid confusion.

We'll create an index for our books, but we might have indexes for any number of different entities relevant to our business. Reviews, users, orders, etc.

### Mappings and Fields

Finally, a **mapping** is the schema of the index. It defines the **fields** that the index will have, the data type of each field, and any other properties like how the field is processed and indexed. You can put whatever data you want in the document, but the mapping determines which fields are searchable and what type of data they contain.

These types can be arbitrarily complex. For example, you can nest objects and arrays within your documents, use special geospatial types like `geo_point` and `geo_shape`, define custom analyzers, or even use embeddings for semantic search. We won't go into all of these but if you suspect you'll need something else for search, there's a solid chance Elasticsearch already has you covered.

Here's an example of a mapping:

```
{
  "properties": {
    "id": { "type": "keyword" },
    "title": { "type": "text" },
    "author": { "type": "text" },
    "price": { "type": "float" },
    "createdAt": { "type": "date" }
  }
}
```

The mapping is crucial because it tells Elasticsearch how to interpret the data you're storing. For example, in the mapping above we define `id` as a `keyword` type. This means that the `id` field is treated as a whole value rather than as a string that can be tokenized. This is important because it allows for more efficient searching and sorting. While I'm usually looking up a single value of `id` (think: hash table!), searches against `title` might include queries that try to see whether a given title _contains_ a certain value (think: reverse index!).

Mappings also have some important implications on the performance of your cluster: if you include a lot of fields in your mapping that aren't actually used in search, this increases the memory overhead of each index. This can lead to performance issues and increased costs. Say you have a `User` object with 10 fields, but you only allow searching by 2 of them. If you map the entire object, you're wasting memory on the 8 fields that you're not using. This is notable because a lot of the control that you will exert over query performance depends on adjustments to the mapping and various cluster parameters. We'll touch on that later.

## 🔌 Basic Use

Next, let's walk through a series of operations to create an index, store some data, and perform a search to get an idea of the essential functionality. Elasticsearch has a nice, clean REST API that makes it easy to perform these operations although there are plenty of GUIs and clients available.

### Create an Index

A simple PUT request will create an index with a dynamic mapping, 1 shard, and 1 replica. These are parameters you can update after the index is created.

```
// PUT /books
{
  "settings": {
    "number_of_shards": 1,
    "number_of_replicas": 1
  }
}
```

### Set a Mapping

If dynamic mapping isn't appropriate (maybe most of the fields in my data aren't searchable), I can set a mapping for the index up front. This lets Elasticsearch know that certain fields should be treated as searchable and what types to expect in those fields.

```
// PUT /books/_mapping
{
  "properties": {
    "title": { "type": "text" },
    "author": { "type": "keyword" },
    "description": { "type": "text" },
    "price": { "type": "float" },
    "publish_date": { "type": "date" },
    "categories": { "type": "keyword" },
    "reviews": {
      "type": "nested",
      "properties": {
        "user": { "type": "keyword" },
        "rating": { "type": "integer" },
        "comment": { "type": "text" }
      }
    }
  }
}
```

Here I've pre-registered the fields I want to be searchable for my bookstore. When I add documents, Elasticsearch will extract values for these fields and index them so that they're ready to be searched.

Mappings can be very complex and can change over time as you add more data and new use cases emerge. As one example, note the nested review field. In this case, each review is a nested document with its own fields. This is different from a flat structure where each review is a separate document.

> Your decision of whether to nest reviews within the individual books largely depends on the data update and query patterns and is fair game for a picky interviewer. If reviews are infrequently updated and frequently queried, it may be more efficient to nest them within the book documents. Otherwise you'll probably want to create a separate index for reviews. Think of this like the normalization/denormalization tradeoff that might be familiar if you've worked with SQL databases.

### Add Documents

So I got an index and a mapping, great. Next, I need to add documents to the index! This is a simple HTTP POST to the /_doc endpoint.

```
// POST /books/_doc
{
  "title": "The Great Gatsby",
  "author": "F. Scott Fitzgerald",
  "description": "A novel about the American Dream in the Jazz Age",
  "price": 9.99,
  "publish_date": "1925-04-10",
  "categories": ["Classic", "Fiction"],
  "reviews": [
    {
      "user": "reader1",
      "rating": 5,
      "comment": "A masterpiece!"
    },
    {
      "user": "reader2",
      "rating": 4,
      "comment": "Beautifully written, but a bit sad."
    }
  ]
}
```

If I want to add another, I can make another request.

```
// POST /books/_doc
{
  "title": "To Kill a Mockingbird",
  "author": "Harper Lee",
  "description": "A novel about racial injustice in the American South",
  "price": 12.99,
  "publish_date": "1960-07-11",
  "categories": ["Classic", "Fiction"],
  "reviews": [
    {
      "user": "reader3",
      "rating": 5,
      "comment": "Powerful and moving."
    }
  ]
}
```

Each of these requests will return a document ID along with data about how the document was persisted across the cluster.

```
{
  "_index": "books",
  "_id": "kLEHMYkBq7V9x4qGJOnh",
  "_version": 1, // NOTE!
  "result": "created",
  "_shards": {
    "total": 2,
    "successful": 1,
    "failed": 0
  },
  "_seq_no": 0,
  "_primary_term": 1
}
```

Take special note of that `_version` field. This is a special field that Elasticsearch uses to ensure the document can be updated atomically.

### Updating Documents

Updating a document is similar to creating a document, but you need to specify the document ID in the URL. We _can_ raise our price by specifying the entire document:

```
// PUT /books/_doc/kLEHMYkBq7V9x4qGJOnh
{
  "title": "To Kill a Mockingbird",
  "author": "Harper Lee",
  "description": "A novel about racial injustice in the American South",
  "price": 13.99,
  "publish_date": "1960-07-11",
  "categories": ["Classic", "Fiction"],
  "reviews": [
    {
      "user": "reader3",
      "rating": 5,
      "comment": "Powerful and moving."
    }
  ]
}
```

And this might be appropriate in some instances, but it can be risky! If another process is updating the same document concurrently, you could overwrite their changes.

If we want to guard against this we can use the `_version` field from above to specify that we only want to update the document if the version matches. The following request will only update the document if the version is 1. Otherwise it will throw an error.

```
// PUT /books/_doc/kLEHMYkBq7V9x4qGJOnh?version=1
...
```

These errors give clients an opportunity to handle the conflict and retry the request, a simple example of [optimistic concurrency control](https://en.wikipedia.org/wiki/Optimistic_concurrency_control).

Finally, the `_update` endpoint (note POST) allows you to update some fields of a document without having to fetch the entire document.

```
// POST /books/_update/kLEHMYkBq7V9x4qGJOnh
{
  "doc": {
    "price": 14.99
  }
}
```

It may be obvious why this would be useful for clients, but remember that Elasticsearch is distributed, asynchronous, and concurrent. Your request is potentially sent to many different nodes and the requests can arrive out of order. Being explicit about the update semantics makes sure that the updates happen as you expect.

> Take note of some of these mechanics for the API design questions of your interview. Some companies and interview types go dramatically deeper on API design and learning from popular open source projects is a great way to develop your skills.

### Search

Ok, so we've got an index with documents, how do we actually search for them? Elasticsearch makes this straightforward! The Elasticsearch query syntax is very similar to that of SQL, and it's also JSON based which makes it very easy to work with.

A simple query might be to search for books with "Great" in the title:

```
// GET /books/_search
{
  "query": {
    "match": {
      "title": "Great"
    }
  }
}
```

> Is this a body in a GET request? Yes and no. Elasticsearch will respond to GET requests with bodies, or if you're dealing with a pedantic proxy you'll need to pack this object into the query string or use the POST endpoint. I've written it this way to make it more readable.

We can also search for books with "Great" in the title that are priced less than 15 dollars:

```
// GET /books/_search
{
  "query": {
    "bool": {
      "must": [
        { "match": { "title": "Great" } },
        { "range": { "price": { "lte": 15 } } }
      ]
    }
  }
}
```

Finally, we can search within our nested "reviews" field for books with an "excellent" review:

```
// GET /books/_search
{
  "query": {
    "nested": {
      "path": "reviews",
      "query": {
        "bool": {
          "must": [
            { "match": { "reviews.comment": "excellent" } },
            { "range": { "reviews.rating": { "gte": 4 } } }
          ]
        }
      }
    }
  }
}
```

The response might look like this:

```
{
  "took": 7,
  "timed_out": false,
  "_shards": {
    "total": 5,
    "successful": 5,
    "skipped": 0,
    "failed": 0
  },
  "hits": {
    "total": {
      "value": 2,
      "relation": "eq"
    },
    "max_score": 2.1806526,
    "hits": [
      {
        "_index": "books",
        "_type": "_doc",
        "_id": "1",
        "_score": 2.1806526,
        "_source": {
          "title": "The Great Gatsby",
          "author": "F. Scott Fitzgerald",
          "price": 12.99
        }
      },
      {
        "_index": "books",
        "_type": "_doc",
        "_id": "2",
        "_score": 1.9876543,
        "_source": {
          "title": "Great Expectations",
          "author": "Charles Dickens",
          "price": 10.50
        }
      }
    ]
  }
}
```

We're utilizing the mapping and applying a series of constraints/filters to the data to get our results. The results contain both the document ids of the matching books, scores based on relevance (more on this in a second), and the source documents (in this case, my books JSON) if I didn't explicitly specify otherwise.

### Geospatial Search

One of Elasticsearch's most powerful (and interview-relevant) capabilities is its native support for geospatial data. If you're designing something like Yelp, Uber, or any location-based service, this is where Elasticsearch really shines compared to a traditional relational database.

Elasticsearch supports two primary geospatial field types:

- **`geo_point`**: Stores a single latitude/longitude pair. Use this for things like restaurant locations, user check-ins, or delivery addresses.
- **`geo_shape`**: Stores arbitrary geometries — polygons, lines, circles, bounding boxes. Use this for delivery zones, city boundaries, or service coverage areas.

To use geospatial search, you first need to define the field type in your mapping:

```
{
  "properties": {
    "name": { "type": "text" },
    "location": { "type": "geo_point" },
    "delivery_zone": { "type": "geo_shape" }
  }
}
```

Then when you add a document, include the coordinates:

```
// POST /restaurants/_doc
{
  "name": "Joe's Pizza",
  "location": { "lat": 40.7128, "lon": -74.0060 },
  "delivery_zone": {
    "type": "polygon",
    "coordinates": [[[-74.01, 40.71], [-74.00, 40.71], [-74.00, 40.72], [-74.01, 40.72], [-74.01, 40.71]]]
  }
}
```

Now you can run geospatial queries. The most common is `geo_distance`, which finds documents within a radius of a point:

```
// GET /restaurants/_search
{
  "query": {
    "geo_distance": {
      "distance": "5km",
      "location": { "lat": 40.7128, "lon": -74.0060 }
    }
  }
}
```

You can combine this with other filters in a `bool` query — find Italian restaurants within 2 miles, sorted by rating. That's exactly the kind of multi-faceted search that makes Elasticsearch a natural fit for location-based applications.

Under the hood, Elasticsearch uses a combination of geospatial indexing strategies — including [geohashes](https://en.wikipedia.org/wiki/Geohash), [BKD trees](https://www.hellointerview.com/learn/system-design/deep-dives/proximity-search#k-d-trees-and-bkd-trees) (a variant of k-d trees optimized for block storage), and R-tree-like structures — to make these queries fast even across millions of documents. The `geo_point` type specifically uses a BKD tree to index coordinates, which allows Elasticsearch to efficiently narrow the search space in two dimensions without the limitations of a standard B-tree index on latitude and longitude separately.

### Sort

Once we've narrowed down the results to a set of books that we think are interesting, how do we sort them so that our users get the best results at the top of the page?

Sorting is a crucial feature in Elasticsearch that allows you to order your search results based on specific fields.

#### Basic Sorting

To sort results, you can use the `sort` parameter in your search query. Here's a basic example that sorts books by price in ascending order:

```
// GET /books/_search
{
  "sort": [
    { "price": "asc" }
  ],
  "query": {
    "match_all": {}
  }
}
```

You can also sort by multiple fields. For instance, to sort by price ascending and then by publish date descending:

```
// GET /books/_search
{
  "sort": [
    { "price": "asc" },
    { "publish_date": "desc" }
  ],
  "query": {
    "match_all": {}
  }
}
```

#### Sorting by Script

Elasticsearch also allows sorting based on custom scripts (using the "Painless" scripting language). This is useful when you need to sort by a computed value. Here's an example that sorts books by a discounted price (10% off) - which you would never do because the sort order is identical:

```
// GET /books/_search
{
  "sort": [
    {
      "_script": {
        "type": "number",
        "script": {
          "source": "doc['price'].value * 0.9"
        },
        "order": "asc"
      }
    }
  ],
  "query": {
    "match_all": {}
  }
}
```

#### Sorting on Nested Fields

When dealing with nested fields, you need to use a nested sort. This ensures that the sort values come from the same nested object. Here's how you might sort books by their highest review rating:

```
// GET /books/_search
{
  "sort": [
    {
      "reviews.rating": {
        "order": "desc",
        "mode": "max",
        "nested": {
          "path": "reviews"
        }
      }
    }
  ],
  "query": {
    "match_all": {}
  }
}
```

#### Relevance-Based Sorting

If we don't specify a sort order, Elasticsearch sorts results by relevance score (`_score`). This is configurable, but the default scoring algorithm is related closely to [TF-IDF](https://en.wikipedia.org/wiki/Tf%E2%80%93idf) (Term Frequency-Inverse Document Frequency).

> If you haven't already heard about TF-IDF, it's worth 10 minutes of your time to learn about it as it's useful in a wide variety of contexts!

### Pagination and Cursors

Our last concern after specifying how we filter and sort our results is how to get them back to the user, basically how we can paginate them. Pagination in Elasticsearch allows you to retrieve a subset of search results, typically used to display results across multiple pages. While we need to determine how we're going to specify the results on each page (either by number or by filtering criteria), we also need to consider whether we want to maintain state or re-run our search query on every page/request.

#### From/Size Pagination

This is the simplest form of pagination, where you specify:

- `from`: The starting index of the results
- `size`: The number of results to return

Example query:

```
// GET /my_index/_search
{
  "from": 0,
  "size": 10,
  "query": {
    "match": {
      "title": "elasticsearch"
    }
  }
}
```

However, this method becomes inefficient for deep pagination (e.g., beyond 10,000 results) due to the overhead of sorting and fetching all preceding documents. The cluster needs to retrieve and sort all these documents on each request, which can be prohibitively expensive.

#### Search After

This method is more efficient for deep pagination. It uses the sort values of the last result as the starting point for the next page. With these values we can restrict each page to only fetch the documents that come after the last document of the previous page, progressively restricting the search set.

Example:

```
// GET /my_index/_search
{
  "size": 10,
  "query": {
    "match": {
      "title": "elasticsearch"
    }
  },
  "sort": [
    {"date": "desc"},
    {"_id": "desc"}
  ],
  "search_after": [1463538857, "654323"]
}
```

The `search_after` parameter uses the sort values from the last result of the previous page. Here's how it works:

1. In your initial query, you don't include the `search_after` parameter.
2. From the results of your initial query, you take the sort values of the last document.
3. These sort values become the `search_after` parameter for your next query.

In the example above:

- `1463538857` is a timestamp (the `date` field's value for the last document in the previous page).
- `"654323"` is the `_id` of the last document in the previous page.

By providing these values, Elasticsearch knows exactly where to start for the next page, making it very efficient even for deep pagination. This approach ensures that:

- You don't miss any documents added in subsequent pages (even if new documents are added between requests).
- You don't get duplicate results across pages.

However, it requires maintaining state on the client side (remembering the sort values of the last document), and it doesn't allow random access to pages - you can only move forward through the results. This style of pagination also risks missing documents in prior pages if the underlying data is updated or deleted.

#### Cursors

Cursors in Elasticsearch provide a stateful way to paginate through search results, solving the problem of the documents shifting underneath you. Cursors maintain consistency across paginated requests, and thus require a lot more overhead than the pagination methods we've already discussed.

Elasticsearch uses the `point in time` (PIT) API in conjunction with `search_after` for cursor-based pagination:

1. **Create a PIT**:

```
// POST /my_index/_pit?keep_alive=1m
```

This returns a PIT ID.

1. **Use the PIT in searches**:

```
// GET /_search
{
  "size": 10,
  "query": {
    "match": {
      "title": "elasticsearch"
    }
  },
  "pit": {
    "id": "46To...",
    "keep_alive": "1m"
  },
  "sort": [
    {"_score": "desc"},
    {"_id": "asc"}
  ]
}
```

1. **For subsequent pages, add `search_after`**:

```
// GET /_search
{
  "size": 10,
  "query": {
    "match": {
      "title": "elasticsearch"
    }
  },
  "pit": {
    "id": "46To...",
    "keep_alive": "1m"
  },
  "sort": [
    {"_score": "desc"},
    {"_id": "asc"}
  ],
  "search_after": [1.0, "1234"]
}
```

1. **Close the PIT when done**:

```
// DELETE /_pit
{
  "id" : "46To..."
}
```

Using PITs with `search_after` provides a consistent view of the data throughout the pagination process, even if the underlying index is being updated.

## 🔬 How it works

Woo! So now that you have a basic understanding of how you might use Elasticsearch as a client, the natural next step for us is to dive into how it works under the covers. How are each of these operations implemented?

Elasticsearch can be thought of as a high-level orchestration framework for Apache Lucene, the highly optimized low-level search library. Elasticsearch handles the distributed systems aspects: cluster coordination, APIs, aggregations, and real-time capabilities while the "heart" of the search functionality is handled by Lucene.

There's enough here to talk for hours so let's start with the high-level architecture of an Elasticsearch cluster and then we'll dive into some of the most interesting bits of indexing and searching.

## 🏗️ Cluster Architecture

### Node Types

Elasticsearch is a _distributed_ search engine. When you spin up an Elasticsearch cluster, you're actually spinning up multiple nodes. Nodes can be of 5 types which are specified when the instance is started.

- **Master Node** is responsible for coordinating the cluster. It's the only node that can perform cluster-level operations like adding or removing nodes, and creating or deleting indices. Think of it like the "admin".
- **Data Node** is responsible for storing the data. It's where your data is actually stored. You'll have lots of these in a big cluster.
- **Coordinating Node** is responsible for coordinating the search requests across the cluster. It's the node that receives the search request from the client and sends it to the appropriate nodes. This is the frontend for your cluster.
- **Ingest Node** is responsible for data ingestion. It's where your data is transformed and prepared for indexing.
- **Machine Learning Node** is responsible for machine learning tasks.

These nodes work together in pretty straightforward ways. Here's a sequence diagram of Ingest nodes loading data into Data nodes which are then queried via Coordinating Nodes:

![Sequence Diagram](assets/I7XKBqcT23LD.0tnu180chncdl.svg)

Every instance of Elasticsearch can be of multiple types, and the type is determined by the node's configuration. For example, an instance can be configured to be a master-eligible node AND coordinating node. In more sophisticated deployments, you might have dedicated hosts for each of these types (e.g. your ingest node host might be CPU bound and have many processors while your data node host might have high disk I/O or more memory).

Each of these node types also has specializations. As an example, data nodes can be hot, warm, cold, or frozen depending on how likely the data is to be queried (e.g. recent or not) and whether it can change.

When the cluster starts, you'll specify a list of seed nodes (these are master-eligible) which will perform a leader election algorithm to choose a master for the cluster. Only one node should be the active master at a time, while the other master-eligible nodes are on standby.

While ingest and coordinating nodes are interesting, data nodes are where the magic of search happens, so let's start there.

### Data Nodes

The primary function of data nodes is to store documents and make them rapidly searchable. Elasticsearch does this by separating the raw `_source` data (remember seeing this in our search results above?) from Lucene indexes that are used in search. You can think of it like having a separate document database.

Requests proceed in two phases: first the "query" phase is when the relevant documents are identified using the optimized index data structures and the "fetch" phase is when those document IDs are (optionally) pulled from the nodes.

> The ideal queries are ones that can be answered without ever touching the source documents, sometimes by pulling the relevant data into the index via included fields.

Data nodes house our `indices` (from earlier) which are comprised of `shards` and their `replicas`. Inside those shards are Lucene indexes which are made up of Lucene segments.

![Elasticsearch Russian Dolls](assets/rjnk9srH8N2F.1mlqyq4nb9bn8.svg)

`Shards` allows Elasticsearch to split data (and the accompanying indexes) across hosts. This allows Elasticsearch to distribute both your documents and the corresponding index structures across multiple nodes in your cluster, which significantly improve performance and scalability.

Searches will be executed across all relevant shards in parallel, and the results will be merged and sorted by the coordinating node. Queries are generally executed on the coordinating node, which then distributes the query to the appropriate shards.

The two-phase query/fetch execution looks like this:

```mermaid
sequenceDiagram
    participant C as Client
    participant Co as Coordinating<br/>Node
    participant S as Shards<br/>(parallel)
    Note over Co,S: Query phase — identify matching docs
    C->>Co: Search request
    Co->>S: Distribute query to relevant shards
    S-->>Co: Matching doc IDs + scores
    Co->>Co: Merge & sort results
    Note over Co,S: Fetch phase — pull the actual docs
    Co->>S: Fetch _source for top doc IDs
    S-->>Co: Source documents
    Co-->>C: Ranked results
```

> 💡 The ideal query never reaches the fetch phase at all — if every field you need is already pulled into the index, the query phase alone answers the request without touching the `_source` documents.

A `replica` is an exact copy of a shard. Elasticsearch allows you to create one or more copies of your index's shards, which are called replica shards, or just replicas.

Replicas serve two primary purposes: high availability and increased throughput. If our shard can handle `X` TPS, then by having `Y` replicas we can handle `X * Y` TPS (all other things equal).

The coordinating node can leverage replicas to improve search performance by distributing search requests across all available shard copies (primary and replica), effectively load balancing the search workload across the cluster.

Lastly, Elasticsearch shards are 1:1 with Lucene indexes. Remember earlier that Lucene is the low-level, highly optimized search library at the heart of Elasticsearch. Many of the operations that Elasticsearch needs to perform with shards (merging, splitting, refreshing, searching) are actually proxy operations on the Lucene indexes underneath.

At this point we can start to oversimplify Elasticsearch like a bunch of availability and scalability on top of a big bag of Lucene indexes.

#### Lucene Segment CRUD

Lucene indexes are made up of `segments`, the base unit of our search engine. Segments are **immutable** containers of indexed data. Let that word sink in for one second before we continue. Don't we need to be able to update, add, and delete documents from our Elasticsearch index?

![Lucene Segments](assets/vYcrULgKT4uk.0bvrzw0gsfqo2.svg)

The way that Lucene indexes work is by batching writes and constructing segments. When we insert a document, we don't immediately store it in the index. Instead, we add it to a segment. When we have a batch of documents, we construct a segment and flush it out to disk.

When segments get too numerous, we can merge them: we create a new segment from the segments we want to merge and remove the previous segments.

Deletions are tricky: each segment actually has a set of deleted identifiers. When a segment is queried for data against a deleted document, it pretends it doesn't exist - but the data is still there! During merge operations, the merged segments clean up deleted documents.

Finally for update events we don't actually update the segment. Instead, we _soft_ delete the old document and insert a new document with the updated data. That old document gets cleaned up on segment merge events later. This makes deletions super fast but have some lasting performance penalties until we merge and clean up those segments. Ideally we're not doing it a lot!

> Note here that updates actually have worse performance than insertions because we need to handle the bookkeeping of soft deletions. This is part of why Elasticsearch isn't a great fit for data that is rapidly updating.

This immutable architecture carries a number of benefits for Lucene:

1. Improved write performance: New documents can be quickly added to new segments without modifying existing ones.
2. Efficient caching: Since segments are immutable, they can be safely cached in memory or on SSD without worrying about consistency issues.
3. Simplified concurrency: Read operations don't need to worry about the data changing mid-query, simplifying concurrent access.
4. Easier recovery: In case of a crash, it's easier to recover from immutable segments as their state is known and consistent.
5. Optimized compression: Immutable data can be more effectively compressed, saving disk space.
6. Faster searches: The immutable nature allows for optimized data structures and algorithms for searching.

However, this design also introduces some challenges, such as the need for periodic segment merges and the temporary increased storage requirements before cleanup operations. Elasticsearch and Lucene have sophisticated mechanisms to manage these trade-offs effectively.

> These kind of design decisions (how to use immutability to your advantage) are a big consideration in data-heavy infrastructure system design interviews! Hopefully they're inspiring some ideas for how you think about other systems you might build.

#### Lucene Segment Features

Segments aren't just dumb containers of document data, they also house highly-optimized data structures relevant for search operations. Two of the most important ones are the `inverted index` and `doc values`.

If Lucene is the heart of Elasticsearch, the `inverted index` is the heart of Lucene. Fundamentally, if you want to make finding things fast you have two options:

1. You can organize your data according to how you want to retrieve it. If you wanted to look up specific instances, a poor choice would be a table which you need to scan through every item (`O(n)`), a better one would be a sorted list (`O(log(n))`), and the best strategy would be a hash table (`O(1)`).
2. You can copy your data and organize the copy like (1).

Let's pretend we have 1 billion books, a small number of which the title contains the word "lazy". We want to create some code that can find all the books that contain the word "lazy" as fast as possible. How might we do this?

![Inverted Index](assets/cJEd5EhLm6bO.1itaizv478-c2.svg)

An inverted index is a data structure used to store mapping from content, such as words or numbers, to its locations in a database, or in this case, documents. This is what makes keyword search with Elasticsearch fast. It lists every unique word that appears in any document and identifies all the documents each word occurs in. In this case, a map from strings like "lazy" to the documents that contain that token (above, documents #12 and #53).

Now instead of having to scan every document to find the documents that contain the word "lazy", we can just look up the inverted index and find the documents that contain the word "lazy" in constant time.

We've exploited (1) and (2) above - by creating copies of our data and cleverly arranging it, we turn an `O(n)` scan into an `O(1)` lookup. Clever!

Now, what if we want to sort all _those_ results by price? This is where `doc values` come in. While the documents contain a bunch of other fields like author, title, etc. we really want to get only the price for all the matched results. This is a very common problem for row-oriented databases like relational databases! Even though I only need to access a single column, I need to read the entire row and index into it.

The secret to the performance of analytics workhorses like Spark or AWS's Redshift is they use a columnar format to store data in contiguous chunks of memory. When you query a column, you're really just reading a contiguous chunk of memory. The `doc values` structure does just this with a columnar, contiguous representation of a single field for all documents across the segment. Our `inverted index` gives us the mapping of tokens to documents, and `doc values` give us the data we need to perform that final sort.

### Coordinating Nodes

Remember that we talked about how Elasticsearch is a distributed system? Coordinating nodes are responsible for taking requests from end clients and coordinating their execution across the cluster. They are the entry point for a user request and are responsible for parsing the query, determining which nodes are responsible for the query, and returning the results to the user.

One of the most important steps in execution on a coordinating node is query planning. **Query planners** are algorithms that determine the most efficient way to execute a search query. After a query is parsed by the coordinating node, the query planner evaluates how to best retrieve the relevant documents. This involves deciding whether to use an inverted index, determining the best order to execute parts of the query, and orchestrating how results from multiple nodes should be combined.

#### Order Optimization

Let's talk about this in simple terms. You are searching through millions of documents for the string "bill nye". In your inverted index, "bill" has millions of entries and "nye" has a few hundred. How might you go about this?

1. You could generate a hash set of all the documents that contain "nye" and then scan over the documents that contain "bill" looking for an intersection, then do a string search for "bill nye"
2. You could generate a hash set of all the documents that contain "bill" and then scan over the documents that contain "nye" looking for an intersection, then do a string search for "bill nye".
3. You could load all the documents that contain "nye" and do a string search for "bill nye".
4. You could load all the documents that contain "bill" and do a string search for "bill nye".
5. ...

There are lots of options! And the difference in performance between these options can vary by orders of magnitude.

By keeping statistics on the types of fields that are present, the keywords that are popular, and the length of documents, Elasticsearch's query planner will choose between options so as to minimize the time it takes to return results to the user. This optimization is crucial for maintaining performance as the size and complexity of datasets grow.

> If you're dealing with an infrastructure-style system design interview, these questions should be familiar to you. Query planners, by adding a layer of statistics and an indirection allow the system to dynamically respond to the data in the index. Being able to handle data dependence is why database systems in general tend to be so powerful!

## 🎤 In Your Interview

Elasticsearch should fit obviously into many system design interview questions. Anything that involves complex searches is probably a good candidate. The majority of the time Elasticsearch is invoked in interviews it will be attached via Change Data Capture (CDC) to an authoritative data store like Postgres or DynamoDB.

```mermaid
graph LR
    W[Writes] --> DB[(Authoritative Store<br/>Postgres / DynamoDB)]
    DB -->|Change Data Capture| CDC[CDC Pipeline]
    CDC -->|denormalize + index| ES[(Elasticsearch<br/>search / filter / sort)]
    R[Search Reads] --> ES

    style DB fill:#EAF5FD
    style CDC fill:#FFF6C9
    style ES fill:#DDF3EC
```

> ⚠️ The authoritative data lives in Postgres or DynamoDB, **not** in Elasticsearch. Because the search index is eventually consistent and fed asynchronously, failures in the CDC sync pipeline cause drift between the two stores — one of the most common sources of bugs when using Elasticsearch.

### Using Elasticsearch

Some things to keep in mind when using Elasticsearch in your interview:

1. It's usually not a good idea to use Elasticsearch as your database. It's a search engine first and foremost, and while it's incredibly powerful it's not meant to replace a traditional database. Earlier versions of Elasticsearch had a lot of issues with consistency and durability, and many of the issues that plagued CouchDB are issues that have plagued Elasticsearch. All to say: if you need the data to persist, put it somewhere else.
2. Elasticsearch is designed for read-heavy workloads. If you're dealing with a write-heavy system, you might want to consider other options or implement a write buffer. While it might be convenient that you can add field for e.g. the number of likes on a post or impression counts, there's a lot of reasons this will cause ElasticSearch to struggle.
3. Ensure you account for the eventual consistency model of Elasticsearch. Your results _will_ be stale, sometimes significantly. If your use-case can't tolerate this, you may need to consider alternatives.
4. Elasticsearch is _not_ a relational database. You'll want to denormalize your data as much as possible to make search queries efficient. This may require some additional transformation logic on the write side to make it happen. You should aim for your results to be provided by 1 or 2 queries.
5. Not all search problems require it! If your data is small (< 100k documents) or doesn't change often, there are many other and faster solutions. See if a simple query against your primary data store is sufficient and only consider Elasticsearch if you find that to be insufficient.
6. You need to be careful you're keeping Elasticsearch in sync with the underlying data. Failures in synchronization can lead to drift and are a common source of bugs with Elasticsearch.

Remember, while Elasticsearch is a powerful tool, it's not a silver bullet. Be prepared to justify why you're choosing Elasticsearch over other options, and be ready to discuss its limitations as well as its strengths.

### Lessons from Elasticsearch

Even if we're not using Elasticsearch, we can borrow a number of lessons from its construction in designing performant infrastructure:

1. Immutability can be a powerful tool when used at the right layer of the stack. By keeping data static, we enhance our ability to cache, compress, and otherwise optimize our data. We also don't need to worry about synchronization and integrity issues which are much harder to solve with mutable data.
2. By separating the query execution from the storage of our data, we can optimize each independently. Elasticsearch's data nodes and coordination nodes complement each other beautifully by focusing on the respective responsibilities of each node type.
3. Indexing strategies can significantly impact search performance. Elasticsearch's inverted index structure allows for fast full-text searches, while doc values enable efficient sorting and aggregations. When designing systems that require fast data retrieval, consider how you can structure your data to support the most common query patterns.
4. Distributed systems can provide scalability and fault tolerance, but they also introduce complexity. Elasticsearch's cluster architecture allows it to handle large amounts of data and high query loads, but it also requires careful consideration of data consistency and network partitions. When designing distributed systems, always consider the trade-offs between consistency, availability, and partition tolerance (CAP theorem).
5. The importance of efficient data structures cannot be overstated. Elasticsearch's use of specialized data structures like skip lists and finite state transducers for its inverted index shows how tailored data structures can dramatically improve performance for specific use cases. Always consider the access patterns of your data when choosing or designing data structures.

## 🔗 References

- [Full Text Search over Postgres: Elasticsearch vs. Alternatives](https://www.paradedb.com/blog/elasticsearch_vs_postgres)
- [Exploring Apache Lucene - Part 1: The Index](https://j.blaszyk.me/tech-blog/exploring-apache-lucene-index/)
- [BKD Trees, Used in Elasticsearch](https://medium.com/swlh/bkd-trees-used-in-elasticsearch-40e8afd2a1a4)

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **It's a search engine, not a database.** Keep the source of truth in Postgres or DynamoDB and feed Elasticsearch via CDC. It's built for read-heavy search, is eventually consistent (results *will* be stale), and struggles with rapidly-updating or write-heavy data.
- **The mapping is both schema and performance lever.** It decides which fields are searchable and how (`keyword` for exact-match/sort, `text` for tokenized search). Only map fields you actually query — extra fields waste memory on every index.
- **The inverted index and doc values do the heavy lifting.** The inverted index maps each token to the documents containing it, turning an `O(n)` scan into a fast lookup; doc values store a single field columnar-style for efficient sorting and aggregation.
- **Lucene segments are immutable.** Writes batch into new segments, updates are a soft-delete plus insert, and deleted docs are only reclaimed on merge. Immutability buys caching, compression, and simpler concurrency — at the cost of merge overhead.
- **Shards scale data; replicas scale reads.** Shards split documents (and their Lucene indexes) across nodes, while replicas add high availability and multiply throughput — `X` TPS per shard across `Y` replicas ≈ `X * Y` TPS.
- **Mind deep pagination.** `from`/`size` degrades past ~10,000 results; prefer `search_after`, and reach for a Point-in-Time (PIT) cursor when you need a consistent view across pages.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: From Documents to Shards

<details>
<summary><strong>Q1 · Mid</strong> · What is Elasticsearch, and what does it do that a database's own index does not?</summary>

Elasticsearch is a **distributed search engine** built on the Apache Lucene library. It stores JSON documents and indexes them for full-text search with relevance ranking, plus filtering, sorting, aggregations and geo queries, spread across shards on many nodes. A B-tree index in a relational database finds rows by an exact value or a prefix. It cannot cheaply answer "which documents contain these words, ranked by how well they match". Example: a bookstore search for "great american novel" under $15, ranked by relevance, with a count per category beside the results.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is an inverted index, and why does it make keyword search fast?</summary>

An **inverted index** maps each term to the list of documents that contain it, called its postings list. Finding every book with "lazy" becomes one lookup of "lazy" instead of a scan of every document. It is a copy of the data organized for retrieval, built when documents are indexed. It answers "which documents match", not "what is this document's price". For sorting and aggregations Elasticsearch uses **doc values**, which store one field for all documents in a columnar layout.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What is the difference between a <code>text</code> field and a <code>keyword</code> field, and what does an analyzer do?</summary>

A `text` field goes through an **analyzer** when it is indexed: character filters, exactly one tokenizer, then token filters such as lowercasing or stemming. "The QUICK brown foxes jumped" becomes terms like `quick`, `brown`, `fox`, `jump`. The query string goes through the same analyzer, so a search for "Quick fox" still matches. A `keyword` field is indexed as one exact value, which suits IDs, tags, exact filters, sorting and aggregations. A common mapping indexes a title both ways: `text` for search and a `keyword` sub-field for sorting.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · You index a document and search for it straight away. It is not found. Why?</summary>

Elasticsearch is **near real-time**. A new document sits in an in-memory buffer until a **refresh** writes it to a new segment and opens that segment for search. By default a refresh runs every second, but only on indices that have received a search in the last 30 seconds. An idle shard refreshes when the next search arrives. You can make a write wait with the `?refresh` option or call the refresh API, at the cost of more, smaller segments.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · How does Elasticsearch decide which shard holds a document, and why can't you change the primary shard count in place?</summary>

It hashes the **routing value**, which is the document's `_id` by default, and takes it modulo the number of primary shards. Changing the shard count would change where every document belongs, so `number_of_shards` is fixed when the index is created. To change it you split or shrink the index, or reindex into a new one. Custom routing, for example by `user_id`, puts all of one user's documents on one shard, so a search for that user hits one shard instead of all of them. The risk is a hot shard when one routing value is much bigger than the rest.

</details>

### 🔑 Concepts and Modeling

<details>
<summary><strong>Q6 · Mid</strong> · Why not simply map every field of your document?</summary>

Every mapped field costs heap memory and disk. With dynamic mapping on, Elasticsearch creates a mapping for every new field it sees, so documents with arbitrary keys cause a **mapping explosion**. That is why `index.mapping.total_fields.limit` defaults to 1000. Map only the fields you search, filter, sort or aggregate on, and turn dynamic mapping off for the rest. For arbitrary key-value data, the `flattened` type maps the whole object as one field.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · Should book reviews be nested in the book document or stored in a separate index?</summary>

It depends on update and query patterns. A `nested` field stores each review as a separate hidden document beside the book, so a query can require that the same review says "excellent" and has a rating of at least 4. A plain array of objects loses that pairing. The costs:

- Changing one review reindexes the whole book with all its reviews.
- Nested queries are more expensive.
- One document may hold at most 10,000 nested objects by default.

Nest reviews that rarely change and are read with the book. Put frequently written or unbounded reviews in their own index. This mirrors the denormalization trade-off in SQL.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · Two clients update the same document at once. How do you avoid lost updates?</summary>

Use **optimistic concurrency control** with sequence numbers. Every write returns `_seq_no` and `_primary_term`. Read the document, then write with `if_seq_no` and `if_primary_term`. If anyone changed it in between, the write fails with a conflict, and the client re-reads and retries. Since 7.0 the internal `_version` cannot be used for this, because a primary failover could reuse a version number. When syncing from a source database, index with `version_type=external` and the source's version, so an older event never overwrites a newer one.

</details>

### 🔎 Search and Pagination

<details>
<summary><strong>Q9 · Mid</strong> · How does Elasticsearch rank results by default, and how would you order them by rating instead?</summary>

By relevance score, `_score`. Elasticsearch has computed it with **BM25** by default since 5.0. BM25 refines TF-IDF: a term scores higher when it is frequent in the document and rare across the index, with diminishing returns for repeats and a correction for document length. You can override the order with a `sort` on one or more fields (such as rating, then `_score`), a script, or a nested sort. Sorting reads **doc values**, so sort on `keyword` or numeric fields, not tokenized `text`.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · What is the difference between query context and filter context, and where does a price range belong?</summary>

**Query context** asks "how well does this document match?" and computes a score. **Filter context** asks a yes-or-no question and skips scoring. Filters are faster, use less CPU, and Elasticsearch caches the ones used often. For "great books under $15 in Fiction", put the `match` on title in `must`, and the price range and the category `term` in `filter`. A range in `must` still works, but it spends effort scoring a condition that is really yes or no, and it loses the filter cache.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · A user pages deep into results with <code>from</code> and <code>size</code> and it gets slow. Why, and what do you use instead?</summary>

Each shard must load the hits for the requested page plus every earlier page, and the coordinating node sorts them all. Page 500 costs far more than page 1. By default Elasticsearch refuses to page past 10,000 hits this way (`index.max_result_window`). Use `search_after`: pass the sort values of the last hit, with a unique tiebreaker in the sort. The trade-offs: the client keeps state, you can only move forward, and without a point in time a refresh between requests can make hits skip or repeat across pages.

</details>

<details>
<summary><strong>Q12 · Staff</strong> · You need a stable view while a user pages through results that are being updated. What do you do?</summary>

Open a **point in time** (PIT) and run each `search_after` request against it. A PIT is a lightweight view of the index as it was when opened, so refreshes do not shift results between pages. Every PIT search also adds an implicit `_shard_doc` tiebreaker. The cost: an open PIT stops old segments from being deleted after merges, so it holds extra disk and file handles until it expires or is closed. Keep `keep_alive` short and close the PIT when done. The scroll API is no longer recommended for deep pagination.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · You are designing a Yelp-style "Italian restaurants within 2 miles, sorted by rating" search. How does Elasticsearch fit?</summary>

Map the location as `geo_point`, and use `geo_shape` for delivery zones or boundaries. Put a `geo_distance` filter of 2 miles and a `term` filter on cuisine in the bool query's filter context, then sort by rating. Lucene indexes points in a **block k-d (BKD) tree**, the structure it also uses for numeric ranges, so it narrows latitude and longitude together. A B-tree on latitude alone would still return a whole band of the globe. Shapes are split into triangles that are stored in a BKD tree, and geohash or geotile grids are used in aggregations, such as clustering pins on a map.

</details>

### 🏗️ Cluster Internals

<details>
<summary><strong>Q14 · Mid</strong> · Walk me through the node roles in a cluster.</summary>

- **Master-eligible** nodes: one is elected master and manages the cluster state, such as index creation, shard allocation and membership.
- **Data** nodes store shards and run indexing and searches. They can be split into hot, warm, cold and frozen tiers.
- **Ingest** nodes run pipelines that transform documents before indexing.
- **ML** nodes run machine learning jobs.

Coordination is not a role. Every node coordinates the requests it receives, and a node with no roles is a coordinating-only node. One node can hold several roles. Large clusters separate dedicated master nodes from data nodes.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · Walk me through how a search executes across shards.</summary>

The coordinating node distributes the query to the relevant shards, which run it in parallel. In the **query phase** each shard returns matching document IDs and scores, and the coordinating node merges and sorts them. In the **fetch phase** it pulls the `_source` for the top IDs. The cheapest queries avoid loading `_source` documents, for example aggregation-only queries or ones that read only fields kept in the index.

</details>

<details>
<summary><strong>Q16 · Senior</strong> · What are shards and replicas for? How do you scale for more data versus more read traffic?</summary>

**Shards** split documents and their index structures across nodes, which scales data and performance. **Replicas** are exact copies of shards. They give high availability and more read throughput, since the coordinating node can spread searches across primary and replica copies. Read throughput scales with the number of copies: if one copy of a shard handles `X` searches per second, a primary plus `Y` replicas handles about `X * (Y + 1)`, all else equal. Replicas do not help writes, since every write is applied to every copy. Add shards for more data or write volume (the shard count is fixed when the index is created, short of a split or reindex), and add replicas for read traffic and availability. Each shard maps 1:1 to a Lucene index.

</details>

<details>
<summary><strong>Q17 · Senior</strong> · Why are Lucene segments immutable, and what does that do to updates and deletes?</summary>

Immutable segments are easy to cache and compress, simplify concurrent reads, make crash recovery easier and make writes fast, since new documents go to new segments. A delete only marks the document as deleted, and an update is a soft delete plus a new insert. The old data is cleaned up when segments merge. So updates cost more than inserts, and Elasticsearch suits rapidly changing data poorly.

</details>

<details>
<summary><strong>Q18 · Senior</strong> · An index request returns success and the node crashes a second later. Why is the document not lost?</summary>

Because of the **translog**. Lucene only persists data during a commit, which is too expensive to run on every write. So each shard copy also appends the operation to its translog. By default (`index.translog.durability=request`) Elasticsearch acknowledges a write only after the translog is fsynced on the primary and every allocated replica. On restart, operations since the last Lucene commit are replayed from it. A **flush** is a Lucene commit plus a new translog. Setting durability to `async` (fsync every 5 seconds by default) buys throughput but can lose recent acknowledged writes. Refresh controls visibility, while the translog and flush control durability.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · Searching "bill nye": "bill" has millions of postings and "nye" a few hundred. How should the engine execute it?</summary>

Start from the rare term. Postings lists are sorted by document ID, so Lucene can **leapfrog**: take the next "nye" document, then skip ahead in the "bill" list to that ID instead of walking its millions of entries. The work scales with the few hundred "nye" candidates. For the phrase it then checks positions only on those candidates, confirming that "nye" comes right after "bill". This runs inside Lucene on each shard, not in a planner on the coordinating node, and the choices can differ in cost by orders of magnitude.

</details>

<details>
<summary><strong>Q20 · Staff</strong> · You run a large cluster. How would you split node roles and hardware, and handle old data that is rarely queried?</summary>

Use dedicated hosts per role when the cluster is large. Ingest hosts are typically CPU bound with many processors, while data hosts need high disk I/O or more memory. Run three dedicated master-eligible nodes so one can fail and a majority remains. Put data nodes into **hot, warm, cold and frozen** tiers by how often the data is queried and whether it still changes, and let a lifecycle policy move indices to cheaper tiers as they age. Recent searches stay fast while old data sits on cheap storage.

</details>

<details>
<summary><strong>Q21 · Staff</strong> · How many shards should an index have?</summary>

Elastic's general guidance is shards of 10 GB to 50 GB with under about 200 million documents each. Too many small shards is **oversharding**. Every shard and segment carries memory and CPU overhead, and each shard searches on one thread, so searching a thousand 50 MB shards costs far more than one 50 GB shard. Shards that are too large slow searches and recovery after a failure. For time-based data, roll over to a new index by size or age instead of guessing one shard count up front. By default a cluster also caps each node at 1,000 non-frozen shards.

</details>

<details>
<summary><strong>Q22 · Staff</strong> · How does Elasticsearch elect a master without a split brain?</summary>

Master-eligible nodes form a **voting configuration**. Electing a master or committing a new cluster state needs a majority of it. Since 7.0 Elasticsearch maintains that configuration itself as nodes join and leave, so a network split leaves at most one side with a majority, and the docs say it cannot suffer split brain however it is configured. Run three master-eligible nodes so losing one keeps a majority. With an even number, Elasticsearch leaves one node out of the voting configuration, so an even split still leaves one side able to proceed.

</details>

### 🎤 Interview Judgment

<details>
<summary><strong>Q23 · Senior</strong> · Where does Elasticsearch sit in a typical design, and where is the source of truth?</summary>

The authoritative data stays in a store like Postgres or DynamoDB. Writes go there, then **change data capture** feeds a pipeline that denormalizes and indexes into Elasticsearch, and search reads hit Elasticsearch. The index is eventually consistent and fed asynchronously.

</details>

<details>
<summary><strong>Q24 · Staff</strong> · What goes wrong if the CDC pipeline fails or lags?</summary>

The search index drifts from the source of truth, so users see stale or missing results. That is one of the most common sources of bugs with Elasticsearch. Design for it:

- Monitor the lag.
- Make the pipeline retryable and idempotent. Use the source row's ID as `_id` and its version as an external version, so replays and out-of-order events cannot roll a document back.
- Keep a way to rebuild the index from the source.

Do not use the index for anything that must be current.

</details>

<details>
<summary><strong>Q25 · Senior</strong> · Can you use Elasticsearch as your primary database?</summary>

Usually not. It is a search engine first, and earlier versions had consistency and durability problems. New writes only become searchable after a refresh, and there are no multi-document transactions. It is built for read-heavy work, so a write-heavy workload needs another option or a write buffer. Fields such as like counts or impression counts that update constantly make it struggle, because every update is a soft delete plus an insert.

</details>

<details>
<summary><strong>Q26 · Mid</strong> · When should you not reach for Elasticsearch at all?</summary>

When your data is small, under about 100k documents, or rarely changes. A simple query against the primary store, for example Postgres with a full-text index, may be enough and faster. Only introduce Elasticsearch when that proves insufficient, and be ready to justify the choice.

</details>

<details>
<summary><strong>Q27 · Staff</strong> · An interviewer says "pretend Elasticsearch does not exist". Which of its ideas would you reuse?</summary>

Reuse **immutability** at the right layer, which helps caching, compression and simpler concurrency. Separate query execution from storage, as coordinating and data nodes do. Index for your access patterns, with an inverted index for lookups and columnar doc values for sorting. Drive the cheapest, most selective condition first. Remember the cost of distribution, which is consistency and partition trade-offs.

</details>

### 🪤 Spot the Mistake

Each claim below appears in popular Elasticsearch explainers, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "Elasticsearch ranks results with TF-IDF by default."</summary>

Outdated. Elasticsearch 5.0 made **BM25** the default. It keeps the TF-IDF idea of rewarding frequent-in-document, rare-in-index terms, but it caps how much repeated terms add and normalizes for field length.

</details>

<details>
<summary><strong>M2</strong> · "A document is searchable as soon as the index call returns."</summary>

Search is near real-time. A document becomes searchable after the next **refresh**, which runs every second by default on indices that have been searched in the last 30 seconds. Use the `?refresh` option on the write when a test or a flow needs read-your-writes.

</details>

<details>
<summary><strong>M3</strong> · "If one shard copy handles X searches per second, Y replicas give you X × Y, and they speed up writes too."</summary>

A primary plus `Y` replicas is `Y + 1` copies, so reads scale to about `X * (Y + 1)`. Writes do not scale at all: every write is applied to every copy, so replicas add write work. To raise write throughput, add primary shards.

</details>

<details>
<summary><strong>M4</strong> · "<code>search_after</code> guarantees you never miss or repeat a document across pages."</summary>

Only against a fixed view. If a refresh happens between requests, the order can change and hits can be skipped or repeated. Open a **point in time** and include a unique tiebreaker in the sort, which a PIT adds for you as `_shard_doc`.

</details>

<details>
<summary><strong>M5</strong> · "Set <code>minimum_master_nodes</code> to N/2 + 1 or the cluster will split-brain."</summary>

Outdated. Since 7.0 that setting is ignored. Elasticsearch maintains a voting configuration of master-eligible nodes itself, needs a majority of it to elect a master, and does not suffer split brain however it is configured.

</details>

### 📖 Sources

- Elastic, [Near real-time search](https://www.elastic.co/docs/manage-data/data-store/near-real-time-search), [Translog settings](https://www.elastic.co/docs/reference/elasticsearch/index-settings/translog) and [_routing field](https://www.elastic.co/docs/reference/elasticsearch/mapping-reference/mapping-routing-field). Covers refresh and its 1-second default, translog durability and flush, and how a document is routed to a shard.
- Elastic, [Paginate search results](https://www.elastic.co/docs/reference/elasticsearch/rest-apis/paginate-search-results), [Optimistic concurrency control](https://www.elastic.co/docs/reference/elasticsearch/rest-apis/optimistic-concurrency-control) and [Query DSL](https://www.elastic.co/docs/explore-analyze/query-filter/languages/querydsl). Covers the 10,000-hit window, `search_after` with a point in time, `if_seq_no` and `if_primary_term`, and query versus filter context.
- Elastic, [Size your shards](https://www.elastic.co/docs/deploy-manage/production-guidance/optimize-performance/size-shards), [Voting configurations](https://www.elastic.co/docs/deploy-manage/distributed-architecture/discovery-cluster-formation/modules-discovery-voting) and [Breaking changes in 7.0](https://www.elastic.co/guide/en/elasticsearch/reference/7.0/breaking-changes-7.0.html). Covers oversharding and the 10–50 GB guidance, majority-based master election, and why internal versions and `minimum_master_nodes` were retired.
- Shane Connelly (Elastic), [Practical BM25, Part 1](https://www.elastic.co/blog/practical-bm25-part-1-how-shards-affect-relevance-scoring-in-elasticsearch). Covers BM25 becoming the default in 5.0 and how per-shard statistics affect scores.
- Adrien Grand, [Running slow queries with Apache Lucene](https://2017.berlinbuzzwords.de/sites/2017.berlinbuzzwords.de/files/media/documents/bbuzz_2017_slow_queries.pdf). Covers how Lucene leapfrogs sorted postings lists in a conjunction and checks phrase positions only on the candidates.

## 📚 Related Concepts

- [Database Indexing](../CoreConcepts/DatabaseIndexing.md) — the indexing fundamentals behind the inverted index and doc values.
- [Sharding](../CoreConcepts/Sharding.md) — how data (and its indexes) split across nodes, mirroring Elasticsearch shards.
- [Data Structures for Big Data](DataStructuresForBigData.md) — inverted indexes, skip lists, and the specialized structures search engines rely on.
- [Proximity Search](ProximitySearch.md) — BKD trees and k-d trees that power `geo_point`/`geo_distance` queries.
- [PostgreSQL](Postgresql.md) — a common authoritative store (with full-text search) that Elasticsearch sits in front of.
- [DynamoDB](Dynamodb.md) — an authoritative store frequently synced to Elasticsearch via Change Data Capture.
