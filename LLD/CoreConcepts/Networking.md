# Networking Essentials

> **Practical networking concepts for system design interviews**  
> *Understanding how services communicate in distributed systems*

---

## Table of Contents

1. [Introduction](#introduction)
2. [Communication Protocols](#communication-protocols)
3. [Real-time Communication](#real-time-communication)
4. [Load Balancing](#load-balancing)
5. [Geography and Latency](#geography-and-latency)
6. [Network Layers](#network-layers)
7. [Best Practices](#best-practices)

---

## Introduction

Networking is one of those topics where you can go incredibly deep, but for system design interviews you need to know the **practical bits** that come up when you're designing distributed systems.

At a basic level, you need to understand:
- How services talk to each other
- What happens when those connections fail or get slow
- Which protocol to choose for different scenarios
- How to handle real-time communication requirements

> 💡 **Interview Focus**: The most important decision you'll make is choosing your communication protocol. For most systems, you'll default to HTTP over TCP. It's well-understood, works everywhere, and handles 90% of use cases.

---

## 🧒 Layman's Explanation

Think of the internet as a postal system. Every machine has a street address (**IP address**) and every program inside it has an apartment number (**port**). A phone-book clerk (**DNS**) turns a name into an address. **TCP** is certified mail: numbered envelopes, a signature on delivery, and lost letters get resent. **UDP** is dropping flyers from a plane: fast and cheap, but nobody confirms they landed, which is fine for live video or a DNS lookup. When too many letters arrive, a sorting clerk (**load balancer**) spreads them across many postal workers.

```mermaid
flowchart LR
    C["Sender<br/>(client)"] -->|"1. look up the name"| D["Phone-book clerk<br/>(DNS)"]
    C -->|"2. certified mail (TCP) or flyers (UDP)"| L["Sorting clerk<br/>(load balancer)"]
    L --> W1["Postal worker<br/>(server 1)"]
    L --> W2["Postal worker<br/>(server 2)"]

    style C fill:#EAF5FD
    style D fill:#FFF6C9
    style L fill:#EDE8FA
    style W1 fill:#DDF3EC
    style W2 fill:#DDF3EC
```

---

## Communication Protocols

For most systems, you'll default to **HTTP over TCP**. It's well-understood, works everywhere, and handles 90% of use cases.

```mermaid
graph TB
    subgraph "Communication Protocols"
        HTTP[HTTP/TCP<br/>Default Choice<br/>90% of use cases]
        WS[WebSockets<br/>Bidirectional<br/>Real-time]
        SSE[Server-Sent Events<br/>Server → Client<br/>Simpler than WS]
        gRPC[gRPC<br/>Internal Services<br/>High Performance]
    end
    
    HTTP -->|When to use| UC1[REST APIs<br/>Standard CRUD<br/>Stateless operations]
    WS -->|When to use| UC2[Chat apps<br/>Live collaboration<br/>Gaming]
    SSE -->|When to use| UC3[Live scores<br/>Notifications<br/>One-way updates]
    gRPC -->|When to use| UC4[Microservices<br/>Internal APIs<br/>Performance critical]
    
    style HTTP fill:#DDF3EC
    style WS fill:#EAF5FD
    style SSE fill:#FFF6C9
    style gRPC fill:#EDE8FA
```

### Protocol Comparison

| Protocol | Use Case | Advantages | Disadvantages |
|----------|----------|------------|---------------|
| **HTTP/TCP** | REST APIs, CRUD operations | Well-understood, universal support, stateless | Higher latency for real-time |
| **WebSockets** | Chat, gaming, live collaboration | Bidirectional, low latency, persistent | Complex at scale, stateful |
| **SSE** | Live scores, notifications, feeds | Simpler than WebSockets, auto-reconnect | One-way only (server→client) |
| **gRPC** | Internal microservices | Binary protocol, fast, streaming support | Limited browser support |

### HTTP/TCP (Default)

```mermaid
sequenceDiagram
    participant C as Client
    participant LB as Load Balancer
    participant S as Server
    participant DB as Database
    
    C->>LB: HTTP Request (GET /users/123)
    LB->>S: Forward request
    S->>DB: Query user data
    DB-->>S: Return data
    S-->>LB: HTTP Response (200 OK + JSON)
    LB-->>C: Forward response
    
    Note over C,S: Stateless - each request independent
```

**When to use:**
- REST APIs
- Standard CRUD operations
- Stateless services
- Most web applications

**Key characteristics:**
- Request-response model
- Stateless by default
- Easy to scale horizontally
- Well-supported by all infrastructure

---

## Real-time Communication

### WebSockets vs Server-Sent Events

**WebSockets:**
- **Bidirectional** communication where both sides send messages
- Use cases: chat apps, live collaboration, gaming
- More complex to implement and scale

**Server-Sent Events (SSE):**
- **Server-to-client push only**
- Use cases: live scores, notifications, one-way updates
- Simpler than WebSockets, better with standard HTTP infrastructure

> ⚠️ **Common Mistake**: Proposing WebSockets when HTTP with long polling or Server-Sent Events would work fine. WebSockets add significant complexity for maintaining stateful connections at scale. Only reach for them when you genuinely need bidirectional real-time communication.

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    
    rect rgb(225, 245, 255)
    Note over C,S: WebSocket - Bidirectional
    C->>S: Upgrade to WebSocket
    S->>C: Connection Established
    C->>S: Message 1
    S->>C: Message 2
    C->>S: Message 3
    S->>C: Message 4
    Note over C,S: Both can send anytime
    end
    
    rect rgb(255, 244, 225)
    Note over C,S: SSE - Server to Client Only
    C->>S: Request SSE Connection
    S->>C: Event 1
    S->>C: Event 2
    S->>C: Event 3
    Note over C: Client only receives
    end
```

### WebSocket Connection Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Connecting: HTTP Upgrade Request
    Connecting --> Open: Handshake Success
    Connecting --> Failed: Handshake Failed
    Open --> Closing: Close Frame Sent
    Open --> Error: Connection Error
    Closing --> Closed: Close Acknowledged
    Error --> Closed: Cleanup
    Closed --> [*]
    Failed --> [*]
    
    Open --> Open: Send/Receive Messages
```

### Scaling Real-time Connections

```mermaid
graph TB
    subgraph "Clients"
        C1[Client 1]
        C2[Client 2]
        C3[Client 3]
        C4[Client 4]
    end
    
    subgraph "Load Balancer Layer"
        LB[L4 Load Balancer<br/>Sticky Sessions]
    end
    
    subgraph "WebSocket Servers"
        WS1[WS Server 1<br/>1M connections]
        WS2[WS Server 2<br/>1M connections]
    end
    
    subgraph "Message Bus"
        PS[Pub/Sub<br/>Redis/Kafka]
    end
    
    C1 & C2 --> LB
    C3 & C4 --> LB
    
    LB -->|Sticky| WS1
    LB -->|Sticky| WS2
    
    WS1 <--> PS
    WS2 <--> PS
    
    style LB fill:#EAF5FD
    style WS1 fill:#DDF3EC
    style WS2 fill:#DDF3EC
    style PS fill:#FFF6C9
```

**Key Challenges with WebSockets:**
- **Stateful connections**: Can't just throw them behind a standard load balancer
- **Connection persistence**: Need sticky sessions or session affinity
- **Server failures**: What happens when a server goes down with thousands of active connections?
- **Scaling**: Limited by concurrent connections per server

---

## Load Balancing

Load balancing is another area interviewers love to probe. Understanding the difference between Layer 4 and Layer 7 load balancers is crucial.

```mermaid
graph TB
    subgraph "Load Balancer Types"
        L7[Layer 7<br/>Application Level<br/>HTTP Content-aware]
        L4[Layer 4<br/>Transport Level<br/>TCP/UDP]
    end
    
    subgraph "Use Cases"
        L7 -->|Route based on| R1[URL Path<br/>HTTP Headers<br/>Request Content<br/>Cookies]
        L4 -->|Route based on| R2[IP Address<br/>Port Number<br/>Connection Hash]
    end
    
    subgraph "Best For"
        L7 -.-> B1[REST APIs<br/>Microservices<br/>Content Routing<br/>SSL Termination]
        L4 -.-> B2[WebSockets<br/>Persistent Connections<br/>Raw Speed<br/>Any TCP/UDP]
    end
    
    style L7 fill:#EAF5FD
    style L4 fill:#FFF6C9
```

### Layer 7 (Application Load Balancer)

**Operates at:** HTTP/HTTPS level

**Routing capabilities:**
- URL path-based routing (`/api/*` → API servers, `/web/*` → Web servers)
- Header-based routing (mobile vs desktop)
- Host-based routing (different domains to different services)
- Content-based routing (analyze request body)

**Features:**
- SSL/TLS termination
- Cookie-based session affinity
- Request/response modification
- Advanced health checks

```mermaid
graph LR
    C[Client] -->|HTTPS Request| L7[Layer 7 LB]
    
    L7 -->|/api/*| API[API Servers]
    L7 -->|/web/*| WEB[Web Servers]
    L7 -->|/admin/*| ADMIN[Admin Servers]
    
    style L7 fill:#EAF5FD
```

### Layer 4 (Network Load Balancer)

**Operates at:** TCP/UDP level

**Routing capabilities:**
- IP address and port
- Connection hash (source IP + port)
- Simple round-robin or least connections

**Features:**
- Extremely fast (no packet inspection)
- Lower latency
- Handles any TCP/UDP protocol
- Better for persistent connections

```mermaid
graph LR
    C[Client] -->|TCP Connection| L4[Layer 4 LB]
    
    L4 -->|Hash-based| S1[Server 1]
    L4 -->|Distribution| S2[Server 2]
    L4 -->|Maintains| S3[Server 3]
    
    style L4 fill:#FFF6C9
```

### Comparison Table

| Feature | Layer 7 | Layer 4 |
|---------|---------|---------|
| **Speed** | Slower (inspects content) | Faster (no inspection) |
| **Flexibility** | High (content-aware) | Low (connection-based) |
| **Use Case** | HTTP/HTTPS APIs | WebSockets, TCP/UDP |
| **SSL Termination** | Yes | No (pass-through) |
| **Sticky Sessions** | Cookie-based | IP-based |
| **Protocol Support** | HTTP/HTTPS only | Any TCP/UDP |

> 💡 **Interview Tip**: For WebSockets, you typically need Layer 4 balancing because you're maintaining a persistent TCP connection. For standard REST APIs, Layer 7 gives you more flexibility.

---

## Geography and Latency

Geography and latency matter more than most candidates realize. A request from New York to London has a **minimum latency of around 80ms** just from the speed of light through fiber optic cables, before you even process anything.

```mermaid
graph TB
    subgraph "Latency Considerations"
        NY[New York User]
        L[London User]
        T[Tokyo User]
    end
    
    subgraph "US Region"
        US_DC[US Data Center]
        US_CDN[US CDN Edge]
    end
    
    subgraph "EU Region"
        EU_DC[EU Data Center]
        EU_CDN[EU CDN Edge]
    end
    
    subgraph "APAC Region"
        APAC_DC[APAC Data Center]
        APAC_CDN[APAC CDN Edge]
    end
    
    NY -->|~5ms| US_CDN
    NY -->|~20ms| US_DC
    NY -.->|~80ms| EU_DC
    
    L -->|~5ms| EU_CDN
    L -->|~20ms| EU_DC
    L -.->|~80ms| US_DC
    
    T -->|~5ms| APAC_CDN
    T -->|~20ms| APAC_DC
    T -.->|~150ms| US_DC
    
    style US_CDN fill:#DDF3EC
    style EU_CDN fill:#DDF3EC
    style APAC_CDN fill:#DDF3EC
```

### Geographic Latency Facts

| Route | Minimum Latency | Notes |
|-------|----------------|-------|
| **Same City** | 1-5ms | LAN speeds |
| **Same Region** | 5-20ms | Within data center or nearby |
| **Cross-Country (US)** | 40-60ms | NY to SF |
| **Transatlantic** | 80-100ms | NY to London |
| **Transpacific** | 100-150ms | US to Tokyo |
| **Round the World** | 150-200ms | Physical speed of light limit |

### Solutions for Global Low Latency

```mermaid
graph TB
    Start([Global User Base])
    
    Start --> Q1{Content Type?}
    
    Q1 -->|Static Assets| CDN[CDN Distribution<br/>Images, CSS, JS<br/>Cached at Edge]
    Q1 -->|Dynamic Data| Q2{Latency SLA?}
    
    Q2 -->|< 50ms| MULTI[Multi-Region Deployment<br/>Data Replication<br/>Regional Routing]
    Q2 -->|< 200ms| SINGLE[Single Region<br/>+ CDN for static<br/>Acceptable for many apps]
    
    CDN --> SOL1[✓ Cloudflare<br/>✓ AWS CloudFront<br/>✓ Akamai]
    MULTI --> SOL2[✓ Regional databases<br/>✓ Data partitioning<br/>✓ Geo-routing]
    SINGLE --> SOL3[✓ Simpler architecture<br/>✓ Lower cost<br/>✓ Works for many cases]
    
    style CDN fill:#DDF3EC
    style MULTI fill:#EAF5FD
    style SINGLE fill:#FFF6C9
```

### Regional Architecture Example

```mermaid
graph TB
    subgraph "US Region"
        US_USER[US Users]
        US_LB[Load Balancer]
        US_APP[App Servers]
        US_DB[(Database<br/>Primary)]
    end
    
    subgraph "EU Region"
        EU_USER[EU Users]
        EU_LB[Load Balancer]
        EU_APP[App Servers]
        EU_DB[(Database<br/>Replica)]
    end
    
    subgraph "APAC Region"
        AP_USER[APAC Users]
        AP_LB[Load Balancer]
        AP_APP[App Servers]
        AP_DB[(Database<br/>Replica)]
    end
    
    US_USER --> US_LB --> US_APP --> US_DB
    EU_USER --> EU_LB --> EU_APP --> EU_DB
    AP_USER --> AP_LB --> AP_APP --> AP_DB
    
    US_DB -.->|Replication| EU_DB
    US_DB -.->|Replication| AP_DB
    
    style US_DB fill:#DDF3EC
    style EU_DB fill:#EAF5FD
    style AP_DB fill:#FFF6C9
```

**Solution**: If your system needs low latency globally, you'll need regional deployments with data replicated or partitioned by geography. This is why CDNs exist - to serve static content from edge servers close to users.

---

## Network Layers

### Why OSI Model?

The OSI (Open Systems Interconnect) Model provides a **high-level design on how to transmit data from one computational device to another**. Computational devices include laptops, mobiles, smartwatches, desktops, and more.

Understanding the OSI and TCP/IP models helps contextualize where different technologies operate and how data flows through the network stack.

```mermaid
graph TB
    subgraph "OSI Model Overview"
        L7_OSI[Layer 7: Application<br/>HTTP, WebSocket, gRPC, FTP]
        L6_OSI[Layer 6: Presentation<br/>SSL/TLS, Encryption, Compression]
        L5_OSI[Layer 5: Session<br/>Session Management, Authentication]
        L4_OSI[Layer 4: Transport<br/>TCP, UDP, Segments]
        L3_OSI[Layer 3: Network<br/>IP, Routing, Packets]
        L2_OSI[Layer 2: Data Link<br/>Ethernet, MAC, Frames]
        L1_OSI[Layer 1: Physical<br/>Cables, Signals, Bits]
    end
    
    subgraph "What You Need to Know"
        APP[Application Layer<br/>Your APIs and protocols]
        TRANS[Transport Layer<br/>TCP vs UDP<br/>Load balancing]
        NET[Network Layer<br/>IP addressing<br/>Routing decisions]
    end
    
    L7_OSI -.-> APP
    L4_OSI -.-> TRANS
    L3_OSI -.-> NET
    
    style APP fill:#DDF3EC
    style TRANS fill:#EAF5FD
    style NET fill:#FFF6C9
```

### Detailed Layer Breakdown

#### Layer 7: Application Layer

**Unit of Operation:** Application-specific data

**Purpose:** This is where network applications and their protocols live. It provides network services directly to end-users.

```mermaid
graph LR
    subgraph "Application Layer Protocols"
        HTTP[Web Browsers<br/>HTTP/HTTPS<br/>FTP]
        MAIL[Email<br/>SMTP<br/>POP3/IMAP]
        VIDEO[Video Conferencing<br/>Skype/Zoom<br/>Proprietary]
        REMOTE[Remote Access<br/>Telnet<br/>RDP<br/>SSH]
    end
    
    style HTTP fill:#DDF3EC
    style MAIL fill:#EAF5FD
    style VIDEO fill:#FFF6C9
    style REMOTE fill:#EDE8FA
```

**Key Protocols:**
- **HTTP/HTTPS**: Web browsing and REST APIs
- **FTP**: File transfer
- **SMTP**: Sending emails
- **POP3/IMAP**: Receiving emails
- **DNS**: Domain name resolution
- **Telnet/SSH**: Remote access
- **RDP**: Remote Desktop Protocol

**Interview Focus:** This is where your API design decisions (REST, GraphQL, gRPC) live. Understanding protocols helps you choose the right communication pattern.

---

#### Layer 6: Presentation Layer

**Unit of Operation:** Formatted data

**Purpose:** Translates data between the application layer and the network format. Handles data encoding, compression, and encryption.

```mermaid
graph TB
    subgraph "Presentation Layer Functions"
        ENC[Character Encoding<br/>ASCII/Unicode/UTF-8]
        COMP[Data Compression<br/>Audio/Video/Text]
        ENCRYPT[Encryption<br/>SSL/TLS]
        FORMAT[Format Conversion<br/>PDF/JPEG/MPEG]
    end
    
    ENC --> BINARY[Convert to Binary]
    COMP --> BINARY
    ENCRYPT --> BINARY
    FORMAT --> BINARY
    
    BINARY --> NETWORK[Send to Network]
    
    style ENC fill:#DDF3EC
    style COMP fill:#EAF5FD
    style ENCRYPT fill:#FFF6C9
    style FORMAT fill:#EDE8FA
```

**Key Functions:**

1. **Character Encoding/Translation**
   - Converts ASCII/EBCDIC/Unicode/PDF encoded data to binary format
   - **Why it matters**: 1 byte = 8 bits, and 2^8 (256) combinations can fit enough characters without wasting space
   - Handles different character sets across systems

2. **Data Compression**
   - Reduces bandwidth usage
   - Critical for audio and video streaming
   - Lossless (ZIP) vs Lossy (JPEG, MP3) compression

3. **Encryption**
   - SSL/TLS encryption happens here
   - Ensures data confidentiality
   - Certificate validation

**Interview Focus:** When discussing security (HTTPS, TLS) or data optimization (compression), you're dealing with presentation layer concerns.

---

#### Layer 5: Session Layer

**Unit of Operation:** Sessions/Connections

**Purpose:** Establishes, manages, and terminates sessions between applications. Handles authentication and authorization.

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Session Layer
    participant App as Application
    
    C->>S: Request Connection
    S->>S: Authenticate User
    S->>S: Create Session (Cookie/Token)
    S->>App: Establish Session
    
    loop Active Session
        C->>S: Send Request (with session)
        S->>S: Validate Session
        S->>App: Forward Request
        App-->>S: Response
        S-->>C: Send Response
    end
    
    C->>S: End Session
    S->>App: Terminate Connection
    S->>S: Clear Session Data
```

**Key Functions:**

1. **Session Management**
   - Establishes, maintains, and terminates connections
   - Does NOT modify data, just manages the connection
   - Uses cookies, tokens, or session IDs

2. **Authorization and Authentication**
   - Verifies user identity
   - Manages permissions
   - Token validation (JWT, OAuth)

3. **Security**
   - SSL/TLS session establishment
   - Certificate exchange
   - Secure channel setup

**Common Implementations:**
- HTTP Cookies
- JWT (JSON Web Tokens)
- Session IDs
- OAuth tokens

**Interview Focus:** When discussing authentication, session management, or stateful connections, you're operating at the session layer.

---

#### Layer 4: Transport Layer

**Unit of Operation:** Segments

**Purpose:** Ensures reliable data transfer between hosts. Handles segmentation, flow control, and error control.

```mermaid
graph TB
    subgraph "Transport Layer Functions"
        SEG[Segmentation<br/>Break data into segments]
        FLOW[Flow Control<br/>Rate management]
        ERROR[Error Control<br/>Checksum & retransmission]
        PORT[Port Addressing<br/>Application identification]
    end
    
    DATA[Application Data] --> SEG
    SEG --> FLOW
    FLOW --> ERROR
    ERROR --> PORT
    PORT --> SEGMENT[Segment with:<br/>- Sequence number<br/>- Port number<br/>- Checksum]
    
    style SEG fill:#DDF3EC
    style FLOW fill:#EAF5FD
    style ERROR fill:#FFF6C9
    style PORT fill:#EDE8FA
```

**Key Functions:**

1. **Segmentation**
   - Takes data from session layer and breaks it into segments
   - Each segment has:
     - **Sequence number**: For ordering and reassembly
     - **Port number**: Identifies destination application (e.g., port 80 for HTTP, 443 for HTTPS)
   - TCP and UDP have different segment sizes

2. **Flow Control**
   - Controls the rate at which data is sent from server to client
   - Prevents overwhelming the receiver
   - Sliding window mechanism

3. **Error Control**
   - Automatic Repeat Request (ARQ) to recover lost data
   - Computes **checksum** for each segment
   - Detects data corruption over physical layer
   - Adds checksum bits to segment tail

**Segment Structure:**
```
+------------------+------------------+
| Source Port (16) | Dest Port (16)   |
+------------------+------------------+
| Sequence Number (32 bits)           |
+--------------------------------------+
| Acknowledgment Number (32 bits)     |
+--------------------------------------+
| Data | Flags | Window Size          |
+--------------------------------------+
| Checksum        | Urgent Pointer    |
+--------------------------------------+
| Data ...                            |
+--------------------------------------+
```

**Interview Focus:** Understanding TCP vs UDP, port numbers, and reliability mechanisms is crucial for system design discussions.

---

#### Layer 3: Network Layer

**Unit of Operation:** Packets

**Purpose:** Handles logical addressing (IP) and routing. Determines the best path for data to travel from source to destination.

```mermaid
graph TB
    subgraph "Network Layer Functions"
        LOG[Logical Addressing<br/>IP Address Assignment]
        ROUTE[Routing<br/>Path Selection]
        PATH[Path Determination<br/>Best Route Selection]
        PACK[Packet Formation<br/>Add IP Headers]
    end
    
    SEGMENT[Segment from Transport] --> PACK
    PACK --> LOG
    LOG --> ROUTE
    ROUTE --> PATH
    PATH --> PACKET[IP Packet with:<br/>- Source IP<br/>- Destination IP<br/>- TTL<br/>- Protocol]
    
    style LOG fill:#DDF3EC
    style ROUTE fill:#EAF5FD
    style PATH fill:#FFF6C9
    style PACK fill:#EDE8FA
```

**Key Functions:**

1. **Packets**
   - Segment + IP header information = Packet
   - Contains source and destination IP addresses

2. **Logical Addressing (IP)**
   - IPv4: 32-bit addresses (e.g., 192.168.1.1)
   - IPv6: 128-bit addresses (e.g., 2001:0db8:85a3::8a2e:0370:7334)
   - Uniquely identifies devices on a network

3. **Routing (with Masking)**
   - Forwards packets to destination using subnet masks
   - Routers make forwarding decisions
   - ISP maintains DNS to resolve names to IP addresses

4. **Path Determination**
   - Selects the best path based on:
     - Hop count
     - Bandwidth
     - Latency
     - Network congestion
   - Uses routing protocols: OSPF, BGP, RIP

**Common Protocols:**
- **IPv4/IPv6**: Internet Protocol versions
- **ICMP**: Internet Control Message Protocol (ping, traceroute)
- **ARP**: Address Resolution Protocol (IP to MAC)
- **Routing Protocols**: OSPF, BGP, RIP

**Interview Focus:** IP addressing, routing decisions, and geographic distribution discussions happen at this layer.

---

#### Layer 2: Data Link Layer

**Unit of Operation:** Frames

**Purpose:** Provides node-to-node data transfer. Handles MAC addressing, error detection, and media access control.

```mermaid
graph TB
    subgraph "Data Link Layer Functions"
        MAC[Physical Addressing<br/>MAC Address]
        ACCESS[Media Access Control<br/>Collision Avoidance]
        ERR[Error Detection<br/>CRC/Checksum]
        FRAME[Framing<br/>Add Headers & Tail]
    end
    
    PACKET[Packet from Network] --> FRAME
    FRAME --> MAC
    MAC --> ACCESS
    ACCESS --> ERR
    ERR --> FINAL[Frame with:<br/>- MAC Source<br/>- MAC Destination<br/>- IP Header<br/>- Data<br/>- Tail CRC]
    
    style MAC fill:#DDF3EC
    style ACCESS fill:#EAF5FD
    style ERR fill:#FFF6C9
    style FRAME fill:#EDE8FA
```

**Key Functions:**

1. **Physical Addressing (MAC)**
   - **MAC Address**: Unique 48-bit hardware address
   - Burned into Network Interface Card (NIC)
   - Format: `AA:BB:CC:DD:EE:FF`
   - Used for local network communication

2. **Access to Physical Medium**
   - Controls access to copper wires, Ethernet cables, fiber optics
   - NIC (Network Interface Card) operates here

3. **Media Access Control (MAC)**
   - Reduces collisions across mediums
   - CSMA/CD (Carrier Sense Multiple Access with Collision Detection)
   - Ensures orderly access to shared medium

4. **Error Detection**
   - Detects errors in received frames
   - Uses CRC (Cyclic Redundancy Check)
   - Adds error detection bits to frame tail

**Frame Structure:**
```
+------------------+------------------+
| Destination MAC  | Source MAC       |
+------------------+------------------+
| Type/Length      | IP Packet        |
+------------------+------------------+
| Data Payload ...                    |
+--------------------------------------+
| Frame Check Sequence (CRC)          |
+--------------------------------------+
```

**Technologies:**
- Ethernet
- Wi-Fi (802.11)
- PPP (Point-to-Point Protocol)
- Switches operate at this layer

**Interview Focus:** Understanding MAC addresses, switching, and local network communication.

---

#### Layer 1: Physical Layer

**Unit of Operation:** Bits

**Purpose:** Converts digital data into electrical, optical, or radio signals for transmission over physical medium.

```mermaid
graph LR
    subgraph "Physical Layer"
        DIGITAL[Digital Data<br/>Bits: 0s and 1s]
        CONVERT[Signal Conversion]
        MEDIUM[Transmission Medium]
    end
    
    DIGITAL -->|Encoding| CONVERT
    
    CONVERT -->|Electrical| COPPER[Copper Wires<br/>Ethernet Cables]
    CONVERT -->|Light| FIBER[Fiber Optics<br/>High Speed]
    CONVERT -->|Radio| WIRELESS[Wireless<br/>Wi-Fi/4G/5G]
    
    COPPER & FIBER & WIRELESS --> MEDIUM
    
    style COPPER fill:#DDF3EC
    style FIBER fill:#EAF5FD
    style WIRELESS fill:#FFF6C9
```

**Key Functions:**

1. **Bit Transmission**
   - Converts bits (0s and 1s) to signals
   - Digital to analog conversion
   - Signal modulation

2. **Physical Characteristics**
   - Voltage levels (for electrical signals)
   - Light wavelengths (for fiber optics)
   - Radio frequencies (for wireless)

**Transmission Mediums:**

**Guided Mediums** (Physical cables):
- **Copper Wires**: Twisted pair cables (Cat5e, Cat6)
- **Coaxial Cables**: TV cables, older networks
- **Fiber Optic Cables**: High-speed, long-distance

**Unguided Mediums** (Wireless):
- **Radio Waves**: Wi-Fi, Bluetooth
- **Microwaves**: Satellite communication
- **Infrared**: Short-range (remote controls)

**Transmission Modes:**

```mermaid
graph TB
    subgraph "Simplex"
        A1[Device A] -->|One direction only| B1[Device B]
        EX1[Example: TV broadcast]
    end
    
    subgraph "Half Duplex"
        A2[Device A] <-->|Both directions<br/>Not simultaneous| B2[Device B]
        EX2[Example: Walkie-talkie]
    end
    
    subgraph "Full Duplex"
        A3[Device A] <-->|Both directions<br/>Simultaneously| B3[Device B]
        EX3[Example: Phone call]
    end
    
    style A1 fill:#FCE5EA
    style B1 fill:#FCE5EA
    style A2 fill:#FFF6C9
    style B2 fill:#FFF6C9
    style A3 fill:#DDF3EC
    style B3 fill:#DDF3EC
```

- **Simplex**: One direction only (e.g., TV broadcast)
- **Half Duplex**: Both directions, but one at a time (e.g., walkie-talkie)
- **Full Duplex**: Both directions simultaneously (e.g., phone call, modern Ethernet)

**Network Types by Physical Scope:**
- **PAN** (Personal Area Network): Bluetooth, USB
- **LAN** (Local Area Network): Office, home network
- **WLAN** (Wireless LAN): Wi-Fi networks
- **CAN** (Campus Area Network): University campus
- **MAN** (Metropolitan Area Network): City-wide
- **WAN** (Wide Area Network): Internet, cross-country

**Interview Focus:** Understanding physical constraints (latency due to speed of light in fiber) and transmission medium choices.

---

### Complete Data Flow Through OSI Layers

![OSI encapsulation and decapsulation: read down the sender stack, cross the medium, then read up the receiver stack.](../../content/visuals/osi-encapsulation.svg)

### Layer-by-Layer Data Transformation

```mermaid
graph LR
    subgraph "Data Encapsulation Process"
        D1[User Data<br/>Hello World]
        D2[Compressed<br/>Encrypted Data]
        D3[Session Info<br/>+ Data]
        D4[Segment<br/>Port: 443<br/>Seq: 1<br/>+ Data]
        D5[Packet<br/>IP: 192.168.1.1<br/>+ Segment]
        D6[Frame<br/>MAC: AA:BB:CC<br/>+ Packet + CRC]
        D7[Bits<br/>01010101...]
    end
    
    D1 -->|Presentation| D2
    D2 -->|Session| D3
    D3 -->|Transport| D4
    D4 -->|Network| D5
    D5 -->|Data Link| D6
    D6 -->|Physical| D7
    
    style D1 fill:#DDF3EC
    style D4 fill:#EAF5FD
    style D5 fill:#FFF6C9
    style D6 fill:#EDE8FA
```

### Quick Reference: What Happens at Each Layer

| Layer | Adds | Unit | Key Info |
|-------|------|------|----------|
| **7. Application** | Application data | Data | HTTP request, email, etc. |
| **6. Presentation** | Formatting | Data | Encryption, compression |
| **5. Session** | Session tokens | Data | Authentication, session ID |
| **4. Transport** | Port numbers, sequence | **Segment** | Source port, dest port, checksum |
| **3. Network** | IP addresses | **Packet** | Source IP, dest IP, TTL |
| **2. Data Link** | MAC addresses, CRC | **Frame** | Source MAC, dest MAC, error check |
| **1. Physical** | - | **Bits** | Electrical/optical/radio signals |

### TCP vs UDP

```mermaid
graph LR
    subgraph "TCP (Transmission Control Protocol)"
        TCP1[Reliable delivery<br/>Guaranteed order]
        TCP2[Connection-oriented<br/>3-way handshake]
        TCP3[Error checking<br/>Retransmission]
        TCP4[Flow control<br/>Congestion control]
    end
    
    subgraph "UDP (User Datagram Protocol)"
        UDP1[No delivery guarantee<br/>Fire and forget]
        UDP2[Connectionless<br/>No handshake]
        UDP3[No error recovery<br/>Fast]
        UDP4[No flow control<br/>Low overhead]
    end
    
    TCP1 & TCP2 & TCP3 -->|Use for| TCPU[HTTP/HTTPS<br/>WebSockets<br/>Database connections<br/>File transfers]
    
    UDP1 & UDP2 & UDP3 -->|Use for| UDPU[Video streaming<br/>Gaming<br/>DNS queries<br/>VoIP]
    
    style TCP1 fill:#EAF5FD
    style TCP2 fill:#EAF5FD
    style TCP3 fill:#EAF5FD
    style UDP1 fill:#FFF6C9
    style UDP2 fill:#FFF6C9
    style UDP3 fill:#FFF6C9
```

---

## 🏭 Production Networking Tricks

### HTTP/2 — Multiplexing and Header Compression

HTTP/1.1 opens a new TCP connection per request (or reuses via keep-alive but still serializes). HTTP/2 multiplexes multiple requests over one connection:

```mermaid
graph TB
    subgraph "HTTP/1.1"
        C1[Connection 1: Request A]
        C2[Connection 2: Request B]
        C3[Connection 3: Request C]
        NOTE1[3 separate TCP connections<br/>3x TLS handshakes<br/>3x slow-start overhead]
    end

    subgraph "HTTP/2"
        CONN[One TCP Connection]
        CONN --> S1[Stream 1: Request A]
        CONN --> S2[Stream 2: Request B]
        CONN --> S3[Stream 3: Request C]
        NOTE2["1 connection, 3 parallel streams<br/>1 TLS handshake<br/>Header compression (HPACK)"]
    end

    style NOTE1 fill:#FCE5EA
    style NOTE2 fill:#DDF3EC
```

**gRPC is built on HTTP/2** — this is why gRPC can stream bidirectionally without WebSockets.

**Enable HTTP/2 in Nginx**:
```nginx
server {
    listen 443 ssl http2;    # Enable HTTP/2
    ssl_certificate /etc/ssl/cert.pem;
    # ...
}
```

---

### HTTP/3 / QUIC — The Future of Web Transport

HTTP/3 replaces TCP with **QUIC (Quick UDP Internet Connections)** — a UDP-based protocol with built-in reliability:

```mermaid
graph LR
    subgraph "TCP-based (HTTP/1.1 & HTTP/2)"
        LOSS[Packet Loss]
        LOSS -->|Head-of-line blocking| STALL[All streams stall<br/>until lost packet retransmitted]
    end

    subgraph "QUIC-based (HTTP/3)"
        LOSS2[Packet Loss]
        LOSS2 -->|Only affected stream stalls| CONT[Other streams continue<br/>independently]
    end

    style STALL fill:#FCE5EA
    style CONT fill:#DDF3EC
```

**Key benefits of HTTP/3**:
- 0-RTT connection resumption (no handshake on reconnect)
- No head-of-line blocking per stream
- Connection migration (switch from WiFi → 4G without reconnecting)

**Who uses it**: Cloudflare serves ~25% of traffic over HTTP/3. Google (QUIC since 2013). YouTube, Google Search, Gmail all use HTTP/3.

**In interviews**: Mention HTTP/3 when discussing mobile clients or lossy networks (gaming, video streaming, global users on variable connectivity).

---

### Connection Pooling — Never Open Raw Connections

Opening a database connection takes 50-100ms (TCP handshake + auth + session setup). At 10,000 req/sec, this is catastrophic:

```mermaid
graph TB
    subgraph "Without Connection Pool"
        APP1[App Server: 100 req/sec]
        APP1 -->|Open new connection each request| DB[(PostgreSQL<br/>Max 100 connections)]
        NOTE1[❌ 100ms overhead per request<br/>❌ DB connection limit reached quickly]
    end

    subgraph "With Connection Pool (PgBouncer)"
        APP2[App Server: 1000 req/sec]
        POOL[PgBouncer<br/>Pool: 20 connections]
        DB2[(PostgreSQL<br/>20 actual connections)]

        APP2 --> POOL
        POOL --> DB2
        NOTE2[✅ 20 connections serve 1000 req/sec<br/>✅ Sub-ms connection checkout]
    end

    style NOTE1 fill:#FCE5EA
    style NOTE2 fill:#DDF3EC
```

**PgBouncer configuration** (used at Heroku, Render, Supabase):
```ini
[databases]
mydb = host=localhost port=5432 dbname=production

[pgbouncer]
pool_mode = transaction    # Pool per transaction (most efficient)
max_client_conn = 1000     # App can open 1000 connections to PgBouncer
default_pool_size = 20     # Only 20 actual PostgreSQL connections
```

**Pool modes**:
- `session` — one real connection per client session (least efficient)
- `transaction` — connection returned to pool after each transaction (most common)
- `statement` — connection returned after each statement (only for simple queries)

**Real numbers**: Shopify runs 50,000+ app connections through PgBouncer pools of ~500 PostgreSQL connections.

---

### TCP Tuning for High-Throughput Servers

Defaults are designed for 1990s internet. Production servers need tuning:

```bash
# /etc/sysctl.conf on Linux

# Increase backlog — number of connections waiting in accept queue
net.core.somaxconn = 65535
net.ipv4.tcp_max_syn_backlog = 65535

# TIME_WAIT: release ports faster (default 60s → affects high-connection-rate servers)
net.ipv4.tcp_tw_reuse = 1
net.ipv4.tcp_fin_timeout = 15

# Increase port range for outbound connections (default 32768-60999)
net.ipv4.ip_local_port_range = 1024 65535

# TCP keepalive — detect dead connections sooner
net.ipv4.tcp_keepalive_time = 60       # Start probing after 60s idle
net.ipv4.tcp_keepalive_intvl = 10      # Probe every 10s
net.ipv4.tcp_keepalive_probes = 6      # Drop after 6 failures (60s total)

# Increase receive/send buffer for high-bandwidth connections
net.core.rmem_max = 134217728
net.core.wmem_max = 134217728
```

**TCP_NODELAY** — Disable Nagle's algorithm for latency-sensitive apps:
```python
import socket

sock = socket.socket()
sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
# Sends small packets immediately instead of batching
# Critical for: gaming, trading systems, real-time collaboration
```

---

### Circuit Breakers — Fail Fast, Recover Gracefully

Without circuit breakers, a slow downstream service causes thread pool exhaustion:

```mermaid
stateDiagram-v2
    [*] --> Closed: System starts healthy
    Closed --> Open: Error rate > 50% in 10s window
    Open --> HalfOpen: Wait 30s (recovery period)
    HalfOpen --> Closed: Test request succeeds
    HalfOpen --> Open: Test request fails

    Closed: CLOSED<br/>All requests pass through
    Open: OPEN<br/>All requests fail fast (no network call)
    HalfOpen: HALF-OPEN<br/>One test request allowed
```

```python
from pybreaker import CircuitBreaker

payment_breaker = CircuitBreaker(
    fail_max=5,        # Open after 5 failures
    reset_timeout=30,  # Try again after 30s
)

@payment_breaker
def charge_customer(amount):
    return payment_service.charge(amount)

# When payment service is down:
# - First 5 calls: try and fail (normal)
# - After 5th failure: circuit opens
# - Next 30s: all calls fail instantly (no network wait)
# - After 30s: one test call tries → circuit closes if success
```

**Libraries**: Hystrix (Netflix, Java), Resilience4j (Java), pybreaker (Python), go-breaker (Go).

**Netflix** invented Hystrix to handle cascading failures across 700+ microservices. Their rule: every external call has a circuit breaker + timeout.

---

### Service Mesh — Networking as Infrastructure

In microservices, each service needs: retries, timeouts, circuit breakers, mTLS, tracing. A service mesh handles all of this at the infrastructure level (not in application code):

```mermaid
graph TB
    subgraph "Service A Pod"
        SA[Service A]
        PROXY_A[Envoy Sidecar Proxy]
        SA --> PROXY_A
    end

    subgraph "Service B Pod"
        PROXY_B[Envoy Sidecar Proxy]
        SB[Service B]
        PROXY_B --> SB
    end

    PROXY_A -->|mTLS + retries + tracing| PROXY_B

    CTRL[Control Plane<br/>Istio / Linkerd]
    CTRL -.->|Configure| PROXY_A
    CTRL -.->|Configure| PROXY_B

    NOTE[Application code: zero networking code<br/>Sidecar handles: mTLS, retries, circuit breakers, metrics]

    style NOTE fill:#DDF3EC
    style CTRL fill:#EAF5FD
```

**Tools**: Istio (Google), Linkerd (CNCF), AWS App Mesh, Consul Connect.

**Use in interviews**: Mention service mesh when designing microservices that need consistent security (mTLS), observability (distributed tracing), and reliability (retries) without polluting application code.

---

### Real-World Protocol Choices

| Company | Protocol | Why |
|---------|----------|-----|
| **Discord** | WebSockets | Real-time messages, voice presence. Maintains 7M+ concurrent WS connections |
| **Slack** | WebSockets with HTTP fallback | Chat; falls back to HTTP long polling for restrictive firewalls |
| **Uber** | gRPC for internal, REST for mobile | gRPC for high-throughput dispatch; REST for broad mobile compatibility |
| **Netflix** | HTTP/2 + gRPC internally | Streaming metadata over gRPC between microservices |
| **Cloudflare** | QUIC/HTTP3 | Edge servers; 25%+ of traffic is HTTP/3 |
| **WhatsApp** | XMPP over TCP | Persistent connection; custom protocol on top of XMPP |

---

### Anycast — How Cloudflare / Google DNS Work

Traditional unicast: one IP maps to one server. Anycast: same IP advertised from many locations, BGP routes you to nearest:

```mermaid
graph TB
    NYC[User in NYC] -->|DNS lookup 1.1.1.1| NYC_CF[Cloudflare NYC PoP<br/>IP: 1.1.1.1]
    LON[User in London] -->|DNS lookup 1.1.1.1| LON_CF[Cloudflare London PoP<br/>IP: 1.1.1.1]
    TOK[User in Tokyo] -->|DNS lookup 1.1.1.1| TOK_CF[Cloudflare Tokyo PoP<br/>IP: 1.1.1.1]

    NOTE[Same IP 1.1.1.1<br/>BGP routes to nearest PoP<br/>~5ms from anywhere on Earth]

    style NOTE fill:#DDF3EC
```

**Why it matters**: Anycast makes Cloudflare DDoS-resistant. A 1 Tbps attack hits one PoP, which has spare capacity. The other 299 PoPs are unaffected.

**In interviews**: When discussing global low-latency DNS or DDoS mitigation, anycast is the answer.

---

## Best Practices

### Decision Framework

```mermaid
flowchart TD
    Start([Choose Communication Protocol])
    
    Start --> Q1{Real-time<br/>bidirectional?}
    
    Q1 -->|Yes| Q2{Both sides<br/>send messages?}
    Q1 -->|No| REST[HTTP/REST<br/>Standard choice]
    
    Q2 -->|Yes| WS[WebSockets<br/>Chat, Gaming]
    Q2 -->|No| SSE[Server-Sent Events<br/>Notifications, Feeds]
    
    REST --> Q3{Internal service<br/>communication?}
    Q3 -->|Yes, performance critical| GRPC[gRPC<br/>Binary protocol]
    Q3 -->|No| FINAL_REST[REST APIs<br/>JSON over HTTP]
    
    style FINAL_REST fill:#DDF3EC
    style WS fill:#EAF5FD
    style SSE fill:#FFF6C9
    style GRPC fill:#EDE8FA
```

### Common Patterns

#### 1. Public API Pattern
```
Clients (Mobile/Web) → CDN → Layer 7 LB → API Servers → Database
```

#### 2. Real-time Chat Pattern
```
Clients → Layer 4 LB → WebSocket Servers → Pub/Sub (Redis/Kafka) → Database
```

#### 3. Microservices Pattern
```
Public: REST (Layer 7 LB) → API Gateway
Internal: gRPC → Service Mesh → Microservices
```

### Interview Tips

```mermaid
mindmap
  root((Networking<br/>Interview Tips))
    Default to HTTP/TCP
      REST for 90% cases
      Well understood
      Easy to scale
    Real-time?
      SSE for one-way
      WebSockets for bidirectional
      Justify complexity
    Load Balancing
      L7 for HTTP
      L4 for WebSockets
      Know trade-offs
    Geography
      Mention latency
      CDN for static
      Regional deployment
    Don't Over-engineer
      Start simple
      Add complexity when needed
      Justify decisions
```

### Key Takeaways

1. **Default to HTTP/TCP**: It handles 90% of use cases and is well-understood
2. **WebSockets = Complexity**: Only use when you need bidirectional real-time communication
3. **SSE is Simpler**: For one-way server push, SSE is easier than WebSockets
4. **Layer 4 vs Layer 7**: Know when to use each (WebSockets = L4, REST APIs = L7)
5. **Geography Matters**: 80ms NY→London is unavoidable physics
6. **gRPC for Internal**: High-performance binary protocol for microservices
7. **CDN for Static**: Always mention CDN for images, CSS, JS
8. **Stateful = Hard**: WebSocket connections are stateful and harder to scale

---

## Summary

```mermaid
graph TB
    subgraph "Protocol Selection"
        P1[HTTP/TCP<br/>Default]
        P2[WebSockets<br/>Bidirectional RT]
        P3[SSE<br/>Server Push]
        P4[gRPC<br/>Internal]
    end
    
    subgraph "Load Balancing"
        L1[Layer 7<br/>HTTP Aware]
        L2[Layer 4<br/>TCP/UDP]
    end
    
    subgraph "Geographic Distribution"
        G1[CDN<br/>Static Assets]
        G2[Multi-Region<br/>Low Latency]
        G3[Single Region<br/>+ CDN]
    end
    
    P1 --> L1
    P2 --> L2
    P3 --> L1
    P4 --> L2
    
    L1 & L2 --> G1 & G2 & G3
    
    style P1 fill:#DDF3EC
    style P2 fill:#EAF5FD
    style P3 fill:#FFF6C9
    style P4 fill:#EDE8FA
```

**Remember**: Networking in system design interviews is about making practical choices that you can justify. Start with the simple, well-understood options (HTTP/TCP, REST) and only add complexity (WebSockets, multi-region) when you have a clear reason backed by requirements.

---

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: From a URL to the First Byte

<details>
<summary><strong>Q1 · Mid</strong> · What happens on the network between typing <code>https://example.com</code> and receiving the first byte of the page?</summary>

Several steps, and most of them cost a full round trip before any page data moves:

1. **DNS** turns the name into an IP address, often straight from a cache.
2. The **TCP three-way handshake** (SYN, SYN-ACK, ACK) opens a connection and agrees on starting sequence numbers. One round trip.
3. The **TLS handshake** agrees on keys and checks the server's certificate. TLS 1.3 needs one more round trip.
4. The **HTTP request and response** take one more round trip.

So a new HTTPS connection to a server 80ms away waits about three round trips, roughly 240ms, before the first byte. That is why connection reuse, CDNs and HTTP/3 matter.

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is the difference between TCP and UDP, and when would you pick UDP?</summary>

**TCP** is connection-oriented. It opens with a handshake, then gives reliable, ordered delivery with retransmission, flow control and congestion control. **UDP** just sends datagrams: no handshake, no retransmission and no ordering, so a lost packet is simply gone. Pick UDP when a late packet is worthless anyway, as in live voice, video, games and most DNS lookups. Pick TCP for HTTP/1.1 and HTTP/2, WebSockets, database connections and file transfers. The price of TCP is the handshake and the stall while it retransmits. UDP is also a base to build on: QUIC adds its own reliability on top of it.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What does DNS do, and why doesn't a DNS change reach every user at once?</summary>

**DNS** maps a name such as api.example.com to an IP address, so clients keep a stable name while the servers behind it change. A resolver walks the hierarchy to the domain's authoritative server and returns the record. Every record carries a **TTL**: how long resolvers and clients may cache it. Until that TTL runs out, caches keep handing out the old address. So lower the TTL well before you move a service to a new IP, and don't rely on DNS alone for fast failover.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What does a load balancer do, and what is the difference between a Layer 4 and a Layer 7 one?</summary>

A load balancer spreads incoming connections or requests across a pool of servers and stops sending traffic to servers that fail health checks. A **Layer 4** balancer works at the TCP/UDP level and routes on IP, port or a connection hash, without reading the request. That makes it very fast and protocol-agnostic. A **Layer 7** balancer understands HTTP, so it can route by URL path, header, host or cookie, and it can terminate TLS. The trade-off is speed and simplicity versus content-aware flexibility.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · How does a WebSocket connection start, and why does it begin as an HTTP request?</summary>

The client sends an ordinary HTTP/1.1 request with an `Upgrade: websocket` header. If the server agrees, it answers **101 Switching Protocols**, and from then on the same TCP connection carries WebSocket frames in both directions. Starting as HTTP lets WebSockets use ports 80 and 443 and pass through existing HTTP infrastructure. After the upgrade the connection stays open, which makes the server that holds it stateful. Either side can send Ping and Pong frames to check that the other end is still there.

</details>

<details>
<summary><strong>Q6 · Mid</strong> · What is long polling, and how does it differ from regular polling and from SSE?</summary>

With **regular polling**, the client asks "anything new?" on a timer, and most answers are empty. With **long polling**, the server holds the request open until it has data or a timeout passes, answers, and the client immediately asks again. Updates arrive almost at once over plain HTTP, at the cost of one request per update. **SSE** keeps a single HTTP response open and streams many events down it, and the browser reconnects by itself if it drops. A delivery-tracking page, for example, works fine with long polling or SSE and needs no WebSocket.

</details>

### 🌐 Protocols and Real-time

<details>
<summary><strong>Q7 · Mid</strong> · You are starting a new service. Which protocol do you default to, and why?</summary>

Default to **HTTP over TCP**, usually REST. It is well understood, supported everywhere, stateless, and easy to scale horizontally, and it handles roughly 90% of use cases. The trade-off is higher latency for real-time needs. Move to WebSockets, SSE or gRPC only when a requirement forces it.

</details>

<details>
<summary><strong>Q8 · Mid</strong> · A live score ticker and a chat app both need real-time updates. Which of WebSockets or SSE fits each?</summary>

The score ticker fits **SSE**, because data only flows server to client. SSE is simpler than WebSockets, works with standard HTTP infrastructure, and reconnects automatically. Chat fits **WebSockets**, because both sides send messages at any time. Choose the simplest option that covers the direction of data flow.

</details>

<details>
<summary><strong>Q9 · Senior</strong> · A teammate proposes WebSockets for a notification feed. How do you respond?</summary>

Push back, because notifications are one-way and **SSE** (or even long polling) is enough. WebSockets add **stateful connections**: they need sticky sessions or a suitable load balancer, a server failure drops thousands of live connections, and each server is capped by how many connections it can hold. Proposing WebSockets when simpler options work is a common mistake. Reach for them only when clients must also send frequent messages back.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · Why use gRPC between internal services but REST for public clients?</summary>

**gRPC** is a fast binary protocol with streaming support, built on HTTP/2, so it suits high-throughput service-to-service calls. Its weakness is limited browser support. **REST** over HTTP works with every client and tool, which matters for public and mobile APIs. Uber is an example: gRPC internally for dispatch and REST for mobile compatibility.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · A WebSocket server holding thousands of connections crashes. What happens, and how do you design for it?</summary>

Every client on that server loses its connection and must reconnect, and the load balancer sends it to a surviving server. To make that safe, keep no important state only in server memory, and put a **pub/sub bus** (Redis or Kafka) between the WebSocket servers so any server can deliver a message to any client. Detect dead connections quickly with heartbeats. Have clients reconnect with **exponential backoff and jitter**, so thousands of them do not hit the survivors in the same second. The trade-off is extra infrastructure and a reconnect storm you must plan capacity for.

</details>

<details>
<summary><strong>Q12 · Staff</strong> · Discord holds 7M+ concurrent WebSocket connections. How would you size the fleet?</summary>

At an optimistic 1M connections per tuned WebSocket server, 7M connections needs at least seven servers on paper. A more typical planning figure is about 100k per server, which gives 70 or more. Real capacity depends on memory per connection and kernel tuning, so you would measure it. Then add headroom: if one server dies, its connections land on the rest, so plan for at least one server of spare capacity and a reconnect burst. Cross-server delivery goes through the pub/sub layer, which becomes its own scaling concern.

</details>

### ⚖️ Load Balancing

<details>
<summary><strong>Q13 · Senior</strong> · Which balancer would you put in front of WebSocket servers, and is Layer 7 ruled out?</summary>

Default to **Layer 4**: WebSockets are long-lived TCP connections, there is no need to inspect content, and L4 is fastest and handles persistent connections well. Layer 7 is not ruled out, since many L7 balancers can proxy the WebSocket upgrade. Justify the choice by the need for persistent connections and low overhead, not by saying L7 cannot work. Use L7 for REST APIs where routing flexibility matters.

</details>

<details>
<summary><strong>Q14 · Senior</strong> · You must send <code>/api/*</code>, <code>/web/*</code> and <code>/admin/*</code> to different server pools and terminate TLS at the edge. What do you use?</summary>

Use a **Layer 7** load balancer. Path-based routing needs the balancer to decrypt and read each HTTP request, which an L4 balancer never does: it sees only IPs and ports (some L4 balancers can terminate TLS, but none can route by URL path). L7 also gives header and host routing, cookie affinity and richer health checks. The cost is that it inspects every request, so it is slower than L4.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · What are the trade-offs of sticky sessions, and how do they differ between L7 and L4?</summary>

L7 balancers can pin a client with a **cookie**, while L4 balancers pin by **source IP**. IP-based stickiness is coarser: many clients behind one NAT share an address, so they pile onto one server and load becomes uneven. In both cases, a server failure loses whatever session state lived only on it, and a hot server cannot shed its pinned clients. Prefer keeping state outside the server, and use stickiness only where a persistent connection genuinely requires it.

</details>

### 🌍 Geography and Latency

<details>
<summary><strong>Q16 · Mid</strong> · A product manager wants under 50ms response times for London users, but all servers are in New York. Is that achievable?</summary>

No. A New York to London round trip is about 80ms in practice (typically 80-100ms transatlantic), before the server does any work. Physics alone sets the floor: about 5,600 km each way through fiber, where light travels about 200,000 km per second, is already roughly 56ms per round trip, and real cables are longer than the straight line. A new connection pays several round trips more for the TCP and TLS handshakes. The fix is to move content or data closer to users (a CDN or a European region), not to tune the server.

</details>

<details>
<summary><strong>Q17 · Mid</strong> · What does a CDN buy you, and what does it not solve?</summary>

A **CDN** caches static assets (images, CSS, JS) at edge servers near users, so they load in about 5ms instead of 80ms or more from a distant origin. It does not help with dynamic or personalized data that must come from your database. For that you need regional deployments or accept the latency. Mention a CDN for static content in almost every global design.

</details>

<details>
<summary><strong>Q18 · Senior</strong> · Your users are global. How do you decide between one region plus a CDN and multi-region?</summary>

Start from the content and the latency target. Static assets go on a CDN. For dynamic data with an SLA under about 50ms, you need **multi-region** deployment with replicated data and geo-routing. If under about 200ms is acceptable, a **single region plus a CDN** is simpler and cheaper, and works for many apps. Multi-region costs more in complexity and data replication, so only pay for it when the SLA demands it.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · You deploy to US, EU and APAC with the primary database in the US. What problems appear and how do you address them?</summary>

Reads can be served from local replicas, but every write from EU or APAC still travels to the US primary, paying the 80-150ms cross-ocean cost. Replicas also lag the primary, so users can read stale data. You can partition data by geography so users write to their home region, at the cost of harder cross-region queries. The choice depends on how much stale reads and write latency matter for the product.

</details>

### 🏭 Production Networking

<details>
<summary><strong>Q20 · Senior</strong> · Why use a connection pool like PgBouncer, and what does it change?</summary>

Opening a database connection costs 50-100ms (TCP handshake, auth, session setup), which is crippling at thousands of requests per second, and PostgreSQL has a hard connection limit. A pool keeps a small set of real connections and hands them out: for example, 1000 client connections can share 20 real ones. In **transaction mode** the connection returns to the pool after each transaction, which is most efficient. The trade-off is that you cannot rely on session-level state across transactions.

</details>

<details>
<summary><strong>Q21 · Senior</strong> · Walk me through how a circuit breaker works and why it matters.</summary>

Without one, a slow downstream service exhausts your thread pool and the failure cascades. A **circuit breaker** has three states. **Closed** passes calls through. When the error rate crosses a threshold (for example over 50% in a 10s window), it goes **open** and fails calls instantly with no network wait. After a recovery period (for example 30s) it goes **half-open** and allows one test call: success closes it, failure reopens it. Pair it with timeouts on every external call, as Netflix does.

</details>

<details>
<summary><strong>Q22 · Senior</strong> · A call to a downstream service times out. Should the client retry, and how?</summary>

Retry only transient failures, and only if the call is safe to repeat. A timeout does not tell you whether the side effect happened, so a write needs to be **idempotent**, for example with an idempotency token. Use **capped exponential backoff** with **jitter**, so failed clients do not all retry at the same moment, and cap the number of attempts. Retry at one layer of the stack only: five layers that each try three times hit a failing database with 243 times the load. Under overload retries make things worse, so limit them, for example with a token bucket.

</details>

<details>
<summary><strong>Q23 · Staff</strong> · How do HTTP/2 and HTTP/3 differ, and when would you bring up HTTP/3?</summary>

**HTTP/2** multiplexes many requests over one TCP connection, with one TLS handshake and header compression, but a single lost packet stalls every stream (head-of-line blocking at the TCP level). **HTTP/3** runs on QUIC over UDP, so only the affected stream waits. It supports 0-RTT resumption and keeps a connection alive when a phone moves from WiFi to 4G. Mention it for mobile clients, lossy networks, video or global users. The trade-offs are a newer stack, UDP handling in your infrastructure, and 0-RTT data that an attacker can replay, so only idempotent requests belong in it.

</details>

<details>
<summary><strong>Q24 · Staff</strong> · When would you adopt a service mesh instead of putting retries and timeouts in each service?</summary>

Adopt a **service mesh** when many microservices all need consistent mTLS, retries, timeouts, circuit breaking, tracing and metrics. A sidecar proxy (such as Envoy), configured by a control plane (Istio or Linkerd), handles that outside application code, so every language behaves the same. The cost is operational complexity and an extra proxy hop on every call. For a handful of services, a shared library is usually enough.

</details>

<details>
<summary><strong>Q25 · Staff</strong> · How does anycast give low-latency DNS and DDoS resistance?</summary>

With **anycast**, the same IP is advertised from many locations and BGP routes each user to the nearest one, so Cloudflare's 1.1.1.1 is a few milliseconds away for most users. For DDoS, attack traffic is routed the same way, to the point of presence nearest each attacking machine. A botnet spread around the world is therefore split across many PoPs, each absorbing a slice, and if a whole site goes offline its traffic flows to the next closest one. The trade-off is that BGP, not you, picks the site. The operator must tune routes so traffic does not flap between locations, because a flap moves a client to a site that knows nothing about its TCP connection.

</details>

<details>
<summary><strong>Q26 · Staff</strong> · Clients sometimes vanish without closing their connections. How does TCP keepalive find them, and how long does it take with <code>tcp_keepalive_time=60</code>, <code>intvl=10</code>, <code>probes=6</code>?</summary>

After 60 seconds of idle time the kernel starts sending probes, 10 seconds apart, and drops the connection after 6 go unanswered. Detection takes about 60 + 6 × 10 = **120 seconds**, not 60. Keepalive runs only on sockets that set `SO_KEEPALIVE`, and the Linux default waits 2 hours of idle time before the first probe. Long-lived WebSocket servers therefore usually add an application heartbeat, such as WebSocket Ping and Pong frames, which they control per connection.

</details>

### 🪤 Spot the Mistake

Each claim below is a common networking misconception, and each is wrong, outdated or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "HTTP/1.1 opens a new TCP connection for every request."</summary>

That was the default in HTTP/1.0. In HTTP/1.1 connections are **persistent by default** and carry many requests one after another. The real limit is that a connection serves one request at a time, because browsers leave pipelining off, so browsers open about six connections per host. HTTP/2 removes the limit by multiplexing many requests over one connection.

</details>

<details>
<summary><strong>M2</strong> · "Lower <code>tcp_fin_timeout</code> to make sockets leave TIME_WAIT sooner."</summary>

`tcp_fin_timeout` sets how long an orphaned connection stays in **FIN_WAIT_2**, not TIME_WAIT. On Linux the TIME_WAIT length is a fixed 60 seconds in the kernel source. To cope with many TIME_WAIT sockets, reuse connections (keep-alive and pooling), or enable `tcp_tw_reuse`, which lets new outgoing connections reuse a TIME_WAIT socket when it is safe.

</details>

<details>
<summary><strong>M3</strong> · "HTTP/3 is unreliable because QUIC runs on UDP."</summary>

UDP only carries the packets. **QUIC** adds its own acknowledgements, loss recovery and congestion control, and it builds the TLS 1.3 handshake in, so every connection is encrypted. Each stream is reliable and ordered. Streams are just independent of one another, so a lost packet stalls only the stream it belongs to.

</details>

<details>
<summary><strong>M4</strong> · "DNS runs over UDP only."</summary>

Most lookups use UDP, but every general-purpose DNS implementation must also support **TCP** (RFC 7766). When a response is too large for UDP, the server truncates it and sets the TC flag, and the client retries over TCP. Full zone transfers between DNS servers always use TCP.

</details>

### 📖 Sources

- MDN Web Docs, [Connection management in HTTP/1.x](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Connection_management_in_HTTP_1.x). Persistent connections as the HTTP/1.1 default, why pipelining is off in browsers, and six connections per host.
- Linux kernel documentation, [IP Sysctl](https://docs.kernel.org/networking/ip-sysctl.html). What `tcp_fin_timeout` controls (FIN_WAIT_2), the keepalive settings and their defaults, and `tcp_tw_reuse`.
- AWS Builders' Library, [Timeouts, retries and backoff with jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/). Retry safety and idempotency, capped exponential backoff, jitter, and the 243x load from retrying at every layer.
- Cloudflare blog, [A Brief Anycast Primer](https://blog.cloudflare.com/a-brief-anycast-primer/). One IP served from many data centers, failover to the next closest site, spreading a botnet's traffic, and avoiding route flaps.
- IETF RFCs: [RFC 9000, QUIC](https://www.rfc-editor.org/rfc/rfc9000.html), [RFC 8446, TLS 1.3](https://www.rfc-editor.org/rfc/rfc8446.html), [RFC 6455, WebSocket](https://www.rfc-editor.org/rfc/rfc6455.html), [RFC 7766, DNS over TCP](https://www.rfc-editor.org/rfc/rfc7766.html) and [RFC 1035, DNS](https://www.rfc-editor.org/rfc/rfc1035.html). QUIC streams, 0-RTT replay and connection migration, the 1-RTT TLS handshake, the WebSocket upgrade and Ping/Pong, DNS truncation and TCP fallback, and record TTLs.

---

## Additional Resources

- [Real-time Updates Pattern](https://www.hellointerview.com/learn/system-design/patterns/realtime-updates)
- [Networking Essentials Deep Dive](https://www.hellointerview.com/learn/system-design/core-concepts/networking-essentials)
- [Load Balancing Strategies](https://www.hellointerview.com/learn/system-design/deep-dives/load-balancing)
