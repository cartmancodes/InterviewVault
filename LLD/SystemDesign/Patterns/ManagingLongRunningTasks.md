# 🏃 Managing Long Running Tasks

> 📑 **Quick Reference:** [condensed cheat-sheet](QuickReference/ManagingLongRunningTasks.md) for last-minute review.


Learn about the long running tasks pattern and how to use it in your system design

> **Overview**: The Managing Long-Running Tasks pattern splits API requests into two phases: immediate acknowledgment and background processing. When users submit heavy tasks (like video encoding), the web server instantly validates the request, pushes a job to a queue (Redis/RabbitMQ), and returns a job ID, all within milliseconds. Meanwhile, separate worker processes continuously poll the queue, grab pending jobs, execute the actual time-consuming work, and update the job status in a database.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [The Problem](#the-problem)
- [The Solution](#the-solution)
- [Trade-offs](#trade-offs)
- [How to Implement](#how-to-implement)
- [When to Use in Interviews](#when-to-use-in-interviews)
- [Common Deep Dives](#common-deep-dives)
- [Conclusion](#conclusion)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Imagine dropping a suit off at a dry cleaner. You don't stand at the counter for two days. The clerk hands you a numbered claim ticket (a **job ID**) and you leave. Behind the counter, the cleaning staff (the **worker pool**) work through a rack of tickets (the **queue**) at their own pace, and they text you when your suit is ready (the **notification**). If one presser calls in sick, another grabs the next ticket, so nothing is lost. A stain that never comes out goes on a "needs attention" shelf (the **dead letter queue**) so it doesn't jam the line. The habit is simple: take the ticket, walk away, get told when it's done.

```mermaid
flowchart LR
    C["Customer<br/>(client)"] -->|"drops off, gets ticket"| K["Clerk<br/>(web server)"]
    K --> R["Rack of tickets<br/>(queue)"]
    R --> S["Cleaning staff<br/>(worker pool)"]
    S -->|"text when ready"| C
    S -->|"stain won't come out"| D["Needs-attention shelf<br/>(dead letter queue)"]

    style C fill:#EAF5FD
    style K fill:#FFF6C9
    style R fill:#DDF3EC
    style S fill:#DDF3EC
    style D fill:#FCE5EA
```

## ⚠️ The Problem

Let's start with a problem. Imagine you run a simple website where users can view their profile. When a user loads their profile page, your server makes a quick database query to fetch their data. The whole process - querying the database, formatting the response, sending it back - takes less than 100 milliseconds. The user clicks and almost instantly sees their information. Life is good.

Now imagine that instead of just fetching data, we need to generate a PDF report of the user's annual activity. This involves querying multiple tables, aggregating data across millions of rows, rendering charts, and producing a formatted document. The whole process takes at least 45 seconds.

![Sync Processing Problem](assets/7nOx_9AwO20Q.3--aqhiix65z1.svg)

With synchronous processing, the user's browser sits waiting for 45 seconds. Most web servers and load balancers enforce timeout limits around 30-60 seconds, so the request might not even complete. Even if it does, the user experience is poor. They're staring at a loading indicator with no feedback about progress.

The PDF report isn't unique. Video uploads, for example, require transcoding that takes several minutes. Profile photo uploads need resizing, cropping, and generating multiple thumbnail sizes. Bulk operations like sending newsletters to thousands of users or importing large CSV files take even longer. Each of these operations far exceeds what users will reasonably wait for.

Even if you could scale infinitely, synchronous processing provides terrible user feedback. The user clicks "Generate Report" and then... nothing. Is it working? Did it fail? Should they refresh? After 30 seconds of waiting, many users assume something broke and try again, creating duplicate work that makes the problem worse.

Alright, so synchronous processing clearly has its limits when operations take more than a few seconds. What's the alternative?

[Instagram](https://www.hellointerview.com/learn/system-design/problem-breakdowns/instagram#long-running-tasks)

[LeetCode](https://www.hellointerview.com/learn/system-design/problem-breakdowns/leetcode#long-running-tasks)

[ChatGPT](https://www.hellointerview.com/learn/system-design/problem-breakdowns/chatgpt#long-running-tasks)

## 🛠️ The Solution

Instead of making the user wait while we generate their PDF, we split the operation into two parts. When they click "Generate Report", we immediately store their request in a queue and return a response: "We're generating your report. We'll notify you when it's ready." This takes milliseconds, not minutes.

The web server's job is now super simple. It just validates the request, adds it to a queue, and returns a job ID. The actual PDF generation happens somewhere else entirely.

![Async Worker Pool Architecture](assets/Mq5xA3uNbPsW.2_xpdngz4ol-b.svg)

We call this the **Managing Long-Running Tasks pattern**. The core idea is to decouple request acceptance from request processing. Your web servers become lightweight request routers that quickly acknowledge work and hand it off. A separate pool of worker processes handles the actual heavy lifting. These workers pull jobs from a shared queue, process them at their own pace, and update the job status when complete. The "async" part means the original HTTP request completes immediately without waiting for the work to finish. The "worker pool" part refers to the collection of processes dedicated to executing these background jobs.

The queue acts as a buffer between your web servers and workers. It stores jobs durably so nothing gets lost if a worker crashes. Popular choices for queues include Redis (with Bull or BullMQ), AWS SQS, RabbitMQ, or Kafka for higher scale. The queue also gives you visibility into how many jobs are waiting, how long they're taking, and whether any have failed.

This separation solves the scaling problems we saw earlier. Your web servers no longer need expensive GPUs just because some requests trigger video processing. You can run web servers on small, cheap instances while your video workers use GPU-optimized machines. When PDF generation backs up during month-end reporting, you spin up extra workers without touching your web server fleet. Each component scales based on its specific needs.

![Async Worker Pool Scale](assets/sSnNj3K3T-_t.0ml0kya-fc-k4.svg)

The user experience improves dramatically too. Instead of staring at a frozen browser, users get immediate confirmation that their request was received. They can check back later to see their position in the queue or processing progress. When the job completes, you notify them via email, push notification, or [WebSocket update](https://www.hellointerview.com/learn/system-design/patterns/realtime-updates). They're free to navigate away, close their laptop, and come back when the work is actually done.

This pattern applies broadly to any operation that takes more than a few seconds. Image processing, video transcoding, bulk data imports, third-party API calls with strict rate limits, report generation, email campaigns - they can all benefit from async processing. The specific queue technology and worker implementation might vary, but the core pattern remains the same. Accept quickly, process asynchronously, notify when complete.

## ⚖️ Trade-offs

Managing long-running tasks isn't magic. This approach solves some problems but creates others. Here's what you're getting into:

### What you gain

- **Fast user response times** - API calls return in milliseconds instead of timing out after 30 seconds. Users get immediate acknowledgment that their request was received.
- **Independent scaling** - Web servers and workers scale separately. Add more workers during peak processing times without paying for idle web servers.
- **Fault isolation** - A worker crash processing one video doesn't bring down your entire API. Failed jobs can be retried without affecting user-facing services.
- **Better resource utilization** - CPU-intensive workers run on compute-optimized instances. Memory-heavy tasks get high-memory machines. Web servers use cheap, general-purpose instances.

### What you lose

- **System complexity** - You now have queues, workers, and job status tracking to manage. More moving parts means more things that can break.
- **Eventual consistency** - The work isn't done when the API returns. Users might see stale data until background processing completes.
- **Job status tracking** - You need infrastructure to store job states, handle retries, and expose status endpoints. This adds database load and API complexity.
- **Monitoring overhead** - Queue depth, worker health, job failure rates, processing latency - you're monitoring a distributed system instead of simple request/response cycles.

Plus async patterns create new failure modes. What happens when the queue fills up? How do you handle poison messages that crash workers repeatedly? When do you give up retrying a failed job? These problems aren't impossible to solve, but they need planning that synchronous systems don't.

## 🏗️ How to Implement

At its core, two technologies are required to pull this off:

1. **Message Queue**: A message queue is a system that allows you to send and receive messages between different parts of your system. It's a way to decouple the sender and receiver of a message, allowing them to operate independently.
2. **Pool of Workers**: A pool of workers is a group of processes that are dedicated to processing messages from a queue. They are responsible for pulling messages from the queue, processing them, and updating the job status.

Let's break down each component and the common technology choices you'll discuss in interviews.

### Message Queue

The queue needs to be durable. If it crashes, you can't lose all pending jobs. It also needs to handle concurrent access from multiple workers without duplicating work. Here are the standard options:

**[Redis with Bull/BullMQ](https://bullmq.io/)** is the go-to for many startups. Redis provides the storage, while Bull adds job queue semantics on top: automatic retries, delayed jobs, priority queues. It's simple to set up and "just works" for 90% of use cases. While Redis offers persistence options, it's still memory-first, so you can lose jobs in a hard crash. For true durability, you'd want SQS or RabbitMQ.

**[AWS SQS](https://aws.amazon.com/sqs/)** removes the operational overhead entirely which is nice. Amazon manages the infrastructure, handles scaling, and guarantees message delivery. You pay per message, which is great at low volume but can get expensive at scale. The 1MB message size limit means you're typically still storing job data elsewhere and just passing IDs through the queue.

**[RabbitMQ](https://www.rabbitmq.com/)** gives you more control with complex routing patterns, but requires self-hosting. It's battle-tested in enterprise environments and handles sophisticated workflows well. The operational burden is real though. You need to manage clusters, handle upgrades, and monitor disk usage.

**[Kafka](https://www.hellointerview.com/learn/system-design/deep-dives/kafka)** is the go-to, especially when your stack already uses event streaming. Its append-only log lets you replay messages, fan-out to multiple consumers, and keep data around for long retention windows—while still handling huge volumes with strict ordering guarantees (within a partition).

![Async Worker Pool Message Queue](assets/1QTiFDnXsNNz.2t4s5g-infvnz.svg)

### Workers

Workers pull jobs from the queue and execute them. The key decision is how to run these workers:

**"Normal" servers** are the simplest approach. You run 10-20 worker processes on a few machines, each pulling jobs in a loop. This gives you full control over the environment and makes debugging straightforward since you can SSH into the box and inspect what's happening. Long-running jobs aren't a problem when you control the infrastructure. The downside is you're managing servers and paying for idle capacity during quiet periods.

```
# Simplified worker loop
while True:
    job = queue.pop()  # Blocks until job available
    if job:
        process_job(job)
        mark_complete(job.id)
```

**Serverless functions** (Lambda, Cloud Functions) eliminate server management. Each job triggers a function execution that scales automatically. This works beautifully for spiky workloads where you might process 1,000 jobs one minute and zero the next. You only pay for actual execution time. But the constraints are meaningful here. You're limited to 15-60 minute executions (depending on provider), cold starts add latency, and local storage is minimal.

**Container-based workers** (on Kubernetes or ECS) offer a middle ground. You package workers as Docker containers and let the orchestrator handle scaling and deployment. This approach is more complex than plain servers but gives you more flexibility than serverless. You can still handle long-running jobs while getting better resource utilization through automatic scaling.

### Putting It Together

Here is how everything works together:

1. Web server validates the request and creates a job record in your database with status "pending"
2. Web server pushes a message to the queue containing the job ID (not the full job data)
3. Web server returns the job ID to the client immediately
4. Worker pulls message from queue, fetches job details from database
5. Worker updates job status to "processing"
6. Worker performs the actual work
7. Worker stores results (in S3 for files, database for metadata, etc.)
8. Worker updates job status to "completed" or "failed"

![Async Worker Pool Putting It Together](assets/ZXrfBQrDiSjZ.3m3ih9pr-2x76.svg)

Importantly, each component can fail independently and the system will still function. If the queue goes down, web servers still accept requests and jobs pile up in the database as "pending". When workers crash, jobs stay in the queue until new workers come online. If the database has issues, workers can retry until it recovers.

> In interviews, don't overcomplicate this. Pick Kafka (or a queue you know well) for the queue unless there's a specific reason not to. Use regular server processes for workers unless the interviewer pushes for serverless. Focus on showing that you understand the separation of concerns rather than debating the merits of different queue technologies.

## 🎤 When to Use in Interviews

Don't wait for the interviewer to ask about managing long-running tasks. The key is recognizing problems that scream for async processing and proactively suggesting it.

Here are some common signals to watch for that should trigger your thinking about managing long-running tasks:

1. **When they mention specific slow operations** - The moment you hear "video transcoding", "image processing", "PDF generation", "sending bulk emails", or "data exports" that's your cue. These operations take seconds to minutes. Jump in immediately: "Video transcoding will take several minutes, so I'll return a job ID right away and process it asynchronously."
2. **When the math doesn't work** - If they say "we process 1 million images per day" and you know image processing takes 10 seconds, do the quick calculation out loud: "That's about 12 images per second, which means 120 seconds of processing time per second. We can't run that on our web servers - they'd be completely saturated with image processing and unable to serve user requests. I'll offload this to a dedicated pool of async workers so the web tier stays fast and the workers can scale independently on compute-optimized hardware."
3. **When different operations need different hardware** - If the problem involves both simple API requests and GPU-heavy work (like ML inference or video processing), that's a clear async signal. "We shouldn't run GPU workloads on the same servers handling login requests. I'll separate these with async workers on GPU instances."
4. **When they ask about scale or failures** - Questions like "what if a server crashes during processing?" or "how do you handle 10x traffic?" are perfect openings to introduce async workers. "With async workers, if one crashes mid-job, another worker picks it up from the queue. No user requests are lost."

> The skill is being proactive. You should be the one pointing out that operations will take too long, not waiting for them to ask. This shows system design maturity, you're thinking about timeouts, resource utilization, and user experience before they even bring up these concerns.

### For Example

Let's look at how managing long-running tasks shows up in popular system design interview questions. For each of these, we have detailed breakdowns showing exactly how async workers fit into the broader system design:

**[YouTube/Video Platforms](https://www.hellointerview.com/learn/system-design/problem-breakdowns/youtube)** - Video upload triggers multiple async jobs: transcoding to different resolutions (1080p, 720p, 480p), generating thumbnails, extracting closed captions, running content moderation. Each video might need hours of processing across multiple workers.

**[Instagram/Photo Sharing](https://www.hellointerview.com/learn/system-design/problem-breakdowns/instagram)** - Photo uploads spawn async tasks for generating multiple sizes, applying filters, extracting metadata, running image recognition for tags, and checking content policy. The fan-out problem also uses async workers: when someone with millions of followers posts, workers propagate that post to follower feeds.

**[Uber/Ridesharing](https://www.hellointerview.com/learn/system-design/problem-breakdowns/uber)** - Ride matching runs asynchronously. The user sees "Finding drivers near you..." while workers evaluate driver availability, calculate optimal routes, and determine pricing. Driver location updates also process through async workers to update rider apps without overloading the main API.

**[Stripe/Payment Processing](https://www.hellointerview.com/learn/system-design/problem-breakdowns/payment-system)** - While basic card authorizations are synchronous, async workers handle fraud detection, 3D Secure verification, and webhook notifications. For payment methods with delayed confirmation (bank transfers, some regional methods), the API returns a pending status while workers process the actual settlement.

**[Dropbox/File Sync](https://www.hellointerview.com/learn/system-design/problem-breakdowns/dropbox)** - File uploads trigger async processing: virus scanning, indexing for search, generating previews, and syncing to other devices. Large files might take minutes to process, but the upload API returns immediately.

Notice the pattern: any operation involving heavy computation, external API calls, or fan-out to multiple users benefits from async processing. If the interviewer mentions any of these scenarios, managing long-running tasks should be part of your solution.

## 🔬 Common Deep Dives

As you already know, interviewers love to catch you off guard and need to dig. Here are the five common areas of exploration, along with how to handle each one. It may be that you bring these up proactively, or they may be asked of you.

Every one of these deep dives is really a question about how a job moves through its lifecycle — from acceptance, through processing and retries, to completion or the dead letter queue:

```mermaid
stateDiagram-v2
    [*] --> Pending: Web server validates<br/>request & enqueues job ID
    Pending --> Processing: Worker pulls job<br/>from queue
    Processing --> Completed: Work succeeds,<br/>results stored (S3 / DB)
    Processing --> Failed: Worker crashes<br/>or job errors
    Failed --> Pending: Retry by<br/>another worker
    Failed --> DLQ: After 3–5 failures<br/>(poison message)
    Completed --> [*]
    DLQ --> Pending: Manual fix &<br/>re-enqueue
    DLQ --> [*]: Human<br/>investigation

    classDef good fill:#DDF3EC
    classDef bad fill:#FCE5EA
    class Completed good
    class DLQ bad
```

### Handling Failures

Your interviewer might start with a basic question like "what happens if the worker crashes while working the job?" The answer is pretty simple if we've been following the pattern. The job will be retried by another worker.

But how do we know the worker crashed? Typically, you'll have a heartbeat mechanism that periodically checks in with the queue to let it know that the worker is still alive. If the worker doesn't check in, the queue will assume it's dead and will retry the job.

The interval of the heartbeat is a key design decision. If it's too long, crashes will mean the jobs are significantly delayed (the queue will optimistically assume the worker is still alive for much longer than it actually is). If it's too short, you'll be sending a lot of unnecessary messages to the queue or worse, you may mark jobs as failed when in fact they're still running (e.g. a garbage collection pause).

Each queue system has a different way of handling this. For example, in SQS, you can set a visibility timeout. In RabbitMQ, you can set a heartbeat interval. In Kafka, you can set a session timeout. Choose the longest interval that is permissible by your users/clients in terms of extra delay. For most systems, 10-30 seconds is a good starting point.

### Handling Repeated Failures

The interviewer asks: "What happens if a job keeps failing? Maybe there's a bug in your code or bad input data that crashes the worker every time."

Without handling, failed jobs get retried forever. Your workers waste cycles on doomed jobs while valid work backs up in the queue. Even worse, a poison message that crashes workers can take down your entire worker fleet as each one tries to process it and dies.

The solution is a Dead Letter Queue (DLQ). After a job fails a certain number of times (typically 3-5), you move it to a separate queue instead of retrying again. This isolates problematic jobs while letting healthy work continue. Your DLQ becomes a collection of jobs that need human investigation. Maybe there's a bug to fix or data to clean up. Once fixed, you can move jobs back to the main queue for reprocessing.

Most queue systems have built-in DLQ support. In SQS, you configure a redrive policy. In RabbitMQ, you set up a dead letter exchange. The key is monitoring your DLQ since a growing dead letter queue usually signals a bug in your system that needs immediate attention.

![Async Worker Pool Dead Letter Queue](assets/5ovyceuh4lVW.0_5708pwfeb0w.svg)

### Preventing Duplicate Work

The interviewer continues: "A user gets impatient and clicks 'Generate Report' three times. Now you have three identical jobs in the queue. How do you prevent doing the same work multiple times?"

Without deduplication, you waste resources processing identical jobs. Worse, you might send three emails to the same user or charge their credit card three times. Side effects compound when jobs aren't idempotent.

The solution is idempotency keys. When accepting a job, require a unique identifier that represents the operation. For user-initiated actions, combine user ID + action + timestamp (likely rounded to the duration you want to prevent duplicate work on). For system-generated jobs, use deterministic IDs based on the input data. Before starting work, check if a job with this key already exists. If it does, return the existing job ID instead of creating a new one.

```
def submit_job(user_id, job_type, job_data, idempotency_key):
    # Check if job already exists
    existing_job = db.get_job_by_key(idempotency_key)
    if existing_job:
        return existing_job.id
    
    # Create new job
    job_id = create_job(user_id, job_type, job_data)
    db.store_idempotency_key(idempotency_key, job_id)
    queue.push(job_id)
    return job_id
```

You'll also want to make the work itself idempotent. If a job fails halfway through and gets retried, it should be safe to run again. This might mean checking if an email was already sent or if a file was already processed before proceeding.

![Async Worker Pool Idempotency](assets/L8bZ497EEJAx.0v6mdsb6j1emi.svg)

### Managing Queue Backpressure

Next question: "It's Black Friday and suddenly you're getting 10x more jobs than usual. Your workers can't keep up. The queue grows to millions of pending jobs. What do you do?"

When workers can't process jobs fast enough, queues grow unbounded. Memory usage explodes. Job wait times stretch to hours. New jobs get rejected because the queue is full. Users get frustrated waiting for results that never come.

The solution is called backpressure. It slows down job acceptance when workers are overwhelmed. You can set queue depth limits and reject new jobs when the queue is too deep and return a "system busy" response immediately rather than accepting work you can't handle.

You should also autoscale workers based on queue depth. When the queue grows beyond a threshold, spin up more workers. When it shrinks, scale down. CloudWatch alarms + Auto Scaling groups make this straightforward on AWS. The key metric is queue depth, not CPU usage. By the time CPU is high, your queue is already backed up.

### Handling Mixed Workloads

The interviewer probes: "Some of your PDF reports take 5 seconds, but end-of-year reports take 5 hours. They're all in the same queue. What problems does this cause?"

Long jobs block short ones. A user requesting a simple report waits hours behind someone's massive year-end export. Worker utilization becomes uneven as some workers process hundreds of quick jobs while others are stuck on single long jobs. Autoscaling becomes a huge pain when you can't predict how long jobs will take.

The solution is to separate queues by job type or expected duration. Quick reports go to a "fast" queue with many workers. Complex reports go to a "slow" queue with fewer, beefier workers. This prevents head-of-line blocking and lets you tune each queue independently. Alternatively, you can break large jobs into smaller chunks that use the same queue infrastructure, like splitting [news feed fanout](https://www.hellointerview.com/learn/system-design/problem-breakdowns/fb-news-feed) into batches of followers.

```
queues:
  fast:
    max_duration: 60s
    worker_count: 50
    instance_type: t3.medium
    
  slow:
    max_duration: 6h
    worker_count: 10
    instance_type: c5.xlarge
```

Route jobs to the appropriate queue when submitted. If you can't predict duration upfront, start jobs in the fast queue and move them to the slow queue if they exceed a time limit. This keeps your fast queue responsive while giving long jobs the resources they need.

![Async Worker Pool Mixed Workloads](assets/lJm_kXOJYiP8.3raioc9p2w9m8.svg)

### Orchestrating Job Dependencies

Finally: "What if generating a report requires three steps: fetch data, generate PDF, then email it. How do you handle jobs that depend on other jobs?"

Without proper orchestration, you end up with spaghetti code. Workers complete step 1 then directly queue step 2, making the flow hard to understand and modify. Error handling becomes a nightmare - if step 2 fails, should you retry just that step or start over? Monitoring which step failed and why requires digging through logs.

For simple chains, have each worker queue the next job before marking itself complete. Include the full context in each job so steps can be retried independently:

```
{
  "workflow_id": "report_123",
  "step": "generate_pdf",
  "previous_steps": ["fetch_data"],
  "context": {
    "user_id": 456,
    "data_s3_url": "s3://bucket/data.json"
  }
}
```

For complex workflows with branching or parallel steps, use a workflow orchestrator like [AWS Step Functions](https://aws.amazon.com/step-functions/), [Temporal](https://temporal.io/), or [Airflow](https://airflow.apache.org/). These tools let you define workflows as code, handle retries per step, and provide visibility into where workflows get stuck. The tradeoff is additional complexity - only reach for orchestration when job dependencies become truly complex.

More information on this can be found in the [Multi-Step Processes](https://www.hellointerview.com/learn/system-design/patterns/multi-step-processes) pattern.

## Conclusion

![Flow Chart](assets/ONpsy3alxc8L.07-frm_6e584v.svg)

The Managing Long-Running Tasks pattern is one that shows up a lot in system design interviews. Once you recognize the signs - operations taking more than a few seconds, resource mismatches, or scale requirements that don't add up - the solution becomes obvious. Queue the work, return immediately, process asynchronously.

Remember that in interviews, you want to be the one identifying these problems, not waiting for the interviewer to point them out. When they mention video uploads or PDF generation, immediately say "that's going to take too long for a synchronous request, so I'll use async workers." Show that you're thinking about timeouts, resource utilization, and user experience from the start.

The implementation details matter less than demonstrating you understand the pattern. Pick a queue technology you're comfortable discussing (Kafka is a safe default), mention the tradeoffs around durability and complexity, and be ready to handle the common deep dives around failure handling and scaling.

Most importantly, don't overthink it. This pattern shows up in nearly every company at scale - from Uber's ride matching to Instagram's feed fanout. Master this pattern and you'll handle a huge class of system design problems with confidence.

Answer the question below to find your gaps.

Get a quick-reference sheet for this topic, perfect for last-minute review.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: Accept, Queue, Work, Notify

<details>
<summary><strong>Q1 · Mid</strong> · A "Generate Report" button takes about 45 seconds. How do you design it?</summary>

Split acceptance from processing. The web server validates the request, creates a job row with status `pending`, pushes the **job ID** (not the full data) to a **queue**, and returns the ID in milliseconds. A separate **worker pool** pulls jobs, updates the status, stores results (for example in S3), and marks the job `completed` or `failed`. A synchronous call is risky because web servers and load balancers time out around 30 to 60 seconds, and impatient users click again, which creates duplicate work.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What does the queue between the web servers and the workers actually do?</summary>

It is a durable **buffer**. Producers add jobs at whatever rate requests arrive, and workers take them at the rate they can process. A burst makes the queue longer instead of overloading the workers. Several workers read from the same queue as **competing consumers**: each job goes to one worker, so adding workers adds throughput. Because the queue holds the job until a worker confirms it, a crashed worker does not lose it. For example, a spike of 1,000 report requests waits in the queue while 20 workers drain it at their own pace.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · Why put only the job ID on the queue and keep the job details in a database?</summary>

The queue stays small and cheap, and SQS caps a message at 1 MiB, so large inputs belong in a database or S3 anyway. The database becomes the **source of truth** for status, so the client can poll it and workers can update it. If the queue goes down, web servers can still accept requests and jobs wait in the database as `pending`.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What does the submit endpoint return, and how does the user find out the job finished?</summary>

Return **HTTP 202 Accepted** with the job ID and a status URL, often in a `Location` header, plus `Retry-After` to tell the client how often to poll. The status endpoint reads the job table and reports `pending`, `processing`, `completed` or `failed`, with progress if you can estimate it. On completion it points to the result, such as the PDF's URL. To avoid polling, notify by email, push notification or a WebSocket update. The cost is extra database load and API surface for status tracking.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · Most job queues deliver "at least once". What does that mean for the code a worker runs?</summary>

The same job can be delivered more than once, so the work must be **idempotent**. Suppose a worker sends the report email and then crashes before it tells the queue the job is done. The queue cannot tell this from a crash before the email, so it hands the job to another worker, which sends the email again. The fix is to record what each job has done and check before every side effect, for example by marking `email_sent` on the job row. This is cheaper than trying to make delivery exactly-once.

</details>

### ⚖️ Why and How

<details>
<summary><strong>Q6 · Mid</strong> · What do you gain and what do you pay for with async workers?</summary>

You gain fast responses, **independent scaling** (small cheap web servers, GPU or compute-optimized workers), fault isolation (a crashed worker does not take down the API), and better resource use. You pay in complexity: queues, workers and job-status tracking to run, eventual consistency (the work is not done when the API returns), and monitoring of queue depth, worker health and failure rates. You also get new failure modes such as backlogs and poison messages.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · The interviewer says "we process 1 million images a day, each takes 10 seconds". What do you conclude?</summary>

One million a day is about 12 images per second. At 10 seconds each, that is about 120 seconds of processing for every second of wall clock, so you need roughly 120 busy workers at the average rate and more at peak. The web tier would be saturated and unable to serve users. So offload to an **async worker pool** on compute-optimized hardware that scales independently of the web servers. Doing this math out loud is the signal the pattern is needed.

</details>

### ⚙️ Queues and Workers

<details>
<summary><strong>Q8 · Senior</strong> · Redis with BullMQ, SQS, RabbitMQ or Kafka: which queue do you pick and why?</summary>

In an interview, name one you know well and move on. Kafka is a safe default, and its log gives replay, fan-out and long retention, but it is not a classic work queue: worker parallelism is capped by the partition count and a slow job holds up the jobs behind it in its partition, unless you use share groups (production-ready since Kafka 4.2), which lift both limits and give up ordering. **Redis with BullMQ** is simple and has retries, delays and priorities, but it is memory-first, so a hard crash can lose jobs. **SQS** is fully managed, with visibility timeouts and dead letter queues built in, but charges per request and caps messages at 1 MiB. **RabbitMQ** has rich routing but you must run clusters yourself. The key requirement is a durable queue that hands each job to one worker at a time.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Servers, serverless functions, or containers for the workers?</summary>

**Plain servers** (10 to 20 worker processes per machine) are simplest and easy to debug, and long jobs are fine, but you pay for idle capacity. **Serverless** scales automatically and suits spiky load, but every run has a hard time limit (AWS Lambda's maximum is 30 minutes), cold starts add latency, and local storage is minimal. **Containers** on Kubernetes or ECS sit in the middle: long jobs and automatic scaling, with more setup. Default to regular servers unless the interviewer pushes toward serverless, and never put a job that can outrun the limit on serverless.

</details>

### 💥 Failure Scenarios

<details>
<summary><strong>Q10 · Senior</strong> · A worker crashes in the middle of a job. How does the system recover, and how long does it take?</summary>

Another worker retries the job once the queue decides the first one is gone. In SQS this is the **visibility timeout** (30 seconds by default): a received message is hidden, and if the worker does not delete it in time it reappears. A long job keeps its lease with a **heartbeat** that extends the timeout (`ChangeMessageVisibility`), up to SQS's 12-hour limit. RabbitMQ redelivers unacknowledged messages when the consumer's connection drops, and a Kafka consumer loses its partitions if it misses heartbeats or stops calling `poll()`. A short lease mis-detects slow jobs, for example during a garbage collection pause, and a long lease delays recovery, so 10 to 30 seconds with a heartbeat is a reasonable start.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · One bad job crashes every worker that touches it. What do you do?</summary>

That is a **poison message**. Without a limit it retries forever, wastes cycles and can take down the fleet. After a set number of failures, usually 3 to 5, move it to a **dead letter queue**: in SQS a redrive policy with `maxReceiveCount`, in RabbitMQ a dead letter exchange. Healthy work continues. Humans investigate the DLQ, fix the bug or the data, and re-enqueue. Alert on DLQ growth, because a growing DLQ signals a bug.

</details>

<details>
<summary><strong>Q12 · Staff</strong> · A user clicks "Generate Report" three times. How do you avoid three jobs and three emails?</summary>

Use an **idempotency key** that identifies the operation. For user actions, the client can send a key per click (an `Idempotency-Key` header), or the server can combine user ID, action and a time bucket. For system jobs, derive it from the input. On submit, look up the key. If a job exists, return its ID, and otherwise create the job and store the key under a unique constraint so two concurrent submits cannot both win. Also make the work itself idempotent, so a retried job checks whether the email was sent before sending it again.

</details>

<details>
<summary><strong>Q13 · Staff</strong> · The web server commits the job row, then the push to the queue fails. What happens, and how do you fix it?</summary>

The job is stuck in `pending` forever, because no message will ever reach a worker. This is the **dual-write problem**: the database and the queue cannot be updated in one transaction. Two common fixes:

- A **sweeper** re-enqueues jobs that have sat in `pending` longer than a threshold. Workers must tolerate the occasional duplicate this creates.
- A **transactional outbox**: write the job row and an outbox row in one transaction, and a relay publishes outbox rows to the queue.

Either way, delivery becomes at-least-once, which is why the worker must be idempotent.

</details>

### 📈 Scale and Workflows

<details>
<summary><strong>Q14 · Senior</strong> · Black Friday brings 10x the jobs and the queue grows to millions. What do you do?</summary>

Apply **backpressure** and scale. Set a queue-depth limit and reject new jobs with a fast "system busy" response, rather than accepting work you cannot finish. **Autoscale workers on queue depth**, not CPU, because by the time CPU is high the queue is already backed up. Also watch the **age of the oldest message**: depth says how much work is waiting, age says how late it already is. Make sure downstream databases and APIs can absorb the extra workers, or scaling only moves the bottleneck. Rejecting work is not always right: an order system usually accepts every order and prioritizes behind the scenes.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · Reports take 5 seconds or 5 hours and share one queue. What breaks and how do you fix it?</summary>

Long jobs cause **head-of-line blocking**: a quick report waits hours behind a year-end export, worker utilization is uneven, and autoscaling is hard because durations are unpredictable. Separate queues by expected duration: a fast queue with many small workers and a slow queue with fewer, larger ones. If duration is unknown, start in the fast queue and move jobs that exceed a time limit. Another option is to split big jobs into smaller chunks, like batching followers in feed fan-out.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · Workers were down for an hour while jobs kept arriving. How long does recovery take, and what do you do about it?</summary>

Longer than the outage. New jobs keep arriving while you work off the old ones, so even at **double** capacity it takes about another hour to catch up. A short stall can turn into a long one. Ways to recover faster:

- Scale workers out hard, if downstream databases and APIs can take the load.
- **Sideline old jobs** to a backlog queue and serve fresh ones first, since users care most about the job they just submitted.
- **Drop** jobs whose result is no longer useful, for example updates a later full sync will redo anyway.
- Move one noisy tenant's excess to a **spillover queue** so it does not delay everyone else.

</details>

<details>
<summary><strong>Q17 · Senior</strong> · A user cancels a report that is already running. How do you support that?</summary>

Expose cancel on the job resource, for example `DELETE` on the status URL. It sets a `cancel_requested` flag on the job row. A job still in the queue is skipped when a worker picks it up. A running worker checks the flag between steps and stops, then the job moves to `canceled`. If the job already had side effects, decide whether to roll them back or run a compensating action. A worker cannot be stopped mid-instruction, so cancel is cooperative and takes effect at the next check.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · A report needs three steps: fetch data, generate the PDF, then email it. How do you coordinate them?</summary>

For a simple chain, each worker enqueues the next step before marking itself complete, and each job carries full context (workflow ID, step, previous steps, data location) so steps retry independently. For branching or parallel flows, use an orchestrator such as AWS Step Functions, Temporal or Airflow. They give per-step retries and visibility into where a workflow is stuck. The trade-off is added complexity, so only use one when dependencies are truly complex. The Multi-Step Processes pattern covers this in depth.

</details>

### 🪤 Spot the Mistake

Each claim below is commonly repeated about background jobs, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "The visibility timeout guarantees that only one worker ever processes a message."</summary>

It only makes that likely. SQS standard queues deliver **at least once**, and AWS's own docs say a message can still be delivered more than once inside the visibility timeout. A worker that runs past the timeout also lets a second worker start the same job. Design every job to be safe to run twice.

</details>

<details>
<summary><strong>M2</strong> · "Queues make a system more available, so a backlog is harmless. The work just finishes a bit later."</summary>

A backlog can become an outage of its own. Amazon's Builders' Library points out that after an hour-long stall, even double capacity needs another hour to catch up. By then many results are too late to be useful. Watch the age of the oldest message, and plan how to drain or shed a backlog before you need to.

</details>

<details>
<summary><strong>M3</strong> · "Serverless workers can't run anything longer than 15 minutes."</summary>

This is outdated. AWS Lambda's maximum timeout is now 1,800 seconds (30 minutes), and longer for some Lambda Managed Instances invocations. The point still holds that serverless has a hard cap, so jobs that can run for hours belong on containers or servers, or split into steps under an orchestrator.

</details>

<details>
<summary><strong>M4</strong> · "An SQS message can only hold 256 KB, so you can never put job data in it."</summary>

This is outdated. SQS raised the maximum message size from 256 KiB to 1 MiB in August 2025. Sending only the job ID is still good practice, because the database stays the source of truth for status and large inputs such as videos belong in S3.

</details>

### 📖 Sources

- Microsoft Azure Architecture Center, [Asynchronous Request-Reply pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/async-request-reply). The 202 Accepted response, status endpoint, `Location` and `Retry-After` headers, cancellation and idempotency keys.
- AWS, [Amazon SQS visibility timeout](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html). The 30-second default, heartbeat extension, the 12-hour limit and at-least-once delivery.
- AWS, [Using dead-letter queues in Amazon SQS](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html). Redrive policies and `maxReceiveCount`.
- AWS Builders' Library, [Avoiding insurmountable queue backlogs](https://aws.amazon.com/builders-library/avoiding-insurmountable-queue-backlogs/). Why backlogs turn into long recoveries, measuring message age, fresh-first processing and spillover queues.
- AWS, [SQS message quotas](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/quotas-messages.html), [the 1 MiB announcement](https://aws.amazon.com/about-aws/whats-new/2025/08/amazon-sqs-max-payload-size-1mib/) and [Lambda function timeout](https://docs.aws.amazon.com/lambda/latest/dg/configuration-timeout.html). Current message size and serverless run-time limits.
