NexusCampus: nginx API Gateway guide

A working reference for the gateway service: what an API gateway us, how nginx plays that role, how it connects to the microservices, and how to configure, run secure and debug it.

## 1. Why a gateway exists

The frontend is on SPA on one origin. the backend is several services, each listening on its own port. if the browser called those services directly it would need to know every port, every service would neeed CORS rules, and cookies would be split across origins.

A gateway fixes this by being the only public entery point. The browser talks to one address, and the gateway decides which service handles each request.

need more reasons


Lets look at our backend: Why port don't matter to the browser
*if the browser called those services directly it would need to know every port*

in our design, every backend service actually listens on the **his own port** auth:'3333' study:3000 inside its own container (or they are mapped locally), But they are seoarate containers/apps (aut, chat, study, schedule).
Because they are isolated containers, they don't share an IP space the way a monolithic app shares memory. if the frontend wanted to talk to them directly without a gateway, it wouldn't be dealing with different ports on localhost, it would be dealing with completely different upstream destinations or network routes once deployed to production.
More importantly: **The browser doesn't** talk to containers: it talks to domain/origin. Without a gateway proxying /api/auth/* and /api/chat/* to the right container, our React app would have to hardcode URLs like http://auth-service-container:3333 which the browser cannot resolve because the bros=wser runs on the user's local machine, not inside our docker network+


## 2. The Cookie & Authentication Reality (The Real Reason)
cookies getting split across origins. In an SPA utilizing secure, HttpOnly sessions cookies (which NestJS/Passport apps ehavily rely on), SameSite and Domain rules are brutal.
 * If the SPA was hosted on http://localhost:5173 and made a fetch request directly to a separate backend domain or port treated as cross-origin, the browser would block sending ur session cookie unless you configure explicit CORS headers (Access-Control-Allow-Credentials: true) and deal with preflight OPTIONS requests on every SINGLE API call.
 * With Nginx/Vite as a Gateway: the browser only know about http:/localhost:5173  (or our producton domain). Every request goes to /api/... . To the browser, the frontend and the backend are the exact same place (Same-Origin), The cooke is set for that origin, sent automatically, and Nginx silently strips the /api prefix or routes the packet to the correct internal container. Zero CORS configuration needed.

## 3. Why Nginx actually does for our production architecture
/               ---> SPA static files (react build)
/api/auth/*     ---> auth container (:3333)
/api/study/*    ---> study container (:3000)
/api/chat/*     ---> chat container (:3010)
/api/schedule/* ---> schedule container (:3001)
/api/settings/* ---> settings container (:3005)

Without nginx:
1- who serves our React static files? we'd need an HTTP server for the Vite/React build
2- How do we handle WebSockets? the chat service needs real-time WS  connections (/ws/*). Vite handles this locally, but in production, Nginx is required to handle the HTTP-TOWEBSOCKET protocol upgrade headers (Upgrade and Connection) so the chat service can actually stream messages.
3. SSL/TLS Termination: in production, Nginx handles the HTTPS certificate (443->80). The NestJS microservices don't need to know anything about SSL certificates; they can safely speak plain HTTP internally inside the DOCKER network.



## Vocabulary
* Reverse proxy: a server that receives client requests and forwards them to backend servers, then returns the answer, The client never talks to the backend directly.
* Forward proxy: the opposite direction. it sits in front of clients (a corporate proxy, a VPN) not what we build.
* API gateway: a reverse proxy used as the single entry point to a set of APIs, usually with extra API-oriented features (auth checks, rate limits, key management). it is a role, not a product.
* Upstream: a backend server (or group of servers) that nginx forwards to. auth, chat, study and schedule services are upstream.
* Load balancer: distributesthe requests across several instances of the same upstream. ngin does this when an upstream block list more than one server.
* TLS termination: the gateway handles HTTPS and talks plain HTTP to services on the private network.
* Same Origin: same schem, host and port. The browser treats requests to it as first-party


## How Nginx Works

 * A master process reads the config and manages wroker processes. Workers are event-driven, so one worker handles thousands of idle connections cheaply. This is why nginx is good as front door and for long-lived WebSockets.
 * The config is declarative text file organized in nested contexts: the top level (worker settings), evets, http, server (one per virtual host and port), location (one per URL pattern), and upstream (a named backend group). Directives set in an outer context are inherited by inner ones, with exceptions covered in section 7.
* validating with nginx -t and apply with nginx -s reload. A starts new workers with the new config and lets old workers finish their requests, so there is no downtime.
The config is static. Changing a route means editing file and reloading. 

## How a location is chosen
For each request nginx picks exactly one location:
1. An exact match (location = /api/health) wins immediatly
2. Otherwise the longest matching prefix is rememvered. if it uses the ^~ modifier, nginx stops there.
3. Regex locations (marked with ~) are then tried in file order and the first match wins.
4. if no regex matched , the remembered longest prefix is used.
With only prefix locations (which is all we need), the longest prefix wins and file order does not matter. This is different from VIte, where we hase to put /api last because Vite takes the first match.

## The Journey of one request

Take the call axiosInstance.get(api/auth/profile) from the SPA, with the gateway in place:
1. The page was loaded from the gateway origin (for example http://localhost:8080), so axios with an empty baseURL sends the request

