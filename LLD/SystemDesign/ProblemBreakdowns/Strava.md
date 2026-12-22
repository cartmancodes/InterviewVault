# 🏃 Strava

Practice with guided hints and real-time feedback

> **Overview**: Strava is a fitness tracking application that lets users record and share physical activities — primarily running and cycling — with their network. The design centers on accurately recording GPS-based route, distance, and time during an activity, then sharing completed activities with friends. The defining insight is that the client (a modern smartphone) can do most of the heavy lifting: tracking activities locally and syncing to the server only on completion, which enables offline use and slashes backend load.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [Understanding the Problem](#understanding-the-problem)
- [The Set Up](#the-set-up)
- [High-Level Design](#high-level-design)
- [Potential Deep Dives](#potential-deep-dives)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Think of a run with a **notebook** in your pocket. Every few seconds you jot down where you are, and you add up your distance as you go. You do not phone a friend after every step, because that would drain your battery and the woods have no signal anyway. When you get home, you type the whole notebook up once and post it for friends. Your phone is the notebook and the **client does most of the work**. The server only receives the finished run.

```mermaid
flowchart LR
  A["Runner with notebook<br/>(phone app)"] --> B["Notes every few seconds<br/>(GPS buffer saved to local storage)"]
  B --> C["Post once at the end<br/>(sync on completion)"]
  C --> D["Club shelf<br/>(activity service and database)"]
  D --> E["Friends read the shelf<br/>(activity list)"]
  style A fill:#FFE4B5
  style B fill:#e1f5ff
  style C fill:#90EE90
  style D fill:#f3e5f5
  style E fill:#FFE4B5
```

## 🎯 Understanding the Problem

> 🏃‍♂️🚴‍♀️ What is Strava ? Strava is a fitness tracking application that allows users to record and share their physical activities, primarily focusing on running and cycling, with their network. It provides detailed analytics on performance, routes, and allows social interactions among users.

While Strava supports a wide variety of activities, we'll focus on running and cycling for this question.

### [Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#1-functional-requirements)

**Core Requirements**

1. Users should be able to start, pause, stop, and save their runs and rides.
2. While running or cycling, users should be able to view activity data, including route, distance, and time.
3. Users should be able to view details about their own completed activities as well as the activities of their friends.

**Below the Line (Out of Scope)**

- Adding or deleting friends (friend management).
- Authentication and authorization.
- Commenting or liking runs.

### [Non-Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#2-non-functional-requirements)

**Core Requirements**

1. The system should be highly available (availability >> consistency).
2. The app should function in remote areas without network connectivity.
3. The app should provide the athlete with accurate and up-to-date local statistics during the run/ride.
4. The system should scale to support 10 million concurrent activities.

**Below the Line (Out of Scope)**

- Compliance with data privacy regulations like GDPR.
- Advanced security measures

Here is how it might look on the whiteboard:

![Strava Non-Functional Requirements](assets/tqwxafTj_nBn.2jgzn_d45pafc.svg)

## 🔑 The Set Up

### [Defining the Core Entities](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#core-entities-2-minutes)

Let's begin by outlining the main entities of our system. At this point, we don't need to delve into every specific detail or column. We'll address the finer points, such as individual fields, once we have a better overall picture. For now, identifying these key entities will help shape our thinking and provide a solid foundation as we move towards defining the API.

To satisfy our key functional requirements, we'll identify the following core entities:

1. **User**: Represents a person using the app. Contains profile information and settings.
2. **Activity**: Represents an individual running or cycling activity. Includes activity type (run/ride), start time, end time, route data (GPS coordinates), distance, and duration.
3. **Route**: A collection of GPS coordinates recorded during the activity (this could also just be a field on the Activity entity).
4. **Friend**: Represents a connection between users for sharing activities (note: friend management is out of scope, but the concept is necessary for sharing).

In the actual interview, this can be as simple as a short list like this. Just make sure you talk through the entities with your interviewer to ensure you are on the same page.

![Strava Entities](assets/ovfbIQppjHyF.1d9vz9m7twbg_.svg)

### [The API](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#4-api-or-system-interface)

We'll define the APIs that allow the mobile app to interact with the backend services.

Our goal is to simply go one-by-one through the core requirements and define the APIs that are necessary to satisfy them. Usually, these map 1:1 to the functional requirements, but there are times when multiple endpoints are needed to satisfy an individual functional requirement or where a single endpoint meets the needs of multiple functional requirements (as is the case with our activity state update endpoint below).

First, we'll define an endpoint that can be used to create a new activity.

```
// Create a new activity
POST /activities -> Activity
{
    type: "RUN" | "RIDE"
}
```

Next, we'll add an endpoint that can be used to update the state of that activity.

```
// Update the state of an activity
PATCH /activities/:activityId -> Activity
{
    state: "STARTED" | "PAUSED" 
}
```

> We use PATCH here because we only want to update a subset of the activity's fields. Whereas PUT would require sending the entire resource, with PATCH we only send the fields that are being updated -- a, albeit minor, improvement in efficiency. In your interview, PUT and PATCH are functionally equivalent. However, you will come across some interviewers who are RESTful API hawks and will argue this point with you, so it's best to be prepared.

When it comes to tracking activity data, we'll add a POST endpoint that is used to update the activity's route and distance.

```
// Add a new location to the activity's route
POST /activities/:activityId/routes -> Activity
{
    location: GPSCoordinate,
}
```

When it comes to sharing activities with friends, we'll say that this happens automatically when an activity is saved, so instead of a endpoint for sharing, we can just update our existing endpoint that updates the activity state to include a "COMPLETE" state.

```
// Mark an activity as complete using the same endpoint we use to update the activity state
PATCH /activities/:activityId -> Activity
{
    state: "COMPLETE"
}
```

To view activities, we'll need a list view that shows either our activities or the activities of our friends. This list will just show basic information about the activity, such as the distance, duration, and date.

```
// Get a list of activities for a user
GET /activities?mode={USER|FRIENDS}&page={page}&pageSize={pageSize} -> Partial<Activity>[]
```

> The Partial<Activity> type simply means that we are returning a subset of the activity fields. This is done to limit the amount of data we send over the network. This notation is what I use and is derived from TypeScript, but you can use whatever notation you'd like. This is just a personal preference.

When we click on an activity, we'll want to see more details about like the maps with the route and any additional metrics or details (that are out of scope for this question).

```
// Get an activity by id
GET /activities/:activityId -> Activity
```

## 🏗️ [High-Level Design](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#high-level-design-10-15-minutes)

Let's address each functional requirement and design components to satisfy them. The best strategy here, especially if it's a question you've never seen before, is to start with the simplest possible system that satisfies the functional requirements and then layer on complexity to satisfy the non-functional requirements during your deep dives.

> I often get asked, "If I already know the more complex design, should I still start simple?" The answer is nuanced. If you have a well-thought-out, more sophisticated solution in mind, it's perfectly acceptable to present it during the high-level design. That said, it's crucial to strike a balance. Going deep too early can result in you running out of time before you've met all the functional requirements and, thus, not answered the question.

### 1) Users should be able to start, pause, stop, and save their runs and rides.

We need to design a system that correctly handles both our create activity endpoint and our update activity state endpoint.

We can start by sketching out a very basic client-server architecture:

![Users should be able to start, pause, stop, and save their runs and rides.](assets/Z4vPI-GqOH7T.1ibuckkl9lgmc.svg)

1. **Client App**: Users interact with the system through a mobile app.
2. **Activity Service**: Handles incoming requests for creating and updating activities.
3. **Database**: Stores information about activities, including route, distance, and time.

A user is going to start by opening the app and clicking the "Start Activity" button:

1. The client app will make a POST request to `/activities` to create a new activity, specifying whether it's a run or a ride.
2. The Activity Service will create the activity in the database and return the activity object to the client.
3. If the user opts to pause or resume their activity, they'll make a PATCH request to `/activities/:activityId` with the updated state and the Activity Service will update the activity in the database accordingly.
4. When the activity is over, the user will click the "Save Activity" button. This will trigger a PATCH request to `/activities/:activityId` with the state set to "COMPLETE".

One interesting part of the design is how to handle the activity time when a user pauses their activity. A naive approach to handling the amount of time elapsed in an activity would be to manage time based on a `startTimeStamp` and then, when an activity is ended, calculate the elapsed time by subtracting the `startTimeStamp` from the current time.

However, this approach would be problematic if a user pauses their activity. The `startTimeStamp` would remain unchanged and the elapsed time would continue to increment, which would be inaccurate.

One common way we could handle this, we can maintain time via a log of status update and timestamp pairs. For example, we could have the following log:

```
[
    { status: "STARTED", timestamp: "2021-01-01T00:00:00Z" },
    { status: "PAUSED", timestamp: "2021-01-01T00:10:00Z" },
    { status: "RESUMED", timestamp: "2021-01-01T00:15:00Z" },
    { status: "STOPPED", timestamp: "2021-01-01T00:20:00Z" }
]
```

When the user clicks "Stop Activity", we can calculate the elapsed time by summing the durations between each pair of timestamps, excluding pauses. In the example above, the elapsed time would be 15 minutes (10 minutes + 5 minutes).

This may seem like overkill for our simple requirement, but it would allow for natural expansions into a feature that shows athletes when they were paused and for how long, as well as a breakdown of "total time" vs "active time."

The activity moves through a small state machine driven by our `PATCH /activities/:activityId` endpoint:

```mermaid
stateDiagram-v2
    [*] --> Started: POST /activities<br/>then PATCH state=STARTED
    Started --> Paused: PATCH state=PAUSED
    Paused --> Resumed: PATCH state=RESUMED
    Resumed --> Paused: PATCH state=PAUSED
    Started --> Stopped: user clicks Stop
    Resumed --> Stopped: user clicks Stop
    Stopped --> Complete: PATCH state=COMPLETE
    Complete --> [*]: shared with friends
```

### 2) While running or cycling, users should be able to view activity data, including route, distance, and time.

When the activity is in progress we need to both update the state and display the activity data to the user.

The first, and most important, part of this is to accurately track the distance and route of the activity. We can do this by recording the user's GPS coordinates at a constant interval. We make the assumption that they are using a modern smartphone with GPS capabilities, so we can use the GPS coordinates to calculate the distance using the [Haversine formula](https://en.wikipedia.org/wiki/Haversine_formula).

![While running or cycling, users should be able to view activity data, including route, distance, and time.](assets/TBRqfrL5kYDm.3m6lltkyo5-9t.svg)

Here is how this would work:

1. The client app will record the user's GPS coordinates at a constant interval, let's say 2 seconds for a bike ride and 5 seconds for a run. To do this, we'll utilize the built-in location services provided by both iOS and Android:
  - For iOS: We'll use the Core Location framework, specifically the `CLLocationManager` class. We can set up location updates using `startUpdatingLocation()` method and implement the `locationManager(_:didUpdateLocations:)` delegate method to receive location updates.
  - For Android: We'll use the Google Location Services API, part of Google Play Services. We can use the `FusedLocationProviderClient` class and call `requestLocationUpdates()` method to receive periodic location updates.
2. The client app will then send these new coordinates to our `/activities/:activityId` endpoint.
3. The Activity Service will update the Route table in the database for this activity with the new coordinates and the time the coordinates were recorded.
4. We will also update the distance field by calculating the distance between the new coordinate and the previous one using the Haversine formula.

> You absolutely do not need to know the libraries and frameworks to use here to get GPS coordinates. The point of this question is to test your knowledge of system design, not mobile development. However, it is important to understand that most modern smartphones have built-in GPS capabilities and that most mobile apps use the relevant libraries and frameworks to access this data. I've just included them here to give you an idea of how it works in practice.

Astute readers are likely already yelling at their screen as they've realized that we don't need to send these updates to the server, instead handling the logic locally on the client. You're right. We'll get into this in the deep dive. The reality is most of the time I ask this question, candidates overlook this optimization and we get to it later in the interview.

### 3) Users should be able to view details about their own completed activities as well as the activities of their friends.

Once activities are completed, we should have them already saved in the database and all we needed to do was update their state to "COMPLETE" using the same endpoint we used to update the activity state.

When it comes to viewing activities, we only need to query the DB for the activities with this "COMPLETE" state, while also filtering on the `mode` query param to either show the user's activities or their friends' activities which can be done with a simple WHERE clause.

Example queries:

```sql
-- For mode = USER
SELECT * FROM activities 
WHERE state = "COMPLETE"
AND userId = :userId
LIMIT :pageSize OFFSET (:page - 1) * :pageSize

-- For mode = FRIENDS
SELECT * FROM activities 
WHERE state = "COMPLETE"
AND userId IN (SELECT friendId FROM friends WHERE userId = :userId)
LIMIT :pageSize OFFSET (:page - 1) * :pageSize
```

Our friends table will have two columns, `userId` and `friendId`. We'll consider relationships to be bi-directional, so for each new friendship we will add two entries to the table, one with the `userId` and `friendId` and the other with the `userId` and `friendId` reversed. By using a composite primary key on (`userId`, `friendId`) and adding an index on `userId`, we can ensure querying for a user's friends is efficient while preventing duplicate friendships.

This initial GET request returns a list of activities with just the basic information and the `activityId` for each activity. When the user clicks on an activity, we can make a second, more detailed GET request using the `activityId` to get the full activity details.

![Users should be able to view details about their own completed activities as well as the activities of their friends.](assets/oA6ITZXC_rBU.1lhpv3c7qim30.svg)

The full flow is thus,

1. User navigates to the activities list page on the app.
2. Client makes a GET request to `/activities?mode={USER|FRIENDS}&page={page}&pageSize={pageSize}` to get the list of activities.
3. The list of activities is rendered in the UI and the user clicks on an activity to view details.
4. Client makes a GET request to `/activities/:activityId` to get the full activity details to render on a new details page.

For showing the map, we can use a combination of the route data and the Google Maps API. We can pass the array of coordinates to the Google Maps API and it will draw a line connecting all the points.

## 🔬 [Potential Deep Dives](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#deep-dives-10-minutes)

At this point, we have a basic, functioning system that satisfies the functional requirements. However, there are a number of areas we could dive deeper into to improve efficiency, offline functionality, scalability, and realtime-sharing.

This list of deep dives is, of course, not exhaustive. It is instead an accumulation of some of the most popular directions I've seen this interview take.

### 1) How can we support tracking activities while offline?

Many athletes will opt to workout in remote areas with no network connectivity, but they still want to be able to track their activities. This brings us to an impactful realization that re-shapes the entire system.

The key insight is that, so long as we don't support realtime-sharing of activities, we can record activity data locally, directly on the clients device and only sync activity data back to the server when the activity completes and/or the user is back online.

Importantly, this actually solves several problems for us:

1. We can track activities without worrying about network reliability on the client side.
2. Even when the client has a fine network connection, we save network bandwidth by avoiding pinging location updates to the server every few seconds (instead, only sending on run completion or pause).
3. Showing accurate and up-to-date activity data to the user is easy as it all happens synchronously on their device.

> This question highlights an important, often overlooked aspect of system design: the client as an active participant. Modern smartphones and browsers have access to a wide variety of sensors, substantial memory and processing power, and significant local storage. Many candidates overlook the client's capabilities, focusing solely on server-side solutions. However, for systems like Strava, Dropbox, or Spotify, the client often plays a critical role in the overall design, enabling features like offline functionality, reducing server load, and improving user experience.

So how does this work in practice?

1. Just like in our high-level design, we use on-device location services to record the user's GPS coordinates at a constant interval.
2. We record this event data locally on the device in an in-memory buffer (e.g., an array of GPS coordinate and timestamp pairs).
3. To prevent data loss in case of device shutdown or battery depletion, we'll periodically persist this buffer to the device's local storage every ~10 seconds:
  - For iOS: We can use Core Data for larger, structured datasets, or UserDefaults for smaller amounts of simple key-value data.
  - For Android: We can use Room database for larger, structured datasets, or SharedPreferences for smaller amounts of simple key-value data.
4. When the app is reopened or the activity is resumed, we first check local storage for any saved data and load it into our in-memory buffer before continuing to record new data.
5. Once the activity is complete and the device is online, we send all the accumulated data to our server in a single request. For very long activities, we might need to implement a chunking strategy to handle large amounts of data efficiently.
6. We can also implement a background sync mechanism that attempts to upload data periodically when a connection becomes available, even if the activity isn't complete yet. This balances efficiency with data durability.
7. Upon confirmation that the data was saved to our remote database, we can delete the local buffer and are ready to go again.

This approach ensures that even if the device unexpectedly shuts down, we'll only lose a maximum of 10 seconds of activity data (or whatever interval we choose for our periodic saves). However, it's important to balance the frequency of GPS tracking and data persistence with battery life considerations.

![How can we support tracking activities while offline?](assets/r8_nEeyH-d7D.2qlzii6nxs4kw.svg)

> The exact implementation details may vary depending on the mobile platform and the size of the data being stored. For larger datasets, using a local SQLite database
> might be more appropriate than options like UserDefaults or SharedPreferences. But the details of this are reserved more for Mobile System Design interviews, not a
> general SWE interview.

> We're done with our first deep dive, and we still have a simple client-server architecture. Why? Especially when most of our other breakdowns use microservices? The truth is, there is no one right answer here. But in this case, we offloaded so much of the write load to the client that we don't have a ton for our backend to do. What we do have still needs to scale, and we will get to that in a bit, but we don't need separate microservices to scale independently given no significant read/write skew across different paths. It could be argued that this will make it harder for the engineering team to grow, with everyone touching the same codebase, but if Meta can famously manage it, so can we.

### 2) How can we scale to support 10 million concurrent activities?

Now that we track activities locally, scaling our backend became pretty easy! We cut down on the number of requests our backend services receive by a factor of 100x since we only send data once a run completes now. Our production engineering team is going to be thrilled, so too the finance team.

We do still have some potential bottlenecks that are worth addressing.

Let's start by looking at our database. With ~100M DAU doing an activity each day we add up to ~100M new activities each day. Over a year, that's ~36500M activities or ~36.5B activities.

To estimate the amount of storage we need for each activity, we can break it down as follows:

- Basic metadata like status, userID, start/end time, etc should be pretty cheap. Let's say ~100 bytes per activity.
- The route is the most expensive part. If the average activity is 30 minutes and we take GPS coordinates, on average, every ~3 seconds, then we'll have about 600 points per activity. Each route row needs a latitude and longitude field as well as a timestamp. This is an additional `(8bytes + 8bytes + 8bytes) * 600 = ~15KB`.

`15KB * 36.5B = 547.5TB of data each year`

This is a good amount of data, but it's far from unmanageable. Here are some things we could do to handle this:

1. We can shard our database to split the data across multiple database instances. We can shard by the time that the activity was completed since the majority of our queries will want to see recent activities.
2. We could introduce data tiering. The chances that someone wants to view a run from several years ago are pretty low. To reduce storage costs, we could move older data to cheaper storage tiers:
  - Hot data (recent activities) stays in fast, expensive storage
  - Warm data (3-12 months old) moves to slower, cheaper storage
  - Cold data (>1 year old) moves to archival storage like S3
3. We can introduce caching if needed. If we find that we are frequently querying the same activities, we can introduce caching to reduce the read load on our database. This would not be a priority for me, as read throughput should be pretty low. but its the first thing we would do if load times become unacceptable.

The strategies we've discussed here are all common among systems where we need to scale writes. This challenge is common to many system design challenges and it's useful to understand the pattern for instances where interviewers may want to dive deeper.

What database should we choose?

Hot take. It doesn't really matter. This is a large but totally manageable amount of data; there is no crazy read or write throughput, and data is relational but not heavily so. Realistically, all popular major database technologies would work great here.

For the Activity Service, given both read and write throughput should be pretty low, I see no reason to break this into microservices that scale independently. Instead, when we run into issues with memory, cpu, or network limitation we can just scale the service horizontally.

![How can we scale to support 10 million concurrent activities?](assets/oq1r-wW6858t.3v8aqjapj5dmw.svg)

### 3) How can we support realtime sharing of activities with friends?

One common follow up question in this interview is, "what happens when you want to allow friends to follow along with activities in real-times". In this case, friends don't just see activity statistics once completed, but they can watch you mid run/bike ride -- seeing your stats and routes update in near real-time.

This moves the design closer to other popular realtime systems like [FB Live Comments](https://www.hellointerview.com/learn/system-design/problem-breakdowns/fb-live-comments) or [Whatsapp](https://www.hellointerview.com/learn/system-design/problem-breakdowns/whatsapp).

To enable real-time sharing with friends, we'll reintroduce periodic server updates during activities. While maintaining local device logic for user-facing data, we'll send location updates to the server every 2-5 seconds. As the server gets these updates, they'll be persisted in the database and broadcast to all of the user's friends.

Now, I know what you're likely thinking, "Websockets!" This isn't wrong per se, you could absolutely implement this with websockets or SSE, but I'd strongly argue it's over-engineering the problem.

While you could introduce a real-time tracking service which connects to friends clients via Websocket or SSE and use pub-sub to broadcast updates to friends, this introduces a lot of unnecessary complexity.

Instead, there are two key insights that suggest a simpler, polling mechanism will be more effective:

1. Updates are predictable: Unlike with Messenger or Live Comments, we know that the next update should come in the next 2-5 seconds. This predictability allows for efficient polling intervals.
2. Real-time precision isn't critical: Friends don't need to see up-to-the-second information. A slight delay of a few seconds is acceptable and won't significantly impact the user experience.

One of the most important things to understand about the realtime updates pattern is when it's not necessary! In our pattern breakdown we give you a simple flow chart that you can follow to determine which protocols to use and how to architecture your backend.

Informed by these insights, we can implement a simple polling mechanism where friends' clients periodically request updates at the same interval that the athlete's device is sending updates to the server (offset by a few seconds to account for latency).

```mermaid
sequenceDiagram
    participant A as Athlete Client
    participant S as Activity Service
    participant DB as Database
    participant F as Friend Client
    A->>S: POST location update (every 2-5s)
    S->>DB: persist location, broadcast to friends
    loop Poll every 2-5s (offset for latency)
        F->>S: GET latest locations
        S->>DB: read recent locations
        DB-->>S: locations
        S-->>F: buffered locations (lagged 5-10s for smooth animation)
    end
```

We can further enhance the user experience by implementing a smart buffering system. This approach involves intentionally lagging the displayed location data by one or two update intervals (e.g., 5-10 seconds). By buffering the data, we can create a smoother, more continuous animation of the athlete's movement. This eliminates the jarring effect of sudden position changes that can occur with real-time updates. To friends viewing the activity, the athlete will appear to be in constant motion, creating a more engaging, "live-stream-like" experience. While this approach sacrifices absolute real-time accuracy, it provides a significantly improved visual experience that better matches users' expectations of how a live tracking feature should look and feel. The intentional lag also helps compensate for any network latency, ensuring a more consistent experience across different network conditions.

### 4) How can we expose a leaderboard of top athletes?

Another natural extension to this problem could be to expose a leader board of the top athletes by activity type and distance. We could filter by country, region, city, etc.

Here are some approaches we could take:

The simplest thing we can do is to query the DB for all activities and then group them by user and sum the distance. We can assume we have some user table with basic information like name, email, country, etc.

This would look something like this:

```sql
SELECT
    u.name,
    SUM(a.distance) as total_distance
FROM activities a
JOIN users u ON a.userId = u.userId
WHERE a.state = "COMPLETE"
AND a.type = "RUN"
GROUP BY u.userId
ORDER BY total_distance DESC
```

Naturally, this query will be pretty slow given it is running an aggregation over millions of activities. There are several ways we can optimize this.

The leaderboard design evolves through three stages, each addressing the weakness of the last:

```mermaid
graph LR
    N["Naive query<br/>GROUP BY + SUM over<br/>millions of activities"] -->|"slow, high DB load"| P["Periodic aggregation<br/>pre-computed table<br/>daily batch job"]
    P -->|"stale, eventual<br/>consistency"| R["Redis Sorted Sets<br/>ZINCRBY on write<br/>ZRANGE on read"]
    style N fill:#FCE5EA
    style P fill:#FFF6C9
    style R fill:#DDF3EC
```

This approach faces significant scalability issues. As the number of activities increases, query performance will degrade rapidly. The system would need to scan and aggregate millions of records for each leaderboard request, leading to high latency and increased database load. Additionally, this method doesn't account for the dynamic nature of leaderboards, where rankings can change frequently as new activities are logged.

To improve on the naive approach, we can implement a periodic aggregation system. This involves creating a separate leaderboard table that stores pre-calculated totals for each user. A background job would run at regular intervals (e.g., daily) to update these aggregates based on new activities. The leaderboard query then becomes a simple SELECT from this pre-aggregated table, sorted by total distance.

![Periodic Aggregation](assets/9bg9YgBtiyzN.1e9_imiwergf6.svg)

While this method significantly reduces query time for leaderboard requests, it introduces eventual consistency. The leaderboard won't reflect real-time changes, potentially leading to user confusion if their latest activity isn't immediately reflected in their ranking. In addition, determining the optimal frequency for updates can be tricky – too frequent updates could strain system resources, while infrequent updates lead to stale data.

For a more scalable and real-time solution, we can leverage [Redis](https://www.hellointerview.com/learn/system-design/deep-dives/redis), an in-memory data structure store. We'll use Redis Sorted Sets to maintain leaderboards, with user IDs as members and their total distances as scores. When a new activity is logged, we increment the user's score in the sorted set. To query the leaderboard, we simply retrieve the top N members from the sorted set, which Redis can do extremely efficiently.

What happens when we want to filter by country or time range?

To handle filtering by country or time range, we can extend our Redis-based approach:

1. For country filtering:
  - We can create separate sorted sets for each country, e.g., "leaderboard:run:USA", "leaderboard:run:Canada", etc.
  - When an activity is logged, we update both the global leaderboard and the country-specific leaderboard.
  - To query a country-specific leaderboard, we simply use the appropriate country-specific sorted set.

```
# Add an activity to the leaderboard (increment user's total distance)
redis.zincrby(f"leaderboard:run:global", distance, user_id)
redis.zincrby(f"leaderboard:run:USA", distance, user_id)

# Query the leaderboard (get top users by total distance)
redis.zrange(f"leaderboard:run:global", 0, -1, desc=True, withscores=True)
```

1. For time range filtering, we have a more sophisticated approach that combines both sorted sets and hashes:
  - We'll use a combination of Redis sorted sets and hashes to store both timestamp and distance information.
  - For each activity, we'll store:
    1. A sorted set entry with the activity ID as the member and timestamp as the score.
    2. A hash entry with the activity ID as the key, containing fields for user ID and distance.
  - When querying the leaderboard for a specific time range:
    1. Use ZRANGEBYSCORE to get activity IDs within the desired time range.
    2. For these activity IDs, retrieve the corresponding user IDs and distances from the hash.
    3. Aggregate the distances by user ID in-memory.
    4. Sort the aggregated results to produce the final leaderboard.

Here's a pseudo-code example of how this might work:

```python
# When logging a new activity
activity_id = generate_unique_id()
redis.zadd("activities:timestamps", {activity_id: timestamp})
redis.hset(f"activity:{activity_id}", mapping={"user_id": user_id, "distance": distance})

# Querying the leaderboard for last 24 hours
now = current_timestamp()
day_ago = now - 24*60*60
activity_ids = redis.zrangebyscore("activities:timestamps", day_ago, now)

user_distances = {}
for activity_id in activity_ids:
    activity_data = redis.hgetall(f"activity:{activity_id}")
    user_id = activity_data["user_id"]
    distance = float(activity_data["distance"])
    user_distances[user_id] = user_distances.get(user_id, 0) + distance

# Sort users by total distance
leaderboard = sorted(user_distances.items(), key=lambda x: x[1], reverse=True)
```

This approach allows us to efficiently filter by time range and aggregate distances, providing a real-time leaderboard that can be customized for different time periods. We can cache the results with a short TTL to limit the in-memory aggregation while still ensuring freshness.

![Strava System Design](assets/ZZXMYtupeL9O.1if8kmg6fff8h.svg)

The main challenge with this approach is ensuring data consistency between Redis and our primary database. We need to implement a robust system to handle failures and retries when updating Redis. Additionally, we must consider Redis's memory limitations – storing complete leaderboard data for all possible combinations of activity types, time ranges, and geographical filters could consume significant memory. To mitigate this, we might need to implement a caching strategy where we only keep the most frequently accessed leaderboards in Redis and calculate less common ones on-demand.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **The client is an active participant.** Recording GPS, computing distance (Haversine), and buffering data locally on the phone means activities can be tracked fully offline and synced only on completion — the single biggest design lever in this problem.
- **Offloading writes to the client collapses backend load ~100x.** Because location updates no longer stream to the server every few seconds, a simple client-server architecture (no microservices) comfortably scales the writes and reads that remain.
- **Model elapsed time as a status/timestamp log, not a single start timestamp.** Summing the durations between STARTED/PAUSED/RESUMED/STOPPED pairs correctly handles pauses and unlocks "total time" vs "active time" features.
- **Storage is large but manageable (~547.5 TB/year).** Handle it with time-based sharding (recent activities are queried most), data tiering (hot → warm → cold/S3), and caching only if read latency becomes a problem.
- **Realtime friend-following favors polling over WebSockets.** Updates are predictable (every 2-5s) and second-level staleness is acceptable, so polling with intentional 5-10s buffering gives a smooth "live" experience without the complexity of persistent connections.
- **Leaderboards evolve naive → periodic aggregation → Redis Sorted Sets**, using `ZINCRBY`/`ZRANGE` for real-time ranking and separate sorted sets per country/time-range filter.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: The Building Blocks

<details>
<summary><strong>Q1 · Mid</strong> · What does the Haversine formula compute, and why not treat latitude and longitude as plain x and y?</summary>

It computes the **great-circle distance** between two latitude/longitude points: the shortest path over the Earth's surface. Latitude and longitude are angles, not flat coordinates. A degree of longitude covers less ground the further you are from the equator (at 60° latitude, about half as much, since cos 60° = 0.5), so Pythagoras on raw degrees overstates east-west distance. The app sums Haversine distances between consecutive GPS points to get the run's distance. Treating the Earth as a sphere is off by up to about 0.3%, which is fine for a run.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · The phone uploads a finished run, the server saves it, but the response never arrives. What stops the retry from creating a second activity?</summary>

An **idempotency key**. The phone generates the activity's ID (a UUID) on the device when recording starts and sends it with every upload attempt. The server stores the activity under that ID with a unique constraint, so a retry finds the existing row and returns it instead of inserting a copy. The phone deletes its local copy only after a confirmed save. Without the key, every network timeout risks a duplicate run in the athlete's history and a doubled leaderboard total.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What is a Redis sorted set, and why does it fit a leaderboard?</summary>

A sorted set holds unique members, each with a numeric **score**, and keeps them ordered by score. Redis backs it with a skip list plus a hash table, so adding or updating a member costs O(log N) and a range read is already in order. For a distance leaderboard, the member is the user ID and the score is total distance: `ZINCRBY` adds a new run's distance, `ZRANGE` with `REV` returns the top N, and `ZREVRANK` gives one athlete's rank. A SQL `GROUP BY` would redo that sort on every read.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What makes a good shard key, and what goes wrong with a key that only ever increases, such as a timestamp?</summary>

A good **shard key** has many distinct values, spreads rows evenly, and matches how you query, so most reads hit one shard. A key that only increases sends every new insert to the shard that owns the newest range, so one shard takes all the writes while the others sit idle. For Strava, sharding activities by completion time would put each day's roughly 100M new activities on a single shard. Sharding by `userId` spreads writes and keeps one athlete's history on one shard.

</details>

### 🧭 Requirements and Data Model

<details>
<summary><strong>Q5 · Mid</strong> · Which non-functional requirements shape the Strava design, and which one is surprising?</summary>

High availability over consistency, working with no network in remote areas, accurate local stats during the run, and 10 million concurrent activities. The surprising one is offline support, because it moves the work to the phone. Tracking locally satisfies offline use, accuracy of local stats and much of the scale requirement in one move.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · Why track elapsed time as a log of status and timestamp pairs instead of one start timestamp?</summary>

With only a start timestamp, elapsed time keeps growing during a pause, so the result is wrong. With a log of `STARTED`, `PAUSED`, `RESUMED` and `STOPPED` entries, you sum the durations between active pairs and skip pauses. For example, 10 active minutes plus 5 gives 15. The log also unlocks "total time" versus "active time" and showing when and how long the athlete paused.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · How does the activity list for "me" and "friends" work, and how do you model friendships?</summary>

Both modes query activities with state `COMPLETE`. The friends mode filters `userId IN` the user's friends. The friends table has `userId` and `friendId`, stored in both directions for each friendship, with a composite primary key on the pair and an index on `userId`. That makes a friend lookup efficient and prevents duplicates. Add an `ORDER BY` on completion time, newest first, or "recent activities" come back in no defined order. The list returns partial activities, and the detail call loads the full route.

</details>

### 📴 Offline and Scale

<details>
<summary><strong>Q8 · Senior</strong> · Walk me through how the app records an activity with no network. What happens if the phone dies mid-run?</summary>

The app samples GPS at a constant interval (2 seconds for rides, 5 for runs) and keeps points in an in-memory buffer. About every 10 seconds it persists that buffer to local storage. On restart it reloads the saved data before recording more. So the worst case is losing about 10 seconds of data. When the activity completes and the device is online, it uploads everything in one request, chunked if the activity is very long, then clears the local buffer after the server confirms.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · The first design sent every GPS point to the server. What did local tracking change for the backend?</summary>

Request volume dropped by about 100x because data is sent once at completion, not every few seconds. It also saves client bandwidth, and the user sees accurate stats instantly because the math happens on the device. As a result the backend stays a simple client-server architecture with no microservices, since there is little write load left to split out.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Estimate the storage for a year of activities.</summary>

Assume about 100M activities a day, or about 36.5B a year. Metadata is about 100 bytes. A 30-minute activity with a point every 3 seconds has about 600 points, each 8 + 8 + 8 bytes for latitude, longitude and timestamp, so about 15KB. That gives about 547.5TB a year. It is large but manageable with sharding, data tiering and caching if reads are slow.

</details>

<details>
<summary><strong>Q11 · Staff</strong> · How would you shard and tier 547.5TB a year of activities?</summary>

Shard by `userId`, not by completion time. The page suggests time, but a time key sends every new activity to the newest shard, so one shard takes all the writes, and "my activities" has to visit every time shard. With `userId`, writes spread evenly and one athlete's history sits on one shard. Use time inside each shard for **tiering**: hot recent data on fast storage, warm data (3 to 12 months) on cheaper storage, and cold data (over a year) on archival storage like S3. Caching is not the first priority, because read throughput is low. The trade-offs are slower loads for old activities and a friends query that touches several shards.

</details>

<details>
<summary><strong>Q12 · Mid</strong> · Which database would you pick, and would you split the Activity Service into microservices?</summary>

The database choice matters little here. The data is large but manageable, throughput is low, and the data is relational but not heavily so, so any major database works. For the service, read and write throughput is low after local tracking, so scale it horizontally when CPU, memory or network limits appear, instead of splitting it into services.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · One GPS sample jumps 200 m sideways and then snaps back. What does that do to the distance, and how should the app handle it?</summary>

Summing Haversine distances over raw points counts both jumps, so the run gains about 400 m that never happened. Small, constant GPS jitter inflates distance in the same way, most visibly on slow activities. Drop points that imply an impossible speed for the activity type or that the OS reports with poor accuracy, and smooth the track before summing. The trade-off is that aggressive filtering can cut real corners and undercount, so tune the thresholds per activity type.

</details>

### 📡 Live Sharing and Leaderboards

<details>
<summary><strong>Q14 · Senior</strong> · Friends want to follow a run live. Would you use WebSockets or polling?</summary>

Polling. Updates are predictable, one every 2 to 5 seconds, and a few seconds of delay is acceptable, so persistent connections and pub/sub are over-engineering. The athlete's phone posts locations every 2 to 5 seconds, and friends poll at the same interval, offset for latency. WebSockets or SSE would work but add complexity. Know when real-time infrastructure is not necessary.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · What is the smart buffering trick for live following, and what does it cost?</summary>

The friend's client deliberately lags the displayed location by one or two update intervals, about 5 to 10 seconds. That gives smooth, continuous animation instead of jumps between sparse points. The cost is that the live view is always a few seconds behind, which is fine here because friends do not need up-to-the-second data.

</details>

<details>
<summary><strong>Q16 · Senior</strong> · The friends list runs <code>userId IN (friends)</code> on every read. When does that break, and what is the alternative?</summary>

This is **fan-out on read**: each view gathers recent activities from every friend, and once activities are sharded by user it scatters across many shards. It is fine for a few dozen friends but slows down as friend counts and traffic grow. The alternative is **fan-out on write**: when an activity completes, push its ID into a precomputed feed list for each friend, so a read is one range scan of one key. That costs a write per friend and extra storage, so accounts with very large followings are usually merged in at read time instead.

</details>

<details>
<summary><strong>Q17 · Senior</strong> · Design a leaderboard of top athletes by distance. How does the design evolve?</summary>

Start with a `GROUP BY` and `SUM` over all completed activities, which gets slow as rows grow. Next, a periodic batch job fills a pre-aggregated table. That is fast but eventually consistent and stale between runs. The scalable version uses **Redis sorted sets**, with user ID as member and total distance as score. On each activity, `ZINCRBY` the score, and read the top N with `ZRANGE` in descending order (`REV`, or `ZREVRANGE`), since plain `ZRANGE` returns the lowest scores first. The trade-off is keeping Redis consistent with the primary database.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · How do you add country and time-range filters to the Redis leaderboard?</summary>

For country, keep a sorted set per country and update both the global and country sets on each activity. For time ranges, store a sorted set of activity IDs scored by timestamp and a hash per activity with user ID and distance. Query with `ZRANGEBYSCORE`, fetch the hashes, aggregate by user in memory and sort, and cache results with a short TTL. Be ready to say this does not scale: at about 100M activities a day, a "last week" query reads hundreds of millions of hashes. Fixed ranges are better served by one sorted set per period (for example per day or week), each updated with `ZINCRBY` and given an expiry, so a read stays a single top-N lookup. The remaining risks are consistency with the database and the memory cost of many type, range and region combinations.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · How do you keep Redis leaderboards correct when Redis updates fail or the data grows too big?</summary>

Treat the leaderboard as a **derived view** of the primary database, which stays the source of truth, so it can always be rebuilt from completed activities. Retries need care because `ZINCRBY` is not idempotent: a retried update adds the distance twice. So record which activity IDs have been applied, or run a periodic job that recomputes the sets from the database and fixes drift. For memory, keep only the most-used combinations of activity type, time range and geography in Redis and compute rare ones on demand. Some staleness is the accepted trade-off.

</details>

### 📖 Sources

- Chris Veness, Movable Type Scripts, [Calculate distance, bearing and more between Latitude/Longitude points](https://www.movable-type.co.uk/scripts/latlong.html). The Haversine formula for great-circle distance, the up-to-0.3% error of a spherical Earth, and the equirectangular shortcut for short distances.
- Redis, [Redis sorted sets](https://redis.io/docs/latest/develop/data-types/sorted-sets/). The skip list plus hash table behind sorted sets, O(log N) updates, `REV` ranges, ranks and the leaderboard pattern.
- MongoDB, [Choose a Shard Key](https://www.mongodb.com/docs/manual/core/sharding-choose-a-shard-key/). Cardinality, frequency, and why a monotonically increasing shard key sends all new inserts to one place.
- Stripe, [Idempotent requests](https://docs.stripe.com/api/idempotent_requests). How a client-generated key lets a server recognize a retried request and return the first result.

## 📚 Related Concepts

- [Sharding](../../CoreConcepts/Sharding.md) — time-based sharding of activity data so recent-activity queries stay fast.
- [Caching](../../CoreConcepts/Caching.md) — optional read cache for hot activities and short-TTL leaderboard results.
- [Data Modelling](../../CoreConcepts/DataModelling.md) — the User, Activity, Route, and Friend entities and the bi-directional friends table.
- [Redis](../DeepDives/Redis.md) — Sorted Sets and hashes powering the real-time leaderboard.
- [Scaling Writes](../Patterns/ScalingWrites.md) — the sharding/tiering pattern applied to the growing activity store.
- [Real-Time Updates](../Patterns/Real-TimeUpdates.md) — deciding between polling, SSE, and WebSockets for friend-following.
- [FB Live Comments](FbLiveComments.md) · [Whatsapp](Whatsapp.md) — related realtime systems referenced for live activity sharing.
