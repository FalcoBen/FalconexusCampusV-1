# Architecture: gateway, realtime, and Docker

This document explains the parts of the system that are hardest to see: **why a gateway exists**, **what TLS actually does**, **how chat delivers a message through Kafka and WebSockets**, and **how Docker networks and volumes wire it all together**.

It is written against the current repository (there is **no nginx yet** — the last section shows how to add it). Everything else described here exists in `docker-compose.yml` and the services.

If you only read one paragraph:

> The browser talks to **one** origin. A gateway (nginx) is that single door: it terminates TLS, decides which service gets which path, and upgrades `/gateway` to a WebSocket. Inside the private Docker network, services talk to each other by name (`auth-service`, `pgbouncer`, `kafka`). Chat writes messages to Postgres, publishes an event to Kafka, and every gateway instance pushes that event to the sockets it holds. Redis holds short-lived presence keys that all instances can read.

---

## Table of contents

1. [Glossary](#1-glossary)
2. [The system in one picture](#2-the-system-in-one-picture)
3. [What a gateway is, and why you need one](#3-what-a-gateway-is-and-why-you-need-one)
4. [Why nginx (and what the alternatives are)](#4-why-nginx-and-what-the-alternatives-are)
5. [TLS/SSL without the hand-waving](#5-tlsssl-without-the-hand-waving)
6. [WebSockets: what they are and how this chat uses them](#6-websockets-what-they-are-and-how-this-chat-uses-them)
7. [Kafka: the event log behind the chat](#7-kafka-the-event-log-behind-the-chat)
8. [Redis: presence, not a queue](#8-redis-presence-not-a-queue)
9. [End-to-end request walkthroughs](#9-end-to-end-request-walkthroughs)
10. [Docker networks, explained with this compose file](#10-docker-networks-explained-with-this-compose-file)
11. [Docker volumes: what survives what](#11-docker-volumes-what-survives-what)
12. [Identity: how one user exists in five schemas](#12-identity-how-one-user-exists-in-five-schemas)
13. [Debugging playbook](#13-debugging-playbook)
14. [Integrating nginx: the concrete plan](#14-integrating-nginx-the-concrete-plan)
15. [About the diagrams](#15-about-the-diagrams)

---

## 1. Glossary

| Term | Meaning here |
|---|---|
| **Image** | A read-only template (`postgres:16-alpine`, `nginx:1.27-alpine`). |
| **Container** | A running instance of an image, with its own filesystem and network namespace. |
| **Service** | A compose block (`auth-service`, `kafka`). Compose creates containers and DNS names from it. |
| **Network** | A private virtual LAN. Containers on the same network reach each other by name and by any port. |
| **Volume** | Storage that lives outside a container's filesystem, so it survives the container being deleted. |
| **Published port** | `"HOST:CONTAINER"` in compose — opens a hole from your machine into a container. |
| **Upstream** | In nginx, a named backend (`server auth-service:3333`). |
| **TLS** | The encryption + identity protocol behind `https://` and `wss://`. |
| **WebSocket** | A connection that starts as HTTP, then stays open in both directions. |
| **Topic / partition / offset** | Kafka's log: a named stream, split into ordered shards, with a position per message. |
| **Consumer group** | Kafka's unit of load balancing. Different groups each get every message. |
| **Presence** | Whether a user is online/idle/dnd/offline. Short-lived by design. |
| **`userTagId`** | The cross-service user identity issued by auth-service. Not the numeric per-schema id. |

---

## 2. The system in one picture

**Today (no gateway):** the browser talks to the Vite dev server on `:5173`, which proxies most API calls, plus two ports it calls directly (`:3011` for WebSockets, `:3002` for schedule).

```mermaid
flowchart LR
  subgraph host["Host machine"]
    B["Browser<br/>React SPA"]
  end

  subgraph nexus["shared_db_nexus-net (bridge)"]
    FE["frontend :5173<br/>Vite dev server + /api proxy"]
    AUTH["auth-service :3333"]
    STUDY["study-service :3000"]
    SCH["hassan-service :3002"]
    CHAT["chat-system :3000<br/>HTTP API"]
    WS["chat-system :3001<br/>WebSocket gateway"]
    SEED["user-seeder :6969"]
    REDIS["redis :6379"]
    KAFKA["kafka :29092"]
  end

  subgraph dbnet["shared_db_db-net (internal)"]
    PGB["pgbouncer :6432"]
    PG[("postgres :5432<br/>database app")]
  end

  B -->|"http :5173"| FE
  B -->|"ws :3011/gateway"| WS
  B -->|"http :3002/schedule"| SCH
  FE -->|"/api/auth, /api/health"| AUTH
  FE -->|"/api/study"| STUDY
  FE -->|"/api/*"| CHAT
  CHAT -->|"publish"| KAFKA
  KAFKA -->|"consume"| WS
  WS <-->|"presence TTL"| REDIS
  AUTH --> PGB
  CHAT --> PGB
  STUDY --> PGB
  SCH --> PGB
  SEED --> PGB
  PGB --> PG
```

Two details the drawing hides:

- `postgres` is currently attached to **both** `db-net` and `nexus-net` (a temporary compromise noted in `docker-compose.yml`), so any app container *could* skip pgbouncer and connect to `postgres:5432` directly. The intended end state is pgbouncer-only; see [section 10](#10-docker-networks-explained-with-this-compose-file).
- `chat-system` is **one container running two Node processes**: the HTTP API on `3000` (published as `3010`) and the WebSocket gateway on `3001` (published as `3011`). Both read the `chat` schema directly, but only the API writes messages.
- Not everything in the tree is running: `services/chat_system/src/apps/voice-signaling` exists but the chat Dockerfile only builds `chatsystem` and `gateway`, and the `fake` schema in `prisma/schema/fake` has no service in compose.

**Target (with a gateway):** one origin, one TLS certificate, one routing table; every backend port becomes private.

```mermaid
flowchart LR
  B["Browser"] -->|"https :443"| NGX["nginx gateway<br/>TLS termination + routing"]
  B -.->|"wss :443/gateway"| NGX
  NGX -->|"/  (SPA)"| FE["frontend"]
  NGX -->|"/api/auth, /api/health"| AUTH["auth-service :3333"]
  NGX -->|"/api/study"| STUDY["study-service :3000"]
  NGX -->|"/api/schedule"| SCH["hassan-service :3002"]
  NGX -->|"/api/*"| CHAT["chat-system :3000"]
  NGX -->|"/gateway  (Upgrade)"| WS["chat-system :3001"]
```

Everything behind nginx keeps the same internal wiring; only the edge changes.

---

## 3. What a gateway is, and why you need one

**In one sentence:** an API gateway is the single entry point in front of your services — it terminates TLS, looks at the request path, and forwards the request to the right internal service.

A useful analogy: an office building. Visitors do not wander the corridors looking for desk 42. They enter one reception, say "I'm here for accounting", and reception points them down the right corridor. The building's internal doors (service ports) are not on the street.

### 3.1 What it does

| Job | Why it matters in this repo |
|---|---|
| **TLS termination** | One place holds the certificate and does the handshake. Right now nothing is encrypted. |
| **Path routing** | Replaces the Vite proxy table (`/api/auth`, `/api/study`, `/api/*`, `/gateway`). |
| **One origin** | The SPA calls `/api/...` relatively. Cookies (`session`, `pending_2fa`) work without cross-origin credential rules; each service's CORS config stops mattering. |
| **Port hiding** | The browser sees only `:443`. `3333`, `3010`, `3011`, `3002`, `6969` stop being published. |
| **WebSocket upgrade** | `/gateway` needs `Upgrade`/`Connection` headers and long timeouts. Vite's proxy can do it in dev; nginx is built for it in production. |
| **Limits and timeouts** | Upload cap (`client_max_body_size`), slow-client timeouts, rate limiting, request size, header size. |
| **Observability** | One access log with status, latency, upstream, and client IP for every request. |
| **Stable public names** | OAuth callback URLs and `GATEWAY_PUBLIC_URL` point at one host instead of `localhost:3333`. |

### 3.2 What it is *not*

- **Not authentication.** nginx can enforce things (`auth_request`, mTLS, IP allowlists), but business authorization stays in the services. This repo's REST auth is an `x-user-tag` header anyone can forge — a gateway does not fix that by itself (see [section 12](#12-identity-how-one-user-exists-in-five-schemas)).
- **Not service discovery** (at least not with a static `upstream` block). You list backends by compose DNS name.
- **Not a queue, a database pooler, or business logic.** pgbouncer pools Postgres; Kafka decouples events.

### 3.3 The gateway you already have

`frontend/vite.config.ts` is a miniature gateway. It runs inside the Vite dev server and routes by prefix:

| Prefix | Target |
|---|---|
| `/api/auth` | `http://auth-service:3333` |
| `/api/health` | `http://auth-service:3333` |
| `/api/study` | `http://study-service:3000` |
| `/api/schedule` | `http://localhost:3002/schedule` (effectively unused; see below) |
| `/api` | `http://chat-system:3010` |

That is exactly the kind of table nginx will own — with three important differences:

1. It only exists while `npm run dev` is running. `frontend/Dockerfile` currently runs the **dev server** in the container (`npm run dev -- --host`), which is fine for development but is not a production web server.
2. It cannot terminate TLS.
3. It runs inside the frontend container, so its targets are container names. That is why the config reads `VITE_AUTH_URL` etc. from the environment — those variables are consumed **when the dev server starts**, not by the browser.

Two current inconsistencies worth knowing before you add nginx:

- **Schedule bypasses the proxy.** `frontend/src/api/platform/api.ts` calls `http://localhost:3002/schedule` directly from the browser (compose sets `VITE_SCHEDULE_API_URL=http://localhost:3002/schedule`). That is why `hassan-service` has its own CORS config. Through nginx, schedule should become a relative path like `/api/schedule` so it shares the origin.
- **The WebSocket URL is absolute.** `VITE_GATEWAY_URL=ws://localhost:3011/gateway` is a *browser-facing* URL, while `GATEWAY_PUBLIC_URL` on `chat-system` is what `POST /gateway/url` advertises. The client already supports a relative value (`gatewayClient.ts` resolves it against the page origin), so behind nginx both should become `/gateway`.

---

## 4. Why nginx (and what the alternatives are)

nginx is a reverse proxy and web server. For this project it is a good fit because:

1. **WebSocket support is first-class**: `proxy_http_version 1.1`, `Upgrade`/`Connection` headers, `proxy_read_timeout`. Chat needs all three.
2. **TLS is explicit and well documented**: certificates, protocols, ciphers, HSTS, HTTP/2, OCSP stapling — all configuration, no code.
3. **It is tiny and boring**: an `nginx:alpine` container, one config file in the repo, no app changes.
4. **It can also serve the SPA** as static files later (`root /usr/share/nginx/html; try_files $uri /index.html;`), which removes the dev server from production.
5. **You will meet it everywhere**, so the knowledge transfers.

### 4.1 Honest comparison

| Option | Strength | Cost / caveat | Fit here |
|---|---|---|---|
| **nginx** | Mature, fast, explicit, great WS/TLS docs | Static config; reload to change routes | **Recommended** |
| **Caddy** | Automatic HTTPS (Let's Encrypt) with a 5-line config | Smaller ecosystem; less common in interviews/ops | Great if TLS automation is the priority |
| **Traefik** | Watches Docker labels, auto-discovers containers | More moving parts; labels scattered across compose | Good once services scale and change often |
| **Envoy / Kong** | Real API-gateway features: retries, circuit breaking, rate limits, JWT plugins | Heavy; its own control plane concepts | Overkill for this stage |
| **Cloud LB (ALB, Cloudflare)** | Managed TLS, DDoS, CDN | Not local, vendor config | Later, in front of nginx |

nginx does **not** replace pgbouncer, Kafka, or Redis. They solve different problems: connection pooling, event fan-out, and ephemeral shared state.

---

## 5. TLS/SSL without the hand-waving

**In one sentence:** TLS gives you two things at once — an encrypted pipe, and proof that the server you reached is the one named in the certificate.

`https://` is HTTP inside TLS. `wss://` is WebSocket inside TLS.

### 5.1 The pieces

| Piece | What it is | Where it comes from |
|---|---|---|
| **Certificate** | A signed statement: "this public key belongs to `nexus.example.com`" | Let's Encrypt, a corporate CA, or `mkcert` locally |
| **Private key** | The secret half; never leaves the server | Generated with the certificate request |
| **CA** | An authority your browser already trusts | Built into the OS/browser |
| **Chain** | Server cert + intermediate(s); the browser needs the path to a trusted root | Provided by the CA |
| **SAN** | The hostnames/IPs the certificate is valid for | Must include the name in the URL, or the browser rejects it |
| **Handshake** | The negotiation that authenticates the server and derives session keys | Happens before the first HTTP byte |

### 5.2 What happens on connect

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant N as nginx
  B->>N: TCP connect to :443, ClientHello (TLS versions, ciphers, SNI hostname)
  N-->>B: ServerHello + certificate chain
  B->>B: verify chain against trusted CAs, check hostname (SAN) and dates
  B->>N: key exchange, both sides derive session keys
  N-->>B: Finished
  Note over B,N: from here on, everything is encrypted
  B->>N: GET /api/auth/profile (encrypted)
  N->>N: decrypt, then proxy plain HTTP to auth-service:3333 inside the private network
```

That last step is **TLS termination**: encryption stops at nginx, traffic inside the Docker network is plain HTTP. That is the normal setup on a single host — the network is private and the containers are yours. You would re-encrypt ("TLS passthrough" or "re-encrypt") only when the hop crosses an untrusted network, which is not the case here.

### 5.3 Certificates for this project

**Local development** — do not use a real CA; use a local one:

```bash
# recommended: mkcert creates a local CA your browser trusts
mkcert -install
mkcert -cert-file gateway/certs/dev.crt -key-file gateway/certs/dev.key localhost 127.0.0.1
```

Without mkcert, a self-signed certificate works but every browser shows a warning:

```bash
mkdir -p gateway/certs
openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
  -keyout gateway/certs/dev.key -out gateway/certs/dev.crt \
  -subj "/CN=localhost" \
  -addext "subjectAltName=DNS:localhost,IP:127.0.0.1"
```

**A real deployment** — Let's Encrypt with certbot (HTTP-01 needs port 80 reachable; DNS-01 works without it). Certificates live on the host or in a volume, are mounted read-only into nginx, and are renewed by a timer. Never commit a private key; keep `gateway/certs/` out of git.

### 5.4 Why this changes cookie behaviour

`services/auth-service/src/auth/cookie.config.ts` sets:

```ts
httpOnly: true,
secure: isProd,        // NODE_ENV=production -> cookie only sent over HTTPS
sameSite: 'lax',
```

So in production:

- If the browser reaches the app over **http**, the `session` cookie is **dropped** → the user appears logged out after every request. This is the classic "it works on my machine" TLS bug.
- With TLS terminated at nginx, the browser sees `https` and sends the cookie. nginx must forward `X-Forwarded-Proto` so the app knows the original scheme; `auth-service` already sets `trust proxy` in production, which is what makes `req.ip` and protocol-aware logic correct behind a proxy.
- `sameSite: 'lax'` is comfortable with **one origin**. It is the reason a gateway is preferable to calling five ports from the SPA.

### 5.5 Mixed content and HSTS

- An `https://` page **cannot** open `ws://` or call `http://`. The browser blocks it. Behind TLS, `VITE_GATEWAY_URL` must be `wss://...` or relative (`/gateway`, which resolves to `wss://` automatically because the page is `https`).
- `Strict-Transport-Security` tells the browser "always use https for this host". Add it **after** HTTPS works, because it is sticky:
  `add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;`

### 5.6 OAuth callbacks

`GITHUB_CALLBACK_URL`, `GOOGLE_CALLBACK_URL`, `INTR42_CALLBACK_URL` currently point at `http://localhost:3333/api/auth/...`. Behind a gateway they must become `https://<host>/api/auth/<provider>/callback`, and the provider consoles must be updated to match exactly. This is the most common "gateway broke login" cause: TLS is fine, but the OAuth redirect URI no longer matches what the provider has registered.

---

## 6. WebSockets: what they are and how this chat uses them

**In one sentence:** a WebSocket is an HTTP request that asks the server to stop being request/response and keep the connection open, so either side can send a message at any time.

### 6.1 The upgrade

```mermaid
sequenceDiagram
  participant C as Client
  participant G as Gateway process
  C->>G: GET /gateway  (Upgrade: websocket, Connection: Upgrade, Sec-WebSocket-Key)
  G-->>C: 101 Switching Protocols  (Sec-WebSocket-Accept)
  Note over C,G: same TCP connection, now WebSocket frames in both directions
  C->>G: {"op":2,"d":{"user_tag_id":"..."}}
  G-->>C: {"op":0,"t":"READY","d":{...}}
```

Because the first request is a normal HTTP request, **proxies must be told to forward the upgrade**. That is why a gateway needs:

```nginx
proxy_http_version 1.1;
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection $connection_upgrade;
```

Without them, nginx strips the upgrade headers and the client sees a failed handshake (often a 400 or a closed socket), while REST still works fine — which makes it look like "WebSockets are broken in production only".

### 6.2 This chat's protocol

Source of truth: `services/chat_system/src/apps/gateway/src/app/protocol.ts`.

| Op | Name | Direction | Meaning |
|---|---|---|---|
| `10` | `HELLO` | server → client | Connection accepted; contains `heartbeat_interval` (41 250 ms) |
| `2` | `IDENTIFY` | client → server | `{ user_tag_id }`; must arrive within 10 s or the server closes with `4010` |
| `0` | `DISPATCH` | server → client | An event, with `t` naming it: `READY`, `MESSAGE_CREATE`, `MESSAGE_UPDATE`, `MESSAGE_DELETE`, `PRESENCE_UPDATE`, `TYPING_START`, `MEMBERSHIP_UPDATE`, `VOICE_STATE_UPDATE` |
| `1` / `12` | `HEARTBEAT` / `HEARTBEAT_ACK` | both | Client pings every 41.25 s; server answers and refreshes presence |
| `3` | `PRESENCE` | client → server | Change own status (`online`, `idle`, `dnd`) |
| `8` | `TYPING` | client → server | Rate-limited to one per channel per 5 s |
| `11` | `ACK` | client → server | Last message id seen in a channel (used to track resumability) |

Close codes: `4001` not authenticated, `4002` decode error, `4003` already identified, `4004` unknown user (do not retry), `4008` slow consumer, `4009` heartbeat timeout, `4010` identify timeout.

The browser client lives in `frontend/src/Pages/chat/liveStudyRoomsPage/realtime/gatewayClient.ts`. It reconnects with exponential backoff (1 s → 15 s), stops on `4004`, and refetches history on every `READY`.

### 6.3 Identify and resume

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant G as Gateway
  participant DB as chat schema
  participant R as Redis
  participant K as Kafka
  C->>G: WS connect /gateway
  G-->>C: op 10 HELLO
  C->>G: op 2 IDENTIFY (user_tag_id)
  G->>DB: load user + guilds + channels + friends
  G->>R: SET user:<id>:presence online EX 300
  G->>K: publish presence
  G-->>C: op 0 READY (channels, guilds, friends_online, resync)
  loop every 41.25 s
    C->>G: op 1 HEARTBEAT
    G-->>C: op 12 HEARTBEAT_ACK
  end
  G->>G: sweeper terminates sockets silent for > 51.25 s
```

The gateway is a **stateful "dumb pipe"**: it holds sockets and pushes events, but it does not validate or persist messages. Persistence is the REST API's job. This split is why a message you send over HTTP comes back to you over the WebSocket instead of as the HTTP response body.

### 6.4 Per-instance state (why scaling is not free)

`RegistryService` keeps, in memory:

- `user_id → session_id → socket`
- `channel_id → set of local user ids`, `guild_id → ...`
- a replay buffer of the last 100 frames per channel
- counters (slow consumers, missed heartbeats, reconnects)

Consequences:

- **Fan-out works across instances.** Every gateway process joins Kafka with a **unique consumer group** (`gateway-${randomUUID()}`), so each instance receives every event and pushes it to *its own* sockets. No cross-instance RPC needed.
- **The replay buffer is per instance.** A reconnect that lands on a different instance cannot replay what that instance never saw. The protocol supports it (`IDENTIFY` accepts `last_message_id`, and `READY.resync` tells the client to fetch history), but note that the shipped client sends only `user_tag_id` — so in practice **reconnect recovery is "refetch via REST"**, not replay. If you later want real resume, add `last_message_id` to the client identify frame **and** sticky routing at the gateway (nginx `ip_hash` or a cookie) so the client returns to the same instance.
- **Slow consumers are dropped** above 1 MB buffered, protecting the other sockets on that process. The client reconnects.

### 6.5 What nginx must get right for `/gateway`

```nginx
location /gateway {
    proxy_pass http://ws_upstream;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 3600s;   # must exceed the 41 s heartbeat
    proxy_send_timeout 3600s;
    proxy_buffering off;
}
```

Two rules of thumb:

1. `proxy_read_timeout` **must** be longer than the heartbeat interval, or nginx closes idle-but-healthy sockets and the client reconnect-loops.
2. Do not put an aggressive `proxy_buffering on` on this path; the whole point is streaming frames.

---

## 7. Kafka: the event log behind the chat

**In one sentence:** Kafka is an append-only log that many consumers can read independently, at their own pace, in order per partition.

### 7.1 The mental model

| Concept | Meaning | In this repo |
|---|---|---|
| **Topic** | A named stream | `messages`, `presence`, `voice_state`, `membership` |
| **Partition** | An ordered shard of a topic | 3 per topic (`KAFKA_NUM_PARTITIONS=3`, and the gateway creates missing topics with 3) |
| **Offset** | Position of a message in a partition | Managed by Kafka; consumers commit progress |
| **Key** | Decides the partition: same key → same partition → order preserved | `channel:<id>`, `user:<id>`, `guild:<id>` |
| **Consumer group** | Consumers sharing a group split partitions; different groups each get everything | API produces; each gateway has its **own** group |

Why the key matters: all messages for one channel land in one partition, in the order the producer sent them. That is how a channel avoids "edit arrives before create" reordering.

### 7.2 Who does what

| Producer | Topic | Key | Consumer |
|---|---|---|---|
| `chat-system` API (`chat.service.ts`) | `messages` | `channel:<id>` | gateways |
| `chat-system` API | `presence` | `user:<id>` | gateways |
| `chat-system` API | `membership` | `user:<id>` | gateways |
| `chat-system` API | `voice_state` | `guild:<id>` | gateways |
| gateway (`presence.service.ts`) | `presence` | `user:<id>` | all gateways (including itself) |

The gateway also **creates missing topics on startup** and consumes `fromBeginning: false`.

### 7.3 The write path

```mermaid
sequenceDiagram
  autonumber
  participant B1 as Browser A
  participant API as chat-system API (3000)
  participant P as Postgres (chat)
  participant K as Kafka
  participant G1 as Gateway instance 1
  participant G2 as Gateway instance 2
  participant B2 as Browser B
  B1->>API: POST /api/rooms/42/messages (x-user-tag)
  API->>P: INSERT chat.message (+ files, reply, reactions)
  API-->>B1: 201 with the shaped message
  API->>K: publish messages, key=channel:42
  K-->>G1: deliver (group gateway-<uuid-1>)
  K-->>G2: deliver (group gateway-<uuid-2>)
  G1-->>B1: WS MESSAGE_CREATE
  G2-->>B2: WS MESSAGE_CREATE
```

Three things this design buys you:

1. **The HTTP request does not wait for fan-out.** The client already has the persisted message; delivery is asynchronous.
2. **Any number of gateway processes can serve sockets** without the API knowing which one holds a user. Kafka broadcasts to all of them; each pushes to its local sessions.
3. **Ordering per channel is preserved** by keying on the channel.

The price:

- The publish is **fire-and-forget** (`void this.kafka.publish(...)`). If Kafka is down, the message is still saved and the HTTP call succeeds, but **no live event is pushed** — other users see it only after a refresh. This is a deliberate degradation (comment in `chatsystem/src/kafka.service.ts`), and a good interview answer to "what happens when the broker dies?".
- Delivery is **at-least-once**. A duplicate frame is possible after a consumer rebalance; consumers should de-duplicate by message id if it matters.

### 7.4 Durability in this compose file

Kafka has **no volume**. Its log lives in the container's writable layer: it survives `docker compose restart`, but not `docker compose down` or a rebuild. Because Postgres is the source of truth, losing the log only means losing *live* events during a restart window, not messages. If you want the log to survive recreation, add a named volume for the broker's log directory.

---

## 8. Redis: presence, not a queue

**In one sentence:** Redis is an in-memory key/value store; here it holds one short-lived key per online user so every process can answer "who is online?" quickly.

### 8.1 What it stores

```
user:<numeric user id>:presence  ->  {"user_id":"...","status":"online","timestamp":"..."}   TTL 300 s
```

- On `IDENTIFY`, the gateway writes the key (`SET ... EX 300`) and publishes a presence event to Kafka.
- Every heartbeat refreshes the TTL (`EXPIRE`).
- Disconnect deletes it and publishes `offline`.
- The chat API reads many at once with `MGET` when building a roster or DM list (`PresenceReader`). That is why presence must be **synchronously readable**, not a Kafka topic.

### 8.2 Why Redis and not Postgres

| Requirement | Redis | Postgres |
|---|---|---|
| Expire automatically when heartbeats stop | `EX` TTL, free | needs a cleanup job |
| Very high write rate (every heartbeat per user) | in-memory | row updates + WAL |
| Read many keys in one round trip | `MGET` | `IN (...)` query |
| Durability | none needed | overkill for "is online" |

The durable-ish status (`last_presence`) is also written to `chat.user` by `PATCH /api/users/me/presence`, for display after a restart.

### 8.3 Failure modes

- Redis down → the gateway logs and continues (presence calls are caught), but the chat API's roster/DM calls **await** `PresenceReader.statuses` without a fallback, so they can return 500. Presence is the first thing to check if rosters fail but messages work.
- Redis has **no volume**. That is fine: presence is ephemeral, and clients re-identify on reconnect.
- Redis is published on host port **6380** (not 6379) to avoid clashing with a local Redis. Inside the network it is still `redis:6379`.

### 8.4 Redis vs Kafka

They are not alternatives here:

- **Kafka** = what happened, durably, with replay and fan-out.
- **Redis** = current state, with expiry, readable on demand.

---

## 9. End-to-end request walkthroughs

### 9.1 Signup, projection, and the outbox

This is the flow with the most moving parts, and the one that recently broke.

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant N as Edge (Vite today, nginx target)
  participant A as auth-service
  participant P as Postgres
  participant W as SeedWorker (in auth-service)
  participant S as user-seeder (6969)
  B->>N: POST /api/auth/signup
  N->>A: POST /api/auth/signup
  A->>P: BEGIN, insert auth.users and auth.seed_outbox, COMMIT
  A-->>B: 201 + session cookie + userTagId
  loop every 2 s
    W->>P: claim pending outbox row
    W->>S: POST /seed?schemas=chat,study,schedule (X-Seeder-Key)
    S->>P: BEGIN, upsert chat."user", study.users, schedule.users and seeder.audit, COMMIT
    S-->>W: 201 created / 200 updated
    W->>P: mark outbox row done
  end
  Note over W,S: on failure: retry with backoff up to 8 attempts, then status=failed and last_error
```

Why an outbox at all: the user must exist in auth *and* in every service's schema, but those are separate transactions. Writing the intent to `auth.seed_outbox` in the same transaction as the user makes the projection **eventually consistent** instead of "sometimes missing". If the seeder is down, the row waits; if it is permanently broken, the row shows `failed` with the reason.

Two failure signatures that look similar in the UI and different in the data:

- **401 `unauthorized`** from the seeder → shared key mismatch. It is non-retryable, so the row fails immediately.
- **500 `database_operation_failed`** → the seeder's transaction rolled back (historically: `seeder.audit` did not exist). Retried 8 times, then `failed`.

Check with:

```sql
SELECT status, attempts, last_error, count(*)
FROM auth.seed_outbox GROUP BY 1, 2, 3 ORDER BY 1;
```

### 9.2 Sending a chat message

Already drawn in [section 7.3](#73-the-write-path). The important split:

| Path | Protocol | What it guarantees |
|---|---|---|
| Send | HTTP `POST /api/rooms/:id/messages` | Validation, authorization, persistence, file handling |
| Deliver | Kafka → gateway → WS | Low latency, fan-out, per-channel order |

### 9.3 Reading history and reconnecting

1. On `READY`, the client knows its channels and friends.
2. It fetches `GET /api/rooms/:id/messages?limit=50&before=<id>` (REST, paged by message id).
3. On reconnect it repeats the fetch; live events resume after `IDENTIFY`.

This is why the WebSocket being down degrades chat to "refresh to see new messages" rather than losing data.

### 9.4 Presence

`IDENTIFY` / heartbeat / disconnect → Redis key + Kafka `presence` event → every gateway pushes `PRESENCE_UPDATE` to **friends and guild co-members** only (`toPresenceRecipients`). Roster endpoints read Redis directly instead of waiting for an event.

---

## 10. Docker networks, explained with this compose file

**In one sentence:** a Docker network is a private LAN with built-in DNS; containers on the same network reach each other by service name, and containers on different networks cannot reach each other at all.

### 10.1 The four things people confuse

| Thing | What it means | Example here |
|---|---|---|
| **Container IP** | Ephemeral, changes on recreate | never hardcode it |
| **Service name (DNS)** | Stable name Compose registers on the network | `pgbouncer`, `kafka`, `auth-service` |
| **Container port** | Port the process listens on inside the container | `auth-service` listens on `3333` |
| **Published port** | Host port mapped to a container port | `"3333:3333"` |

`EXPOSE` in a Dockerfile is documentation only; it publishes nothing. Only compose `ports:` creates a host listener.

### 10.2 This project's two networks

```mermaid
flowchart TB
  subgraph nx["shared_db_nexus-net (bridge, has internet egress)"]
    FE["frontend"]
    AUTH["auth-service"]
    CHAT["chat-system"]
    STUDY["study-service"]
    SCH["hassan-service"]
    SEED["user-seeder"]
    REDIS["redis"]
    KAFKA["kafka"]
  end

  subgraph dbn["shared_db_db-net (internal: true, no egress)"]
    PGB["pgbouncer :6432"]
    PG[("postgres :5432")]
  end

  FE --> AUTH
  FE --> STUDY
  FE --> CHAT
  CHAT --> KAFKA
  CHAT --> REDIS
  CHAT --> PGB
  AUTH --> PGB
  STUDY --> PGB
  SCH --> PGB
  SEED --> PGB
  PGB --> PG
```

Membership from `docker-compose.yml`:

| Network | Members | Property |
|---|---|---|
| `db-net` | `postgres`, `pgbouncer` | `internal: true` — no route to the outside world; only these two can talk on it |
| `nexus-net` | `postgres`, `pgbouncer`, `redis`, `kafka`, `chat-system`, `study-service`, `hassan-service`, `auth-service`, `user-seeder`, `frontend` | default bridge: containers can reach each other **and** the internet |

Two consequences worth internalising:

1. **`internal: true` is about egress, not isolation from `nexus-net`.** `postgres` is on both networks, so `pgbouncer` can reach it on `db-net`, and every app container can *also* reach `postgres:5432` on `nexus-net`. The compose comment says to remove `nexus-net` from postgres once every service goes through pgbouncer. Until then, the "only through the pooler" rule is a convention, not an enforced boundary.
2. **Network names are prefixed by the compose project name**, which is `shared_db` (`name:` at the top of the file). Inspect them as `shared_db_nexus-net` and `shared_db_db-net`.

### 10.3 Name resolution and ports

Inside `nexus-net`:

```
auth-service:3333      study-service:3000      hassan-service:3002
chat-system:3000       chat-system:3001        user-seeder:6969
postgres:5432          pgbouncer:6432          redis:6379
kafka:29092
```

Why this matters for env vars:

- `DATABASE_URL=...@pgbouncer:6432/...` works **because both containers are on `nexus-net`**.
- `SEEDER_URL=http://user-seeder:6969` works for the same reason.
- `VITE_AUTH_URL=http://auth-service:3333` is read by the **Vite dev server inside the frontend container**, which is on `nexus-net` too. It is not a browser URL.
- `GATEWAY_PUBLIC_URL=ws://localhost:3011/gateway` **is** a browser URL. The browser is on the host, so it uses the published port.

Rule: **any URL that will be typed by a browser must use a published port (or the public gateway); any URL used by a container must use the service name.**

### 10.4 Published ports: the current exposure

| Host | Container | Service | Should be public? |
|---|---|---|---|
| `127.0.0.1:5432` | `5432` | postgres | No — loopback only, for migrations |
| `6380` | `6379` | redis | No |
| `9092` | `9092` | kafka | No (plus listener caveat below) |
| `3010` | `3000` | chat HTTP | Only through the gateway |
| `3011` | `3001` | chat WS | Only through the gateway |
| `3000` | `3000` | study-service | Only through the gateway |
| `3002` | `3002` | hassan-service | Only through the gateway |
| `3333` | `3333` | auth-service | Only through the gateway |
| `6969` | `6969` | user-seeder | **No** — internal API with a shared key |
| `5173` | `5173` | frontend | Only during development |

The seeder is the one to fix first: its own documentation says *never call it from a browser*, yet its port is bound on all host interfaces. Behind nginx it should have no `ports:` at all.

### 10.5 Kafka's two listeners (a classic trap)

```yaml
KAFKA_LISTENERS: CONTROLLER://:9093,INTERNAL://:29092,EXTERNAL://:9092
KAFKA_ADVERTISED_LISTENERS: INTERNAL://kafka:29092,EXTERNAL://localhost:9092
```

- A container connects to `kafka:29092` and is told "the broker is at `kafka:29092`" → works.
- Your host connects to `localhost:9092` and is told "the broker is at `localhost:9092`" → works.
- A container that connects to `localhost:9092` (or `host.docker.internal:9092`) is told `localhost:9092`, which inside that container is **itself** → connection fails after the initial handshake. If you see "broker advertised a different address", this is why.

Use `KAFKA_BROKERS=kafka:29092` from containers, `localhost:9092` from the host.

### 10.6 `depends_on` is ordering, not readiness

`depends_on` with a `condition: service_healthy` waits for the healthcheck. Without a condition, it only waits for the container to start. That is why postgres, pgbouncer, redis and kafka all have healthchecks, and why `auth-service` has one based on `fetch('/api/health')`. A service that starts too early does not crash the stack; it retries or fails per request, which is much harder to debug than a health gate.

### 10.7 Networking debug commands

```bash
# who is on which network
docker network inspect shared_db_nexus-net --format '{{range .Containers}}{{.Name}} {{end}}'

# DNS inside a container
docker compose exec chat-system sh -lc 'getent hosts kafka redis pgbouncer auth-service'

# can this container reach that port?
docker compose exec study-service sh -lc 'timeout 2 bash -c "</dev/tcp/pgbouncer/6432" && echo open'

# what is actually listening, and on which interface
docker compose port auth-service 3333
docker compose ps

# logs for one service, last 100 lines
docker compose logs -f --tail=100 auth-service
```

---

## 11. Docker volumes: what survives what

**In one sentence:** a container's filesystem is disposable; a volume is a directory whose lifetime is independent of the container.

### 11.1 What is mounted today

| Mount | Type | Purpose | Lifecycle |
|---|---|---|---|
| `shared_pgdata` → `/var/lib/postgresql/data` | named volume | the entire database | survives `down`, deleted by `down -v` |
| `./shared/database/init` → `/docker-entrypoint-initdb.d` | bind mount, `:ro` | create roles/schemas/grants on a **fresh** cluster | host files, read-only |
| everything else | container layer | app code, `node_modules`, Kafka log, uploads, Redis data | dies with the container |

Compose prefixes volume names with the project: the real volume is `shared_db_shared_pgdata`.

### 11.2 The lifecycle rule that trips everyone

```bash
docker compose stop          # containers stopped, volume untouched
docker compose down          # containers + network removed, volume kept
docker compose down -v       # containers + network + VOLUME removed -> database gone
make clean                   # docker compose down -v --rmi local -> database gone
```

`make re` includes `clean`, so it **wipes the database** and re-runs init scripts + migrations. That is intended for a reset, not for a normal restart.

### 11.3 Init scripts run once, on an empty volume

Postgres executes `/docker-entrypoint-initdb.d/*.sh` only when `PGDATA` is empty. After the first boot:

- new roles/grants files are **not** applied by a restart;
- schema changes must come from migrations (`shared/database/auto_migration.sh`);
- the grants in `shared/database/grants/*.sql` are applied by `auto_migration.sh` after migrations precisely because they must see tables that did not exist at init time. That is how `seeder.audit` is provisioned on an existing volume.

If you add a role for a new service, add an idempotent init script **and** a path to apply it to existing volumes (as `50-pgbouncer.sh` does).

### 11.4 Where the bytes actually are

```bash
docker volume inspect shared_db_shared_pgdata --format '{{.Mountpoint}}'
# Linux: /var/lib/docker/volumes/shared_db_shared_pgdata/_data
```

On Docker Desktop (macOS/Windows) that path lives inside the VM, so browse it through a container, not Finder.

Backup and restore (database-level, consistent):

```bash
docker compose exec -T postgres pg_dump -U postgres -d app -Fc > app.dump
docker compose exec -T postgres pg_restore -U postgres -d app --clean --if-exists < app.dump
# change postgres/app if you changed POSTGRES_USER / POSTGRES_DB in .env
```

### 11.5 Known gaps

| Data | Where it lives now | Survives recreate? | Fix |
|---|---|---|---|
| Chat attachments | `/app/data/uploads` in the chat container (`UPLOAD_DIR` default) | **No** — files vanish when the container is recreated; DB rows remain with dead paths | add a named volume mounted at `/app/data/uploads` |
| Kafka log | container layer | No (survives `restart` only) | add a volume for the broker log dir |
| Redis data | container layer | No (by design: presence is ephemeral) | none needed |
| Postgres | `shared_pgdata` | **Yes** | back it up anyway |

The attachments gap is the one users notice: an image uploaded yesterday 404s after `docker compose up --build`.

---

## 12. Identity: how one user exists in five schemas

This is the thread that explains most of the cross-service debugging.

```mermaid
flowchart LR
  A["auth-service<br/>owns credentials, sessions, 2FA"] -->|"signup writes auth.users"| OUT["auth.seed_outbox"]
  OUT -->|"SeedWorker POST /seed"| S["user-seeder"]
  S --> C["chat.user"]
  S --> ST["study.users"]
  S --> SC["schedule.users"]
  C -->|"x-user-tag header"| API["chat API + gateway"]
  ST -->|"x-user-tag header"| STAPI["study API"]
  SC -->|"x-user-tag header"| SCAPI["schedule API"]
```

Key facts:

- **`userTagId` is the public identity** across services. Auth issues it, returns it in `/api/auth/profile`, and the SPA stores it in `localStorage` (`chatsystem.user-tag-id`). Chat/study/schedule then send it as `x-user-tag` on REST calls and as `user_tag_id` in the WS `IDENTIFY`.
- **Numeric ids are per schema.** `chat.user.userId` is not `study.users.id`; the tag is what links them. Join across schemas on `user_tag_id`, never on the numeric id.
- **The browser's session cookie is only for auth-service.** Chat does not read it; it trusts the tag header. That makes the tag effectively a bearer token: anyone who knows a tag can act as that user over REST, and can open a WebSocket as them. For the current local development flow that is accepted; before exposing the app through a public gateway, this is the security item to fix (validate the session or a signed token at the edge or in each service).
- **A missing projection looks like a login problem.** If `chat.user` has no row for the tag, chat returns 401 and the gateway closes with `4004`. The user exists (auth is fine) but was never seeded. Check `auth.seed_outbox` and `seeder.audit` instead of debugging the login form.

---

## 13. Debugging playbook

### 13.1 Symptom → layer

| Symptom | Most likely layer | First checks |
|---|---|---|
| `502 Bad Gateway` (after nginx) | gateway → upstream | `docker compose ps`, upstream name/port, `docker compose logs nginx` |
| REST works, WS fails | upgrade headers / timeout | nginx `location /gateway` block, browser network tab (101 vs 400) |
| WS closes `4001` | client never sent `IDENTIFY` | client protocol; 10 s identify timeout |
| WS closes `4004` | tag not in `chat.user` | `auth.seed_outbox`, seeder logs |
| Login "works" then appears logged out | cookie `Secure` over http | https actually used? `X-Forwarded-Proto` set? |
| `401` on chat/study/schedule | missing/unknown `x-user-tag` | `localStorage`, row in the service schema |
| `500` on signup | auth → Postgres | `docker compose logs auth-service`, pgbouncer |
| Signup 201 but no chat user | outbox / seeder | `auth.seed_outbox.last_error` (`401` = key, `500` = DB/audit) |
| Messages save but nobody receives live | Kafka publish | chat-system logs (`grep -i kafka`), topic list |
| Presence always offline | Redis or heartbeats | `redis-cli keys 'user:*:presence'`, gateway logs |
| `413` on upload | nginx body limit | `client_max_body_size` (chat allows 5 × 10 MB) |
| Schedule 404 through nginx | path rewrite | `/api/schedule` → `/schedule` mapping |
| `prepared statement "s0" already exists` | pgbouncer transaction mode | keep `?pgbouncer=true` in Prisma URLs |
| `broker advertised a different address` | Kafka listeners | use `kafka:29092` inside containers |

### 13.2 Commands by layer

```bash
# edge / web server
curl -kI https://localhost/
curl -k https://localhost/api/health

# HTTP service directly (bypasses the gateway)
docker compose exec chat-system node -e "fetch('http://127.0.0.1:3000/api/me').then(r=>console.log(r.status))"

# database, schemas and roles
docker compose exec postgres psql -U postgres -d app -c '\dn'
docker compose exec postgres psql -U postgres -d app -c 'select status,count(*) from auth.seed_outbox group by 1'

# kafka
docker compose exec kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --list
docker compose exec kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --describe --topic messages
docker compose exec kafka /opt/kafka/bin/kafka-console-consumer.sh \
  --bootstrap-server localhost:9092 --topic messages --from-beginning --max-messages 5

# redis
docker compose exec redis redis-cli --scan --pattern 'user:*:presence' | head
docker compose exec redis redis-cli get 'user:1:presence'

# who can resolve whom (the seeder image is alpine: use a glibc image for getent)
docker compose exec chat-system sh -lc 'getent hosts pgbouncer postgres user-seeder kafka redis'
```

### 13.3 The "it works in curl but not in the browser" checklist

1. **Origin.** The browser enforces CORS and mixed-content rules; curl does not. Behind one origin both disappear.
2. **Cookies.** `Secure`, `SameSite`, domain, path. DevTools → Application → Cookies.
3. **Ports.** The browser runs on the host; `localhost:3011` means the host. A container's `localhost` is the container.
4. **Build-time env.** `VITE_*` values are baked in when Vite starts or builds. Change the compose env and you must restart the frontend container.
5. **Secrets in `VITE_*`.** They are visible in the bundle. Never put a key there.

---

## 14. Integrating nginx: the concrete plan

Nothing below is wired into compose yet. Treat it as the design to implement and test, not as a description of the current stack.

### 14.1 Route table (public contract)

| Public path | Upstream | Notes |
|---|---|---|
| `/` | `frontend:5173` (or a static build) | SPA; `try_files $uri /index.html` if served from disk |
| `/api/auth/` | `auth-service:3333` | path preserved (`/api/auth/...`) |
| `/api/health` | `auth-service:3333` | used by the container healthcheck |
| `/api/study/` | `study-service:3000` | global prefix is `api/study` |
| `/api/schedule/` | `hassan-service:3002/schedule/` | **rewrite**: the service's real prefix is `/schedule` |
| `/api/` | `chat-system:3000` | longest-prefix match keeps auth/study/schedule out of chat |
| `/gateway` | `chat-system:3001` | WebSocket upgrade |

nginx picks the **longest matching prefix**, so `/api/auth/...` never reaches the chat block even if declared later. This is the same routing the Vite proxy does today, minus the dev server.

### 14.2 Files to add

```
gateway/
  nginx.conf
  certs/
    dev.crt
    dev.key
```

```nginx
# gateway/nginx.conf
user  nginx;
worker_processes auto;

events { worker_connections 1024; }

http {
    include       /etc/nginx/mime.types;
    default_type  application/octet-stream;
    sendfile      on;
    server_tokens off;

    map $http_upgrade $connection_upgrade {
        default upgrade;
        ''      close;
    }

    upstream frontend_upstream { server frontend:5173; }
    upstream auth_upstream     { server auth-service:3333; }
    upstream study_upstream    { server study-service:3000; }
    upstream schedule_upstream { server hassan-service:3002; }
    upstream chat_upstream     { server chat-system:3000; }
    upstream ws_upstream       { server chat-system:3001; }

    # one line per request, with upstream timing
    log_format main '$remote_addr - $request $status '
                    'upstream=$upstream_addr time=$request_time '
                    'urt=$upstream_response_time';
    access_log /var/log/nginx/access.log main;

    server {
        listen 80;
        server_name _;
        return 301 https://$host$request_uri;
    }

    server {
        listen 443 ssl;
        http2 on;
        server_name _;

        ssl_certificate     /etc/nginx/certs/dev.crt;
        ssl_certificate_key /etc/nginx/certs/dev.key;
        ssl_protocols       TLSv1.2 TLSv1.3;
        ssl_session_cache   shared:SSL:10m;
        ssl_session_timeout 1h;

        # chat accepts 5 files x 10 MB in one multipart request
        client_max_body_size 55m;

        # inherited by every location that does not set its own
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        location /api/auth/  { proxy_pass http://auth_upstream; }
        location = /api/health { proxy_pass http://auth_upstream; }
        location /api/study/ { proxy_pass http://study_upstream; }

        # public path /api/schedule/x -> upstream /schedule/x
        location /api/schedule/ {
            proxy_pass http://schedule_upstream/schedule/;
        }

        # everything else under /api is chat (longest prefix wins above)
        location /api/ { proxy_pass http://chat_upstream; }

        location /gateway {
            proxy_pass http://ws_upstream;
            proxy_http_version 1.1;
            # a location that sets any proxy_set_header loses the inherited ones
            proxy_set_header Host              $host;
            proxy_set_header X-Real-IP         $remote_addr;
            proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto $scheme;
            proxy_set_header Upgrade           $http_upgrade;
            proxy_set_header Connection        $connection_upgrade;
            proxy_read_timeout 3600s;   # > 41.25 s heartbeat
            proxy_send_timeout 3600s;
            proxy_buffering off;
        }

        location / {
            proxy_pass http://frontend_upstream;
            proxy_set_header Host              $host;
            proxy_set_header X-Real-IP         $remote_addr;
            proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto $scheme;
        }
    }
}
```

### 14.3 Compose service

```yaml
  gateway:
    image: nginx:1.27-alpine
    container_name: nexus_gateway
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./gateway/nginx.conf:/etc/nginx/nginx.conf:ro
      - ./gateway/certs:/etc/nginx/certs:ro
    depends_on:
      frontend:
        condition: service_started
    networks:
      - nexus-net
```

Then, in the same change:

1. **Remove `ports:`** from `auth-service`, `chat-system`, `study-service`, `hassan-service`, `user-seeder`, `redis`, and `kafka` (keep postgres on `127.0.0.1:5432` for migrations; keep `5173` only while you still want direct dev access).
2. **Make browser URLs relative:** `VITE_API_URL=""`, `VITE_GATEWAY_URL=/gateway`, `VITE_SCHEDULE_API_URL=/api/schedule`. `chat-system`'s `GATEWAY_PUBLIC_URL` should be `/gateway` too.
3. **Set production URLs:** `FRONTEND_URL=https://<host>`, `FRONTEND_REDIRECT_URL=https://<host>/`, all three OAuth callback URLs, `FRONTEND_ORIGIN` for chat CORS.
4. **Keep `NODE_ENV=production`** for auth so `Secure` cookies and `trust proxy` are active — and actually serve over https.
5. **Test the config before trusting it:** `docker compose exec gateway nginx -t`, then `docker compose exec gateway nginx -s reload`.
6. **Verify WS specifically:** DevTools → Network → WS → expect `101 Switching Protocols`, then `READY` within a second, then heartbeat frames every ~41 s.
7. **Verify uploads:** a > 1 MB image (the old default nginx limit is 1 MB — the new `client_max_body_size` must be in effect).
8. **Verify auth over TLS:** signup, reload, `GET /api/auth/profile` still 200 (cookie survived), OAuth redirect if configured.

### 14.4 Later hardening (not required for the first cut)

- Serve a **static build** of the SPA instead of proxying the Vite dev server.
- `limit_req_zone` + `limit_req` on `/api/auth/` (signup/signin brute force).
- `gzip`/`brotli` for text assets, cache headers for hashed files.
- `add_header Strict-Transport-Security` once HTTPS is stable.
- Restrict `/gateway` and `/api` by origin if the app is not public.
- Move publishable secrets/config out of the frontend bundle.

---

## 15. About the diagrams

The diagrams above are **Mermaid**: plain text, versioned in git, rendered by GitHub, GitLab, VS Code (Markdown Preview Mermaid extension) and many wikis. That makes them reviewable in a pull request — a diagram that lives in a PNG goes stale silently.

To edit or export one, paste a block into <https://mermaid.live>. From the CLI:

```bash
npx -y @mermaid-js/mermaid-cli -i diagram.mmd -o diagram.svg
```

When Mermaid is not enough:

| Tool | Good for | Trade-off |
|---|---|---|
| **Mermaid** | flow, sequence, state, ER; repo docs | auto-layout gets messy past ~20 nodes |
| **D2** | nicer auto-layout, containers, SQL tables | another toolchain |
| **Structurizr / C4** | "system context → container → component" for stakeholders | more ceremony |
| **Excalidraw / draw.io** | whiteboarding, ambiguous sketches | binary files, no diff, goes stale |

For this repository, Mermaid is the right default: the diagrams sit next to the code they describe, and anyone can fix them in a PR. Keep each diagram to one idea; when it needs a paragraph of explanation, split it.

---

### Where the truth lives

- Compose, ports, networks, volumes: [`docker-compose.yml`](docker-compose.yml)
- Database/schema/role model: [`db_dev.md`](db_dev.md), [`pgbouncer.md`](pgbouncer.md), [`shared/database/`](shared/database)
- Seeder contract: [`services/UserSeeder/USER_SEEDER_API.md`](services/UserSeeder/USER_SEEDER_API.md)
- Gateway protocol and constants: [`services/chat_system/src/apps/gateway/src/app/protocol.ts`](services/chat_system/src/apps/gateway/src/app/protocol.ts), [`config.ts`](services/chat_system/src/apps/gateway/src/app/config.ts)
- Chat write path: [`services/chat_system/src/apps/chatsystem/src/chat.service.ts`](services/chat_system/src/apps/chatsystem/src/chat.service.ts)
- Browser client: [`frontend/src/Pages/chat/liveStudyRoomsPage/realtime/gatewayClient.ts`](frontend/src/Pages/chat/liveStudyRoomsPage/realtime/gatewayClient.ts)
- Dev proxy (the current gateway): [`frontend/vite.config.ts`](frontend/vite.config.ts)

If you change a port, a network, or a route, change it here too — this file is only useful while it matches the compose file.
