# 🍽️ Yelp

Practice with guided hints and real-time feedback

> **Overview**: Yelp is an online platform that lets users search for local businesses by name, location, and category, view businesses and their reviews, and leave a 1-5 star review with optional text. The design is dominated by a massive read:write imbalance (as high as 1000:1) — searching and viewing are enormously more frequent than reviewing — which lets us keep the write path simple while investing effort in efficient geospatial and full-text search.

## 📋 Table of Contents

- [Understanding the Problem](#understanding-the-problem)
- [The Set Up](#the-set-up)
- [High-Level Design](#high-level-design)
- [Potential Deep Dives](#potential-deep-dives)
- [Final Design](#final-design)
- [What is Expected at Each Level?](#what-is-expected-at-each-level)

---

## 🧒 Layman's Explanation

Picture a giant **phone book** for every restaurant, bar and shop in town, which also shows how good each place is. Millions of people flip through it every day, but only a handful write in it. So the book keeps separate **card catalogs** for names, for shelf locations and for kinds of place, so any lookup is fast. Each place's star rating is kept on its card and updated whenever someone writes a review, so nobody has to recount all the reviews. One review per person per place is enforced by the book's own binding rules.

```mermaid
flowchart LR
  A["Reader looks up a place<br/>(search request)"] --> B["Three card catalogs<br/>(geo, text and category indexes)"]
  B --> C["Place card with stars<br/>(business with average rating)"]
  D["Rare writer<br/>(review request)"] --> E["Binding rule<br/>(unique user and business constraint)"]
  E --> C
  style A fill:#FFE4B5
  style B fill:#e1f5ff
  style C fill:#90EE90
  style D fill:#FFE4B5
  style E fill:#FFF6C9
```

## 🎯 Understanding the Problem

> 🍽️ What is Yelp ? Yelp is an online platform that allows users to search for and review local businesses, restaurants, and services.

### [Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#1-functional-requirements)

Some interviewers will start the interview by outlining the core functional requirements for you. Other times, you'll be tasked with coming up with them yourself. If you've used the product before, this should be relatively straight forward. However, if you haven't, it's a good idea to ask some questions of your interviewer to better understand the system.

Here is the set of functional requirements we'll focus on in this breakdown (this is also the set of requirements I lead candidates to when asking this question in an interview)

**Core Requirements**

1. Users should be able to search for businesses by name, location (lat/long), and category
2. Users should be able to view businesses (and their reviews)
3. Users should be able to leave reviews on businesses (mandatory 1-5 star rating and optional text)

**Below the line (out of scope):**

- Admins should be able to add, update, and remove businesses (we will focus just on the user)
- Users should be able to view businesses on a map
- Users should be recommended businesses relevant to them

### [Non-Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#2-non-functional-requirements)

**Core Requirements**

1. The system should have low latency for search operations (< 500ms)
2. The system should be highly available, eventual consistency is fine
3. The system should be scalable to handle 100M daily users and 10M businesses

**Below the line (out of scope):**

- The system should protect user data and adhere to GDPR
- The system should be fault tolerant
- The system should protect against spam and abuse

> If you're someone who often struggles to come up with your non-functional requirements, take a look at this list of common non-functional requirements that should be considered. Just remember, most systems are all these things (fault tolerant, scalable, etc) but your goal is to identify the unique characteristics that make this system challenging or unique.

Here is what you might write on the whiteboard:

![Yelp Non-Functional Requirements](assets/-u4NXidtPWzP.1m9zigviazbcz.svg)

### Constraints

Depending on the interview, your interviewer may introduce a set of additional constraints. If you're a senior+ candidate, spend some time in the interview to identify these constraints and discuss them with your interviewer.

When I ask yelp, I'll introduce the constraint that **each user can only leave one review per business.**

## 🔑 The Set Up

### [Defining the Core Entities](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#core-entities-2-minutes)

We recommend that you start with a broad overview of the primary entities. At this stage, it is not necessary to know every specific column or detail. We will focus on the intricacies, such as columns and fields, later when we have a clearer grasp. Initially, establishing these key entities will guide our thought process and lay a solid foundation as we progress towards defining the API.

> Just make sure that you let your interviewer know your plan so you're on the same page. I'll often explain that I'm going to start with just a simple list, but as we get to the high-level design, I'll document the data model more thoroughly.

To satisfy our key functional requirements, we'll need the following entities:

1. **Business**: Represents a business or service listed on Yelp. Includes details like name, location, category, and average rating.
2. **User**: Represents a Yelp user who can search for businesses and leave reviews.
3. **Review**: Represents a review left by a user for a business, including rating and optional text.

In the actual interview, this can be as simple as a short list like this. Just make sure you talk through the entities with your interviewer to ensure you are on the same page.

![Yelp Entities](assets/lDmuPIPy2Yxk.30tsrjhq0htbs.svg)

### [The API](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#4-api-or-system-interface)

The next step in the framework is to define the APIs of the system. This sets up a contract between the client and the server, and it's the first point of reference for the high-level design.

Your goal is to simply go one-by-one through the core requirements and define the APIs that are necessary to satisfy them. Usually, these map 1:1 to the functional requirements, but there are times when multiple endpoints are needed to satisfy an individual functional requirement.

To search for businesses, we'll need a GET endpoint that takes in a set of search parameters and returns a list of businesses.

```
// Search for businesses
GET /businesses?query&location&category&page -> Business[]
```

> Whenever you have an endpoint that can return a large set of results, you should consider adding pagination to it. This minimizes the payload size and makes the system more responsive.

To view a business and its reviews, we'll need a GET endpoint that takes in a business ID and returns the business details and its reviews.

```
// View business details and reviews
GET /businesses/:businessId -> Business & Review[]
```

While this endpoint is enough, you could also split the business and reviews into two separate endpoints. This way we can have pagination on the reviews.

```
// View business details
GET /businesses/:businessId -> Business

// View reviews for a business
GET /businesses/:businessId/reviews?page= -> Review[]
```

To leave a review, we'll need a POST endpoint that takes in the business ID, the user ID, the rating, and the optional text, and creates a review.

```
// Leave a review
POST /businesses/:businessId/reviews
{
  rating: number,
  text?: string
}
```

## 🏗️ [High-Level Design](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#high-level-design-10-15-minutes)

We'll start our design by going one-by-one through our functional requirements and designing a single system to satisfy them. Once we have this in place, we'll layer on depth via our deep dives.

### 1) Users should be able to search for businesses

The first thing users do when they visit a Yelp-like site is search for a business. Search includes any combination of name or term, location, and category like restaurants, bars, coffee shops, etc.

We already laid out our API above of `GET /businesses?query&location&category&page`, now we just need to draw out a basic architecture that can satisfy this incoming request.

To enable users to search for businesses, we'll start with a basic architecture:

![Yelp High-Level Design](assets/NOOnfP1ZS5e9.1sg-7ujxfdtek.svg)

1. **Client**: Users interact with the system through a web or mobile application.
2. **API Gateway**: Routes incoming requests to the appropriate services. In this case, the Business Service.
3. **Business Service**: Handles incoming search requests by processing query parameters and formulating database queries to retrieve relevant business information.
4. **Database**: Stores information about businesses such as name, description, location, category, etc.

When a user searches for a business:

1. The client sends a GET request to `/businesses` with the search parameters as optional query params.
2. The API Gateway routes this request to the Business Service.
3. The Business Service queries the Database based on the search criteria.
4. The results are returned to the client via the API Gateway.

### 2) Users should be able to view businesses

Once users have submitted their search, they'll be viewing a list of businesses via the search results page. The next user action is to click on a business to view it's details.

Once they do, the client will issue a `GET /businesses/:businessId` request to the API Gateway.

To handle this, we don't need to introduce any additional services. We can just have the API Gateway route the request to the Business Service. The Business Service will query the Database for the business details and then the reviews. For now, we'll keep reviews in the same database as the businesses, but we'll need to make sure to join the two tables.

Given the massive read:write ratio, reading businesses is an perfect use case for the scaling reads pattern.

![Yelp High-Level Design](assets/DK3Tl2iKM8Wn.2rf7-d1oht043.svg)

> A common question I receive is when to separate services. There is no hard and fast rule, but the main criteria I will use are (a) whether the functionality is closely related and (b) whether the services need to scale independently due to vastly different read/write patterns. In this case, viewing a business and searching for a business are closely related, and the read patterns are similar (both read-heavy), so it makes sense to have this logic as part of the same service for now.

When a user views a business:

1. The client sends a GET request to `/businesses/:businessId`.
2. The API Gateway routes this to the Business Service.
3. The Business Service retrieves business details and reviews from the Database.
4. The combined information is returned to the client.

### 3) Users should be able to leave reviews on businesses

Lastly, given this is a review site, users will also want to leave reviews on businesses. This is just a mandatory 1-5 star rating and an optional text field. We won't worry about the constraints that a user can only leave one review per business yet, we'll handle that in our deep dives.

We'll need to introduce one new service, the Review Service. This will handle the creation and management of reviews. We separate this into a different service mainly because the usage pattern is significantly different. Users search/view for businesses a lot, but they hardly ever leave reviews. This insight actually becomes fairly crucial later on in the design, stay tuned.

![Yelp High-Level Design](assets/YeGsoRDo-g4W.2wha3ct8cko-3.svg)

When a user leaves a review:

1. The client sends a POST request to `/businesses/:businessId/reviews` with the review data.
2. The API Gateway routes this to the Review Service.
3. The Review Service stores it in the Database.
4. A confirmation is sent back to the client.

> Should we separate the review data into its own database? Aren't all microservices supposed to have their own database? The answer to this question is a resounding maybe. There are some microservice zealots who will argue this point incessantly, but the reality is that many systems, use the same database for multiple purposes and it's often times the simpler and, arguably, correct answer. In this case, we have a very tiny amount of data, 10M businesses x 100 reviews each = 1TB . Modern databases can handle this easily in a single instance, so we don't even need to worry about sharding . Additionally, reviews and businesses are tightly coupled and we don't want to have to join across services to get the business details and reviews. The counter argument is typically related to fault isolation and operational responsibility. We want to make sure that if the review database goes offline, we aren't left unable to search or view businesses. While this is a valid concern, we can mitigate it via other means like simple replication . At the end of the day, it's a discussion of trade-offs with no single correct answer. I bias toward simplicity unless I can articulate a clear benefit to adding complexity and suggest you do the same if not already strongly principled on the matter.

## 🔬 [Potential Deep Dives](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#deep-dives-10-minutes)

At this point, we have a basic, functioning system that satisfies the functional requirements. However, there are a number of areas we could dive deeper into to improve the system's performance, scalability, and fault tolerance. Depending on your seniority, you'll be expected to drive the conversation toward these deeper topics of interest.

### 1) How would you efficiently calculate and update the average rating for businesses to ensure it's readily available in search results?

When users search for businesses, we don't show the full business details of course in the search results. Instead, we show partial data including things like the business name, location, and category. Importantly, we also want to show users the average rating of the business since this is often the first thing they look at when deciding on a business to visit.

Calculating the average rating on the fly for every search query would be terribly inefficient. Let's dive into a few approaches that can optimize this.

As alluded to, the simplest approach is to calculate the average rating on the fly. This is simple and requires no additional data or infrastructure.

We'd simply craft a query that joins the businesses and reviews and then calculates the average rating for each business.

```sql
SELECT
  b.business_id,
  b.name,
  b.location,
  b.category,
  AVG(r.rating) AS average_rating
FROM businesses b
JOIN reviews r ON b.business_id = r.business_id
GROUP BY b.business_id;
```

While this approach is simple, it has significant scalability issues:

1. Performance degradation: As the number of reviews grows, this query becomes increasingly expensive. The JOIN operation between businesses and reviews tables can be particularly costly, especially for popular businesses with thousands or millions of reviews.
2. Unnecessary recalculation: The average rating is recalculated for every search query, even if no new reviews have been added since the last calculation. This is computationally wasteful.
3. Impact on read operations: Constantly running this heavy query for every search can significantly slow down other read operations on the database, affecting overall system performance.

Given our scale of 100M daily users and 10M businesses, this naive approach would likely lead to unacceptable performance and user experience issues.

Alternatively, we could pre-compute the average rating for each business and store it in the database. This pre-computation can be done using a cron job that runs periodically (e.g., once a day, once an hour, etc). The cron job would query the reviews table, calculate the average rating for each business, and update a new average_rating column in the businesses table.

Now, anytime we search or query a business, we can simply read the average_rating from the database.

![Periodic Update with Cron Job](assets/tVWJaotX-i34.3gzqba0oz419w.svg)

The main downside with this approach is that it does not account for real-time changes in reviews. You can imagine a business with very few reviews and a currently low average rating. If you give the business a 5-star rating, your expectation would be that the average rating increases to reflect your vote. However, since we're recalculating the average rating periodically, this may not happen for hours or even days, leading to a stale average rating and confused users.

Our goal with the great solution is to make sure we can update the average rating as we receive new reviews rather than periodically via a cron job. Doing this is relatively straight forward in that we simply need to both add the new review to the Review table while also updating the average rating for the business in the Business table.

To make that update efficient, we can introduce a new column, `num_reviews`, into the Business table. Now, to update an average rating, we simple calculate `(old_rating * num_reviews + new_rating) / (num_reviews + 1)`, which is cheap, just a few CPU cycles so it can be done synchronously for each new review.

![Synchronous Update with Optimistic Locking](assets/w0HDI1wThTau.007t1iafynbyt.svg)

In doing this, we've actually introduced a new problem. What happens if multiple reviews come in at the same time for the same business? One could overwrite the other, leading to an inconsistent state!

Let's imagine a timeline of events:

1. Business A has 100 reviews with an average rating of 4.0
2. User 1 reads the current state: num_reviews = 100, avg_rating = 4.0
3. User 2 also reads the current state: num_reviews = 100, avg_rating = 4.0
4. User 1 submits a 5-star review and calculates:
new_avg = (4.0 * 100 + 5) / 101 ≈ 4.01
5. User 2 submits a 3-star review and calculates:
new_avg = (4.0 * 100 + 3) / 101 ≈ 3.99
6. User 1's update completes: num_reviews = 101, avg_rating = 4.01
7. User 2's update overwrites: num_reviews = 101, avg_rating = 3.99

The final state (num_reviews = 101, avg_rating = 3.99) is incorrect because it doesn't account for User 1's 5-star review. The correct average should be:
(4.0 * 100 + 5 + 3) / 102 ≈ 4.00

The lost-update race plays out like this — both users read the same starting state, then one write silently clobbers the other:

```mermaid
sequenceDiagram
    participant U1 as User 1 (5 star)
    participant U2 as User 2 (3 star)
    participant DB as Business Row<br/>(num_reviews, avg_rating)

    Note over DB: Start, num_reviews=100, avg=4.0
    U1->>DB: read (100, 4.0)
    U2->>DB: read (100, 4.0)
    U1->>U1: compute (4.0*100+5)/101 = 4.01
    U2->>U2: compute (4.0*100+3)/101 = 3.99
    U1->>DB: write (101, 4.01)
    U2->>DB: write (101, 3.99)
    Note over DB: Final (101, 3.99), WRONG, U1 lost
```

To solve this issue, we can use optimistic locking. Optimistic locking is a technique where we first read the current state of the business and then attempt to update it. If the state has changed since we read it, our update fails. We'll often add a version number to the table you want to lock on, but in our case, we can just check if the number of reviews has changed.

Now, when user 2 would have overwritten user 1's review, our update will fail because the number of reviews has changed. User 2 will have to read the state again and recalculate the average rating. This solves the problem of concurrent updates and ensures the average rating is always up to date and consistent.

> What about a message queue? Whenever I ask this question, particularly of senior candidates, most will propose we write incoming reviews to a message queue and then have a consumer update the average rating in a separate service. While this is a decent answer, it's important to note that this introduces additional complexity that, it can be argued, is not necessary given the write volume. As we pointed out early, many people search/review businesses but very few actually leave reviews. We can estimate this read:write ratio at as much as 1000:1. With 100M users, that would mean only 100k writes per day, or 1 write per second. This is tiny. Modern databases can handle thousands of writes per second, so even accounting for surges, this will almost never be a problem. Calling this out is the hallmark of a staff candidate and is a perfect example of where simplicity actually demonstrates seniority.

### 2) How would you modify your system to ensure that a user can only leave one review per business?

We need to implement a constraint that allows users to leave only one review per business. This constraint serves as a basic measure to prevent spam and abuse. For example, it stops competitors from repeatedly leaving negative reviews (such as 1-star ratings) on their rivals' businesses.

Here are some options.

The most basic option is to simply check if the user has already reviewed the business in the application layer, only writing the database if they haven't and returning an error otherwise. This is typically the solution I see mid-level (and often senior) candidates propose first.

Some simple pseudo code:

```
def leave_review(user_id, business_id):
    reviews_for_business = db.get_reviews_for_business(business_id)
    if user_id in reviews_for_business:
        return "User has already reviewed this business"
    else:
        db.leave_review(user_id, business_id)
```

The main issue with the approach is that it's not robust to changes. The reality is that as the company grows there may be other services that also write reviews, Data Engineers running backfills, etc. In any of these cases, these new actors are likely to not be aware of your application-layer constraint and may violate it.

Less importantly, we've also introduced a potential race condition. If the same user submits two reviews at the same time, it's possible that both pass the check and you end up with two reviews, violating our constraint.

The right way to handle this is via a database constraint, effectively enforcing the constraint at the database engine level. This can be done via a unique constraint on the `user_id` and `business_id` fields.

```
ALTER TABLE reviews
ADD CONSTRAINT unique_user_business UNIQUE (user_id, business_id);
```

Now, it's impossible to violate our constraint because the database will throw an error if we try to insert a duplicate. We just need to handle that error gracefully and send it back to the client. In the case of the race condition we mentioned earlier, there will always be one winner (as long as the data is on the same database instance, which it should be). The write attempt that ends up being processed second will throw a unique constraint error.

> Generally speaking, whenever we have a data constraint we want to enforce that constraint as close the persistence layer as possible. This way we can ensure our business logic is always consistent and avoid having to do extra work in the application layer.

### 3) How can you improve search to handle complex queries more efficiently?

This is the crux of the interview and where you'll want to be sure to spend the most time. Search is a fairly complex problem and different interviewers may introduce different constraints or nuances that change the design. I'll walk through a couple of them.

The challenge is that searching by latitude and longitude in a traditional database without a proper indexing is highly inefficient for large datasets. When using simple inequality comparisons (> lat and < lat, > long and < long) to find businesses within a bounding box, the database has to perform a full table scan, checking every single record against these conditions. This is also true when searching for terms in the business name or description. This would require a wild card search across the entire database via a `LIKE` clause.

```sql
// This query sucks. Very very slow.
SELECT * 
FROM businesses 
WHERE latitude > 10 AND latitude < 20 
AND longitude > 10 AND longitude < 20
AND name LIKE '%coffee%';
```

The first thing we could do to improve the performance of this query is to add a simple B-tree index on the latitude and longitude columns. Ideally, this would make it faster to find businesses within a bounding box.

```
CREATE INDEX idx_latitude_longitude ON businesses (latitude, longitude);
```

The reality is this approach doesn't work as effectively as we might hope. The simple B-tree index we'd typically use for single-column or composite indexes is not well-optimized for querying 2-dimensional data like latitude and longitude. Here's why:

1. Range queries: When searching for businesses within a geographic area, we're essentially performing a range query on both latitude and longitude. B-tree indexes are efficient for single-dimension range queries but struggle with multi-dimensional ranges.
2. Lack of spatial awareness: B-tree indexes don't understand the spatial relationship between points. They treat latitude and longitude as independent values, which doesn't capture the 2D nature of geographic coordinates.

To truly optimize geographic searches, we need more specialized indexing structures designed for spatial data, such as [R-trees, quadtrees, or geohash-based indexes](https://www.hellointerview.com/learn/system-design/deep-dives/proximity-search). These structures are specifically built to handle the complexities of 2D (or even 3D) spatial data and can significantly improve the performance of geographic queries.

Instead, there are 3 different types of indexing strategies we'll need in order to search of 3, very different types of filters:

1. **Location**: To efficiently search by location we need to use a geospatial index like [geohashes](https://en.wikipedia.org/wiki/Geohash), [quadtrees](https://en.wikipedia.org/wiki/Quadtree), or [R-trees](https://en.wikipedia.org/wiki/R-tree).
2. **Name**: To efficiently search by name we need to use a full text search index which uses a technique called [inverted indexes](https://en.wikipedia.org/wiki/Inverted_index) to quickly search for terms in a document.
3. **Category**: To efficiently search by category we can use a simple [B-tree index](https://en.wikipedia.org/wiki/B-tree).

Each filter type demands a different index — one reason a single search-optimized store that supports all three is so appealing:

```mermaid
graph TB
    Q["Search query<br/>name + location + category"] --> L["Location filter"]
    Q --> N["Name filter"]
    Q --> C["Category filter"]

    L --> LI["Geospatial index<br/>geohash / quadtree / R-tree"]
    N --> NI["Full-text index<br/>inverted index"]
    C --> CI["B-tree index"]

    LI --> R["Ranked business results"]
    NI --> R
    CI --> R

    style LI fill:#EAF5FD
    style NI fill:#EAF5FD
    style CI fill:#EAF5FD
    style R fill:#DDF3EC
```

There are several technologies which support all three of these indexing strategies (and more). One common example is [Elasticsearch](https://www.hellointerview.com/learn/system-design/deep-dives/elasticsearch).

Elasticsearch is a search optimized database that is purpose built for fast search queries. It's optimized for handling large datasets and can handle complex queries that traditional databases struggle with making it a perfect fit for our use case.

Elasticsearch supports various geospatial indexing strategies including geohashing, quadtrees, and R-trees, allowing for efficient location-based searches. It also excels at full-text search and category filtering, making it ideal for our multi-faceted search requirements.

We can issue a single search query to Elasticsearch that combines all of our filters and returns a ranked list of businesses.

```
{
  "query": {
    "bool": {
      "must": [
        {
          "match": {
            "name": "coffee"
          }
        },
        {
          "geo_distance": {
            "distance": "10km",
            "location": {
              "lat": 40.7128,
              "lon": -74.0060
            }
          }
        },
        {
          "term": {
            "category": "coffee shop"
          }
        }
      ]
    }
  }
}
```

![Elasticsearch](assets/6dQQbHq9Ia6d.3v_tv22jvgh6a.svg)

The main challenge you want to be aware of when introducing Elasticsearch is that you won’t want to use it as a primary database, this is a no-no. It is not optimized to maintain transactional data integrity with full ACID compliance, nor to handle complex transactions. Additionally, Elasticsearch’s fault tolerance mechanisms, while effective, require careful configuration to avoid potential data loss during node or network failures. It’s best utilized for what it’s designed for: search and analytical operations across large datasets, rather than primary data storage.

As a result, we need a way to ensure the data in Elasticsearch remains in sync (consistent) with our primary database. The best way to do this is to use a [Change Data Capture](https://en.wikipedia.org/wiki/Change_data_capture) (CDC) system to capture changes to the primary database and then apply them to Elasticsearch.

This works by having all DB changes captured as events and written to a queue or stream. We then have a consumer process that reads from the queue or stream and applies the same changes to Elasticsearch.

```mermaid
graph LR
    DB[("Primary Database<br/>businesses + reviews")] -->|"change events"| CDC["CDC capture"]
    CDC --> Q["Queue / Stream"]
    Q --> CO["Consumer"]
    CO -->|"apply same changes"| ES[("Elasticsearch<br/>search index")]

    style DB fill:#EAF5FD
    style Q fill:#FFF6C9
    style ES fill:#EDE8FA
```

One way we can get around the consistency issue all together is to just use Postgres with the appropriate extensions enabled.

Postgres has a geospatial extension called [PostGIS](https://postgis.net/) that can be used to index and query geographic data.

```
CREATE EXTENSION IF NOT EXISTS postgis;
```

Postgres also has a full text search extension called [pg_trgm](https://www.postgresql.org/docs/current/pgtrgm.html) that can be used to index and query text data.

```
CREATE EXTENSION IF NOT EXISTS pg_trgm;
```

![Postgres with Extensions](assets/T7uzKiamkKmi.3ge6ugidnzjz5.svg)

By using these extensions, we can create a geospatial index on the latitude and longitude columns and a full text search index on the business name and description columns without needing to introduce a new service.

Given that this is a small amount of data, `10M businesses x 1kb each = 10GB` + `10M businesses x 100 reviews each x 1kb = 1TB`, we don't need to worry too much about scaling, something that Elasticsearch excels at, so this is a perfectly reasonable solution.

However, it's worth noting that while PostGIS is excellent for geospatial queries, it may not perform as well as Elasticsearch for full-text search at very large scales.

In some cases, interviewers will ask that you don't use Elasticsearch as it simplifies the design too much. If this is the case, they're often looking for a few things in particular:

1. They want you to determine and be able to talk about the correct geospatial indexing strategy. Essentially, this usually involves weighing the tradeoffs between geohashing and quadtrees, though more complex indexes like R-trees could be mentioned as well if you have familiarity. In my opinion, between geohashing and quadtrees, I'd opt for quadtrees since our updates are incredibly infrequent and businesses are clustered into densely populated regions (like NYC).
2. Next, you'll want to talk about second pass filtering. This is the process by which you'll take the results of your geospatial query and further filter them by exact distance. This is done by calculating the distance between the user's lat/long and the business lat/long and filtering out any that are outside of the desired radius. Technically speaking, this is done with something called the Haversine formula, which is like the Pythagorean theorem but optimized for calculating distances on a sphere.
3. Lastly, interviewer will often be looking for you to articulate the sequencing of the phases. The goal here is to reduce the size of the search space as quickly as possible. Distance will typically be the most restrictive filter, so we want to apply that first. Once we have our smaller set of businesses, we can apply the other filters (name, category, etc) to that smaller set to finalize the results.

### 4) How would you modify your system to allow searching by predefined location names such as cities or neighborhoods?

For staff level candidates or senior candidates that moved quickly and accurately through the interview up until this point, I'll typically ask this follow up question to increase the complexity.

Our design currently supports searching based on a business's latitude and longitude. However, users often search using more natural language terms like city names or neighborhood names. For example, Pizza in NYC.

Notably, these location are not just zipcodes, states, or cities. They can also be more complex, like a neighborhood ie. The Mission in San Francisco.

The first realization should be that a simple radius from a center point is insufficient for this use case. This is because city or neighborhoods are not perfectly circular and can have wildly different shapes. Instead, we need a way to define a polygon for each location and then check if any of the businesses are within that polygon.

These polygons are just a list of points and come from a variety of sources. For example, [GeoJSON](https://geojson.org/) is a popular format for storing geographic data and includes functionality for working with polygons. They can also just be a list of coordinates that you can represent as a series of lat/long points.

We simply need a way to:

1. Go from a location name to a polygon.
2. Use that polygon to filter a set of businesses that exist within it.

Solving #1 is relatively straightforward. We can create a new table in our database that maps location names to polygons. These polygons can be sourced from various publicly available datasets ([Geoapify](https://www.geoapify.com/download-all-the-cities-towns-villages/) is one example).

Then, to implement this:

1. Create a `locations` table with columns for `name` (e.g., "San Francisco"), `type` (e.g., "city", "neighborhood"), and `polygon` (to store the geographic data).
2. Populate this table with data from the chosen sources.
3. Index the `name` column for efficient lookups.

This approach allows us to quickly translate a location name into its corresponding polygon for use in geographic queries.

Now what about #2, once we have a polygon how do we use it to filter businesses?

Conveniently, both Postgres via the PostGIS extension and Elasticsearch have functionality for working with polygons which they call [Geoshapes](https://postgis.net/docs/reference.html#Geography_Shapes) or [Geopoints](https://www.elastic.co/guide/en/elasticsearch/reference/current/geo-point.html) respectively.

In the case of Elasticsearch, we can simply add a new `geo_shape` field to our business documents and use the `geo_shape` query to find businesses that exist within a polygon.

```
{
  "query": {
    "geo_bounding_box": { 
      "location": {
        "top_left": {
          "lat": 42,
          "lon": -72
        },
        "bottom_right": {
          "lat": 40,
          "lon": -74
        }
      }
    }
  }
}
```

Doing this bounding box search on every request isn't that efficient though. We can do better.

Instead of filtering on bounding boxes for each request, we can pre-compute the areas for each business upon creation and store them as a list of location identifiers in our business table. These identifiers could be strings (like "san_francisco") or enums representing different areas.

For example, a business document in Elasticsearch might look like this:

```
{
  "id": "123",
  "name": "Pizza Place",
  "location_names": ["bay_area","san_francisco", "mission_district"],
  "category": "restaurant"
}
```

Now all we need is an inverted index on the `location_names` field via a "keyword" field in ElasticSearch

By pre-computing the encompassing areas we avoid doing them on every request and only need to do them once when the business is created.

## 🏁 Final Design

After applying all the deep dives, we may end up with a final design that looks like this:

![Yelp Final Design](assets/k_WKOn0_PJEG.0bzesd_q3poc-.svg)

## 🎤 [What is Expected at Each Level?](https://www.hellointerview.com/blog/the-system-design-interview-what-is-expected-at-each-level)

So, what am I looking for at each level?

### Mid-level

At mid-level, I'm mostly looking for a candidate's ability to create a working, high-level design while being able to reasonably answer my follow-up questions about average ratings and search optimizations. I don't expect them to know about database constraints necessarily, but I do want to see them problem solve and brainstorm ways to get the constraint closer to the persistence layer. I also don't expect in-depth knowledge of different types of indexing, but they should be able to apply the "correct" technologies to solve the problem.

### Senior

For senior candidates, I expect that you nail the majority of the deep dives with the exception of "search by name string." I'm keeping an eye on your tendency to over-engineer and want to see strong justifications for your choices. You should understand the different types of indexes needed and should be able to weigh tradeoffs to choose the most effective technology.

### Staff+

For staff candidates, I'm really evaluating your ability to recognize key insights and use them to derive simple solutions. Things like using Postgres extensions to avoid introducing a new technology (like Elasticsearch) and avoid the consistency issues, recognizing that the write throughput is tiny and thus we don't need a message queue. Identifying that the amount of data is also really small, so a simple read replica and/or cache is enough, no need to worry about sharding. Staff candidates are able to acknowledge what a complex solution could be and under what conditions it may be necessary, but articulate why, in this situation, the simple option suffices.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **The read:write imbalance drives every decision.** With searches/views vastly outnumbering reviews (as much as 1000:1, ~1 write/sec at 100M users), the write path stays simple — no message queue needed — and effort goes into fast reads.
- **Keep average rating fresh incrementally.** Precomputing via a daily cron is stale; instead store `num_reviews` and update the average synchronously per review with `(old_rating * num_reviews + new_rating) / (num_reviews + 1)`, guarded by **optimistic locking** to avoid lost updates.
- **Enforce constraints at the persistence layer.** "One review per user per business" belongs in a database `UNIQUE (user_id, business_id)` constraint, not an application-layer check that new services or backfills can bypass.
- **Geospatial search needs specialized indexes.** A plain B-tree on lat/long forces full scans; use geohashes, quadtrees, or R-trees for location, an inverted index for name, and a B-tree for category.
- **Elasticsearch vs. Postgres extensions is a simplicity trade-off.** Elasticsearch covers all three index types but can't be a source of truth and needs CDC to stay in sync; PostGIS + pg_trgm avoid the consistency problem entirely for this small dataset (~10GB businesses, ~1TB reviews).
- **Predefined locations mean polygons, not radii.** Map location names to polygons (GeoJSON) and pre-compute each business's encompassing `location_names` at creation so requests hit a simple inverted index instead of per-request bounding-box math.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: The Building Blocks

<details>
<summary><strong>Q1 · Mid</strong> · What is a geospatial index, and why is a B-tree on <code>(latitude, longitude)</code> not enough?</summary>

A composite B-tree sorts rows by latitude first and longitude second. For a bounding box it can jump to the right latitude band, but inside that band it must check every row, whatever its longitude, so a band through a dense region still means scanning a huge slice of the table. The index has no idea which points are close in two dimensions. A **geospatial index** groups points that are near each other on the map, so one lookup returns only nearby candidates. Common ones are geohashes (nearby points share a string prefix), quadtrees (cells split into four when they fill up) and R-trees (nested bounding rectangles).

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is an inverted index, and why can't <code>LIKE '%coffee%'</code> use a normal index?</summary>

An **inverted index** maps each word to the list of documents that contain it, like the index at the back of a book. Text is split into tokens and normalised (lowercased, often stemmed) at write time, so a search for "coffee" is one lookup that returns the matching business IDs. A B-tree on `name` is sorted from the first character, so it can help with a prefix pattern like `LIKE 'coffee%'`, but a leading `%` means the match can start anywhere and the database must read every row. Postgres's own docs give "no index support" as one reason plain `LIKE` falls short for text search, beside no stemming and no ranking.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What does optimistic locking do, and when is it the right choice?</summary>

**Optimistic locking** lets a writer read without locking, then makes the write conditional on the row being unchanged. In practice the `UPDATE` carries the value it read, such as `WHERE num_reviews = 100`. If another writer got there first, zero rows match, and the loser re-reads and retries. It fits when conflicts are rare, as with reviews on one business, because nobody waits on a lock. When conflicts are frequent, the retries pile up and a pessimistic lock (`SELECT ... FOR UPDATE`) or an atomic in-place update works better.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What is change data capture?</summary>

**Change data capture** (CDC) turns every committed change in a database into an event that other systems can consume. Tools like Debezium read the database's write-ahead log, the same log used for replication, so the app does not have to publish anything. For example, a new review row becomes a change event on a Kafka topic, and a consumer updates the Elasticsearch document. Because it reads committed changes, the index can never see a write the database rolled back. The trade-offs are a few seconds of lag and at-least-once delivery, so consumers must be idempotent.

</details>

### 🧭 Requirements and Design Choices

<details>
<summary><strong>Q5 · Mid</strong> · What are the core requirements and scale for Yelp, and what shapes the design?</summary>

Search by name, location (lat/long) and category, view a business with its reviews, and leave a review with a mandatory 1 to 5 rating and optional text. The goals are search under 500ms, high availability where eventual consistency is fine, and 100M daily users with 10M businesses. The extra constraint is one review per user per business. The huge read to write imbalance (as high as 1000:1) shapes everything: reads need to be fast and the write path stays simple.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · Why is the Review Service separate from the Business Service, and does it need its own database?</summary>

Split services when the functionality is not closely related or when the parts need to scale differently. Search and view are closely related and both read-heavy, so they share the Business Service. Reviews are written rarely, so they get their own service. A separate database is optional. The data is small and tightly coupled to businesses, so sharing one database avoids cross-service joins, and replication handles fault isolation. State the trade-off either way.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · How would you size the data, and does it need a distributed store?</summary>

10M businesses at about 1KB each is about 10GB. With 100 reviews each at 1KB, reviews are about 1TB. That fits one Postgres instance with extensions, so sharding is not needed. Review writes are tiny too: at a 1000:1 read to write ratio, 100M users give about 100K reviews a day, or roughly 1 a second, so no queue is needed on the write path.

</details>

### ⭐ Ratings and Review Constraints

<details>
<summary><strong>Q8 · Mid</strong> · How do you show an average rating in search results without recomputing it for every search?</summary>

Computing `AVG` over a join on every search is too slow and wasteful at this scale. A daily or hourly cron job precomputes it, but then new reviews are not reflected, which feels wrong to the reviewer. The best approach is to store `num_reviews` and `average_rating` on the business and update them synchronously on each review with `(old_rating * num_reviews + new_rating) / (num_reviews + 1)`, which is cheap.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Two reviews arrive at the same time for the same business. What can go wrong and how do you fix it?</summary>

A **lost update**. Both read `(100, 4.0)`, one writes `(101, 4.01)`, and the other overwrites it with `(101, 3.99)`. The correct result is about 4.00 over 102 reviews. Use **optimistic locking**: the update succeeds only if `num_reviews` still has the value read, and a failed writer re-reads and recomputes. Prefer this over a message queue, which adds complexity the tiny write rate does not justify.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Could you skip optimistic locking and just run <code>UPDATE ... SET num_reviews = num_reviews + 1</code>?</summary>

Yes, and it is often simpler. When the new value is computed inside the `UPDATE`, the read and the write are one statement. In Postgres at the default Read Committed level, a second concurrent updater waits for the first to commit, then applies its change to the new row version, so neither review is lost and the app never retries. At Repeatable Read or Serializable the second updater gets a serialization error instead and must retry. Better still, store `rating_sum` and `num_reviews` and compute the average on read, because rewriting a stored float average on every review lets rounding error build up. Optimistic locking is still the right tool when the new value has to be computed in application code.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · How do you guarantee one review per user per business?</summary>

Enforce it in the database with a unique constraint on `(user_id, business_id)`. An application-layer check breaks when other services or backfills write reviews, and it has a race where two simultaneous requests both pass. With the constraint, one insert wins and the other gets a unique-violation error, which the API turns into a clear "already reviewed" response. Constraints belong as close to the persistence layer as possible.

</details>

### 🔎 Search

<details>
<summary><strong>Q12 · Senior</strong> · Which index does each search filter need?</summary>

Location needs a geospatial index (geohash, quadtree or R-tree). Name needs a full-text index built on an inverted index. Category needs a plain B-tree. One search-optimized store that supports all three, such as Elasticsearch, can answer a combined query and return ranked results.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · How do you keep Elasticsearch consistent with the primary database?</summary>

Never use Elasticsearch as the primary database, since it is not built for ACID transactions or strict integrity. Keep the primary store, such as Postgres, as the source of truth and use **change data capture** to stream its changes through a queue to a consumer that updates Elasticsearch. Avoid dual writes from the app: if the second write fails, the two stores disagree and nothing repairs it. The cost of CDC is a sync pipeline and a short lag.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · Would you use Elasticsearch or Postgres with extensions, given this data size?</summary>

At about 1TB, Postgres is reasonable: PostGIS for geospatial indexing, built-in full-text search (`tsvector` with a GIN index) for names, and `pg_trgm` if you need substring or typo-tolerant matching. (`pg_trgm` is trigram similarity, not full-text search.) This avoids a second system and its consistency problems, and staff candidates are expected to spot it because the write throughput is tiny. Elasticsearch is stronger for full-text search at very large scale and for ranking. State the trade-off: simplicity and consistency versus search power at scale.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · Geohash or quadtree for Yelp?</summary>

Both work, and the deciding facts are how often data changes and how uneven it is. A **geohash** is a fixed grid, so it fits in any database as an indexed string, but a cell in Manhattan holds far more businesses than one in the countryside. A **quadtree** splits a cell only when it fills up, so dense cities get small cells and empty areas stay coarse. The cost is that it is usually an in-memory structure you must build and rebuild. Yelp's businesses change rarely and cluster heavily in cities, so the page picks a quadtree.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · The interviewer bans Elasticsearch. What do they want to hear?</summary>

First, pick and justify a geospatial index, weighing geohash against quadtree (R-tree can be mentioned). Second, do **second-pass filtering**: the index returns approximate candidates, so compute the exact distance with the Haversine formula and drop those outside the radius. Third, sequence the phases to shrink the search space fast. Distance is usually the most restrictive filter, so apply it first, then name and category filters on the smaller set.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · How do you support searches like "Pizza in the Mission" or "NYC"?</summary>

A radius around a point does not fit cities and neighborhoods, which have irregular shapes. Map each location name to a polygon, using a `locations` table with name, type and polygon sourced from public datasets such as GeoJSON data, and index the name. Then filter businesses inside the polygon: PostGIS can test a point against a polygon, and Elasticsearch's `geo_shape` query can match `geo_point` fields with a `within` relation.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · Filtering inside a polygon on every request is expensive. What is the better design?</summary>

Precompute the areas for each business when it is created, and store them as a list of location identifiers such as `["bay_area", "san_francisco", "mission_district"]`. Index that field as a keyword in Elasticsearch, so a location search becomes a cheap inverted-index lookup. The geometry work happens once at creation. The cost is recomputing the list if polygons change.

</details>

### 📖 Sources

- PostgreSQL, [Introduction to full text search](https://www.postgresql.org/docs/current/textsearch-intro.html), [pg_trgm](https://www.postgresql.org/docs/current/pgtrgm.html) and [Transaction isolation](https://www.postgresql.org/docs/current/transaction-iso.html). Why `LIKE` has no index support, what trigram indexes do, and how a concurrent `UPDATE` waits and re-applies to the new row version.
- PostGIS, [ST_DWithin](https://postgis.net/docs/ST_DWithin.html). Radius search on `geography` that uses the spatial index for a bounding-box check.
- Elastic, [Geoshape query](https://www.elastic.co/docs/reference/query-languages/query-dsl/query-dsl-geo-shape-query) and [geo_shape field type](https://www.elastic.co/docs/reference/elasticsearch/mapping-reference/geo-shape). Matching `geo_point` or `geo_shape` fields against a polygon, and how shapes are indexed.
- Debezium, [PostgreSQL connector](https://debezium.io/documentation/reference/stable/connectors/postgresql.html). CDC by reading the write-ahead log through logical decoding, with at-least-once delivery.

## 📚 Related Concepts

- [Proximity Search](../DeepDives/ProximitySearch.md) — geohashes, quadtrees, and R-trees for location-based queries.
- [Elasticsearch](../DeepDives/Elasticsearch.md) — the search-optimized store behind multi-faceted name/location/category search.
- [Postgresql](../DeepDives/Postgresql.md) — PostGIS and pg_trgm extensions that avoid a separate search service.
- [Scaling Reads](../Patterns/ScalingReads.md) — the read-heavy pattern that fits viewing/searching businesses.
- [Dealing with Contention](../Patterns/DealingWithContention.md) — optimistic locking for concurrent rating updates.
- [Database Indexing](../CoreConcepts/DatabaseIndexing.md) — B-tree, inverted, and geospatial index fundamentals.
- [Sharding](../CoreConcepts/Sharding.md) — why this small dataset avoids sharding on a single instance.
