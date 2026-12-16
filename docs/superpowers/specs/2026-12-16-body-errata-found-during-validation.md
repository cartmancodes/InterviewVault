# Page-body errors found during question validation

**Date:** 2026-12-16

While validating the practice-question banks, reviewers recorded factual problems in page bodies. Bodies were out of scope for that pass, so none of these are fixed yet. Every bank answer was checked so that none of them repeats an error listed here. Line numbers refer to the page as it stood during review and may have drifted.

Task → collection: 1–3 Deep Notes (`LLD/CoreConcepts/`), 4 Concepts, 5–6 Deep Dives, 7 In a Hurry, 8 Patterns, 9 In the Wild, 10–12 Problem Breakdowns, 13–15 Interview Answers (`LLD/questions/`).

## Task 1

- ConsistentHashing.md:31, 216 (also repeated in the summaries at 865, 908, 930-931, 1018, 1038): "90% of data moves" is presented for the 3→4 TicketMaster example (lines 195-216). CoreConcepts.md:688 has the same claim. For 3→4 it is about 75% (N/(N+1)). 90% fits 10→11.
- ConsistentHashing.md:143, 158: `987654 % 3 = 1`. It is 0, since the digit sum 39 is divisible by 3.
- ConsistentHashing.md:181, 203: `hash(1234) % 4 = 0` with hash = 987654. 987654 % 4 = 2. The implementer did not flag this one.
- ConsistentHashing.md:755: `consistent_hash $request_uri;` is not an Nginx directive. The real one is `hash $request_uri consistent;`.
- ConsistentHashing.md:694-700, 704: "Cassandra by default assigns 256 vnodes". That was true before 4.0. Since 4.0 `num_tokens` defaults to 16, with the token allocation algorithm.
- ConsistentHashing.md:800: "AWS ALB ... support consistent hashing for session affinity". ALB stickiness is cookie-based, not consistent hashing. GCP (ring hash or Maglev) and Nginx (`hash ... consistent`) do support it.
- CoreConcepts.md:967-968: the latency chart says HDD seek (2ms) is "4x slower" than network within the DC (0.5ms). The network is 4x faster, so the arrow or label is reversed.
- CoreConcepts.md:794: the mindmap lists "Kafka partitions" under consistent hashing. Kafka's default partitioner is `murmur2(key) % numPartitions`, which is modulo, not a ring.
- CoreConcepts.md:830: "Redis Sentinel" is labeled CP. Async replication means failover can lose acknowledged writes, so it is not CP. MongoDB as CP is the usual simplification.
- CoreConcepts.md:1090-1092: the "production" latency table is pessimistic. Same-AZ Redis is typically sub-ms to 1ms, and a Postgres indexed read on a buffer-pool hit is typically well under 5ms. This is a judgement call, so I only note it.
- Caching.md:727: "Redis default eviction policy" (for LRU). The Redis default `maxmemory-policy` is `noeviction`.
- Caching.md:1176: the comment says "±10% random jitter", but the code adds 0 to +10% (`randint(0, base_ttl // 10)`). Line 1185 also says 10-20%.
- Caching.md:1252: RDB snapshot restore is called "Instant". Loading is fast but not instant for large datasets, and the data is as stale as the snapshot.

No bank answer now repeats any of these claims. I grepped the banks for 987654, 256, nginx, Kafka, Sentinel and "page's figure".

## Task 2

