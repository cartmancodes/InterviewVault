# 🌊 Flink

> **Overview**: Apache Flink is a distributed dataflow engine for building **stateful stream processing** applications — you describe your computation as a graph of operators over unbounded streams, and Flink handles the hard parts: state, scaling, fault tolerance, and out-of-order events. This deep dive covers both how Flink is *used* (sources, sinks, operators, state, watermarks, windows) and how it *works* under the hood (Job/Task Managers, state backends, checkpointing) so you can defend a streaming design in an interview.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [Overview](#overview)
- [Basic Concepts](#basic-concepts)
- [Basic Use](#basic-use)
- [How Flink Works](#how-flink-works)
- [In Your Interview](#in-your-interview)
- [Conclusion](#conclusion)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)
- [References](#references)

---

## 🧒 Layman's Explanation

Imagine a busy sushi restaurant with a conveyor belt. Plates of fish (**events**) glide past a line of chefs (**operators**), and each chef has one job, such as counting salmon plates in the last five minutes. The belt is the **stream**, the kitchen entrance is the **source** and the customer's table is the **sink**. The counting chef must remember a running tally (**state**). Periodically the head chef (**Job Manager**) shouts "freeze!" and everyone writes down what they hold (a **checkpoint**), so a replacement can resume from the last note. A rule like "wait an extra minute past closing" (**watermarks**) lets late plates still be counted.

```mermaid
flowchart LR
    A["Kitchen entrance<br/>(source)"] --> B["Chefs on the belt<br/>(operators)"]
    B --> C["Customer table<br/>(sink)"]
    B --> D["Running tally<br/>(state)"]
    E["Head chef shouts freeze<br/>(Job Manager checkpoint)"] --> D
    F["Wait past closing<br/>(watermark)"] --> B
    style B fill:#90EE90
    style D fill:#e1f5ff
    style E fill:#FFE4B5
    style F fill:#FFE4B5
```

---

## 🎯 Overview

Learn about how you can use Flink to solve a large number of problems in System Design.

Many system design problems will require stream processing. You have a continuous flow of data and you want to process, transform, or analyze it in real-time.

> ⚠️ Stream processing is actually hard and expensive to get right. Many problems that seem like stream processing problems can actually be reduced to batch processing problems where you'd use something like Spark or (if you're ancient enough) Hadoop. Before embarking on a stream processing solution, ask yourself the critical question: "do I really need real-time latencies?". For many problems, the answer is no and the engineers after you will thank you for saving them the ops headache.

The most basic example of this might be a service reading clicks from a Kafka topic, doing a trivial transformation (maybe reformatting the data for ingestion), and writing to a database. Easy.

![Simple Kafka Stream Processing](assets/Cqhj4hxsZ7mH.2ajd_bgtm6gmy.svg)

But things can get substantially more complex from here. Imagine we want to keep track of the count of clicks per user in the last 5 minutes. Because of that 5 minute window, we've introduced _state_ to our problem. Each message can't be processed independently because we need to remember the count from previous messages. While we can definitely do this in our service by just holding counters in memory, we've introduced a bunch of new problems.

- As one example of a problem, if our new service crashes it will lose all of its state: basically the count for the preceding 5 minutes is gone. Our service could hypothetically recover from this by re-reading _all_ the messages from the Kafka topic, but this is slow and expensive.
- Or another problem is scaling. If we want to add a new service instance because we're handling more clicks, we need to figure out how to re-distribute the state from existing instances to the new ones. This is a complicated dance with a lot of failure scenarios!
- Or what if events come in out of order or late! This is likely to happen and will impact the accuracy of our counts.

And things only get _harder_ from here as we add complexity and more statefulness. Fortunately, engineers have been building these systems for decades and have come up with useful abstractions. Enter one of the most powerful stream processing engines: **Apache Flink**.

Flink is a framework for building stream processing applications that solves some of the tricky problems like those we've discussed above and more. While we could talk about Flink for days, in this deep dive we're going to focus on two different perspectives to understanding Flink:

1. First, we're going to talk about how Flink is used. There's a good chance you'll encounter a stream-oriented problem in your interview and Flink is a powerful, flexible tool for the job when it applies.
2. Secondly, you'll learn how Flink _works_, at a high-level, under the hood. Flink solves a lot of problems for you, but for interviews it's important you understand _how_ it does that so you can answer deep-dive questions and support your design. We'll cover the important bits.

Let's get to it!

## 🔑 Basic Concepts

To start, we need to understand the basic concepts of Flink so we have some terminology to work with through the rest of our discussion.

Flink is a dataflow engine. This means it's built around the idea of a dataflow graph. A dataflow graph is a directed graph of nodes and edges describing a computation. The nodes are the operations that are being performed on the data, and the edges are the streams of data that are being passed between the operations.

A basic dataflow graph might look like this:

![Basic Dataflow](assets/0hVV-KwWqj51.3e_40hcqm0x0q.svg)

In Flink, the nodes are called **operators** and the edges are called **streams**. We give special names to the nodes at the beginning and end of the graph: **sources** and **sinks**. As a developer, your task is to define this graph and Flink takes on the work of arranging the resources to execute the computation.

### Sources/Sinks

**Sources** and **sinks** are the entry and exit points for data in your Flink application.

- **Sources** read data from external systems and convert them into Flink streams. Common sources include:
  - Kafka: For message queues
  - Kinesis: For AWS streaming data
  - File systems: For batch processing
  - Custom sources: For specialized integrations
- **Sinks** write data from Flink streams to external systems. Common sinks include:
  - Databases: MySQL, PostgreSQL, MongoDB, etc.
  - Data warehouses: Snowflake, BigQuery, Redshift
  - Message queues: Kafka, RabbitMQ
  - File systems: HDFS, S3, local files

> 💡 While Flink supports a wide variety of sources and sinks, the vast majority of designs we see in interviews start from Kafka. This is convenient because Kafka is already going to force you to think about how your data is arranged into topics and partitions which will be relevant for reasoning about your Flink application. While you can definitely build batch processing applications with Flink, I wouldn't recommend it in an interview setting. It's technically true but less well-understood by interviewers and maintaining optimality is a lot more difficult.

### Streams

If sources, sinks, and operators are the nodes, **Streams** are the edges in your dataflow graph. A stream is an unbounded sequence of data elements flowing through the system. Think of it like an infinite array of events:

```json
// Example event in a stream
{
  "user_id": "123",
  "action": "click",
  "timestamp": "2024-01-01T00:00:00.000Z",
  "page": "/products/xyz"
}
```

Flink gives us tools to slice, transform, aggregate, recombine, and otherwise process streams.

> Streams in Flink are not necessarily append-only logs like they are with Kafka. There are no offsets or expectations of persistence in the stream abstraction. In Flink, durability is managed by checkpoints which the system periodically creates. We'll get into those in more detail on checkpointing later.

### Operators

An **operator** is a (potentially) _stateful_ transformation that processes one or more input streams and produces one or more output streams. Operators are the building blocks of your stream processing application. Common operators include:

- Map: Transform each element individually
- Filter: Remove elements that don't match a condition
- Reduce: Combine elements within a key
- Window: Group elements by time or count
- Join: Combine elements from two streams
- FlatMap: Transform each element into zero or more elements
- Aggregate: Compute aggregates over windows or keys

> Special note here for those familiar with map/reduce is that Flink operators can serve similar purposes to both mappers and reducers in MapReduce, but the execution model is quite different. Flink processes records one at a time in a streaming fashion, rather than in batches like MapReduce.

Here's a simple example of operators in action:

```python
clicks = ...  # DataStream[ClickEvent]

(clicks
    .key_by(lambda event: event.ad_id)
    .window(TumblingEventTimeWindows.of(Time.minutes(5)))
    .reduce(lambda a, b: ClickEvent(a.ad_id, a.count + b.count)))
```

What this code does is:

1. Takes the input stream of clicks and partitions them by adId using the keyBy operator, creating a KeyedStream
2. Applies a tumbling window of 5 minutes to the KeyedStream, which groups elements with the same key that fall within the same 5-minute time period
3. Applies a reduce function to each window. This function combines pairs of ClickEvents by creating a new ClickEvent that keeps the adId and adds the count values together

The result is a stream that emits aggregated click counts per advertisement at 5-minute intervals.

### State

Flink Operators are _stateful_, meaning they can maintain internal state across multiple events. This is crucial for any non-trivial stream processing. For example, if you want to count how many times a user has clicked in the last five minutes, you need to maintain state about previous clicks (how many clicks have occurred and when).

This **State** needs to be managed internally by Flink in order for the framework to give us scaling and fault tolerance guarantees. When a node crashes, Flink can restore the state from a checkpoint and resume processing from there.

Flink provides several types of state:

- Value State: A single value per key
- List State: A list of values per key
- Map State: A map of values per key
- Aggregating State: State for incremental aggregations
- Reducing State: State for incremental reductions

Here's a simple example of using state to count clicks:

```python
from pyflink.common.typeinfo import Types
from pyflink.datastream import KeyedProcessFunction, RuntimeContext
from pyflink.datastream.state import ValueStateDescriptor


class ClickCounter(KeyedProcessFunction):
    def open(self, runtime_context: RuntimeContext):
        descriptor = ValueStateDescriptor("count", Types.LONG())
        self.count_state = runtime_context.get_state(descriptor)

    def process_element(self, event, ctx):
        # State is scoped to the key, so this counter is per-user
        count = self.count_state.value() or 0
        count += 1
        self.count_state.update(count)
        yield ClickCount(event.user_id, count)
```

What this code does is:

1. Creates a `ClickCounter` class that extends `KeyedProcessFunction` which processes clicks keyed by a String (the userId), takes `ClickEvent` inputs, and produces `ClickCount` outputs
2. Declares a `ValueState<Long>` field to store the count of clicks for each user
3. In the `open` method, initializes this state with a descriptor that names the state "count" and specifies its type as Long
4. In the `processElement` method (called for each input event):
  - Retrieves the current count from state (or initializes to 0 if null)
  - Increments the count
  - Updates the state with the new count
  - Outputs a new `ClickCount` object with the user ID and updated count

The end result of this state-based operator is it maintains an ongoing count of clicks for each user and emits an updated count every time a new click arrives. The important concept though is that we need to make sure the Flink framework knows about our state so that it can checkpoint and restore in the event of a failure.

### Watermarks

In distributed stream processing systems, one of the biggest challenges is handling out-of-order events. Events can arrive late for various reasons:

- Network delays between event sources
- Different processing speeds across partitions
- Source system delays or failures
- Varying latencies in different parts of the system

Watermarks are Flink's solution to this problem. A watermark is essentially a timestamp that flows through the system alongside streaming data and declares "all events with timestamps before this watermark have arrived." As an example, you might receive the watermark that lets you know 5pm has passed at 5:01:15pm. This ensures we have sufficient time to process all data that may have been created at 4:59pm but processed late. And by processing watermarks alongside the rest of our streaming data, we can:

1. Make decisions about when to trigger window computations
2. Handle late-arriving events gracefully
3. Maintain consistent event time processing across the distributed system

Watermarks are configured on the source of the stream. The watermark strategy tells Flink how long to wait for late events. Flink supports a number of watermark strategies, but you'll typically see two:

- **Bounded Out-Of-Orderness**: This tells Flink to wait for events that arrive up to a certain time after the event timestamp.
- **No Watermarks**: This tells Flink to not wait for any late events and process events as they arrive.

> 💡 Interviewers like to see you thinking carefully about the implications of late and out-of-order events. While Bounded Out-Of-Orderness is common, most mission-critical systems will augment this with an offline true-up process to ensure that even very late data is eventually processed. For an example of this, see our Ad Click Aggregator problem breakdown.

### Windows

The final concept we'll cover are **Windows**. A window is a way to group elements in a stream by time or count. This is essential for aggregating data in a streaming context. Flink supports several types of windows:

- Tumbling Windows: Fixed-size, non-overlapping windows
- Sliding Windows: Fixed-size, overlapping windows.
- Session Windows: Dynamic-size windows based on activity
- Global Windows: Custom windowing logic

![Window Types](assets/j7bnNGHiIMis.1fp7-sioea_z0.svg)

Based on the window type, Flink will emit a new value for the window when the window _ends_. If I've created a tumbling window of 5 minute duration and my input is clicks, Flink will emit a new value which includes all the clicks that occurred in the last 5 minutes every 5 minutes.

Windows can be applied to both keyed and non-keyed streams, though they're most commonly used with keyed streams. When applied to a keyed stream, windows are maintained independently for each key. This allows you to look at the window of data for a specific user, account, or other key.

> 💡 Window choice can dramatically impact both the accuracy and performance of your streaming application. A tumbling window of 5 minute duration will emit once every 5 minutes. A sliding window of 5 minute duration with a 1 minute interval will emit every minute. It's worth reasoning backwards from the problem requirements to determine the least expensive window type that will give you the accuracy you need.

Windows work closely with watermarks to determine when to trigger computations and how to handle late events. You can also configure windows with allowed lateness to process events that arrive after the window has closed but before a specified grace period ends.

## 🏗️ Basic Use

Ok so we got all the basic pieces in place. Let's walk through setting up a simple Flink application to process a stream of user clicks. We'll cover the essential operations and concepts you'd need in a real application.

### Defining a Job

A Flink job starts with a `StreamExecutionEnvironment` and typically involves defining your source, your transformations, and your sink:

```python
from pyflink.datastream import StreamExecutionEnvironment

env = StreamExecutionEnvironment.get_execution_environment()

# Define source (e.g., Kafka)
clicks = env.add_source(FlinkKafkaConsumer("clicks", ClickEventSchema(), properties))

# Define transformations
windowed_clicks = (clicks
    .key_by(lambda event: event.user_id)
    .window(TumblingEventTimeWindows.of(Time.minutes(5)))
    .aggregate(ClickAggregator()))

# Define sink (e.g., Elasticsearch)
windowed_clicks.add_sink(elasticsearch_sink)

# Execute
env.execute("Click Processing Job")
```

The code here should be very readable with the aforementioned concepts in mind. We're defining a source, a series of transformations (operators), and a sink. The source is a Kafka topic that we're reading from. The transformations are a series of operators that we're applying to the data. The sink is a Elasticsearch cluster that we're writing the results to.

### Submitting a Job

Our next step is to submit this job to the Flink cluster to run. This is done by calling the `execute` method on the `StreamExecutionEnvironment` (which could be either a local cluster or a remote cluster). When we do this, Flink will:

1. Generate a JobGraph: The Flink compiler transforms your logical data flow (DataStream operations) into an optimized execution plan.
2. Submit to JobManager: The JobGraph is submitted to the JobManager, which serves as the coordinator for your Flink cluster.
3. Distribute Tasks: The JobManager breaks down the JobGraph into tasks and distributes them to TaskManagers.
4. Execute: The TaskManagers execute the tasks, with each task processing a portion of the data.

```mermaid
sequenceDiagram
    participant Dev as Client<br/>(env.execute)
    participant Comp as Flink Compiler
    participant JM as Job Manager
    participant TM as Task Managers
    Dev->>Comp: Submit DataStream logic
    Comp->>Comp: Generate optimized JobGraph
    Comp->>JM: Submit JobGraph
    JM->>JM: Allocate tasks to slots
    JM->>TM: Distribute tasks
    TM->>TM: Execute (each task processes a data portion)
    TM-->>JM: Heartbeats / status
    Note over JM,TM: Job Manager monitors execution<br/>and handles failures
```

### Sample Jobs

The nice thing about Flink is that simple to extremely sophisticated flows can be modelled with the same primitives. Instead of creating a host of new services to perform operations and track state, we can describe the entirety of our logic within a job. Let's look at two examples to make this clearer:

#### Basic Dashboard Using Redis

Here's a simple example of a dashboard that uses Redis to store the state of the counts.

```python
clickstream = env.add_source(
    FlinkKafkaConsumer("clicks", ClickEventSchema(), kafka_props)
)

# Calculate metrics with 1-minute windows
page_views = (clickstream
    .key_by(lambda click: click.page_id)
    .window(TumblingProcessingTimeWindows.of(Time.minutes(1)))
    .aggregate(CountAggregator()))

# Write to Redis for dashboard consumption
page_views.add_sink(RedisSink(redis_config, PageViewCountMapper()))
```

Here we're using the same primitives we discussed earlier, but we're storing the results into Redis for dashboard consumption. This is showing off one of Flink's strengths: flexible sources and sinks allow us to use Flink as part of a larger system.

#### Fraud Detection System

Here's a slightly more sophisticated example of a fraud detection system that uses Flink to detect fraudulent transactions. Don't let the extra lines fool you, this should still be very readable.

```python
transactions = (env
    .add_source(FlinkKafkaConsumer("transactions", TransactionSchema(), kafka_props))
    .assign_timestamps_and_watermarks(
        WatermarkStrategy
        .for_bounded_out_of_orderness(Duration.of_seconds(10))
        .with_timestamp_assigner(lambda event, timestamp: event.timestamp)
    ))

# Enrich transactions with account information
enriched_transactions = (transactions
    .key_by(lambda t: t.account_id)
    .connect(account_info_stream.key_by(lambda a: a.account_id))
    .process(AccountEnrichmentFunction()))

# Calculate velocity metrics (multiple transactions in short time)
velocity_alerts = (enriched_transactions
    .key_by(lambda t: t.account_id)
    .window(SlidingEventTimeWindows.of(Time.minutes(30), Time.minutes(5)))
    .process(VelocityDetector(3, 1000.0)))  # 3+ transactions over $1000 in 30 min

# Pattern detection with CEP for suspicious sequences
fraud_pattern = (Pattern
    .begin("small-tx").where(lambda tx: tx.amount < 10.0)
    .next("large-tx").where(lambda tx: tx.amount > 1000.0)
    .within(Time.minutes(5)))

pattern_alerts = CEP.pattern(
    enriched_transactions.key_by(lambda t: t.card_id), fraud_pattern
).select(PatternAlertSelector())

# Union all alerts and deduplicate
all_alerts = (velocity_alerts.union(pattern_alerts)
    .key_by(lambda alert: alert.alert_id)
    .window(TumblingEventTimeWindows.of(Time.minutes(5)))
    .aggregate(AlertDeduplicator()))

# Output to Kafka and Elasticsearch
all_alerts.add_sink(FlinkKafkaProducer("alerts", AlertSerializer(), kafka_props))
all_alerts.add_sink(elasticsearch_sink)
```

In this case we're looking for specific patterns that are correlated with fraud: velocity of transactions and specific sequences that are indicative of fraud. We create a stream of alerts and push it to two sinks: one to Kafka for consumption by other systems (maybe an automated system to deactivate an account) and one to Elasticsearch for querying. The net result is a whole system design in one Flink job!

## 🔬 How Flink Works

Now that you understand how to use Flink, let's dive into how it works under the hood. Flink's architecture is designed to provide exactly-once processing guarantees, even in the face of failures, while maintaining high throughput and low latency.

### Cluster Architecture

#### Job Manager and Task Managers

Flink runs as a distributed system with two main types of processes:

- **Job Manager** is the coordinator of the Flink cluster. It's responsible for scheduling tasks, coordinating checkpoints, and handling failures. Think of it as the "supervisor" of the operation.
- **Task Managers** are the workers that execute the actual data processing. Each Task Manager provides a certain number of processing slots to the cluster.

![Cluster Architecture](assets/8noFp4jloElg.26uxu_6ryaxfq.svg)

Job Managers are leader-based. This means that there is a single Job Manager that is responsible for coordinating the work in the cluster. High availability is achieved by deploying multiple Job Managers together and using a quorum-based mechanism (usually [ZooKeeper](https://www.hellointerview.com/learn/system-design/deep-dives/zookeeper)) to elect a leader.

When you submit a job to Flink:

1. The Job Manager receives the application and constructs the execution graph
2. It allocates tasks to available slots in Task Managers
3. Task Managers start executing their assigned tasks
4. The Job Manager monitors execution and handles failures

> 💡 Unless you're interviewing for a data-engineering heavy role, most interviewers aren't going to ask you about Flink cluster administration. It's enough for non-specialized roles to know that there are Job Managers which receive your job and coordinate the work in the cluster and Task Managers which execute the actual data processing.

#### Task Slots and Parallelism

Each Task Manager has one or more task slots, which are the basic unit of resource scheduling in Flink. A task slot is a unit of parallelism, and by default the number of task slots is equal to the number of cores on the machine (but this can be overridden to, for instance, use slots to represent chunks of memory or GPUs).

Slots reserve capacity on a machine for jobs and are frequently shared between operators of the same job — i.e. if you allocate 4 slots on a machine, and you have 2 operators that each need 2 slots, Flink will allocate 4 slots on that machine and run both operators on it.

![Task Slots](assets/oaJ8TxmEHMDc.3ty64ih6e1jqp.svg)

Task slots serve several purposes:

1. They isolate memory between tasks.
2. They control the number of parallel task instances.
3. They enable resource sharing between different tasks of the same job.

The net result is each Task Manager has a granular set of atomic resources that can be distributed between jobs and operators.

### State Management

Placing job and task managers allows us to distribute work across a cluster, but it doesn't provide any durability guarantees. One of the biggest problems facing stream processing systems (_especially_ stateful ones) is how to ensure that we can recover from failures without losing data. This is accomplished via Flink's state management system. Let's dive into how it works.

#### State Backends

We earlier talked about the abstraction that Flink offers developers for managing state. This API gives each job a way to store state alongside each operator either for the entire job, or for each key. The state itself is stored in a backend, which is a component that manages the storage and retrieval of state.

Flink offers different state backends for different use cases:

1. **Memory State Backend**: Stores state in JVM heap
2. **FS State Backend**: Stores state in filesystem
3. **RocksDB State Backend**: Stores state in RocksDB (supports state larger than memory)

Most of the time you'll prefer using a memory state backend due to its performance, but if you're running an operator which needs to store substantially more state than the available memory you have options for how to page out to disk. Additionally, all of these backends can be configured to store state in remote storage (e.g. S3, GCS, etc.) if you're running Flink in a cloud environment.

> ⚠️ Choice of state backend is crucial for production systems. Memory state backend is fast but limited by RAM, while RocksDB can handle terabytes of state but with higher latency.

#### Checkpointing and Exactly-Once Processing

State is awesome except when we need to recover from failure! This is where checkpointing becomes important. Flink's checkpointing mechanism is based on the [Chandy-Lamport algorithm](https://en.wikipedia.org/wiki/Chandy-Lamport_algorithm) for distributed snapshots, which sounds harder to understand than it really is.

Remember with watermarking we're pushing an event through the system that declares "all events with timestamp ≤ T have arrived". With checkpointing, we're taking a snapshot of the state of the system at a given point in time, functionally after all events before the checkpoint have arrived. The job manager takes the lead in this process.

First, the job manager initiates a checkpoint by sending a "checkpoint barrier" to the sources. This barrier is a special event that flows through the job topology alongside the data. When an operator receives barriers from all inputs, it snapshots its state (serializes it and stores it in its backend). When all operators complete their snapshots, the checkpoint is complete and registered with the job manager.

By having these periodic checkpoints, we can restore the state of the system from the checkpoint and resume processing from there. When a failure occurs, we stop the world and restore from the checkpoint:

1. Failure Detection: The Job Manager notices that a Task Manager is no longer sending heartbeats. It marks that Task Manager as failed.
2. Job Pause: The entire job is paused. All tasks, even those running on healthy Task Managers, are stopped. This is important because Flink treats the job as a whole unit for consistency.
3. State Recovery: Flink retrieves the most recent checkpoint from the state backend (which could be in memory, filesystem, or RocksDB depending on your configuration).
4. Task Redistribution: The Job Manager redistributes all the tasks that were running on the failed Task Manager to the remaining healthy Task Managers. It may also redistribute other tasks to balance the load.
5. State Restoration: Each task restores its state from the checkpoint. This means every operator gets back exactly the data it had processed up to the checkpoint.
6. Source Rewind: Source operators rewind to their checkpoint positions. For example, a Kafka consumer would go back to the offset it had at checkpoint time.
7. Resume Processing: The job resumes processing from the checkpoint. Since the checkpoint contains information about exactly which records were processed, Flink guarantees exactly-once processing even after a failure.

```mermaid
stateDiagram-v2
    [*] --> Running
    Running --> Checkpointing: Job Manager sends<br/>checkpoint barrier
    Checkpointing --> Running: All operators snapshot<br/>state to backend
    Running --> Paused: Task Manager stops<br/>sending heartbeats
    Paused --> Restoring: Load most recent<br/>checkpoint + rewind sources
    Restoring --> Running: State restored,<br/>tasks redistributed
    note right of Checkpointing
        Chandy-Lamport snapshot:
        barrier flows alongside data
    end note
    note right of Paused
        Whole job paused
        for consistency
    end note
```

> The source rewind depends on the type of source and the data being available within it. For Kafka sources, we need to have sufficient retention so we can rewind to the checkpoint offset in the Kafka topic.

With this entire orchestration, we achieve exactly-once processing. With respect to the stored state, each message is processed exactly once.

> ⚠️ Flink guarantees exactly-once semantics for internal state operations, but this doesn't automatically extend to external systems. For example, when making API calls or writing to external databases, you may still process the same record multiple times in case of failure and recovery. You need to implement idempotent operations or transactional behavior when interacting with external systems to achieve true end-to-end exactly-once processing.

## 🎤 In Your Interview

Flink should fit naturally into many system design interview questions. Anything that involves real-time processing of continuous data is probably a good candidate. The majority of the time Flink is invoked in interviews it will be consuming from Kafka and writing to some combination of databases or data warehouses.

### Using Flink

Some things to keep in mind when using Flink in your interview:

1. It's usually overkill for simple stream processing. If you just need to transform messages as they flow through Kafka, setting up a service which consumes from Kafka is probably sufficient.
2. Flink requires significant operational overhead. You need to consider deployment, monitoring, and scaling of the Flink cluster.
3. State management is both Flink's superpower and its biggest operational challenge. Be prepared to discuss how you'll manage state growth and recovery.
4. Window choice dramatically impacts both accuracy and resource usage. Be ready to justify your windowing decisions.
5. Consider whether you really need exactly-once processing. It comes with performance overhead and complexity.

While it might seem as though you can model _everything_ as a stream processing job that you can throw into Flink, I wouldn't recommend it. First because many interviewers aren't all familiar with all of Flink's capabilities which might mean they evaluate your solution incorrectly, and secondly because Flink adds complexity overhead which may or may not be appropriate for your problem! Use it where it fits.

### Lessons from Flink

Even if we're not using Flink, we can borrow several lessons from its design:

1. **Separation of Time Domains**: Flink's separation of processing time and event time is a powerful pattern that can be applied to many distributed systems problems.
2. **Watermarks for Progress Tracking**: The watermark concept can be useful in any system that needs to track progress through unordered events.
3. **State Management Patterns**: Flink's approach to state management, including local state and checkpointing, can inform the design of other stateful distributed systems.
4. **Exactly-Once Processing**: The techniques Flink uses to achieve exactly-once processing can be applied to other streaming systems.
5. **Resource Isolation**: Flink's slot-based resource management provides a clean way to isolate and share resources in a distributed system.

If you're forced to design a streaming system without Flink, you should definitely consider some of the decisions made by Flink's designers as a north star for your design!

## 📝 Conclusion

Flink is a powerful tool for stateful stream processing that should be ready at your hip for any system design interview involving streaming data. While it's not always the right tool for the job, it's a powerful option to have in your toolbox and some of the design decisions made by Flink's designers can be applied to other systems.

## 📎 References

- [Apache Flink Documentation](https://nightlies.apache.org/flink/flink-docs-master/)
- [Flink: Stateful Computations over Data Streams](https://flink.apache.org/flink-architecture.html)

Answer the question below to find your gaps.

Mark as read

## 🎓 Key Takeaways

- **Flink is a dataflow engine.** You describe a directed graph of **operators** (nodes) connected by **streams** (edges), starting at **sources** and ending at **sinks** — Flink arranges the resources to execute it.
- **State is the whole point.** Operators can be stateful (Value/List/Map/Aggregating/Reducing state); Flink manages that state so it can give you scaling and fault-tolerance guarantees a hand-rolled service can't.
- **Watermarks tame time.** They flow alongside data declaring "all events up to time T have arrived," letting Flink trigger windows and handle late/out-of-order events (commonly via Bounded Out-Of-Orderness).
- **Windows shape aggregation.** Tumbling, sliding, session, and global windows trade cost for accuracy — reason backwards from requirements to the cheapest window that works.
- **Checkpointing delivers exactly-once.** Chandy-Lamport barriers snapshot operator state; on failure the job pauses, restores from the latest checkpoint, rewinds sources (e.g. Kafka offsets), and resumes — but exactly-once for *external* systems still needs idempotent/transactional sinks.
- **Use it where it fits.** Flink shines for real-time stateful processing (usually Kafka → DB/warehouse) but carries real operational overhead; for trivial transforms a plain Kafka consumer is often enough.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: Streams, State and Time

<details>
<summary><strong>Q1 · Mid</strong> · Why not just write a service that reads Kafka and keeps per-user click counters in memory?</summary>

Once there is a 5-minute window you have **state**, and three problems appear. A crash loses the state, and re-reading the whole topic is slow and expensive. Scaling means moving state between instances, which has many failure cases. And late or out-of-order events make the counts wrong. **Flink** is a stream processing engine that handles all three: it checkpoints state, redistributes it when you rescale, and processes by event time.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What are the core pieces of a Flink application, and how does it run in parallel?</summary>

A **dataflow graph**. **Sources** read from systems like Kafka, **operators** (map, filter, window, join and so on) transform data, **streams** are the edges between them, and **sinks** write to a database, warehouse or queue. Each operator runs as several parallel subtasks. A `keyBy` repartitions the stream so every event with the same key reaches the same subtask. You define the graph and Flink places the subtasks on the cluster. Most interview designs start from Kafka.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What is the difference between event time and processing time?</summary>

**Processing time** is the clock of the machine running the operator. It is the simplest and has the lowest latency, but results depend on when records happen to arrive. **Event time** is when the event actually happened, carried in the record. Event-time results are correct even when events arrive out of order or when you replay a week of history in minutes. The cost is waiting for stragglers. For example, a click at 4:59 that arrives at 5:01 belongs to the 4:55–5:00 window in event time, but to the next window in processing time.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What is a watermark, and what problem does it solve?</summary>

A **watermark** carries a timestamp `t` and declares that no more events at or before `t` should arrive. It is how Flink measures progress in event time, so it tells a window when it can fire. Watermarks are generated at or right after the sources. An operator with several inputs takes the minimum of their watermarks. The usual strategy is **bounded out-of-orderness**: the watermark trails the largest timestamp seen by a fixed delay. A longer delay catches more late events but emits results later.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · What is keyed state, and why must it be declared through Flink's state API?</summary>

**Keyed state** is a small key-value store scoped to the current event's key, such as a click counter per user after `keyBy(user_id)`. Because state is partitioned the same way as the stream, every read and write is local, with no transactions. It comes in shapes such as value, list and map state. Flink must know about the state so it can include it in checkpoints and move it when you change parallelism. A counter in a plain field of your class would be lost on failure and would not be redistributed.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · What is a checkpoint, and what does it contain?</summary>

A **checkpoint** is a consistent snapshot of the whole job. It records each source's position, such as Kafka offsets, and a pointer to every operator's state at the same logical point. It is written to durable storage such as S3 or HDFS. On failure Flink restores the state and rewinds the sources to those positions, so the state reflects each record exactly once. Checkpointing is off by default. The interval trades runtime overhead against how much data must be replayed after a failure.

</details>

### 🌊 When and Why Flink

<details>
<summary><strong>Q7 · Senior</strong> · Your interviewer asks for real-time analytics. How do you decide whether you need Flink at all?</summary>

First ask whether you truly need real-time latency, because stream processing is hard and expensive to get right and many problems reduce to batch with something like Spark. If you only transform messages as they flow through Kafka, a plain consumer service is enough. Flink earns its place with real-time, stateful processing such as windows, joins and pattern detection. It also brings operational overhead for deployment, monitoring and scaling.

</details>

<details>
<summary><strong>Q8 · Mid</strong> · Is a Flink stream the same as a Kafka topic?</summary>

No. A Kafka topic is a persistent log with offsets. A Flink stream is just the flow of data between operators, with no offsets or expectation of persistence. Durability in Flink comes from **checkpoints** instead. That is also why recovery depends on the source being able to rewind, such as Kafka still retaining the data.

</details>

### 🧠 State, Time and Windows

<details>
<summary><strong>Q9 · Senior</strong> · Events arrive after the watermark has passed their window. What happens to them, and how do you keep results accurate?</summary>

By default **allowed lateness** is 0, so Flink drops them. Options:

- Set allowed lateness. The window is kept that much longer, and each late event fires it again with an updated result, so the sink must accept updates.
- Send late events to a **side output** and handle them separately.
- For mission-critical numbers, add an offline **true-up** job, as in the Ad Click Aggregator design.

Every option trades latency and state size for accuracy.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Tumbling, sliding or session window: how do you choose?</summary>

Reason backward from the requirement to the cheapest window that gives enough accuracy. A 5-minute tumbling window emits once every 5 minutes. A 5-minute sliding window with a 1-minute interval emits every minute, and each event belongs to 5 windows, which is more work. **Session** windows close after a gap of inactivity, so their size depends on the user. Global windows never fire unless you add a custom trigger.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · How would you compute clicks per ad every 5 minutes in Flink?</summary>

Read clicks from Kafka with event-time watermarks, `keyBy` the ad ID, apply a 5-minute tumbling event-time window, and count with an incremental `reduce` or `AggregateFunction`. Incremental aggregation keeps one running count per window. A plain `ProcessWindowFunction` would buffer every click until the window fires. Windows are kept per key and emitted when the watermark passes the window end. Write results to a database, or to Redis for a dashboard. The follow-up is a viral ad: one key on one subtask becomes a hot spot.

</details>

<details>
<summary><strong>Q12 · Staff</strong> · Your 5-minute windows stopped firing, but data is still flowing. What is the likely cause?</summary>

A stalled **watermark**. An operator's watermark is the minimum across its inputs. If one Kafka partition gets no events, its watermark stops advancing and holds back the whole operator, so no window closes. Fix it with `withIdleness` on the watermark strategy, which marks a quiet input as idle so it is ignored. The opposite problem, one fast source racing ahead of the others, is handled by watermark alignment.

</details>

### 🛡️ Fault Tolerance and Cluster

<details>
<summary><strong>Q13 · Senior</strong> · A Task Manager dies. Walk me through recovery.</summary>

The Job Manager notices the missing heartbeats. The default **region** failover strategy restarts every task that could be affected. In a streaming job with a `keyBy`, all tasks exchange data, so that is usually the whole job. Flink takes the latest completed checkpoint from checkpoint storage, places the tasks on healthy slots, restores each task's state and rewinds the sources to their checkpointed offsets. Records since the checkpoint are processed again, so Kafka needs enough retention to rewind. With checkpointing on, the default restart strategy retries with exponential delay.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · How does Flink take a consistent checkpoint while data keeps flowing?</summary>

With **checkpoint barriers**, a variant of the Chandy-Lamport snapshot. The Job Manager triggers the checkpoint, and barriers are injected at the sources and flow in line with the records. An operator with several inputs **aligns**: it pauses each input once that input's barrier arrives, until barriers from all inputs are in. It then snapshots its state asynchronously and forwards the barrier. When every sink acknowledges, the checkpoint is complete. Under backpressure, alignment can take a long time, so **unaligned checkpoints** let barriers overtake buffered records and store those records as part of the state.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · Flink gives exactly-once. Does that mean my database gets each record exactly once?</summary>

No. Exactly-once applies to Flink's internal state. After a failure and replay, writes to external systems can happen again. For end-to-end exactly-once, either make the writes **idempotent** (an upsert keyed by a unique ID) or use a sink that runs a **two-phase commit** with the checkpoint. The Kafka sink, for example, writes into a transaction, pre-commits when the checkpoint barrier reaches it, and commits only when the whole checkpoint completes. Downstream readers then see results only after each checkpoint, which adds latency. Also ask whether you need exactly-once at all.

</details>

<details>
<summary><strong>Q16 · Senior</strong> · Your job keeps a lot of state. How do you pick a state backend?</summary>

- **HashMapStateBackend** (the default) keeps state as objects on the JVM heap. It is fastest, but state is limited by heap, and every checkpoint is a full snapshot.
- **EmbeddedRocksDBStateBackend** keeps serialized state on local disk, so state can exceed memory, and it supports incremental checkpoints. Every access pays for serialization, so it is slower.

Either way, checkpoints go to durable remote storage such as S3. Flink 2.x also ships an experimental ForSt backend that keeps state files on remote storage. State growth and recovery time are the main operational risks.

</details>

<details>
<summary><strong>Q17 · Senior</strong> · What is the difference between a checkpoint and a savepoint?</summary>

A **checkpoint** is created, owned and deleted by Flink, and is built to be cheap to take and fast to restore after a crash. A **savepoint** is triggered by you and kept until you delete it, like a database backup. Use it to upgrade the job code or Flink itself, change parallelism, or move the job. Give every operator a stable `uid`, because Flink maps saved state to operators by ID. If you change the graph without uids, the state may not map back.

</details>

<details>
<summary><strong>Q18 · Senior</strong> · A sink slows down. What happens upstream, and how do you find the bottleneck?</summary>

**Backpressure** spreads upstream. Each operator's output buffers fill, so it slows down, and eventually the Kafka source reads more slowly and consumer lag grows. No data is lost, but latency rises and aligned checkpoints slow down, because barriers queue behind the backed-up records. In the web UI, look for the first operator that is busy rather than backpressured. Subtasks report backpressured, idle and busy time per second. Fix that operator: scale it out, make the sink write in batches, or remove a hot key.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · How is the Flink cluster made highly available, and how do you rescale a stateful job?</summary>

One **Job Manager** leads, with standbys ready to take over. Leader election uses ZooKeeper or, on Kubernetes, Kubernetes HA services. **Task Managers** offer task slots, one per Task Manager by default. A slot reserves managed memory, not CPU. To rescale, take a savepoint and restart with a new parallelism. Keyed state moves in **key groups**, and their number equals the job's **max parallelism**. You cannot change max parallelism later without discarding state, so set it explicitly before the first deployment.

</details>

### 🎤 Design Judgment

<details>
<summary><strong>Q20 · Staff</strong> · Design a fraud detection pipeline using Flink.</summary>

Read transactions from Kafka with event-time watermarks. Key by account, use keyed state and sliding windows for velocity checks, and use CEP for suspicious sequences such as a tiny charge followed by a large one. Emit alerts to Kafka, so other systems can act, for example by freezing the account, and to Elasticsearch for investigation. The whole flow lives in one job. Call out the state size and backend, the watermark delay versus alert latency, and idempotent alert writes.

</details>

<details>
<summary><strong>Q21 · Senior</strong> · You need fresh account data to enrich each transaction. How do you join it in Flink?</summary>

Turn the account updates into a stream too, key both streams by account ID and `connect` them. The operator keeps the latest account record in keyed state and enriches each transaction against it, with no remote call per event. The trade-off is state size, which grows with the number of accounts, and the question of what to do with a transaction that arrives before its account record: buffer it in state or emit it unenriched.

</details>

### 🪤 Spot the Mistake

Each claim below appears in popular Flink explainers, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "Flink is exactly-once, so every record reaches your database exactly once."</summary>

Exactly-once covers Flink's own state. A sink can repeat writes after a failure, because the records since the last checkpoint are replayed. End-to-end exactly-once needs idempotent writes or a transactional sink that commits with the checkpoint.

</details>

<details>
<summary><strong>M2</strong> · "Each Task Manager gets one task slot per CPU core by default."</summary>

The default `taskmanager.numberOfTaskSlots` is 1. You set the slot count yourself, and slots divide managed memory, not CPU.

</details>

<details>
<summary><strong>M3</strong> · "With no watermarks, event-time windows just process events as they arrive."</summary>

With no watermarks, event time never advances, so event-time windows never fire. If you do not need event time, use processing-time windows instead.

</details>

<details>
<summary><strong>M4</strong> · "Pick the Memory, FS or RocksDB state backend."</summary>

Outdated. Flink 2.0 removed `MemoryStateBackend` and `FsStateBackend`. Today you pick `HashMapStateBackend` or `EmbeddedRocksDBStateBackend` for working state, and checkpoint storage, such as S3, separately.

</details>

<details>
<summary><strong>M5</strong> · "A Flink checkpoint is a Chandy-Lamport snapshot that saves every in-flight message."</summary>

Aligned checkpoints use asynchronous barrier snapshotting, which on an acyclic job stores only operator state, because alignment ensures no records are in flight across the barrier. Only **unaligned** checkpoints store in-flight buffers, which is closer to classic Chandy-Lamport.

</details>

### 📖 Sources

- Apache Flink, [Stateful Stream Processing](https://nightlies.apache.org/flink/flink-docs-stable/docs/concepts/stateful-stream-processing/), [Timely Stream Processing](https://nightlies.apache.org/flink/flink-docs-stable/docs/concepts/time/) and [Windows](https://nightlies.apache.org/flink/flink-docs-stable/docs/dev/datastream/operators/windows/). Covers keyed state, barriers, alignment and unaligned checkpoints, event time, watermarks and allowed lateness.
- Apache Flink, [Generating Watermarks](https://nightlies.apache.org/flink/flink-docs-stable/docs/dev/datastream/event-time/generating_watermarks/), [State Backends](https://nightlies.apache.org/flink/flink-docs-stable/docs/ops/state/state_backends/), [Checkpoints vs. Savepoints](https://nightlies.apache.org/flink/flink-docs-stable/docs/ops/state/checkpoints_vs_savepoints/) and [Production Readiness Checklist](https://nightlies.apache.org/flink/flink-docs-stable/docs/ops/production_ready/). Covers idle sources, HashMap versus RocksDB, savepoints, operator uids and max parallelism.
- Apache Flink, [Flink Architecture](https://nightlies.apache.org/flink/flink-docs-stable/docs/concepts/flink-architecture/), [Configuration](https://nightlies.apache.org/flink/flink-docs-stable/docs/deployment/config/), [Task Failure Recovery](https://nightlies.apache.org/flink/flink-docs-stable/docs/ops/state/task_failure_recovery/), [High Availability](https://nightlies.apache.org/flink/flink-docs-stable/docs/deployment/ha/overview/) and [Monitoring Back Pressure](https://nightlies.apache.org/flink/flink-docs-stable/docs/ops/monitoring/back_pressure/). Covers slots and their default of 1, region failover, Job Manager leader election and backpressure metrics.
- Apache Flink, [Release notes for Flink 2.0](https://nightlies.apache.org/flink/flink-docs-release-2.0/release-notes/flink-2.0/) and [An Overview of End-to-End Exactly-Once Processing](https://flink.apache.org/2018/02/28/an-overview-of-end-to-end-exactly-once-processing-in-apache-flink-with-apache-kafka-too/). Covers the removed legacy state backends and the two-phase commit sink.
- Paris Carbone et al., [Lightweight Asynchronous Snapshots for Distributed Dataflows](https://arxiv.org/abs/1506.08603). The paper behind Flink's checkpoints, which persist only operator state on acyclic graphs.

## 📚 Related Concepts

- [Kafka](Kafka.md) — the dominant source (and a common sink) for Flink jobs; its topics/partitions shape your dataflow.
- [Redis](Redis.md) — used as a Flink sink in the dashboard example for serving low-latency counts.
- [Elasticsearch](Elasticsearch.md) — a common sink for making windowed results queryable.
- [Zookeeper](Zookeeper.md) — the quorum-based coordinator used to elect the leader Job Manager for high availability.
- [Ad Click Aggregator](../ProblemBreakdowns/AdClickAggregator.md) — a problem breakdown that pairs Flink windowing with an offline true-up for very late data.
- [Real-Time Updates](../Patterns/Real-TimeUpdates.md) — the broader pattern for pushing fresh, streamed results to clients.
