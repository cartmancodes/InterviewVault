# 📱 Design WhatsApp

> **Pattern**: Real-time Updates  
> **Difficulty**: Medium  
> **Author**: Stefan Mai

> **Summary**: WhatsApp is an encrypted messaging service that must deliver messages to available users with low latency (< 500ms) while guaranteeing deliverability to billions of users. The hard parts are keeping a bi-directional WebSocket open per client, guaranteeing delivery even when recipients are offline (a per-user "Inbox" holds undelivered messages up to 30 days), and routing a message when sender and recipients sit on different chat servers. The mature design fans messages out through a pub/sub layer (Kafka / Redis / SNS) so hundreds of chat servers stay decoupled, persists to DynamoDB with a GSI for reverse lookups, offloads media to S3 via presigned URLs, and evolves the Inbox to be per-client so multiple devices stay in sync.

---

## 📋 Table of Contents

- [🎯 Understanding the Problem](#understanding-the-problem)
  - [What is WhatsApp?](#what-is-whatsapp)
  - [Functional Requirements](#functional-requirements)
  - [Non-Functional Requirements](#non-functional-requirements)
- [🧒 Layman's Explanation](#laymans-explanation)
- [🔑 The Set Up](#the-set-up)
  - [Planning the Approach](#planning-the-approach)
  - [Defining Core Entities](#defining-core-entities)
  - [API or System Interface](#api-or-system-interface)
- [🏗️ High-Level Design](#high-level-design)
  - [1. Group Chats with Multiple Participants](#1-users-should-be-able-to-start-group-chats-with-multiple-participants-limit-100)
  - [2. Send/Receive Messages](#2-users-should-be-able-to-sendreceive-messages)
  - [3. Offline Message Delivery](#3-users-should-be-able-to-receive-messages-sent-while-they-are-not-online-up-to-30-days)
  - [4. Media Attachments](#4-users-should-be-able-to-sendreceive-media-in-their-messages)
- [🔬 Potential Deep Dives](#potential-deep-dives)
  - [1. Handling Billions of Simultaneous Users](#1-how-can-we-handle-billions-of-simultaneous-users)
  - [2. Multiple Clients Per User](#2-what-do-we-do-to-handle-multiple-clients-for-a-given-user)
- [🎓 What is Expected at Each Level](#what-is-expected-at-each-level)
- [🔄 Complete Message Flow Diagram](#complete-message-flow-diagram)
- [📝 Summary](#summary)
- [📚 Related Concepts](#related-concepts)
- [References](#references)

---

## 🎯 Understanding the Problem

### What is WhatsApp?

WhatsApp is a messaging service that allows users to send and receive encrypted messages and calls from their phones and computers. WhatsApp was famously originally built on Erlang (no longer!) and renowned for handling high scale with limited engineering and infrastructure outlay.

### Functional Requirements

Apps like WhatsApp and Messenger have tons of features, but your interviewer doesn't want you to cover them all. The most obvious capabilities are almost definitely in-scope but it's good to ask your interviewer if they want you to move beyond.

#### Core Requirements

1. **Users should be able to start group chats with multiple participants** (limit 100)
2. **Users should be able to send/receive messages**
3. **Users should be able to receive messages sent while they are not online** (up to 30 days)
4. **Users should be able to send/receive media in their messages**

> 💡 **Note**: That third requirement isn't obvious to everyone (but it's interesting to design), and if I'm your interviewer I'll probably guide you to it.

#### Below the Line (Out of Scope)

1. Audio/Video calling
2. Interactions with businesses
3. Registration and profile management

### Non-Functional Requirements

#### Core Requirements

1. **Messages should be delivered to available users with low latency** (< 500ms)
2. **We should guarantee deliverability of messages** - they should make their way to users
3. **The system should be able to handle billions of users with high throughput** (we'll estimate later)
4. **Messages should be stored on centralized servers no longer than necessary**
5. **The system should be resilient against failures of individual components**

#### Below the Line (Out of Scope)

1. Exhaustive treatment of security concerns
2. Spam and scraping prevention systems

> ⚠️ **Important**: Adding features that are out of scope is a "nice to have". It shows product thinking and gives your interviewer a chance to help you reprioritize based on what they want to see in the interview. If additional features are not coming to you quickly (or you've already burned some time), don't waste your time and move on.

---

## 🧒 Layman's Explanation

Think of the postal service with a mailbox for every device. You hand a letter to the post office, which writes it in its ledger and drops a copy into each recipient's mailbox. If the recipient is home, the letter is handed over at the door and they sign for it. If not, it waits in the mailbox for up to 30 days. **WhatsApp** works the same way: the **chat server** is the post office, each device's **inbox** is its mailbox, a client **ack** is the signature that lets the server remove the letter, and a **pub/sub** channel tells the right post office branch that a letter arrived.

```mermaid
flowchart LR
    A["Sender<br/>(client over WebSocket)"] --> B["Post office<br/>(chat server)"]
    B --> C["Ledger of letters<br/>(message table)"]
    B --> D["Mailbox per device<br/>(inbox table)"]
    B -->|"if recipient is home"| E["Recipient signs<br/>(client ack)"]
    E -->|"remove from mailbox"| D
    style A fill:#FCE5EA
    style B fill:#DDF3EC
    style C fill:#EAF5FD
    style D fill:#FFF6C9
    style E fill:#EDE8FA
```

---

## 🔑 The Set Up

### Planning the Approach

Before moving on to designing the system, it's important to start by taking a moment to plan your strategy for the session.

**Key Insights:**
- 1:1 messages are simply a special case of larger chats (with 2 participants), so we'll solve for the general case
- Start our design by walking through core requirements and solving them as simply as possible
- This will get us started with a system that is probably slow and not scalable, but a good starting point for optimization
- In deep dives we'll address scaling, optimizations, and any additional features/functionality

### Defining Core Entities

In the core entities section, we'll think through the main "nouns" of our system. The intent here is to give us the right language to reason through the problem and set the stage for our API and data model.

> 💡 **Note**: Interviewers aren't evaluating you on what you list for core entities, they're an intermediate step to help you reason through the problem. Getting the entities wrong is a great way to start building on a broken foundation!

Walking through our functional requirements, we need:

- **Users**
- **Chats** (2-100 users)
- **Messages**
- **Clients** (a user might have multiple devices)

```mermaid
erDiagram
    USER ||--o{ CLIENT : "has multiple"
    USER ||--o{ CHAT_PARTICIPANT : "participates in"
    CHAT ||--o{ CHAT_PARTICIPANT : "contains"
    CHAT ||--o{ MESSAGE : "contains"
    MESSAGE ||--o{ ATTACHMENT : "may have"
    CLIENT ||--o{ INBOX : "receives messages in"
    
    USER {
        string userId PK
        string name
        string phoneNumber
        timestamp lastSeen
    }
    
    CLIENT {
        string clientId PK
        string userId FK
        string deviceType
        timestamp lastActive
    }
    
    CHAT {
        string chatId PK
        string name
        timestamp createdAt
        int participantCount
    }
    
    CHAT_PARTICIPANT {
        string chatId PK
        string userId PK
        timestamp joinedAt
        string role
    }
    
    MESSAGE {
        string messageId PK
        string chatId FK
        string senderId FK
        string content
        timestamp sentAt
    }
    
    ATTACHMENT {
        string attachmentId PK
        string messageId FK
        string s3Key
        string fileType
        int fileSize
    }
    
    INBOX {
        string inboxId PK
        string clientId FK
        string messageId FK
        boolean delivered
        timestamp createdAt
    }
```

### API or System Interface

Next, we'll want to think through the API of our system. Unlike a lot of other products where a REST API is probably appropriate, for a chat app, we're going to have high-frequency updates being both sent and received. This is a perfect use case for a **bi-directional socket connection**!

#### Pattern: Real-time Updates

WebSocket connections and real-time messaging demonstrate the broader real-time updates pattern used across many distributed systems. Whether it's chat messages, live dashboards, collaborative editing, or gaming, the same principles apply: persistent connections for low latency, pub/sub for scaling across servers, and careful state management for reliability.

For this interview, we'll just use **WebSockets** although a simple TLS connection would do. The idea will be that users will open the app and connect to the server, opening this socket which will be used to send and receive commands which represent our API.

#### Commands Exchanged

**Client → Server Commands:**

##### Create Chat
```json
// -> createChat
{
    "participants": [],
    "name": ""
} 
// Response
{
    "chatId": ""
}
```

##### Send Message
```json
// -> sendMessage
{
    "chatId": "",
    "message": "",
    "attachments": []
} 
// Response
"SUCCESS" | "FAILURE"
```

##### Create Attachment
```json
// -> createAttachment
{
    "body": ...,
    "hash": ...
} 
// Response
{
    "attachmentId": ""
}
```

##### Modify Chat Participants
```json
// -> modifyChatParticipants
{
    "chatId": "",
    "userId": "",
    "operation": "ADD" | "REMOVE"
} 
// Response
"SUCCESS" | "FAILURE"
```

**Server → Client Commands:**

> 💡 **Important**: The message receipt acknowledgement is a bit non-obvious but crucial to making sure we don't lose messages. By forcing clients to ack, we can know for certain that the message has been delivered all the way to the client.

##### Chat Update
```json
// <- chatUpdate
{
    "chatId": "",
    "participants": [],
    ...
} 
// Client Response
"RECEIVED"
```

##### New Message
```json
// <- newMessage
{
    "chatId": "",
    "userId": "",
    "message": "",
    "attachments": []
} 
// Client Response
"RECEIVED"
```

> 💡 **Note**: Enumerating all of these APIs can take time! In the actual interview, you might shortcut by only writing the command names and not the full API. It's also usually a good idea to summarize the API initially before you build out the high-level design in case things need to change. "I'll come back to this as I learn more" is completely acceptable!

---

## 🏗️ High-Level Design

### Complete System Architecture

```mermaid
graph TB
    subgraph "Client Layer"
        C1[Mobile Client]
        C2[Web Client]
        C3[Desktop Client]
    end
    
    subgraph "Load Balancing"
        LB[L4 Load Balancer<br/>WebSocket Support]
    end
    
    subgraph "Application Layer"
        CS1[Chat Server 1]
        CS2[Chat Server 2]
        CS3[Chat Server 3]
        AS[Attachment Service]
    end
    
    subgraph "Message Queue"
        PS[Pub/Sub System<br/>Kafka/Redis/SNS]
    end
    
    subgraph "Storage Layer"
        DB[(DynamoDB)]
        S3[(S3 Storage<br/>Media Files)]
    end
    
    subgraph "DynamoDB Tables"
        T1[Chat Table]
        T2[ChatParticipant Table]
        T3[Message Table]
        T4[Inbox Table]
        T5[Clients Table]
    end
    
    C1 <-->|WebSocket| LB
    C2 <-->|WebSocket| LB
    C3 <-->|WebSocket| LB
    
    LB <-->|Route| CS1
    LB <-->|Route| CS2
    LB <-->|Route| CS3
    
    CS1 <-->|Pub/Sub| PS
    CS2 <-->|Pub/Sub| PS
    CS3 <-->|Pub/Sub| PS
    
    CS1 <-->|Read/Write| DB
    CS2 <-->|Read/Write| DB
    CS3 <-->|Read/Write| DB
    
    C1 <-->|Upload/Download| AS
    C2 <-->|Upload/Download| AS
    C3 <-->|Upload/Download| AS
    
    AS <-->|Store/Retrieve| S3
    
    DB -.-> T1
    DB -.-> T2
    DB -.-> T3
    DB -.-> T4
    DB -.-> T5
    
    style LB fill:#EAF5FD
    style CS1 fill:#EAF5FD
    style CS2 fill:#EAF5FD
    style CS3 fill:#EAF5FD
    style AS fill:#EAF5FD
    style PS fill:#FFF6C9
    style DB fill:#DDF3EC
    style S3 fill:#DDF3EC
```

### 1) Users should be able to start group chats with multiple participants (limit 100)

For our first requirement, we need a way for a user to create a chat. We'll start with a simple service behind an **L4 load balancer** (to support WebSockets!) which can write Chat metadata to a database.

Let's use **DynamoDB** for fast key/value performance and scalability here, although we have lots of other options.

#### Create a Chat Flow

```mermaid
sequenceDiagram
    participant Client as Client
    participant LB as L4 Load Balancer
    participant CS as Chat Server
    participant DB as DynamoDB
    
    Client->>LB: createChat(participants, name)
    LB->>CS: Forward request
    
    CS->>DB: BEGIN TRANSACTION
    CS->>DB: INSERT Chat(chatId, name, createdAt)
    CS->>DB: INSERT ChatParticipant(chatId, userId1)
    CS->>DB: INSERT ChatParticipant(chatId, userId2)
    CS->>DB: INSERT ChatParticipant(chatId, userId3)
    CS->>DB: COMMIT TRANSACTION
    
    DB-->>CS: Transaction Success
    CS-->>Client: {chatId: "chat_123"}
```

**Steps:**
1. User connects to the service and sends a `createChat` message
2. The service, inside a transaction, creates a Chat record in the database and creates a ChatParticipant record for each user in the chat
3. The service returns the `chatId` to the user

#### Database Schema

**Chat Table:**
- Primary key on the `chatId`
- Used to look up chat details by ID

**ChatParticipant Table:**
- Composite primary key on `chatId` and `participantId`
- Range lookup on `chatId` gives all participants for a given chat
- **Global Secondary Index (GSI)** with `participantId` as partition key and `chatId` as sort key
  - Allows efficient query of all chats for a given user
  - GSI automatically kept in sync with base table by DynamoDB

```mermaid
graph TB
    subgraph "DynamoDB Tables"
        subgraph "Chat Table"
            CT[Primary Key: chatId]
        end
        
        subgraph "ChatParticipant Table"
            CPT[Composite PK: chatId + participantId]
            GSI[GSI: participantId + chatId]
        end
    end
    
    Q1[Query: Get participants<br/>for chatId] --> CPT
    Q2[Query: Get all chats<br/>for userId] --> GSI
    Q3[Query: Get chat details<br/>by chatId] --> CT
    
    style CT fill:#EAF5FD
    style CPT fill:#EAF5FD
    style GSI fill:#FFF6C9
```

---

### 2) Users should be able to send/receive messages

To allow users to send/receive messages, we're going to need to start taking advantage of the WebSocket connection that we established.

> 💡 **Strategy**: To keep things simple while we get off the ground, let's assume we have a single host for our Chat Server. This is obviously a terrible solution for scale (and you might say so to your interviewer to keep them from itching), but it's a good starting point that will allow us to incrementally solve those problems as we go.

> 💡 **Tip**: For infrastructure-style interviews, I highly recommend reasoning about a solution on a single host first. Oftentimes the path to scale is straightforward from there. On the other hand if you solve scale first without thinking about how the actual mechanics of your solution work underneath, you're likely to back yourself into a corner.

#### Implementation Details

When users make WebSocket connections to our Chat Server, we'll want to keep track of their connection with a simple **hash map** which will map a user id to a websocket connection.

```mermaid
graph LR
    subgraph "Chat Server - Single Host"
        HM[HashMap<br/>userId -> WebSocket]
    end
    
    U1[User A<br/>WebSocket] -.->|connected| HM
    U2[User B<br/>WebSocket] -.->|connected| HM
    U3[User C<br/>WebSocket] -.->|connected| HM
    
    style HM fill:#EAF5FD
```

**To send a message:**
1. User sends a `sendMessage` message to the Chat Server
2. The Chat Server looks up all participants in the chat via the ChatParticipant table
3. The Chat Server looks up the websocket connection for each participant in its internal hash table and sends the message via each connection

```mermaid
sequenceDiagram
    participant UA as User A
    participant CS as Chat Server
    participant DB as ChatParticipant Table
    participant UB as User B
    participant UC as User C
    
    UA->>CS: sendMessage(chatId, "Hello!")
    CS->>DB: getParticipants(chatId)
    DB-->>CS: [UserB, UserC]
    
    CS->>CS: Lookup WebSocket for UserB
    CS->>CS: Lookup WebSocket for UserC
    
    CS->>UB: newMessage("Hello!")
    CS->>UC: newMessage("Hello!")
    
    UB-->>CS: ACK
    UC-->>CS: ACK
```

> ⚠️ **Strong Assumptions**: We're assuming all users are online, connected to the same Chat Server, and that we have a websocket connection for each of them. But under those conditions we're moving, so let's keep going.

---

### 3) Users should be able to receive messages sent while they are not online (up to 30 days)

With our next requirement, we're forced to undo some of those assumptions. We're going to need to start storing messages in our database so that we can deliver them to users even when they're offline.

#### Solution: Inbox Pattern

Let's keep an "Inbox" for each user which will contain all undelivered messages. When messages are sent, we'll write them to the inbox of each recipient user. If they're already online, we can go ahead and try to deliver the message immediately. If they're not online, we'll store the message and wait for them to come back later.

```mermaid
graph TB
    subgraph "Storage Layer"
        MT[Message Table<br/>All messages]
        IT[Inbox Table<br/>Undelivered messages<br/>per user]
    end
    
    subgraph "Message Flow"
        S[Sender] -->|1. sendMessage| CS[Chat Server]
        CS -->|2. Write to DB| MT
        CS -->|3. Write inbox entries| IT
        CS -->|4. Try deliver| Online[Online Users]
        IT -->|5. Fetch on connect| Offline[Offline Users]
    end
    
    Online -->|6. ACK| CS
    CS -->|7. Delete from inbox| IT
    
    style MT fill:#EAF5FD
    style IT fill:#FFF6C9
```

#### Send a Message Flow

```mermaid
sequenceDiagram
    participant Sender as Sender
    participant CS as Chat Server
    participant CPT as ChatParticipant Table
    participant MT as Message Table
    participant IT as Inbox Table
    participant R1 as Recipient 1 (Online)
    participant R2 as Recipient 2 (Offline)
    
    Sender->>CS: sendMessage(chatId, "Hello!")
    CS->>CPT: getParticipants(chatId)
    CPT-->>CS: [Recipient1, Recipient2]
    
    CS->>CS: BEGIN TRANSACTION
    CS->>MT: INSERT Message(msgId, chatId, content)
    CS->>IT: INSERT Inbox(recipient1, msgId)
    CS->>IT: INSERT Inbox(recipient2, msgId)
    CS->>CS: COMMIT TRANSACTION
    
    CS-->>Sender: SUCCESS (messageId)
    
    Note over CS,R1: Attempt immediate delivery
    CS->>R1: newMessage("Hello!")
    R1-->>CS: ACK
    CS->>IT: DELETE Inbox(recipient1, msgId)
    
    Note over CS,R2: R2 is offline, stays in Inbox
    CS-xR2: Connection not found
```

**Steps:**
1. User sends a `sendMessage` message to the Chat Server
2. The Chat Server looks up all participants in the chat via the ChatParticipant table
3. The Chat Server creates a transaction which both:
   - (a) writes the message to our Message table, AND
   - (b) creates an entry in our Inbox table for each recipient
4. The Chat Server returns a SUCCESS or FAILURE to the user with the final message id
5. The Chat Server looks up the websocket connection for each participant and attempts to deliver the message to each of them via `newMessage`
6. **(For connected clients)** Upon receipt, the client will send an ack message to the Chat Server to indicate they've received the message. The Chat Server will then delete the message from the Inbox table

#### Handling Offline Clients

For clients who aren't connected, we'll keep the messages in the Inbox table. Once the client connects to our service later:

```mermaid
sequenceDiagram
    participant Client as Client (Reconnects)
    participant CS as Chat Server
    participant IT as Inbox Table
    participant MT as Message Table
    
    Client->>CS: Connect (userId)
    CS->>IT: SELECT * FROM Inbox WHERE userId = ?
    IT-->>CS: [msg1, msg2, msg3]
    
    loop For each message ID
        CS->>MT: SELECT * FROM Message WHERE msgId = ?
        MT-->>CS: Message content
        CS->>Client: newMessage(content)
        Client-->>CS: ACK
        CS->>IT: DELETE FROM Inbox WHERE msgId = ?
    end
    
    Note over Client,CS: Client is now in sync
```

1. Look up the user's Inbox and find any undelivered message IDs
2. For each message ID, look up the message in the Message table
3. Write those messages to the client's connection via the `newMessage` message
4. Upon receipt, the client will send an ack message to the Chat Server to indicate they've received the message
5. The Chat Server will then delete the message from the Inbox table

#### Cleanup

Finally, we'll need to periodically clean up the old messages in the Inbox and messages tables. We can do this with a simple **cron job** which will delete messages older than 30 days.

> ⚠️ **Retention is a requirement, not just housekeeping**: One of our non-functional requirements is that messages are "stored on centralized servers no longer than necessary." The 30-day cleanup cron is what enforces that — without it, the Message and Inbox tables grow unbounded and we hold user data longer than we should.

> ✅ **Progress**: We knocked out some of the durability issues of our initial solution and enabled offline delivery. Our solution still doesn't scale and we've got a lot more work to do, so let's keep moving.

---

### 4) Users should be able to send/receive media in their messages

Our final requirement is that users should be able to send/receive media in their messages.

#### Challenge

Users sending and receiving media is annoying. It's bandwidth- and storage-intensive. While we could potentially do this with our Chat Server and database, it's better to use purpose-built technologies for this.

#### Solutions Evolution

##### ❌ Bad Solution: Keep attachments in DB
- Storing media in the database is inefficient
- Database not optimized for large binary data
- Expensive and slow

##### ⚠️ Good Solution: Send attachments via chat server
- Better than DB storage
- Still puts load on chat server
- Not optimal for scale

##### ✅ Great Solution: Manage attachments separately
- Use a separate HTTP service for attachments
- This is in fact how WhatsApp actually works
- Attachments are uploaded via a separate HTTP service
- Use **S3** or similar object storage
- Chat messages only contain references to attachments
- Decouples media handling from real-time messaging

**Implementation:**
- Client uploads media to S3 via presigned URLs
- S3 returns attachment ID
- Client sends message with attachment ID reference
- Recipients download media from S3 using the attachment ID

```mermaid
sequenceDiagram
    participant Sender as Sender Client
    participant AS as Attachment Service
    participant S3 as S3 Storage
    participant CS as Chat Server
    participant Receiver as Receiver Client
    
    Note over Sender,S3: Upload Phase
    Sender->>AS: requestUploadURL(fileName, fileType)
    AS->>S3: Generate presigned URL
    S3-->>AS: presignedURL
    AS-->>Sender: presignedURL
    
    Sender->>S3: PUT /upload (media file)
    S3-->>Sender: Upload success
    S3-->>AS: Upload notification
    AS-->>Sender: attachmentId
    
    Note over Sender,Receiver: Message Phase
    Sender->>CS: sendMessage(chatId, text, [attachmentId])
    CS->>Receiver: newMessage(text, [attachmentId])
    
    Note over Receiver,S3: Download Phase
    Receiver->>AS: requestDownloadURL(attachmentId)
    AS->>S3: Generate presigned URL
    S3-->>AS: presignedURL
    AS-->>Receiver: presignedURL
    Receiver->>S3: GET /download
    S3-->>Receiver: Media file
```

> ✅ **Result**: We have a system which has real-time delivery of messages, persistence to handle offline use-cases, and attachments.

---

## 🔬 Potential Deep Dives

With the core functional requirements met, it's time to dig into the non-functional requirements via deep dives and solve some of the issues we've earmarked to this point.

> 💡 **Note**: The degree to which a candidate should proactively lead the deep dives is a function of their seniority. All levels should be quick to point out that a single-host solution isn't going to scale. However, in senior and staff+ interviews, the level of agency and ownership expected of the candidate increases.

### 1) How can we handle billions of simultaneous users?

Our single-host system is convenient but unrealistic. Serving billions of users via a single machine isn't possible and it would make deployments and failures a nightmare.

#### Scale Requirements

If we have 1B users, we might expect 200M of them to be connected at any one time. WhatsApp famously served 1-2M users per host, but this will require us to have **hundreds of chat servers**. That's a lot of simultaneous connections!

> 💡 **Tip**: Your interviewer will likely expect back-of-the-envelope calculations here, but you'll get more mileage from your calculations by doing them just-in-time: when you need to figure out a scaling bottleneck.

#### The Routing Problem

Adding more chat servers also introduces some new problems: now the sending and receiving users might be connected to different hosts. If User A is trying to send a message to User B and C, but User B and C are connected to different Chat Servers, we're going to have a problem.

```mermaid
graph TB
    UA[User A] -->|Connected| CS1[Chat Server 1]
    UB[User B] -->|Connected| CS2[Chat Server 2]
    UC[User C] -->|Connected| CS3[Chat Server 3]
    
    UA -.->|Wants to send to| UB
    UA -.->|Wants to send to| UC
    
    CS1 -.->|How to route?| CS2
    CS1 -.->|How to route?| CS3
    
    style CS1 fill:#FCE5EA
    style CS2 fill:#FCE5EA
    style CS3 fill:#FCE5EA
```

**The issue is one of routing**: we're going to need to route messages to the right Chat Servers in order to deliver them.

#### Solutions Evolution

##### ❌ Bad Solution: Naively horizontally scale
- Just adding more servers doesn't solve routing
- No coordination between servers
- Messages won't reach users on different servers

```mermaid
graph LR
    U1[User 1] --> CS1[Chat Server 1]
    U2[User 2] --> CS2[Chat Server 2]
    U3[User 3] --> CS3[Chat Server 3]
    
    CS1 -.-x CS2
    CS2 -.-x CS3
    
    CS1 -.->|No routing mechanism| CS2
    CS2 -.->|No routing mechanism| CS3
    
    style CS1 fill:#FCE5EA
    style CS2 fill:#FCE5EA
    style CS3 fill:#FCE5EA
```

##### ⚠️ Bad Solution: Keep a Kafka topic per user
- Creates massive number of topics
- Kafka not designed for this pattern
- Management overhead too high

```mermaid
graph TB
    subgraph "Kafka - 1 Billion Topics!"
        T1[Topic: User1]
        T2[Topic: User2]
        T3[Topic: User3]
        T4[...]
        T5[Topic: UserN]
    end
    
    CS[Chat Servers]
    
    CS -.->|Unmanageable at scale| T1
    CS -.->|Unmanageable at scale| T2
    CS -.->|Unmanageable at scale| T3
    CS -.->|Unmanageable at scale| T4
    CS -.->|Unmanageable at scale| T5
    
    style T1 fill:#FCE5EA
    style T2 fill:#FCE5EA
    style T3 fill:#FCE5EA
    style T4 fill:#FCE5EA
    style T5 fill:#FCE5EA
    style CS fill:#FCE5EA
```

##### ✅ Good Solution: Consistent Hashing of Chat Servers
- Hash user IDs to specific chat servers
- Servers know which other servers host which users
- Need a coordination service (like ZooKeeper)
- Works but requires complex coordination

```mermaid
graph TB
    subgraph "Coordination Layer"
        ZK[ZooKeeper<br/>Tracks user->server mapping]
    end
    
    subgraph "Hash Ring"
        CS1[Chat Server 1<br/>Hash: 0-33%]
        CS2[Chat Server 2<br/>Hash: 34-66%]
        CS3[Chat Server 3<br/>Hash: 67-100%]
    end
    
    U1[User 1<br/>Hash: 15%] --> CS1
    U2[User 2<br/>Hash: 50%] --> CS2
    U3[User 3<br/>Hash: 85%] --> CS3
    
    CS1 <-->|Query routing| ZK
    CS2 <-->|Query routing| ZK
    CS3 <-->|Query routing| ZK
    
    CS1 <-.->|Route messages| CS2
    CS2 <-.->|Route messages| CS3
    CS3 <-.->|Route messages| CS1
    
    style CS1 fill:#FFF6C9
    style CS2 fill:#FFF6C9
    style CS3 fill:#FFF6C9
    style ZK fill:#EAF5FD
```

##### 🌟 Great Solution: Offload to Pub/Sub
- Use a **message queue system** (Kafka, AWS SNS/SQS, Redis Pub/Sub)
- Each Chat Server subscribes to topics for their connected users
- When a message needs to be sent:
  1. Chat Server publishes to recipient user topics
  2. Chat Servers with those users subscribed receive the message
  3. Chat Servers deliver to their connected clients
- **Benefits**:
  - Decouples message routing from server coordination
  - Scales horizontally
  - Handles server failures gracefully
  - Simple to implement and maintain

```mermaid
graph TB
    subgraph "Chat Servers"
        CS1[Chat Server 1<br/>Subscribed: UserB, UserD]
        CS2[Chat Server 2<br/>Subscribed: UserA, UserE]
        CS3[Chat Server 3<br/>Subscribed: UserC, UserF]
    end
    
    subgraph "Pub/Sub System (Kafka/Redis)"
        T1[Topic: UserA]
        T2[Topic: UserB]
        T3[Topic: UserC]
        T4[Topic: UserD]
        T5[Topic: UserE]
        T6[Topic: UserF]
    end
    
    subgraph "Users"
        UA[User A] -.->|connected| CS2
        UB[User B] -.->|connected| CS1
        UC[User C] -.->|connected| CS3
    end
    
    UA -->|1. Send message to B & C| CS2
    CS2 -->|2. Publish to topics| T2
    CS2 -->|2. Publish to topics| T3
    
    T2 -->|3. Deliver| CS1
    T3 -->|3. Deliver| CS3
    
    CS1 -->|4. Send via WebSocket| UB
    CS3 -->|4. Send via WebSocket| UC
    
    style CS1 fill:#EAF5FD
    style CS2 fill:#EAF5FD
    style CS3 fill:#EAF5FD
    style T1 fill:#FFF6C9
    style T2 fill:#FFF6C9
    style T3 fill:#FFF6C9
    style T4 fill:#FFF6C9
    style T5 fill:#FFF6C9
    style T6 fill:#FFF6C9
```

```mermaid
sequenceDiagram
    participant UA as User A<br/>(CS2)
    participant CS2 as Chat Server 2
    participant PS as Pub/Sub System
    participant CS1 as Chat Server 1
    participant CS3 as Chat Server 3
    participant UB as User B<br/>(CS1)
    participant UC as User C<br/>(CS3)
    
    Note over CS1: Subscribed to UserB topic
    Note over CS3: Subscribed to UserC topic
    
    UA->>CS2: sendMessage("Hello B & C!")
    CS2->>PS: Publish to topic:UserB
    CS2->>PS: Publish to topic:UserC
    
    PS-->>CS1: Message for UserB
    PS-->>CS3: Message for UserC
    
    CS1->>UB: newMessage("Hello B & C!")
    CS3->>UC: newMessage("Hello B & C!")
    
    UB-->>CS1: ACK
    UC-->>CS3: ACK
```

---

### 2) What do we do to handle multiple clients for a given user?

To this point we've assumed a user has a single device, but many users have multiple devices: a phone, a tablet, a desktop or laptop - maybe even a work computer.

#### The Problem

Imagine my phone had received the latest message but my laptop was off. When I wake it up, I want to make sure that all of the latest messages are delivered to my laptop so that it's in sync. We can no longer rely on the user-level "Inbox" table to keep track of delivery!

#### New Requirements

Having multiple clients/devices introduces some new problems:

1. **Client Resolution**: We'll need to add a way for our design to resolve a user to 1 or more clients that may be active at any one time
2. **Client Deactivation**: We need a way to deactivate clients so that we're not unnecessarily storing messages for a client which does not exist any longer
3. **Multi-client Delivery**: We need to update our message delivery system so that it can handle multiple clients

#### Solution

Let's account for this with minimal changes to our design:

**Changes Required:**
- Create a new **Clients table** to keep track of clients by user id
- When we look up participants for a chat, we'll need to look up all of the clients for that user
- Update our **Inbox table to be per-client** rather than per-user
- When we send a message, we'll need to send it to all of the clients for that user
- On the pub/sub side, nothing needs to change. Chat servers will continue to subscribe to a topic with the userId

```mermaid
graph TB
    subgraph "User A's Devices"
        P[Phone<br/>ClientID: A1]
        L[Laptop<br/>ClientID: A2]
        T[Tablet<br/>ClientID: A3]
    end
    
    subgraph "Chat Servers"
        CS1[Chat Server 1]
        CS2[Chat Server 2]
    end
    
    subgraph "Storage"
        CT["Clients Table<br/>userId -> [clientIds]"]
        IT["Inbox Table<br/>clientId -> [messages]"]
    end
    
    P -.->|connected| CS1
    L -.->|connected| CS2
    T -.->|offline| CS2
    
    CS1 -->|lookup clients| CT
    CS2 -->|lookup clients| CT
    
    CS1 -->|write undelivered| IT
    CS2 -->|write undelivered| IT
    
    IT -.->|A1 inbox: empty| P
    IT -.->|A2 inbox: empty| L
    IT -.->|"A3 inbox: [msg1, msg2]"| T
    
    style CT fill:#EAF5FD
    style IT fill:#FFF6C9
```

```mermaid
sequenceDiagram
    participant Sender as Sender
    participant CS as Chat Server
    participant CT as Clients Table
    participant IT as Inbox Table
    participant P as Phone (Online)
    participant L as Laptop (Online)
    participant T as Tablet (Offline)
    
    Sender->>CS: sendMessage(userId: A, "Hello!")
    CS->>CT: getClients(userId: A)
    CT-->>CS: [Phone:A1, Laptop:A2, Tablet:A3]
    
    Note over CS: Write to per-client inbox
    CS->>IT: INSERT Inbox(A1, messageId)
    CS->>IT: INSERT Inbox(A2, messageId)
    CS->>IT: INSERT Inbox(A3, messageId)
    
    Note over CS,P: Deliver to online clients
    CS->>P: newMessage("Hello!")
    P-->>CS: ACK
    CS->>IT: DELETE Inbox(A1, messageId)
    
    CS->>L: newMessage("Hello!")
    L-->>CS: ACK
    CS->>IT: DELETE Inbox(A2, messageId)
    
    Note over T: Offline - stays in inbox
    CS-xT: Not connected
    
    Note over IT: Tablet inbox still has message
```

> 💡 **Best Practice**: We'll probably want to introduce some limits (3 clients per account) to avoid blowing up our storage and throughput. Per-client inboxes multiply every message by the client count, so an unbounded number of devices directly inflates both storage and delivery fan-out.

---

## 🎓 What is Expected at Each Level?

```mermaid
graph LR
    subgraph "Mid-Level E4"
        M1[80% Breadth<br/>20% Depth]
        M2[Functional Design]
        M3[Basic Scaling]
        M4[Interviewer Guided]
    end
    
    subgraph "Senior E5"
        S1[60% Breadth<br/>40% Depth]
        S2[Advanced Concepts]
        S3[Trade-off Analysis]
        S4[Proactive Problem Solving]
    end
    
    subgraph "Staff+ E6"
        ST1[40% Breadth<br/>60% Depth]
        ST2[Deep Expertise]
        ST3[System Optimization]
        ST4[Independent Leadership]
    end
    
    M1 --> S1
    M2 --> S2
    M3 --> S3
    M4 --> S4
    
    S1 --> ST1
    S2 --> ST2
    S3 --> ST3
    S4 --> ST4
    
    style M1 fill:#DDF3EC
    style M2 fill:#DDF3EC
    style M3 fill:#DDF3EC
    style M4 fill:#DDF3EC
    
    style S1 fill:#EAF5FD
    style S2 fill:#EAF5FD
    style S3 fill:#EAF5FD
    style S4 fill:#EAF5FD
    
    style ST1 fill:#FFF6C9
    style ST2 fill:#FFF6C9
    style ST3 fill:#FFF6C9
    style ST4 fill:#FFF6C9
```

### Mid-level

**Breadth vs. Depth:** 
- Focus mostly on breadth (80% vs 20%)
- Craft a high-level design that meets functional requirements
- Many components will be abstractions with surface-level familiarity

**Probing the Basics:**
- Interviewer will probe to confirm you know what each component does
- Example: If you use WebSockets, expect questions about what they do and how they work
- Interviewer is not taking anything for granted

**Driving the Interview:**
- Drive the early stages in particular
- Interviewer doesn't expect you to proactively recognize problems with high precision
- Reasonable for them to drive later stages while probing your design

**The Bar for WhatsApp:**
- Clearly defined API
- High-level design that is functional and meets requirements
- Scaling solution will have rough edges but knowledge of its flaws

---

### Senior

**Depth of Expertise:**
- About 60% breadth and 40% depth
- Should be able to go into technical details in areas with hands-on experience
- Demonstrate deep understanding of key concepts and technologies

**Advanced System Design:**
- Familiar with advanced principles (e.g., consistent hashing)
- Understand mechanics of long-running sockets
- Navigate advanced topics with confidence and clarity

**Articulating Architectural Decisions:**
- Clearly articulate pros and cons of different choices
- Explain how they impact scalability, performance, and maintainability
- Justify decisions and explain trade-offs

**Problem-Solving and Proactivity:**
- Strong problem-solving skills and proactive approach
- Anticipate potential challenges and suggest improvements
- Adept at identifying and addressing bottlenecks
- Optimize performance and ensure system reliability

**The Bar for WhatsApp:**
- Speed through initial high level design
- Spend time discussing scaling and robustness issues in detail
- Discuss pros and cons of different architectural choices
- Focus on how they impact scalability, performance, and maintainability

---

### Staff+

**Emphasis on Depth:**
- About 40% breadth and 60% depth
- Demonstrate experience solving similar problems in the real world
- Know which technologies to use in practice, not just theory
- Draw from past experiences to explain applications
- Breeze through small stuff to get to what's interesting

**High Degree of Proactivity:**
- Exceptional proactivity expected
- Identify and solve issues independently
- Recognize and address core challenges
- Anticipate problems and implement preemptive solutions
- Interviewer should intervene only to focus, not to steer

**Practical Application of Technology:**
- Well-versed in practical application of various technologies
- Show clear understanding of how tools and systems work in real-world scenarios
- Experience should guide the conversation

**Complex Problem-Solving and Decision-Making:**
- Top-notch problem-solving skills
- Tackle complex technical challenges
- Make informed decisions considering scalability, performance, reliability, and maintenance

**Advanced System Design and Scalability:**
- Advanced approach focusing on scalability and reliability
- Especially under high load conditions
- Thorough understanding of distributed systems
- Load balancing, caching strategies, and other advanced concepts

**The Bar for WhatsApp:**
- High expectations regarding depth and quality of solutions
- Go 2 or 3 levels deep discussing failure modes, bottlenecks, and other issues
- Ample discussion around:
  - Fault tolerance
  - Database optimization
  - Regionalization and cell-based architecture
  - And more

---

## References

### Key Concepts Covered

- **Real-time Updates Pattern**
- **WebSocket Connections**
- **Pub/Sub Architecture**
- **Message Queue Systems**
- **Consistent Hashing**
- **DynamoDB & GSI**
- **Load Balancing (L4)**
- **Object Storage (S3)**
- **Offline Message Handling**
- **Multi-device Synchronization**

### Related Patterns

- Real-time Updates Deep Dive
- Distributed Systems Architecture
- Message Queue Patterns
- Database Indexing Strategies

### Additional Resources

- [What Happens When You Make a Move in Lichess](https://www.davidreis.me/2024/what-happens-when-you-make-a-move-in-lichess)
- WhatsApp Engineering Blog
- System Design Patterns Documentation

---

## 🔄 Complete Message Flow Diagram

**1. Accept and persist.** Upload optional attachments, store the message and create the per-client inbox entries before publishing notifications.

```mermaid
flowchart TB
    Start(["User sends message"]) --> A{"Attachments?"}
    A -->|"Yes"| B["Upload to S3 via Attachment Service"]
    B --> C["Get attachmentId"]
    C --> D["Send message with attachmentId"]
    A -->|"No"| D
    D --> E["Chat Server receives message"]
    E --> F["Write Message Table"]
    E --> G["Look up participants in ChatParticipant Table"]
    F --> H["Transaction: write Inbox for each client"]
    G --> H
    H --> I["Publish to each user's Pub/Sub topic"]
    style Start fill:#DDF3EC
    style H fill:#DDF3EC
    style I fill:#EDE8FA
```

**2. Deliver to connected clients.** Repeat this branch on every subscribed chat server (server 1 through server N), for each recipient client. An ACK removes that client's inbox entry, not other clients' pending messages.

```mermaid
flowchart LR
    I["Pub/Sub notification"] --> S["Subscribed Chat Server"]
    S --> O{"Client online?"}
    O -->|"Yes"| W["Deliver via WebSocket"]
    W --> A["Receive client ACK"]
    A --> D["Delete this client's Inbox entry"]
    O -->|"No"| K["Keep in Inbox for reconnect"]
    style I fill:#EDE8FA
    style D fill:#DDF3EC
    style K fill:#FFF6C9
```

**3. Catch up after reconnect.** A retained inbox entry survives the offline period. Delivery completes for that client only after acknowledgment.

```mermaid
flowchart LR
    K["Pending Inbox entries"] --> C["User reconnects"]
    C --> F["Fetch from Inbox"]
    F --> M["Deliver pending messages"]
    M --> A["Receive client ACK"]
    A --> D["Delete acknowledged Inbox entry"]
    D --> End(["Delivered to this client"])
    style K fill:#FFF6C9
    style End fill:#DDF3EC
```

## 📝 Summary

This comprehensive WhatsApp system design covers:

1. ✅ **Core Functionality**: Group chats, messaging, offline delivery, media attachments
2. ✅ **Scalability**: Handling billions of users with pub/sub architecture
3. ✅ **Reliability**: Message persistence, acknowledgments, and guaranteed delivery
4. ✅ **Multi-device Support**: Client management and synchronization
5. ✅ **Performance**: Low latency (< 500ms) message delivery
6. ✅ **Architecture Patterns**: WebSockets, pub/sub, consistent hashing, object storage

The design evolves from a simple single-host solution to a distributed system capable of handling billions of users while maintaining low latency and high reliability.

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: What the Design Stands On

<details>
<summary><strong>Q1 · Mid</strong> · Polling, long polling, server-sent events or WebSockets: which fits a chat app, and why?</summary>

**WebSockets**, because chat traffic flows both ways all the time.

- **Polling** asks "anything new?" on a timer. It is either slow or wasteful, and every check pays for a full HTTP request.
- **Long polling** holds each request open until there is news, which cuts the waste, but every message still costs a new request.
- **Server-sent events** stream from server to client over one connection, but they are one-way, so sends still need separate requests.
- **WebSockets** give one TCP connection that carries frames in both directions, so `sendMessage` and `newMessage` share it.

The cost is that the server must hold millions of open connections.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is the difference between an L4 and an L7 load balancer, and which fits long-lived WebSocket connections?</summary>

An **L4** load balancer routes on transport-layer facts, the source and destination IP addresses and ports, and passes the TCP stream through without reading it. An **L7** load balancer reads the application protocol, such as HTTP paths, headers or cookies, and can route on them. A chat socket is opened once and then stays on its server, so there is nothing for L7 to route on after the handshake. L4 is enough and does less work per connection. Modern L7 balancers can carry WebSockets too, so L7 is not wrong, just not needed.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · How is pub/sub different from a message queue?</summary>

A **message queue** stores each message until one consumer processes it and deletes it, so it spreads work across workers. **Pub/sub** copies each message to every current subscriber of a topic, and the publisher does not know who they are. Chat routing is a pub/sub problem: "whoever holds User B's socket, here is a message for B." The choice also decides durability. A queue keeps messages until they are handled, while a lightweight pub/sub such as Redis Pub/Sub keeps nothing, which is why the Inbox has to be the durable copy.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What does a DynamoDB global secondary index give you, and what does it cost?</summary>

A **GSI** is a second copy of a table's items keyed differently, so you can query by an attribute that is not the table's key. In this design, `ChatParticipant` is keyed by `chatId`, and a GSI keyed by `participantId` answers "all chats for this user." DynamoDB updates the index asynchronously, so GSI reads are only eventually consistent: a user just added to a chat may not see it in their chat list for a moment. Every table write that touches the index also uses index write capacity, and if the index runs short, writes to the base table are throttled.

</details>

### 🎯 Requirements and Estimates

<details>
<summary><strong>Q5 · Mid</strong> · What requirements would you commit to for a WhatsApp-style chat, and what is out of scope?</summary>

Core functional: group chats of 2 to 100 participants, send and receive messages, receive messages sent while offline (up to 30 days), and send and receive media. Non-functional: delivery under 500 ms to available users, guaranteed deliverability, billions of users at high throughput, no longer central storage than necessary, and resilience to single-component failures. Audio and video calls, business interactions, registration and profiles, exhaustive security and spam prevention are below the line. Offline delivery is the requirement many candidates miss, and it drives the Inbox design.

</details>

<details>
<summary><strong>Q6 · Senior</strong> · Do the capacity math for 1B users. How many chat servers do you need?</summary>

Assume about 200M of 1B users are connected at once. WhatsApp reached 1M connections on one server in 2011 and over 2M in 2012, so plan on 1 to 2M per host and you need hundreds of chat servers. The interesting consequence is routing: the sender and recipients will usually be on different hosts. Do these estimates just in time, at the moment you hit the scaling bottleneck, rather than up front.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · How does end-to-end encryption change the design?</summary>

The server stores and relays ciphertext it cannot read, so the Inbox, pub/sub and 30-day retention are unchanged. They move opaque payloads. What changes:

- **1:1 chats:** each device has its own identity key, and the sender encrypts the message once per device, for the recipient's devices and the sender's own other devices. This is why a per-client Inbox fits.
- **Groups:** each sender shares a **Sender Key** with every member device once, then encrypts each message once, and the server fans that single ciphertext out. When a member leaves, everyone discards their Sender Key and starts over.
- **Media:** the device encrypts the file with a random key, uploads the ciphertext to blob storage, and puts the key and a hash in the message.

The cost is that features which read content, such as server-side search, move to the client.

</details>

### 🗄️ Data Model, Core Flow and Delivery

<details>
<summary><strong>Q8 · Mid</strong> · What are the core entities and tables, and how do you query "all chats for a user"?</summary>

Entities are User, Client (a user's device), Chat, ChatParticipant, Message, Attachment and Inbox. In DynamoDB, `Chat` has `chatId` as key, and `ChatParticipant` has a composite key of `chatId` plus `participantId`, so a range query on `chatId` returns every participant. A **GSI** with `participantId` as partition key and `chatId` as sort key answers "all chats for a user", and DynamoDB keeps it in sync with the base table.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Why model 1:1 chats as a special case of group chats?</summary>

A 1:1 chat is just a chat with 2 participants, so one model, one fan-out path and one delivery path serve both and there is nothing special to maintain. The group limit of 100 bounds fan-out per message. The trade-off is that 1:1 inherits the group machinery, which is fine at this scale.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Walk me through sending a message end to end.</summary>

Upload any attachment first and get an `attachmentId`. The client sends `sendMessage` over its WebSocket. The chat server looks up participants, then writes the Message row and an Inbox entry per recipient client (one transaction for small chats), and returns SUCCESS with the message ID only after those writes are durable. It then publishes to each recipient user's pub/sub topic, and the chat servers subscribed to those topics push `newMessage` to connected clients. Each client acks, and that client's Inbox entry is deleted. Offline clients keep their entry until they reconnect.

</details>

<details>
<summary><strong>Q11 · Mid</strong> · A user was offline for three days. What happens when they reconnect?</summary>

On connect, the chat server reads the user's Inbox for undelivered message IDs, loads each message from the Message table, pushes it with `newMessage`, waits for the client ack, then deletes that Inbox entry. When the Inbox is drained the client is in sync. Entries and messages older than 30 days are removed by cleanup.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · Why must clients acknowledge messages?</summary>

The ack is the only proof that a message reached the device, so the server deletes the Inbox entry only after it. If the connection drops before the ack, the entry stays and the message is redelivered on reconnect, which gives **at-least-once** delivery. Because redelivery is possible, clients should treat `messageId` as an idempotency key and ignore a message they already hold, so a retry does not show twice.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · Why does the Inbox hold message IDs while content lives in the Message table, and why is cleanup a requirement?</summary>

Content is stored once in the Message table and each recipient client gets only a small Inbox pointer, so a group message is not copied per recipient. The reconnect loop looks each ID up in the Message table. The "stored no longer than necessary" requirement is enforced by a cron job deleting messages and inbox entries older than 30 days. Without it both tables grow without bound and user data is held too long. DynamoDB TTL is a cheaper alternative, but it deletes expired items only within a few days of expiry, so reads must still skip expired rows.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · Where can a message get lost, and how does the design cover each spot?</summary>

Before the commit, the sender gets FAILURE, not SUCCESS, so it can retry. After the commit, the message and Inbox entries are durable. If delivery to an offline client fails, the entry remains until reconnect. The residual gap is a lost pub/sub notification to a client that is online: the Inbox still holds the entry, but nothing pushes it until the client reconnects or fetches. Close it by re-pushing Inbox entries that stay unacked past a timeout, or by having connected clients periodically sync their Inbox.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · Why not send attachments through the chat server or store them in the database?</summary>

Storing media in the database is slow and expensive, and sending it through the chat server loads a real-time tier with bandwidth and storage work. The better design, and how WhatsApp works, is a separate HTTP upload path backed by object storage such as S3 with presigned URLs. The sender uploads directly to S3 and gets an `attachmentId`, the chat message carries only that reference, and the receiver asks for a presigned download URL. This decouples media from real-time messaging.

</details>

### 🌐 Routing and Presence at Scale

<details>
<summary><strong>Q16 · Mid</strong> · Why does simply adding more chat servers not work?</summary>

Each user holds a socket to one server, so the sender and recipients may sit on different servers with no way to reach each other. A server only knows the connections in its own hash map of `userId` to WebSocket. Adding hosts without a routing mechanism means messages do not reach users connected elsewhere.

</details>

<details>
<summary><strong>Q17 · Senior</strong> · Compare a Kafka topic per user, consistent hashing with ZooKeeper, and pub/sub for routing.</summary>

- **Kafka topic per user:** billions of topics, each with its own partition files and metadata. Kafka is not designed for that.
- **Consistent hashing:** pins each user to a server, and ZooKeeper tracks the mapping so servers can forward messages to each other. It works but needs complex coordination and careful rebalancing.
- **Pub/sub with a channel per user:** each chat server subscribes for the users connected to it, and a sender publishes to the recipient's channel.

Pub/sub wins, but only with a system where a channel is nearly free, such as **Redis Pub/Sub**, whose channels are just lists of subscriber connections. Managed topic services do not fit one topic per user: Amazon SNS defaults to 100,000 standard topics per account.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · Describe the pub/sub routing in detail, including what changes when a user connects or disconnects.</summary>

When User B connects to Chat Server 1, that server subscribes to B's topic. User A, on Chat Server 2, sends to B and C: Server 2 publishes to topics B and C, Server 1 and Server 3 receive them and push over WebSocket, and clients ack. When B disconnects, the server unsubscribes, and later messages stay in B's Inbox. The coordination burden of consistent hashing disappears because the subscription itself is the routing table. The trade-off is that routing is only as reliable as the pub/sub layer, so the Inbox, not pub/sub, remains the source of truth for delivery.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · A chat server holding 1 to 2M connections crashes. What happens to users and messages?</summary>

Clients lose their sockets, reconnect through the L4 load balancer to other servers, and those servers subscribe to their topics. Messages sent during the gap were already written to each client's Inbox before delivery, so nothing is lost, and the reconnect flow drains them. Messages are never stored only on a chat server, which is what makes the tier stateless and resilient. The cost is a reconnect burst across the remaining servers, so keep headroom and have clients reconnect with jittered backoff.

</details>

<details>
<summary><strong>Q20 · Staff</strong> · How would you add online presence and "last seen" without overloading the system?</summary>

Never broadcast every status change to every contact: with billions of users that write and fan-out cost dwarfs messaging. Have the client heartbeat over its existing WebSocket, and let the chat server refresh a presence key with a short TTL (a few heartbeat intervals) in an in-memory store such as Redis, and a missed TTL means offline. Refreshing a key on every heartbeat is millions of small writes a second at this scale, so keep it in the in-memory store only, and write the durable "last seen" timestamp once, on disconnect. Push presence only to users who currently have that chat open, by subscribing when the chat screen opens, and fetch "last seen" lazily on open. Debounce flapping connections and honour the user's privacy setting before revealing anything. The trade-off is that presence is approximate and seconds stale, which users accept.

</details>

<details>
<summary><strong>Q21 · Senior</strong> · Messages can reach the server out of order. How do all clients show a chat in the same order?</summary>

Let the server decide the order, not the senders' phone clocks, which can be wrong. Stamp each message when the server accepts it, using NTP-synced server time or a per-chat sequence number, and have every client sort by that value. All clients then agree, even if messages arrive at a device in a different order. The trade-off is that a message can occasionally appear above one the user sent slightly later. Guaranteeing true send order would need buffering for late messages, which adds the delay chat users mind most.

</details>

### 📱 Multi-Device and Fan-Out

<details>
<summary><strong>Q22 · Senior</strong> · How does the design change to support a user's phone, laptop and tablet?</summary>

The per-user Inbox no longer works, because the laptop may be off while the phone has the message. Add a **Clients table** keyed by user, make the Inbox **per-client**, look up all of a user's clients when sending, and write one Inbox entry per client. The pub/sub side does not change, because chat servers still subscribe by `userId`. Each client then drains its own Inbox independently, so an ack removes only that client's entry.

</details>

<details>
<summary><strong>Q23 · Staff</strong> · What is the cost of per-client inboxes, and how do you control it?</summary>

Every message is multiplied by the client count, so unbounded devices directly inflate storage and delivery fan-out. Limit clients per account (the design uses 3, and real WhatsApp allows a phone plus up to four companion devices) and deactivate dead clients so you are not storing messages for devices that no longer exist. The Clients table also needs a lifecycle for removal.

</details>

<details>
<summary><strong>Q24 · Mid</strong> · Walk me through creating a group chat and the commands the client and server exchange.</summary>

The client sends `createChat` with the participants and a name over its WebSocket. The chat server, inside a transaction, inserts the `Chat` row and one `ChatParticipant` row per user, then returns the `chatId`. Other commands are `sendMessage`, `createAttachment` and `modifyChatParticipants` (ADD or REMOVE). The server pushes `chatUpdate` and `newMessage`, and the client answers each push with `RECEIVED`. DynamoDB is chosen here for fast key/value performance and scalability.

</details>

<details>
<summary><strong>Q25 · Staff</strong> · One message goes to a 100-person group where everyone has 3 devices. What does the write path cost?</summary>

One Message row, up to 300 Inbox entries (100 users times 3 clients, fewer for the sender if you skip it), and 100 pub/sub publishes, one per recipient user topic. That is why chats are capped at 100 and clients at 3. That cannot be one DynamoDB transaction, which is capped at 100 items. Write the Message row first, then the Inbox entries in idempotent batches keyed by (client, message ID), and return SUCCESS only after all of them land, so a retry after a partial failure just rewrites the same entries. Delivery then happens in parallel across the chat servers that hold the subscriptions.

</details>

### 📖 Sources

- MDN, [The WebSocket API](https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API) and [Using server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events). Two-way sockets compared with one-way event streams.
- F5, [What Is Layer 4 Load Balancing?](https://www.f5.com/glossary/layer-4-load-balancing). L4 routing on IP addresses and ports compared with L7 routing on HTTP content.
- AWS, [What is Pub/Sub Messaging?](https://aws.amazon.com/what-is/pub-sub-messaging/), [Global secondary indexes in DynamoDB](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/GSI.html) and [Amazon SNS quotas](https://docs.aws.amazon.com/general/latest/gr/sns.html). Pub/sub against queues, eventually consistent GSI updates and their write capacity, and the 100,000 standard topics per account default.
- WhatsApp, [WhatsApp Encryption Overview](https://www.whatsapp.com/security/WhatsApp-Security-Whitepaper.pdf), and Engineering at Meta, [How WhatsApp enables multi-device capability](https://engineering.fb.com/2021/07/14/security/whatsapp-multi-device/). Per-device keys, client fan-out for 1:1 chats, Sender Keys with server fan-out for groups, encrypted media in a blob store, and the phone plus four companion devices.
- High Scalability, [The WhatsApp Architecture Facebook Bought For $19 Billion](https://highscalability.com/the-whatsapp-architecture-facebook-bought-for-19-billion/). 1M connections per server in 2011, over 2M in 2012, and media uploaded to an HTTP server.

---

## 📚 Related Concepts

- [Networking](../CoreConcepts/Networking.md) — WebSockets vs. plain TLS for the bi-directional chat connection, and why an L4 load balancer is required.
- [Redis](../CoreConcepts/Redis.md) — Redis Pub/Sub as one option for the message-routing fan-out between chat servers.
- [Consistent Hashing](../CoreConcepts/ConsistentHashing.md) — the "good" routing solution that hashes users onto specific chat servers before we offload to pub/sub.
- [Sharding](../CoreConcepts/Sharding.md) — spreading hundreds of chat servers and DynamoDB tables to serve billions of connections.
- [Data Modelling](../CoreConcepts/DataModelling.md) — the Chat / ChatParticipant / Message / Inbox schema and the GSI for reverse chat lookups.
- [Real-Time Updates](../SystemDesign/Patterns/Real-TimeUpdates.md) — the broader pattern behind persistent connections, pub/sub scaling, and message acks.
- [Handling Large Blobs](../SystemDesign/Patterns/HandlingLargeBlobs.md) — offloading media to S3 via presigned URLs instead of the chat protocol.
- [Kafka](../SystemDesign/DeepDives/Kafka.md) — a message-queue option for the pub/sub routing layer at scale.
- [DynamoDB](../SystemDesign/DeepDives/Dynamodb.md) — the key/value store chosen for chat metadata, participants, messages, and inboxes.
- [ZooKeeper](../SystemDesign/DeepDives/Zookeeper.md) — the coordination service used to track user→server mapping in the consistent-hashing approach.
- [WhatsApp (HelloInterview breakdown)](../SystemDesign/ProblemBreakdowns/Whatsapp.md) — the source breakdown this doc expands on.

---

*Document created from: [HelloInterview - Design WhatsApp](https://www.hellointerview.com/learn/system-design/problem-breakdowns/whatsapp)*
