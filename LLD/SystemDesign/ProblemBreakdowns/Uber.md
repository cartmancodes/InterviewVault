# 🚗 Uber

> **Overview**: Uber is a ride-sharing platform that connects passengers with nearby, available drivers for on-demand transportation. The core design challenge is matching riders to drivers with low latency and strong consistency (one driver, one ride at a time) while ingesting a firehose of real-time driver location updates and handling demand spikes. This breakdown builds the system up one functional requirement at a time, then deep-dives into geospatial location handling, distributed locking, queuing, and geographic scaling.

## 📋 Table of Contents
- [Understanding the Problem](#understanding-the-problem)
- [The Set Up](#the-set-up)
- [High-Level Design](#high-level-design)
- [Potential Deep Dives](#potential-deep-dives)
- [What is Expected at Each Level?](#what-is-expected-at-each-level)

---

Practice with guided hints and real-time feedback

Watch the author walk through the problem step-by-step

Watch the author walk through the problem step-by-step

## 🧒 Layman's Explanation

Imagine a **dispatcher** on a street corner. You ask the price to go downtown, and the dispatcher quotes it (the **fare estimate**). When you raise your hand, the dispatcher looks at a **live board** of every nearby taxi, picks the closest free one and taps that driver. That driver is **held** for ten seconds and no other rider can tap them. If the driver stays silent, the dispatcher moves to the next one. The hard parts are taxis shouting positions constantly, finding the nearest one without checking every cab, and never losing a raised hand.

```mermaid
flowchart LR
  A["Rider raises hand<br/>(ride request)"] --> B["Dispatcher<br/>(ride matching service)"]
  C["Live board of taxis<br/>(Redis geospatial index)"] --> B
  B --> D["Driver held 10 seconds<br/>(Redis lock with TTL)"]
  D --> E["Tap on the shoulder<br/>(push notification)"]
  style A fill:#FFE4B5
  style B fill:#e1f5ff
  style C fill:#f3e5f5
  style D fill:#FFF6C9
  style E fill:#90EE90
```

## 🎯 Understanding the Problem

> 🚗 What is Uber ? Uber is a ride-sharing platform that connects passengers with drivers who offer transportation services in personal vehicles. It allows users to book rides on-demand from their smartphones, matching them with a nearby driver who will take them from their location to their desired destination.

### [Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#1-functional-requirements)

> Start your interview by defining the functional and non-functional requirements. For user facing applications like this one, functional requirements are the "Users should be able to..." statements whereas non-functional defines the system qualities via "The system should..." statements. Prioritize the top 3 functional requirements. Everything else shows your product thinking, but clearly note it as "below the line" so the interviewer knows you won't be including them in your design. Check in to see if your interviewer wants to move anything above the line or move anything down. Choosing just the top 3 is important to ensuring you stay focused and can execute in the limited time window.

**Core Requirements**

1. Riders should be able to input a start location and a destination and get a fare estimate.
2. Riders should be able to request a ride based on the estimated fare.
3. Upon request, riders should be matched with a driver who is nearby and available.
4. Drivers should be able to accept/decline a request and navigate to pickup/drop-off.

**Below the line (out of scope)**

1. Riders should be able to rate their ride and driver post-trip.
2. Drivers should be able to rate passengers.
3. Riders should be able to schedule rides in advance.
4. Riders should be able to request different categories of rides (e.g., X, XL, Comfort).

### [Non-Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#2-non-functional-requirements)

**Core Requirements**

1. The system should prioritize low latency matching (< 1 minutes to match or failure)
2. The system should ensure strong consistency in ride matching to prevent any driver from being assigned multiple rides simultaneously
3. The system should be able to handle high throughput, especially during peak hours or special events (100k requests from same location)

**Below the line (out of scope)**

1. The system should ensure the security and privacy of user and driver data, complying with regulations like GDPR.
2. The system should be resilient to failures, with redundancy and failover mechanisms in place.
3. The system should have robust monitoring, logging, and alerting to quickly identify and resolve issues.
4. The system should facilitate easy updates and maintenance without significant downtime (CI/CD pipelines).

![Uber Requirements](assets/D5z8XF10EO9s.009kca1u641to.svg)

> Adding features that are out of scope is a "nice to have". It shows product thinking and gives your interviewer a chance to help you reprioritize based on what they want to see in the interview. That said, it's very much a nice to have. If additional features are not coming to you quickly, don't waste your time and move on.

## 🏗️ The Set Up

### Planning the Approach

Before you move on to designing the system, it's important to start by taking a moment to plan your strategy. Fortunately, for these common users facing product-style questions, the plan should be straightforward: build your design up sequentially, going one by one through your functional requirements. This will help you stay focused and ensure you don't get lost in the weeds as you go. Once you've satisfied the functional requirements, you'll rely on your non-functional requirements to guide you through the deep dives.

### 🔑 [Defining the Core Entities](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#core-entities-2-minutes)

I like to begin with a broad overview of the primary entities. At this stage, it is not necessary to know every specific column or detail. We will focus on the intricacies, such as columns and fields, later when we have a clearer grasp. Initially, establishing these key entities will guide our thought process and lay a solid foundation as we progress towards defining the API.

To satisfy our key functional requirements, we'll need the following entities:

1. **Rider**: This is any user who uses the platform to request rides. It includes personal information such as name and contact details, preferred payment methods for ride transactions, etc.
2. **Driver**: This is any users who are registered as drivers on the platform and provide transportation services. It has their personal details, vehicle information (make, model, year, etc.), and preferences, and availability status.
3. **Fare**: This entity represents an estimated fare for a ride. It includes the pickup and destination locations, the estimated fare, and the estimated time of arrival. This could also just be put on the ride object, but we'll keep it separate for now but there is no right or wrong answer here.
4. **Ride**: This entity represents an individual ride from the moment a rider confirms a fare estimate and requests a ride, all the way until its completion. It records all pertinent details of the ride, including the identities of the rider and the driver, vehicle details, state, the planned route, the actual fare charged at the end of the trip, and timestamps marking the pickup and drop-off.
5. **Location**: This entity stores the real-time location of drivers. It includes the latitude and longitude coordinates, as well as the timestamp of the last update. This entity is crucial for matching riders with nearby drivers and for tracking the progress of a ride.

In the actual interview, this can be as simple as a short list like this. Just make sure you talk through the entities with your interviewer to ensure you are on the same page.

![Uber Core Entities](assets/vELvvF0cPiLq.3te5o42p6u57s.svg)

Now, let's proceed to design our system, tackling each functional requirement in sequence. This step-by-step approach will help us maintain focus and manage scope effectively, ensuring a cohesive build-up of the system's architecture.

> As you move onto the design, your objective is simple: create a system that meets all functional and non-functional requirements. To do this, I recommend you start by satisfying the functional requirements and then layer in the non-functional requirements afterward. This will help you stay focused and ensure you don't get lost in the weeds as you go.

### 🔌 [API or System Interface](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#api-or-system-interface-5-minutes)

The API for retrieving a fare estimate is straightforward. We define a simple POST endpoint that takes in the user's current location and desired destination and returns a Fare object with the estimated fare and eta. We use POST here because we will be creating a new Fare entity in the database.

```
POST /fare -> Fare
Body: {
  pickupLocation, 
  destination
}
```

**Request Ride Endpoint:** This endpoint is used by riders to confirm their ride request after reviewing the estimated fare. It initiates the ride matching process by signaling the backend to find a suitable driver, thus creating a new ride object.

```
POST /rides -> Ride
Body: {
  fareId
}
```

> Note that at this point in the flow, we match them with a driver who is nearby and available. However, this is all happening in the backend, so we don't need to explicitly list out an endpoint for this.

**Update Driver Location Endpoint:** Before we can do any matching, we need to know where our drivers are. This endpoint is used by drivers to update their location in real-time. It is called periodically by the driver client to ensure that the driver's location is always up to date.

```
POST /drivers/location -> Success/Error
Body: {
        lat, long
    }

- note the driverId is present in the session cookie or JWT and not in the body or path params
```

> Always consider the security implications of your API. I regularly see candidates passing in data like userId , timestamps , or even fareEstimate in the body or query parameters. This is a red flag as it shows a lack of understanding of security best practices. Remember that you can't trust any data sent from the client as it can be easily manipulated. User data should always be passed in the session or JWT, while timestamps should be generated by the server. Data like fareEstimate should be retrieved from the database and never passed in by the client.

**Accept Ride Request Endpoint:** This endpoint allows drivers to accept a ride request. Upon acceptance, the system updates the ride status and provides the driver with the pickup location coordinates.

```
PATCH /rides/:rideId -> Ride
Body: {
  accept/deny
}
```

The `Ride` object would contain information about the pickup location and destination so the client can display this information to the driver.

## 🏗️ [High-Level Design](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#high-level-design-10-15-minutes)

### 1) Riders should be able to input a start location and a destination and get an estimated fare

The first thing that users will do when they open the app to request a ride is search for their desired destination. At this point, the client will make a request to our service to get an estimated price for the ride. The user will then have a chance to request a ride with this fare or do nothing.

Lets lay out the necessary components for communicating between the client and our microservices, adding our first service, "Ride Service" which will handle fare estimations

![Uber Simple Fare Estimation](assets/djumalvJ67oy.36j66of5vmwik.svg)

The core components necessary to fulfill fare estimation are:

1. **Rider Client**: The primary touchpoint for users is the Rider Client, available on iOS and Android. This client interfaces with the system's backend services to provide a seamless user experience.
2. **API Gateway**: Acting as the entry point for client requests, the API Gateway routes requests to the appropriate microservices. It also manages cross-cutting concerns such as authentication and [rate limiting](https://www.hellointerview.com/learn/system-design/problem-breakdowns/distributed-rate-limiter).
3. **Ride Service**: This microservice is tasked with managing ride state, starting with calculating fare estimates. It interacts with third-party mapping APIs to determine the distance and travel time between locations and applies the company's pricing model to generate a fare estimate. For the sake of this interview, we abstract this complexity away.
4. **Third Party Mapping API**: We use a third-party service (like Google Maps) to provide mapping and routing functionality. It is used by the Ride Service to calculate the distance and travel time between locations.
5. **Database:** The database is, so far, responsible for storing Fare entities. In this case, it creates a fare with information about the price, eta, etc.

Let's walk through exactly how these component interact when a rider requests a fare estimate.

1. The rider enters their pickup location and desired destination into the client app, which sends a POST request to our backend system via `/fare`
2. The API gateway receives the request and handles any necessary authentication and rate limiting before forwarding the request to the Ride Service.
3. The Ride Service makes a request to the Third Party Mapping API to calculate the distance and travel time between the pickup and destination locations and then applies the company's pricing model to the distance and travel time to generate a fare estimate.
4. The Ride Service creates a new Fare entity in the Database with the details about the estimated fare.
5. The service then returns the Fare entity to the API Gateway, which forwards it to the Rider Client so they can make a decision about whether accept the fare and request a ride.

### 2) Riders should be able to request a ride based on the estimated fare

Once a user reviews the estimated fare and ETA, they can request a ride. By building upon our existing design, we can extend it to support ride requests pretty easily.

We don't need to add any new services at all, we just need to add a Ride table to our Database.

![Riders should be able to request a ride based on the estimated fare](assets/i60di8SMHkZ0.3ubdlhjo75l3v.svg)

Then, when a request comes in, this is how we handle it.

1. The user confirms their ride request in the client app, which sends a POST request to our backend system with the id of the Fare they are accepting.
2. The API gateway performs necessary authentication and rate limiting before forwarding the request to the Ride Service.
3. The Ride Service receives the request and creates a new entry in the Ride table, linking to the relevant Fare that was accepted, and initializing the Ride's status as `requested`.
4. Next, it triggers the matching flow so that we can assign a driver to the ride (see below)

### 3) Upon request, riders should be matched with a driver who is nearby and available

Now we need to introduce some new components in order to facilitate driver matching.

1. **Driver Client**: In addition to the Rider Client, we introduce the Driver Client, which is the interface for drivers to receive ride requests and provide location updates. The Driver Client communicates with the Location Service to send real-time location updates.
2. **Location Service**: Manages the real-time location data of drivers. It is responsible for receiving location updates from drivers, storing this information in the database, and providing the Ride Matching Service with the latest location data to facilitate accurate and efficient driver matching.
3. **Ride Matching Service**: Handles incoming ride requests and utilizes a sophisticated algorithm (abstracted away for the purpose of this interview) to match these requests with the best available drivers based on proximity, availability, driver rating, and other relevant factors.

![Upon request, riders should be matched with a driver who is nearby and available](assets/bYJolUkOr9cB.0d8y-u1y8v645.svg)

Let's walk through the sequence of events that occur when a user requests a ride and the system matches them with a nearby driver:

1. The user confirms their ride request in the client app, which sends a POST request to our backend system with the ID of the fare they are accepting.
2. The API gateway performs necessary authentication and rate limiting before forwarding the request to the Ride Service.
3. The Ride Service creates a ride object as mentioned above, and then forwards the request to the Ride Matching Service to trigger the matching workflow (we'll discuss ways to make this more robust later, keeping it simple for now).
4. Meanwhile, at all times, drivers are sending their current location to the location service, and we are updating our database with their latest location lat & long so we know where they are.
5. The matching workflow then uses these updated locations to query for the closest available drivers in an attempt to find an optimal match.

### 4) Drivers should be able to accept/decline a request and navigate to pickup/drop-off

Once a driver is matched with a rider, they can accept the ride request and navigate to the pickup location.

We only need to add one additional service to our existing design.

1. **Notification Service**: Responsible for dispatching real-time notifications to drivers when a new ride request is matched to them. It ensures that drivers are promptly informed so they can accept ride requests in a timely manner, thus maintaining a fluid user experience. Notifications are sent via APNs (Apple Push Notification service) and FCM (Firebase Cloud Messaging) for iOS and Android devices, respectively.

![Uber Simple Driver Accept](assets/0yNJk6wmNU4P.3th_w8cig9af_.svg)

Let's walk through the sequence of events that occur when a driver accepts a ride request and completes the ride:

1. After the Ride Matching Service determines the ranked list of eligible drivers, it sends a notification to the top driver on the list via APNs or FCM.
2. The driver receives a notification that a new ride request is available. They open the Driver Client app and accept the ride request, which sends a PATCH request to our backend system with the `rideID`.
a) If they decline the ride instead, the system will send a notification to the next driver on the list.
3. The API gateway receives the requests and routes it to the Ride Service.
4. The Ride Service receives the request and updates the status of the ride to "accepted" and updates the assigned driver accordingly. It then returns the pickup location coordinates to the Driver Client.
5. With the coordinates in hand, the Driver uses on client GPS to navigate to the pickup location.

Interviewer looking for a push notification to drivers? Our realtime updates pattern breakdown walks through the options from long-polling to SSE to Websockets.

The diagram below traces the full request-to-acceptance flow over time, tying together the services introduced across functional requirements 2 through 4.

```mermaid
sequenceDiagram
    participant R as Rider Client
    participant GW as API Gateway
    participant RS as Ride Service
    participant RM as Ride Matching Service
    participant LS as Location Service
    participant NS as Notification Service
    participant D as Driver Client

    R->>GW: POST /rides (fareId)
    GW->>RS: forward (auth, rate limit)
    RS->>RS: create Ride, status = requested
    RS->>RM: trigger matching workflow
    D-->>LS: periodic location updates
    RM->>LS: query nearest available drivers
    RM->>NS: notify top-ranked driver
    NS->>D: push via APNs / FCM
    D->>GW: PATCH /rides/:rideId (accept)
    GW->>RS: forward accept
    RS->>RS: status = accepted, assign driver
    RS->>D: return pickup coordinates
```

## 🔬 [Potential Deep Dives](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#deep-dives-10-minutes)

With the core functional requirements met, it's time to dig into the non-functional requirements via deep dives. These are the main deep dives I like to cover for this question.

> The degree to which a candidate should proactively lead the deep dives is a function of their seniority. For example, it is completely reasonable in a mid-level interview for the interviewer to drive the majority of the deep dives. However, in senior and staff+ interviews, the level of agency and ownership expected of the candidate increases. They should be able to proactively look around corners and identify potential issues with their design, proposing solutions to address them.

### 1) How do we handle frequent driver location updates and efficient proximity searches on location data?

Managing the high volume of location updates from drivers and performing efficient proximity searches to match them with nearby ride requests is a difficult task, and our current high-level design most definitely does not handle this well. There are two main problems with our current design that we need to solve:

1. **High Frequency of Writes**: Given we have around 10 million drivers, sending locations roughly every 5 seconds, that's about 2 million updates a second! Whether we choose something like DynamoDB or PostgreSQL (both great choices for the rest of the system), either one would either fall over under the write load, or need to be scaled up so much that it becomes prohibitively expensive for most companies.
2. **Query Efficiency**: Without any optimizations, to query a table based on lat/long we would need to perform a full table scan, calculating the distance between each driver's location and the rider's location. This would be extremely inefficient, especially with millions of drivers. Even with indexing on lat/long columns, traditional B-tree indexes are not well-suited for multi-dimensional data like geographical coordinates, leading to suboptimal query performance for [proximity searches](https://www.hellointerview.com/learn/system-design/deep-dives/proximity-search). This is essentially a non-starter.

> For DynamoDB in particular, 2M writes a second of 100 bytes at on-demand pricing ( $1.25 per million WRUs) would cost you over $200k a day. Learn more about DynamoDB and its limitations here

So, what can we do to address these issues?

The bad approach is what we briefly describe above, and what we have coming out of our high-level design. This approach involves directly writing each driver's location update to the database as it comes in, and performing proximity searches on this raw data. It's considered a bad approach because it doesn't scale well with the high volume of updates from millions of drivers, and it makes proximity searches inefficient and slow. This method would likely lead to system overload, high latency, and poor user experience, making it unsuitable for a large-scale ride-sharing application like this.

Instead of writing each driver location update directly to the database, updates are aggregated over a short interval and then batch-processed. This reduces the number of write operations. For proximity searches, a specialized geospatial database with appropriate indexing is used to efficiently query nearby drivers.

Batch processing is a common technique for reducing the number of write operations to a database. It involves collecting data over a predefined time interval and then writing it to the database in a single batch operation. This can significantly reduce the number of write transactions, which can help in improving write throughput and reducing lock contention.

For proximity searches, a specialized geospatial database with appropriate indexing is used to efficiently query nearby drivers. Geospatial databases use specialized data structures, such as [quad-trees](https://en.wikipedia.org/wiki/Quadtree), to index driver locations, allowing for faster execution of proximity searches. Quad-trees are particularly well-suited for two-dimensional spatial data like geographic coordinates, as they partition the space into quadrants recursively, which can significantly speed up the process of finding all drivers within a certain area around a ride request.

If we were to go with PostgreSQL, it actually support a plugin called [PostGIS](https://postgis.net/) that allows us to use geospatial data types and functions without needing an additional database.

The interval between batch writes introduces a delay, which means the location data in the database may not reflect the drivers' most current positions. This can lead to suboptimal driver matches.

We can address all the limitation of the previous solutions by using an in-memory data store like [Redis](https://www.hellointerview.com/learn/system-design/deep-dives/redis), which supports geospatial data types and commands. This allows us to handle real-time driver location updates and proximity searches with high throughput and low latency while minimizing storage costs with automatic data expiration.

Redis is an in-memory data store that supports geospatial data types and commands. It uses [geohashing](https://www.pubnub.com/guides/what-is-geohashing/) to encode latitude and longitude coordinates into a 52-bit integer score within a sorted set, where each member (e.g., `driverId`) is associated with its geohash score. This allows for efficient storage and querying of geospatial data.

Redis provides [geospatial commands](https://redis.io/commands/geoadd/) like `GEOADD` for adding location data and `GEOSEARCH` for querying nearby locations within a given radius or bounding box. These commands are highly optimized for geospatial data and can be used to efficiently handle real-time driver location updates and proximity searches. The `GEOSEARCH` command, introduced in Redis 6.2, replaces and enhances the functionality of the older `GEORADIUS` and `GEORADIUSBYMEMBER` commands, offering more flexibility and performance improvements.

We no longer have a need for batch processing since Redis can handle the high volume of location updates in real-time. Since each `GEOADD` command overwrites the previous location for a given driver, we always have the most recent position. To handle stale data from drivers who go offline, we can run a periodic cleanup process that removes drivers whose last update timestamp exceeds a threshold (e.g., 30 seconds). One approach is to maintain a companion sorted set keyed by timestamp, and periodically remove entries older than the threshold from both the timestamp set and the geo set.

The main challenge with this approach would be durability. Since Redis is an in-memory data store, there's a risk of data loss in case of a system crash or power failure. However, this risk can be mitigated in a few ways:

1. Redis persistence: We could enable Redis persistence mechanisms like RDB (Redis Database) or AOF (Append-Only File) to periodically save the in-memory data to disk.
2. Redis Sentinel: We could use Redis Sentinel for high availability. Sentinel provides automatic failover if the master node goes down, ensuring that a replica is promoted to master.

Even if we experience data loss due to a system failure, the impact would be minimal. Since driver location updates come in every 5 seconds, we would only need that long to recover and rebuild the state of our system. This quick recovery time ensures that our system remains robust and reliable, even in the face of potential failures.

![Real-Time In-Memory Geospatial Data Store](assets/39MKsicabM4Z.3uhjyhe7_3rc2.svg)

### 2) How can we manage system overload from frequent driver location updates while ensuring location accuracy?

High-frequency location updates from drivers can lead to system overload, straining server resources and network bandwidth. This overload risks slowing down the system, leading to delayed location updates and potentially impacting user experience. In most candidates original design, they have drivers ping a new location every 5 seconds or so. This follow up question is designed to see if they can intelligently reduce the number of pings while maintaining accuracy.

We can address this issue by implementing adaptive location update intervals, which dynamically adjust the frequency of location updates based on contextual factors such as speed, direction of travel, proximity to pending ride requests, and driver status. This allows us to reduce the number of location updates while maintaining accuracy.

The driver's app uses ondevice sensors and algorithms to determine the optimal interval for sending location updates. For example, if the driver is stationary or moving slowly, updates can be less frequent. Conversely, if the driver is moving quickly or changing direction often, updates are sent more frequently.

The main challenge with this approach is the complexity of designing effective algorithms to determine the optimal update frequency. This requires careful consideration and testing to ensure accuracy and reliability. But, if done well, it will significantly reduce the number of location updates and improve system efficiency.

> Don't neglect the client when thinking about your design. Many candidates get in a habit of drawing a small client box and moving on. In many cases, we need client side logic to improve the efficiency and scalability of our system. As you saw, we can reduce the number of pings by using ondevice sensors and algorithms to determine the optimal interval for sending location updates. Similarly, in the case of a file upload service, the client is responsible for chunking and compression.

### 3) How do we prevent multiple ride requests from being sent to the same driver simultaneously?

We defined consistency in ride matching as a key non-functional requirement. This means that we only request one driver at a time for a given ride request AND that each driver only receives one ride request at a time. That driver would then have 10 seconds to accept or deny the request before we move on to the next driver if necessary. If you've solved [Ticketmaster](https://www.hellointerview.com/learn/system-design/problem-breakdowns/ticketmaster) before, you know this problem well -- as it's almost exactly the same as ensuring that a ticket is only sold once while being reserved for a specific amount of time at checkout.

The key intuition is that we need to lock drivers to prevent multiple ride requests from being sent to the same driver simultaneously. The question then just becomes, "how"? One approach is to use application-level locking, where each instance of the Ride Matching Service marks a ride request as "locked" when it is sent to a driver. It then starts a timer for the lock duration. If the driver does not accept the ride within this period, the instance manually releases the lock and makes the request available to other drivers.

This approach has several issues, here are the main ones:

- **Lack of Coordination:** With multiple instances of the Ride Matching Service running, there's no centralized coordination, leading to potential race conditions where two instances might attempt to lock the same ride request simultaneously.
- **Inconsistent Lock State:** If one instance sets a lock but fails before releasing it (due to a crash or network issue), other instances have no knowledge of this lock, which can leave the ride request in a locked state indefinitely.
- **Scalability Concerns:** As the system scales and the number of instances increases, the problem of coordinating locks across instances becomes more pronounced, leading to a higher likelihood of errors and inconsistencies.

To solve the coordination problem, we can move the lock into the database. This allows us to use the database's built-in transactional capabilities to ensure that only one instance can lock a ride request at a time. When we send a request to a driver, we would update the
status of that driver to "outstanding_request", or something similar. If the driver accepts the request, we update the status to "accepted" and if they deny it, we update the status to "available". We can then use a simple timeout mechanism within the Ride Service to ensure that the lock is released if the driver does not respond within the 10 second window.

While we solved the coordination issue, we still run into issues with relying on a in-memory timeout to handle unlocking if the driver does not respond. If the Ride Service crashes or is restarted, the timeout will be lost and the lock will remain indefinitely. This is a common issue with in-memory timeouts and why they should be avoided when possible. One solution is to have a cron job that runs periodically to check for locks that have expired and release them. This works, but adds unnecessary complexity and introduces a delay in unlocking the ride request.

To solve the timeout issue, we can use a distributed lock implemented with an in-memory data store like Redis. When a ride request is sent to a driver, a lock is created with a unique identifier (e.g., `driverId`) and a TTL set to the acceptance window duration of 10 seconds. The Ride Matching Service attempts to acquire a lock on the `driverId` in Redis. If the lock is successfully acquired, it means no other service instance can send a ride request to the same driver until the lock expires or is released. If the driver accepts the ride within the TTL window, the Ride Matching Service updates the ride status to "accepted" in the database, and the lock is released in Redis. If the driver does not accept the ride within the TTL window, the lock in Redis expires automatically. This expiration allows the Ride Matching Service to consider the driver for new ride requests again.

The main challenge with this approach is the system's reliance on the availability and performance of the in-memory data store for locking. This requires robust monitoring and failover strategies to ensure that the system can recover quickly from failures and that locks are not lost or corrupted. Given locks are only held for 10 seconds, this is a reasonable tradeoff as the ephemerality of the data makes it easier to recover from failures.

A driver moves through a small set of lock states as a request is offered to them. The Redis lock's TTL is what automatically returns a non-responsive driver to the pool, no cron job required.

```mermaid
stateDiagram-v2
    [*] --> Available
    Available --> OutstandingRequest: request sent<br/>Redis lock, TTL 10s
    OutstandingRequest --> Accepted: driver accepts<br/>within TTL
    OutstandingRequest --> Available: driver denies<br/>or lock expires
    Accepted --> [*]
```

![Distributed Lock with TTL](assets/w1oLKDU9Bc_c.1-2rkd4agby-o.svg)

### 4) How can we ensure no ride requests are dropped during peak demand periods?

During peak demand periods, the system may receive a high volume of ride requests, which can lead to dropped requests. This is particularly problematic during special events or holidays when demand is high and the system is under stress. We also need to protect against the case where an instance of the Ride Matching Service crashes or is restarted, leading to dropped rides.

The simplest approach is to process ride requests as they come in without any queuing system (as is currently done in our design). This is a first-come, first-served approach and what we currently have in our high-level design.

The main issue with this approach is that it does not scale well during high-demand periods. As the number of incoming requests increases, the system may become overwhelmed and start dropping requests, leading to a poor user experience. We can scale our ride matching service horizontally to handle more requests, but with sudden surges in demand, we may not be able to scale quickly enough to prevent dropped requests.

Additionally, if a Ride Matching Service goes down, any ride requests that were being processed by that instance would be lost. This could result in riders waiting indefinitely for a match that will never come, leading to a poor user experience and potential loss of customers. There's no built-in mechanism for request recovery or failover in this approach.

To address this issue, we can introduce a [queueing system](https://www.hellointerview.com/learn/system-design/in-a-hurry/key-technologies#queue) with dynamic scaling. When a ride request comes in, it is added to the queue. The Ride Matching Service then processes requests from the queue in a first-come, first-served manner. If the queue grows too large, the system scales horizontally by adding more instances of the Ride Matching Service to handle the increased load. This allows us to scale the system dynamically based on demand, ensuring that no requests are dropped. We can also partition the queues based on geographic regions to further improve efficiency.

We could use a distributed message queue system like [Kafka](https://www.hellointerview.com/learn/system-design/deep-dives/kafka), which allows us to commit the offset of the message in the queue only after we have successfully found a match. This way, if the Ride Matching Service goes down, the match request would still be in the queue, and a new instance of the service would pick it up. This approach ensures that no ride requests are lost due to service failures and provides fault tolerance to our system.

The main challenge with this approach is the complexity of managing a queueing system. We need to ensure that the queue is scalable, fault-tolerant, and highly available. We can address this by using a managed queueing service like Amazon SQS, Amazon MSK (Managed Streaming for Apache Kafka), or Confluent Cloud, which provide these capabilities out of the box. This allows us to focus on the business logic of the system without worrying about the underlying infrastructure.

The other issue with this approach is that since it is a FIFO queue you could have requests that are stuck behind a request that is taking a long time to process. This is a common issue with FIFO queues and can be addressed by using a priority queue instead. This allows us to prioritize requests based on factors like driver proximity, driver rating, and other relevant factors. This ensures that the most important requests are processed first, leading to a better user experience.

![Queue with Dynamic Scaling](assets/zksUbdcb65X0.1hnxmvc45j40b.svg)

### 5) What happens if a driver fails to respond in a timely manner?

Our system works great when the drivers either accept or deny the ride request, but what if the drop their phone in the passenger seat and take a break? How do we ensure that the ride request continues to be processed? Ideally we'd want the system to move on to the next driver if the current driver doesn't respond in a timely manner.

Human-in-the-loop processes are a big signal of when to use the Multi-Step Processes pattern. In fact, Uber is the original author of the open source project Cadence which gave birth to the leading durable execution framework Temporal, built specifically for use-cases like this one.

We can implement a delay queue mechanism to automatically retry ride requests with the next available driver if the current driver doesn't respond within the timeout period. When a ride request is sent to a driver, we simultaneously schedule a delayed message in a queue (like Amazon SQS delay queue) that gets processed after the 10-second timeout period.

The delayed message contains the ride request details and the driver who was originally contacted. When the delayed message is processed, the system checks if the ride is still unassigned. If so, it automatically moves to the next driver in the ranked list and sends them the ride request, while scheduling another delayed message for the new driver.

This approach ensures that ride requests continue to be processed even if drivers don't respond, maintaining system resilience and improving user experience by reducing wait times.

The main challenge with this approach is managing the complexity of multiple delayed messages and ensuring they are properly canceled when a driver accepts the ride. If a driver accepts the ride after the delayed message is already scheduled but before it's processed, we need to ensure the delayed message is handled gracefully and doesn't cause the ride to be reassigned incorrectly.

Additionally, this approach requires careful coordination between the delay queue and the ride matching service to ensure consistency and avoid race conditions.

A more robust solution is to use a durable execution framework like [Temporal](https://temporal.io/) or AWS Step Functions. These systems provide built-in support for timeouts, retries, and state management in a way that survives service crashes and restarts.

With durable execution, the entire ride matching workflow is modeled as a durable workflow that can handle complex business logic, including driver timeouts, retries, and fallback mechanisms. The workflow maintains its state persistently, so even if the service crashes, the workflow can be resumed from where it left off.

For example, a Temporal workflow would:

1. Send the ride request to the first driver
2. Set a 10-second timeout
3. If the driver accepts, complete the workflow
4. If the driver declines or times out, automatically move to the next driver
5. Continue this process until a driver is found or all drivers are exhausted

The entire process is fault-tolerant and can handle service failures, network issues, and other disruptions without losing state or dropping ride requests.

The main challenge with this approach is the additional complexity of introducing a workflow orchestration system. It requires teams to learn new concepts and tools, and adds another component to the system that needs to be monitored and maintained.

However, the benefits of guaranteed execution, built-in fault tolerance, and simplified business logic often outweigh these challenges, especially for mission-critical systems like ride-sharing platforms where dropped requests directly impact revenue and user experience.

### 6) How can you further scale the system to reduce latency and improve throughput?

The simplest approach to scaling is vertical scaling, where we increase the capacity of our existing servers by adding more CPU, memory, or storage. This is a quick and easy way to increase capacity, but it has several limitations.

This solution sucks for many reasons. First, it is expensive and requires downtime to upgrade the servers. Second, it is not infinitely scalable. At some point, we will hit the limits of vertical scaling and need to scale horizontally. Lastly, it is not fault tolerant. If the server fails, the system goes down. We can address this by adding redundancy, but that is a bandaid and not a real solution. In an interview, it's hardly worth discussing this options as it's not practical for a system of this scale.

A better approach is to scale horizontally by adding more servers. We can do this by sharding our data geographically and using read replicas to improve read throughput. This allows us to scale the system to handle more requests while reducing latency and improving throughput. Importantly, this not only allows us to scale but it reduces latency by reducing the distance between the client and the server. This applies to everything from our services, message queue, to our databases -- all of which can be sharded geographically. The only time that we would need to scatter gather (i.e., query multiple shards) is when we are doing a proximity search on a boundary.

The main challenge with this approach is the complexity of sharding and managing multiple servers. We need to ensure that data is distributed evenly across shards and that the system can handle failures and rebalancing. We can address this by using [consistent hashing](https://www.hellointerview.com/learn/system-design/deep-dives/consistent-hashing) to distribute data across shards and by implementing a replication strategy to ensure that data is replicated across multiple servers. This allows us to scale the system horizontally while maintaining fault tolerance and high availability.

After applying the "Great" solutions, your updated whiteboard should look something like this:

![Uber Final](assets/l08JLmmtAjTe.3zm4aacojwi2w.svg)

## 🎤 [What is Expected at Each Level?](https://www.hellointerview.com/blog/the-system-design-interview-what-is-expected-at-each-level)

Ok, that was a lot. You may be thinking, "how much of that is actually required from me in an interview?" Let's break it down.

### Mid-level

**Breadth vs. Depth:** A mid-level candidate will be mostly focused on breadth (80% vs 20%). You should be able to craft a high-level design that meets the functional requirements you've defined, but many of the components will be abstractions with which you only have surface-level familiarity.

**Probing the Basics:** Your interviewer will spend some time probing the basics to confirm that you know what each component in your system does. For example, if you add an API Gateway, expect that they may ask you what it does and how it works (at a high level). In short, the interviewer is not taking anything for granted with respect to your knowledge.

**Mixture of Driving and Taking the Backseat:** You should drive the early stages of the interview in particular, but the interviewer doesn't expect that you are able to proactively recognize problems in your design with high precision. Because of this, it's reasonable that they will take over and drive the later stages of the interview while probing your design.

**The Bar for Uber:** For this question, an E4 candidate will have clearly defined the API endpoints and data model, landed on a high-level design that is functional and meets the requirements. They would have understood the need for some spatial index to speed up location searches, but may not have landed on a specific solution. They would have also implemented at least the "good solution" for the ride request locking problem.

### Senior

**Depth of Expertise**: As a senior candidate, expectations shift towards more in-depth knowledge — about 60% breadth and 40% depth. This means you should be able to go into technical details in areas where you have hands-on experience. It's crucial that you demonstrate a deep understanding of key concepts and technologies relevant to the task at hand.

**Advanced System Design**: You should be familiar with advanced system design principles. For example, knowing how to use a search-optimized data store like [Elasticsearch](https://www.hellointerview.com/learn/system-design/deep-dives/elasticsearch) for event searching is essential. You're also expected to understand the use of a distributed cache or similar for locking drivers and to discuss detailed scaling strategies (it's ok if this took some probing/hints from the interviewer), including sharding and replication. Your ability to navigate these advanced topics with confidence and clarity is key.

**Articulating Architectural Decisions**: You should be able to clearly articulate the pros and cons of different architectural choices, especially how they impact scalability, performance, and maintainability. You justify your decisions and explain the trade-offs involved in your design choices.

**Problem-Solving and Proactivity**: You should demonstrate strong problem-solving skills and a proactive approach. This includes anticipating potential challenges in your designs and suggesting improvements. You need to be adept at identifying and addressing bottlenecks, optimizing performance, and ensuring system reliability.

**The Bar for Uber:** For this question, E5 candidates are expected to speed through the initial high level design so you can spend time discussing, in detail, at least 2 of the solutions to speed up location searches, the ride request locking problem, or the ride request queueing problem. You should also be able to discuss the pros and cons of different architectural choices, especially how they impact scalability, performance, and maintainability.

### Staff+

**Emphasis on Depth**: As a staff+ candidate, the expectation is a deep dive into the nuances of system design — I'm looking for about 40% breadth and 60% depth in your understanding. This level is all about demonstrating that, while you may not have solved this particular problem before, you have solved enough problems in the real world to be able to confidently design a solution backed by your experience.

You should know which technologies to use, not just in theory but in practice, and be able to draw from your past experiences to explain how they'd be applied to solve specific problems effectively. The interviewer knows you know the small stuff (REST API, data normalization, etc) so you can breeze through that at a high level so you have time to get into what is interesting.

**High Degree of Proactivity**: At this level, an exceptional degree of proactivity is expected. You should be able to identify and solve issues independently, demonstrating a strong ability to recognize and address the core challenges in system design. This involves not just responding to problems as they arise but anticipating them and implementing preemptive solutions. Your interviewer should intervene only to focus, not to steer.

**Practical Application of Technology**: You should be well-versed in the practical application of various technologies. Your experience should guide the conversation, showing a clear understanding of how different tools and systems can be configured in real-world scenarios to meet specific requirements.

**Complex Problem-Solving and Decision-Making**: Your problem-solving skills should be top-notch. This means not only being able to tackle complex technical challenges but also making informed decisions that consider various factors such as scalability, performance, reliability, and maintenance.

**Advanced System Design and Scalability**: Your approach to system design should be advanced, focusing on scalability and reliability, especially under high load conditions. This includes a thorough understanding of distributed systems, load balancing, caching strategies, and other advanced concepts necessary for building robust, scalable systems.

**The Bar for Uber:** For a staff+ candidate, expectations are high regarding depth and quality of solutions, particularly for the complex scenarios discussed earlier. Great candidates are diving deep into at least 3+ key areas, showcasing not just proficiency but also innovative thinking and optimal solution-finding abilities. A crucial indicator of a staff+ candidate's caliber is the level of insight and knowledge they bring to the table. A good measure for this is if the interviewer comes away from the discussion having gained new understanding or perspectives.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **Build sequentially, one functional requirement at a time.** Fare estimate → request ride → match nearby driver → driver accept/navigate. Each step adds only the services it needs (Ride Service, then Location + Ride Matching Services, then Notification Service).
- **Raw location writes don't scale — use an in-memory geospatial store.** ~10M drivers pinging every 5s is ~2M writes/sec, which crushes DynamoDB/PostgreSQL. Redis with `GEOADD`/`GEOSEARCH` (geohashing into a sorted set) handles real-time updates and proximity search, with `GEOADD` overwriting each driver's latest position.
- **Push work to the client to cut load.** Adaptive location update intervals (using on-device sensors — slower/stationary means fewer pings) reduce write volume while preserving accuracy.
- **Strong consistency in matching = a distributed lock.** Locking a `driverId` in Redis with a 10s TTL guarantees one request per driver at a time, and TTL expiry auto-releases the lock without fragile in-memory timeouts or cron jobs.
- **Protect against demand spikes and crashes with a queue.** A Kafka/SQS queue with dynamic scaling (offset committed only after a match) prevents dropped requests during peaks and survives Ride Matching Service failures; a durable execution framework (Temporal, Step Functions) handles driver-timeout retries statefully.
- **Scale by sharding geographically.** Sharding services, queues, and databases by region reduces latency and load; scatter-gather is only needed for proximity searches that straddle a shard boundary.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: The Building Blocks

<details>
<summary><strong>Q1 · Mid</strong> · What is a quadtree, and why does it beat a B-tree on latitude and longitude for "drivers near me"?</summary>

A **quadtree** splits a map region into four quadrants, and splits any quadrant again once it holds more points than its capacity. Busy areas end up with small cells and empty areas with large ones. A search visits only the cells that overlap the search circle. A B-tree sorts on one column, so an index on latitude returns a strip of latitude that crosses the whole map, and every row in it must still be checked for longitude. Example: a pickup in a dense downtown reads a few small cells, while an empty desert is one big cell. The cost is that constantly moving points force constant updates to the tree, which is one reason the design prefers a fixed grid such as Redis geohash for live drivers.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is a distributed lock, and why does a lock on a driver need a TTL?</summary>

A **distributed lock** gives mutual exclusion across many machines by storing the lock in a shared store, so only one matcher instance at a time can act on a resource. In Redis it is a key set only if absent (`SET key value NX PX ttl`). The **TTL** makes the lock expire on its own, so a matcher that crashes while holding it cannot block that driver forever. The price is that a slow holder can outlive its lock without knowing. Example: a 10 second lock on `driverId` covers the acceptance window, and if the matcher dies the driver is free again 10 seconds later.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What does at-least-once delivery mean for a queue consumer, and why does it force idempotent processing?</summary>

**At-least-once** means a message is never lost but may be processed more than once. It is what you get when a consumer processes a message and only then saves its position, such as a Kafka offset commit. If the consumer crashes after processing but before committing, the next consumer gets the same message again. So the handler must be **idempotent**: running it twice has the same effect as once. Example: "set ride 7 to matched with driver 42 if it is still requested" is safe to replay, because the second run finds the ride already matched and changes nothing. "Add 1 to driver 42's trip count" is not, because a replay counts the trip twice.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What is durable execution, and what does it fix that an in-memory timer cannot?</summary>

**Durable execution** means a workflow engine, such as Temporal, records each workflow's state and progress, so after a crash it resumes where it left off instead of starting over or vanishing. Its timers are persisted too: if the worker is down when a timer fires, the workflow continues once a worker is back. An in-memory timer lives in one process, so a restart loses it. Example: "offer driver A, wait 10 seconds, then offer driver B" survives a matcher pod restart in the middle of the wait.

</details>

### 🧭 Requirements and Core Flow

<details>
<summary><strong>Q5 · Mid</strong> · What are the core requirements and the key non-functional constraints for Uber?</summary>

The core flows are fare estimate, ride request, matching with a nearby available driver, and driver accept or decline. The non-functional constraints are matching in under a minute (or failing), strong consistency so no driver gets two rides at once, and high throughput at peaks, such as 100k requests from the same location.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · Walk me through what happens from the rider asking for a fare to the driver accepting.</summary>

The rider's app calls the fare endpoint through the API gateway. The Ride Service gets distance and time from a third-party mapping API, applies the pricing model, and stores a Fare. When the rider accepts, a Ride is created with status `requested`, and the Ride Matching Service is triggered. Meanwhile, drivers send locations to the Location Service. The matcher finds the closest available drivers, ranks them, and the Notification Service pushes the request to the top driver through APNs or FCM. The driver's accept sets the ride to `accepted` and returns pickup coordinates.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · Why does the design keep fares and rides in the database and use a separate Location Service?</summary>

Fares and rides are transactional records of what the rider agreed to and how the trip progresses. Driver location is a different workload, a firehose of constantly overwritten positions used for matching. Keeping it in its own service lets it be built for write volume and proximity search, and scaled independently of ride state.

</details>

### 📍 Location Updates and Proximity Search

<details>
<summary><strong>Q8 · Senior</strong> · Estimate the location write load, and say why a normal database fails.</summary>

About 10 million drivers sending a location every 5 seconds is about 2 million writes a second, or about 173 billion a day. DynamoDB or PostgreSQL would fall over or need enormous capacity. On DynamoDB on-demand, a 100-byte write is one write request unit, and at the current $0.625 per million that is roughly $108k a day. (Older figures of $1.25 per million and over $200k a day predate the 50% on-demand price cut of November 2024.) Proximity queries are also a problem, since without a geospatial structure you scan the table and compute the distance to every driver.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Compare batching location writes into a geospatial database with using Redis geo commands.</summary>

Batching cuts the number of writes, and a geospatial database (for example PostGIS on PostgreSQL, using quad-tree style indexes) answers proximity queries efficiently. But the batch interval makes stored locations stale, so matches can be suboptimal. **Redis** removes the batching. `GEOADD` overwrites each driver's latest position in a sorted set keyed by a geohash score, and `GEOSEARCH` finds drivers within a radius or box, all in memory at high throughput. The trade-off is durability.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Redis is in memory. What happens to driver locations if it crashes, and how do you handle stale drivers?</summary>

Enable persistence (RDB or AOF) and use Redis Sentinel for automatic failover to a replica. Even with data loss, locations refresh every 5 seconds, so the state rebuilds quickly. Since `GEOADD` only overwrites, drivers who go offline leave stale entries, so run a periodic cleanup process to remove them.

</details>

<details>
<summary><strong>Q11 · Staff</strong> · How would you reduce the volume of location updates without hurting accuracy?</summary>

Use **adaptive update intervals** decided on the driver's device from speed, direction, proximity to pending requests and driver status. A stationary or slow driver sends less often and a fast-moving or turning driver sends more often. This cuts load on servers and network. The cost is the complexity of designing and testing the algorithm so accuracy holds.

</details>

### 🔒 Consistent Matching

<details>
<summary><strong>Q12 · Senior</strong> · How do you make sure a driver never receives two ride requests at once?</summary>

Lock the driver while a request is outstanding. Application-level locks fail with several matcher instances because they lack coordination, can leave stale locks after a crash and do not scale. A database status such as `outstanding_request` fixes coordination, but the unlock then relies on an in-memory timeout, which is lost if the service restarts. The best option is a Redis distributed lock on `driverId` with a TTL equal to the 10 second acceptance window, so the lock releases itself.

</details>

<details>
<summary><strong>Q13 · Staff</strong> · What are the risks of relying on Redis for the driver lock, and how do you mitigate them?</summary>

The system now depends on Redis availability, so it needs monitoring and failover. Failover itself is a risk: replication is asynchronous, so a lock written just before the primary dies can vanish and a second matcher can lock the same driver. Keep the database as the final guard, so accepting a ride is a conditional update that succeeds only if the driver has no active ride. A lost lock then costs a duplicate request at worst, never a double assignment. Acquire with `SET NX` plus a TTL, and release only if the stored value is still yours, so a slow matcher cannot delete another's lock. Locks live only 10 seconds and the TTL doubles as cleanup, so the blast radius is small and no cron job is needed.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · A driver taps accept after their 10 seconds ran out and the ride went to someone else. What should happen?</summary>

The accept must fail cleanly. Make it a conditional update that names the expected state and the offered driver, for example set the ride to `accepted` only where its status is still the outstanding offer to this driver. A late accept changes zero rows, and the driver is told the request expired. The lock's expiry alone cannot decide this, because the driver's request can arrive after the lock is gone. The same check lets a stale timeout message be ignored once the ride is already accepted.

</details>

### 🌊 Peaks, Timeouts and Scale

<details>
<summary><strong>Q15 · Senior</strong> · How do you avoid dropping ride requests during a surge or when a matcher instance crashes?</summary>

Put a queue in front of the Ride Matching Service with dynamic scaling. With Kafka, commit the offset only after a match is found, so a crashed instance's request is picked up again. Offsets commit in order within a partition, so one slow match holds back the commits behind it, and a crash redelivers those requests too, which means matching must be idempotent. A plain FIFO queue can block requests behind a slow one, so a priority queue can reorder by factors like driver proximity. The cost is running the queue, which a managed service (SQS, MSK, Confluent Cloud) reduces.

</details>

<details>
<summary><strong>Q16 · Senior</strong> · A driver puts their phone down and never responds. How does the system move on?</summary>

A **delay queue** schedules a message for the timeout when the request is sent. When it fires, the system checks whether the ride is still unassigned and, if so, offers it to the next driver and schedules another. The complexity is cancelling or ignoring the delayed message if the driver accepts late, and avoiding races with the matcher.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · When would you reach for Temporal or Step Functions in the matching flow?</summary>

A human-in-the-loop process with timeouts and retries is a signal for **durable execution** (the multi-step process pattern). The workflow sends the request to a driver, sets a 10 second timeout, completes on accept and moves to the next driver on decline or timeout. Its state is persisted, so it resumes after a crash. The trade-off is one more system for the team to learn and operate. Mention that Uber authored Cadence, which led to Temporal.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · How would you scale the whole system for latency and throughput?</summary>

Vertical scaling is easy but expensive, needs downtime, has a limit and is not fault tolerant. Scale horizontally and shard services, queues and databases geographically, so rides and drivers in a region stay together, which reduces latency. Use read replicas for reads. Proximity searches that cross a shard boundary need scatter-gather. The risks are uneven distribution and rebalancing, which consistent hashing helps with.

</details>

### 📖 Sources

- Redis, [GEOADD](https://redis.io/docs/latest/commands/geoadd/), [GEOSEARCH](https://redis.io/docs/latest/commands/geosearch/) and [Distributed locks with Redis](https://redis.io/docs/latest/develop/clients/patterns/distributed-locks/). The geohash sorted-set encoding, the radius search, and `SET NX PX` with an ownership-checked release.
- Wikipedia, [Quadtree](https://en.wikipedia.org/wiki/Quadtree). Recursive four-way splitting with a bucket capacity per cell.
- Apache Kafka, [Design](https://kafka.apache.org/44/design/design/). Why processing before saving the position gives at-least-once delivery, and why idempotent updates make that safe.
- Temporal, [What is Temporal?](https://docs.temporal.io/temporal) and [Timers and Start Delays](https://docs.temporal.io/workflow-execution/timers-delays). Durable execution that resumes after a crash, and persisted timers.
- AWS, [Amazon DynamoDB on-demand pricing](https://aws.amazon.com/dynamodb/pricing/on-demand/) and [the November 2024 price reduction](https://aws.amazon.com/about-aws/whats-new/2024/11/amazon-dynamo-db-reduces-prices-on-demand-throughput-global-tables/). Write request units in 1 KB increments, the current price per million writes, and the 50% cut.

## 📚 Related Concepts

- [Redis](../DeepDives/Redis.md) — the in-memory store powering both geospatial matching and the distributed lock.
- [Proximity Search](../DeepDives/ProximitySearch.md) — quad-trees, geohashing, and geospatial indexing for "nearby driver" queries.
- [Kafka](../DeepDives/Kafka.md) — the durable message queue behind fault-tolerant ride-request processing.
- [Consistent Hashing](../CoreConcepts/ConsistentHashing.md) — how data is distributed evenly across geographic shards.
- [Distributed Locking](../../CoreConcepts/DistributedLocking.md) — the locking primitive that enforces one-driver-one-ride consistency.
- [Managing Long-Running Tasks](../Patterns/ManagingLongRunningTasks.md) — durable execution patterns for the human-in-the-loop matching workflow.
- [Dealing with Contention](../Patterns/DealingWithContention.md) — lock strategies and race conditions when many instances compete.
- [Ticketmaster](Ticketmaster.md) — the same reserve-with-timeout consistency problem in a different domain.
