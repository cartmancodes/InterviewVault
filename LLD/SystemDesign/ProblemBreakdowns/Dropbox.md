# ☁️ Dropbox

> **Overview**: Dropbox is a cloud-based file storage service that allows users to store and share files, providing a secure and reliable way to store and access files from anywhere, on any device. This breakdown builds the design up sequentially — upload, download, share, and sync — then dives into the hard parts: supporting 50GB files with resumable chunked uploads, making transfers fast with CDNs and compression, and keeping files secure with encryption and signed URLs.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [Understanding the Problem](#understanding-the-problem)
- [The Set Up](#the-set-up)
- [High-Level Design](#high-level-design)
- [Potential Deep Dives](#potential-deep-dives)
- [What is Expected at Each Level?](#what-is-expected-at-each-level)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

Practice with guided hints and real-time feedback

Watch the author walk through the problem step-by-step

Watch the author walk through the problem step-by-step

## 🧒 Layman's Explanation

Imagine a **magic folder** on every device you own. A file dropped into one appears in all the others. Behind it are two things. The **box of stuff** (the file bytes) sits in a giant warehouse (blob storage), and a **little index card** (the metadata) sits in a filing cabinet (a database). Huge boxes are cut into **labelled chunks** so a broken truck resumes at the last chunk. When a card changes, your other devices get a **tap on the shoulder** (a sync notification). Copies of popular boxes wait in nearby warehouses (a CDN), and pickup keys expire after minutes (signed URLs).

```mermaid
flowchart LR
    A["Your device with magic folder<br/>(client sync agent)"] -->|"labelled chunks"| B["Giant warehouse<br/>(S3 blob storage)"]
    A -->|"index card"| C["Filing cabinet<br/>(metadata database)"]
    B --> D["Nearby warehouses<br/>(CDN)"]
    D -->|"time-limited key"| E["Friend's device<br/>(download with signed URL)"]
    C -->|"tap on the shoulder"| E

    style A fill:#f3e5f5
    style B fill:#e1f5ff
    style C fill:#e1f5ff
    style D fill:#FFE4B5
    style E fill:#f3e5f5
```

## 🎯 Understanding the Problem

### [Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#1-functional-requirements)

**Core Requirements**

1. Users should be able to upload a file from any device
2. Users should be able to download a file from any device
3. Users should be able to share a file with other users and view the files shared with them
4. Users can automatically sync files across devices

**Below the line (out of scope):**

- Users should be able to edit files
- Users should be able to view files without downloading them

> It's worth noting that there are related system design problems around designing Blob Storage itself. This is out of scope for this problem, but you may consider doing some research on your own to understand how Blob Storage works and how it's designed.

### [Non-Functional Requirements](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#2-non-functional-requirements)

**Core Requirements**

1. The system should be highly available (prioritizing availability over consistency).
2. The system should support files as large as 50GB.
3. The system should be secure and reliable. We should be able to recover files if they are lost or corrupted.
4. The system should make upload, download, and sync times as fast as possible (low latency).

**Below the line (out of scope):**

- The system should have a storage limit per user
- The system should support file versioning
- The system should scan files for viruses and malware

Here's how it might look on your whiteboard:

![Non-Functional Requirements](assets/3Im81N1il9IM.3m8h0-561tofp.svg)

> Many candidates struggle with the CAP theorem trade-off for this question. Remember, you prioritize consistency over availability only if every read must receive the most recent write; otherwise, the system will break. For example, with a stock trading app, if a user buys a share of AAPL in Germany and then another user immediately tries to buy a share of AAPL in the US, you need to be sure that the first transaction has been replicated to the US before you can proceed. However, for a file storage system like Dropbox, it's okay if a user in Germany uploads a file and a user in the US can't see it for a few seconds.

## 🏗️ The Set Up

### Planning the Approach

Before you move on to designing the system, it's important to start by taking a moment to plan your strategy. Fortunately, for these [product design](https://www.hellointerview.com/learn/system-design/in-a-hurry/introduction#product-design) style questions, the plan should be straightforward: build your design up sequentially, going one by one through your functional requirements. This will help you stay focused and ensure you don't get lost in the weeds as you go. Once you've satisfied the functional requirements, you'll rely on your non-functional requirements to guide you through the deep dives.

### [Defining the Core Entities](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#core-entities-2-minutes)

I like to start with a broad overview of the primary entities. At this stage, it is not necessary to know every specific column or detail. We will focus on these intricacies later when we have a clearer grasp of the system (during the high-level design). Initially, establishing these key entities will guide our thought process and lay a solid foundation as we progress towards defining the API.

For Dropbox, the primary entities are incredibly straightforward:

1. **File**: This is the raw data that users will be uploading, downloading, and sharing.
2. **FileMetadata**: This is the metadata associated with the file. It will include information like the file's name, size, mime type, and the user who uploaded it.
3. **User**: The user of our system.

In the actual interview, this can be as simple as a short list like this. Just make sure you talk through the entities with your interviewer to ensure you are on the same page.

![Defining the Core Entities](assets/bgyTicWgI34a.3p8-zporhqll0.svg)

> As you move onto the design, your objective is simple: create a system that meets all functional and non-functional requirements. To do this, I recommend you start by satisfying the functional requirements and then layer in the non-functional requirements afterward. This will help you stay focused and ensure you don't get lost in the weeds as you go.

### [API or System Interface](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#api-or-system-interface-5-minutes)

The API is the primary interface that users will interact with. It's important to define the API early on, as it will guide your high-level design. We just need to define an endpoint for each of our functional requirements.

Starting with uploading a file, we might have an endpoint like this:

```
POST /files
Request:
{
  File, 
  FileMetadata
}
```

To download a file, our endpoint can be:

```
GET /files/{fileId} -> File & FileMetadata
```

> Be aware that your APIs may change or evolve as you progress. In this case, our upload and download APIs actually evolve significantly as we weigh the trade-offs of various approaches in our high-level design (more on this later). You can proactively communicate this to your interviewer by saying, "I am going to outline some simple APIs, but may come back and improve them as we delve deeper into the design."

To share a file, we might have an endpoint like this:

```
POST /files/{fileId}/share
Request:
{
  User[] // The users to share the file with
}
```

Lastly, we need a way for clients to query for changes to files on the remote server. This way we know which files need to be synced to the local device.

```
GET /files/changes?since={timestamp} -> ChangeEvent[]
```

Each `ChangeEvent` includes the `fileId`, the type of change (created, updated, deleted), and the updated metadata. By passing a `since` timestamp, the client can efficiently fetch only the changes that have occurred since its last sync.

> With each of these requests, the user information will be passed in the headers (either via session token or JWT). This is a common pattern for APIs and is a good way to ensure that the user is authenticated and authorized to perform the action while preserving security. You should avoid passing user information in the request body, as this can be easily manipulated by the client.

## 🏗️ [High-Level Design](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#high-level-design-10-15-minutes)

### 1) Users should be able to upload a file from any device

The main requirement for a system like Dropbox is to allow users to upload files. When it comes to storing a file, we need to consider two things:

1. Where do we store the file contents (the raw bytes)?
2. Where do we store the file metadata?

For the metadata, we can use a [NoSQL database](https://www.hellointerview.com/learn/system-design/in-a-hurry/key-technologies#nosql-databases) like DynamoDB. [DynamoDB](https://aws.amazon.com/dynamodb/) is a fully managed NoSQL database hosted by AWS. Our metadata is loosely structured, with few relations and the main query pattern being to fetch files by user. This makes DynamoDB a solid choice, but don't get too caught up in making the right choice here in your interview. The reality is a SQL database like PostgreSQL would work just as well for this use case. Learn more about how to choose the right database (and why it may not matter), [here](https://www.hellointerview.com/learn/system-design/in-a-hurry/key-technologies#core-database).

Our schema will be a simple document and can start with something like this:

```
  {
    "id": "123",
    "name": "file.txt",
    "size": 1000,
    "mimeType": "text/plain",
    "uploadedBy": "user1"
  }
```

As for how we store the file itself, we have a few options. Let's take a look at the trade-offs of each.

The simplest approach we can take is to upload files directly to our backend server (we can call it the File Service) and store them there. Our `POST /files` endpoint will accept the file and metadata, and then store the file on the server's local file system while saving the metadata in our database. This is a reasonable approach for a small application, but it won't scale well and is not reliable.

![Users should be able to upload a file from any device](assets/VWg23orD3OHF.0qu-agy6cycsz.svg)

This simple approach has a number of issues. As the number of files grows, we will need to add more and more storage to our server and/or horizontally scale by adding more servers. Second, it's not reliable. If our server goes down, we lose access to all of our files. We need a more reliable solution that can handle server failures and scale with ease. Fortunately, this is a solved problem. We can use [Blob Storage](https://www.hellointerview.com/learn/system-design/in-a-hurry/key-technologies#blob-storage) to solve both of these issues.

A better approach is to store the file in a Blob Storage service like Amazon S3 or Google Cloud Storage. When a user uploads a file to our backend, we can send the file directly to Blob Storage and store the metadata in our database. We can store a (virtually) unlimited number of files in Blob Storage as it will handle the scaling for us. It's also more reliable. If our server goes down, we don't lose access to our files. We can also take advantage of Blob Storage features like lifecycle policies to automatically delete old files and versioning to keep track of file changes if needed (though this is out of scope for this problem).

![Store File in Blob Storage](assets/xfmR1wSErrlD.1blfxy3yellpu.svg)

One challenge with this approach is that it's more complex. We need to integrate with the Blob Storage service and handle the case where the file is uploaded but the metadata is not saved. We also need to handle the case where the metadata is saved but the file is not uploaded. We can solve these issues by using a transactional approach where we only save the metadata if the file is successfully uploaded and vice versa.

Second, this approach (as depicted above) requires that we technically upload a file twice -- once to our backend and once to Blob Storage. This is redundant. We can solve this issue by allowing the user to upload the file directly to the Blob Storage service.

The best approach is to allow the user to upload the file directly to Blob Storage from the client. This is faster and cheaper than uploading the file to our backend first. We can use presigned URLs to generate a URL that the user can use to upload the file directly to the Blob Storage service. Once the file is uploaded, the Blob Storage service will send a notification to our backend so we can save the metadata.

Presigned URLs are URLs that give the user permission to upload a file to a specific location in the Blob Storage service. We can generate a presigned URL and send it to the user when they want to upload a file. So whereas our initial API for upload was a POST to `/files`, it will now be a three step process:

1. Request a pre-signed URL from our backend (which generates the URL using the S3 SDK) and save the file metadata in our database with a status of "uploading."
`POST /files/presigned-url -> PresignedUrl
Request:
{
 FileMetadata
}`
2. Use the presigned URL to upload the file to Blob Storage directly from the client. This is via a PUT request directly to the presigned URL where the file is the body of the request.
3. Once the file is uploaded, the Blob Storage service will send a notification to our backend using [S3 Notifications](https://docs.aws.amazon.com/AmazonS3/latest/userguide/EventNotifications.html). Our backend will then update the file metadata in our database with a status of "uploaded".

![Users should be able to upload a file from any device](assets/Xg32uhoSv_I4.3pgzhz6o0-9hi.svg)

The direct upload approach using presigned URLs is a classic example of handling large file transfers efficiently. This pattern of bypassing application servers for data transfer, using signed URLs for security, and implementing chunked uploads for reliability appears across many distributed systems that handle substantial file uploads and downloads.

The upload design evolves through three stages, each fixing the previous stage's bottleneck:

```mermaid
graph LR
    A["Upload to backend<br/>store on local disk<br/>won't scale, not reliable"] -->|"offload storage"| B["Upload to backend<br/>then to Blob Storage<br/>file uploaded twice"]
    B -->|"skip the backend hop"| C["Presigned URL<br/>client uploads direct to S3<br/>backend saves metadata via S3 notification"]

    style A fill:#FCE5EA
    style B fill:#FFF6C9
    style C fill:#DDF3EC
```

### 2) Users should be able to download a file from any device

The next step is making sure users can download their saved files. Just like with uploads, there are a few different ways to approach this.

The most common solution candidates come up with is to download the file once from Blob Storage to our backend server and then once more from our backend to the client.

Of course, the solution is suboptimal as we end up downloading the file twice, which is both slow and expensive. We can solve this issue by allowing the user to download the file directly from the Blob Storage service, just like we did with the upload.

A better approach is to allow the user to download the file directly from Blob Storage. We can use presigned URLs to generate a URL that the user can use to download the file directly from Blob Storage. Like with uploading, the presigned url will give the user permission to download the file from a specific location in the Blob Storage service for a limited time.

1. Request a presigned download URL from our backend

```
GET /files/{fileId}/presigned-url -> PresignedUrl
```

1. Use the presigned URL to download the file from the Blob Storage service directly to the client.

![Users should be able to download a file from any device](assets/lmgiY0ElrhGl.1tzzkfw--jwen.svg)

While nearly optimal, the main limitation is that this can still be slow for a large, geographically distributed user base. Your Blob Storage is located in a single region, so users far away from that region will have slower download times. We can solve this issue by using a [content delivery network (CDN)](https://www.hellointerview.com/learn/system-design/in-a-hurry/key-technologies#cdn) to cache the file closer to the user.

The best approach is to use a content delivery network (CDN) to cache the file closer to the user. A CDN is a network of servers distributed across the globe that cache files and serve them to users from the server closest to them. This reduces latency and speeds up download times.

When a user requests a file, we can use the CDN to serve the file from the server closest to the user. This is much faster than serving the file from our backend or the Blob Storage service.

For security, just like with our S3 presigned URLs, we can generate a URL that the user can use to download the file from the CDN. This URL will give the user permission to download the file from a specific location in the CDN for a limited time. More on this in our [deep dives on security](https://www.hellointerview.com/learn/system-design/problem-breakdowns/dropbox#3-how-can-you-ensure-file-security).

![Users should be able to download a file from any device](assets/8ILLZDGs-aSb.3ycazy139ci03.svg)

CDNs are relatively expensive. To address this, it is common to be strategic about what files are cached and for how long. We can use a cache control header to specify how long the file should be cached in the CDN. We can also use a cache invalidation mechanism to remove files from the CDN when they are updated or deleted. This way, only files that are frequently accessed are cached and we don't waste money caching files that are rarely accessed.

### 3) Users should be able to share a file with other users

To round out the functional requirements, we need to support sharing files with other users. We will implement this similarly to Google Drive, where you just need to enter the email address of the user you want to share the file with. We can assume users are already authenticated.

The main consideration here in an interview is how you can make this process fast and efficient. Let's break it down.

A good start is to simply add a list of users who have access to the file directly to the file metadata. When a user shares a file, we can add the user to the list. When a user downloads a file, we can check if they are in the list. This is a simple and effective approach.

```
{
  "id": "123",
  "name": "file.txt",
  "size": 1000,
  "mimeType": "text/plain",
  "uploadedBy": "user1",
  "sharelist": ["user2", "user3"]
}
```

When a user opens our site they expect to see a list of all of their files and files that have been shared with them. Getting the list of their files is easy - we can query using an index on `uploadedBy`. But getting the list of files shared with them is slow with this approach. We would need to scan the `sharelist` of every file to see if the user is in it.

A better approach is, in addition to the `sharelist` in the file metadata, to cache a list that maps the inverse relationship. This would be a mapping from any given user to the list of files shared with them. This way, when a user opens our site, we can quickly get the list of files shared with them by looking up their userId in our `sharedFiles` cache.

Our cache entry would be a simple key-value pair like this:

```
user1:["fileId1", "fileId2"]
```

We need to keep the `sharedFiles` list in sync with the `sharelist` in the file metadata. The best way to overcome this would be to just keep this user to file list mapping in the same database and update both the `sharelist` and `sharedFiles` list in a transaction.

Another approach is to fully normalize the data. This would involve creating a new table that maps userId to fileId, where fileId is a file shared with the given user. This way, when a user opens our site, we can quickly get the list of files shared with them by querying the `SharedFiles` table for all of the files with a `userId` of the user.

So you would create a new table, `SharedFiles`, that looks like this:

```
| userId (Partition Key) | fileId (Sort Key) |
|-------------|-------------|
| user1       | fileId1     |
| user1       | fileId2     |
| user2       | fileId3     |
```

Here, `userId` and `fileId` together form a composite primary key, allowing the same user to have multiple files shared with them. In DynamoDB terms, you'd use `userId` as the partition key and `fileId` as the sort key. In a SQL database, you'd create a composite primary key on both columns.

In this design, we no longer need the `sharelist` in the file metadata. We can simply query the `SharedFiles` table for all of the files that have a `userId` matching the requesting user, removing the need to keep the `sharelist` in sync with the `sharedFiles` list.

This query is slightly less efficient than the previous approach since now we query using an index instead of a simple key-value lookup. However, the tradeoff may be worth it since we no longer need to keep the `sharelist` in sync with the `sharedFiles` list.

### 4) Users can automatically sync files across devices

Last up, we need to make sure that files are automatically synced across different devices. At a high level, this works by keeping a copy of a particular file on each client device (locally) and also in remote storage (i.e., the "cloud"). As such, there are two directions we need to sync in:

1. Local -> Remote
2. Remote -> Local

**Local -> Remote**

When a user updates a file on their local machine, we need to sync these changes with the remote server. We consider the remote server to be the source of truth, so it's important that we get it consistent as soon as possible so that other local devices can know when there are changes they should pull in.

To do this, we need a client-side sync agent that:

1. Monitors the local Dropbox folder for changes using OS-specific file system events (like FileSystemWatcher on Windows or FSEvents on macOS)
2. When it detects a change, it queues the modified file for upload locally
3. It then uses our upload API to send the changes to the server along with updated metadata
4. Conflicts are resolved using a "last write wins" strategy - meaning if two users edit the same file, the most recent edit will be the one that's saved

> Versioning is out of scope for this write-up, but note that you would typically not overwrite the only file. Instead, you'd add a new file (or at least the new chunks) and update a version number and pointer on the metadata.

**Remote -> Local**

For the other direction, each client needs to know when changes happen on the remote server so they can pull those changes down.

There are two main approaches we could take:

1. **Polling**: The client periodically asks the server "has anything changed since my last sync?" The server would query the DB to see if any files that this user is watching has a updatedAt timestamp that is newer than the last time they synced. This is simple but can be slow to detect changes and wastes bandwidth if nothing has changed.
2. **WebSocket or SSE**: The server maintains an open connection with each client and pushes notifications when changes occur. This is more complex but provides real-time updates.

For Dropbox, we can use a hybrid approach. Each client maintains a single WebSocket (or SSE) connection to the server, not one per file, but one per device/session. Through this connection, the server pushes change notifications for files the user has access to. The hybrid part comes in with how we handle reliability:

- **Active notification**: The server pushes change events through the WebSocket connection in real-time as they happen. This gives us near-instant sync for any file change.
- **Periodic polling as a safety net**: WebSocket connections can drop, and messages can be missed. To handle this, the client also periodically polls the server (e.g., every few minutes) using `GET /files/changes?since={timestamp}` to catch any changes it might have missed. This ensures eventual consistency even if the WebSocket connection was temporarily interrupted.

This hybrid approach gives us the best of both worlds — real-time updates through push notifications, with polling as a reliable fallback to guarantee no changes are ever lost.

![Sync](assets/sugzSBp0c3UB.0i3cu3k1928eg.svg)

### Tying it all together

Let's take a step back and look at our system as a whole. At this point, we have a simple design that satisfies all of our functional requirements.

- **Uploader**: This is the client that uploads the file. It could be a web browser, a mobile app, or a desktop app. It is also responsible for proactively identifying local changes and pushing the updates to remote storage.
- **Downloader**: This is the client that downloads the file. Of course, this can be the same client as the uploader, but it doesn't have to be. We separate them in our design for clarity. It is also responsible for determining when a file it has locally has changed on the remote server and downloading these changes.
- **LB & API Gateway**: This is the load balancer and API Gateway that sits in front of our application servers. It's responsible for routing requests to the appropriate server and handling things like SSL termination, rate limiting, and request validation.
- **File Service**: The file service is responsible for reading and writing file metadata in the database and generating presigned URLs using the S3 SDK. Generating a presigned URL is a purely local operation, meaning the service uses its AWS credentials to cryptographically sign a URL without making any call to S3. The file service doesn't handle file uploads or downloads directly; it's the control plane that coordinates between the client and S3.
- **File Metadata DB**: This is where we store metadata about the files. This includes things like the file name, size, MIME type, and the user who uploaded the file. We also store a shared files table here that maps files to users who have access to them. We use this table to enforce permissions when a user tries to download a file.
- **S3**: This is where the files are actually stored. We upload files directly to S3 using presigned URLs generated by the file service.
- **CDN**: This is a content delivery network (like CloudFront) that caches files close to the user to reduce latency. For downloads, instead of giving users a direct S3 presigned URL, the file service generates a CDN signed URL. The CDN fetches the file from S3 on the first request (cache miss) and serves it from the edge on subsequent requests (cache hit). This means users download from the nearest CDN edge location rather than from the S3 region directly.

## 🔬 [Potential Deep Dives](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery#deep-dives-10-minutes)

### 1) How can you support large files?

The first thing you should consider when thinking about large files is the user experience. There are two key insights that should stick out and ultimately guide your design:

1. **Progress Indicator**: Users should be able to see the progress of their upload so that they know it's working and how long it will take.
2. **Resumable Uploads**: Users should be able to pause and resume uploads. If they lose their internet connection or close the browser, they should be able to pick up where they left off rather than re-uploading the 49GB that may have already been uploaded before the interruption.

This is, in some sense, the meat of the problem and where I usually end up spending the most time with candidates in a real interview.

Before we go deep on solutions, let's take a moment to acknowledge the limitations that come with uploading a large file via a single POST request.

- **Timeouts**: Web servers and clients typically have timeout settings to prevent indefinite waiting for a response. A single POST request for a 50GB file could easily exceed these timeouts. In fact, this may be an appropriate time to do some quick math in the interview. If we have a 50GB file and an internet connection of 100Mbps, how long will it take to upload the file? `50GB * 8 bits/byte / 100Mbps = 4000 seconds` then `4000 seconds / 60 seconds/minute / 60 minutes/hour = 1.11 hours`. That's a long time to wait without any response from the server.
- **Browser and Server Limitation**: In most cases, it's not even possible to upload a 50GB file via a single POST request due to limitations configured in the browser or on the server. Both browsers and web servers often impose limits on the size of a request payload. While raw web servers like Apache and NGINX can be configured to accept large payloads, most modern services like Amazon API Gateway have hard limits that are much lower and cannot be increased. This is just 10MB in the case of Amazon API Gateway which we are using in our design.
- **Network Interruptions**: Large files are more susceptible to network interruptions. If a user is uploading a 50GB file and their internet connection drops, they will have to start the upload from scratch.
- **User Experience**: Users are effectively blind to the progress of their upload. They have no idea how long it will take or if it's even working.

To address these limitations, we can use a technique called "chunking" to break the file into smaller pieces and upload them one at a time (or in parallel, depending on network bandwidth). Chunking needs to be done on the client so that the file can be broken into pieces before it is sent to the server (or S3 in our case). A very common mistake candidates make is to chunk the file on the server, which effectively defeats the purpose since you still upload the entire file at once to get it on the server in the first place. When we chunk, we typically break the file into 5-10 MB pieces, but this can be adjusted based on the network conditions and the size of the file.

With chunks, it's rather straightforward for us to show a progress indicator to the user. We can simply track the progress of each chunk and update the progress bar as each chunk is successfully uploaded. This provides a much better user experience than the user simply staring at a spinning wheel for an hour.

The next question is: **how will we handle resumable uploads?** We need to keep track of which chunks have been uploaded and which haven't. We can do this by saving the state of the upload in the database, specifically in our `FileMetadata` table. Let's update the `FileMetadata` schema to include a `chunks` field.

```
{
  "id": "123",
  "name": "file.txt",
  "size": 1000,
  "mimeType": "text/plain",
  "uploadedBy": "user1",
  "status": "uploading",
  "chunks": [
    {
      "id": "chunk1",
      "status": "uploaded"
    },
    {
      "id": "chunk2",
      "status": "uploading"
    },
    {
      "id": "chunk3",
      "status": "not-uploaded"
    }
  ]
}
```

When the user resumes the upload, we can check the `chunks` field to see which chunks have been uploaded and which haven't. We can then start uploading the chunks that haven't been uploaded yet. This way, the user doesn't have to start the upload from scratch if they lose their internet connection or close the browser.

Each chunk moves through a small lifecycle, and the overall file is only marked uploaded once every chunk reaches `uploaded`:

```mermaid
stateDiagram-v2
    [*] --> not_uploaded: chunk created in metadata
    not_uploaded --> uploading: client starts PUT to S3
    uploading --> uploaded: ETag verified via ListParts
    uploading --> not_uploaded: interruption, resume later
    uploaded --> [*]: all chunks uploaded then CompleteMultipartUpload
```

**But how should we ensure this `chunks` field is kept in sync with the actual chunks that have been uploaded?**

There are two approaches we can take:

The most obvious approach is to use the client to orchestrate chunk statuses. So the flow would look like:

1. The client takes the file, chunks it, and uploads the chunks directly to S3.
2. S3 responds to each chunk upload with a success message.
3. Upon success, the client sends a PATCH request to our backend to update the `chunks` field in the `FileMetadata` table.

```
PATCH /files/{fileId}/chunks
Request:
{
  "chunks": [
    {
      "id": "chunk1",
      "status": "uploaded"
    },
  ]
}
```

The issue here is that we are trusting the client to keep the `chunks` field in sync with the actual chunks that have been uploaded which is a security risk. A malicious user could send a PATCH request to our backend to mark all of the chunks as uploaded without actually uploading them. While they'd only be able to corrupt their own file download in this case and not anyone else's, it is still a risk that can lead to an inconsistent state, which is difficult to debug. We can address this issue by using a server-side approach to ensure that the 'chunks' field stays in sync with the actual uploaded chunks.

A better approach is to implement server-side verification of chunk uploads using ETags. Since S3 event notifications don't trigger for individual multipart upload parts (only when the complete object is finalized), we need to leverage S3's multipart upload API more directly.

Each chunk gets an ETag upon successful upload, which the client can include in the PATCH request to our backend. Our backend can then verify these ETags by calling S3's ListParts API, providing an efficient way to validate multiple chunks at once. This approach balances user experience with data integrity - we accept client updates for real-time progress tracking to provide immediate feedback, but periodically verify chunk status server-side before marking the overall file as "uploaded".

In short, we trust but verify.

Next, let's talk about how to uniquely identify a file and a chunk. When you try to resume an upload, the very first question that should be asked is: (1) Have I tried to upload this file before? and (2) If yes, which chunks have I already uploaded? To answer the first question, we cannot naively rely on the file name. This is because two different users (or even the same user) could upload files with the same name. Instead, we need to rely on a unique identifier that is derived from the file's content. This is called a fingerprint.

A [fingerprint](https://en.wikipedia.org/wiki/Fingerprint_(computing)) is a mathematical calculation that generates a unique hash value based on the content of the file. This hash value, often created using cryptographic hash functions like SHA-256, serves as a robust and unique identifier for the file's content regardless of its name or the source of the upload. By computing this fingerprint, we can efficiently determine whether the file has been uploaded before (deduplication) and whether an in-progress upload can be resumed.

Note that the fingerprint identifies the file _content_, not the file _record_. Two different users uploading the same file would produce the same fingerprint. In practice, the `fileId` in your metadata table should be a unique identifier (like a UUID), while the fingerprint is stored as a separate field used for deduplication and resumability checks.

For resumable uploads, the process involves not only fingerprinting the entire file but also generating fingerprints for each individual chunk. This chunk-level fingerprinting allows the system to precisely identify which parts of the file have already been transmitted.

Taking a step back, we can tie it all together. Here is what will happen when a user uploads a large file:

1. The client will chunk the file into 5-10MB pieces and calculate a fingerprint for each chunk. It will also calculate a fingerprint for the entire file, which is used to check for duplicates and resumability.
2. The client will send a request to check if a file with the same fingerprint already exists for this user. If it does and has a status of "uploading", the client can resume the upload by fetching the existing chunk statuses.
3. If the file does not exist, the client will POST a request to initiate a multipart upload. The backend will call S3's CreateMultipartUpload API to get an `uploadId`, generate presigned URLs for each part, save the file metadata in the `FileMetadata` table with a status of "uploading", and return the `uploadId` along with presigned URLs for each chunk.
4. The client will then upload each chunk to S3 using its corresponding presigned URL (each part requires its own presigned URL with the `uploadId` and `partNumber`). After each chunk is uploaded, the client sends a PATCH request to our backend with the chunk status and ETag. Our backend can then verify the chunk uploads with S3's ListParts API before updating the `chunks` field in the `FileMetadata` table to mark the chunk as "uploaded".
5. Once all chunks in our `chunks` array are marked as "uploaded", the backend calls S3's [CompleteMultipartUpload](https://docs.aws.amazon.com/AmazonS3/latest/API/API_CompleteMultipartUpload.html) API with the list of part numbers and ETags. This tells S3 to assemble all the parts into a single object. Only after S3 confirms successful assembly does the backend update the `FileMetadata` table to mark the file as "uploaded".

All throughout this process, the client is responsible for keeping track of the progress of the upload and updating the user interface accordingly so the user knows how far in they are and how much longer it will take.

```mermaid
sequenceDiagram
    participant C as Client
    participant B as File Service
    participant S as S3

    C->>C: Chunk file, fingerprint each chunk and whole file
    C->>B: Check if fingerprint already exists
    B-->>C: Not found (or resume with existing chunk statuses)
    C->>B: Initiate multipart upload
    B->>S: CreateMultipartUpload
    S-->>B: uploadId
    B-->>C: uploadId, presigned URL per chunk, metadata status uploading
    loop For each chunk
        C->>S: PUT chunk via presigned URL
        S-->>C: ETag
        C->>B: PATCH chunk status and ETag
        B->>S: ListParts to verify
        B->>B: Mark chunk uploaded
    end
    C->>B: All chunks uploaded
    B->>S: CompleteMultipartUpload with parts and ETags
    S-->>B: Object assembled
    B->>B: Mark file uploaded
```

> The approach we just described is not novel. In fact, this is a problem that has been solved by cloud storage providers like Amazon S3. They have a feature called Multipart Upload that allows you to upload large objects in parts. This is exactly what we just described. The client breaks the file into parts and uploads each part to S3. S3 then combines the parts into a single object. They even provide a handy JavaScript SDK which will handle all of the chunking and uploading for you. With S3 multipart uploads, event notifications only trigger when the entire multipart upload is completed (when all parts are assembled), not for individual part uploads. For tracking individual part progress, you'd need to use S3's ListParts API, which returns all uploaded parts with their ETags for an in-progress upload. In practice, you'd rely on this API when designing a system like Dropbox. However, it's almost certainly the case that you could not get away with just saying, "I'd use the S3 Multipart Upload API" in your interview without being able to explain how it works and how you would implement it yourself if you had to. Making the interviewer aware that you are familiar with multipart upload is a good idea, however, as it shows hands on experience.

> You might wonder whether chunked uploads mean we also need chunked downloads. Not quite. With S3 multipart upload, once CompleteMultipartUpload is called, S3 assembles all the parts into a single object. From that point on, downloads work like any normal file. The client gets a single presigned URL (or CDN signed URL) and downloads the complete file. For very large files, S3 and HTTP natively support Range requests , which let the client download different byte ranges in parallel or resume an interrupted download without starting over. The client doesn't need to know anything about the original chunk boundaries.

![How can you support large files?](assets/3MXVN7iPn1CB.3l582tqdrof9i.svg)

### 2) How can we make uploads, downloads, and syncing as fast as possible?

We've already touched on a few ways to speed up both download and upload respectively, but there is still more we can do to make the system as fast as possible. To recap, for download we used a CDN to cache the file closer to the user. This made it so that the file doesn't have to travel as far to get to the user, reducing latency and speeding up download times. For upload, chunking, beyond being useful for resumable uploads, also plays a significant role in speeding up the upload process. While bandwidth is fixed (put another way, the pipe is only so big), we can use chunking to make the most of the bandwidth we have. By sending multiple chunks in parallel, and utilizing adaptive chunk sizes based on network conditions, we can maximize the use of available bandwidth. The same chunking approach can be used for syncing files. When a file changes, we only need to sync the chunks that actually changed rather than the entire file, making syncing much faster.

> One subtlety worth calling out is that if you use fixed-size chunks (e.g., every 5MB), inserting a single byte near the beginning of the file shifts all subsequent chunk boundaries, causing every chunk after the edit to produce a different fingerprint. This makes delta sync nearly useless. The solution is Content-Defined Chunking (CDC) , where chunk boundaries are determined by the file's content using a rolling hash (like Rabin fingerprinting). With CDC , a small edit only affects the chunks immediately surrounding the change, the vast majority of chunks remain identical. This is how systems like Dropbox actually achieve efficient delta sync in practice.

Beyond that which we've already discussed, **we can also utilize compression to speed up both uploads and downloads**. Compression reduces the size of the file, which means fewer bytes need to be transferred. Since we're uploading directly to S3, compression happens entirely on the client side: the client compresses the file before uploading, and the compressed data is stored in S3 as-is. When downloading, the client decompresses the file after retrieving it. This keeps our backend out of the data path while still benefiting from reduced transfer sizes.

We'll need to be smart about when we compress though. Compression is only useful if the speed gained from transferring fewer bytes outweighs the time it takes to compress and decompress the file. For some file types, particularly media files like images and videos, the compression ratio is so low that it's not worth the time it takes to compress and decompress the file. If you take a `.png` off your computer right now and compress it, you'll be lucky to have decreased the file size by more than a few percent -- so it's not worth it. For text files, on the other hand, the compression ratio is much higher and, depending on network conditions, it may very well be worth it. A 5GB text file could compress down to 1GB or even less depending on the content.

In the end, you'll want to implement logic on the client that decides whether or not to compress the file before uploading it based on the file type, size, and network conditions.

> There are a number of compression algorithms that you can use to compress files. The most common are Gzip , Brotli , and Zstandard . Each of these algorithms has its own tradeoffs in terms of compression ratio and speed. Gzip is the most widely used and has broad support everywhere. Brotli generally achieves better compression ratios than Gzip (especially for text), and is supported by all modern browsers (Chrome, Firefox, Edge, Safari). Zstandard (zstd) offers an excellent balance of speed and compression ratio — it compresses and decompresses significantly faster than Gzip at comparable ratios, and can be tuned across a wide range of speed/ratio tradeoffs. For a system like Dropbox where compression happens on the client, Zstandard is a strong choice because of its fast compression speed, but the best algorithm depends on your specific use case and what the client supports. One important fact about compression is that you should always compress before you encrypt in cases where encryption is necessary. This is because encryption naturally introduces randomness into the file, which makes it difficult to compress. By compressing before encrypting, you will achieve a much higher compression ratio.

### 3) How can you ensure file security?

Security is a critical aspect of any file storage system. We need to ensure that files are secure and only accessible to authorized users.

1. **Encryption in Transit**: Sure, to most candidates, this is a no-brainer. We should use HTTPS to encrypt the data as it's transferred between the client and the server. This is a standard practice and is supported by all modern web browsers.
2. **Encryption at Rest**: We should also encrypt the files when they are stored in S3. This is a feature of S3 and is easy to enable. When a file is uploaded to S3, we can specify that it should be encrypted. S3 will then encrypt the file using a unique key and store the key separately from the file. This way, even if someone gains access to the file, they won't be able to decrypt it without the key. You can learn more about S3 encryption [here](https://docs.aws.amazon.com/AmazonS3/latest/userguide/UsingServerSideEncryption.html).
3. **Access Control**: Our `shareList` or separate share table/cache is our basic ACL. As discussed earlier, we make sure that we share download links only with authorized users.

But what happens if an authorized user shares a download link with an unauthorized user? For example, an authorized user may, intentionally or unintentionally, post a download link to a public forum or social media and we need to make sure that unauthorized users cannot download the file.

This is where those signed URLs we talked about early come back into play. When a user requests a download link, we generate a signed URL that is only valid for a short period of time (e.g. 5 minutes). This signed URL is then sent to the user, who can use it to download the file. It's worth noting that signed URLs are bearer tokens - anyone with a valid, unexpired URL can download the file. The short expiration window limits the exposure, but doesn't fully prevent sharing. For higher security scenarios, you could add additional restrictions like IP binding or require the signed URL to be used in conjunction with authentication cookies.

They also work with modern CDNs like CloudFront and are a feature of S3. Here is how:

1. Generation: A signed URL is generated on the server, including a signature that typically incorporates the URL path, an expiration timestamp, and possibly other restrictions (like IP address). For CloudFront, this signature is created using the content provider's private key.
2. Distribution: The signed URL is distributed to an authorized user, who can use it to access the specified resource directly from the CDN.
3. Validation: When the CDN receives a request with a signed URL, it verifies the signature using the corresponding public key (which was registered with CloudFront), checks the expiration timestamp and any other restrictions. If the signature is valid and the URL has not expired, the CDN serves the requested content. If not, it denies access.

## 🎤 [What is Expected at Each Level?](https://www.hellointerview.com/blog/the-system-design-interview-what-is-expected-at-each-level)

Ok, that was a lot. You may be thinking, “how much of that is actually required from me in an interview?” Let’s break it down.

### Mid-level

**Breadth vs. Depth:** A mid-level candidate will be mostly focused on breadth (80% vs 20%). You should be able to craft a high-level design that meets the functional requirements you've defined, but many of the components will be abstractions with which you only have surface-level familiarity.

**Probing the Basics:** Your interviewer will spend some time probing the basics to confirm that you know what each component in your system does. For example, if you add an API Gateway, expect that they may ask you what it does and how it works (at a high level). In short, the interviewer is not taking anything for granted with respect to your knowledge.

**Mixture of Driving and Taking the Backseat:** You should drive the early stages of the interview in particular, but the interviewer doesn’t expect that you are able to proactively recognize problems in your design with high precision. Because of this, it’s reasonable that they will take over and drive the later stages of the interview while probing your design.

**The Bar for Dropbox:** For this question, an E4 candidate will have clearly defined the API endpoints and data model, landed on a high-level design that is functional for all of uploading, downloading, and sharing. I don't expect candidates to know about pre-signed URLs or uploading/downloading to/from S3 directly, or to immediately know about chunking. However, I expect that when I ask probing questions like, "You're uploading the file twice right now, how can we avoid that?" or "How can you show a user's progress while allowing them to resume an upload?" that they can reason through the problem and come to a solution via some back and forth.

### Senior

**Depth of Expertise**: As a senior candidate, expectations shift towards more in-depth knowledge — about 60% breadth and 40% depth. This means you should be able to go into technical details in areas where you have hands-on experience. It's crucial that you demonstrate a deep understanding of key concepts and technologies relevant to the task at hand.

**Advanced System Design**: You should be familiar with advanced system design principles. For example, knowing how to utilize blob storage for large files, or how to implement a CDN for faster downloads. You should be able to discuss the trade-offs involved in different design choices and justify your decisions based on your experience.

**Articulating Architectural Decisions**: You should be able to clearly articulate the pros and cons of different architectural choices, especially how they impact scalability, performance, and maintainability. You justify your decisions and explain the trade-offs involved in your design choices.

**Problem-Solving and Proactivity**: You should demonstrate strong problem-solving skills and a proactive approach. This includes anticipating potential challenges in your designs and suggesting improvements. You need to be adept at identifying and addressing bottlenecks, optimizing performance, and ensuring system reliability.

**The Bar for Dropbox:** For this question, E5 candidates are expected to quickly go through the initial high-level design so that they can spend time discussing, in detail, how to handle uploading large files, in particular. I expect them to be more proactive here than mid-level candidates, thinking through several options and arriving at a reasonable solution. While not strictly required, many candidates will have experience with file uploads and can speak directly about certain APIs (like multipart upload) and how they work.

### Staff+

**Emphasis on Depth**: As a staff+ candidate, the expectation is a deep dive into the nuances of system design — I'm looking for about 40% breadth and 60% depth in your understanding. This level is all about demonstrating that, while you may not have solved this particular problem before, you have solved enough problems in the real world to be able to confidently design a solution backed by your experience.

You should know which technologies to use, not just in theory but in practice, and be able to draw from your past experiences to explain how they’d be applied to solve specific problems effectively. The interviewer knows you know the small stuff (REST API, data normalization, etc) so you can breeze through that at a high level so you have time to get into what is interesting.

**High Degree of Proactivity**: At this level, an exceptional degree of proactivity is expected. You should be able to identify and solve issues independently, demonstrating a strong ability to recognize and address the core challenges in system design. This involves not just responding to problems as they arise but anticipating them and implementing preemptive solutions. Your interviewer should intervene only to focus, not to steer.

**Practical Application of Technology**: You should be well-versed in the practical application of various technologies. Your experience should guide the conversation, showing a clear understanding of how different tools and systems can be configured in real-world scenarios to meet specific requirements.

**Complex Problem-Solving and Decision-Making**: Your problem-solving skills should be top-notch. This means not only being able to tackle complex technical challenges but also making informed decisions that consider various factors such as scalability, performance, reliability, and maintenance.

**Advanced System Design and Scalability**: Your approach to system design should be advanced, focusing on scalability and reliability, especially under high load conditions. This includes a thorough understanding of distributed systems, load balancing, caching strategies, and other advanced concepts necessary for building robust, scalable systems.

**The Bar for Dropbox:** For a staff-level candidate, expectations are high regarding the depth and quality of solutions, especially for the complex scenarios discussed earlier. Exceptional candidates delve deeply into each of the topics mentioned above and may even steer the conversation in a different direction, focusing extensively on a topic they find particularly interesting or relevant. They are also expected to possess a solid understanding of the trade-offs between various solutions and to be able to articulate them clearly, treating the interviewer as a peer.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **Split storage from metadata:** raw bytes live in Blob Storage (S3), while a lightweight metadata record (name, size, MIME type, owner, status) lives in a NoSQL store like DynamoDB — a SQL DB like PostgreSQL works just as well here.
- **Keep files out of the app data path:** clients upload and download directly to/from S3 via **presigned URLs**, avoiding the wasteful double transfer of routing bytes through your backend; the File Service is just a control plane that signs URLs and records metadata.
- **CDN for fast, global downloads:** serve files from the nearest edge via CDN signed URLs, and be strategic with cache-control headers and invalidation since CDN storage is expensive.
- **Large files demand chunking:** break files into 5-10MB chunks on the client for progress indicators, resumable uploads, parallel transfer, and delta sync — backed by S3 multipart upload with server-side ETag verification (trust but verify).
- **Fingerprints enable dedup and resume:** a content hash (e.g. SHA-256) identifies file content independent of name; content-defined chunking keeps delta sync efficient when bytes are inserted mid-file.
- **Sync is a hybrid:** a per-device WebSocket/SSE connection pushes real-time change events, with periodic polling of `GET /files/changes?since={timestamp}` as a safety net so no change is ever lost; conflicts resolve last-write-wins.
- **Availability over consistency:** it's fine if a freshly uploaded file takes a few seconds to appear on another device, so the system favors availability per the CAP trade-off.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: Blobs, Signed URLs and Hashes

<details>
<summary><strong>Q1 · Mid</strong> · Where do you store the file bytes and where do you store the metadata, and why?</summary>

Bytes go in **blob storage** (object storage) such as S3 or Google Cloud Storage: a flat map from a key to an object, which you write whole and read whole or by byte range. It scales to a virtually unlimited number of files and survives server failures, which local disk on the backend does not. Metadata (id, name, size, mime type, uploader, status) goes in a database, because it is small, changes often and must be queried, for example "all files owned by user1". DynamoDB fits because the data is loosely structured and mostly fetched by user, but a SQL database like Postgres would work just as well.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is a presigned URL, and what can someone do with one?</summary>

A **presigned URL** is an ordinary S3 URL plus a signature and an expiry time. The backend creates it locally with its own credentials, so there is no call to S3. Anyone holding the URL can perform that one operation (PUT or GET on that key) until it expires, with no login of their own, so it is a **bearer token**. S3 checks the signature and expiry when each request starts. That is how a client can upload straight to S3 without ever holding AWS credentials. With AWS Signature Version 4 the expiry can be at most 7 days, and this design uses minutes.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What is a file fingerprint, and what does it let a file store do?</summary>

A **fingerprint** is a cryptographic hash of the content, such as SHA-256. The same bytes always give the same hash, and different bytes practically never collide, so the hash identifies content whatever the file is called. `report.pdf` and `copy of report.pdf` with identical bytes share one fingerprint. A file store uses it to spot duplicates without re-uploading, to recognise an interrupted upload of the same file, and to check that bytes arrived intact. Hashing each chunk as well tells the client exactly which chunks changed.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · How does S3 multipart upload work?</summary>

You call `CreateMultipartUpload` and get an `uploadId`. Each part is then uploaded separately with a part number from 1 to 10,000, and S3 returns an **ETag** for each part. Parts must be between 5 MiB and 5 GiB, except the last, which can be smaller. A failed part is simply re-sent. `CompleteMultipartUpload` with the list of part numbers and ETags assembles the object, and nothing is readable before that. Until you complete or abort the upload, S3 keeps the parts and bills you for them.

</details>

### 📐 Requirements and Core Design

<details>
<summary><strong>Q5 · Mid</strong> · What are the requirements, and why choose availability over consistency for a file store?</summary>

Functional: upload, download, share files and view files shared with you, and automatic sync across devices. Non-functional: high availability, files up to **50GB**, secure and recoverable, and fast upload, download and sync. Choose availability because consistency only matters if every read must see the latest write. If a user in Germany uploads a file and a user in the US cannot see it for a few seconds, nothing breaks, unlike a stock trade.

</details>

<details>
<summary><strong>Q6 · Senior</strong> · Walk me through upload with presigned URLs and why not upload through your backend.</summary>

Uploading to the backend and then to blob storage sends the file twice. With presigned URLs, the client asks the backend for a URL, and the backend saves the metadata with status "uploading". The client then PUTs the file straight to S3. When the object is finalized, S3 notifies the backend, which sets the status to "uploaded". This is faster and cheaper, and the backend becomes a **control plane** that never touches the bytes. Generating a presigned URL is a local signing operation with no call to S3.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · How do downloads work, and what does the CDN add?</summary>

Downloading blob storage to the backend and on to the client moves the file twice. Instead, the backend hands out a presigned URL and the client downloads directly. Since the blob store sits in one region, far-away users are slow. A **CDN** caches files near users and serves them from the closest edge. The backend issues a CDN signed URL, so a cache miss fetches from S3 and later requests hit the edge. CDNs are expensive, so use cache-control headers and invalidation to cache only what is accessed often.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · S3 sends the "upload complete" notification twice, or not at all. What breaks, and how do you guard against it?</summary>

AWS designs S3 event notifications for **at-least-once** delivery, usually within seconds but sometimes a minute or more. So the handler that flips the status to "uploaded" must be **idempotent**: setting the same status for the same key twice changes nothing. For a missing or late notification, run a sweeper that finds rows stuck in "uploading" and checks S3 directly. Abandoned multipart uploads need cleanup too, because S3 keeps and bills their parts until they are aborted, so add a lifecycle rule that aborts incomplete uploads after a few days.

</details>

### 🤝 Sharing and Sync

<details>
<summary><strong>Q9 · Senior</strong> · How do you model sharing so that "files shared with me" is fast?</summary>

A `sharelist` in the file metadata is simple for access checks, but finding files shared with a user means scanning every file's list. Options: keep a **reverse mapping** from user to files in the same database and update both in a transaction, or fully normalize into a `SharedFiles` table with `userId` as partition key and `fileId` as sort key. The normalized table removes the need to keep two structures in sync. Its query is slightly less efficient than a plain key-value lookup, which is the trade-off.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · How does sync work in both directions, and how do you handle conflicts?</summary>

Local to remote: a client sync agent watches the folder using OS file events such as FSEvents or FileSystemWatcher, queues changed files and uploads them with updated metadata. The remote is the source of truth. Remote to local: a **hybrid**. One WebSocket or SSE connection per device pushes change notifications, and the client also polls `GET /files/changes?since={timestamp}` every few minutes as a safety net for dropped connections or missed messages. Conflicts use last write wins, which silently discards the losing edit when two devices change the same file. Real Dropbox instead keeps the later save as a separate **conflicted copy** for the user to merge. Versioning is out of scope here.

</details>

<details>
<summary><strong>Q11 · Staff</strong> · Why a hybrid of push and polling instead of only a WebSocket?</summary>

WebSocket connections drop and messages can be missed, so push alone cannot guarantee that no change is lost. Polling alone is slow to detect changes and wastes bandwidth when nothing changed. Push gives near-instant sync, and the periodic poll with a `since` marker guarantees **eventual consistency** even after an interrupted connection. Dropbox's own desktop client works this way: an idle client holds a long-poll connection to a notification server, and on a nudge it lists changes since its cursor.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · The change feed uses <code>since={timestamp}</code>. What can go wrong, and what would you use instead?</summary>

Timestamps are not a safe position marker. Two changes can share a timestamp, a slow write can commit with an earlier timestamp after a client has already read past it, and server clocks drift. Any of these makes a client skip a change for good. Use a **cursor**: a number that only grows within a namespace and that the server assigns at commit time. Dropbox's metadata journal does exactly this: each row gets a journal ID that increases within its namespace, and each client keeps its last journal ID per namespace and asks for everything after it.

</details>

### 📦 Large Files

<details>
<summary><strong>Q13 · Mid</strong> · Why can't you upload a 50GB file in one POST request?</summary>

Four reasons. **Timeouts**: at 100Mbps, 50GB takes about 4000 seconds, roughly 1.11 hours, with no response. **Size limits**: browsers and servers cap request size, and Amazon API Gateway caps it at 10MB. **Network interruptions** force a restart from scratch. **No progress visibility** for the user.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · How does chunking fix this, and where must the chunking happen?</summary>

Break the file into chunks and upload them one at a time or in parallel, which also enables a progress bar and resume. Size them for S3's limits: 10,000 parts of the 5 MiB minimum top out at about 48.8 GiB (52.4GB), barely above a 50GB file and below 50 GiB, so use parts of about 8-16 MiB. Chunking must happen on the **client**. Chunking on the server defeats the purpose, because the whole file would already have been uploaded to get it there. Track each chunk's status (`uploaded`, `uploading`, `not-uploaded`) in the metadata so a resume uploads only what is missing.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · How do you keep the chunk status in the database truthful? Can you trust the client?</summary>

Letting the client PATCH chunk statuses is a risk, since a malicious client could mark every chunk uploaded. It would only corrupt their own file but could leave hard-to-debug inconsistent state. The better approach is **trust but verify**. The client reports chunk statuses with their ETags, and the backend verifies them with S3's `ListParts` API before marking chunks uploaded. S3 event notifications do not fire for individual parts, only when the whole object is finalized. When all chunks are verified, the backend calls `CompleteMultipartUpload` and only then marks the file uploaded.

</details>

<details>
<summary><strong>Q16 · Senior</strong> · How do you identify a file and its chunks so a resume can find a prior attempt?</summary>

Not by file name, since different users can use the same name. Use a **fingerprint**, a hash of the content such as SHA-256, for the whole file and for each chunk. The client checks whether a file with that fingerprint exists with status "uploading", and if so resumes using the stored chunk statuses. The fingerprint identifies content, not the record, so the `fileId` should still be a UUID and the fingerprint a separate field.

</details>

### ⚡ Speed and Security

<details>
<summary><strong>Q17 · Staff</strong> · Why does fixed-size chunking make delta sync nearly useless, and what is the fix?</summary>

Inserting one byte near the start shifts every later boundary, so every chunk after the edit gets a different fingerprint, and all of them must be re-sent. **Content-defined chunking** sets boundaries from the content using a rolling hash such as Rabin fingerprinting. A small edit then changes only the chunks around it, and the rest stay identical. Backup tools such as restic work this way. Dropbox's own engineering blog describes something different: fixed 4MB blocks hashed with SHA-256, plus rsync and compression to shrink block transfers.

</details>

<details>
<summary><strong>Q18 · Senior</strong> · Should the client compress files before uploading?</summary>

Only when it pays off. Compression helps when transferring fewer bytes saves more time than compressing and decompressing costs. Media such as PNGs and videos barely shrink, so skip them. Text can shrink a lot, for example a 5GB text file to 1GB or less. Compress on the **client** so the backend stays out of the data path. Decide per file type, size and network conditions. Zstandard is a strong choice for fast client-side compression. If you also encrypt, **compress first**, because encrypted data looks random and does not compress.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · An authorized user posts their download link publicly. How do you stop strangers from downloading?</summary>

Signed URLs that expire after a short time, for example 5 minutes, limit the exposure. They are **bearer tokens**, so anyone holding an unexpired URL can download, and the short window reduces but does not eliminate sharing. For higher security, use a CloudFront custom policy that also restricts the URL to an IP range, or require authentication cookies as well. The CDN verifies the signature, expiry and restrictions on each request. Also use HTTPS in transit and server-side encryption at rest in S3, and enforce your share-list ACL before issuing any URL.

</details>

### 📖 Sources

- Amazon S3 User Guide, [Multipart upload limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html), [Uploading with multipart upload](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html) and [Deleting incomplete multipart uploads](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpu-abort-incomplete-mpu-lifecycle-config.html). Part sizes and counts, ETags, and billing for parts until an upload is completed or aborted.
- Amazon S3 User Guide, [Presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html) and [Event notifications](https://docs.aws.amazon.com/AmazonS3/latest/userguide/EventNotifications.html). Presigned URLs as bearer tokens with a 7-day maximum, and at-least-once notification delivery.
- Dropbox Tech Blog, [Streaming File Synchronization](https://dropbox.tech/infrastructure/streaming-file-synchronization). Dropbox's real design: 4MB SHA-256 blocks, the server file journal with per-namespace cursors, and long-poll notifications.
- Dropbox Help, [What's a conflicted copy?](https://help.dropbox.com/organize/conflicted-copy). How Dropbox keeps both versions when two edits collide.
- restic, [Introducing Content Defined Chunking](https://restic.net/blog/2015-09-12/restic-foundation1-cdc/). Why fixed-size chunks break after an insert and how Rabin-fingerprint boundaries fix it.

## 📚 Related Concepts

- [Handling Large Blobs](../Patterns/HandlingLargeBlobs.md) — the presigned-URL, chunking, and direct-transfer pattern generalized.
- [Managing Long Running Tasks](../Patterns/ManagingLongRunningTasks.md) — coordinating multi-step, resumable uploads.
- [Real-Time Updates](../Patterns/Real-TimeUpdates.md) — WebSocket/SSE push plus polling fallback, as used for sync.
- [Scaling Reads](../Patterns/ScalingReads.md) — CDN and caching strategies for read-heavy download paths.
- [Dynamodb](../DeepDives/Dynamodb.md) — the NoSQL store chosen for file metadata.
- [Api Gateway](../DeepDives/ApiGateway.md) — the LB/gateway layer, including payload-size limits that motivate chunking.
- [Data Modeling](../CoreConcepts/DataModeling.md) — modeling the share relationship (sharelist vs. normalized SharedFiles table).
