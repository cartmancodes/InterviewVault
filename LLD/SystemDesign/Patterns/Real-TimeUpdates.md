# ⚡ Real-time Updates

> 📑 **Quick Reference:** [condensed cheat-sheet](QuickReference/Real-TimeUpdates.md) for last-minute review.


Learn about methods for triggering real-time updates in your system design

> **Overview**: Real-time Updates addresses the challenge of delivering immediate notifications and data changes from servers to clients as events occur. From chat applications where messages need instant delivery to live dashboards showing real-time metrics, users expect to be notified the moment something happens. This pattern covers the architectural approaches to enable low-latency, bidirectional communication.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [The Problem](#the-problem)
- [The Solution](#the-solution)
- [When to Use in Interviews](#when-to-use-in-interviews)
- [Common Deep Dives](#common-deep-dives)
- [Conclusion](#conclusion)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)
- [Footnotes](#footnotes)

---

## 🧒 Layman's Explanation

Imagine waiting for a letter. **Simple polling** is walking to the mailbox every two minutes and usually finding it empty. **Long polling** is asking the carrier to wait at your door until a letter comes. **SSE** is a one-way ticker tape from the post office. **WebSockets** are a live phone call where both sides can talk. **WebRTC** is neighbors swapping addresses to talk directly. Behind all that, the post office must know which clerk holds your mailbox. It either routes by name (**consistent hashing**) or pins a note on a bulletin board that every clerk watches (**pub/sub**).

```mermaid
flowchart LR
    W["Someone writes a letter<br/>(update source)"] --> B["Bulletin board<br/>(pub/sub)"]
    B --> C["Clerk holding your mailbox<br/>(endpoint server)"]
    C -->|"mailbox, phone call or ticker tape"| Y["You<br/>(client)"]

    style W fill:#EAF5FD
    style B fill:#EDE8FA
    style C fill:#FFF6C9
    style Y fill:#DDF3EC
```

## ⚠️ The Problem

Consider a collaborative document editor like Google Docs. When one user types a character, all other users viewing the document need to see that change within milliseconds. In apps like this you can't have every user constantly polling the server for updates every few milliseconds without crushing your infrastructure.

The core challenge is establishing efficient, persistent communication channels between clients and servers. Standard HTTP follows a request-response model: clients ask for data, servers respond, then the connection closes. This works great for traditional web browsing but breaks down when you need servers to proactively push updates to clients.

Unfortunately for many candidates, these problems (if they are faced at all) are often solved once by a specialized team. This means that many design challenges will require you to cross a bridge you may not have had the opportunity to build (I've spoken with dozens of candidates with 10+ years of experience for whom this was the case). Don't worry though, in this pattern we'll cover the important things you need to know to be able to make great decisions in your interview. And who knows, maybe one day you'll be the one building these pieces of your next project!

[Ticketmaster](https://www.hellointerview.com/learn/system-design/problem-breakdowns/ticketmaster#realtime-updates)

[Uber](https://www.hellointerview.com/learn/system-design/problem-breakdowns/uber#realtime-updates)

[WhatsApp](https://www.hellointerview.com/learn/system-design/problem-breakdowns/whatsapp#realtime-updates)

[Robinhood](https://www.hellointerview.com/learn/system-design/problem-breakdowns/robinhood#realtime-updates)

[Google Docs](https://www.hellointerview.com/learn/system-design/problem-breakdowns/google-docs#realtime-updates)

[Strava](https://www.hellointerview.com/learn/system-design/problem-breakdowns/strava#realtime-updates)

[Online Auction](https://www.hellointerview.com/learn/system-design/problem-breakdowns/online-auction#realtime-updates)

[FB Live Comments](https://www.hellointerview.com/learn/system-design/problem-breakdowns/fb-live-comments#realtime-updates)

[Online Chess](https://www.hellointerview.com/learn/system-design/problem-breakdowns/online-chess#realtime-updates)

[ChatGPT](https://www.hellointerview.com/learn/system-design/problem-breakdowns/chatgpt#realtime-updates)

## 🛠️ The Solution

When systems require real-time updates, push notifications, etc, the solution requires two distinct pieces:

1. The first "hop": how do we get updates from the server to the client?
2. The second "hop": how do we get updates from the source to the server?

![Two Hops for Real-time Updates](assets/3LEigIxByUJ2.2o5brx2af4kyd.svg)

We'll break down each hop separately as they involve different trade-offs which work together.

### 🔌 Client-Server Connection Protocols

The first "hop" is establishing efficient communication channels between clients and servers. While traditional HTTP request-response works for a startling number of use-cases, real-time systems frequently need persistent connections or clever polling strategies to enable servers to **push** updates to clients. This is where we get into the nitty-gritty of networking.

#### Networking 101

Before diving into the different protocols for facilitating real-time updates, it's helpful to understand a bit about how networking works — in some sense the problems we're talking about here are just networking problems! Networks are built on a layered architecture (the so-called ["OSI model"](https://en.wikipedia.org/wiki/OSI_model)) which greatly simplifies the world for us application developers who sit on top of it.

In networks, each layer builds on the **abstractions** of the previous one. This way, when you're requesting a webpage, you don't need to know which voltages represent a `1` or a `0` on the network wire - you just need to know how to use the next layer down the stack. While the full networking stack is fascinating, there are three key layers that come up most often in system design interviews:

- **Network Layer (Layer 3):** At this layer is IP, the protocol that handles routing and addressing. It's responsible for breaking the data into packets, handling packet forwarding between networks, and providing best-effort delivery to any destination IP address on the network. However, there are no guarantees: packets can get lost, duplicated, or reordered along the way.
- **Transport Layer (Layer 4):** At this layer, we have TCP and UDP, which provide end-to-end communication services:
  - TCP is a **connection-oriented** protocol: before you can send data, you need to establish a connection with the other side. Once the connection is established, it ensures that the data is delivered correctly and in order. This is a great guarantee to have but it also means that TCP connections take time to establish, resources to maintain, and bandwidth to use.
  - UDP is a **connectionless** protocol: you can send data to any other IP address on the network without any prior setup. It does not ensure that the data is delivered correctly or in order. Spray and pray!
- **Application Layer (Layer 7):** At the final layer are the application protocols like DNS, HTTP, Websockets, WebRTC. These are common protocols that build on top of TCP to provide a layer of abstraction for different types of data typically associated with web applications. We'll get into them in a bit!

These layers work together to enable all our network communications. To see how they interact in practice, let's walk through a concrete example of how a simple web request works.

When you type a URL into your browser, several layers of networking protocols spring into action. Let's break down how these layers work together to retrieve a simple web page over HTTP. First, we use DNS to convert a human-readable domain name like `hellointerview.com` into an IP address like `32.42.52.62`. Then, a series of carefully orchestrated steps begins:

![Simple HTTP Request](assets/xg3g8QJ39g-5.3a0k4yxa13lif.svg)

1. **DNS Resolution**: The client starts by resolving the domain name of the website to an IP address using DNS (Domain Name System)<a id="user-content-fnref-dns"></a>[1](#user-content-fn-dns).
2. **TCP Handshake**: The client initiates a TCP connection with the server using a three-way handshake:
  - **SYN**: The client sends a SYN (synchronize) packet to the server to request a connection.
  - **SYN-ACK**: The server responds with a SYN-ACK (synchronize-acknowledge) packet to acknowledge the request.
  - **ACK**: The client sends an ACK (acknowledge) packet to establish the connection.
3. **HTTP Request**: Once the TCP connection is established, the client sends an HTTP GET request to the server to request the web page.
4. **Server Processing**: The server processes the request, retrieves the requested web page, and prepares an HTTP response.
5. **HTTP Response**: The server sends the HTTP response back to the client, which includes the requested web page content.
6. **TCP Teardown**: After the data transfer is complete, the client and server close the TCP connection using a four-way handshake:
  - **FIN**: The client sends a FIN (finish) packet to the server to terminate the connection.
  - **ACK**: The server acknowledges the FIN packet with an ACK.
  - **FIN**: The server sends a FIN packet to the client to terminate its side of the connection.
  - **ACK**: The client acknowledges the server's FIN packet with an ACK.

While the specific details of TCP handshakes might seem technical, two key points are particularly relevant for system design interviews:

1. First, each round trip between client and server adds **latency** to our request, including those to establish connections before we send our application data.
2. Second, the TCP connection itself represents **state** that both the client and server must maintain. Unless we use features like HTTP keep-alive, we need to repeat this connection setup process for every request - a potentially significant overhead.

Understanding when connections are established and how they are managed is crucial to touching on the important choices relevant for realtime updates.

> It's less common recently in BigTech, but it used to be a popular interview question to ask candidates to dive into the details of "what happens when you type (e.g.) hellointerview.com into your browser and press enter?". Details like these aren't typically a part of a system design interview but it's helpful to understand the basics of networking. It may save you some headaches on the job!

In real-world systems, we typically have multiple servers working together behind a load balancer. Load balancers distribute incoming requests across these servers to ensure even load distribution and high availability. There are two main types of load balancers you'll encounter in system design interviews: Layer 4 and Layer 7.

These will have some implications for decisions we'll make later, but let's briefly cover the difference between the two.

Layer 4 load balancers operate at the transport layer (TCP/UDP). They make routing decisions based on network information like IP addresses and ports, without looking at the actual content of the packets. The effect of a L4 load balancer is as-if you randomly selected a backend server and assumed that TCP connections were established directly between the client and that server — this mental model is not far off.

![Simple HTTP Request with L4 Load Balancer](assets/8nV4vJ_fs7Iv.056ac75ziol_3.svg)

Key characteristics of L4 load balancers:

- Maintain persistent TCP connections between client and server.
- Fast and efficient due to minimal packet inspection.
- Cannot make routing decisions based on application data.
- Typically used when raw performance is the priority.

For example, if a client establishes a TCP connection through an L4 load balancer, that same server will handle all subsequent requests within that TCP session. This makes L4 load balancers particularly well-suited for protocols that require persistent connections, like WebSocket connections. At a conceptual level, _it's as if we have a direct TCP connection between client and server which we can use to communicate at higher layers_.

Layer 7 load balancers operate at the application layer, understanding protocols like HTTP. They can examine the actual content of each request and make more intelligent routing decisions.

![Simple HTTP Request with L7 Load Balancer](assets/oN2SYdSRofO2.0k_wpvwm25a_y.svg)

Key characteristics of L7 load balancers:

- Terminate incoming connections and create new ones to backend servers.
- Can route based on request content (URL, headers, cookies, etc.).
- More CPU-intensive due to packet inspection.
- Provide more flexibility and features.
- Better suited for HTTP-based traffic.

For example, an L7 load balancer could route all API requests to one set of servers while sending web page requests to another (providing similar functionality to an [API Gateway](https://www.hellointerview.com/learn/system-design/deep-dives/api-gateway)), or it could ensure that all requests from a specific user go to the same server based on a cookie. The underlying TCP connection that's made to your server via an L7 load balancer is not all that relevant! It's just a way for the load balancer to forward L7 requests, like HTTP, to your server.

While L7 load balancers can help us to not have to worry about lower-level details like TCP connections, we aren't able to ignore the connection-level reality if we want persistent connections to consistent servers.

> The choice between L4 and L7 load balancers often comes up in system design interviews when discussing real-time features. There are some L7 load balancers which explicitly support connection-oriented protocols like WebSockets, but generally speaking L4 load balancers are better for WebSocket connections, while L7 load balancers offer more flexibility for HTTP-based solutions like long polling. We'll get into more detail on this in the next section.

Alright, now that we covered the necessary networking concepts, let's dive into the different approaches for facilitating real-time updates between clients and servers, our first "hop". As a motivating example, let's consider a chat application where users need to receive new messages sent to the chat room they are a part of.

#### Simple Polling: The Baseline

The simplest possible approach is to have the client regularly poll the server for updates. This could be done with a simple HTTP request that the client makes at a regular interval. This doesn't technically qualify as real-time, but it's a good starting point and provides a good contrast for our other methods.

> A lot of interview questions don't actually require real-time updates. Think critically about the product and ask yourself whether lower frequency updates (e.g. every 2-5 seconds) would work. If so, you may want to propose a simple, polling-based approach. It's better to suggest a less-than-perfect solution than to fail to implement a complex one. That said, do make this proposal to your interviewer before pulling the trigger. If they are dead-set on you talking about WebSockets, SSE, or WebRTC, you'll want to know that sooner than later!

How does it work? It's dead simple! The client makes a request to the server at a regular interval and the server responds with the current state of the world. In our chat app, we would just constantly be polling for "what messages have I not received yet?".

```python
import time
import requests

def poll():
    response = requests.get("https://api.example.com/api/updates")
    process_data(response.json())

# Poll every 2 seconds
while True:
    poll()
    time.sleep(2)
```

- Simple to implement.
- Stateless.
- No special infrastructure needed.
- Works with any standard networking infrastructure.
- Doesn't take much time to explain.

> This last point is underrated. If the crux of your problem is not real-time updates, you'll want to propose a simple, polling-based approach. You'll preserve your mental energy and interview time for the parts of the system that truly matter.

- Higher latency than other methods. Updates might be delayed as long as the polling interval + the time it takes to process the request.
- Limited update frequency.
- More bandwidth usage.
- Can be resource-intensive with many clients, establishing new connections, etc.

Simple polling is a great baseline and, unless you specifically require very-low latency, real-time updates, it's a great solution. It's also appropriate when the window where you need updates is short, like in our [Leetcode system design](https://www.hellointerview.com/learn/system-design/problem-breakdowns/leetcode).

You'll want to be clear with your interviewer about the trade-offs you're making with polling vs other methods. A good explanation highlights the simplicity of the approach and gives yourself a backdoor if you discover that you need something more sophisticated. "I'm going to start with a simple polling approach so I can focus on X, but we can switch to something more sophisticated if we need to later."

The most common objection from interviewers to polling is either that it's too slow or that it's not efficient. Be prepared to discuss why the polling frequency you've chosen is appropriate and sufficient for the problem. On the efficiency front, it's great to be able to discuss how you can reduce the overhead. One way to do this is to take advantage of HTTP keep-alive connections. Setting an HTTP keep-alive which is longer than the polling interval will mean that, in most cases, you'll only need to establish a TCP connection once which minimizes some of the setup and teardown overhead.

#### Long Polling: The Easy Solution

After a baseline for simple polling, long polling is the easiest approach to achieving near real-time updates. It builds on standard HTTP, making it easy to implement and scale.

The idea is also simple: the client makes a request to the server and the server holds the request open until new data is available. It's as if the server is just taking really long to process the request. The server then responds with the data, finalizes the HTTP requests, and the client immediately makes a **new** HTTP request. This repeats until the server has new data to send. If no data has come through in a long while, we might even return an empty response to the client so that they can make another request.

For our chat app, we would keep making a request to get the _next message_. If there was no message to retrieve, the server would just hold the request open until a new message was sent before responding to us. After we received that message, we'd make a new request for the next message.

1. Client makes HTTP request to server
2. Server holds request open until new data is available
3. Server responds with data
4. Client immediately makes new request
5. Process repeats

```python
import time
import requests

# Client side of long polling
def long_poll():
    while True:
        try:
            # The server answers only once it has something new to send
            response = requests.get("https://api.example.com/api/updates", timeout=60)

            # Handle data
            process_data(response.json())
        except requests.RequestException as error:
            # Handle error
            print(error)

            # Add small delay before retrying on error
            time.sleep(1)
```

The simplicity of the approach hides an important trade-off for high-frequency updates. Since the client needs to "call back" to the server after each receipt, the approach can introduce some extra latency:

![Long Polling Latency](assets/trFqhoLyS8Wc.01jxz5u6zjxgr.svg)

_Assume the latency between the client and server is 100ms._

_If we have 2 updates which occur within 10ms of each other, with long polling we'll receive the first update 100ms after it occurred (100ms of network latency) but the second update may be up to 290ms after it occurred (90ms for the first response to finish returning, 100ms for the second request to be made, and another 100ms to get the response)._

- Builds on standard HTTP and works everywhere HTTP works.
- Easy to implement.
- No special infrastructure needed.
- Stateless server-side.

- Higher latency than alternatives.
- More HTTP overhead.
- Can be resource-intensive with many clients.
- Not suitable for frequent updates due to the issues mentioned above.
- Makes monitoring more painful since requests can hang around for a long time.
- Browsers limit the number of concurrent connections per domain, meaning you may only be able to have a few long-polling connections per domain.

Long polling is a great solution for near real-time updates with a simple implementation. It's a good choice when updates are infrequent and a simple solution is preferred. If the latency trade-off of a simple polling solution is at all an issue, long-polling is an obvious upgrade with minimal additional complexity.

Long Polling is a great solution for applications where a long async process is running but you want to know when it finishes, as soon as it finishes - like is often the case in payment processing. We'll long-poll for the payment status before showing the user a success page.

Because long-polling utilizes the existing HTTP infrastructure, there's not a bunch of extra infrastructure you're going to need to talk through. Even though the polling is "long", you still do need to be specific about the polling frequency. Keep in mind that each hop in your infrastructure needs to be aware of these lengthy requests: you don't want your load balancer hanging up on the client after 30 seconds when your long-polling server is happy to keep the connection open for 60 (15-30s is a pretty common polling interval that minimizes the fuss here).

#### Server-Sent Events (SSE): The Efficient One-Way Street

SSE is an extension on long-polling that allows the server to send a stream of data to the client.

Normally HTTP responses have a header like `Content-Length` which tells the client how much data to expect. SSE instead uses a special header `Transfer-Encoding: chunked` which tells the client that the response is a series of chunks - we don't know how many there are or how big they are until we send them. This allows us to move from a single, atomic request/response to a more granular "stream" of data.

With SSE, instead of sending a full response once data becomes available, the server sends a chunk of data and then keeps the request open to send more data as needed. SSE is perfect for scenarios where servers need to push data to clients, but clients don't need to send data back frequently.

In our chat app, we would open up a request to stream messages and then each new message would be sent as a chunk to the client.

1. Client establishes SSE connection
2. Server keeps connection open
3. Server sends messages when data changes or updates happen
4. Client receives updates in real-time

Modern browsers have built-in support for SSE through the `EventSource` object, making the client-side implementation straightforward. A client outside a browser is just as small: it reads one long-lived response line by line, as the Python client below does.

```python
# Client side: one long-lived response, read line by line as it arrives
import json
import requests

with requests.get("https://api.example.com/api/updates", stream=True,
                  headers={"Accept": "text/event-stream"}) as response:
    for line in response.iter_lines():
        if line.startswith(b"data: "):
            update_ui(json.loads(line[len(b"data: "):]))


# Server side (FastAPI example)
import asyncio
import json
from fastapi import FastAPI
from fastapi.responses import StreamingResponse

app = FastAPI()

@app.get("/api/updates")
async def updates():
    queue = asyncio.Queue()

    # Queue an update whenever the data changes
    data_source.on("update", queue.put_nowait)

    async def stream():
        try:
            while True:
                data = await queue.get()
                yield f"data: {json.dumps(data)}\n\n"
        finally:
            # Clean up on client disconnect
            data_source.off("update", queue.put_nowait)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache"})
```

- Built into browsers.
- Automatic reconnection.
- Works over HTTP.
- More efficient than long polling due to less connection initiation/teardown.
- Simple to implement.

- One-way communication only.
- Limited browser support (not an issue for modern browsers).
- Some proxies and networking equipment don't support streaming. Nasty to debug!
- Browsers limit the number of concurrent connections per domain, meaning you may only be able to have a few SSE connections per domain.
- Makes monitoring more painful since requests can hang around for a long time.

SSE is a great upgrade to long-polling because it eliminates the issues around high-frequency updates while still building on top of standard HTTP. That said, it comes with lesser overall support because you'll need both browsers and all infra between the client and server to support streaming responses.

A very popular use-case for SSE today is AI chat apps which frequently involve the need to stream new tokens (words) to the user as they are generated to keep the UI responsive.

An example of an infra gap is that many proxies and load balancers don't support streaming responses. In these cases, the proxy will try to buffer the response until it completes - which effectively blocks our stream in an annoying, opaque way that is hard to debug! <a id="user-content-fnref-sse"></a>[2](#user-content-fn-sse)

As an aside: most interviewers will not be familiar with the [infrastructure considerations associated with SSE](https://dev.to/miketalbot/server-sent-events-are-still-not-production-ready-after-a-decade-a-lesson-for-me-a-warning-for-you-2gie) and aren't going to ask you detailed questions about them. But if the role you're interviewing for is very frontend-centric be prepared in case they expect you to know your stuff!

SSE rides on existing HTTP infrastructure, so there's not a lot of extra infrastructure you'll need to talk through. You also don't have a polling interval to negotiate or tune.

Most SSE connections won't be super-long-lived (e.g. 30-60s is pretty typical), so if you need to send messages for a longer period you'll need to talk about how clients re-establish connections and how they deal with the gaps in between. The [SSE standard](https://html.spec.whatwg.org/multipage/server-sent-events.html) includes a "last event ID" which is intended to cover this gap, and the `EventSource` object in browsers explicitly handles this reconnection logic. If a client loses its connection, it can reconnect and provide the last event ID it received. The server can then use that ID to send all the events that occurred while the client was disconnected.

#### Websockets: The Full-Duplex Champion

WebSockets are the go-to choice for true bi-directional communication between client and server. If you have high frequency writes _and_ reads, WebSockets are the champ.

Websockets build on HTTP through an "upgrade" protocol, which allows an existing TCP connection to change L7 protocols. This is super convenient because it means you can utilize some of the existing HTTP session information (e.g. cookies, headers, etc.) to your advantage.

> Just because clients can upgrade from HTTP to WebSocket doesn't mean that the infrastructure will support it. Every piece of infrastructure between the client and server will need to support WebSocket connections.

Once a connection is established, both client and server can send "messages" to each other which are effectively opaque binary blobs. You can shove strings, JSON, Protobufs, or anything else in there. Think of WebSockets like a TCP connection with some niceties that make establishing the connection easier, especially for browsers.

1. Client initiates WebSocket handshake over HTTP
2. Connection upgrades to WebSocket protocol
3. Both client and server can send messages
4. Connection stays open until explicitly closed

For our chat app, we'd connect to a WebSocket endpoint over HTTP, sharing our authentication token via cookies. The connection would get upgraded to a WebSocket connection and then we'd be able to receive messages back to the client over the connection as they happen. Bonus: we'd also be able to send messages to other users in the chat room!

```python
# Client side
import asyncio
import json
import websockets

async def listen():
    # Iterating over connect() reconnects, after a short delay, each time the connection drops
    async for ws in websockets.connect("ws://api.example.com/socket"):
        try:
            async for message in ws:
                handle_update(json.loads(message))
        except websockets.ConnectionClosed:
            continue

asyncio.run(listen())


# Server side (websockets example)
import asyncio
import json
import websockets

async def handler(ws):
    # Send updates to client
    def send_update(data):
        asyncio.create_task(ws.send(json.dumps(data)))

    data_source.on("update", send_update)

    # Handle incoming messages
    async for message in ws:
        process_message(json.loads(message))

async def main():
    async with websockets.serve(handler, "", 8080):
        await asyncio.Future()  # run until stopped

asyncio.run(main())
```

Because the Websocket is a _persistent connection_, we need our infrastructure to support it. Some L7 load balancers support websockets, but support is generally spotty (remember that L7 load balancers aren't guaranteeing we're using the same TCP connection for each incoming request). L4 load balancers will support websockets natively since the same TCP connection is used for each request.

When we have long-running connections we have another problem: deployments. When servers are redeployed, we either need to sever all old connections and have them reconnect or have the new servers take over and keep the connections alive. Generally speaking you should prefer the former since it's simpler, but it does have some ramifications on how "persistent" you expect the connection to be. You also need to be able to handle situations where a client needs to reconnect and may have missed updates while they were disconnected.

Finally, balancing load across websocket servers can be more complex. If the connections are truly long-running, we have to "stick with" each allocation decision we made. If we have a load balancer that wants to send a new request to a different server, it can't do that if it would break an existing websocket connection.

Because of all the issues associated with _stateful_ connections, many architectures will terminate WebSockets into a WebSocket service early in their infrastructure. This service can then handle the connection management and scaling concerns and allows the rest of the system to remain _stateless_. The WebSocket service is also less likely to change meaning it requires less deployments which churn connections.

![WebSocket Reference Architecture](assets/YcI3UiF1ye_u.19vn61lbhc-fv.svg)

- Full-duplex (read and write) communication.
- Lower latency than HTTP due to reduced overhead (e.g. no headers).
- Efficient for frequent messages.
- Wide browser support.

- More complex to implement.
- Requires special infrastructure.
- Stateful connections, can make load balancing and scaling more complex.
- Need to handle reconnection.

Generally speaking, if you need **high-frequency**, bi-directional communication, you're going to want to use WebSocket. I'm emphasizing high-frequency here because you can always make additional requests/connections for writes: a very common pattern is to have SSE subscriptions for updates and do writes over simple HTTP POST/PUT whenever they occur.

I often find candidates too eagerly adopting Websockets when they could be using SSE or simple polling instead. Because of the additional complexity and infra lift, you'll want to defer to SSE unless you have a specific need for this bi-directional communication.

Websockets are a powerful tool, but they do come with a lot of complexity. You'll want to talk through how you'll manage connections and deal with reconnections. You'll also need to consider how your deployment strategy will handle server restarts.

Managing _statefulness_ is a big part of the conversation. Senior/staff candidates will frequently talk about how to minimize the spread of state across their architecture.

There's also a lot to discuss about how to scale WebSocket servers. Load can be uneven which can result in hotspots and failures. Using a "least connections" strategy for the load balancer can help, as well as minimizing the amount of work the WebSocket servers need to do as they process messages. Using the reference architecture above and offloading more intensive processing to other services (which can scale independently) can help.

#### WebRTC: The Peer-to-Peer Solution

Our last option is the most unique. WebRTC enables direct peer-to-peer communication between browsers, perfect for video/audio calls and some data sharing like document editors.

Clients talk to a central "signaling server" which keeps track of which peers are available together with their connection information. Once a client has the connection information for another peer, they can try to establish a direct connection without going through any intermediary servers.

In practice, most clients don't allow inbound connections for security reasons (the exception would be servers which broadcast their availability on specific ports at specific addresses) using devices like NAT (network address translation). So if we stopped there, most peers wouldn't be able to "speak" to each other.

The WebRTC standard includes two methods to work around these restrictions:

- **STUN**: "Session Traversal Utilities for NAT" is a protocol and a set of techniques like "hole punching" which allows peers to establish publically routable addresses and ports. I won't go into details here, but as hacky as it sounds it's a standard way to deal with NAT traversal and it involves repeatedly creating open ports and sharing them via the signaling server with peers.
- **TURN**: "Traversal Using Relays around NAT" is effectively a relay service, a way to bounce requests through a central server which can then be routed to the appropriate peer.

![WebRTC Setup](assets/L9DTCrHV_4vT.3ykrwp-md8inq.svg)

In practice, the signaling server is relatively lightweight and isn't handling much of the bandwidth as the bulk of the traffic is handled by the peer-to-peer connections. But interestingly the signaling server does effectively act as a real-time update system for its clients (so they can find their peers and update their connection info) so it either needs to utilize WebSockets, SSE, or some other approach detailed above.

For our chat app, we'd connect to our signaling server over a WebSocket connection to find all of our peers (others in the chat room). Once we'd identified them and exchanged connection information, we'd be able to establish direct peer-to-peer connections with them. Chat messages would be broadcast by room participants to all of their peers (or, if you want to be extra fancy, bounced between participants until they settle).

Ok, but how does it work?

1. Peers discover each other through signaling server.
2. Exchange connection info (ICE candidates)
3. Establish direct peer connection, using STUN/TURN if needed
4. Stream audio/video or send data directly

Pretty simple, apart from the acronyms and NAT traversal.

```python
# Simplified WebRTC setup, using aiortc (the browser's RTCPeerConnection has the same methods)
from aiortc import RTCPeerConnection
from aiortc.contrib.media import MediaPlayer

async def start_call():
    pc = RTCPeerConnection()

    # Get local stream: the camera, opened the way Linux names it
    player = MediaPlayer("/dev/video0", format="v4l2")

    # Add tracks to peer connection
    for track in (player.video, player.audio):
        if track:
            pc.addTrack(track)

    # Create and send offer
    offer = await pc.createOffer()
    await pc.setLocalDescription(offer)

    # Send offer to signaling server
    await signaling_server.send(pc.localDescription)
```

WebRTC is the most complex and heavyweight of the options we've discussed. It's overkill for most real-time update use cases, but it's a great tool for scenarios like video/audio calls, screen sharing, and gaming.

The notable exception is that it can be used to reduce server load. If you have a system where clients need to talk to each other frequently, you could use WebRTC to reduce the load on _your_ servers by having clients establish their own connections. [Canva took this approach with presence/pointer sharing in their canvas editor](https://www.canva.dev/blog/engineering/realtime-mouse-pointers/) and it's a popular approach from collaborative document editing like [Google Docs](https://www.hellointerview.com/learn/system-design/problem-breakdowns/google-docs) when used in conjunction with CRDTs which are better suited for a peer-to-peer architecture.

- Direct peer communication
- Lower latency
- Reduced server costs
- Native audio/video support

- Complex setup (> WebSockets)
- Requires signaling server
- NAT/firewall issues
- Connection setup delay

If you're building a WebRTC app in a system design interview, it should be really obvious why you're using it. Either you're trying to do video conferencing or the scale strictly requires you to have clients talk to each other directly.

> Some interviews will get cute and introduce unrealistic constraints to try to get you to think outside the box, like "the system must run on Raspberry Pi". These might be a case where a peer-to-peer architecture makes sense, but tread carefully.

Having some knowledge of the infra requirements (STUN/TURN, signaling servers, etc.) will give you the flexibility to make the best design decision for your system. You'll also want to speak pretty extensively about the communication patterns between peer clients and any eventual synchronization to a central server (almost all design questions will have some calling home to the mothership to store data or report results).

#### Overview

There are a lot of options for delivering events from the server to the client. Being familiar with the trade-offs associated with each will give you the flexibility to make the best design decision for your system. If you're in a hurry, the following flowchart will help you choose the right tool for the job.

- If you're not latency sensitive, **simple polling** is a great baseline. You should probably start here unless you have a specific need in your system.
- If you don't need bi-directional communication, **SSE** is a great choice. It's lightweight and works well for many use cases. There are some infrastructure considerations to keep in mind, but they're less invasive than with WebSocket and generally interviewers are less familiar with them or less critical if you don't address them.
- If you need frequent, bi-directional communication, **WebSocket** is the way to go. It's more complex, but the performance benefits are huge.
- Finally, if you need to do audio/video calls, **WebRTC** is the only way to go. In some instances peer-to-peer collaboration can be enhanced with WebRTC, but you're unlikely to see it in a system design interview.

![Client Updates Flowchart](assets/9nGfuw4Yry70.3py17iqy9_mht.svg)

But now that we have the first hop out of the way, let's talk about how updates propagate from their source to the server in question.

### 📨 Server-Side Push/pull

Now that we've established our options for the hop from server to client (Simple Polling, Long-Polling, SSE, WebSockets, WebRTC), let's talk about how we can propagate updates from the source to the server.

![Server-Side Push/Pull](assets/f0CknSRcOhe-.14-6udup7ix4m.svg)

Invariably our system is somehow _producing_ updates that we want to propagate to our clients. This could be other users making edits to a shared documents, drivers making location updates, or friends sending messages to a shared chat.

Making sure these updates get to their ultimate destination is closely tied to how we propagate updates from the source to the server. Said differently, we need a **trigger**.

When it comes to triggering, there's three patterns that you'll commonly see:

1. Pulling via Polling
2. Pushing via Consistent Hashes
3. Pushing via Pub/Sub

#### Pulling with Simple Polling

With Simple Polling, we're using a **pull-based** model. Our client is constantly asking the server for updates and the server needs to maintain the state necessary to respond to those requests. The most common way to do this is to have a database where we can store the updates (e.g. all of the messages in the chat room), and from this database our clients can pull the updates they need when they can. For our chat app, we'd basically be polling for "what messages have been sent to the room with a timestamp larger than the last message I received?".

![Pulling with Simple Polling](assets/0OmzxOEFbNcR.3v1ept6ahtbee.svg)

Remember with polling we're tolerating delay! We use the poll itself as the trigger, even though the actual update may have occurred some time prior.

The nice thing about this from a system design perspective is that we've _decoupled_ the source of the update from the client receiving it. The line that receives the updates is interrupted (by the DB) from the line that produces them - data is not _flowing_ from the producer to the consumer. The downside is that we've lost the real-time aspect of our updates.

- Dead simple to implement.
- State is constrained to our DB.
- No special infrastructure.
- Doesn't take much time to explain.

- High latency.
- Excess DB load when updates are infrequent and polling is frequent.

Pull-based polling is great when you want your user experience to be somewhat more responsive to changes that happen on the backend, but responding quickly is not the main thing. Generally speaking, if you need real-time updates this is not the best approach, but again there are a lot of use-cases where real-time updates are actually not required!

When you're using Pull-based Polling, you'll want to talk about how you're storing the updates. If you're using a database, you'll want to discuss how you're querying for the updates and how that might change given your load.

In many instances where this approach might be used, the number of clients can actually be quite large. If you have a million clients polling every 10 seconds, you've got 100k TPS of read volume! This is easy to forget about.

#### Pushing via Consistent Hashes

The remaining approaches involve **pushing** updates to the clients. In many of the client update mechanisms that we discussed above (long-polling, SSE, WebSockets) the client has a persistent connection to one server and that server is responsible for sending updates to the client.

But this creates a problem! For our chat application, in order to send a message to `User C`, we need to know which server they are connected to.

![Push Problems](assets/KWG-DGriBnDB.1357loy-s0z2j.svg)

Ideally, when a message needs to be sent, I would:

1. Figure out which server `User C` is connected to.
2. Send the message to that server.
3. That server will look up which (websocket, SSE, long-polling) request is associated with `User C`.
4. The server will then write the message via the appropriate connection.

There are two common ways to handle this situation, and the first is to use **hashing**. Let's build up our intuition for this in two steps.

Our first approach might be to use a simple modulo operation to figure out which server is responsible for a given user. Then, we'll always have 1 server who "owns" the connections for that user.

To do this, we'll have a central service that knows how many servers there are `N` and can assign them each a number `0` through `N-1`. This is frequently Apache [ZooKeeper](https://www.hellointerview.com/learn/system-design/deep-dives/zookeeper) or Etcd which allows us to manage this metadata and allows the servers to keep in sync as it updates, though in practice there are many alternatives.

We'll make the server number `n` responsible for user `u % N`. When clients initially connect to our service, we can either:
a. Directly connect them to the appropriate server (e.g. by having them know the hash, `N`, and the server addressess associated with each index).
b. Have them randomly connect to any of the servers and have that server redirect them to the appropriate server based on internal data.

![Connecting to the Right Server](assets/hvS08f3bK-45.1ibkmjime9dlf.svg)

When a client connects, the following happens:

1. The client connects to a random server.
2. The server uses Zookeeper's server list to compute which server is responsible for the client (by hashing their ID and applying modulo N).
3. The server redirects the client to the appropriate server.
4. The client connects to the correct server.
5. The server adds that client to a map of connections.

Now we're ready to send updates and messages!

When we want to send messages to `User C`, we can simply hash the user's id to figure out which server is responsible for them and send the message there.

![Sending Updates to the Right Server](assets/xWkdHJANtnnJ.0thal-jw5vkpu.svg)

1. Our Update Server stays connected to Zookeeper and knows the addresses of all servers and the modulo `N`.
2. When the Update Server needs to send a message to `User C`, it can hash the user's id to figure out which server is responsible for them (Server 2) and sends the message there.
3. Server 2 receives the message, looks up which connection is associated with `User C`, and sends the message to that connection.

This approach works because we always know that a single server is responsible for a given user (or entity, or ID, or whatever). All inbound connections go to that server and, if we want to use the connection associated with that entity, we know to pass it to that server for forwarding to the end client.

The hashing approach works great when `N` is fixed, but becomes problematic when we need to scale our service up or down. With simple modulo hashing, changing the number of servers would require almost all users to disconnect and reconnect to different servers - an expensive operation that disrupts service.

[Consistent hashing](https://www.hellointerview.com/learn/system-design/deep-dives/consistent-hashing) solves this by minimizing the number of connections that need to move when scaling. It maps both servers and users onto a hash ring, and each user connects to the next server they encounter when moving clockwise around the ring.

![Consistent Hash Ring](assets/2jOtJNVfE2KJ.0hepasbhg3q8l.svg)

When we add or remove servers, only the users in the affected segments of the ring need to move. This greatly reduces connection churn during scaling operations.

![Consistent Hash Ring](assets/WV2JVij5jLaZ.20-2qfekgd-a5.svg)

- Predictable server assignment
- Minimal connection disruption during scaling
- Works well with stateful connections
- Easy to add/remove servers

- Complex to implement correctly
- Requires coordination service (like Zookeeper)
- All servers need to maintain routing information
- Connection state is lost if a server fails

Consistent hashing is ideal when you need to maintain persistent connections (WebSocket/SSE) and your system needs to scale dynamically. It's particularly valuable when each connection requires significant server-side state that would be expensive to rebuild. Because consistent hashing assigns each user to a predictable server, that state only lives in one place. And when you scale up or down, only a small fraction of connections need to move, so you're not rebuilding expensive state for every user at once.

For example, in [the Google Docs design](https://www.hellointerview.com/learn/system-design/problem-breakdowns/google-docs), connections are associated with specific documents that require substantial state to maintain collaborative editing functionality. Loading a document, applying all pending operations, and syncing with collaborators is expensive. Consistent hashing keeps that state on a single server while allowing for scaling.

However, if you're just passing small messages to clients without much associated state, you're probably better off using the next approach: Pub/Sub. With pub/sub, the state lives in the pub/sub service itself, so your endpoint servers stay lightweight and interchangeable.

If you introduce a consistent hashing approach in an interview, you'll want to be able to discuss not only how the updates are routed (e.g. a coordination service like Zookeeper or etcd). Interviewers are usually interested to understand how the system scales: what happens when we need to increase or decrease the number of nodes. For those instances, you'll want to be able to share your knowledge about consistent hashing but also talk about the orchestration logic necessary to make it work. In practice, this usually means:

1. Signaling the beginning of a scaling event. Recording both the old and new server assignments.
2. Slowly disconnecting clients from the old server and having them reconnect to their newly assigned server.
3. Signaling the end of the scaling event and updating the coordination service with the new server assignments.
4. In the interim, having messages which are sent to both the old and new server until they're fully transitioned.

The mechanics of discovering the initial server assignments is also interesting. Having clients know about the internal structure of your system can be problematic, but there are performance tradeoffs associated with redirecting clients to the correct server or requiring them to do a round-trip to a central server to look up the correct one. Especially during scaling events, any central registration service may become a bottleneck so it's important to discuss the tradeoffs with your interviewer.

#### Pushing via Pub/Sub

Another approach to triggering updates is to use a **pub/sub** model. In this model, we have a single service that is responsible for collecting updates from the source and then broadcasting them to all interested clients. Popular options here include Kafka and Redis.

The pub/sub service becomes the biggest source of _state_ for our realtime updates. Our persistent connections are now made to lightweight servers which simply subscribe to the relevant topics and forward the updates to the appropriate clients. I'll refer to these servers as _endpoint_ servers.

When clients connect, we don't need them to connect to a specific endpoint server (like we did with consistent hashing) and instead can connect to any of them. Once connected, the endpoint server will register the client with the pub/sub server so that any updates can be sent to them.

![Pub/Sub](assets/dUY3kHsn3c4O.0y5x9qqus_4ha.svg)

On the connection side, the following happens:

1. The client establishes a connection with an endpoint server.
2. The endpoint server registers the client with the Pub/Sub service, often by creating a topic, subscribing to it, and keeping a mapping from topics to the connections associated with them.

![Pub/Sub Message Sending](assets/Hypr80Q994pU.0a1m6hbrzysmb.svg)

On the update broadcasting side, the following happens:

1. Updates are pushed to the Pub/Sub service to the relevant topic.
2. The Pub/Sub service broadcasts the update to all clients subscribed to that topic.
3. The endpoint server receives the update, looks up which client is subscribed to that topic, and forwards the update to that client over the existing connection.

For our chat application, we'll create a topic for each user. When the client connects to our endpoint, it will subscribe to the topic associated with the connected user. When we need to send messages, we publish them to that user's topic and the Pub/Sub service will broadcast them to all of the subscribed servers - then these servers will forward them to the appropriate clients over the existing connections.

- Managing load on endpoint servers is easy, we can use a simple load balancer with "least connections" strategy.
- We can broadcast updates to a large number of clients efficiently.
- We minimize the proliferation of state through our system.

- We don't know whether subscribers are connected to the endpoint server, or when they disconnect.
- The Pub/Sub service becomes a single point of failure and bottleneck.
- We introduce an additional layer of indirection which can add to latency.
- There exist many-to-many connections between Pub/Sub service hosts and the endpoint servers.

Pub/Sub is a great choice when you need to broadcast updates to a large number of clients. It's easy to set up and requires little overhead on the part of the endpoint servers. The latency impact is minimal (<10ms). If you don't need to respond to connect/disconnect events or maintain a lot of state associated with a given client, this is a great approach.

If you're using a pub/sub model, you'll probably need to talk about the single point of failure and bottleneck of the pub/sub service. Redis cluster is a popular way to scale pub/sub service which involves sharding the subscriptions by their key across multiple hosts. This scales up the number of subscriptions you can support and the throughput.

Introducing a cluster for the Pub/Sub component means you'll manage the many-to-many connections between the pub/sub service and the endpoint servers (each endpoint server will be connected to all hosts in the cluster). In some cases this can be managed by carefully choosing topics to partition the service, but in many cases the number of nodes in the cluster is small.

For inbound connections to the endpoint servers, you'll probably want to use a load balancer with a "least connections" strategy. This will help ensure that you're distributing the load across the servers in the cluster. Since the connection itself (and the messages sent across it) are effectively the only resource being consumed, load balancing based on connections is a great way to manage the load.

## 🎤 When to Use in Interviews

Real-time updates appear in almost every system design interview that involves user interaction or live data. Rather than waiting for the interviewer to ask about real-time features, proactively identify where immediate updates matter and address them in your initial design.

A strong candidate recognizes real-time requirements early. When designing a chat application, immediately acknowledge that "messages need to be delivered instantly to all participants - I'll address that with WebSockets." For collaborative editing, mention that "character-level changes need sub-second propagation between users."

### Common Interview Scenarios

**[Chat Applications](https://www.hellointerview.com/learn/system-design/problem-breakdowns/whatsapp)** - The classic real-time use case. Messages must appear instantly across all participants. WebSockets handle the bidirectional communication perfectly, while pub/sub distributes messages to the right servers. Consider message ordering, typing indicators, and presence status.

**[Live Comments](https://www.hellointerview.com/learn/system-design/problem-breakdowns/fb-live-comments)** - High-volume, real-time social interaction during live events. Millions of viewers commenting simultaneously creates extreme fan-out problems. Hierarchical aggregation and careful batching prevent system overload while maintaining the live feel.

**[Collaborative Document Editing](https://www.hellointerview.com/learn/system-design/problem-breakdowns/google-docs)** - Character-level changes need instant propagation between users. WebSockets provide the low-latency communication, while operational transforms or CRDTs handle conflict resolution. User cursors and selection highlighting add additional real-time complexity.

> Collaborative editing commonly requires us to not only deal with getting updates to clients with low latency and high frequency, but also to deal with conflicts and ensure that the state of the document is consistent. If users can be typing on top of one another, they often need to be able to deal with the conflicts that arise. We talk about two approaches for dealing with this in the Google Docs breakdown: CRDTs and Operational Transforms.

**Live Dashboards and Analytics** - Business metrics and operational data that changes constantly. Server-Sent Events work well for one-way data flow from servers to dashboards. Consider data aggregation intervals and what constitutes "real-time enough" for business decisions.

**Gaming and Interactive Applications** - Multiplayer games need the lowest latency possible. WebRTC enables peer-to-peer communication for reduced latency, while WebSockets handle server coordination. Consider different update frequencies for different game elements.

### When NOT to Use

Avoid real-time updates when you can get away with a simple polling model. If you're not latency sensitive, polling is a great baseline and minimizes complexity — a property highly valued in senior+ interviews. By polling you avoid both hops: you don't need to worry about the client->server protocols AND you don't have to handle propagation from the event source.

## 🔬 Common Deep Dives

Interviewers love to probe the operational challenges and edge cases of real-time systems. Here are the most common follow-up questions you'll encounter.

### "How do you handle connection failures and reconnection?"

Real-world networks are unreliable. Mobile users lose connections constantly, WiFi drops out, and servers restart. Your real-time system needs graceful degradation and recovery.

The key challenge is detecting disconnections quickly and resuming without data loss. WebSocket connections don't always signal when they break - a client might think it's connected while the server has already cleaned up the connection. Implementing heartbeat mechanisms helps detect these "zombie" connections.

For recovery, you need to track what messages or updates a client has received. When they reconnect, they should get everything they missed. This often means maintaining a per-user message queue or implementing sequence numbers that clients can reference during reconnection. Using [Redis](https://www.hellointerview.com/learn/system-design/deep-dives/redis#redis-for-event-sourcing) streams for this is a popular option.

### "What happens when a single user has millions of followers who all need the same update?"

This is the classic "celebrity problem" in real-time systems. When a celebrity posts, millions of users need that update simultaneously. Naive approaches create massive fan-out that can crash your system.

The solution involves strategic caching and hierarchical distribution. Instead of writing the update to millions of individual user feeds, cache the update once and distribute through multiple layers. Regional servers can pull the update and push to their local clients, reducing the load on any single component. More details on this in the [Batching and Hierarchical Aggregation](https://www.hellointerview.com/learn/system-design/patterns/scaling-writes#batching-and-hierarchical-aggregation) section of the Scaling Writes pattern.

![Hierarchical Aggregation](assets/wQg_o8XkGzeN.0yign4hvx2tdf.svg)

### "How do you maintain message ordering across distributed servers?"

When multiple servers handle real-time updates, ensuring consistent ordering becomes complex. Two messages sent milliseconds apart might arrive out of order if they travel different network paths or get processed by different servers.

Vector clocks or logical timestamps help establish ordering relationships between messages. Each server maintains its own clock, and messages include timestamp information that helps recipients determine the correct order.

For critical ordering requirements, you might need to funnel all related messages through a single server or partition. This trades some scalability for consistency guarantees, but simplifies the ordering problem significantly.

> For most product -style system design interviews, using a single server or partition is the way to go. There's a place for vector clocks and other techniques but they most often apply to deep infra rather than a question like "Design an Online Auction System". If all your messages make their way to a single host, stamping them with the correct timestamp and establishing a total order is straightforward.

## 📝 Conclusion

Real-time updates are among the most challenging patterns in system design, appearing in virtually every interactive application from messaging to collaborative editing. The key insight is that real-time systems require solving two distinct problems: client-server communication protocols and server-side update propagation.

Start simple and escalate based on requirements. If polling every few seconds meets your needs, don't jump to complex WebSocket architectures. Most candidates over-engineer real-time solutions when simpler approaches would suffice. However, when true real-time performance is required, understanding the trade-offs between protocols becomes crucial.

For client communication, SSE and WebSockets handle most real-time scenarios effectively. SSE works brilliantly for one-way updates like live dashboards, while WebSockets excel when you need bidirectional communication. Both are well-supported and understood by most infrastructure teams.

On the server side, pub/sub systems provide the best balance of simplicity and scalability for most applications. They decouple update sources from client connections, making your system easier to reason about and scale. Reserve consistent hashing approaches for scenarios where connection state management becomes a primary concern.

Overall real-time update applications bring a lot of interesting complexity to system design: low latency, scaling, networking issues, and the need to manage multiple services and state. By learning about the options available to you, you'll be able to make the best design decision for your system and communicate your reasoning to your interviewer. Good luck!

Answer the question below to find your gaps.

Get a quick-reference sheet for this topic, perfect for last-minute review.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: Two Hops and Four Transports

<details>
<summary><strong>Q1 · Mid</strong> · Why can't a normal HTTP server just push an update to a browser, and what two problems does every real-time design have to solve?</summary>

In plain HTTP the client asks and the server answers. The server has no open channel to speak first, so it cannot tell a browser that something changed. A real-time design solves two hops separately:

- **First hop, server to client:** keep a channel open, with long polling, SSE or WebSockets, or accept delay and poll.
- **Second hop, source to server:** get the update from whoever produced it to the server that holds this client's connection, with pull, consistent hashing or pub/sub.

For example, in a chat app, picking WebSockets answers the first hop only. You still need a way for a message sent on server A to reach a recipient connected to server B.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · How does long polling work, and what is its weakness?</summary>

The client sends a request and the server **holds it open** until data exists, then responds. The client immediately sends a new request. It works anywhere HTTP works and is stateless. The weakness is latency and overhead for frequent updates, because the client must call back after every response. With 100 ms of network latency, two updates 10 ms apart reach the client at 100 ms and up to 290 ms. It also makes monitoring harder, since requests hang for a long time.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What does Server-Sent Events (SSE) look like on the wire?</summary>

SSE is one long HTTP response with the content type **`text/event-stream`**. The server writes plain-text events into it as they happen, each a `data:` line ended by a blank line, and can tag each with an `id:`. The browser's `EventSource` parses the stream and **reconnects automatically** if it drops, sending the last ID it saw in a `Last-Event-ID` header so the server can replay the gap. Traffic is one way only. For example, a scoreboard pushes `data: {"home":2,"away":1}` each time a goal is scored.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · How does a WebSocket connection get established, and what do you have once it is open?</summary>

The client sends an ordinary HTTP/1.1 request with `Upgrade: websocket` and a `Sec-WebSocket-Key` header. The server agrees with **`101 Switching Protocols`**, and from then on the same TCP connection carries WebSocket frames instead of HTTP. Either side can send a message at any time (**full duplex**), as text or binary, and the protocol has ping and pong frames for keepalive. Because it starts as HTTP, it can reuse cookies and headers for authentication. In a chat app, the client sends messages and receives others' messages over this one connection.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · What is the difference between an L4 and an L7 load balancer, and can both carry WebSockets?</summary>

An **L4** balancer routes on IP and port without inspecting content, so a TCP connection stays with one server. It is fast and carries any long-lived connection. An **L7** balancer terminates the connection, inspects HTTP, and can route by URL, header or cookie. Modern L7 balancers carry WebSockets too: AWS Application Load Balancers support them natively, and NGINX does once it forwards the `Upgrade` and `Connection` headers. The real work with either is long idle timeouts, keepalives, and draining connections during deploys.

</details>

### 🔌 The First Hop: Server to Client

<details>
<summary><strong>Q6 · Mid</strong> · Your interviewer says "users should see updates quickly". Do you reach for WebSockets?</summary>

Not automatically. First ask whether updates every 2 to 5 seconds are good enough. If yes, propose **simple polling** and say you can upgrade later. It is stateless, needs no special infrastructure, and saves interview time for the parts that matter. Polling also simplifies the second hop: the server just reads new rows from the database, so nothing has to route an update to the server holding a particular connection. Mention the cost: a million clients polling every 10 seconds is 100k reads per second. Keep-alive connections cut the setup overhead.

</details>

<details>
<summary><strong>Q7 · Mid</strong> · A live sports scoreboard and a group chat app both need server push. SSE or WebSockets for each?</summary>

Default to **SSE** for one-way updates like the scoreboard: it works over plain HTTP, and `EventSource` reconnects automatically. Pick **WebSockets** when the client also sends often, and chat is the classic case: messages, typing indicators and presence flow both ways. A low-traffic app can still pair SSE with ordinary HTTP POST for writes. The trade-off is that WebSockets cost more: stateful connections, special infrastructure and reconnection logic. Candidates often adopt WebSockets too eagerly, so justify the bidirectional need.

</details>

<details>
<summary><strong>Q8 · Senior</strong> · What can go wrong with SSE in production?</summary>

Some proxies and load balancers do not support streaming and **buffer the response** until it completes, which silently blocks your stream and is hard to debug. Idle proxies may also drop a quiet connection, so the spec suggests sending a comment line (one starting with `:`) about every 15 seconds. Over HTTP/1.1 a browser allows only 6 connections per domain across all tabs, so serve SSE over HTTP/2 to avoid that limit. Long-lived requests are awkward to monitor. When a connection drops, the browser reconnects with the **last event ID** it saw and the server replays what was missed, so keep recent events somewhere you can replay from.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · Your long-polling connections keep dropping at about 30 seconds even though the server allows 60. Why?</summary>

Every hop between client and server must tolerate long requests. If the load balancer or proxy hangs up after 30 seconds while the server is happy to hold the connection for 60, the client sees a failure. Proxies close idle connections by default: NGINX, for example, closes a proxied connection that sends nothing for 60 seconds. Keep the server's hold time **below the shortest timeout** along the path. A hold time of 15 to 30 seconds is common because it avoids this fuss.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Why are WebSockets harder to operate than HTTP endpoints?</summary>

The connection is **stateful and long-lived**. Every proxy and load balancer on the path must pass the upgrade through and allow long idle times, or send pings to keep it alive. A balancer cannot move an open connection, so load drifts as servers come and go. Use a **least connections** strategy and keep the WebSocket servers thin by offloading heavy processing to services that scale independently. Every deploy or crash also severs connections, so clients need reconnect and catch-up logic.

</details>

<details>
<summary><strong>Q11 · Mid</strong> · When is WebRTC the right call, and what pieces does it need?</summary>

Use it when you need audio or video calls or screen sharing, or when scale strictly requires clients to talk directly. It is overkill for most update use cases. It needs a **signaling server** where peers find each other and swap connection info. Because NAT blocks most inbound connections, it uses **ICE** to find a working path: **STUN** tells a peer its public address, and **TURN** relays the traffic when a direct connection fails. The signaling server itself is a real-time channel, so it uses WebSockets or SSE.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · You stream tokens from an LLM to a browser. Which transport and why?</summary>

**SSE.** Data flows one way from server to client, it rides existing HTTP infrastructure, there is no polling interval to tune, and reconnection is built in. The user's prompt goes up as a normal HTTP request. State the caveat: proxies that buffer streaming responses will stall the stream, so check the path. WebSockets would add complexity with no need for high-frequency client writes.

</details>

### 📨 The Second Hop: Source to Server

<details>
<summary><strong>Q13 · Mid</strong> · A rider watches their driver's car move on the map. Walk me through how one location update gets from the driver's phone to the rider's screen.</summary>

Split it into two hops and choose each separately. The driver's app sends the location to an ingest service. Then the update must reach the server holding the rider's connection: publish it to a **pub/sub** topic for that rider, and the endpoint server subscribed to it forwards the update. The last hop is server to client: **SSE** fits one-way location pushes, or plain polling every few seconds if that freshness is acceptable. Naming both hops shows you know that picking WebSockets alone does not answer how the update finds the right server.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · User C is connected to one of many WebSocket servers. How does a message for User C reach the right server?</summary>

There are three triggers. With **pull**, clients poll a database for what they have not seen, which is simple but slow. With **consistent hashing**, each user maps to one server, so the sender hashes the user ID and sends to that server. With **pub/sub**, every endpoint server subscribes to topics for its connected users, and a publisher sends to the topic, with no need to know which server holds the connection.

</details>

<details>
<summary><strong>Q15 · Senior</strong> · Why does <code>user_id % N</code> routing break when you scale, and how does consistent hashing help?</summary>

Changing `N` remaps almost every user, so nearly all connections must drop and reconnect to different servers. **Consistent hashing** puts servers and users on a ring, and each user goes to the next server clockwise. Adding or removing a server only moves users in the affected segments, so connection churn stays small. You still need a coordination service such as ZooKeeper or etcd, and all servers need the routing information.

</details>

<details>
<summary><strong>Q16 · Staff</strong> · Walk me through adding a server to a consistent-hashing WebSocket fleet without losing messages.</summary>

Record both the old and new server assignments and signal the start of the scaling event. Gradually disconnect clients from the old server and have them reconnect to the newly assigned one. During the transition, send messages to **both the old and new server** until the move completes. Then signal the end of the event and update the coordination service with the new assignments. The central registry can become a bottleneck during this, and redirecting clients versus having them look up their server is a trade-off to discuss.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · Consistent hashing or pub/sub for routing updates? How do you choose?</summary>

Use **consistent hashing** when each connection carries expensive state. In Google Docs, loading a document and applying pending operations is costly, so you keep that state on one predictable server. Use **pub/sub** for small messages with little per-client state, since the state lives in the pub/sub service and endpoint servers stay lightweight and interchangeable, behind a simple least-connections balancer. Pub/sub is the better default for most apps. Reserve hashing for cases where connection state management is the main concern.

</details>

<details>
<summary><strong>Q18 · Staff</strong> · You pick pub/sub for a chat app. What are the downsides and how do you handle them?</summary>

The pub/sub service is a **single point of failure and bottleneck**. Scale it with a sharded cluster, for example Redis Cluster with sharded pub/sub (Redis 7+), which splits channels by key slot across hosts. Classic cluster-wide `PUBLISH` goes to every node, so it does not spread the load. That creates many-to-many connections, since each endpoint server connects to every host. You also do not know whether a subscriber is still connected or when it disconnects, and the extra hop adds latency (under 10 ms is a typical impact). A topic per user is a simple model: publish to that user's topic and every subscribed server forwards it.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · What happens to connections when a server fails under consistent hashing versus pub/sub?</summary>

With **consistent hashing**, the connection state on that server is lost, and affected users must reconnect to their newly assigned server, which then rebuilds any expensive state. With **pub/sub**, endpoint servers hold little state, so clients reconnect to any server and resubscribe. The risk shifts to the pub/sub service itself, which is why you run it as a cluster. In both cases clients need a way to catch up on what they missed.

</details>

<details>
<summary><strong>Q20 · Staff</strong> · Redis pub/sub drops a chat message because an endpoint server was briefly disconnected. How do you make delivery reliable?</summary>

Redis pub/sub is **at-most-once**: a message published while a subscriber is away is gone for good. So do not make pub/sub the record. Write each message to durable storage first with a per-conversation **sequence number**, then publish it as a fast notification. A client that reconnects, or notices a gap in sequence numbers, fetches the missing range from storage. If the fan-out layer itself must replay, use a log with consumer offsets, such as Redis Streams or Kafka, instead of plain pub/sub.

</details>

### 📈 Reliability and Scale

<details>
<summary><strong>Q21 · Senior</strong> · A mobile client loses its connection for a minute. How does it get what it missed?</summary>

First detect the break. A dead TCP connection does not always signal it, so use **heartbeats** (WebSocket ping and pong, or periodic SSE comments) to find zombie connections. For recovery, track what each client has received: sequence numbers or a per-user message queue. On reconnect the client sends its last sequence number or event ID and the server replays the gap. Redis Streams are a popular store for this, and SSE has `Last-Event-ID` built in.

</details>

<details>
<summary><strong>Q22 · Senior</strong> · A busy WebSocket server crashes. What happens next, and how do you stop it becoming an outage?</summary>

All of its clients notice at once and try to reconnect at once, a **thundering herd** that can overload the remaining servers and the auth and session services behind them. Have clients reconnect with **exponential backoff plus random jitter**, so retries spread out over seconds instead of landing together. Make reconnect cheap: a short-lived token instead of a full login, and a catch-up read from a sequence number instead of a full state reload. Keep spare capacity so the survivors can absorb a failed server's share.

</details>

<details>
<summary><strong>Q23 · Senior</strong> · How do you show whether a chat user is online?</summary>

Track **presence** with heartbeats and expiry. While a client is connected, its endpoint server refreshes a key such as `presence:{user}` with a short TTL every few seconds. If the client vanishes without a clean disconnect, the key expires and the user shows offline. Friends learn of changes through pub/sub, but only for users they are actually viewing, because broadcasting every status change to every contact fans out badly. The trade-off is freshness against write load: a shorter TTL means faster offline detection and more heartbeat writes.

</details>

<details>
<summary><strong>Q24 · Staff</strong> · You deploy a new version to a fleet holding long-lived connections. What are your options?</summary>

Either **sever all old connections** and let clients reconnect, or have new servers take over live connections. Prefer severing because it is simpler, but drain gradually so you do not trigger a reconnect storm, and accept that clients must catch up on missed updates. To reduce churn, terminate WebSockets in a dedicated, rarely changing service so the stateless application tier can deploy freely.

</details>

<details>
<summary><strong>Q25 · Staff</strong> · A celebrity with millions of followers posts, and every follower needs it now. How do you avoid melting the system?</summary>

Do not write the update into millions of individual feeds. **Cache the update once** and distribute through layers: regional servers pull it and push to their local clients, so no single component handles the full fan-out. This is the hierarchical aggregation idea from the Scaling Writes pattern. The trade-off is added hops and some propagation delay, in exchange for bounded load per component.

</details>

<details>
<summary><strong>Q26 · Senior</strong> · How do you keep messages in order when several servers are involved?</summary>

Messages sent milliseconds apart can arrive out of order through different paths or servers. In a typical product-style interview the practical answer is to **funnel related messages through a single server or partition**, such as one partition per chat room, and stamp each with a sequence number there. That gives a simple total order per room. Vector clocks only capture causal order: they tell you one message happened before another, and leave concurrent messages unordered. You trade some scalability for the single sequencer, which is fine for an auction or a chat room.

</details>

### 🪤 Spot the Mistake

Each claim below is commonly repeated about real-time updates, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "SSE works by sending the response with <code>Transfer-Encoding: chunked</code>."</summary>

SSE is defined by the **`text/event-stream`** content type and its line format, not by chunked encoding. Chunked transfer is just how HTTP/1.1 frames a body of unknown length, and HTTP/2 and HTTP/3 do not use it at all. The SSE spec even warns that chunking done by an unaware layer can hurt the stream's reliability.

</details>

<details>
<summary><strong>M2</strong> · "Browsers allow only 6 SSE connections per domain, so SSE breaks with many tabs."</summary>

That limit applies only over **HTTP/1.1**. Over HTTP/2, many streams share one connection, and the number of concurrent streams is negotiated between server and client (100 by default). Serve SSE over HTTP/2, or share one `EventSource` across tabs, and the problem goes away.

</details>

<details>
<summary><strong>M3</strong> · "L7 load balancers can't handle WebSockets, so you need an L4 load balancer."</summary>

This is outdated. AWS Application Load Balancers support WebSockets natively, and NGINX proxies them once you forward the `Upgrade` and `Connection` headers. The real concerns are idle timeouts (NGINX closes a quiet proxied connection after 60 seconds by default), keepalive pings, and how connections drain during deploys.

</details>

<details>
<summary><strong>M4</strong> · "Redis pub/sub guarantees that every subscriber gets every message."</summary>

Redis pub/sub is **at-most-once**. If a subscriber is disconnected or fails while handling a message, that message is lost for good. Use Redis Streams or another persisted log when subscribers must catch up, and keep the source of truth in durable storage.

</details>

<details>
<summary><strong>M5</strong> · "Vector clocks put every message in a single global order."</summary>

Vector clocks give a **partial order**. They tell you that one event happened before another, or that two events were concurrent, but they do not decide the order of concurrent events. For a total order you need a single sequencer, such as one partition per chat room, or a deterministic tie-break.

</details>

### 📖 Sources

- MDN, [Using server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events) and [WebRTC protocols](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Protocols). The `text/event-stream` format, comment keepalives, the 6-connection limit without HTTP/2, and ICE, STUN and TURN.
- WHATWG HTML Standard, [Server-sent events](https://html.spec.whatwg.org/multipage/server-sent-events.html). Reconnection, the `Last-Event-ID` header, 15-second comment keepalives and the warning about chunking.
- IETF, [RFC 6455: The WebSocket Protocol](https://www.rfc-editor.org/rfc/rfc6455.html). The upgrade handshake, `101 Switching Protocols`, text and binary frames, and ping and pong.
- AWS, [Application Load Balancer listeners](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-listeners.html), and NGINX, [WebSocket proxying](https://nginx.org/en/docs/http/websocket.html). Native WebSocket support in L7 balancers, the hop-by-hop `Upgrade` header and the 60-second default read timeout.
- Redis, [Pub/Sub](https://redis.io/docs/latest/develop/pubsub/). At-most-once delivery, Streams for at-least-once, and sharded pub/sub from Redis 7.0.

## Footnotes

1. <a id="user-content-fn-dns"></a>DNS technically can run over TCP or UDP, but we'll exclude that for simplicity in this illustration. [↩](#user-content-fnref-dns)
2. <a id="user-content-fn-sse"></a>We use SSE extensively for Hello Interview and the amount of time we've spent dealing with networking edge cases is mind boggling. [↩](#user-content-fnref-sse)
