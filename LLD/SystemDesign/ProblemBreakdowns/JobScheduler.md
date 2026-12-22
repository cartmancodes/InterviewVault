# ⏰ Job Scheduler

Practice with guided hints and real-time feedback

> **Overview**: A job scheduler automatically executes work at specified times or on a recurring schedule — running batch processes, maintenance, or one-off tasks like "send an email at 10 AM Friday". The core challenge is executing jobs within tight precision (2s of their scheduled time) at scale (10k jobs/second) while guaranteeing at-least-once execution, which we solve with a two-layered scheduler that pairs a durable database with a delayed-delivery message queue.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [Understanding the Problem](#understanding-the-problem)
- [The Set Up](#the-set-up)
- [High-Level Design](#high-level-design)
- [Potential Deep Dives](#potential-deep-dives)
- [What is Expected at Each Level?](#what-is-expected-at-each-level)

---

## 🧒 Layman's Explanation

Think of a job scheduler as a very reliable personal assistant. Your **calendar** is the **database** holding every job. Re-reading the whole calendar every second would be hopeless, so each few minutes the assistant copies only what is coming up and sets a **kitchen timer** for each item (a **delayed queue**). When a timer rings, a **helper** (a **worker**) does the task. If a helper drops the ball, the timer quietly resets and another helper tries again, so nothing is forgotten. The catch is that the same letter might get sent twice, so the task must be safe to repeat (**idempotent**).

```mermaid
flowchart LR
    A["Calendar of all jobs<br/>(database)"] --> B["Copy next 5 minutes<br/>(cron every 5 min)"]
    B --> C["Kitchen timers<br/>(delayed queue)"]
    C --> D["Helpers<br/>(workers)"]
    D -->|"dropped ball"| C

    style A fill:#e1f5ff
    style B fill:#FFE4B5
    style C fill:#FFE4B5
    style D fill:#90EE90
```

## 🎯 Understanding the Problem

> ⏰ **What is a Job Scheduler**: A job scheduler is a program that automatically schedules and executes jobs at specified times or intervals. It is used to automate repetitive tasks, run scheduled maintenance, or execute batch processes.

There are two key terms worth defining before we jump into solving the problem:

- **Task**: A task is the abstract concept of work to be done. For example, "send an email". Tasks are reusable and can be executed multiple times by different jobs.
- **Job**: A job is an instance of a task. It is made up of the task to be executed, the schedule for when the task should be executed, and parameters needed to execute the task. For example, if the task is "send an email" then a job could be "send an email to [john@example.com](mailto:john@example.com) at 10:00 AM Friday".

The main responsibility of a job scheduler is to take a set of jobs and execute them according to the schedule.

### [Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#1-functional-requirements-1)

**Core Requirements**

1. Users should be able to schedule jobs to be executed immediately, at a future date, or on a recurring schedule (ie. "every day at 10:00 AM").
2. Users should be able monitor the status of their jobs.

**Below the line (out of scope)**

- Users should be able to cancel or reschedule jobs.

### [Non-Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#2-non-functional-requirements-1)

Now is a good time to ask about the scale of the system in your interview. If I were your interviewer, I would explain that the system should be able to execute 10k jobs per second.

**Core Requirements**

1. The system should be highly available (availability > consistency).
2. The system should execute jobs within 2s of their scheduled time.
3. The system should be scalable to support up to 10k jobs per second.
4. The system should ensure [at-least-once](https://blog.bytebytego.com/i/51197752/At-Least-Once) execution of jobs.

**Below the line (out of scope)**

- The system should enforce security policies.
- The system should have a CI/CD pipeline.

On the whiteboard, this might look like:

![Requirements](assets/4VuiBIp5Wrnm.0a-35n7ef3pqs.svg)

## 🧰 The Set Up

### Planning the Approach

For this question, which is less of a user-facing product and more focused on data processing, we're going to follow the delivery framework outlined [here](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery), focusing on the core entities, then the API, and then the data flow before diving into the high-level design and ending with deep dives.

### [Defining the Core Entities](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#core-entities-2-minutes)

We recommend that you start with a broad overview of the primary entities, even for questions more focused on infrastructure, like this one. It is not necessary to know every specific column or detail yet. We will focus on the intricacies, such as columns and fields, later when we have a clearer grasp of the system.

> Just make sure that you let your interviewer know your plan so you're on the same page. I'll often explain that I'm going to start with just a simple list, but as we get to the high-level design, I'll document the data model more thoroughly.

To satisfy our key functional requirements, we'll need the following entities:

1. **Task**: Represents a task to be executed.
2. **Job**: Represents an instance of a task to be executed at a given time with a given set of parameters.
3. **Schedule**: Represents a schedule for when a job should be executed, either a CRON expression or a specific DateTime.
4. **User**: Represents a user who can schedule jobs and view the status of their jobs.

In the actual interview, this can be as simple as a short list like this. Just make sure you talk through the entities with your interviewer to ensure you are on the same page.

![Entities](assets/VtHTFr1dYRiN.3efpdlr7swmnh.svg)

### [The API](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#4-api-or-system-interface)

Your goal is to simply go one-by-one through the core requirements and define the APIs that are necessary to satisfy them. Usually, these map 1:1 to the functional requirements, but there are times when multiple endpoints are needed to satisfy an individual functional requirement.

First, let's create a job:

```
POST /jobs
{
  "task_id": "send_email",
  "schedule": "0 10 * * *",
  "parameters": {
    "to": "john@example.com",
    "subject": "Daily Report"
  }
}
```

Next, let's query the status of our jobs:

```
GET /jobs?user_id={user_id}&status={status}&start_time={start_time}&end_time={end_time} -> Job[]
```

### [Data Flow](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#optional-data-flow-5-minutes)

Before diving into the technical design, let's understand how data flows through our system. The data flow represents the journey from when a request enters our system to when it produces the final output.

Understanding this flow early in our design process serves multiple purposes. First, it helps ensure we're aligned with our interviewer on the core functionality before getting into implementation details. Second, it provides a clear roadmap that will guide our high-level design decisions. Finally, it allows us to identify potential bottlenecks or issues before we commit to specific architectural choices.

1. A user schedules a job by providing the task to be executed, the schedule for when the task should be executed, and the parameters needed to execute the task.
2. The job is persisted in the system.
3. The job is picked up by a worker and executed at the scheduled time.
  - If the job fails, it is retried with exponential backoff.
4. Update the job status in the system.

> Note that this is simple, we will improve upon as we go, but it's important to start simple and build up from there.

## 🏗️ [High-Level Design](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#high-level-design-10-15-minutes-1)

We start by building an MVP that works to satisfy the core functional requirements. This does not need to scale or be perfect. It's just a foundation for us to build upon later. We will walk through each functional requirement, making sure each is satisfied by the high-level design.

### 1) Users should be able to schedule jobs to be executed immediately, at a future date, or on a recurring schedule

When a user schedules a job, they'll provide the task to be executed, the schedule for when the job should be executed, and the parameters needed to execute the task. Let's walk through how this works:

1. The user makes a request to a `/jobs` endpoint with:
  - Task ID (which task to run)
  - Schedule (when to run it)
  - Parameters (what inputs the task needs)
2. We store the job in our database with a status of `PENDING`. This ensures that:
  - We have a persistent record of all jobs
  - We can recover jobs if our system crashes
  - We can track the job's status throughout its lifecycle

![Schedule Jobs](assets/SEwRci3y4Y2S.3sm18z5mu_rt7.svg)

When it comes to choosing a database, the hard truth is that any modern database will work. Given no need for strong consistency and our data has few relationships, I'm going to opt for a flexible key value store like [DynamoDB](https://www.hellointerview.com/learn/system-design/deep-dives/dynamodb) to make scaling later on easier. If you're interviewing at a company that prefers open-source solutions, you might go with [Cassandra](https://www.hellointerview.com/learn/system-design/deep-dives/cassandra) instead. But, like I said, Postgres or MySQL would work just as well, you'd just need to pay closer attention to scaling later on.

Let's start with a simple schema for our Jobs table to see why this approach needs refinement:

```
{
  "job_id": "123e4567-e89b-12d3-a456-426614174000",
  "user_id": "user_123",
  "task_id": "send_email",
  "scheduled_at": 1715548800,
  "parameters": {
    "to": "john@example.com",
    "subject": "Daily Report"
  },
  "status": "PENDING"
}
```

This works fine for one-time jobs, but it breaks down when we consider recurring schedules. Consider a daily email report that needs to run at 10 AM every day. We could store the CRON expression (`0 10 * * *`) in our table, but then how do we efficiently find which jobs need to run in the next few minutes? We'd need to evaluate every single CRON expression in our database—clearly not scalable.

This brings us to a key insight: we need to separate the _definition_ of a job from its _execution instances_. Think of it like a calendar: you might have an event that repeats every Monday, but in your calendar app, you see individual instances of that event on each Monday. This is exactly what we need.

Let's split our data into two tables. First, our Jobs table stores the job definitions:

```
{
  "job_id": "123e4567-e89b-12d3-a456-426614174000",  // Partition key for easy lookup by job_id
  "user_id": "user_123", 
  "task_id": "send_email",
  "schedule": {
    "type": "CRON" | "DATE" 
    "expression": "0 10 * * *"  // Every day at 10:00 AM for CRON, specific date for DATE
  },
  "parameters": {
    "to": "john@example.com",
    "subject": "Daily Report"
  }
}
```

Then, our `Executions` table tracks each individual time a job should run:

```
{
  "time_bucket": 1715547600,  // Partition key (Unix timestamp rounded down to hour)
  "execution_time": "1715548800-123e4567-e89b-12d3-a456-426614174000",  // Sort key (exact execution time + jobId to ensure the composite primary key is unique)
  "job_id": "123e4567-e89b-12d3-a456-426614174000",
  "user_id": "user_123", 
  "status": "PENDING",
  "attempt": 0
}
```

By using a time bucket (Unix timestamp rounded down to the nearest hour) as our partition key, we can efficiently query for upcoming jobs. We only need to query the current hour's bucket and possibly the next hour's bucket. The time bucket can be easily calculated:

```
time_bucket = (execution_time // 3600) * 3600  # Round down to nearest hour
```

This separation of the job *definition* from its *execution instances* gives us the following data model:

```mermaid
erDiagram
    JOBS ||--o{ EXECUTIONS : "spawns instances of"
    JOBS {
        string job_id PK "Partition key"
        string user_id
        string task_id
        string schedule_type "CRON or DATE"
        string schedule_expression "e.g. 0 10 * * *"
        map parameters
    }
    EXECUTIONS {
        int time_bucket PK "Unix ts rounded to hour"
        string execution_time "SK - exact time + job_id"
        string job_id
        string user_id "GSI partition key"
        string status "PENDING RETRYING COMPLETED FAILED"
        int attempt
    }
```

This gives us efficient reads, since we only need to query 1-2 partitions to find all upcoming jobs. When a recurring job completes, we can easily schedule its next occurrence by calculating the next execution time and creating a new entry in the `Executions` table. The job definition stays the same, but we keep creating new execution instances.

> Concentrating all writes for a given hour into a single partition could create a hot partition under heavy load. We'll address this with write sharding in the scaling deep dive.

> This pattern of separating the definition of something from its instances is common in system design. You'll see it in calendar systems (event definition vs. occurrences), notification systems (template vs. individual notifications), and many other places. It's a powerful way to handle recurring or templated behaviors. See the GoPuff Breakdown for another example of this.

When a worker node is ready to execute jobs, it simply queries the Executions table for entries where:

- `execution_time` is within the next few minutes
- `status` is "PENDING"

The worker can then look up the full job details in the Jobs table and execute the task.

![Execution](assets/oGj8cBnbUjvH.0juux0d4z5qbq.svg)

> This simple approach is a great start, but don't stop reading here! We expand on this significantly later in the deep-dives in order to ensure the system is scalable, fault tolerant, and handles job failures gracefully.

### 2) Users should be able monitor the status of their jobs.

First, the obvious bit, when a job is executed we need to update the status on the Executions table with any of `COMPLETED`, `FAILED`, `IN_PROGRESS`, `RETRYING`, etc.

![Monitoring](assets/f8rqp2S1h5NA.0pim5ga6e428r.svg)

But how can we query for the status of all jobs for a given user?

With the current design, querying jobs by userId would require an inefficient two-step process:

1. Query the `Jobs` table to find all job_ids for a user (an inefficient full table scan)
2. Query the `Executions` table to find the status of each job

To solve this, we'll add a [Global Secondary Index (GSI)](https://www.hellointerview.com/learn/system-design/deep-dives/dynamodb#secondary-indexes) on the `Executions` table:

- Partition Key: `user_id`
- Sort Key: `execution_time` + `job_id`

This GSI allows us to efficiently find all executions for a user, sort them by execution time, support pagination, and filter by status if needed. The index provides a fast and scalable way to query execution data from the user's perspective.

The GSI adds some write overhead and cost, but it's a worthwhile trade-off to support efficient user queries without compromising our primary access pattern of finding jobs that need to run soon.

> This is a common pattern in DynamoDB (and similar NoSQL databases) where you maintain multiple access patterns through GSIs rather than denormalizing the data. The alternative would be duplicating the user_id in the base table, which would make the data model more complex and harder to maintain.

Now, users simply need to query the GSI by user_id and get a list of executions sorted by execution_time.

## 🔬 [Potential Deep Dives](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#deep-dives-10-minutes-1)

### 1) How can we ensure the system executes jobs within 2s of their scheduled time?

Our current design has some key limitations that prevent us from executing jobs at the precision we require.

The single, most obvious, limitation is that we are querying the database every few minutes to find jobs that are due for execution. The frequency with which we decide to run our cron that queries for upcoming jobs is naturally the upper bound of how often we can be executing jobs. If we ran the cron every 2 minutes, then a job could be executed as much as 2 minutes early or late.

The next consideration would be to run the cron more frequently. However, to meet our precision requirement, this would mean running it every 2 seconds or less. This won't work for a whole host of reasons.

1. With 10k jobs per second, each query would need to fetch and process around 20k jobs (jobs due in the next 2 seconds). This is a large payload to transfer and process frequently.
2. Even with proper indexing, querying for 20k jobs could take several hundred milliseconds. Add in network latency and serialization time, and we might spend 500ms just getting the job data.
3. After retrieving the jobs, we still need time to initialize them, distribute them to workers, and begin execution. This processing overhead further reduces our precision window.
4. Running such large queries every 2 seconds puts significant load on the database, which could impact other operations and overall system stability.

As you can see, this isn't the best idea. Instead, we can get more clever and introduce a two-layered scheduler architecture which marries durability with precision.

1. **Phase 1: Query the database**: Just like in our current design, we will query the `Executions` table for jobs that are due for execution in the next ~5 minutes (leaving some buffer for network latency, etc.).
2. **Phase 2: Message queue**: We'll take the list of jobs returned by our query and push them to a message queue, ordered by `execution_time`. Workers will then pull jobs from the queue in order and execute the job.

![Low Latency](assets/_AMikPXYrPOm.3nie5t4aia6lq.svg)

This two-layered approach provides significant advantages by decoupling the database querying from job execution. By running database queries just once every 5 minutes, we reduce database load while maintaining precision through the message queue. The message queue's high throughput means workers can pull and process jobs as fast as they become available, removing the upper bound on execution frequency that existed in our previous design.

Okay, we're making progress, but what about new jobs that are created and expected to run in less than 5 minutes? Currently, we'd write this job to the database, but the cron that runs every 5 minutes would never see it. We either missed it entirely, or we'd catch it the next time the cron runs, which could be as much as 5 minutes later.

We could try to put the job directly into the message queue, but this introduces a problem with log-based queues like Kafka. Kafka processes messages in order within a partition, so a new job would go to the end of the partition and wait behind all the jobs already queued — even if it's scheduled to run sooner. This would make it impossible to execute the job within our 2-second precision requirement.

Instead, we need a queue system that supports delayed delivery, so that jobs only become visible to workers at (or near) their scheduled execution time. Let's examine our main options:

Redis Sorted Sets (ZSET) offer a straightforward way to implement a priority queue, using the execution timestamp as the score for ordering. When a job needs to be scheduled, we can add it to the sorted set with its execution time as the score. Workers can then efficiently query for the next jobs to execute by fetching entries with scores less than the current timestamp.

While Redis provides excellent performance characteristics with sub-millisecond latency and atomic operations, it comes with significant operational complexity in a distributed environment. You'll need to implement your own retry logic, handle failure scenarios, and carefully manage Redis replication to avoid single points of failure. The solution can work well at moderate scale, but requires substantial operational expertise and custom code to run reliably in production.

RabbitMQ provides a robust message queuing system with support for delayed message delivery. You can achieve this using a TTL + Dead Letter Exchange pattern, where you publish messages to a queue with a per-message TTL and configure a dead-letter exchange that routes expired messages to the actual processing queue. The system handles message persistence out of the box and provides publisher confirms to ensure reliable delivery.

While RabbitMQ is a mature message broker, achieving high availability requires configuring [quorum queues](https://www.rabbitmq.com/docs/quorum-queues). Clustering alone only replicates topology (exchanges, bindings), not queue contents. A node failure without quorum queues means that queue's messages become unavailable. The delayed message approach via TTL + DLX adds complexity compared to native delay support, and scaling horizontally requires careful cluster configuration and monitoring.

Amazon SQS provides a fully managed queue service with native support for delayed message delivery. When scheduling a job, we simply send a message to SQS with a delay value (called a "SQS Delivery Delay"), and SQS handles the rest.

For example, if we want to schedule a job to run in 10 seconds, we can send a message to SQS with a delay of 10 seconds. SQS will then deliver the message to our worker after the delay. Easy as that!

This eliminates the need for managing infrastructure while providing all the features we need out of the box. The delivery delay feature ensures messages remain invisible until their scheduled execution time (note: `DelaySeconds` is capped at 15 minutes, so this works within our 5-minute window), while visibility timeouts handle worker failures after messages are consumed. Dead-letter queues capture failed jobs for investigation. High availability is guaranteed across multiple availability zones, and the service scales automatically to handle our load.

For our use case, SQS would be the best choice due to its native support for delayed message delivery (which lets us defer job visibility until close to their scheduled execution time), automatic handling of worker failures through visibility timeouts, and excellent scaling characteristics for our load of 10k jobs per second. Keep in mind that `DelaySeconds` is a minimum delay, not a precision guarantee — but since our workers are continuously polling the queue, any additional latency is typically negligible.

![Timely Execution](assets/aXmFK0atKnl-.0glpt85446ip8.svg)

To recap, our new two-layered scheduler architecture looks like this:

1. A user creates a new job which is written to the database.
2. A cron job runs every 5 minutes to query the database for jobs that are due for execution in the next ~5 minutes.
3. The cron job sends these jobs to SQS with appropriate delay values (SQS supports delays up to 15 minutes, so our 5-minute window fits comfortably).
4. Workers continuously poll SQS and process messages as they become visible.
5. If a new job is created with a scheduled time < 5 minutes from the current time, it's sent directly to SQS with the appropriate delay.

> Keep in mind that many interviewers or companies will prefer that you avoid managed services like SQS. If this is the case, you can implement your own priority queue using Redis or a similar data store. Just check in with them to get a gauge on what is and isn't allowed.

### 2) How can we ensure the system is scalable to support up to 10k jobs per second?

In any interview, when you get to talking about scale my suggestion is to work left to right looking for any bottlenecks and addressing them one-by-one.

**Job Creation**

For us, this means starting with job creation. If job creation was evenly distributed with job execution, this would mean we have 10k jobs being created per second. This is unlikely, since we support recurring jobs, but it's an upper bound. I would likely ask my interviewer at this point if we have any expectations about what percent of jobs are recurring vs. one-time. If the proportion is small, meaning most jobs are one-time, then our Job Creation service might end up being a bottleneck.

To handle high job creation rates, we can introduce a message queue like Kafka or RabbitMQ between our API and Job Creation service. This queue acts as a buffer during traffic spikes, allowing the Job Creation service to process requests at a sustainable rate rather than being overwhelmed. The message queue also enables horizontal scaling by letting us add more Job Creation service instances as consumers, while providing durability to ensure no job creation requests are lost if the service experiences issues.

> Adding a message queue between the API and Job Creation service is likely overcomplicating the design. The database should be able to handle the write throughput directly, and we'll always need some service in front of it that can scale horizontally. Unless there's expensive business logic in the Job Creation service that we want to isolate, it's better to keep the architecture simpler and just scale the service itself. In an interview setting, while this pattern might impress some interviewers, it's worth noting that simpler solutions are often better. Focus on properly scaling your database and service layer before adding additional components. I'll leave it in the diagram but consider it optional.

![Scalability](assets/NCIEVS94lv7H.14de8dhfdf-m8.svg)

**Jobs DB**

As discussed earlier, we chose DynamoDB or Cassandra for our `Jobs` and `Executions` tables. This was a good choice for scale since DynamoDB supports up to 1,000 write capacity units (WCU) per partition, and with proper key design, our data naturally spreads across many partitions. Here's how our partition keys work:

- Jobs table: Partitioned by `job_id`, which distributes writes evenly across partitions since each job has a unique ID.
- Executions table: Partitioned by `time_bucket`. Since we use hourly buckets, we need to be thoughtful here — all writes for the current hour land on the same partition, which could become a hot partition under heavy load. To address this, we can add write sharding by appending a random suffix to the partition key (e.g., `time_bucket#shard_3`), spreading writes across multiple partitions. Workers would then query all shards for a given time bucket in parallel.

With proper provisioning and sharding, these tables should handle our load of 10k operations per second and scale to support an increasing number of jobs.

Notably, once a job has been executed, we need to keep it around for users to query. But once a reasonable amount of time has passed (say 1 year) we can move it off to a cheaper storage solution like S3.

**Message Queue Capacity**

Let's do some quick math to understand our SQS requirements. For each 5-minute window, we need to process around 3 million jobs (`10k jobs/second * 300 seconds`). While SQS messages can be up to 1MB in size, our messages will be quite small, around 200 bytes each containing just the job ID, execution time, and metadata. That's just 600MB of data per 5-minute window.

SQS automatically handles scaling and message distribution across consumers, which is one of its biggest advantages. We don't need to worry about manual sharding or partitioning — AWS handles all of that for us under the hood. With Standard queues, throughput is virtually unlimited, so our 10,000 messages per second requirement is well within its capabilities without any special configuration.

We might still want multiple queues, but only for functional separation (like different queues for different job priorities or types), not for scaling purposes.

![Scale](assets/KJfwgmO_y8TV.3efj9i8jl-26k.svg)

> Even if you went with the Redis priority queue, 3 million jobs would easily fit in memory, so there's nothing to worry about there. You would just end up being more concerned with fault tolerance in case Redis goes down.

**Workers**

For the worker layer, we need to carefully consider our compute options. The two main choices are containers (using ECS or Kubernetes) and Lambda functions.

1. **Containers**: tend to be more cost-effective for steady workloads and are better suited for long-running jobs since they maintain state between executions. However, they do require more operational overhead and don't scale as elastically as serverless options.
2. **Lambda functions**: are truly serverless with minimal operational overhead. They're perfect for short-lived jobs under 15 minutes and can auto-scale instantly to match workload. The main drawbacks are that cold starts could impact our 2-second precision requirement, and they tend to be more expensive for steady, high-volume workloads like ours.

Given our requirements - processing 10k jobs per second with 2-second precision in a steady, predictable workload - I'd use containers with ECS and auto-scaling groups, but there is no wrong answer here. Containers give us the best balance of cost efficiency and operational simplicity while meeting our performance needs. We can optimize this setup by using spot instances to reduce costs, configuring auto-scaling based on queue depth, pre-warming the container pool to handle our baseline load, and setting up scaling policies to handle any unexpected spikes in demand.

![Workers](assets/yARxXNvaDFCv.1o7_in-vo2u-_.svg)

### 3) How can we ensure at-least-once execution of jobs?

Our main concern is how we process failures. If a worker fails to process a job for any reason, we want to ensure that the job is retried a reasonable number of times before giving up (let's say 3 retries per job).

Importantly, jobs can fail within a worker for one of two reasons:

1. **Visible failure**: The job fails visibly in some way. Most likely this is because of a bug in the task code or incorrect input parameters.
2. **Invisible failure**: The job fails invisibly. Most likely this means the worker itself went down.

Let's start with the easier of the two cases: **Visible failures**.

For visible failures, we are careful to wrap the task code in a try/catch block so that we can log the error and mark the job as failed. We can then retry the job a few times with exponential backoff before giving up. Upon failure, we'll write to the `Executions` table to update the job's status to `RETRYING` with the number of attempts made so far.

We can then put the job back into the Message Queue (SQS) with an increasing delay for each retry attempt. For example, the first retry might wait 5 seconds, the second 25 seconds, and the third 125 seconds. We implement this by setting the `DelaySeconds` parameter when re-enqueuing the message, using the attempt count to calculate the backoff. If a job is retried 3 times and still fails, we can mark its status as `FAILED` in the `Executions` table and the job will no longer be retried.

SQS provides the building blocks we need here — visibility timeouts ensure failed messages reappear, the `ApproximateReceiveCount` attribute tracks retry attempts, and dead-letter queues catch messages that exceed the retry limit. We just need to implement the backoff timing logic in our worker code.

Now let's consider the more interesting case: **Invisible failures**. When a worker crashes or becomes unresponsive, we need a reliable way to detect this and retry the job. Let's examine different approaches to handling these failures:

One solution is to implement a health monitoring system where each worker exposes a health check endpoint like `GET /health`. A central monitoring service continuously polls these endpoints at regular intervals, typically every few seconds. When a worker fails to respond to multiple consecutive health checks, the monitoring service marks it as failed and its jobs are reassigned to healthy workers.

Health checks don't scale well in a distributed system with thousands of workers, as the monitoring service needs to constantly poll each one. Network issues between the monitoring service and workers can trigger false positives, leading to unnecessary job retries. The approach also requires building and maintaining additional infrastructure for health monitoring, and complex coordination is needed between the health checker and job scheduler to handle race conditions. Not to mention the issues that arise if a monitoring service itself goes down.

Job leasing implements a distributed locking mechanism using a database to track ownership of jobs. When a worker wants to process a job, it first attempts to acquire a lease by updating the job record with its worker ID and an expiration timestamp.

For example, if Worker A wants to process Job 123, it would update the database: "Job 123 is leased to Worker A until 10:30:15". While processing the job, the worker must periodically extend its lease by updating the expiration timestamp. If Worker A is still processing at 10:30:00, it would update the lease to expire at 10:30:30, giving itself another 15 seconds. If Worker A crashes or becomes unresponsive, it will fail to renew its lease, and when the expiration time passes, another worker can acquire the lease and retry the job.

This pattern requires careful implementation to handle distributed system complexities. The database must process frequent lease renewal operations, which at our scale of 10k jobs per second could mean 50k lease updates per second (assuming 5-second lease intervals).

Clock synchronization between workers becomes important too - if Worker A's clock says 10:30:00 but Worker B's clock says 10:30:20, Worker B might steal the job while Worker A is still processing. Network partitions create additional complexity: if Worker A can't reach the database to renew its lease but is still processing the job, another worker might start processing the same job, leading to duplicate execution.

Amazon SQS provides a built-in mechanism for handling worker failures through visibility timeouts. When a worker receives a message from the queue, SQS automatically makes that message invisible to other workers for a configurable period. The worker processes the message and deletes it upon successful completion. If the worker crashes or fails to process the message within the visibility timeout period, SQS automatically makes the message visible again for other workers to process.

To optimize for quick failure recovery while still supporting longer-running jobs, we can set a relatively short visibility timeout (e.g. 30 seconds) and have workers periodically "heartbeat" by calling the ChangeMessageVisibility API to extend the timeout. For example, a worker processing a 5-minute job would extend the visibility timeout every 15 seconds. This way, if the worker crashes, other workers can pick up the job within 30 seconds rather than waiting for a longer timeout to expire.

This approach handles worker failures without requiring any additional infrastructure or complex coordination. The combination of short visibility timeouts and periodic heartbeating gives us fast failure detection while still supporting long-running jobs. Failed messages are automatically moved to a dead-letter queue after a configurable number of retries, and the heartbeat mechanism ensures we maintain precise control over job ownership without adding complexity.

![Retries](assets/e3xLR-Ts5dD9.2i9mp_-2v3duu.svg)

Putting the status transitions together, a single execution moves through the following lifecycle in the `Executions` table:

```mermaid
stateDiagram-v2
    [*] --> PENDING: cron enqueues to SQS
    PENDING --> IN_PROGRESS: worker picks up message
    IN_PROGRESS --> COMPLETED: task succeeds
    IN_PROGRESS --> RETRYING: visible failure<br/>or worker crash
    RETRYING --> IN_PROGRESS: re-enqueued with<br/>exponential backoff
    RETRYING --> FAILED: 3 attempts exhausted
    COMPLETED --> [*]
    FAILED --> [*]
```

> ⚠️ A crashed worker never marks its job `FAILED` — the SQS visibility timeout simply expires and the message reappears for another worker. Only *visible* failures that exhaust 3 retries reach the terminal `FAILED` state.

Lastly, one consequence of at-least-once execution is that we need to ensure our task code is idempotent. In other words, running the task multiple times should have the same outcome as running it just once.

Here are a few ways we can handle idempotency:

The simplest approach is to just execute the job every time it's received. For example, if the job is "send welcome email", we would send the email each time the job is processed, potentially resulting in duplicate emails.

This can lead to serious data consistency issues. A job that transfers money could transfer it multiple times. A job that updates a counter could increment it too many times. This is clearly not acceptable for most real-world applications.

Before executing a job, we check a deduplication table to see if this specific job execution has already been processed. We store each successful job execution with a unique identifier combining the job ID and execution timestamp. If we find a matching record, we skip the execution.

This adds database operations to every job execution and requires maintaining another table. The deduplication table needs to be cleaned up periodically to prevent unbounded growth. There's also a small race condition window between checking and writing to the deduplication table.

Design jobs to be naturally idempotent by using idempotency keys and conditional operations. For example, instead of "increment counter", the job would be "set counter to X". Instead of "send welcome email", we'd first check if the welcome email flag is already set in the user's profile. Each job execution includes a unique identifier that downstream services can use to deduplicate requests.

This is the most robust approach, essentially offloading idempotency concerns to the task's implementation.

## 🎤 [What is Expected at Each Level?](https://www.hellointerview.com/blog/the-system-design-interview-what-is-expected-at-each-level)

### Mid-level

Mid-level candidates are expected to be able to produce a reasonably high-level design with a clear and cohesive data model. From there, they should be able to respond appropriately to interviewer inquiries about durability, precise scheduling, and retries. I don't expect them to know the right answers to these questions without guidance, but I do expect to see strong problem-solving skills and an ability to work with me, the interviewer, to arrive at reasonable solutions.

### Senior

For senior candidates, I expect much more autonomy. They should lead the conversation around two deep dives and show some hands-on experience with any of the relevant technologies. They should specifically be able to articulate the need for a two-phased architecture, even if they choose Redis or a different option for the priority queue. I want to see that they proactively identify issues and quickly adapt to scenarios I throw their way, like "what happens if a worker goes down mid-job execution."

### Staff+

Staff candidates are the cream of the crop. I expect they breeze through the setup and the high-level design and spend most of their time leading deep dives. They should proactively lead the discussion and understand the major bottlenecks of the system, proposing well-justified solutions. Typically, they'll have a deep understanding of at least one technology in question and be able to explain, justified with hands-on experience, why one approach is better than another. As always, while not a strict requirement, the best staff candidates have the ability to teach the interviewer something, no matter how small.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **Separate the definition from the instance.** A `Jobs` table holds the reusable definition (task, schedule, parameters) while an `Executions` table holds each individual time a job should run — the same pattern used by calendars (event vs. occurrence) and notification systems (template vs. sent notification).
- **Time-bucket partitioning enables efficient reads.** Partitioning `Executions` by an hourly `time_bucket` means the scheduler only queries 1-2 partitions to find upcoming work — at the cost of a hot partition, which write sharding (a random suffix on the key) resolves.
- **A two-layered scheduler marries durability with precision.** A cron queries the DB every ~5 minutes for durability, then pushes jobs to a delayed-delivery queue (SQS) so workers can execute within the 2s window without hammering the database every few seconds.
- **Use delayed delivery, not a log-based queue, for scheduling.** Kafka processes in-order within a partition, so a sooner-scheduled job would wait behind earlier ones; SQS `DelaySeconds` (capped at 15 min) keeps messages invisible until near their execution time.
- **At-least-once means idempotency is your problem.** SQS visibility timeouts + heartbeating handle invisible worker crashes, `ApproximateReceiveCount` + a dead-letter queue cap visible-failure retries at 3 — but duplicate execution is still possible, so design tasks to be naturally idempotent.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: The Building Blocks

<details>
<summary><strong>Q1 · Mid</strong> · What is the difference between a task and a job, and why does the design split a job from its executions?</summary>

A **task** is reusable work ("send an email"). A **job** is one instance of it with a schedule and parameters. The `Jobs` table holds the definition, and the `Executions` table holds each individual time it should run. Without the split you would store a CRON expression and have to evaluate every one to find what is due soon. With it, "what runs in the next 5 minutes" becomes a lookup by time, and a recurring job just creates its next `Executions` row when the current one completes. A calendar works the same way: one repeating event, many dated occurrences.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What does at-least-once execution mean, and why does it force tasks to be idempotent?</summary>

**At-least-once** means every job runs one or more times, never zero. You get it by removing a message from the queue only after the work has finished, so a crash before that point makes the job run again. The price is duplicates: a worker that sends an email and crashes before deleting the message will send it twice. So tasks must be **idempotent**, meaning a second run has the same effect as the first. For example, "set the counter to 5" instead of "add 1", or a payment keyed by a unique execution ID. The alternative, at-most-once, deletes first and loses the job on a crash, which is worse for a scheduler.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · SQS can hide a message for two different reasons. What are a delivery delay and a visibility timeout?</summary>

A **delivery delay** hides a message from the moment it is sent, for up to 15 minutes. You can set it for a whole queue or, on standard queues, per message with `DelaySeconds`. A **visibility timeout** hides a message only after a consumer has received it, 30 seconds by default and at most 12 hours. If the consumer deletes the message in time it is gone, and if not it reappears for another consumer. The scheduler uses both. A job due in 90 seconds is sent with a 90-second delay, and once a worker picks it up, the visibility timeout makes sure a crashed worker's job comes back.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What is a lease, and how is it different from a plain lock?</summary>

A **lease** is a lock that expires. The holder must renew it before it runs out, and if the holder crashes, the lease lapses and someone else can take over. A plain lock held by a dead process would block everyone forever. For example, Worker A leases Job 123 until 10:30:15 and extends it every 15 seconds while it works. The catch is a holder that pauses, for example in a long GC, past its expiry and then carries on, so two holders act at once. Fencing tokens close that gap. An SQS visibility timeout is really a lease on one message, and `ChangeMessageVisibility` is the renewal.

</details>

### 📐 Requirements and Data Model

<details>
<summary><strong>Q5 · Mid</strong> · How does a user see the status of all their jobs efficiently?</summary>

Add a **global secondary index** on `Executions` with `user_id` as partition key and `execution_time` plus `job_id` as sort key. One query then returns that user's executions, sorted and paginated, with optional status filtering. Without it you would scan `Jobs` for the user's job IDs and then look up each one. The trade-off is extra write cost on every execution row, which is worth it so the main access pattern (find work due soon) is untouched.

</details>

<details>
<summary><strong>Q6 · Senior</strong> · Why is <code>time_bucket</code> the partition key of <code>Executions</code>, and what goes wrong with it?</summary>

An hourly bucket means the scheduler only queries 1-2 partitions to find upcoming work. The downside is that all writes for the current hour land on one partition, a **hot partition** under heavy load. A DynamoDB partition takes up to 1,000 write units a second, far below 10k jobs a second. The fix is **write sharding**: append a random suffix such as `time_bucket#shard_3`, and have workers query all shards of the bucket in parallel.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · Which database would you pick, and does it matter?</summary>

A key-value store such as DynamoDB (or Cassandra where open source is preferred) fits, because the data has few relationships, needs no strong consistency, and scales out easily. Postgres or MySQL would also work, you would just pay closer attention to scaling later. The honest answer is that access patterns (by time bucket, by user) matter more than the brand.

</details>

### ⏱️ Precision and Scale

<details>
<summary><strong>Q8 · Senior</strong> · Why not simply run the database query every 2 seconds to meet the 2s precision requirement?</summary>

At 10k jobs per second, each query would fetch around 20k jobs. Even indexed, that could take several hundred milliseconds, and with network and serialization it might cost 500ms before any work starts. It also loads the database heavily. The fix is a **two-layered scheduler**: a cron queries the DB every ~5 minutes for durability, then pushes jobs to a delayed queue that provides the precision.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Why not put scheduled jobs into Kafka?</summary>

Kafka orders messages within a partition, so a newly created job that should run sooner lands behind everything already queued. It cannot be made visible at its scheduled time, which breaks the 2s requirement. You need a queue with **delayed delivery**, such as SQS `DelaySeconds`, a RabbitMQ TTL plus dead-letter exchange, or a Redis sorted set scored by execution timestamp. Beware the RabbitMQ trick: messages expire only from the head of a queue, so mixed delays in one queue block each other, which is why people use one queue per delay or the delayed-message plugin.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · A job is created to run in 90 seconds, but the cron only runs every 5 minutes. How does it still run on time?</summary>

The cron would never see it until the next run, up to 5 minutes later. So when the create request arrives with a scheduled time under 5 minutes away, it is sent straight to SQS with the matching delay, in addition to being stored in the database. SQS `DelaySeconds` is capped at 15 minutes, so the 5-minute window fits. Note that it is a minimum delay, not a precision guarantee, but continuously polling workers keep the extra latency negligible.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · Why a standard SQS queue and not a FIFO queue?</summary>

FIFO queues do not support a delay on individual messages, only one delay for the whole queue, and per-job delays are the whole point here. Standard queues allow per-message delays and nearly unlimited throughput. Their cost is at-least-once delivery with occasional duplicates and only best-effort ordering. Neither matters much, because each message carries its own execution time and tasks are already idempotent. Anything due more than 15 minutes out stays in the database layer, or goes to a managed scheduler such as EventBridge Scheduler.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · Estimate the queue load for 10k jobs per second.</summary>

Each 5-minute window holds about 3 million jobs (`10k * 300 s`). At roughly 200 bytes per message (job ID, execution time, metadata), that is about 600MB per window. SQS Standard queues scale on their own, so extra queues are mostly for functional separation such as priorities. One limit to check is **in-flight** messages, those received but not yet deleted, which a standard queue caps at about 120,000. At 10k jobs a second, jobs averaging over 12 seconds would hit it, so long jobs need several queues. A Redis priority queue would hold 3 million entries in memory, though you would then worry about Redis fault tolerance.

</details>

<details>
<summary><strong>Q13 · Staff</strong> · Containers or Lambda for workers, and what would make you change your mind?</summary>

Pick containers (ECS with auto-scaling) because the load is steady at 10k per second and needs 2s precision. Lambda has cold starts that threaten that precision and costs more at steady high volume. Lambda fits short, spiky jobs that finish well inside its hard time limit, which AWS now sets at 30 minutes per invocation. Containers can also use spot instances, queue-depth scaling and a pre-warmed pool. Long-running jobs also favor containers.

</details>

### 🔁 Failures and Idempotency

<details>
<summary><strong>Q14 · Mid</strong> · How do you retry a job that fails visibly?</summary>

Wrap the task in try/catch, set the execution to `RETRYING` with the attempt count, and re-enqueue it with an increasing delay, for example 5s, 25s, then 125s. A re-enqueued message is a new SQS message whose receive count starts again, so carry the attempt count in the message or the `Executions` row. After 3 failed retries mark it `FAILED`. The backoff stops a broken task from hammering its dependencies. Add random jitter to each delay so jobs that failed together do not all retry at the same moment.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · A worker crashes mid-job. How does the system notice and recover?</summary>

Compare the options. **Health checks** do not scale to thousands of workers and cause false positives on network blips. **Job leasing** works but needs frequent renewals (the page estimates around 50k lease updates per second with 5s renewals), clock sync, and can double-execute after a partition. The better fit is **SQS visibility timeouts**. A short timeout (30s) plus a periodic `ChangeMessageVisibility` heartbeat (every 15s for a long job) means a crashed worker's message reappears within 30 seconds, with no extra infrastructure.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · Can a job still run twice, and how do you make that harmless?</summary>

Yes. The design is **at-least-once**, so a crash after the task finished but before the message was deleted causes a re-run, and standard SQS queues can also deliver a message twice on their own. Tasks must be idempotent. Options: a deduplication table keyed by job ID plus execution time (adds a write per execution and has a small race window between check and write), or make the task naturally idempotent with idempotency keys and conditional writes ("set counter to X", not "increment"). The latter is the most robust because downstream services can deduplicate on the key.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · What status does an execution end up in if its worker crashes every time?</summary>

A crashed worker never writes `FAILED`. The visibility timeout expires and the message reappears for another worker. Only visible failures that exhaust 3 retries reach `FAILED`. If crashes repeat, the receive count passes the queue's `maxReceiveCount` and the dead-letter queue catches the message, but the `Executions` row will not say so unless something updates it, so you need an alert or a DLQ consumer that does.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · The 5-minute cron that loads jobs into SQS crashes halfway, or two copies of it run at once. What happens?</summary>

A crash halfway leaves some due jobs not enqueued, and the next run only looks at the next 5 minutes. So record the hand-off on the row (for example an `enqueuedAt` field) only **after** its message is sent, and have each run also pick up `PENDING` rows that are already due but were never enqueued, sending them with no delay. A crash then causes a duplicate send at worst, never a lost job. Two copies running at once would enqueue every job twice, so run the loader as a single leader holding a lease. Whatever duplicate still slips through is absorbed by idempotent tasks.

</details>

### 📖 Sources

- AWS, [Delay queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-delay-queues.html), [Message timers](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-message-timers.html) and [Visibility timeout](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html). Covers the 15-minute delay cap, no per-message timers on FIFO queues, delay vs visibility timeout, the 30-second default and 12-hour cap, and the about 120,000 in-flight limit.
- AWS, [Standard queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues.html) and [Dead-letter queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html). Covers at-least-once delivery with occasional duplicates and `maxReceiveCount`.
- Martin Kleppmann, [How to do distributed locking](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html). Covers leases, a paused holder outliving its lease, and fencing tokens.
- RabbitMQ, [Time-To-Live and Expiration](https://www.rabbitmq.com/docs/ttl). Covers per-message TTL and that expired messages are dead-lettered when they reach the head of the queue.
- AWS Builders' Library, [Timeouts, retries, and backoff with jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/). Covers why retries need backoff and jitter.

## 📚 Related Concepts

- [Managing Long-Running Tasks](../Patterns/ManagingLongRunningTasks.md) — the general queue-plus-workers pattern this scheduler is built on.
- [Dealing with Contention](../Patterns/DealingWithContention.md) — job leasing and distributed locks discussed for worker-failure detection.
- [Scaling Writes](../Patterns/ScalingWrites.md) — write sharding to avoid the hot `time_bucket` partition.
- [DynamoDB](../DeepDives/Dynamodb.md) — the key-value store chosen for the Jobs and Executions tables, including GSIs.
- [Cassandra](../DeepDives/Cassandra.md) — the open-source alternative for the same access patterns.
- [Kafka](../DeepDives/Kafka.md) — the log-based queue and why its in-partition ordering is unsuitable for scheduling.
- [Redis](../DeepDives/Redis.md) — sorted-set (ZSET) priority queue as a self-managed alternative to SQS.
- [Sharding](../../CoreConcepts/Sharding.md) — deeper treatment of partition-key design and write sharding.
- [Distributed Locking](../../CoreConcepts/DistributedLocking.md) — the leasing mechanism behind job ownership.
