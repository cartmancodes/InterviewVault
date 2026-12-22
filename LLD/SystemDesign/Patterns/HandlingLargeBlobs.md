# 📁 Handling Large Blobs

> 📑 **Quick Reference:** [condensed cheat-sheet](QuickReference/HandlingLargeBlobs.md) for last-minute review.


> **Overview**: Large files like videos, images, and documents need special handling in distributed systems. Instead of shoving gigabytes through your servers, this pattern uses presigned URLs to let clients upload directly to blob storage and download from CDNs. You also get resumable uploads, parallel transfers, and progress tracking — the stuff that separates real systems from toy projects.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [The Problem](#the-problem)
- [The Solution](#the-solution)
- [When to Use in Interviews](#when-to-use-in-interviews)
- [Common Deep Dives](#common-deep-dives)
- [Conclusion](#conclusion)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Imagine a members-only warehouse. When a member arrives with a giant crate, you don't carry it in yourself, because that would jam the front desk. You check their membership and hand them a one-time gate pass (a **presigned URL**) for one dock and the next 15 minutes. They back their truck up to the dock (**blob storage**) and unload it themselves. Pickup works the same way, with the nearest branch warehouse (a **CDN**) loading their car. The front desk only keeps a logbook (the **metadata database**) of what should be on each dock, and a nightly audit (**reconciliation**) checks the logbook against the docks.

```mermaid
flowchart LR
    M["Member with a crate<br/>(client)"] -->|"asks"| D["Front desk<br/>(app server)"]
    D -->|"hands a one-time pass"| M
    M -->|"drives to the dock"| S["Loading dock<br/>(blob storage)"]
    D -->|"writes"| L["Logbook<br/>(metadata database)"]
    S -->|"tells the desk"| D

    style M fill:#EAF5FD
    style D fill:#FFF6C9
    style S fill:#DDF3EC
    style L fill:#EDE8FA
```

## ⚠️ The Problem

If you've been studying for system design interviews, you already know that large files belong in blob storage like S3, not in databases. This separation lets storage scale independently from compute and keeps database performance snappy.

> Why blob storage? Databases are great at structured data with complex queries but terrible with large binary objects. A 100MB file stored as a BLOB kills query performance, backup times, and replication . Object stores like S3 are built for this: unlimited capacity, 99.999999999% (11 nines) durability, and per-object pricing. As a general rule of thumb, if it's over 10MB and doesn't need SQL queries, it should probably be in blob storage.

While blob storage solved the storage problem, it didn't solve the data transfer problem. The standard approach routes file bytes through your application servers. A client uploads a 2GB video, the API server receives it, then forwards it to blob storage. Same for downloads - blob storage sends to the API server, which forwards to the client. This works for small files, but breaks down as files get bigger.

![Server as a Proxy](assets/hoqGjcSJMpMA.2jscka_252p2_.svg)

We're forcing application servers to be dumb pipes. They add no value to the transfer, just latency and cost. Cloud providers already have global infrastructure, resume capability, and massive bandwidth. Yet we insert our limited application servers as middlemen, creating a bottleneck where none needs to exist.

So (spoiler alert) we switch from uploading through our servers to uploading directly from the client to blob storage. Meanwhile, downloads come from global CDNs like CloudFront. Your servers never touch the actual bytes. This solves the proxy bottleneck but on its own it's not enough, because even more problems pop up.

That 25GB upload failing at 99% means starting over from scratch. You lose visibility into upload progress since it bypasses your servers entirely. Your database shows "pending" while S3 might already have the complete file - or maybe it doesn't, and you can't tell without checking.

The seemingly simple act of moving bytes around has become a distributed systems problem with eventual consistency, progress tracking, and state synchronization challenges that the proxy approach never faced.

You get the picture. Handling large files in distributed systems is hard. So what patterns help us?

[Instagram](https://www.hellointerview.com/learn/system-design/problem-breakdowns/instagram#large-blobs)

[Dropbox](https://www.hellointerview.com/learn/system-design/problem-breakdowns/dropbox#large-blobs)

[YouTube](https://www.hellointerview.com/learn/system-design/problem-breakdowns/youtube#large-blobs)

## 🛠️ The Solution

Instead of proxying data through your servers, you give clients temporary, scoped credentials to interact directly with storage. Your application server's role shifts from data transfer to access control - it validates the request, generates credentials, and gets out of the way.

![Serverless Data Access](assets/luxmUY29Q9Y-.0h_c-k9wonqur.svg)

Whether you're using AWS S3, Google Cloud Storage, or Azure Blob Storage, they all support temporary URLs that grant time-limited upload or download permissions. CDNs can validate signed tokens before serving content too.

Think of your application server as a ticket booth at a concert venue. When someone shows up with a valid ticket, you don't personally escort them to their seat. You verify their identity, hand them a wristband, and let them find their own way. Same thing here. We validate authorization once, then let clients interact with storage directly.

### Simple Direct Upload

When a client wants to upload a file, instead of receiving the entire file, your server just receives a request for upload permission. You validate the user, check quotas, then generate a temporary upload URL. This URL encodes permission to upload one specific file to one specific location for a limited time - typically 15 minutes to 1 hour. This is called a **presigned URL**.

Generating a presigned URL happens entirely in your application's memory - no network call to blob storage needed. Your server uses its cloud credentials to create a signature that the storage service can verify later. Here's what a presigned URL actually looks like:

```
https://mybucket.s3.amazonaws.com/uploads/user123/video.mp4
?X-Amz-Algorithm=AWS4-HMAC-SHA256
&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20240115%2Fus-east-1%2Fs3%2Faws4_request
&X-Amz-Date=20240115T000000Z
&X-Amz-Expires=900
&X-Amz-SignedHeaders=host
&X-Amz-Signature=b2754f5b1c9d7c4b8d4f6e9a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8s9t0
```

The signature is a cryptographic hash of the request details (HTTP method, resource path, expiry time) combined with your secret key. When the client uploads to this URL, the storage service recalculates the same hash using its copy of your credentials. If the signatures match and the URL hasn't expired, the upload proceeds.

Since anyone with the URL can use it, you need to encode restrictions when generating them. Storage services let you add conditions that get validated during upload:

- `content-length-range`: Set min/max file sizes to prevent someone uploading 10GB when you expect 10MB
- `content-type`: Ensure that profile picture endpoint only accepts images, not videos

These restrictions are baked into the signature. A URL generated for a 5MB image upload will be rejected if someone tries to upload a 500MB video.

![Simple Direct Upload](assets/Yaq3q4VsKHEC.3m0bjpqk-kj0f.svg)

The client performs a simple HTTP PUT to this URL with the file in the request body. From their perspective, they're uploading directly to storage. Your infrastructure never touches the bytes. That Sydney user uploads to Sydney's blob storage region at full speed while your servers in Virginia handle other requests.

### Simple Direct Download

Downloads work the same way, either directly from blob storage or through a CDN. You generate signed URLs that grant temporary read access to specific files. Direct blob storage access is simpler and cheaper for infrequent downloads. CDN distribution costs more but gives better performance for frequently accessed files through geographic distribution and caching.

![Simple Direct Download](assets/wxJZpepf04td.07xb_uvbn2ggr.svg)

For CDN delivery, you're not signing blob storage URLs. Instead, you're creating signed URLs or signed cookies that your CDN validates. Here's how CloudFront handles it:

```
https://d123456.cloudfront.net/videos/lecture.mp4
?Expires=1705305600
&Signature=j1k2l3m4n5o6p7q8r9s0t1u2v3w4x5y6z7a8b9c0d1e2f3g4h5i6j7k8l9m0
&Key-Pair-Id=APKAIOSFODNN7EXAMPLE
```

Both approaches use signatures, but the key difference is **who validates them**:

**Blob storage signatures** (like S3 presigned URLs) are validated by the storage service using your cloud credentials. The storage service has your secret key and can verify that you generated the signature.

**CDN signatures** (like CloudFront signed URLs) are validated by the CDN edge servers using public/private key cryptography. You hold the private key and sign the URL. The CDN has the corresponding public key and validates signatures at edge locations worldwide - no need to call back to your servers or the origin storage service.

### Resumable Uploads for Large Files

Consider what happens when uploading really large files. Say a 5 GB video. With a typical network connection of 100 Mbps, it would take 429 seconds to upload. That's 7 minutes and 9 seconds. If the connection drops at 99%, you have to start over from scratch.

Fortunately, all major cloud providers solve this with chunked upload APIs. AWS S3 uses multipart uploads where each 5MB+ part gets its own presigned URL. Google Cloud Storage and Azure use single session URLs where you upload chunks with range headers to the same endpoint.

All approaches let you resume from failed chunks, but the URL structure differs. If anything goes wrong, you only need to re-upload the parts that failed.

The client uploads these parts, tracking completion checksums returned by the storage service. These are just hashes of the uploaded data, so they're cheap to compute and verify. If the connection drops after uploading 60 of 100 parts, the client doesn't start over. Instead, it queries the storage API to see which parts already uploaded successfully, then resumes from part 61. The storage service maintains this state using the session ID (upload ID in S3, resumable upload URL in GCS, etc.).

![Resumable Uploads](assets/bvpEmBpGs61a.2v3tajiiofjfv.svg)

> Progress tracking comes naturally with chunked uploads. As each part completes, you know the percentage done. Simple client-side math gives you a nice progress bar to show users.

Finally, after all parts upload, the client must call a completion endpoint with the list of part numbers and their checksums. The storage service then assembles these parts into the final object. Until this completion succeeds, you have parts in storage but no accessible file. Incomplete multipart uploads cost money, so lifecycle rules should clean them up after 24-48 hours.

> Once multipart upload completes, the "chunks" no longer exist from the perspective of the storage service. They're all combined into a single object and it's as if you uploaded the entire file in one go.

### State Synchronization Challenges

Moving your servers out of the critical path solves the bottleneck, but introduces a new class of problems around distributed state management.

The common pattern is to store file metadata in your database while the actual file lives in blob storage. This gives you the best of both worlds - fast queries on metadata with unlimited storage for the files themselves.

Consider a file storage system like Dropbox. Your metadata table might look like:

```sql
CREATE TABLE files (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL,
    filename        VARCHAR(255),
    size_bytes      BIGINT,
    content_type    VARCHAR(100),
    storage_key     VARCHAR(500),  -- s3://bucket/user123/files/abc-123.pdf
    status          VARCHAR(50),   -- 'pending', 'uploading', 'completed', 'failed'
    created_at      TIMESTAMP,
    updated_at      TIMESTAMP
);
```

The `status` column tells you whether a file is ready to download or still uploading. But with direct uploads, keeping this in sync gets tricky - your database and blob storage are separate systems that update at different times.

The simplest approach is trusting the client. After uploading to blob storage, the client calls your API saying "upload complete!" and you update the database status. But this creates several problems:

1. **Race conditions**: The database might show 'completed' before the file actually exists in storage
2. **Orphaned files**: The client might crash after uploading but before notifying you, leaving files in storage with no database record
3. **Malicious clients**: Users could mark uploads as complete without actually uploading anything
4. **Network failures**: The completion notification might fail to reach your servers

Most blob storage services solve this with event notifications. When S3 receives a file, it publishes events through messaging services (like SNS/SQS) with details about what was uploaded. The event includes the object key - the same `storage_key` you stored in your database when generating the presigned URL. This lets you find the exact row to update:

![Event Notifications](assets/gRpEO8IL5MAY.40xfgcjf48crb.svg)

Now the storage service itself confirms what exists, removing the client from the trust equation. But events can fail too - network issues, service outages, or processing errors might cause events to be delayed or lost. That's why production systems add reconciliation as a safety net. A periodic job checks for files stuck in pending status and verifies them against storage:

With events as your primary update mechanism and reconciliation catching stragglers, you maintain consistency without sacrificing the performance benefits of direct uploads. The small delay in status updates is a reasonable trade-off for not proxying gigabytes through your servers.

The `status` column effectively becomes a small state machine that both the storage event and the reconciliation job can advance:

```mermaid
stateDiagram-v2
    [*] --> pending: presigned URL generated<br/>DB row created with storage_key
    pending --> uploading: client PUTs parts<br/>directly to storage
    uploading --> completed: storage event fires<br/>(SNS/SQS) confirms object
    uploading --> failed: upload aborted<br/>or URL expired
    pending --> completed: reconciliation job<br/>verifies object exists
    pending --> failed: reconciliation finds<br/>stuck / orphaned upload
    completed --> [*]
    failed --> [*]
```

### Cloud Provider Terminology

Each provider has their own names for the same concepts.

> The exact names of the SDK functions and parameters vary by provider and are not something you typically need to know for an interview so long as you understand the main idea. That said, I often get asked, "What is the equivalent in X provider?" so figured there was value in including this table.

| Feature | AWS | Google Cloud | Azure |
| --- | --- | --- | --- |
| **Temporary Upload URLs** | • Presigned URLs<br>• (PUT or POST) | • Signed URLs<br>• (resumable or simple) | • SAS tokens<br>• (Shared Access Signature) |
| **Multipart Uploads** | • Multipart Upload API<br>• (5MB-5GB parts) | • Resumable Uploads<br>• (flexible chunk sizes) | • Block Blobs<br>• (multipart equivalent, 4MB-100MB blocks) |
| **Event Notifications** | • S3 Event Notifications<br>• (to Lambda/SQS/SNS) | • Cloud Storage Pub/Sub<br>• (to Cloud Functions) | • Event Grid<br>• (blob storage events) |
| **CDN with Signed URLs** | • CloudFront<br>• (signed URLs/cookies) | • Cloud CDN<br>• (signed URLs) | • Azure CDN<br>• (SAS tokens) |
| **Cleanup Policies** | Lifecycle Rules | Lifecycle Management | Lifecycle Management Policies |

## 🎤 When to Use in Interviews

The rule is simple - no need to overthink it. If you're moving files larger than 10MB through your API, you should immediately think of this pattern. The exact threshold depends on your infrastructure, but 10MB is where the pain becomes real.

### Common interview scenarios

**[YouTube/Video Platforms](https://www.hellointerview.com/learn/system-design/problem-breakdowns/youtube)** - Video uploads are the perfect use case. A user uploads a 2GB 4K video file. The web app generates a presigned S3 URL, the client uploads directly to S3 (often using multipart for resumability), and S3 events trigger transcoding workflows. Downloads work similarly - CloudFront serves video segments with signed URLs, enabling adaptive bitrate streaming without your servers ever touching the video bytes.

**[Instagram/Photo Sharing](https://www.hellointerview.com/learn/system-design/problem-breakdowns/instagram)** - Photo uploads bypass the API servers entirely. The mobile app gets presigned URLs for original images (which can be 50MB+ from modern cameras), uploads directly to S3, then S3 events trigger async workers to generate thumbnails, apply filters, and extract metadata. The feed serves images through CloudFront with signed URLs to prevent hotlinking.

**[Dropbox/File Sync](https://www.hellointerview.com/learn/system-design/problem-breakdowns/dropbox)** - File uploads and downloads are pure serverless data access. When you drag a 500MB video into Dropbox, it gets presigned URLs for chunked uploads, uploads directly to blob storage, then triggers sync workflows. File shares generate time-limited signed URLs that work without the recipient having a Dropbox account.

**[WhatsApp/Chat Applications](https://www.hellointerview.com/learn/system-design/problem-breakdowns/whatsapp)** - Media sharing (photos, videos, documents) uses presigned URLs. When you send a video in WhatsApp, it uploads directly to storage, then the chat system only passes around the file reference. Recipients get signed download URLs that expire after a period, ensuring media can't be accessed indefinitely.

### When NOT to use it in an interview

This pattern adds complexity that's only worth it when you're dealing with actual scale or size problems.

**Small files don't need it.** Anything under 10MB - JSON payloads, form submissions, small images - should use normal API endpoints. The two-step dance adds latency and complexity for no real benefit. Your servers can handle thousands of small requests without the overhead of generating presigned URLs.

**Synchronous validation requirements.** If you need to reject invalid data before accepting the upload, you need to proxy it. For example, a CSV import where you must validate headers and data types before confirming the upload. You can still process data asynchronously after upload, but real-time validation during upload requires seeing the bytes as they flow.

**Compliance and data inspection.** Some regulatory frameworks require that data passes through certified systems or gets scanned before storage. Financial services scanning for credit card numbers, healthcare systems enforcing HIPAA requirements, or any system that must inspect data for compliance reasons needs the traditional proxy approach. In these limited cases, it's worth proxying the data through your servers (still in chunks of course).

**When the experience demands immediate response.** If users expect instant feedback based on file contents - like a profile photo appearing immediately with face detection, or a document preview generated during upload - the async nature breaks the UX. The round trip of upload → process → notify takes too long for truly interactive features.

## 🔬 Common Deep Dives

Here are some of the most common deep dives that come up when working with large blobs and how you can answer them.

### "What if the upload fails at 99%?"

This question tests whether you understand chunked upload capabilities that all major cloud providers offer. When files exceed 10MB, you should use chunked uploads - S3 multipart uploads (5MB+ parts), GCS resumable uploads (any chunk size), or Azure block blobs (4MB+ blocks). The storage service tracks which parts uploaded successfully.

When a connection drops, the client doesn't start over. Instead, it queries which parts already uploaded; using ListParts in S3, checking the resumable session status in GCS, or listing committed blocks in Azure. If parts 1-19 succeeded but part 20 failed, the client resumes from part 20. This is especially critical for mobile users on flaky connections or large files that take hours to upload.

The implementation requires the client to track the upload session identifier. This is an upload ID in S3, a resumable upload URL in GCS, or block blob container URL in Azure. Some teams store this in localStorage so uploads can resume even after app restarts. Keep in mind that incomplete uploads cost money because cloud providers charge for stored parts, so set lifecycle policies to clean them up after 1-2 days.

### "How do you prevent abuse?"

The most effective abuse prevention is simple - don't let users immediately access what they upload.

Implement a processing pipeline where uploads go into a quarantine bucket first. Run virus scans, content validation, and any other checks before moving files to the public bucket. This prevents someone from uploading malicious content and immediately sharing the link.

Set up automatic content analysis - image recognition to detect inappropriate content, file type validation to ensure a "photo" isn't actually an executable, size checks to prevent storage bombs. Only after these checks pass do you move the file to its final location and update the database status to "available."

This approach is much more robust than trying to detect abuse patterns in real-time. Even if someone bypasses your rate limiting and uploads malicious content, they can't use it until your systems approve it.

The processing delay also naturally throttles abuse - attackers can't immediately see if their upload worked, making automation harder.

Always include file size limits in the presigned URL conditions. Without these, someone could upload terabytes of data on a URL meant for a small image, exploding your storage costs.

### "How do you handle metadata?"

Files almost always have associated metadata. Things like who uploaded it, what it's for, processing instructions, etc. But presigned URLs upload raw bytes to object storage. Interviewers want to know how you associate metadata with uploads.

As we discussed earlier, your metadata should exist in your primary database, separate from the file itself. The challenge is keeping them synchronized. When you generate a presigned URL, create the database record immediately with status 'pending'. This record includes the storage key you'll use for the upload. Now you have a reference before the file even exists.

![Metadata](assets/0M4pUExc8xwU.2-nclqkyd9psv.svg)

Some teams try to embed metadata in the storage object itself using tags or custom headers. S3 lets you attach up to 10 tags with 256 characters each. But this is limiting and makes queries painful. You can't efficiently find "all PDFs uploaded by user X in the last week" by scanning object tags. Keep rich metadata in your database where it belongs.

The storage key is your connection point. Use a consistent pattern like `uploads/{user_id}/{timestamp}/{uuid}` that includes useful info but prevents collisions. When storage events fire, they include this key, letting you find the exact database row to update. Never let clients specify their own keys - that's asking for overwrites and security issues.

For critical metadata that must be atomic with the upload, you can use conditional uploads. Generate presigned URLs that require specific metadata headers. If the client doesn't include them, the upload fails. But this adds complexity and most use cases don't need this level of strictness.

### "How do you ensure downloads are fast?"

Direct downloads from blob storage work but miss huge optimization opportunities. That Sydney user downloading from Virginia blob storage still faces 200ms latency per request. For a 100MB file, that might be acceptable. For thousands of small files or interactive applications, it's not.

CDNs solve the geography problem by caching content at edge locations worldwide. When you generate a signed CloudFront URL, the first user pulls from origin, but subsequent users in that region get cached copies with single-digit millisecond latency. The difference between 200ms and 5ms might seem small until you multiply by hundreds of requests.

But CDNs alone don't help with large file downloads. A 5GB file still takes minutes to download, and if the connection breaks, users start over. The solution is range requests - HTTP's ability to download specific byte ranges of a file. Instead of GET requesting the entire file, the client requests chunks:

```
GET /large-file.zip
Range: bytes=0-10485759  (first 10MB)
```

This enables resumable downloads. Track which ranges completed and request only missing pieces after reconnection. Modern browsers and download managers handle this automatically if your storage and CDN support range requests (they all do). You just need to ensure your signed URLs don't restrict the HTTP verbs or headers needed.

For extreme cases like distributing massive datasets or game assets, some teams implement parallel chunk downloads. Split the file into parts, download 4-6 chunks simultaneously, then reassemble client-side. This can 3-4x download speeds by working around per-connection throttling. But the complexity is rarely worth it - most users are limited by their total bandwidth, not per-connection limits.

The pragmatic approach: serve everything through CDN with appropriate cache headers. Ensure range requests work for large files. Let the CDN and browser handle the optimization. Only consider exotic approaches like parallel downloads if you're distributing multi-gigabyte files and users complain about speeds despite good connectivity.

## 📝 Conclusion

Large blob handling is a pattern that appears in almost every system design interview involving user-generated content. When you hear "video uploads," "file sharing," or "photo storage," immediately think about bypassing your servers for the actual data transfer. The key insight is shifting from moving bytes through your infrastructure to orchestrating access permissions and managing distributed state.

In interviews, demonstrate that you understand both the performance benefits and the complexity trade-offs. Show you know when to use direct uploads (anything over 10MB) and when not to (small files, compliance requirements). Lastly, don't forget the state synchronization challenges. This is where many candidates stumble.

Answer the question below to find your gaps.

Get a quick-reference sheet for this topic, perfect for last-minute review.

## 🎓 Key Takeaways

- **Get your servers out of the byte path.** For files over ~10MB, don't proxy uploads/downloads through application servers — issue **presigned URLs** so clients talk directly to blob storage, and serve downloads from a **CDN**. Your server's job shifts from moving data to granting scoped, time-limited access.
- **Bake restrictions into the signature.** Presigned URLs should encode `content-length-range` and `content-type` conditions so a URL meant for a 5MB image can't be used to upload a 500MB video — this is also your first line of defense against storage-cost abuse.
- **Chunk big files for resumability.** S3 multipart, GCS resumable uploads, and Azure block blobs let clients re-upload only the failed parts (querying with `ListParts` and friends), and completed-part counts give you a free progress bar. Set lifecycle rules to purge incomplete uploads after 1–2 days.
- **Direct uploads create a distributed-state problem.** Metadata lives in your DB, bytes live in storage, and they update at different times. Don't trust the client's "done!" — let **storage event notifications** (SNS/SQS, Pub/Sub, Event Grid) confirm what exists, with a **reconciliation** job as a safety net for stuck `pending` rows.
- **The storage key is the join point.** Use a server-generated pattern like `uploads/{user_id}/{timestamp}/{uuid}`, never client-supplied keys, so storage events map cleanly back to the exact database row.
- **Know when NOT to use it.** Small files, synchronous validation (e.g. CSV header checks), compliance/data-inspection requirements, and instant-feedback UX all justify the traditional proxy approach.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: Storage, Signatures and Chunks

<details>
<summary><strong>Q1 · Mid</strong> · What is blob storage, and why not keep large files in your database?</summary>

Blob (object) storage such as S3, GCS or Azure Blob keeps each file as an **object under a key** in a bucket, read and written over HTTP. It is built for large bytes: capacity grows without planning, S3 is designed for 11 nines of durability, and it costs far less per gigabyte than database storage. Large binary values inside a database bloat backups and replication and slow queries down. So the database keeps the **metadata and the object's key**, and the bytes live in the bucket. For example, a `videos` row holds the title, owner and `storage_key`, and the 2 GB file sits in S3. A rough rule: over about 10 MB and never queried with SQL means blob storage.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · Users upload 2 GB videos through your API servers and the servers keep falling over. What do you change?</summary>

Stop proxying the bytes. The app server only checks the user and quota, then returns a **presigned URL** that lets the client upload straight to blob storage (S3, GCS, Azure). Application servers were acting as dumb pipes, adding latency and cost with no value. Downloads work the same way, served from a **CDN** with signed URLs. The server's role becomes access control, and it never touches the bytes.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What is a presigned URL, and how can a server create one without calling the storage service?</summary>

It is a URL that grants time-limited permission to upload or download one specific object, typically for 15 minutes to 1 hour. The server computes a signature over the request details (method, path, expiry) using its secret key, in memory, with no network call. When the client uses the URL, the storage service recomputes the signature with its copy of the credentials. If it matches and the URL has not expired, the request proceeds. On S3 a URL can last at most 7 days, and one signed with temporary credentials stops working when those credentials expire, whatever expiry you asked for.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · A 25 GB upload fails at 99%. How do you avoid starting over?</summary>

Use **chunked uploads**: S3 multipart (parts of at least 5 MiB except the last, each with its own presigned URL), GCS resumable uploads, or Azure block blobs. The storage service tracks which parts arrived. After a drop, the client asks which parts exist (`ListParts` in S3) and resumes from the first missing one. The client must keep the session identifier, such as the S3 upload ID. Completed parts also give a free progress bar.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · Walk through what happens when a user uploads a profile photo with a presigned URL.</summary>

1. The client asks your API for permission to upload.
2. The server checks the user and their quota, creates a row with status `pending` and a **server-chosen storage key**, and returns a presigned URL for that key.
3. The client sends the bytes straight to storage with a `PUT` to that URL.
4. Storage saves the object and publishes an **event notification** that carries the key.
5. A handler finds the row by key and marks it `completed`.
6. Readers fetch the photo through a CDN with a signed URL.

Your server touched only small requests, never the photo itself.

</details>

### 🔐 Why Bypass the Server

<details>
<summary><strong>Q6 · Senior</strong> · Anyone holding a presigned upload URL can use it. How do you stop it from being abused?</summary>

Bake restrictions into the signature: a size limit (on S3 that needs a presigned POST policy, not a PUT) and a `content-type` that allows only the expected type. A URL signed for a 5 MB image is then rejected for a 500 MB video. Keep the expiry short. Generate the storage key on the server and never accept client-chosen keys, which risk overwrites. Without a size limit, someone could upload terabytes on a URL meant for a small image and blow up your storage bill.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · How do CDN signed URLs differ from S3 presigned URLs, and when would you serve through a CDN?</summary>

The difference is **who validates the signature**. Storage validates an S3 presigned URL using your cloud credentials. CloudFront validates its signed URLs and cookies at the edge with a public key, while you keep the private key, so it never calls back to your servers. Direct storage access is simpler and cheaper for infrequent downloads. A CDN costs more but is much faster for popular files, such as a Sydney user pulling from a Virginia bucket at about 200 ms per request against single-digit milliseconds from an edge cache.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · You serve a private video as HLS, which is hundreds of small segment files. Signed URLs or signed cookies?</summary>

**Signed cookies.** One cookie, set after you check the user's access, covers every file under a path, so the player can fetch the playlist and all its segments without you signing each URL. Signed URLs fit a **single file**, such as one installer download, or a client that cannot store cookies. CloudFront recommends exactly this split. If a request carries both, the signed URL wins.

</details>

### 📦 Large Files and Resumability

<details>
<summary><strong>Q9 · Mid</strong> · What happens at the end of a multipart upload, and what operational problem do unfinished uploads cause?</summary>

The client calls a **completion endpoint** with each part number and the ETag (and checksum) S3 returned for it, and the storage service stitches the parts into one object. Until that succeeds, parts are stored and billed but no file is readable. Abandoned uploads keep costing money, so set a **lifecycle rule** (`AbortIncompleteMultipartUpload` on S3) to delete incomplete uploads after a day or two.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Downloads of 5 GB files are slow and restart when the connection breaks. How do you improve it?</summary>

A CDN fixes geography but not a long single transfer. Use **range requests**, where the client fetches byte ranges such as `bytes=0-10485759`, tracks completed ranges, and requests only the missing ones after reconnecting. Browsers and download managers do this if storage and CDN support ranges, and they do. Make sure signed URLs do not restrict the HTTP verbs or headers needed. Parallel chunk downloads can raise speed 3 to 4x against per-connection throttling, but the complexity is rarely worth it.

</details>

<details>
<summary><strong>Q11 · Staff</strong> · A user uploads a single 200 GB file to S3. How do you choose the part size?</summary>

Start from the limits: parts are **5 MiB to 5 GiB** (the last part can be smaller) and an upload can have at most **10,000 parts**. So the part size must be at least 200 GB divided by 10,000, about 20 MB, or the upload runs out of part numbers. Above that floor it is a trade-off. Larger parts mean fewer requests and less overhead. Smaller parts mean less to resend when a part fails, and more pieces to upload in parallel. Pick a size comfortably above the floor and upload several parts at once, so the transfer is fast and a failed part is cheap to redo.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · How do you know the bytes that landed in S3 are the bytes the client sent?</summary>

Use **checksums**. The client computes a checksum of each part or of the whole file (CRC64NVME by default in AWS SDKs, or CRC32C, SHA-256 and others) and sends it with the upload. S3 computes its own checksum and **rejects the upload before storing it** if they differ. The AWS SDKs do this automatically. Store the checksum in your metadata row as well, so later reads or a reconciliation job can verify the object.

</details>

### 🔄 Keeping State in Sync

<details>
<summary><strong>Q13 · Senior</strong> · The client uploads straight to S3. How does your database learn the file is really there?</summary>

Do not trust the client's "upload complete" call. It can be lost, sent early, or faked. When you issue the presigned URL, insert a row with status `pending` and the server-generated `storage_key`. S3 then publishes an **event notification** (to SNS, SQS or Lambda) that includes the object key, so you find the exact row and mark it `completed`. Notifications are delivered at least once and usually within seconds, so make the update idempotent: setting `completed` twice must be harmless. The storage service confirms what exists, and the client is out of the trust path.

</details>

<details>
<summary><strong>Q14 · Staff</strong> · Storage events can be delayed or lost. How do you keep metadata and storage consistent?</summary>

Treat events as the primary path and add **reconciliation** as a safety net. A periodic job finds rows stuck in `pending` and checks storage: if the object exists it moves to `completed`, and if the upload is orphaned or expired it moves to `failed`. The `status` column is a small state machine that both the event handler and the reconciliation job can advance. The cost is a short delay in status updates, which is cheaper than proxying gigabytes.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · Why keep file metadata in your database and not in object tags, and how do you tie the two together?</summary>

Object tags are limited (S3 allows up to 10 tags per object, with values up to 256 characters) and cannot answer queries like "all PDFs uploaded by user X last week". Keep rich metadata in the database and link it with the **storage key**, built on the server from a pattern such as `uploads/{user_id}/{timestamp}/{uuid}`. Storage events carry that key, so each event maps to one row. Create the row with `pending` when you hand out the URL, before the file exists.

</details>

### 🛡️ Judgment Calls

<details>
<summary><strong>Q16 · Staff</strong> · How do you stop a user from uploading malware and sharing the link immediately?</summary>

Never let uploads be reachable straight away. Send them to a **quarantine bucket**, run virus scans, content analysis, file-type checks and size checks, and only then move the file to the public bucket and set the database status to available. This is sturdier than detecting abuse in real time. Even if someone bypasses rate limits, they cannot use the file until it is approved, and the delay makes automated attacks harder to tune.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · When would you not use presigned direct uploads, and what do you do instead?</summary>

Skip the pattern for files under about 10 MB, where the extra round trip is not worth it. Proxy through your servers, ideally in chunks, when you must validate before accepting (for example CSV headers), when compliance requires scanning or inspection before storage (credit card numbers, HIPAA), or when the UX needs an instant result from the file, such as face detection while a profile photo uploads. Each case needs the server to see the bytes as they flow.

</details>

### 🪤 Spot the Mistake

Each claim below is common in tutorials and interview answers, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "S3 is eventually consistent, so a read right after an upload might not find the file."</summary>

This is outdated. Since December 2020, S3 gives **strong read-after-write consistency** for PUTs and DELETEs in every Region, for new objects and overwrites alike. Once the upload returns success, a GET or LIST sees it. Any lag you see now comes from your own system, such as a metadata row still waiting for its event notification.

</details>

<details>
<summary><strong>M2</strong> · "Put <code>content-length-range</code> on the presigned PUT URL to cap the file size."</summary>

On S3, `content-length-range` is a condition in a presigned **POST** policy. A presigned PUT can only pin headers you sign, such as an exact `Content-Length`. Use a presigned POST when you need a size range, or sign the exact size the client declared. Google Cloud Storage is different: it has an `x-goog-content-length-range` header for PUT requests.

</details>

<details>
<summary><strong>M3</strong> · "S3 event notifications arrive exactly once and in order."</summary>

They are delivered **at least once**, usually in seconds but sometimes a minute or more later, and not necessarily in order. The event carries a `sequencer` value you can compare to order events for the same key. Make the handler idempotent, and keep a reconciliation job for events that arrive late.

</details>

<details>
<summary><strong>M4</strong> · "A presigned URL is single-use, so a leaked one does little harm."</summary>

A presigned URL works for **anyone who holds it, as many times as they like, until it expires**. Most key-based schemes cannot limit the number of uses. Keep expiry short, scope each URL to one server-chosen key and one operation, and add size conditions so a leaked upload URL cannot be used to fill your bucket.

</details>

<details>
<summary><strong>M5</strong> · "Give each user their own folder, like <code>uploads/user123/</code>, and each user gets separate S3 throughput."</summary>

S3 does not treat `/` as special. A prefix is just the leading characters of the key, and S3 grants at least 3,500 writes or 11,000 reads per second per **partitioned** prefix, splitting busy prefixes gradually as traffic grows. Until it does, clients see `503 Slow Down` and must retry. Folder-like paths do not raise the limit on their own. Spreading keys across many prefixes, for example with a hash character at the start, does.

</details>

### 📖 Sources

- Amazon S3 User Guide, [Presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html), [Multipart upload](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html) and [its limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html), [Checking object integrity](https://docs.aws.amazon.com/AmazonS3/latest/userguide/checking-object-integrity.html) and [Optimizing performance](https://docs.aws.amazon.com/AmazonS3/latest/userguide/optimizing-performance.html). Cover the 7-day expiry cap, part sizes and the 10,000-part limit, ETags on completion, abort lifecycle rules, upload checksums and per-prefix request rates.
- Amazon S3 User Guide, [Event notifications](https://docs.aws.amazon.com/AmazonS3/latest/userguide/EventNotifications.html) and [their message structure](https://docs.aws.amazon.com/AmazonS3/latest/userguide/notification-content-structure.html), plus the AWS News Blog post [Amazon S3 Update: Strong Read-After-Write Consistency](https://aws.amazon.com/blogs/aws/amazon-s3-update-strong-read-after-write-consistency/). Cover at-least-once delivery, timing, the `sequencer` field and the 2020 consistency change.
- Amazon Web Services, [CloudFront: Decide to use signed URLs or signed cookies](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-choosing-signed-urls-cookies.html) and [Boto3 generate_presigned_post](https://boto3.amazonaws.com/v1/documentation/api/latest/reference/services/s3/client/generate_presigned_post.html). Explain when signed cookies beat signed URLs (HLS video is the example) and show `content-length-range` as an S3 POST policy condition.
- Google Cloud, [XML API headers](https://cloud.google.com/storage/docs/xml-api/reference-headers). Documents the `x-goog-content-length-range` header that lets a Cloud Storage PUT enforce a size range.
- Microsoft Azure Architecture Center, [Valet Key pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/valet-key). The general pattern behind presigned URLs, including short validity periods and the fact that most keys cannot limit size or number of uses.

## 📚 Related Concepts

- [Caching](../../CoreConcepts/Caching.md) — CDN and edge caching that make signed-URL downloads fast worldwide.
- [Networking](../../CoreConcepts/Networking.md) — HTTP PUT/GET, range requests, and signed headers underpinning direct transfers.
- [Kafka](../DeepDives/Kafka.md) — the messaging layer pattern behind storage event notifications and async processing pipelines.
- [Managing Long-Running Tasks](ManagingLongRunningTasks.md) — post-upload workflows like transcoding, thumbnailing, and virus scanning.
- [Real-Time Updates](Real-TimeUpdates.md) — pushing upload progress and completion status back to the client.
- [YouTube](../ProblemBreakdowns/Youtube.md) · [Instagram](../ProblemBreakdowns/Instagram.md) · [Dropbox](../ProblemBreakdowns/Dropbox.md) — canonical breakdowns that apply this pattern end-to-end.