- `LLD/CoreConcepts/DataIndexing.md:969`: "Most selective columns first (highest cardinality)" for composite indexes. The correct rule is equality columns before range or sort columns, and selectivity is secondary. The page's own `(user_id, created_at)` example follows the equality-then-range rule.
- `DataIndexing.md:1316`: "Default fill factor = 100%". The PostgreSQL B-tree default is 90 (100 applies to heap tables). The heading's "reserves space … for future updates" framing is also loose for B-trees.
- `DataIndexing.md:752`: the table says Quadtree is best for "Dynamic data". Quadtrees suit uneven density, but high-churn moving points (for example the drivers in the line 757 use case) cost frequent node splits and merges. Geohash or H3 cells are the usual choice for frequently updated locations.
- `DataIndexing.md:1284, 1360, 1362`: these figures are unsourced and could not be verified: GitHub/GitLab "30-40% unused indexes, 15-20% write gain", the "GitHub (2014)" outage on `pull_requests.head_sha`, and Shopify 500ms→3ms. Also `:1184` (Shopify partial index) and `:1352` ("10 indexes 5x slower", which Q17 still cites as "the page cites", hedged with "can be").
- `LLD/CoreConcepts/DataModelling.md:1062`: "GDPR requires data retention periods". This is misleading. GDPR's storage-limitation principle and right to erasure push toward deletion, and retention duties come from other laws (tax, finance, health).
- `DataModelling.md:1027`: "UUID v7 … Available in PostgreSQL 17+". Native `uuidv7()` arrived in PostgreSQL 18. PostgreSQL 17 needs an extension.
- `DataModelling.md:1088, 1099`: "Add column nullable (instant, no lock)". It still takes a brief ACCESS EXCLUSIVE lock and can queue behind long transactions. `ALTER COLUMN … SET NOT NULL` scans the whole table under that lock, and the safe route is `CHECK … NOT VALID` plus `VALIDATE`.
- `LLD/CoreConcepts/DistributedLocking.md:192-197`: the heartbeat renewal does GET then EXPIRE non-atomically, so it can extend another client's lock. It should be a Lua compare-and-expire.
- `DistributedLocking.md:362` (`write_with_fence`): the max-token check and the write are not atomic. The check must be a conditional write in the store.
- `DistributedLocking.md:464` ("Stripe … store idempotency keys in PostgreSQL") and `:61`, `:705`: unverified. The well-known PostgreSQL implementation is Brandur Leach's "Stripe-like idempotency keys in Postgres" article, not a documented description of Stripe's own store. `:61` also says the keys are "backed by distributed locks", which is unsourced.
- `DistributedLocking.md:62, 706`: "Airbnb … Redis Redlock" is unsourced.
- `DistributedLocking.md:653`: the Redlock row ("~5ms, Stronger, Most distributed locks") conflicts with the Kleppmann note at `:317` and with the decision tree at `:634`.
- `DistributedLocking.md:317`: the Kleppmann critique is summarised as "process pauses combined with clock skew". His argument is two separate points: no fencing token, and dependence on timing assumptions.
- `DistributedLocking.md:709`: "Kafka … ZooKeeper (migrating to KRaft)" is outdated. Kafka 4.0 (2025) removed ZooKeeper, so it is KRaft only.
- `DistributedLocking.md:606`: "Lock per row might miss conflicts" is thin. The real issue is invariants that span several rows. Q6 inherits this wording, but it is not wrong as an answer.

## Task 3

- Networking.md:1123 says keepalive drops after 6 failures "(60s total)". Detection actually takes 60s idle + 6 × 10s = 120s.
- Networking.md:1113–1115 says "TIME_WAIT: ... default 60s" above `tcp_fin_timeout`. `tcp_fin_timeout` governs FIN_WAIT_2, not TIME_WAIT, which is fixed at 60s on Linux. `tcp_tw_reuse` only helps outbound connections.
- Networking.md:321 and :1331 say NY to London has a "minimum ~80ms just from the speed of light". The fiber physics floor is about 56ms RTT. 80ms is a typical observed RTT, not a physical minimum.
- Networking.md:1248 says "A 1 Tbps attack hits one PoP". A distributed attack is spread across many PoPs by anycast, and that spreading is the main benefit.
- Networking.md:989 says HTTP/1.1 "opens a new TCP connection per request". HTTP/1.1 connections are persistent by default. The real limit is one in-flight request per connection, with no multiplexing.
- Networking.md:311 and :314 say L4 has "SSL Termination: No" and that WebSockets "typically need Layer 4". Some L4 balancers terminate TLS, and L7 balancers routinely proxy WebSockets. This one is minor, and bank Q9 and Q10 are worded correctly.
- Sharding.md:1122: the gh-ost comment says "shadow table + triggers". gh-ost is triggerless and reads the binlog; triggers are pt-online-schema-change's method. gh-ost is also a schema-change tool, not a resharding tool.
- Sharding.md:1165 says "NO DATA MOVES ... Just update the routing table" when a machine is added. The reassigned logical shards' data must still be copied to the new machine.
- Sharding.md:395: the range-scan diagram's note routes 500K–600K to Shard 1, which is correct, but the participant is declared as `S2 as Shard 2 (1M-2M)`.
- Sharding.md:1356 (Decision Matrix) recommends `timestamp` with range sharding for time-series logs. That contradicts the page's own anti-pattern at :1228 and :293 (created_at hotspot).
- Sharding.md:25 and :1257 give "Single DB maxes at 256TB" as the shard trigger, while :1278 says 25TB needs sharding. The two contradict each other, and 256TB is far beyond any practical single-node limit.
- Sharding.md:1067–1069 gives Discord's partition key as `channel_id` alone with a "time-ordered UUID" clustering key. The real key is `(channel_id, bucket)`, and message IDs are Snowflakes.
- Sharding.md:1146 says "10x more logical shards than machines", but the diagram shows 256 logical shards on 4 machines (64x). This one is minor.

