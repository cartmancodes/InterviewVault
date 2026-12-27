# 📨 Kafka

> **Overview**: Apache Kafka is an open-source distributed event streaming platform that can be used either as a message queue or as a stream processing system. It stores messages as ordered, immutable partitions distributed across brokers, using producers to write data to topics and consumers (organized into consumer groups) to read it. Configured with appropriate replication and acknowledgment settings, Kafka delivers high performance, horizontal scalability, and strong durability guarantees for real-time data at scale.

## 📋 Table of Contents
- [🧒 Layman's Explanation](#-laymans-explanation)
- [🎯 A Motivating Example](#-a-motivating-example)
- [🏗️ Basic Terminology and Architecture](#️-basic-terminology-and-architecture)
- [🔬 How Kafka Works](#-how-kafka-works)
- [🎤 When to use Kafka in your interview](#-when-to-use-kafka-in-your-interview)
- [🔎 What you should know about Kafka for System Design Interviews](#-what-you-should-know-about-kafka-for-system-design-interviews)
- [🗝️ Designing Topics and Partition Keys: Real-World Playbook](#️-designing-topics-and-partition-keys-real-world-playbook)
- [📝 Summary](#-summary)
- [🎓 Key Takeaways](#-key-takeaways)
- [📚 Related Concepts](#-related-concepts)

---

## 🧒 Layman's Explanation

Imagine a stadium's live-scoreboard operation. Every time something happens on the pitch, a scorekeeper (the **producer**) writes it on a card and drops it into an inbox tray. Each sport gets its own set of trays (a **topic**), and the cards are split across several trays (**partitions**) so many helpers can work at once. All cards for one game always go into the same tray, so that game's story stays in order. A team of updaters (a **consumer group**) takes one tray each. Each updater remembers the number of the last card they handled (the **offset**), so they can resume where they stopped. Cards are only ever added at the bottom, never erased, so the whole history can be replayed.

```mermaid
flowchart LR
  A["Scorekeeper<br/>(producer)"] --> B["Inbox trays<br/>(partitions of a topic)"]
  B --> C["Updaters, one tray each<br/>(consumer group)"]
  C --> D["Last card number<br/>(offset)"]
  style A fill:#FFE4B5
  style B fill:#e1f5ff
  style C fill:#90EE90
  style D fill:#f3e5f5
```

## 🏗️ Kafka From the Ground Up

Learn about how you can use Kafka to solve a large number of problems in System Design.

Watch the author walk through the problem step-by-step

Watch the author walk through the problem step-by-step

There is a good chance you've heard of Kafka. It's popular. In fact, [according to their website](https://kafka.apache.org/), it's used by 80% of the Fortune 100. If it's good enough to help scale the largest companies in the world, it's probably good enough for your next system design interview.

[Apache Kafka](https://notes.stephenholiday.com/Kafka.pdf) is an open-source distributed event streaming platform that can be used either as a [message queue](https://www.hellointerview.com/learn/system-design/in-a-hurry/key-technologies#queue) or as a [stream processing system](https://www.hellointerview.com/learn/system-design/in-a-hurry/key-technologies#streams--event-sourcing). Kafka excels in delivering high performance, scalability, and durability. It's engineered to handle vast volumes of data in real-time, and when configured properly (with appropriate replication and acknowledgment settings), it can provide strong guarantees against message loss.

In this deep dive, we're going to take a top down approach. Starting with a zoomed out view of Kafka and progressing into more and more detail. If you know the basics, feel free to skip ahead to the more advanced sections.

### 🎯 A Motivating Example

It's the World Cup (my personal favorite competition). And we run a website that provides real-time statistics on the matches. Each time a goal is scored, a player is booked, or a substitution is made, we want to update our website with the latest information.

Events are placed on a queue when they occur. We call the server or process responsible for putting these events on the queue the **producer**. Downstream, we have a server that reads events off the queue and updates the website. We call this the **consumer**.

![A Motivating Example](assets/CLWaXOEkCpQ-.1_4lcnei7bu1c.svg)

Now, imagine the World Cup expanded from just the top 48 teams to a hypothetical 1,000-team tournament, and all the games are now played at the same time. The number of events has increased significantly, and our single server hosting the queue is struggling to keep up. Similarly, our consumer feels like it has its mouth under a firehose and is crashing under the load.

We need to scale the system by adding more servers to distribute our queue. But how do we ensure that the events are still processed in order?

![A Motivating Example](assets/E5McxJQUNE5T.328fn3fie2ghe.svg)

If we were to randomly distribute the events across the servers, we would have a mess on our hands. Goals would be scored before the match even started, and players would be booked for fouls they haven't committed yet.

A logical solution is to distribute the items in the queue based on the game they are associated with. This way, all events for a single game are processed in order because they exist on the same queue. This is one of the fundamental ideas behind Kafka: **messages sent and received through Kafka are distributed across partitions using a partitioning strategy** (Kafka provides sensible defaults, but choosing the right key is critical for ordering guarantees).

![A Motivating Example](assets/pLtrHCXAYajL.2y5vzt2r8z--e.svg)

But what about our consumer, it's still overwhelmed. It is easy enough to add more, but how do we make sure that each event is only processed once? We can group consumers together into what Kafka calls a **consumer group**. With consumer groups, each partition is assigned to exactly one consumer in the group, so under normal operation each event is delivered to a single consumer. (In failure scenarios, Kafka's default at-least-once semantics mean a message could be reprocessed, but it won't be split across consumers.)

![A Motivating Example](assets/Dsy3c_9m61cC.3b7rre514npgr.svg)

Lastly, we've decided that we want to expand our hypothetical World Cup to more sports, like basketball. But we don't want our soccer website to cover basketball events, and we don't want our basketball website to cover soccer events. So we introduce the concept of **topics**. Each event is associated with a topic, and consumers can subscribe to specific topics. Therefore, our consumers who update the soccer website only subscribe to the soccer topic, and our consumers that update the basketball website only subscribe to basketball events.

![A Motivating Example](assets/h1hXEoBYiLJ9.3ateecmbh2ugs.svg)

### 🏗️ Basic Terminology and Architecture

The example is great, but let's define Kafka a bit more concretely by formalizing some of the key terms and concepts introduced above.

A Kafka cluster is made up of multiple **brokers**. These are just individual servers (they can be physical or virtual). Each broker is responsible for storing data and serving clients. The more brokers you have, the more data you can store and the more clients you can serve.

Each broker has a number of **partitions**. Each partition is an ordered, immutable sequence of messages that is continually appended to -- think of like a log file. Partitions are the way Kafka scales as they allow for messages to be consumed in parallel.

A **topic** is just a logical grouping of partitions. Topics are the way you publish and subscribe to data in Kafka. When you publish a message, you publish it to a topic, and when you consume a message, you consume it from a topic. Topics are always multi-producer; that is, a topic can have zero, one, or many producers that write data to it.

> So what is the difference between a topic and a partition? A topic is a logical grouping of messages. A partition is a physical grouping of messages. A topic can have multiple partitions, and each partition can be on a different broker. Topics are just a way to organize your data, while partitions are a way to scale your data.

Last up we have our **producers** and **consumers**. Producers are the ones who write data to topics, and consumers are the ones who read data from topics. While Kafka exposes a simple API for both producers and consumers, the creation and processing of messages is on you, the developer. Kafka doesn't care what the data is, it just stores and serves it.

Importantly, you can use Kafka as either a message queue or a stream. Frankly, the distinction here is minor. In both modes, consumers track their progress using offset commits. The key difference is in the consumption pattern: when used as a message queue, each message is processed by one consumer in a group and then effectively "consumed." When used as a stream, the log is retained and can be replayed, multiple consumer groups can independently read the same data, and consumers can process data continuously as it arrives.

Putting the terminology together, a single topic's partitions are spread across the brokers in the cluster; producers route each message to a partition by hashing its key, and each partition is consumed by exactly one member of a consumer group:

```mermaid
graph TB
    subgraph "Producers"
        P1[Producer]
        P2[Producer]
    end

    subgraph "Kafka Cluster"
        subgraph "Broker 1"
            PA0[("Topic A<br/>Partition 0<br/>append-only log")]
        end
        subgraph "Broker 2"
            PA1[("Topic A<br/>Partition 1<br/>append-only log")]
        end
        subgraph "Broker 3"
            PA2[("Topic A<br/>Partition 2<br/>append-only log")]
        end
    end

    subgraph "Consumer Group"
        C1[Consumer]
        C2[Consumer]
        C3[Consumer]
    end

    P1 -->|"hash(key) % N"| PA0
    P1 --> PA1
    P2 --> PA2
    PA0 --> C1
    PA1 --> C2
    PA2 --> C3

    style PA0 fill:#EAF5FD
    style PA1 fill:#EAF5FD
    style PA2 fill:#EAF5FD
    style C1 fill:#DDF3EC
    style C2 fill:#DDF3EC
    style C3 fill:#DDF3EC
```

## 🔬 How Kafka Works

When an event occurs, the producer formats a message, also referred to as a record, and sends it to a Kafka topic. A message consists of four fields, all technically optional: a value (the payload), a key, a timestamp, and headers. The key is used to determine which partition the message is sent to. The timestamp records when the message was created or ingested (but ordering within a partition is determined by offsets, not timestamps). Headers, like HTTP headers, are key-value pairs that can be used to store metadata about the message.

![How Kafka Works](assets/W89koXdar953.1x_46uh15kjqf.svg)

> While not strictly required, the key is used to determine which partition the message is sent to. If you don't provide a key, Kafka will distribute messages across partitions using a default strategy (modern Kafka clients use a "sticky" partitioner that batches messages to the same partition for efficiency, then rotates). So when designing a large, distributed system like you're likely to be asked about in your interview, you'll want to use keys to ensure that related messages land on the same partition and are processed in order. The choice of that key is important. More on this later.

As a quick example, here is how we might put a message on the topic `my-topic` using the Kafka command line tool `kafka-console-producer`:

```bash
kafka-console-producer --bootstrap-server localhost:9092 --topic my_topic --property "parse.key=true" --property "key.separator=:"
> key1: Hello, Kafka with key!
> key2: Another message with a different key
```

> The --property "parse.key=true" and --property "key.separator=:" flags are used to specify that the key-value pairs are separated by a colon.

We can see what the same would look like using `kafkajs`, a popular Node.js client for Kafka:

```python
from kafka import KafkaProducer

# Initialize the producer
producer = KafkaProducer(
    bootstrap_servers=["localhost:9092"],
    client_id="my-app",
)

# Sending messages to the topic 'my_topic' with keys
producer.send("my_topic", key=b"key1", value=b"Hello, Kafka with key!")
producer.send("my_topic", key=b"key2", value=b"Another message with a different key")

# Block until everything buffered is actually delivered
producer.flush()
```

When a message is published to a Kafka topic, Kafka first determines the appropriate partition for the message. This partition selection is critical because it influences the distribution of data across the cluster. This is a two-step process:

1. **Partition Determination**: Kafka uses a partitioning algorithm that hashes the message key to assign the message to a specific partition. If the message does not have a key, Kafka can either round-robin the message to partitions or follow another partitioning logic defined in the producer configuration. This ensures that messages with the same key always go to the same partition, preserving order at the partition level.
2. **Broker Assignment**: Once the partition is determined, Kafka then identifies which broker holds that particular partition. The mapping of partitions to specific brokers is managed by the Kafka cluster metadata, which is maintained by the Kafka controller (a role within the broker cluster). The producer uses this metadata to send the message directly to the broker that hosts the target partition.

Each partition in Kafka functions essentially as an append-only log file. Messages are sequentially added to the end of this log, which is why Kafka is commonly described as a distributed commit log. This append-only design is central to Kafka’s architecture, providing several important benefits:

1. **Immutability**: Once written, messages in a partition cannot be altered in-place. They are eventually removed through retention policies or log compaction, but they're never modified. This immutability is crucial for Kafka's performance and reliability. It simplifies replication, speeds up recovery processes, and avoids consistency issues common in systems where data can be changed.
2. **Efficiency**: By restricting operations to appending data at the end of the log, Kafka minimizes disk seek times, which are a major bottleneck in many storage systems.
3. **Scalability**: The simplicity of the append-only log mechanism facilitates horizontal scaling. More partitions can be added and distributed across a cluster of brokers to handle increasing loads, and each partition can be replicated across multiple brokers to enhance fault tolerance.

Each message in a Kafka partition is assigned a unique offset, which is a sequential identifier indicating the message’s position in the partition. This offset is used by consumers to track their progress in reading messages from the topic. As consumers read messages, they maintain their current offset and periodically commit this offset back to Kafka. This way, they can resume reading from where they left off in case of failure or restart. Note that Kafka provides at-least-once delivery by default: if a consumer crashes after processing a message but before committing its offset, the message will be reprocessed after restart. Exactly-once semantics are possible but require additional configuration (idempotent producers + transactional APIs).

![How Kafka Works](assets/FuYuJ5FrvcXa.3ttnc4ujcej4-.svg)

Once a message is published to the designated partition, Kafka ensures its durability and availability through a robust replication mechanism. Kafka employs a leader-follower model for replication, which works as follows:

1. **Leader Replica Assignment**: Each partition has a designated leader replica, which resides on a broker. This leader replica handles all write requests and, by default, read requests for the partition (though Kafka 2.4+ supports consumer reads from follower replicas for latency optimization). The assignment of the leader replica is managed centrally by the cluster controller, which ensures that each partition's leader replica is effectively distributed across the cluster to balance the load.
2. **Follower Replication**: Alongside the leader replica, several follower replicas exist for each partition, residing on different brokers. These followers do not handle direct client requests; instead, they passively replicate the data from the leader replica. By replicating the messages received by the leader replica, these followers act as backups, ready to take over should the leader replica fail.
3. **Synchronization and Consistency**: Followers continuously sync with the leader replica to ensure they have the latest set of messages appended to the partition log. This synchronization is crucial for maintaining consistency across the cluster. If the leader replica fails, one of the follower replicas that has been fully synced can be quickly promoted to be the new leader, minimizing downtime and data loss.
4. **Controller's Role in Replication**: The controller within the Kafka cluster manages this replication process. It monitors the health of all brokers and manages the leadership and replication dynamics. When a broker fails, the controller reassigns the leader role to one of the in-sync follower replicas to ensure continued availability of the partition.

Last up, consumers read messages from Kafka topics using a **pull-based model**. Unlike some messaging systems that push data to consumers, Kafka consumers actively poll the broker for new messages at intervals they control. As explained by [Apache Kafka's official documentation](https://kafka.apache.org/documentation.html#design_pull), this pull approach was a deliberate design choice that provides several advantages: it lets consumers control their consumption rate, simplifies failure handling, prevents overwhelming slow consumers, and enables efficient batching.

To round out our earlier example, here is how we might consume messages from the `my-topic` topic using the Kafka command line tool `kafka-console-consumer`:

```bash
kafka-console-consumer --bootstrap-server localhost:9092 --topic my_topic --from-beginning --property print.key=true --property key.separator=": "

# Output
key1: Hello, Kafka with key!
key2: Another message with a different key
```

Similarly, with `kafkajs`, we can consume messages from the `my_topic` topic:

```python
from kafka import KafkaConsumer

# Initialize the consumer and subscribe to 'my_topic'
consumer = KafkaConsumer(
    "my_topic",
    bootstrap_servers=["localhost:9092"],
    client_id="my-app",
    group_id="my-group",
    auto_offset_reset="earliest",
)

# Consuming messages
for message in consumer:
    print({
        "key": message.key.decode() if message.key else None,
        "value": message.value.decode(),
        "partition": message.partition,
    })
```

Tying it all together, we get something like this:

![Output](assets/3waBqlnGSZeb.2m-ttfp_-4a-x.svg)

## 🎤 When to use Kafka in your interview

Kafka can be used as either a message queue or a stream.

The key difference between the two lies in the consumption pattern. When used as a message queue, each message is processed by one consumer in a group and then effectively "consumed" (though Kafka still retains it based on retention policy). When used as a stream, consumers continuously process messages as they arrive in real-time, and the same data can be read by multiple independent consumer groups or replayed from any point in the log.

Consider adding a message queue to your system when:

- You have processing that can be done asynchronously. YouTube is a good example of this. When users upload a video we can make the standard definition video available immediately and then put the video (via link) a Kafka topic to be transcoded when the system has time.
- You need to ensure that messages are processed in order. We could use Kafka for our virtual waiting queue in [Design Ticketmaster](https://www.hellointerview.com/learn/system-design/problem-breakdowns/ticketmaster) which is meant to ensure that users are let into the booking page in the order they arrived.
- You want to decouple the producer and consumer so that they can scale independently. Usually this means that the producer is producing messages faster than the consumer can consume them. This is a common pattern in microservices where you want to ensure that one service can't take down another.

Streams are useful when:

- You require continuous and immediate processing of incoming data, treating it as a real-time flow. See [Design an Ad Click Aggregator](https://www.hellointerview.com/learn/system-design/problem-breakdowns/ad-click-aggregator) for an example where we aggregate click data in real-time.
- Messages need to be processed by multiple consumers simultaneously. In [Design FB Live Comments](https://www.hellointerview.com/learn/system-design/problem-breakdowns/fb-live-comments) we can use Kafka as a pub/sub system to send comments to multiple consumers.

## 🔎 What you should know about Kafka for System Design Interviews

There is a lot to know about Kafka. But we'll focus in on this bits that are most likely to be relevant to your system design interview.

> This deep dive is rather exhaustive, especially as it pertains to the knowledge needed for an interview. Don't feel overwhelmed. If you're a junior or mid-level engineer, you likely won't need to know anything below this point. If you're a senior engineer, you should be familiar with some of the topics we're about to cover. Staff engineers and above would do well to know the majority of the topics below, but by no means is this knowledge required to pass an interview.

### 📈 Scalability

Let's start by understanding the constraints of a single Kafka broker. It's important in your interview to estimate the throughput and number of messages you'll be storing in order to determine whether we need to worry about scaling in the first place.

First, there is no hard limit on the size of a Kafka message as this can be configured via `message.max.bytes`. However, it is recommended to keep messages under 1MB to ensure optimal performance via reduced memory pressure and better network utilization.

> It's a common anti-pattern in system design interviews to store large blobs of data in Kafka. Kafka is not a database, and it's not meant to store large files. It's meant to store small messages that can be processed quickly. For example, when designing YouTube, we need to perform post-processing on videos after uploading to chunk and transcode them. Naively, you might place the videos in Kafka so that the chunk/transcoding worker can pull them off the queue asynchronously and process them. This is not a good idea. Instead, you should store the videos in a distributed file system like S3 and place a message in Kafka with the location of the video in S3. This way, the Kafka message is small and serves as a pointer to the full video in S3.

On good hardware, a single broker can store around 1TB of data and handle as many as 1M messages per second (this is very hand wavy as it depends on message size and hardware specs, but is a useful estimate). If your design does not require more than this, than scaling is likely not a relevant conversation.

In the case that you do need to scale, you have a couple strategies at your disposal:

1. **Horizontal Scaling With More Brokers**: The simplest way to scale Kafka is by adding more brokers to the cluster. This helps distribute the load and offers greater fault tolerance. Each broker can handle a portion of the traffic, increasing the overall capacity of the system. It's really important that when adding brokers you ensure that your topics have sufficient partitions to take advantage of the additional brokers. More partitions allow more parallelism and better load distribution. If you are under partitioned, you won't be able to take advantage of these newly added brokers.
2. **Partitioning Strategy**: This should be the main focus of your scaling strategy in an interview and is the main decision you make when dealing with Kafka clusters (since much of the scaling happens dynamically in managed services nowadays). You need to decide how to partition your data across the brokers. This is done by choosing a key for your messages. The partition is determined by hashing the key using a hash function (murmur2 by default) and taking the modulo with the number of partitions: `partition = hash(key) % num_partitions`. If you choose a bad key, you can end up with hot partitions that are overwhelmed with traffic. Good keys are ones that are evenly distributed across the partition space.

> It's worth noting that outside of an interview, many scaling consideration are made easy via managed Kafka services like Confluent Cloud or AWS MSK. These services handle much of the scaling for you, but you should still understand the underlying concepts.

When working with Kafka, you're usually thinking about scaling topics rather than the entire cluster. This is because different topics can have different requirements. For example, you may have a topic that is very high throughput and needs to be partitioned across many brokers, while another topic is low throughput and can be handled by a single broker. To scale a topic, you can increase the number of partitions, which will allow you to take advantage of more brokers.

**How can we handle hot partitions?**

Interviewers love to ask this question. Consider an [Ad Click Aggregator](https://www.hellointerview.com/learn/system-design/problem-breakdowns/ad-click-aggregator) where Kafka stores a stream of click events from when users click on ads. Naturally, you would start by partitioning by ad id. But when Nike launches their new Lebron James ad, you better believe that partition is going to be overwhelmed with traffic and you'll have a hot partition on your hands.

There are a few strategies to handle hot partitions:

1. **No key (default partitioning)**: If you don't provide a key, Kafka will distribute messages across partitions using its default partitioner (modern clients use a sticky strategy that batches to one partition then rotates, producing roughly even distribution over time). The downside is that you lose the ability to guarantee ordering of related messages. If ordering isn't important to your design, this is a good option.
2. **Random salting**: We can add a random number or timestamp to the ad ID when generating the partition key. This can help in distributing the load more evenly across multiple partitions, though it may complicate aggregation logic later on the consumer side. This is often referred to as "salting" the key.
3. **Use a compound key**: Instead of using just the ad ID, use a combination of ad ID and another attribute, such as geographical region or user ID segments, to form a compound key. This approach helps in distributing traffic more evenly and is particularly useful if you can identify attributes that vary independently of the ad ID.
4. **Back pressure**: Depending on your requirements, one easy solution is to just slow down the producer. If you're using a managed Kafka service, they may have built-in mechanisms to handle this. If you're running your own Kafka cluster, you can implement back pressure by having the producer check the lag on the partition and slow down if it's too high.

![Records per partition when one ad id takes about half the traffic: every record with that key lands on one partition.](../../../content/visuals/sandbox-shard-load-kafka.svg)

### 🛡️ Fault Tolerance and Durability

If you chose Kafka, one reason may have been because of its strong durability guarantees. But how does Kafka ensure that your data is safe and that no messages are lost?

Kafka ensures data durability through its replication mechanism. Each partition is replicated across multiple brokers, with one broker acting as the leader and others as followers. When a producer sends a message, it is written to the leader and then replicated to the followers. This ensures that even if a broker fails, the data remains available. Producer acknowledgments (`acks` setting) play a crucial role here. Setting `acks=all` ensures that the message is acknowledged only when all **in-sync replicas (ISR)** have received it, providing the strongest durability guarantee available.

Depending on how much durability you need, you can configure the replication factor of your topics. The replication factor is the number of replicas that are maintained for each partition. A replication factor of 3 is common, meaning that each partition has 3 total replicas (1 leader + 2 followers). So if one broker fails, the data is still available on the other two and we can promote a follower to be the new leader.

```mermaid
graph TB
    Prod[Producer] -->|"write (acks=all)"| L

    subgraph "Broker 1"
        L[("Partition 0<br/>LEADER")]
    end
    subgraph "Broker 2"
        F1[("Partition 0<br/>Follower (ISR)")]
    end
    subgraph "Broker 3"
        F2[("Partition 0<br/>Follower (ISR)")]
    end

    L -->|replicate| F1
    L -->|replicate| F2
    Cons[Consumer] -->|read| L

    style L fill:#DDF3EC
    style F1 fill:#EAF5FD
    style F2 fill:#EAF5FD
```

**But what happens when a consumer goes down?**

Kafka is usually thought of as always available. You'll often hear people say, "Kafka is always available, sometimes consistent." This means that a question like, "what happens if Kafka goes down?" is not very realistic, and you may even want to gently push back on the interviewer if they ask this.

What is far more relevant and likely is that a consumer goes down. When a consumer fails, Kafka's fault tolerance mechanisms help ensure continuity:

1. **Offset Management**: Remember that partitions are just append-only logs where each message is assigned a unique offset. Consumers commit their offsets to Kafka after they process a message. This is the consumers way of saying, "I've processed this message." When a consumer restarts, it reads its last committed offset from Kafka and resumes processing from there. This ensures no messages are missed, though some may be reprocessed if the consumer crashed before committing its latest offset (at-least-once delivery).
2. **Rebalancing**: When part of a consumer group, if one consumer goes down, Kafka will redistribute the partitions among the remaining consumers so that all partitions are still being processed.

The trade-off you may need to consider in an interview is when to commit offsets. In [Design a Web Crawler](https://www.hellointerview.com/learn/system-design/problem-breakdowns/web-crawler), for example, you want to be careful not to commit the offset until you're sure the raw HTML has been stored in your blob storage. The more work a consumer has to do, the more likely you are to have to redo work if the consumer fails. For this reason, keeping the work of the consumer as small as possible is a good strategy -- as was the case in Web Crawler where we broke the crawler into 2 phases: downloading the HTML and then parsing it.

![Kafka delivery, successful offset commit, and crash replay of record 42.](../../../content/visuals/kafka-offset-replay.svg)

*Committing offset 43 after processing record 42 records the next read position. A crash before that commit can replay 42 and repeat its effect. The optional walkthrough highlights the authored steps; the complete static figure is shown above.*

### ⚠️ Handling Retries and Errors

While Kafka itself handles most of the reliability (as we saw above), our system may fail getting messages into and out of Kafka. We need to handle these scenarios gracefully.

#### Producer Retries

First up, we may fail to get a message to Kafka in the first place. Errors can occur due to network issues, broker unavailability, or transient failures. To handle these scenarios gracefully, Kafka producers support automatic retries. Here's a sneak peek of how you can configure them:

```python
producer = KafkaProducer(
    bootstrap_servers=["localhost:9092"],
    retries=5,                 # Retry up to 5 times
    retry_backoff_ms=100,      # Wait 100ms between retries
    enable_idempotence=True,   # Exactly-once semantics per partition
)
```

> You'll want to ensure that you enable idempotent producer mode to avoid duplicate messages when retries are enabled. This just ensures that messages are only sent once in the case we incorrectly think they weren't sent.

#### Consumer Retries

On the consumer side, we may fail to process a message for any number of reasons. Kafka does not actually support retries for consumers out of the box (but [AWS SQS](https://aws.amazon.com/sqs/) does!) so we need to implement our own retry logic. One common pattern is to set up a custom topic that we can move failed messages to and then have a separate consumer that processes these messages. This way, we can retry messages as many times as we want without affecting the main consumer. If a given message is retried too many times, we can move it to a dead letter queue (DLQ). DLQs are just a place to store failed messages so that we can investigate them later.

![Consumer Retries](assets/Qh5dSTYnB2oX.2xgg-qqe1urx4.svg)

You'll see in our [Web Crawler](https://www.hellointerview.com/learn/system-design/problem-breakdowns/web-crawler) breakdown that we actually opt for SQS instead of Kafka so that we could take advantage of the built-in retry and dead letter queue functionality without having to implement it ourselves.

### ⚡ Performance Optimizations

Especially when using Kafka as an event stream, we need to be mindful of performance so that we can process messages as quickly as possible.

The first thing we can do is batch messages by sending multiple messages in a single `send()` call. Kafka producers naturally batch messages before sending them over the network to reduce overhead. You can also use `sendBatch()` to send messages across multiple topics in one call.

```python
for key, value in [
    (b"key1", b"message1"),
    (b"key2", b"message2"),
    (b"key3", b"message3"),
]:
    producer.send("my_topic", key=key, value=value)

# One batched request per partition, rather than three round trips
producer.flush()
```

Another common way to improve throughput is by compressing messages. This can be done by setting the `compression` option when sending messages. Kafka supports several compression algorithms, including GZIP, Snappy, and LZ4. Essentially, we're just making the messages smaller so that they can be sent faster.

```python
producer = KafkaProducer(
    bootstrap_servers=["localhost:9092"],
    compression_type="gzip",
)

producer.send("my_topic", key=b"key1", value=b"Hello, Kafka!")
producer.flush()
```

Arguably the biggest impact you can have to performance comes back to your choice of partition key. The goal is to maximize parallelism by ensuring that messages are evenly distributed across partitions. In your interview, discussing the partition strategy, as we go into above, should just about always be where you start.

### 🗄️ Retention Policies

Kafka topics have a retention policy that determines how long messages are retained in the log. This is configured via the `retention.ms` and `retention.bytes` settings. The default retention policy is to keep messages for 7 days.

In your interview, you may be asked to design a system that needs to store messages for a longer period of time. In this case, you can configure the retention policy to keep messages for a longer duration. Just be mindful of the impact on storage costs and performance.

## 🗝️ Designing Topics and Partition Keys: Real-World Playbook

Saying "I'll put events on Kafka, partitioned by user ID" is easy. Defending it is the part interviewers probe. A Kafka design is really two decisions made together:

- **Topics** decide *what travels together*: which events share a log, which consumers read them, and how long they are kept.
- **Partition keys** decide *how one topic is split*: which events stay in order and which consumer owns which entity.

This section covers the questions that settle each decision, then applies both to the use cases that come up again and again in system design interviews.

### 📂 Step 1: Draw the Topic Boundaries

A topic is the unit of everything you configure: retention, compaction, replication, durability settings, access control and partition count are all set per topic. Consumers also subscribe per topic. So one rule and four splitting reasons decide the boundaries.

**The rule: events that must be ordered relative to each other go in the same topic.** Ordering never spans topics, or even partitions. If `OrderPaid` and `OrderShipped` live in two topics, a consumer reading both can see the shipment first. One topic per **entity stream** (all of an order's events), with the event type in the payload or a header, is the default.

**Split into separate topics when any of these differ:**

1. **Consumers.** If most consumers only want a slice of the data (impressions vs clicks), a separate topic saves every consumer from reading and discarding traffic it does not need.
2. **Retention or compaction.** Audit logs kept for a year and debug logs kept for a day cannot share a topic. Neither can a compacted "latest state" stream and a full event history.
3. **Throughput or durability.** A firehose of location pings and a trickle of payment events need different partition counts, and payments need `acks=all` with `min.insync.replicas=2` where a lost ping does not matter.
4. **Key.** A topic has one partitioning scheme. When a second consumer needs the same events grouped differently (by map cell instead of by driver), write them to a new topic with the new key. Never change the producer's key to suit one consumer.

**What not to do: a topic per entity *instance*.** A topic per user, per chat room or per tenant looks tidy but every topic adds partitions, metadata and open files on the brokers. Clusters handle thousands of topics, not millions. Entities belong in *keys*. Topics are for *kinds* of data.

**Support topics come in a few standard shapes.** Add them as needed:
- `*.retry` and `*.dlq` for failed messages (see [Handling Retries and Errors](#handling-retries-and-errors)).
- Derived topics for re-keyed or aggregated output.
- Compacted topics that hold the latest value per key.

A naming convention like `<domain>.<stream>` (`orders.events`, `orders.events.dlq`) keeps these discoverable.

### 🔑 Step 2: The Four Questions That Pick the Key

1. **What must happen in order?** Kafka only orders records *within* a partition, so the key defines your **ordering scope**. Find the entity whose events must never be seen out of sequence (an order, an account, a device) and key by it. If nothing needs ordering, you may not need a key at all.
2. **Whose state does the consumer mutate?** Keying by the entity a consumer updates means exactly one consumer owns that entity's state at a time. That lets a consumer keep a local cache, a running balance or a window aggregate without distributed locks. The key is your **consistency boundary**, not just a load-balancing hint.
3. **Is the key well spread?** You want cardinality far above the partition count (millions of users across 64 partitions, not 50 US states) and no single key producing a large share of traffic. A key with skew becomes a hot partition no matter how many brokers you add.
4. **Is it stable and known at send time?** The producer has to have the key in hand when it sends, and the key must not change over the entity's life. Keying by `order_status` or `assigned_driver` moves the same entity between partitions mid-lifecycle and silently breaks ordering.

The tension is almost always between question 1 and question 3: the narrower your ordering scope, the better the spread. So pick the **narrowest key that still protects the invariant you care about**.

```mermaid
flowchart TD
    Start["New stream of events"] --> T1{"Must these events be ordered<br/>with an existing stream?"}
    T1 -->|Yes| Same["Same topic as that stream"]
    T1 -->|No| T2{"Different consumers, retention,<br/>durability or key?"}
    T2 -->|Yes| New["New topic"]
    T2 -->|No| Same
    Same --> Q1{"Do related events<br/>need ordering?"}
    New --> Q1
    Q1 -->|No| NullKey["No key<br/>sticky partitioner, max spread"]
    Q1 -->|Yes| Q2["Key = narrowest entity<br/>that owns the invariant"]
    Q2 --> Q3{"Any single key a large<br/>share of traffic?"}
    Q3 -->|No| Done["Ship it<br/>hash(key) % N"]
    Q3 -->|Yes| Q4{"Can the work for that<br/>key be split?"}
    Q4 -->|"Yes (commutative, e.g. counts)"| Salt["Salt hot keys<br/>key#0..k, merge downstream"]
    Q4 -->|"No (strict order, e.g. order book)"| Dedicate["Dedicated partition<br/>+ faster consumer per hot key"]

    style NullKey fill:#90EE90
    style Done fill:#90EE90
    style Salt fill:#FFE4B5
    style Dedicate fill:#FFE4B5
    style Q3 fill:#FFB6C1
```

Every example below follows the same shape: the workload, then the **topics** (with why each one exists), then the **key** for each topic and why the obvious alternatives fail.

### 🛒 E-commerce Order Lifecycle

**Workload.** `OrderPlaced → PaymentAuthorized → Packed → Shipped → Delivered`, consumed by fulfilment, email and analytics services.

| Topic | Key | Holds | Why it is its own topic |
|---|---|---|---|
| `orders.events` | `order_id` | Every lifecycle event, with the type in a header | One entity stream: all of an order's events must be read in order, so they share a topic |
| `orders.events.retry` / `.dlq` | `order_id` | Events fulfilment failed to process | Failed messages are retried without blocking the main stream |

**Why one topic and not `order-placed`, `order-shipped`, ...?** A topic per event type is the most common mistake here. Fulfilment would subscribe to five topics with no ordering between them and could act on `Shipped` before `PaymentAuthorized` for the same order. Fulfilment, email and analytics each run their **own consumer group** on the single topic, so each reads everything at its own pace and email cannot slow fulfilment down. Seven-day retention is enough: the orders database is the source of truth, and Kafka is the delivery mechanism.

**Key: `order_id`.** The invariant is "a single order's state machine advances in order." Order IDs are high cardinality and every order generates a handful of events, so spread is excellent.

- `customer_id` also preserves per-order ordering, since an order belongs to one customer. But it widens the ordering scope for no benefit, and a B2B customer placing 50,000 orders a day becomes a hot key.
- `order_status` is the classic wrong answer. Every `Shipped` event lands on one partition, and the same order hops partitions as it progresses, so ordering is lost *and* load is skewed.

> Widen to `customer_id` only when there is a genuinely cross-order invariant, such as "a customer may have at most one open return" or per-customer credit limits. And note the retry topic trades away ordering: while order 42's `Packed` event sits in retry, its `Shipped` event can overtake it. If that matters, the consumer must park later events for that order until the retry clears.

### 💳 Payments and Ledgers

**Workload.** Debits and credits applied to account balances, often by a consumer that keeps balances in a local store, plus transfers that move money between two accounts.

| Topic | Key | Holds | Why it is its own topic |
|---|---|---|---|
| `ledger.commands` | `account_id` | `DebitRequested`, `CreditRequested` | Requests that must be applied to one account strictly in order |
| `ledger.entries` | `account_id` | `Debited`, `Credited`, `DebitRejected` | Facts that happened. Read by statements, fraud and reconciliation, and kept much longer than commands |
| `transfers.events` | `transfer_id` | `TransferStarted`, `TransferCompleted`, `TransferFailed` | The saga's own progress, ordered per transfer rather than per account |

**Why split commands from entries?** They have different readers and lifetimes. Only the ledger consumer reads commands, and once applied they are worthless. Entries are the audit trail, read by many teams and retained for months or moved to tiered storage. All three topics run with replication factor 3, `acks=all` and `min.insync.replicas=2` because losing a money event is unacceptable. That setting is per topic, which is another reason not to share a topic with low-value traffic.

**Key for the ledger topics: `account_id`.** Two concurrent withdrawals against one account must be applied serially or you overdraw it. Keying by account means one consumer owns that account and processes its events one at a time, without row locks or distributed coordination.

**The tempting mistake is `transaction_id`.** It spreads perfectly, but two transactions against the same account land on different partitions, get processed by different consumers in parallel, and race on the balance.

**What about a transfer between two accounts?** It touches two keys, so it cannot live on one partition. Model it as a saga:
1. Publish `DebitRequested` keyed by the source account.
2. When that consumer succeeds, it emits `CreditRequested` keyed by the destination account.
3. The saga coordinator tracks each transfer's progress on `transfers.events`, keyed by `transfer_id`.

Each step is ordered within its own account, and each carries the transfer ID as an idempotency key so a replay after a crash cannot debit twice.

**Hot accounts.** A large merchant can receive thousands of credits a second onto one `account_id`. Credits only ever add to the balance, so they can be split. Give the merchant several sub-ledger accounts (`merchant-42:0` .. `merchant-42:7`) that each take a share of credits, and sum them when reporting the balance. Debits must check the balance, so they stay on a single account.

### 🚗 Ride-sharing Location Pings

**Workload.** Every active driver sends a GPS ping every few seconds, hundreds of thousands of pings per second at peak. The location service needs each driver's latest position, and the matching service needs "which drivers are near this rider?"

```mermaid
flowchart LR
    App["Driver app"] -->|"key driver_id"| Raw[("driver.locations<br/>retention 1h")]
    Raw --> Rekey["Stream processor<br/>re-key by geohash"]
    Rekey -->|"key geohash"| Cell[("driver.locations.by-cell<br/>retention 1h")]
    Rekey -->|"key driver_id"| Latest[("driver.latest-location<br/>compacted")]
    Cell --> Match["Matching service"]
    Latest --> Loc["Location service"]

    style Raw fill:#e1f5ff
    style Cell fill:#e1f5ff
    style Latest fill:#e1f5ff
    style Rekey fill:#FFE4B5
```

| Topic | Key | Holds | Why it is its own topic |
|---|---|---|---|
| `driver.locations` | `driver_id` | Raw pings | The firehose. Many partitions, short retention, `acks=1`, because a lost ping is replaced seconds later |
| `driver.locations.by-cell` | geohash | The same pings, re-keyed | Matching needs pings grouped by map cell, a different key, so it needs a different topic |
| `driver.latest-location` | `driver_id` | Latest position per driver | Compacted, so it holds one record per driver. A restarting service rebuilds its state from it in seconds instead of replaying the firehose |

**Why short retention?** A location from an hour ago is useless, and at this volume a seven-day default would store terabytes of noise. Retention follows how long the data stays *useful*, not a default.

**Key for the raw topic: `driver_id`.** Each driver's pings must stay in order so the latest position wins and speed or ETA calculations do not jump backwards. Drivers are numerous and each sends at roughly the same rate, so the distribution is naturally even.

- `city_id` is the hot-partition trap. New York produces orders of magnitude more pings than a small town, and your parallelism is capped at the number of cities.
- `ride_id` does not exist while a driver is idle, so it fails the "known at send time" test.

**Re-keying is a pattern, not a hack.** A stream processor reads the `driver_id`-keyed topic and writes a second topic keyed by geohash. Kafka Streams calls this a repartition topic, and [Flink](Flink.md) does the same with `keyBy`. One event, two topics, each keyed for its own consumer.

### 💬 Chat and Messaging

**Workload.** Messages in one-to-one chats and group channels, consumed by persistence and delivery services, plus read receipts and typing indicators.

| Topic | Key | Holds | Why it is its own topic |
|---|---|---|---|
| `chat.messages` | `conversation_id` | Sent messages, edits, deletes | Durable, ordered per conversation, read by persistence and delivery |
| `chat.receipts` | `conversation_id` | Delivered and read receipts | Several times the volume of messages but low value. Shorter retention and `acks=1` |

**Why not a topic per chat room?** Millions of conversations would mean millions of topics, far beyond what a cluster can hold. Conversations are entities, so they go in the key. **Why split receipts out?** Every message generates a receipt per recipient. Mixing them in would make the persistence consumer wade through mostly receipts, and they deserve weaker durability. Typing indicators are usually not put on Kafka at all: they are ephemeral, so they travel over the WebSocket or a pub/sub layer like [Redis](Redis.md).

**Key: `conversation_id`.** Everyone in a conversation must see messages in the same order. A conversation is the natural ordering scope, and you never need global order across chats.

**But what about a channel with a million members?** That feels like a hot key, but look at what flows through the topic: *messages sent*, not deliveries. Even a very busy channel produces a few hundred messages a second because humans are typing them, and one partition handles that easily. The million-member fan-out happens downstream in the delivery service. Heat comes from write volume per key, not from how many people eventually read it.

### 📊 Ad Click Aggregation

**Workload.** Ad impressions and clicks aggregated into per-ad counts every minute, as in [Ad Click Aggregator](../ProblemBreakdowns/AdClickAggregator.md).

| Topic | Key | Holds | Why it is its own topic |
|---|---|---|---|
| `ads.impressions` | `ad_id` (salted) | Every ad shown | Often 100x the volume of clicks. Sized and retained separately so it cannot starve click processing |
| `ads.clicks` | `ad_id` (salted) | Every click | Billing data. Higher durability and longer retention so counts can be recomputed during a dispute |
| `ads.click-counts.1m` | `ad_id` | Per-ad, per-minute totals | Derived output for dashboards. Tiny compared with the raw stream |

**Why keep clicks and impressions apart?** Different volume, different value, different readers. Click-through rate needs both, so a stream processor joins the two topics on `ad_id`, which works because both use the same key and the same partition count (*co-partitioning*). **Why keep the raw clicks once you have counts?** Retaining raw clicks for a few days lets you rerun the aggregation from an old offset after a bug, which is exactly the replay that Kafka's log design makes cheap.

**Key: `ad_id`.** Grouping by ad lets one consumer own the running count for each ad. Ordering does not actually matter here: counting is commutative, so `click 1 + click 2` equals `click 2 + click 1`. That is what makes the hot-key fix cheap.

**Salt only the hot keys.** When a viral ad launches, append a bucket number for that ad only, spreading it across *k* partitions, and let the aggregator sum the *k* partial counts:

```python
import random

HOT_ADS = {"nike-lebron-launch"}  # refreshed from a traffic-monitoring job
SALT_BUCKETS = 8

def click_key(ad_id: str) -> bytes:
    if ad_id in HOT_ADS:
        # nike-lebron-launch#0 .. #7 hash to different partitions
        return f"{ad_id}#{random.randrange(SALT_BUCKETS)}".encode()
    return ad_id.encode()

producer.send("ads.clicks", key=click_key("nike-lebron-launch"), value=b"{...}")
```

Salting everything doubles the merge work for the 99% of ads that were never hot, so salt selectively. This only works because the operation is splittable. Compare the exchange example next.

### 📈 Stock Exchange Order Book

**Workload.** Buy and sell orders fed to a matching engine, which publishes trades and market data.

| Topic | Key | Holds | Why it is its own topic |
|---|---|---|---|
| `orders.inbound` | `symbol` | New, amend and cancel requests | The sequenced input to matching. Its partition order *is* price-time priority |
| `trades.executed` | `symbol` | Fills produced by the matching engine | Facts for clearing, settlement and user notifications. Durable and retained long |
| `marketdata.ticks` | `symbol` | Price and order-book updates | Huge fan-out to many readers, short retention. Isolated so slow readers cannot affect trade processing |

**Why separate input from output?** `orders.inbound` holds *requests* that may be rejected. `trades.executed` holds *facts* that downstream systems must never miss. Keeping them apart means settlement never has to filter rejected orders, and the matching engine can be rebuilt by replaying `orders.inbound` from its last snapshot.

**Key: `symbol`.** Price-time priority means orders for a symbol must be matched in exactly the order they arrived. The matching engine holds the order book in memory, so one consumer must own each symbol.

**The hot key here cannot be salted.** NVDA or TSLA may carry a huge share of volume, but splitting a symbol across partitions splits its order book, and two matching engines would each match against half the book, which is simply wrong. When ordering is non-negotiable you **scale the key vertically**. Give the hottest symbols dedicated partitions, so they never share with other symbols, and run their consumers on the fastest hardware.

A custom partitioner pins the hot symbols and hashes the rest over the remaining partitions:

```python
from kafka import KafkaProducer
from kafka.partitioner.default import murmur2

DEDICATED = {b"NVDA": 0, b"TSLA": 1, b"AAPL": 2}

def symbol_partitioner(key_bytes, all_partitions, available_partitions):
    if key_bytes in DEDICATED:
        return all_partitions[DEDICATED[key_bytes]]
    shared = all_partitions[len(DEDICATED):]
    return shared[(murmur2(key_bytes) & 0x7FFFFFFF) % len(shared)]

producer = KafkaProducer(
    bootstrap_servers=["localhost:9092"],
    partitioner=symbol_partitioner,
)
```

> The general rule: if the per-key work is **commutative** (counts, sums, max), salt it. If it is **order-dependent** (state machines, matching, balances), isolate it instead. In practice, the lowest-latency stock exchanges use purpose-built sequencers rather than Kafka, but this design fits brokerages and crypto exchanges, and the reasoning is what interviewers want to hear.

### 🗃️ Change Data Capture (CDC)

**Workload.** Every insert, update and delete in a database streamed to Kafka (for example by Debezium) to feed search indexes, caches or a data lake.

| Topic | Key | Holds | Why it is its own topic |
|---|---|---|---|
| `shop.public.products` | `product_id` | Row changes for the `products` table | Debezium's default is one topic per table, because each table has its own schema and its own readers |
| `shop.public.inventory` | `sku` | Row changes for the `inventory` table | Search indexing needs products. The warehouse system needs inventory. Neither reads the other |
| `orders.events` (via outbox) | `order_id` | Business events written to an `outbox` table | Used when changes across several tables must arrive together and in order |

**Why one topic per table?** Each table has its own schema, so consumers pick only what they need, and compaction works per table. **The catch is that ordering does not span topics.** An order header and its line items, written in one database transaction, arrive on two topics with no guarantee of which comes first. When a consumer needs the whole change, use the **outbox pattern**. In the same transaction, insert one event into an `outbox` table, and stream that table to a single topic per aggregate. The topic then reflects business events, not raw table rows.

**Key: the table's primary key.** Updates to one row must apply in commit order, or a stale `UPDATE` overwrites a newer one in [Elasticsearch](Elasticsearch.md). Debezium keys by primary key by default for exactly this reason.

**Bonus: log compaction.** With `cleanup.policy=compact`, Kafka keeps only the latest record per key, so the topic becomes a complete, replayable snapshot of the table. A new consumer can rebuild its index from offset zero without the topic growing forever. Compaction is keyed, which is one more reason the key must be the row identity and not something like `tenant_id`.

### 🏢 Multi-tenant SaaS Events

**Workload.** Events from thousands of customer organisations, such as invoices and tickets, in one platform.

| Topic | Key | Holds | Why it is its own topic |
|---|---|---|---|
| `invoices.events` | `tenant_id:invoice_id` | Invoice events for all tenants | One topic per *kind* of data, shared by every tenant |
| `tickets.events` | `tenant_id:ticket_id` | Ticket events for all tenants | Different consumers and schema from invoices |
| `eu.invoices.events` | `tenant_id:invoice_id` | Invoices for EU-resident tenants | Data-residency rules force this data onto an EU cluster. Compliance, not throughput, draws this boundary |

**Why not a topic per tenant?** It sounds like clean isolation, but thousands of tenants means thousands of topics, most nearly empty, each with its own partitions to manage. Every consumer would also have to subscribe to a constantly changing list. Use a topic per data kind and put the tenant in the key and a header. Give a separate topic only to tenants who need different *configuration*, such as residency, retention or a dedicated SLA.

**The key trap: `tenant_id` alone.** It is attractive because consumers can keep per-tenant state, but tenant sizes follow a power law. One enterprise customer can be bigger than your next thousand combined, and that whale pins one partition.

**Key: a compound key, `tenant_id:entity_id`** (for example `acme:invoice-881`). Ask what really needs ordering: almost always it is a single document, ticket or invoice, not the entire tenant. The compound key keeps per-entity order, spreads the whale's traffic, and still lets consumers find the tenant by parsing the key.

### 📦 Inventory During a Flash Sale

**Workload.** Reservation requests decrementing stock for a product, where overselling is unacceptable. Checkout needs to hear back about each reservation.

| Topic | Key | Holds | Why it is its own topic |
|---|---|---|---|
| `inventory.reservations` | `sku`, or `sku:bucket` when hot | Reserve and release requests | Requests grouped by the stock counter they decrement |
| `inventory.reservation-results` | `order_id` | `Reserved` or `SoldOut`, per request | Checkout consumes results by order, a different key, so results need their own topic |

**Why a separate results topic?** The two topics are keyed for different owners. The inventory consumer owns SKUs. The checkout consumer owns orders. Writing results back onto the requests topic would key them by SKU, so checkout would have to read every SKU's traffic to find its own order's result.

**Key: `sku`.** One consumer per SKU serialises decrements, so two buyers can never both take the last unit.

**When one SKU goes hot** (a console launch, concert merch), you cannot salt the requests alone, because two consumers decrementing the same counter would oversell. Instead **split the invariant itself**. Divide 10,000 units into 10 buckets of 1,000, key requests by `sku:bucket`, and let each bucket's consumer sell its own allocation. Each bucket is an independent counter, so splitting is now safe. When a bucket empties, route its traffic to the buckets with stock left. This is the same idea as salting, and it only works once you make the work splittable.

### 🌐 Clickstream Sessionisation

**Workload.** Page views and clicks grouped into sessions ("30 minutes of inactivity ends a session") for analytics.

| Topic | Key | Holds | Why it is its own topic |
|---|---|---|---|
| `clickstream.raw` | `user_id` or device ID | Every page view and click from real users | High volume. Retained a few days so sessions can be recomputed after a logic change |
| `clickstream.bots` | device ID | Traffic flagged as automated | Quarantined so bots cannot heat the main topic's partitions, but still available for fraud analysis |
| `clickstream.sessions` | `user_id` | One record per completed session | Derived output, far smaller. Kept much longer for analytics |

**Why quarantine bots in their own topic?** Bot detection runs at the edge, before events reach Kafka, and the two streams have different readers: analytics wants humans, fraud wants bots. Putting bots in their own topic keeps one scraper's flood off the partitions real users share.

**Key: `user_id`, or an anonymous device ID for logged-out users.** Sessionising requires seeing all of one user's events, in order, in one place. `session_id` sounds right, but sessions are exactly what you are trying to *compute*, so the producer does not have it yet.

### 🪵 Logs and Metrics

**Workload.** Application logs, access logs, audit logs and metrics shipped to a search index or time-series store.

| Topic | Key | Holds | Why it is its own topic |
|---|---|---|---|
| `logs.app` | None | Application and debug logs | Huge and low value. Short retention, `acks=1`, `lz4` compression |
| `logs.access` | None | HTTP access logs | Needed by security tooling and traffic analytics, which do not want debug noise |
| `logs.audit` | None | Who-did-what records for compliance | Must not be lost and must be kept for a long time. `acks=all`, long retention, restricted read access |
| `metrics.raw` | Series ID | Metric samples | A different schema and sink, the time-series database |

**Why split by log type rather than by service?** The real differences are durability, retention and who may read them, and all three are per-topic settings. An audit record and a debug line from the same service need very different treatment. A topic per service would mix them.

**Key: none for logs.** Each line is independent, the sink indexes by timestamp, and nobody cares which order two log lines from different pods arrive in. Sending without a key lets the sticky partitioner build large batches and spread load evenly, which gives the best possible throughput. **Metrics are the exception:** keying by series ID (metric name plus labels) keeps one series' samples together, which lets a downstream aggregator pre-compute rollups per series.

> Do not reach for a key just because a field exists. Keying logs by `host` would make every chatty host a hot spot for no ordering benefit. A key is a cost you pay for ordering, so only pay it when you need it.

### 🧾 Cheat Sheet

| Use case | Main topic | Partition key | Invariant the key protects | Other topics, and why |
|---|---|---|---|---|
| Order lifecycle | `orders.events` | `order_id` | One order's state machine | Retry and DLQ for failures. *Not* a topic per event type |
| Payments / ledger | `ledger.commands` | `account_id` | Serial balance updates | `ledger.entries` for the long-lived audit trail, `transfers.events` for saga state |
| Driver locations | `driver.locations` | `driver_id` | Latest position wins | Re-keyed `by-cell` for matching, compacted `latest-location` for fast restarts |
| Chat | `chat.messages` | `conversation_id` | Same message order for everyone | `chat.receipts` for high-volume, low-value receipts |
| Ad clicks | `ads.clicks` | `ad_id` (salted when hot) | One owner per running count | `ads.impressions` for 100x volume, `click-counts` for derived output |
| Order book | `orders.inbound` | `symbol` | Price-time priority | `trades.executed` for facts, `marketdata.ticks` for fan-out |
| CDC | One per table | Primary key | Row updates in commit order | Outbox topic when changes span tables |
| Multi-tenant SaaS | `<entity>.events` | `tenant_id:entity_id` | Per-entity order | Regional topics only when residency or configuration differs |
| Flash-sale inventory | `inventory.reservations` | `sku` → `sku:bucket` | No overselling | `reservation-results` keyed by `order_id` for checkout |
| Clickstream | `clickstream.raw` | `user_id` / device ID | Complete sessions | `bots` to quarantine skew, `sessions` for derived output |
| Logs / metrics | `logs.<type>` | None (series ID for metrics) | Nothing | Split by durability and retention, not by service |

### ⚠️ Gotchas Interviewers Like to Probe

- **Ordering never crosses topics.** If two event types must be processed in order relative to each other, they belong in one topic with one key. Splitting them for neatness is the most common topic-design mistake.
- **Joins need co-partitioning.** Joining two topics in a stream processor is only straightforward when both use the same key *and* the same partition count, so that matching records sit in partition *i* of each. Plan this when you create the topics.
- **Adding partitions remaps keys.** `hash(key) % N` changes when `N` changes. After you go from 12 to 24 partitions, new events for a key may land on a different partition than its old events, and two consumers could briefly process the same entity out of order. Kafka never moves existing data. Over-provision partitions at creation time (enough for a couple of years of growth) rather than planning to add them later. If you must grow, drain the topic or migrate to a new one.
- **Sizing the partition count.** A practical starting point is `partitions ≥ max(target throughput ÷ per-partition producer throughput, target throughput ÷ per-consumer throughput)`. Since one partition feeds at most one consumer in a group, the partition count is also your ceiling on consumer parallelism.
- **Ordering also needs a well-behaved producer.** A key keeps related records on one partition, but retries can still reorder in-flight batches unless the producer is idempotent (`enable_idempotence=True`, which keeps order with up to five in-flight requests).
- **Null key ≠ empty string.** An empty-string key is a real key, so every such record hashes to the same partition. Make sure "no key" is actually `None`.
- **One key, one consumer bottleneck.** Even perfect hashing cannot split a single key. If your busiest key needs more throughput than one consumer thread provides, adding partitions does not help. You need salting, isolation or a smaller ordering scope.

## 📝 Summary

Congrats! You made it through. Let's recap quickly.

Apache Kafka is an open-source, distributed event streaming platform engineered for high performance, scalability, and durability. It uses producers to send messages to topics, and consumers to read them, with messages being stored in ordered, immutable partitions across multiple brokers (servers). It is highly suited for real-time data processing and asynchronous message queuing in system design.

When it comes to scale, make sure you start by discussing your partitioning strategy and how you'll handle hot partitions. And remember, Kafka is always available, sometimes consistent 😝

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **Partitions are the unit of parallelism and ordering.** A topic is a logical grouping; partitions are the physical, append-only logs. Ordering is only guaranteed *within* a partition, so choosing a good partition key is the single most important decision — it's where your scaling conversation should start.
- **Consumer groups distribute work without double-processing.** Each partition is assigned to exactly one consumer in a group, and consumers track progress via committed offsets so they can resume after a crash or rebalance.
- **Durability comes from replication + acks.** Each partition is replicated (factor of 3 is common: 1 leader + 2 followers), and `acks=all` only acknowledges once all in-sync replicas (ISR) have the message — the strongest guarantee. Kafka is "always available, sometimes consistent."
- **Topics group what must travel together; keys split it.** Events that must be ordered relative to each other share one topic, because ordering never crosses topics. Split topics when consumers, retention, durability or the needed key differ, and keep entities in keys, never one topic per user or tenant.
- **Pick the narrowest key that protects your invariant.** The key is the ordering scope and the consistency boundary: `order_id` for an order's state machine, `account_id` for balances, `conversation_id` for chat, no key for logs. Keys must be high-cardinality, stable, and known at send time — and adding partitions later remaps them.
- **Watch out for hot partitions.** A skewed key (e.g. a viral ad) overwhelms one partition; mitigate with no-key default partitioning, random salting, compound keys, or producer back pressure. Salt only when the per-key work is commutative (counts); for order-dependent work (order books, balances) isolate the hot key on its own partition instead.
- **Kafka delivers at-least-once by default.** A consumer that crashes after processing but before committing will reprocess — keep consumer work small, commit carefully, and reach for idempotent producers + transactions if you need exactly-once.
- **Don't abuse Kafka as a database or blob store.** Keep messages under ~1MB and store large payloads (e.g. videos) in S3 with just a pointer in the message; a single broker handles roughly 1TB and up to ~1M messages/sec before scaling matters.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it. The questions draw on this page and on the official documentation and newsletter posts listed under Sources. The **Spot the Mistake** set uses claims from popular explainers that are wrong, outdated or simplified too far.

### 🧱 Fundamentals: Start From the Log

<details>
<summary><strong>Q1 · Mid</strong> · Explain Kafka in a few sentences, starting from its core data structure.</summary>

Kafka is a distributed **append-only log**. Everything else builds on that log:

- A **topic** is a named log.
- A **partition** is one piece of a topic's log. Splitting the log lets it spread across brokers.
- An **offset** is a record's position in one partition.
- A **consumer group** divides a topic's partitions among its members.
- A **replica** is a copy of a partition on another broker.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is the difference between a topic and a partition?</summary>

A topic is the logical name you produce to and subscribe to. A partition is a physical, ordered log stored on one broker, with copies on other brokers. One topic has many partitions, so it can span brokers and be read in parallel.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · A topic has 4 partitions. Does Kafka keep every message in the topic in order?</summary>

No. Kafka orders records only inside a partition, by offset. Records on different partitions have no defined order. Records that must stay in order need the same key, so they land on the same partition.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · How does a producer choose a partition for a keyed message, and for a message with no key?</summary>

With a key, the Java client's default partitioner hashes the key (murmur2) and takes the result modulo the partition count. The same key always goes to the same partition, as long as the partition count doesn't change. Without a key, modern clients use a **sticky** partitioner. It fills a batch for one partition, then moves to another.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · Why can't you edit a message after Kafka has written it, and why is that useful?</summary>

Partitions are append-only. Records are added at the end, and retention or compaction removes them later. They are never changed in place. This keeps disk writes sequential, makes replication a matter of copying the end of the log, and lets any consumer replay history from an earlier offset.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · What are the parts of a Kafka record?</summary>

A value, an optional key, a timestamp and optional headers. The key decides the partition. Order within a partition comes from the offset, not from the timestamp.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · How is a partition stored on disk, and how does retention delete data?</summary>

A partition is a series of **segment** files. Each segment holds records plus an index from offset to file position. New writes go to the active segment. Time-based (`retention.ms`, 7 days by default) or size-based (`retention.bytes`) retention deletes whole closed segments, not single records.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · When should a topic use log compaction instead of time-based retention?</summary>

Use compaction when the topic represents the **latest state per key**, such as a table snapshot from change data capture. With `cleanup.policy=compact`, Kafka keeps at least the newest record for each key. A record with a null value, called a tombstone, marks its key as deleted. Compaction only works when keys identify something real, such as a row's primary key.

</details>

### 📬 Consumers, Groups and Offsets

<details>
<summary><strong>Q9 · Mid</strong> · How do you make Kafka behave like a queue, and how do you make it behave like pub/sub?</summary>

Choose the group ID:

- **Queue:** put all the consumers in one group. Each message is handled by one member.
- **Pub/sub:** give each consumer or service its own group. Every group gets every message.

One topic can serve both patterns at the same time.

</details>

<details>
<summary><strong>Q10 · Mid</strong> · A topic has 6 partitions. You run 8 consumers in one group. What happens?</summary>

Six consumers each own one partition and two sit idle. Within a consumer group, each partition goes to at most one consumer, so the partition count limits the group's parallelism. The idle consumers take over partitions when active ones fail. If you need more workers than partitions and don't need per-partition order, **share groups** (production-ready since Kafka 4.2) let several consumers read one partition and acknowledge records one by one.

</details>

<details>
<summary><strong>Q11 · Mid</strong> · Does Kafka push messages to consumers, or do consumers pull them? Why?</summary>

Consumers pull. Pulling lets each consumer read at its own pace and fetch large batches. A slow consumer falls behind instead of being flooded. To avoid wasteful polling, Kafka uses **long polling**. The broker holds a fetch request until enough data arrives (`fetch.min.bytes`) or a timeout passes (`fetch.max.wait.ms`).

</details>

<details>
<summary><strong>Q12 · Mid</strong> · What is an offset commit, and where are committed offsets stored?</summary>

A commit records the next offset a group should read from a partition. Kafka stores commits in an internal topic, `__consumer_offsets`. Each group commits separately, so two groups reading the same topic never affect each other's position.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · A consumer writes a record's result to a database, then crashes before committing. What happens, and how should the design handle it?</summary>

After the restart or rebalance, the group resumes from the last committed offset and processes the record again. This is **at-least-once** delivery. Make the database write idempotent so the replay has no extra effect, for example with an upsert on a unique event ID.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · What changes if the consumer commits the offset before processing?</summary>

If the consumer crashes after the commit but before processing finishes, the record is lost, because the group restarts past it. This is **at-most-once** delivery. It suits data where some loss is acceptable, such as sampled metrics, but not orders or payments.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · What triggers a consumer group rebalance, and why do rebalances hurt?</summary>

A rebalance starts when:

- a member joins or leaves,
- a member misses heartbeats for longer than `session.timeout.ms`,
- a member doesn't call `poll()` within `max.poll.interval.ms`, or
- the partition count changes.

Under the classic eager protocol, every member stops consuming until the new assignment is ready, so lag spikes. Some fixes:

- **Cooperative rebalancing** moves only the partitions that change owner.
- **Static membership** (`group.instance.id`) lets a restarted consumer rejoin without triggering a rebalance.
- The newer consumer group protocol (KIP-848), generally available since Kafka 4.0, moves assignment to the broker and avoids stop-the-world pauses.

</details>

<details>
<summary><strong>Q16 · Senior</strong> · What is consumer lag, and what does rising lag on just one partition tell you?</summary>

Lag is the gap between the latest readable offset in a partition and the group's committed offset. If lag rises everywhere, the consumers are too slow overall, so add consumers (up to the partition count) or speed up processing. If lag rises on one partition, the cause is usually a hot key or a stuck consumer. More consumers won't help, because no one else in the group can take over that partition.

</details>

### 🛡️ Replication and Durability

<details>
<summary><strong>Q17 · Mid</strong> · What do the leader and the followers of a partition do?</summary>

The leader handles all writes and, by default, all reads. Followers fetch from the leader and copy its log. If the leader's broker fails, the controller promotes an in-sync follower.

</details>

<details>
<summary><strong>Q18 · Senior</strong> · What is the ISR, and how does a replica leave it?</summary>

The ISR (in-sync replica set) is the leader plus every follower that has caught up. A follower is removed if it hasn't caught up within `replica.lag.time.max.ms`, or if its broker stops heartbeating to the controller within `broker.session.timeout.ms`. It rejoins once it catches up.

</details>

<details>
<summary><strong>Q19 · Senior</strong> · Does <code>acks=all</code> mean every replica has the record?</summary>

No. It means every replica **currently in the ISR** has it. If the followers have dropped out, the ISR is just the leader, and `acks=all` succeeds with one copy. That is why `min.insync.replicas` exists.

</details>

<details>
<summary><strong>Q20 · Senior</strong> · Compare <code>acks=0</code>, <code>acks=1</code> and <code>acks=all</code>.</summary>

- `acks=0`: the producer does not wait for a response. This is the fastest setting, and writes can be lost without any error.
- `acks=1`: the leader has appended the record. It is lost if the leader dies before a follower copies it.
- `acks=all`: every in-sync replica has the record. This is the safest setting and the slowest.

Since Kafka 3.0, producers default to `acks=all` with idempotence enabled.

</details>

<details>
<summary><strong>Q21 · Senior</strong> · Replication factor 3, <code>min.insync.replicas=2</code>, <code>acks=all</code>. Two of the three replica brokers go down. What happens to writes?</summary>

The ISR shrinks to one replica, below the minimum of two. The leader rejects `acks=all` writes with a `NotEnoughReplicas` error instead of accepting them with a single copy. The partition gives up availability to protect durability. With only one broker down, writes continue and no acknowledged write is lost.

</details>

<details>
<summary><strong>Q22 · Senior</strong> · Why can't a consumer read a record the moment the leader writes it?</summary>

Consumers only see records up to the **high watermark**, the highest offset that every in-sync replica has copied. Suppose consumers could read past it and the leader then crashed. The new leader might not have those records and would write different ones at the same offsets. Consumers would have read data that later changed. The high watermark prevents these phantom reads.

</details>

<details>
<summary><strong>Q23 · Staff</strong> · What is unclean leader election, and why is it off by default?</summary>

If every in-sync replica is gone, Kafka can promote an out-of-sync replica (`unclean.leader.election.enable=true`). The partition comes back sooner, but acknowledged writes that replica never received are lost. By default Kafka keeps the partition unavailable until an in-sync replica returns. It chooses consistency over availability.

</details>

<details>
<summary><strong>Q24 · Staff</strong> · Can consumers read from followers? When would you want that?</summary>

Yes, since Kafka 2.4 (KIP-392), but only when you configure it. Brokers need a rack-aware `replica.selector.class`, and consumers set `client.rack`. This saves cross-zone network cost and latency when consumers run in a different availability zone from the leader. Without that setup, reads go to the leader.

</details>

### ⚡ Why Kafka Is Fast

<details>
<summary><strong>Q25 · Mid</strong> · When people say Kafka is fast, do they mean low latency or high throughput?</summary>

Mostly throughput: moving a lot of data every second. Batching, compression and sequential disk access each add a little latency per message in exchange for much higher volume.

</details>

<details>
<summary><strong>Q26 · Senior</strong> · Why is appending to a log fast even though it is on disk?</summary>

Writes always go to the end of a file, so the disk does sequential I/O and avoids seeks. Consumers that keep up also read sequentially, which lets the OS read ahead and buffer writes efficiently. Kafka also skips the per-record index updates a database makes on every write.

</details>

<details>
<summary><strong>Q27 · Senior</strong> · Why does Kafka rely on the OS page cache instead of caching data in the JVM heap?</summary>

The page cache uses spare memory without adding Java garbage-collection pressure, and it stays warm when the broker process restarts. Consumers that are caught up read recent data straight from memory. Kafka also avoids keeping a second copy of the data in its own heap.

</details>

<details>
<summary><strong>Q28 · Senior</strong> · What is zero-copy, and when does Kafka lose it?</summary>

To send log data to a consumer, Kafka calls `sendfile()`. The kernel moves bytes from the page cache to the network socket without copying them into the broker's memory, which saves CPU time and context switches. With TLS enabled, the broker has to encrypt the bytes in user space, so zero-copy no longer applies.

</details>

<details>
<summary><strong>Q29 · Senior</strong> · Which producer settings raise throughput, and what do they cost?</summary>

Raise `linger.ms` and `batch.size` so each request carries more records. Set `compression.type`, for example to `lz4` or `zstd`, so batches take less space on the network and on disk. The cost is a few milliseconds of added latency and some CPU for compression.

</details>

### 🎛️ The Control Plane

<details>
<summary><strong>Q30 · Mid</strong> · What does the Kafka controller do?</summary>

The controller manages cluster metadata: which brokers are alive, where each partition's replicas live and which replica leads. When a broker fails, it elects new leaders for that broker's partitions. It also handles topic creation and configuration changes.

</details>

<details>
<summary><strong>Q31 · Senior</strong> · What replaced ZooKeeper, and how does it work?</summary>

**KRaft.** A small quorum of controller nodes, usually three, stores cluster metadata in an internal log called `__cluster_metadata`. The quorum keeps that log consistent with a Raft-based protocol. One controller is active and the others stand by to take over. Brokers replay the metadata log to learn the state of the cluster. KRaft became production-ready in Kafka 3.3, and Kafka 4.0 (March 2025) removed ZooKeeper entirely.

</details>

<details>
<summary><strong>Q32 · Staff</strong> · Which broker coordinates a consumer group?</summary>

The **group coordinator**. It is the broker that leads the `__consumer_offsets` partition the group ID hashes to. It tracks members, runs rebalances and stores the group's commits. It has nothing to do with which brokers lead the partitions the group reads.

</details>

### 🧩 Interview Scenarios

<details>
<summary><strong>Q33 · Senior</strong> · Each order's events must be processed in order. Walk through the topic, key, partitions, producer and consumer.</summary>

- **Topic and key:** one topic, `orders.events`, keyed by `order_id`, so each order's events reach one partition in order.
- **Partitions:** create enough up front for future throughput, because adding partitions later remaps keys.
- **Producer:** replication factor 3, `min.insync.replicas=2`, `acks=all` and an idempotent producer.
- **Consumer:** commit offsets after processing, and make writes idempotent.
- **Failures:** send failed events to a retry topic, then to a dead letter queue.

</details>

<details>
<summary><strong>Q34 · Senior</strong> · Your design puts uploaded videos into Kafka for a transcoding worker. What would an interviewer say?</summary>

Kafka is not a blob store. Keep messages small, since the default maximum is about 1 MB. Store the video in object storage such as S3 and send a message that holds its location. Large payloads would otherwise eat broker memory, disk and replication bandwidth.

</details>

<details>
<summary><strong>Q35 · Senior</strong> · A viral ad sends 60% of clicks to one partition while consumers on other partitions sit idle. What do you do?</summary>

Adding consumers won't help, because a consumer group cannot split one partition. Counting clicks is commutative, so salt the key: add a small random suffix to `ad_id` to spread one ad across several partitions, then sum the partial counts downstream. If the work depended on order, as with balances or an order book, isolate the hot key on its own partition instead.

</details>

<details>
<summary><strong>Q36 · Senior</strong> · When would you choose a database table or SQS instead of Kafka?</summary>

A **database table** works at modest volume when you need per-message handling Kafka doesn't offer. Workers claim rows with `SELECT … FOR UPDATE SKIP LOCKED` in Postgres, and the job can commit in the same transaction as your data. **SQS** gives per-message retries, visibility timeouts and dead letter queues out of the box. Choose **Kafka** for high throughput, ordered partitions, replay and many independent consumer groups on the same data. **Share groups**, production-ready since Kafka 4.2, also give Kafka per-record acknowledgement and delivery-attempt counting for queue-style work, without per-partition order.

</details>

<details>
<summary><strong>Q37 · Staff</strong> · You need exactly-once processing from an input topic to an output topic. How does Kafka provide it, and where does the guarantee stop?</summary>

Use an idempotent producer plus **transactions**. In one transaction the app writes its output records and commits the input offsets (`sendOffsetsToTransaction`). Downstream consumers set `isolation.level=read_committed` so they never see aborted writes. The guarantee covers Kafka only. Writes to an external database or API still need idempotence or an outbox.

</details>

<details>
<summary><strong>Q38 · Staff</strong> · You must grow a keyed topic from 12 to 24 partitions. What breaks, and what do you do?</summary>

`hash(key) % N` changes, so new events for a key can land on a different partition than its older events. While the old records are still being consumed, two consumers can handle the same key out of order. Kafka never moves existing data. Either drain the topic before switching producers over, or create a new topic and migrate to it. You avoid the problem by creating more partitions at the start.

</details>

### 🪤 Spot the Mistake

Each claim below appears in a popular Kafka explainer, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "Kafka splits keys into ranges, so names A–M go to partition 0 and N–Z go to partition 1."</summary>

The default partitioner hashes the key. It doesn't use ranges. A range split needs a custom partitioner, and only then must producers know the partitioning logic. Ranges also skew easily, because names are not spread evenly across the alphabet.

</details>

<details>
<summary><strong>M2</strong> · "<code>acks=all</code> means the write is on every replica."</summary>

It means every **in-sync** replica has the write. If followers drop out of the ISR, `acks=all` can succeed with only the leader's copy. Set `min.insync.replicas=2` to require a second copy.

</details>

<details>
<summary><strong>M3</strong> · "Sequential disk access is faster than random memory access."</summary>

The bare claim goes too far. Kafka's own design doc says only that sequential disk access *can in some cases* be faster than random memory access, and that is a statement about bulk throughput. One random memory access is still far faster than one disk access. The useful point is the gap between linear and random disk I/O: the doc's example array does about 600 MB/sec of linear writes but about 100 kB/sec of random writes. Kafka also serves recent data from the page cache, which is in RAM.

</details>

<details>
<summary><strong>M4</strong> · "Consumers read from the closest replica."</summary>

By default, consumers read from the partition leader. Fetching from followers (KIP-392) works only after you configure a rack-aware replica selector on the brokers and `client.rack` on the consumers.

</details>

<details>
<summary><strong>M5</strong> · "Kafka relies on ZooKeeper to elect partition leaders."</summary>

This is outdated, and it was never quite right. ZooKeeper elected one broker as the controller, and the controller chose partition leaders. Kafka 4.0 removed ZooKeeper. KRaft controllers now store the metadata in a Raft-replicated log and elect the partition leaders.

</details>

<details>
<summary><strong>M6</strong> · "The message key decides how long data is kept."</summary>

Retention is set per topic, by time or by size. The key affects retention only on compacted topics, where Kafka keeps the latest record for each key.

</details>

<details>
<summary><strong>M7</strong> · "Kafka consumers poll every few milliseconds, which wastes network calls."</summary>

Kafka uses long polling. A fetch waits on the broker until data is available or `fetch.max.wait.ms` passes. An idle consumer sends few requests and still receives new data quickly.

</details>

### 📖 Sources

- Hussein Nasser, [Apache Kafka Architecture](https://hnasr.substack.com/p/apache-kafka-architecture). Covers the log-first walkthrough, queue vs pub/sub by group ID, and long polling.
- Vivek Bansal, [What makes Kafka so fast and efficient?](https://vivekbansal.substack.com/p/what-makes-kafka-so-fast-and-efficient). Covers throughput vs latency, sequential I/O and zero-copy.
- Apache Kafka, [Design](https://kafka.apache.org/44/design/design/) and [Upgrade notes](https://kafka.apache.org/44/getting-started/upgrade/). The official account of the page cache, `sendfile()` and why TLS disables it, long polling, the ISR, unclean leader election, compaction, transactions and share groups.
- ByteByteGo, [Why is Kafka so fast? How does it work?](https://blog.bytebytego.com/p/why-is-kafka-so-fast-how-does-it). Covers records, segments, the KRaft control plane and the replication flow.
- System Design Nuggets, [Stop Using Databases for Messaging](https://designgurus.substack.com/p/stop-using-databases-for-messaging). Covers the append-only log vs database writes.
- 2 Minute Streaming: [acks and min.insync.replicas](https://blog.2minutestreaming.com/p/kafka-acks-min-insync-replicas-explained), [the high watermark](https://blog.2minutestreaming.com/p/kafka-high-watermark-offset) and [KRaft](https://blog.2minutestreaming.com/p/kafka-raft-kraft-kip-500).

## 📚 Related Concepts

- [Redis](Redis.md) — an alternative for lightweight queues and pub/sub; contrast its in-memory model with Kafka's durable log.
- [Flink](Flink.md) — a stream-processing engine that commonly consumes from Kafka topics.
- [Consistent Hashing](../../CoreConcepts/ConsistentHashing.md) — the key-hashing intuition behind partition assignment.
- [Sharding](../../CoreConcepts/Sharding.md) — partitioning data across nodes, the same principle Kafka applies to topics.
- [Managing Long Running Tasks](../Patterns/ManagingLongRunningTasks.md) — the async-worker pattern Kafka enables (e.g. YouTube transcoding).
- [Scaling Writes](../Patterns/ScalingWrites.md) — where Kafka fits as a write-buffer and decoupling layer.
- [Ad Click Aggregator](../ProblemBreakdowns/AdClickAggregator.md) — the hot-partition and streaming example referenced throughout this deep dive.
- [Web Crawler](../ProblemBreakdowns/WebCrawler.md) — offset-commit timing and the Kafka-vs-SQS retry trade-off in practice.
