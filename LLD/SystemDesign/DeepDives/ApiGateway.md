# 🚪 API Gateway

> **Overview**: An API Gateway is a single entry point for all client requests that routes each one to the appropriate backend service while handling cross-cutting middleware like authentication, rate limiting, and caching. Its core purpose is request routing; the middleware is layered on top. It becomes almost essential with a microservices architecture and is overkill for a simple monolithic client-server app.

Learn when and how to effectively incorporate API Gateways into your system design interviews.

Watch the author walk through the problem step-by-step

Watch the author walk through the problem step-by-step

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [What is an API Gateway?](#what-is-an-api-gateway)
- [Core Responsibilities](#core-responsibilities)
- [Scaling an API Gateway](#scaling-an-api-gateway)
- [Popular API Gateways](#popular-api-gateways)
- [When to Propose an API Gateway](#when-to-propose-an-api-gateway)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Think of a luxury hotel's **front desk** (the **API Gateway**). Guests never wander the building looking for housekeeping or maintenance. They walk up to one counter, which checks who they are, applies the house rules (**authentication** and **rate limiting**), and sends the request to the right department (a **backend service**). The desk can also keep answers to common questions on the counter (**caching**), so it does not have to ask the same department twice.

```mermaid
flowchart LR
    A["Guests<br/>(clients)"] --> B["Front desk<br/>(API Gateway)"]
    B --> C["House rules<br/>(auth and rate limits)"]
    C --> D["Departments<br/>(backend services)"]
    B --> E["Notes on the counter<br/>(response cache)"]
    style B fill:#90EE90
    style C fill:#FFE4B5
    style D fill:#e1f5ff
    style E fill:#e1f5ff
```

## 🎯 What is an API Gateway?

There's a good chance you've interacted with an API Gateway today, even if you didn't realize it. They're a core component in modern architectures, especially with the rise of microservices.

Think of it as the front desk at a luxury hotel. Just as hotel guests don't need to know where the housekeeping office or maintenance room is located, clients shouldn't need to know about the internal structure of your microservices.

An API Gateway serves as a single entry point for all client requests, managing and routing them to appropriate backend services. Just as a hotel front desk handles check-ins, room assignments, and guest requests, an API Gateway manages centralized middleware like authentication, routing, and request handling.

The evolution of API Gateways parallels the rise of microservices architecture. As monolithic applications were broken down into smaller, specialized services, the need for a centralized point of control became evident. Without an API Gateway, clients would need to know about and communicate with multiple services directly – imagine hotel guests having to track down individual staff members for each request.

API gateways are thin, relatively simple components that serve a clear purpose. In this deep dive, we'll focus on what you need to know for system design interviews without overcomplicating things.

## ⚙️ Core Responsibilities

The gateway's primary function is request routing – determining which backend service should handle each incoming request. But this isn't all they do.

> 💡 Funny enough, I'll often have candidates introduce a gateway in a system design interview and emphasize that it will do all this middleware stuff but never mention the core reason they need it -- request routing.

Nowadays, API gateways are also used to handle cross-cutting concerns or middleware like authentication, rate limiting, caching, SSL termination, and more.

The topology below shows the gateway as the single front door between clients and the backend services described in the routing example later on this page:

```mermaid
graph TB
    subgraph "Clients"
        C1[Web App]
        C2[Mobile App]
        C3[Third-party<br/>HTTP / gRPC]
    end

    GW["API Gateway<br/>validate · middleware<br/>route · transform · cache"]

    subgraph "Backend Services"
        US[user-service<br/>:8080]
        OS[order-service<br/>:8081]
        PS[payment-service<br/>:8082]
    end

    C1 --> GW
    C2 --> GW
    C3 --> GW
    GW -->|"/users/*"| US
    GW -->|"/orders/*"| OS
    GW -->|"/payments/*"| PS

    style GW fill:#DDF3EC
    style US fill:#EDE8FA
    style OS fill:#EDE8FA
    style PS fill:#EDE8FA
```

### Tracing a Request

Let's walk through a request from start to finish. Incoming requests come into the API Gateway from clients, usually via HTTP but they can be gRPC or any other protocol. From there, the gateway will apply any middleware you've configured and then route the request to the appropriate backend service.

1. Request validation
2. API Gateway applies middleware (auth, rate limiting, etc.)
3. API Gateway routes the request to the appropriate backend service
4. Backend service processes the request and returns a response
5. API Gateway transforms the response and returns it to the client
6. Optionally cache the response for future requests

Let's take a closer look at each step.

![API Gateway Request Flow](assets/9UrGBkm2I4G_.35qyzt7t6u8mb.svg)

#### 1) Request Validation

Before doing anything else, the API Gateway checks if incoming requests are properly formatted and contain all the required information. This validation includes checking that the request URL is valid, required headers are present, and the request body (if any) matches the expected format.

This early validation is important because it helps catch obvious issues before they reach your backend services. For example, if a mobile app sends a malformed JSON payload or forgets to include a required API key, there's no point in routing that request further into your system. The gateway can quickly reject it and send back a helpful error message, saving your backend services from wasting time and resources on requests that were never going to succeed.

#### 2) Middleware

API Gateways can be configured to handle various middleware tasks. For example, you might want to:

- Authenticate requests using JWT tokens
- Limit request rates to prevent abuse
- Terminate SSL connections
- Log and monitor traffic
- Compress responses
- Handle CORS headers
- Whitelist/blacklist IPs
- Validate request sizes
- Handle response timeouts
- Version APIs
- Throttle traffic
- Integrate with service discovery

Of these, the most popular and relevant to system design interviews are authentication, rate limiting, and ip whitelisting/blacklisting. If you do opt to mention middleware, just make sure it's with a purpose and that you don't spend too much time here.

> 💡 My suggestion when introducing a API Gateway to your design is to simply mention, "I'll add a API Gateway to handle routing and basic middleware" and move on.

#### 3) Routing

The gateway maintains a routing table that maps incoming requests to backend services. This mapping is typically based on a combination of:

- URL paths (e.g., `/users/*` routes to the user service)
- HTTP methods (e.g., `GET`, `POST`, etc.)
- Query parameters
- Request headers

For example, a simple routing configuration might look like:

```
routes:
  - path: /users/*
    service: user-service
    port: 8080
  - path: /orders/*
    service: order-service
    port: 8081
  - path: /payments/*
    service: payment-service
    port: 8082
```

The gateway will quickly look up which backend service to send the request to based on the path, method, query parameters, and headers and send the request onward accordingly.

#### 4) Backend Communication

While most services communicate via HTTP, in some cases your backend services might use a different protocol like gRPC for internal communication. When this happens, the API Gateway can handle translating between protocols, though this is relatively uncommon in practice.

The gateway would, thus, transform the request into the appropriate protocol before sending it to the backend service. This is nice because it allows your services to use whatever protocol or format is most efficient without clients needing to know about it.

#### 5) Response Transformation

The gateway will transform the response from the backend service into the format requested by the client. This transformation layer allows your internal services to use whatever protocol or format is most efficient, while presenting a clean, consistent API to clients.

For example:

```
// Client sends a HTTP GET request
GET /users/123/profile

// API Gateway transforms this into an internal gRPC call
userService.getProfile({ userId: "123" })

// Gateway transforms the gRPC response into JSON and returns it to the client over HTTP
{
  "userId": "123",
  "name": "John Doe",
  "email": "john@example.com"
}
```

#### 6) Caching

Before sending the response back to the client, the gateway can optionally cache the response. This is useful for frequently accessed data that doesn't change often and, importantly, is not user specific. If your expectation is that a given API request will return the same result for a given input, caching it makes sense.

The API Gateway can implement various caching strategies too. For example:

1. **Full Response Caching**: Cache entire responses for frequently accessed endpoints
2. **Partial Caching**: Cache specific parts of responses that change infrequently
3. **Cache Invalidation**: Use TTL or event-based invalidation

In each case, you can either cache the response in memory or in a distributed cache like Redis.

## 📈 Scaling an API Gateway

When discussing API Gateway scaling in interviews, there are two main dimensions to consider: handling increased load and managing global distribution.

### Horizontal Scaling

The most straightforward approach to handling increased load is horizontal scaling. API Gateways are typically stateless, making them ideal candidates for horizontal scaling. You can add more gateway instances behind a load balancer to distribute incoming requests.

> 📖 While API Gateways are primarily known for routing and middleware functionality, they often include load balancing capabilities. However, it's important to understand the distinction: Client-to-Gateway Load Balancing : This is typically handled by a dedicated load balancer in front of your API Gateway instances (like AWS ELB or NGINX). Gateway-to-Service Load Balancing : The API Gateway itself can perform load balancing across multiple instances of backend services.

> 💡 This can typically be abstracted away during an interview. Drawing a single box to handle "API Gateway and Load Balancer" is usually sufficient. You don't want to get bogged down in the details of your entry points as they're more likely to be a distraction from the core functionality of your system.

### Global Distribution

Another option that works well particularly for large applications with users spread across the globe is to deploy API Gateways closer to your users, similar to how you would deploy a CDN. This typically involves:

1. **Regional Deployments**: Deploy gateway instances in multiple geographic regions
2. **DNS-based Routing**: Use GeoDNS to route users to the nearest gateway
3. **Configuration Synchronization**: Ensure routing rules and policies are consistent across regions

## 🏭 Popular API Gateways

Let's take a look at some of the most popular API Gateways.

### Managed Services

Cloud providers offer fully managed API Gateway solutions that integrate well with their ecosystems. This is by far the easiest option but also the most expensive.

1. **[AWS API Gateway](https://aws.amazon.com/api-gateway/)**
  - Seamless integration with AWS services
  - Supports REST and WebSocket APIs
  - Built-in features like:
    - Request throttling
    - API keys and usage plans
    - AWS Lambda integration
    - CloudWatch monitoring
2. **[Azure API Management](https://azure.microsoft.com/en-us/products/api-management/)**
  - Strong OAuth and OpenID Connect support
  - Policy-based configuration
  - Developer portal for API documentation
3. **[Google Cloud Endpoints](https://cloud.google.com/endpoints)**
  - Deep integration with GCP services
  - Strong gRPC support
  - Automatic OpenAPI documentation

### Open Source Solutions

For teams wanting more control or running on-premises:

1. **[Kong](https://konghq.com/)**
  - Built on NGINX
  - Extensive plugin ecosystem
  - Supports both traditional and service mesh deployments
2. **[Tyk](https://tyk.io/)**
  - Native support for GraphQL
  - Built-in API analytics
  - Multi-data center capabilities
3. **[Express Gateway](https://www.express-gateway.io/)**
  - JavaScript/Node.js based
  - Lightweight and developer-friendly
  - Good for Node.js microservices

## 🎤 When to Propose an API Gateway

Ok cool, but when should you use an API Gateway in your interview?

The TLDR is: use it when you have a microservices architecture and don't use it when you have a simple client-server architecture.

With a microservices architecture, an API Gateway becomes almost essential. Without one, clients would need to know about and communicate with multiple services directly, leading to tighter coupling and more complex client code. The gateway provides a clean separation between your internal service architecture and your external API surface.

However, it's equally important to recognize when an API Gateway might be overkill. For simple monolithic applications or systems with a single client type, introducing an API Gateway adds unnecessary complexity.

> ⚠️ I've mentioned this throughout, but I want it to be super clear. While it's important to understand every component you introduce into your design, the API Gateway is not the most interesting. There is a far greater chance that you are making a mistake by spending too much time on it than not enough. Get it down, say it will handle routing and middleware, and move on.

Answer the question below to find your gaps.

## 🎓 Key Takeaways

- **Routing is the point.** The gateway's core job is deciding which backend service handles each request — auth, rate limiting, SSL termination, and caching are middleware layered on top, not the reason it exists.
- **One request, six steps:** validate → apply middleware → route → talk to the backend (translating protocols like gRPC if needed) → transform the response → optionally cache it.
- **Only cache what's shareable.** Response caching (in memory or a distributed cache like Redis) fits frequently accessed, non-user-specific data that returns the same result for the same input.
- **Scale it two ways:** horizontally behind a load balancer (gateways are stateless), and globally via regional deployments with GeoDNS routing and synchronized config — much like a CDN.
- **Use it for microservices, skip it for monoliths.** A gateway gives clean separation between internal services and your external API surface; on a simple single-client app it's just added complexity.
- **Don't over-invest in the interview.** Say "I'll add an API Gateway for routing and basic middleware" and move on — spending too long here is the more common mistake.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals

<details>
<summary><strong>Q1 · Mid</strong> · What is an API Gateway, and what problem does it solve?</summary>

It is a single entry point that **routes** each client request to the right backend service. Routing is the core reason it exists. Without it, every client must know which service lives where, make several round trips to build one screen, and reach services that are all exposed to the internet. With it, clients call one address, for example `/orders/42`, and the internal layout can change without breaking them. Authentication, rate limiting, SSL termination and caching are middleware layered on top. Candidates often list the middleware and forget to say that routing is the point.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · Walk me through what happens to a request that reaches the gateway.</summary>

1. **Validate** the request: URL, required headers, body format.
2. **Apply middleware** such as auth and rate limiting.
3. **Route** it to a backend service using the routing table.
4. The service processes it and responds.
5. **Transform** the response into the format the client expects.
6. Optionally **cache** the result.

Validating first matters because a malformed request is rejected cheaply and never reaches the backend.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · How does the gateway decide which service gets a request?</summary>

It keeps a **routing table** that maps requests to services, typically by URL path, HTTP method, query parameters and headers. For example, `/users/*` goes to the user service and `/orders/*` goes to the order service. The lookup is a quick match, so it adds little latency. Because clients only see the public paths, you can split a service or move it behind a new path without changing any client.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · How is an API Gateway different from a load balancer?</summary>

A **load balancer** spreads traffic across healthy copies of a service. Some layer 7 load balancers can also pick a target by path, but they do not do API work. An **API Gateway** is a reverse proxy that understands the API: it sends different paths to different services and applies auth, API keys, per-client rate limits and response transforms on the way. Real systems often use both. A load balancer such as AWS ELB or NGINX spreads clients across gateway instances, and the gateway then balances across the instances of each backend service.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · What is a cross-cutting concern, and why handle it in the gateway?</summary>

A **cross-cutting concern** is a job every service needs that has nothing to do with its business logic, such as authentication, TLS termination, rate limiting or logging. Moving it into the gateway is called **gateway offloading**. Each team stops reimplementing it slightly differently, and specialist work like certificate management lives in one place. For example, the gateway terminates the client's TLS connection, so the order and payment services never handle public certificates. The cost is that every offloaded job adds processing time to every request.

</details>

### 🚪 Role and Request Flow

<details>
<summary><strong>Q6 · Senior</strong> · Clients speak HTTP and JSON, but an internal service speaks gRPC. Where does the translation happen?</summary>

In the gateway. It turns the client's HTTP request into the internal gRPC call, then turns the gRPC response back into JSON. Services can then use whatever protocol is most efficient, and clients never need to know. The trade-off is that the gateway now holds mapping logic that must change whenever the service contract changes. In practice this translation is relatively uncommon.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · A mobile product page needs data from five services. Should the app call all five?</summary>

No. Let the gateway, or a small aggregation service behind it, do **request aggregation**. The app sends one request, the gateway calls the five services in parallel and returns one combined response. This matters most for mobile and browser clients, where every round trip crosses a slow network. The trade-off is that the gateway now depends on all five services, so it needs timeouts and a plan for a partial response when one of them is slow or down.

</details>

### 📈 Caching and Scaling

<details>
<summary><strong>Q8 · Senior</strong> · What responses should the gateway cache, and what should it not?</summary>

Cache frequently accessed data that changes rarely and is **not user specific**, where the same input gives the same result. A shared cache keyed only by URL must never hold per-user responses, because one user could be served another user's data. If you do cache per-user data, the user's identity has to be part of the **cache key**. Invalidate with a TTL or with events. A per-instance in-memory cache is simple but each gateway instance holds its own copy, while Redis is shared at the cost of an extra network hop.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Traffic doubles. How do you scale the gateway, and why is that easy?</summary>

Add more gateway instances behind a load balancer. Gateways are typically **stateless**, so any instance can serve any request and no state has to move. Keep shared state, such as a response cache or rate-limit counters, outside the instance. A dedicated load balancer such as AWS ELB or NGINX usually handles client-to-gateway balancing, while the gateway balances across backend instances.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · How does a gateway rate-limit clients, and what does a throttled client see?</summary>

Most gateways use a **token bucket**. Tokens are added at a steady rate, the bucket's capacity sets the allowed **burst**, and each request spends one token. When the bucket is empty, the gateway rejects the request with **429 Too Many Requests**, and the client should back off and retry. AWS API Gateway works this way and lets you set limits per account, per stage, per method and per API key. With many gateway instances, the counters must live in a shared store such as Redis, or each instance enforces only its share of the limit.

</details>

<details>
<summary><strong>Q11 · Staff</strong> · Your users are spread across the world and latency to a single-region gateway is too high. What do you do?</summary>

Deploy gateways in several regions, like a CDN, and use **GeoDNS** to send users to the nearest one. The hard part is **configuration synchronization**: routing rules and policies must stay consistent across regions, or users in different regions get different behaviour. Plan how config is rolled out and what happens when a region has a stale routing table.

</details>

### 🎤 Design Judgment

<details>
<summary><strong>Q12 · Senior</strong> · When would you add an API Gateway to a design, and when would you leave it out?</summary>

Add one with a **microservices** architecture. Without it, clients must know about and call many services directly, which couples them to the internal layout and complicates client code. Leave it out for a simple monolith or a system with a single client type, where it only adds a component and complexity. In an interview, say "I'll add an API Gateway for routing and basic middleware" and move on.

</details>

<details>
<summary><strong>Q13 · Senior</strong> · Web, mobile and third-party clients need very different APIs. One gateway or several?</summary>

Consider a **Backend for Frontend** (BFF): one gateway per kind of client, usually owned by the team that builds that client. Mobile gets small, aggregated responses, the web gets richer ones, and partners get a stable public API. One shared gateway serving everyone tends to grow every client's special cases and becomes a release bottleneck for all of them. The cost is more deployables and some duplicated code, so a useful rule is "one experience, one BFF".

</details>

<details>
<summary><strong>Q14 · Staff</strong> · The gateway is on every request path. What risks does that create, and how do you address them?</summary>

It becomes a single point of failure and a possible bottleneck, and it adds a network hop to every call. Mitigate this by running it stateless on many instances behind a load balancer, and by deploying it in multiple regions. Keep the gateway thin: heavy business logic and slow middleware there add latency to every call and make it harder to scale. Also make sure clients cannot reach the services directly, or they bypass the gateway's auth and rate limits.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · Which concerns belong in the gateway, and which should stay in the services?</summary>

Put cross-cutting, request-level concerns that are the same for every service in the gateway: **authentication**, **rate limiting**, SSL termination, IP allow or deny lists and request validation. Then each team does not reimplement them slightly differently. Keep business logic and fine-grained **authorization** (may this user edit this order?) in the service that owns the data needed to decide. Rate-limit counters must live in a shared store such as Redis, because gateway instances are stateless. The trade-off: every rule moved into the gateway is one more thing a shared team must change and redeploy, and a gateway full of business logic becomes a bottleneck for both traffic and teams.

</details>

### 🪤 Spot the Mistake

Each claim below is a common shortcut in explanations of API Gateways, and each is wrong or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "An API Gateway is just a load balancer with a different name."</summary>

A load balancer spreads requests across copies of a service. A layer 7 load balancer may also route by path, but a gateway goes further: it routes by path, method or header and applies auth, API keys, per-client rate limits and transforms. The two usually work together: a load balancer in front of the gateway fleet, and the gateway balancing across each service's instances.

</details>

<details>
<summary><strong>M2</strong> · "Once the gateway has authenticated a request, the services behind it can trust anything that reaches them."</summary>

Only if nothing can reach the services except through the gateway, and even then not fully. If a service is reachable directly, a client can skip the gateway's auth, throttling and logging. Lock the services down so they accept traffic only from the gateway, authenticate the gateway to them, and keep fine-grained authorization in each service.

</details>

<details>
<summary><strong>M3</strong> · "A rate limit set at the gateway is a hard ceiling on requests."</summary>

Usually it is a target, not an exact cap. A token bucket deliberately allows a burst above the steady rate, and AWS API Gateway documents its throttles as best-effort. In a fleet where each instance counts on its own, the real total can exceed the limit. Size backends for the burst, not only the steady rate.

</details>

<details>
<summary><strong>M4</strong> · "Put all the aggregation and business logic in one central gateway so the services stay simple."</summary>

That turns the gateway into a new monolith that every team must change and redeploy. Gateway offloading is for shared, request-level concerns, and business logic stays in the services. When clients need different aggregations, split the gateway per client type (Backend for Frontend) instead of growing one.

</details>

### 📖 Sources

- Chris Richardson (microservices.io), [Pattern: API Gateway / Backends for Frontends](https://microservices.io/patterns/apigateway.html). Covers the gateway as single entry point, routing vs fan-out, protocol translation, and the costs of an extra hop and an extra component.
- Microsoft, [The API gateway pattern versus direct client-to-microservice communication](https://learn.microsoft.com/en-us/dotnet/architecture/microservices/architect-microservice-container-applications/direct-client-to-microservice-communication-versus-the-api-gateway-pattern). Covers coupling, round trips and attack surface without a gateway, request aggregation, and the risk of a bloated single gateway.
- Microsoft Azure Architecture Center, [Gateway Offloading pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/gateway-offloading). Covers cross-cutting concerns, TLS termination, gateway bypass, and keeping business logic out of the gateway.
- Sam Newman, [Backends For Frontends](https://samnewman.io/patterns/architectural/bff/). Covers one backend per user experience and why a general-purpose API backend becomes a bottleneck.
- Amazon Web Services, [Throttle requests to your REST APIs](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-request-throttling.html) and [Cache settings for REST APIs](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-caching.html). Covers the token bucket, 429 responses, best-effort limits, and cache keys.

## 📚 Related Concepts

- [Networking](../../CoreConcepts/Networking.md) — HTTP vs gRPC, SSL/TLS termination, and the protocols the gateway sits in front of.
- [Caching](../../CoreConcepts/Caching.md) — response caching strategies (full, partial, TTL/event invalidation) the gateway can apply.
- [Redis](Redis.md) — the distributed in-memory cache commonly used to store gateway responses.
- [API Design](../CoreConcepts/ApiDesign.md) — designing the clean, consistent external API surface the gateway presents.
- [Rate Limiter](../ProblemBreakdowns/RateLimiter.md) — a core middleware concern the gateway handles to prevent abuse.
- [Scaling Reads](../Patterns/ScalingReads.md) — caching and horizontal-scaling patterns that complement gateway response caching.