## Task 4

- DatabaseIndexing.md:381 says `LIKE '%x%'` "gets exponentially slower as your text content grows". The cost grows linearly with total text size.
- DatabaseIndexing.md:256 says "hash indexes tend to be larger than B-trees". This is not generally true. PostgreSQL hash indexes store only 4-byte hash codes and are often smaller than B-trees on wide keys.
- ConsistentHashing.md:212 says DynamoDB promotes a replica "via a consensus algorithm like Raft". DynamoDB's published design uses Multi-Paxos for leader election in each partition's replication group.
- CapTheorem.md:123 (diagram) and :219 (Key Takeaways) list "DynamoDB (multi-AZ)" as the availability-first option. Every table is multi-AZ (three AZs). The real availability levers are eventually consistent reads and global tables. The Related Concepts bullet at :309 repeats it.
- Sharding.md:44 says "you have only one real option: split your data". This overstates it: vertical scaling, read replicas and caching come first, and the page's own Key Takeaways say so.
- Sharding.md:99 says creation timestamps "can work" as a shard key, but :113 and :151 list `created_at` as a bad key. The two passages contradict each other.
- Sharding.md:272 says DynamoDB "splits/merges partitions". DynamoDB never merges partitions.
- Sharding.md:293 treats 25TB as a sharding trigger, while NumbersToKnow.md (Key Takeaways, :221-224) puts the single-instance ceiling at 64 TiB and the trigger near 50 TiB. This is a cross-page inconsistency.
- DataModeling.md:166 says "LinkedIn and Twitter use SQL for their core relationship data". LinkedIn uses its own graph store (LIquid). Twitter's FlockDB sat on MySQL, so only half the claim holds.
- NetworkingEssentials.md:668 says "2/3 the speed of light in a vacuum, which is approximately 200,000 km/s" and "a round trip between New York and London (about 5,600 km)". The figures are ambiguous: 200,000 km/s is the speed in fiber (vacuum is about 300,000 km/s), and 5,600 km is the one-way distance. The 56 ms result is correct.

## Task 5

- Elasticsearch.md:515: says default scoring is "closely related to TF-IDF". The default has been BM25 since ES 5.0.
- Elasticsearch.md:583 vs 586: "you don't miss any documents" contradicts "risks missing documents". Without a PIT, search_after can skip or repeat documents when the data changes.
- Elasticsearch.md:728: says "`Y` replicas → `X * Y` TPS". A primary plus Y replicas is Y+1 copies, and replicas add no write throughput.
- Elasticsearch.md:724 (and 696): "the ideal query never reaches the fetch phase" is overstated. Any query that returns hits runs a fetch phase. Only size-0 or aggregation queries skip it.
- Flink.md:391: says slots default to the core count. The default `taskmanager.numberOfTaskSlots` is 1.
- Flink.md:211: "No Watermarks… process events as they arrive" is misleading. With no watermarks, event-time windows never fire.
- Flink.md:415–419, 435: uses the legacy backend names (Memory/FS/RocksDB, replaced by HashMap/EmbeddedRocksDB since 1.13), and says checkpoints are fetched "from the state backend (memory, filesystem or RocksDB)". Checkpoints live in durable checkpoint storage.
- Cassandra.md:256: says long-offline nodes are fixed by "read repairs". This needs anti-entropy repair (`nodetool repair`).
- Cassandra.md:170: "no transaction support" leaves out lightweight transactions (Paxos CAS).
- Cassandra.md:212: "reads SSTables newest to oldest to find the latest data" simplifies the real path, which merges cells by timestamp across SSTables.
- Dynamodb.md:336: "tolerates loss of a single node or AZ without… blocking writes". Losing the leader briefly blocks writes until the new leader is elected.
- DataStructuresForBigData.md:313: "pseudo-counter in 16 bits". Redis LFU uses an 8-bit log counter plus 16 bits of decay time in the 24-bit LRU field.
- Not reproduced: the implementer's "Dynamodb Tables line duplicated" claim. "top-level data structure" appears once, at line 64.

## Task 6

- TimeSeriesDatabases.md:223: "5-minute rollup, 288x less data than the raw 10-second data". It is 30x (300 s / 10 s). 288 is the number of 5-minute points per day.
- Postgresql.md:290 vs 305/309: simple inserts are given as "~5,000 per second per core" at :290 (and :242, :880) but as "a single node can handle around 5k writes per second" at :305/:309. These disagree by roughly the core count.
- Postgresql.md:209-217: the covering index `ON posts(user_id) INCLUDE (title, created_at)` covers the columns but cannot supply `ORDER BY created_at DESC`, because INCLUDE columns are not ordered keys. It needs `(user_id, created_at DESC) INCLUDE (title)`. The bank's Q3 already gives the correct form.
- Zookeeper.md:467: "a new leader election occurs automatically by promoting the follower with the highest ID". This contradicts the page's own :371. ZAB prefers the most up-to-date history (highest zxid) and uses server ID only as a tie-break.
- Zookeeper.md:157 vs :423/:476: the kazoo sample uses `timeout=3.0` while the prose says "typically 10-30 seconds". With the default tickTime of 2000 ms the server's minimum session timeout is 4 s, so 3.0 would be raised to 4 s.
- VectorDatabases.md:163, :373, :410: "HNSW roughly 2x the memory of raw vectors" / "HNSW roughly doubles it". The edge overhead is about M×2 neighbor IDs per vector at layer 0, a few hundred bytes. For 1536-dimension float32 vectors (6 KB) that is a few percent, not 2x. Only low-dimension vectors approach a large overhead.
- VectorDatabases.md:64/:371/:408 (minor): "typical 128–1536 dimensions" sits beside a cited 3072-dimension model. This is not wrong, just loose.

## Task 7

- KeyTechnologies.md:238: Kafka "allow[s] ... ordering based on a specified priority or time". Kafka orders by offset within a partition only, with no priority ordering.
- KeyTechnologies.md:269: the lock is taken with "set the value to `locked`" and released with "set it to `unlocked`". This needs an atomic SET NX with TTL and an owner-checked delete. As written, a slow holder can release another holder's lock.
- KeyTechnologies.md:219 and CoreConcepts.md:65: "For WebSockets, you typically need Layer 4". This is a preference, not a requirement. L7 balancers proxy WebSockets.
- KeyTechnologies.md:153: S3 "can handle an unlimited number of requests". S3 has per-prefix request-rate limits (on the order of thousands of requests per second per prefix).
- KeyTechnologies.md:69: indexes "implemented using a B-Tree or a Hash Table". This is a simplification. B-tree dominates, and hash indexes are niche.
- CoreConcepts.md:182: "Memcached and Redis Cluster use [consistent hashing]". Redis Cluster uses fixed hash slots, and Memcached does it client-side.
- CoreConcepts.md:162: hash-based sharding "use[s] modulo to pick a shard ... avoids hot spots". Modulo contradicts the page's own consistent-hashing section (resharding cost), and hashing does not avoid single-hot-key spots.
- CommonPatterns.md:135: workflow engines guarantee "exactly-once execution". Engines persist workflow state durably, but activities and steps are retried at least once, so steps must be idempotent.
- CommonPatterns Pattern Selection mermaid uses node id `LR` inside `graph LR`. It renders, but it is confusing (implementer's note, confirmed).

## Task 8

- ScalingWrites.md:307 says "Redis' default configuration is to flush writes to disk every 100ms". In fact, AOF is off by default (RDB snapshots are the default). When AOF is on, the default `appendfsync` is `everysec`, which syncs once a second.
- Multi-StepProcesses.md:213 and :384 refer to "Temporal's TypeScript SDK", but the code shown is Python (`@workflow.signal`, `workflow.patched`).
- HandlingLargeBlobs.md:94–97 presents `content-length-range` as a presigned-URL condition. On S3 it is a presigned POST policy condition only.
- HandlingLargeBlobs.md:269 says "10 tags with 256 characters each". S3 allows 10 tags per object, with keys up to 128 and values up to 256 characters.
- Real-TimeUpdates.md:652 says "Redis cluster ... sharding the subscriptions by their key". This is true only of sharded pub/sub (Redis 7+). Classic cluster PUBLISH is broadcast to every node.
- ScalingReads.md:394 says "read traffic grows exponentially faster than write traffic". This is loose wording, not a technical claim.

## Task 9

- HowWeRanSparkOnKubernetes.md:3, :526, :530, :731: "cost 74%" / "about a 74% reduction". 8.0 → 2.4 CPU-hours is 70%, and the table at :524 says ~70%. No bank answer uses 74% now.
- HowWeRanSparkOnKubernetes.md:3 vs :31: the overview names four gaps (ownership, exit-code, observability, templating). The TLDR says "left four things undone" but lists three, because ownership and the green exit are folded into one clause.
- HowWeRanSparkOnKubernetes.md:3, :31, :504: Project A is called "four-stage" and the heading says "four stages at 500k", but the table at :508–510 shows three stages. The TLDR's "raw → enriched → normalized → regulatory → ARM" has five names and four arrows, so the count depends on how you read it.
- HowWeRanSparkOnKubernetes.md:31, :144, :508 vs :50: the 500k run uses 48 GB × 6 executors with 2 cores in the TLDR, the submit command and the results table, but the scaling table shows 50 GB with 3 cores. The bank uses only 48 GB (Q13), which matches the submit command.
- HowWeRanSparkOnKubernetes.md:514: "within 15% of each other on wall clock". 35 vs 42 min is 17% (of 42) or 20% (of 35).
- WhyOurEksPodsKeptGettingOomKilled.md:144: "256 KiB everywhere through 3.10". CPython 3.10 moved pymalloc arenas to 1 MiB on 64-bit, so it should say "through 3.9". No bank answer cites arena size.
- TwoTierCacheWithVersionedKeys.md:99, :414: "maxmemory-policy must be allkeys-lru" is a design concern rather than a factual error. Under allkeys-lru the version counters are evictable, and an evicted counter restarts at 1 and can collide with orphaned entries still inside their 25 h TTL. Bank Q4 now notes this.
- HowDiscordMovedTrillionsOfMessagesToScylladb.md:179: typo "wen't". Also :218: "at most one database read per service instance" is loosely worded. Routing makes it one in-flight read per message.

## Task 10

- Bitly.md:425 and Key Takeaways Bitly.md:451: "If Redis fails before replicating the latest counter, you might lose a few values ... acceptable". With async replication the promoted replica has an older counter, so values are re-issued (duplicates, whole 1000-value batches with counter batching), not lost. Only the UNIQUE constraint catches it, and only if the insert path retries.
- Chatgpt.md:208: "We reach for gRPC rather than something like Websockets on this internal hop ... whereas SSE is a text protocol meant for the browser edge" mixes WebSockets and SSE in one contrast; should compare gRPC against SSE/WebSockets consistently.
- FbPostSearch.md:365: "changes the semantics of the like counts within Elasticsearch" although the problem bans Elasticsearch; should say "within the likes index".
- FbPostSearch.md:371: capping each inverted index at 1k-10k items, as written, drops older posts from search and contradicts NFR 4 ("All posts must be discoverable"); the tail should spill to cold storage.
- GoogleDocs.md:197: "If we don't transform User B's edit, we'll end up with `Hello, world` instead of `Hello, world!`" has the strings swapped. Untransformed gives `Hello world!`; the intended result is `Hello, world` (consistent with GoogleDocs.md:189 and the sequence diagram).
- GoogleDocs.md:221 vs the OT example: CRDT example labels "Hello!" 0-based while the OT `INSERT(5)`/`DELETE(6)` example is 1-based. Minor, confusing.
- Instagram.md:389: "set it too low and we don't solve the write amplification problem, set it too high and we impact read performance" is reversed. A higher follower threshold means fewer skipped accounts (write amplification unsolved); a lower one means more read-time merging.

## Task 11

- JobScheduler.md:400-402: retries re-enqueue new messages with `DelaySeconds`, but the text says `ApproximateReceiveCount` and the DLQ track those retries. A new message's receive count restarts.
- JobScheduler.md:315: RabbitMQ TTL+DLX is presented without the head-of-queue expiry caveat.
- Leetcode.md:345 and 293: the worst case is 10s per submission, but a 5s timeout "meets the requirement". That timeout would fail correct but slow code. Leetcode.md:319: "a million records" conflicts with 100k users.
- MetricsMonitoring.md:247 vs 328-331: the retention tiers disagree (15d/90d/1y vs 2d/2wk/90d/2y).
- MetricsMonitoring.md:434: "50 billion series" should be 50 million (1,000×5×200×10×5).
- MetricsMonitoring.md:206: agents are "the standard pattern used by Datadog, Prometheus". Prometheus is pull-based.
- NewsAggregator.md:468: "50M peak requests" conflicts with the 10M used elsewhere.
- NewsAggregator.md:261: "Redis response times are typically under 200ms" (Redis is sub-millisecond, and 200ms is the whole budget).
- NewsAggregator.md:404-438: "10M concurrent users" is treated as 10M requests per second without stating it.
- OnlineAuction.md:269-271: `INSERT ... VALUES ... WHERE` is not valid SQL.
- OnlineAuction.md:340: the OCC step "if the update succeeds, write the bid record" is not in the same transaction.
- OnlineAuction.md:371: Kafka "received" ack is not tied to `acks=all`.
- OnlineChess.md:394 vs 410: player B is "200ms away" but then has a "median RTT around 100ms". Line 404 says the whole round trip is charged, but only `median_rtt / 2` is credited back.
- PaymentSystem.md:580: consumer groups do not give "exactly-once processing semantics".
- PaymentSystem.md:562: the "Stripe two-phase event model" claim is unsourced and emits an event before the DB write, which conflicts with the CDC design.
- PriceTrackingService.md:357: CDC is described as "database triggers fire and send events to Kafka". Standard CDC is log-based, and triggers cannot publish to Kafka directly.
- RateLimiter.md:364: "10M users" conflicts with the 100M DAU on line 69.
- RateLimiter.md:296: "`MULTI/EXEC` ensures no race conditions", right after lines 283-285 show it does not.
- RateLimiter.md:481: the Senior bar says "suggest MULTI/EXEC transactions".
- RateLimiter.md:384: "10 shards × ~100k ops = 1M rps" ignores the page's own 2 ops per check (line 370).
- RateLimiter.md:420: a "20-50ms" TCP handshake is only true over long distances.
- All pages: a stray "Answer the question below to find your gaps." line from the source site (for example JobScheduler.md:470, RateLimiter.md:487).

## Task 12

- Tinder.md:61, :289 use 100 swipes/user/day (2B/day), but :205 uses 200 (4B/day). Key Takeaways (:584) also cite ~4B/day.
- Tinder.md:321-329 puts a `SELECT` inside `BEGIN BATCH`. CQL batches accept only INSERT/UPDATE/DELETE. "Cassandra's single-partition transactions" (:293, :333) overstates what batches do, because they cannot read and then decide.
- Tinder.md:389: with only a periodic flush to Cassandra, a Redis node loss loses the unflushed swipes, not just "the ability to detect matches". Expiring old swipes from Redis also misses matches against old swipes unless the check falls back to Cassandra.
- Tinder.md:501 says the contains check routes to one partition by `swiping_user_id`. That conflicts with the deep dive at :293-299, which re-keys the swipes table by `user_pair`.
- Ticketmaster.md:190 and :321 set ticket status "sold", while :284 ("only has two states: available and booked"), :228 and :251 use "booked".
- Ticketmaster.md:370: "add their session ID to an `admitted:{eventId}` set with a TTL". A Redis TTL applies to the whole key, so admitted members cannot expire individually.
- Youtube.md:299: S3 emits the notification "exactly once per object". AWS documents S3 event notifications as delivered at least once.
- Yelp.md:453: pg_trgm is called a "full text search extension". It is trigram similarity, and Postgres full-text search is the built-in tsvector/tsquery. :461 repeats it ("full text search index"). :502 is loose in calling Elasticsearch's polygon feature "Geopoints" and linking geo_point docs.
- Strava.md:454-483: the time-range leaderboard reads every activity in the range from Redis and aggregates in application memory on each query. At about 100M activities/day this does not scale. This is a design weakness, not a factual error.

## Task 13

**Ad Click Aggregator**
- 89: the page says the processor "never blocks the redirect on a durable write", then that the 302 is returned only after the Kafka write. These contradict each other.
- 167: the 2 GB Redis figure ignores per-key overhead and calls click-time keys "impressions".
- 218 and 451 give allowed lateness as 30 min, but 385 gives 10 min.
- 330: "aggregation is stateless per window".
- 416: says cross-region duplicates dedup in per-region Redis and at the upsert. Wrong, as above.
- Kafka partition key appears three ways: diagram `adId+windowBucket`, Stage 3 `ad_id`, DD5/tips composite. Also `SET NX` runs before the Kafka write (the implementer flagged both; no bank answer repeats either).

**Bitly**
- 203 (and the HLD diagram and Expected Depth row): XOR with a secret does not make adjacent codes look random, and inflates the code length.
- 201: "four orders of magnitude" headroom is really about 3,500x.

**Distributed Rate Limiter**
- 314: 10 shards × 50–100K "covering well over 1M RPS" is wrong arithmetic.
- 115 and 475: `X-RateLimit-*` headers are not standardised in RFC 6585, which defines only status 429. They are de facto headers (IETF draft).
- Lua script `ts` vs `last_refill`, and ARGV `now` vs Redis `TIME`: minor, flagged by the implementer.

**Dropbox**
- 253: 5 MB parts exceed S3's 10,000-part limit for 50 GB files.
- 302: ETag comparison does not catch corruption in transit.
- DD1 upload-time arithmetic (implementer flag): 50 GB at 100 Mbps is about 67 minutes, not 55.
- Cross-user hash dedup has no proof of possession.

**FB Live Comments**
- 168: 50 ms polling for 1M viewers is 20M req/s, not 500M/hour.
- 334: Tokyo to us-east-1 is ~150 ms round trip, not one way.
- 326: 64 KB per connection is pessimistic, because Linux allocates socket buffers on demand.
- 468: Insider Tips says sample 1% to the DB, which contradicts the HLD's "persist every comment" design.
- Mixed units in DD3 thresholds (implementer flag).

**FB Post Search**
- ~250: "Consistent hashing (used natively by Redis Cluster)" is wrong. Redis Cluster uses hash slots.
- LTRIM cap is 10k in one place and 1k in another, and the "atomic" Debezium wording (implementer flags; the bank avoids both).

**Facebook News Feed**
- 434–448 (DD7): the scenario has page 2 sent with cursor=T100 while the query already bounds `createdAt < cursor`. A T110 post could not appear, so the problem only exists if the live query ignores the cursor.
- The tradeoff matrix lists hybrid write latency as "O(1) — always" next to "O(followers) async" for fan-out on write. That is inconsistent framing.
- The celebrity threshold is 1M in DD2 and 100K in Stage 4. This is illustrative, so minor.

**Google Docs**
- 400 and 494: "snapshot every 1,000 ops at 10,000 ops/hour → up to 6 minutes of replay" confuses the op arrival interval with replay time. Replaying ≤1,000 ops takes well under a second.

## Task 14

1. LeetCode, Deep Dive 3 (~L286–289): the score is encoded as `problems_solved * -1e12 + penalty_timestamp_ms` with "ZRANGE gives the correct ordering", but reads use `ZREVRANGE`/`ZREVRANK`, which returns worst-first. The insider tip (~L489) uses the opposite, consistent encoding. An epoch-ms penalty (~1.7e12) also exceeds the 1e12 multiplier. "ZREVRANGE … O(log N)" should be O(log N + M).
2. LeetCode, RLIMIT_AS tip (~L454): "a program can SIGSEGV … if it touches pages that exhaust physical memory first" is misleading. Exhausting physical memory triggers the OOM killer, not SIGSEGV.
3. Local Delivery, Deep Dive 1 (~L222): the three-stage filter puts the Haversine bounding-box prefilter after `ST_Contains`, yet says its job is to limit polygon tests. It must come first.
4. Local Delivery, Deep Dive 2 (~L234): "soft-reserves items by decrementing a `reserved` counter". The state diagram says `reserved++`. The final `UPDATE … WHERE available > 0` also ignores outstanding reservations. The HLD single-transaction decrement and the reserve/commit flow (which depends on out-of-scope payment) are not reconciled. SQL uses `sku_id` while the entities use `itemId`.
5. Instagram, Deep Dive 2 (~L241) and the insider tip (~L437): "raising the threshold temporarily reduces write pressure" is backwards. Raising the follower cutoff fans out more accounts. Lowering it, which sends more accounts to pull, reduces write pressure. The bank words this correctly.
6. Online Auction, Deep Dive 5 (~L413): the write order is Lua accept → Kafka `acks=all` → ACK. The page never says what happens to Redis state when the publish fails, or that a new primary must finish its Kafka replay before serving bids. Deep Dive 1 says Lua runs "single-threaded per key" (it is atomic per instance). Deep Dive 4 does not say the closer must re-check an `end_time` extended by soft close (the ZSET score goes stale). The fanout estimate of "a few megabits per event" is about 10× low for tens of thousands of connections × a few hundred bytes.
7. Payment, ledger callout (~L373): "not `NUMERIC(18,4)`" is justified by float inexactness, but NUMERIC is exact. The API lists `PENDING|AUTHORIZED` while the state machine starts at `initiated`. "Sum to zero is enforced with a check constraint" is wrong, because a row-level CHECK cannot enforce a cross-row sum. The Adyen webhook HMAC is described as SHA-512, but Adyen uses HMAC-SHA256. Stage 2 says to "query Stripe by idempotency key", which Stripe does not support. The outbox tip (~L635) says "published exactly once", which contradicts the at-least-once deep dive. The currency tip says float addition is "not commutative" (it is commutative; the error is representation, and floats are not associative).
8. Price Tracking, Deep Dive 4 (~L357, L364): `ZRANGEBYSCORE watchers:{id} 0 {new_price}` returns watchers whose target is at or below the new price, the opposite of the text. It should be `{new_price} +inf`. Deep Dive 6 says tentative samples are "visible in the chart", while the Deep Dive 2 state diagram writes only Confirmed rows. Deep Dive 2's in-place `last_seen_at` update contradicts the "append-only, never update" rule in Deep Dive 5.
9. Metrics, Deep Dive 4 (~L178): the HA dedup fingerprint includes `firing_start_time`, which two independently ticking evaluators may not agree on. Alertmanager dedups on the label-set fingerprint.
10. News, Deep Dive 1 and 2 (~L203, ~L229): "storage linear in cluster count rather than article count" is overstated, since a fingerprint, summary and entities are kept per article. A single 16-bit-prefix SimHash bucket misses near-duplicates that differ in the prefix.
11. Job Scheduler, Deep Dive 4 (~L188): marks the job "RUNNING" before enqueue, while the HLD uses DISPATCHED and then a worker CAS to RUNNING. This is a naming inconsistency. The DST insider tip says "store all schedules in UTC, convert to local only for display", which drops the need to keep the tz with the cron rule (Deep Dive 6 gets this right).

None of these errors is repeated in any bank answer after my fixes.

## Task 15

## Final review

- `LLD/SystemDesign/ProblemBreakdowns/Bitly.md:269` (breakdown, not the answers page): "apply a reversible transformation (like XOR with a secret key)" to hide sequential codes. XOR flips the same bits every time, so neighbouring counters still give neighbouring codes. **(fixed)**: the body now recommends a keyed bijective shuffle such as a small Feistel cipher and says why plain XOR is not enough. The answers-page claim at `Design Bitly.md:203` is still open.
- `LLD/CoreConcepts/Sharding.md:762`: "Database auto-splits hot shards (MongoDB, Vitess)". MongoDB splits chunks automatically, but Vitess resharding is operator-driven, as the page's own table at :1013 says.
- `LLD/questions/Design Ticketmaster.md:556`: "slight intentional overselling is standard practice" for general admission. This is not well established for concerts, because GA capacity is usually a licensed safety limit. At most some promoters model a no-show buffer within venue limits.
- `LLD/SystemDesign/CoreConcepts/NumbersToKnow.md:178` and Key Takeaways `:222`: the 100k × 100k leaderboard "fits in ~400GB" in one cache, with no sharding. 400 GB is the raw entry size only. Redis sorted-set entries carry roughly 2–3x skiplist and dict overhead, and one single-threaded Redis near 1 TB is not a recommended setup, so in practice you shard by competition.

## Re-review: body numbers that disagree with the aligned bank answers

The banks now agree on roughly 1–5 ms per indexed read, 0.5–1 ms per Redis hit, 10–20k simple writes/s per tuned node, and considering sharding from about 10K writes/s. These page bodies still carry older figures:

- `LLD/SystemDesign/CoreConcepts/Caching.md` lines ~50, 56, 64, 1491, 1551: cache "50x faster" claims.
- `LLD/CoreConcepts/CoreConcepts.md` ~line 446: "20-50x".
- `LLD/SystemDesign/Patterns/ScalingWrites.md` ~line 132: "1,000 writes/second" single-node figure.
- Borderline, optional rewording: Online Auction "15K writes/s past one Postgres primary"; Ad Click "10K clicks/s cannot go straight into OLTP".

## PR review follow-up

- `LLD/questions/Design YouTube Top K.md` (requirements, ~lines 31 and 46): the body asks for "a fixed set of tumbling windows" and also says a view must appear "within about a minute… hourly lag is unacceptable". Tumbling windows over the last completed hour cannot meet that. The practice answers (Q1, Q9) now state the contract as trailing windows ending at the last completed minute. The body should say the same.
- `LLD/SystemDesign/ProblemBreakdowns/YoutubeTopK.md` (non-functional requirements, ~line 98): "at most 1 min delay between when a view occurs and when it should be tabulated" reads as per-view freshness, but the design publishes hourly tumbling results. The practice answers (Q1, Q8) now define it as a window's result published within about a minute of the window closing.
