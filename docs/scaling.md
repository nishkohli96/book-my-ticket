# Scaling BookMyTicket to BookMyShow size

Where the app stands today, and what has to change before it can serve millions of people a day, including the hard case: a big on-sale where hundreds of thousands of people want the same few thousand seats at the same minute.

Nothing here has been load tested. The limits below are reasoned from the code and the design, not measured. Load testing is the first item in the plan for that reason.

## The shape of the problem

Ticketing traffic is two different workloads.

| | Everyday browsing | A hot on-sale |
| --- | --- | --- |
| Pattern | Spread over the day | A wall of traffic at one announced time |
| Mostly | Reads (lists, event pages) | Writes fighting over the same rows |
| Fails by | Getting slow | Falling over, or selling unfairly |
| Fixed by | Caching and more replicas | Admission control (a waiting room) |

1M users a day averages out to roughly 12 requests a second, which is small. The peak is the problem. A stadium concert can bring 500,000 people in the same 60 seconds for 40,000 seats. No amount of hardware makes that pleasant if all of them reach the seat map at once, which is why every large ticketing site puts a queue in front.

## What already works

These parts are sound and should survive the scale-up as they are.

- **No double-selling.** A seat is claimed by one conditional `UPDATE` inside a transaction (`apps/event-service/src/routes/internal/service.ts`). Postgres row locks guarantee that when two buyers race, exactly one wins and the other gets a clean 409.
- **All-or-nothing holds.** If a buyer asks for four seats and one is gone, none are held.
- **Holds expire on their own.** A held seat whose `held_until` has passed counts as available in every query. There is no cleanup job that could fall behind or crash.
- **Clear ownership.** Each service has its own Postgres schema and never reads another's tables. `booking-service` changes seat state only through `event-service`'s internal API, so the services can be moved to separate databases later without rewriting queries.
- **Internal routes stay internal.** The seat-locking routes live under `/internal`, which the gateway does not forward.
- **Stateless services.** No service keeps session or request state in memory, so running more copies behind the gateway works today.
- **Stateless auth on the hot path.** Access tokens are verified by signature, with no database lookup per request.
- **Bookings carry a snapshot.** Each booking stores the event name, venue and time, so "My bookings" never needs a cross-service call.
- **Failure is handled in the booking path.** If recording a booking fails after seats are marked sold, the seats are put back on sale.
- **Pooled database endpoint.** The services already connect through Neon's pooler hostname.

## Where it needs work

Ordered by what breaks first as traffic grows.

### 1. Seat map polling

Every person on a seat map re-fetches every seat of the event every 5 seconds (`REFRESH_INTERVAL_MS` in the seat picker), and each fetch is a fresh Postgres query passed through the Next.js server.

- 50,000 viewers on one event is about 10,000 database queries a second for data that changes a few times a second.
- A real venue has 20,000 to 80,000 seats, not 182. Sending the full list each time stops being viable.

What to change:
- Keep one in-memory snapshot of each hot event's seat state (Redis) and serve every viewer from it.
- Push changes over Server-Sent Events or WebSockets instead of polling, sending only the seats that changed.
- Load the map by section, so a buyer looking at one stand does not download the whole stadium.

### 2. The hold path under a stampede

A hold today costs: browser → Next.js → gateway → `booking-service` → HTTP → `event-service` → Postgres row lock. At on-sale time almost every attempt loses, but each loser still pays for that whole chain and waits on the same locked rows.

What to change:
- Move live seat state and holds to Redis. An atomic claim with an expiry (a Lua script or `SET NX PX`) answers in well under a millisecond and never touches Postgres for the losers.
- Keep Postgres as the record of confirmed bookings only. Write to it when a booking is paid, not on every click.
- Let the browser call the booking API directly for holds instead of going through the Next.js server.

### 3. No admission control

Nothing limits how many people can be on a seat map or how fast one client can call the API. There is no rate limit at the gateway, no bot protection, and no cap on how many bookings one account can make for an event (the 6-seat limit is per booking).

What to change: a waiting room. See the next section, since this is the largest single piece of work.

### 4. Database capacity

- Each service uses the default `pg` pool of 10 connections per process. With several replicas this is either too few per replica or too many in total.
- All three services share one Neon instance, so a hot on-sale in `events` slows down login in `public`.
- The events search uses `ILIKE '%term%'`, which scans the table, and every list request also runs a `count(*)`.

What to change:
- Size pools deliberately and keep them behind the pooler in transaction mode.
- Give each service its own database once traffic justifies it, with read replicas for browse queries.
- Move search to a search index (Postgres full-text with a GIN index first, a search service later).
- Partition `seats` and `bookings` by event or by date once they reach hundreds of millions of rows, and archive past events.

### 5. Nothing is cached

Every page is rendered on demand and every service call is made with `cache: 'no-store'`. The events list and event pages are identical for every visitor and change rarely.

What to change:
- Put a CDN in front, and cache the events list and event detail for 30 to 60 seconds.
- Cache event metadata in Redis inside `event-service`.
- Serve event artwork from your own CDN or image service rather than hot-linking Ticketmaster's.

### 6. Payments

Checkout is a mock. A real one changes the design.

- Card payments are asynchronous. The result arrives by webhook, sometimes minutes later, and the hold must outlive that wait or be extended while payment is pending.
- A double-clicked "Pay" must not charge twice. Checkout needs an idempotency key.
- The current order (charge, then mark seats sold) is wrong for real money. Use authorise, confirm seats, then capture, and refund automatically if the seats could not be confirmed.
- Refunds, partial cancellations, taxes, and payment reconciliation are all missing.

### 7. Service-to-service calls

`booking-service` calls `event-service` with a plain `fetch`: no timeout, no retry, no circuit breaker. If `event-service` is slow, checkout hangs with it.

What to change:
- Timeouts and bounded retries on every call, with idempotent internal endpoints so a retry is safe.
- A message queue (Kafka, RabbitMQ or SQS) for everything that does not need an instant answer: confirmation emails, ticket generation, analytics, releasing seats after cancellation.
- An outbox table so that "booking saved" and "event published" cannot disagree.

### 8. Authentication at scale

- Every sign-in and every token refresh writes a row to Postgres.
- The Next.js server sits in front of every API call to attach the token.
- `POST /api/user/sessions` trusts whatever `userId` it is given. It must be made internal-only, as the seat routes are.
- Accounts are linked by email with no verification, which matters once real money is involved.

### 9. Running it

- One Traefik, one copy of each service, one database: each is a single point of failure.
- No metrics, tracing or alerting. The logs are files on a container's disk.
- No automated tests, and no load tests.
- Secrets live in `.env` files.

What to change: several replicas of each service with autoscaling (this is where Kubernetes earns its place), health and readiness probes, central logs, metrics and traces, a secrets manager, and a deployment pipeline that can roll back.

## The waiting room

This is how real people experience a big on-sale, so it deserves design attention of its own. Getting it wrong produces angry customers even when the system stays up.

### How it works

1. **Before the on-sale.** People who arrive early land in a pre-queue page. It is a static page on the CDN and costs almost nothing to serve.
2. **At on-sale time.** Everyone in the pre-queue is given a random position. Arriving an hour early gives no advantage over arriving a minute early, which removes the incentive to hammer refresh and blunts bots that arrive first.
3. **After on-sale.** Later arrivals join the back of the line in order.
4. **Admission.** The system lets people through at a fixed rate that the seat map and checkout can comfortably serve, for example 2,000 a minute. Each admitted person gets a signed, short-lived pass.
5. **Inside.** The pass is required by the seat map and hold endpoints. It lasts long enough to pick seats and pay, then expires so the slot goes to the next person.

### What people in the line need

- **An honest position and estimate.** "You are number 14,200. About 9 minutes." Update it every few seconds. Never show an estimate that goes up.
- **Proof the line is moving.** A visible count that drops.
- **A promise that leaving the tab open is enough.** No need to refresh. Refreshing must not lose their place.
- **Survival of bad connections.** Losing signal on a train for 30 seconds must not send someone to the back. Tie the place to the account or a signed cookie, and allow a grace period for missed heartbeats.
- **One place per person.** Opening ten tabs or three devices should not give ten places.
- **A clear turn.** A sound or notification when admitted, and a visible timer for how long they have.
- **The truth when it sells out.** Tell the rest of the line straight away, and say whether cancelled or expired holds may return to sale.

### What the system needs

- **The queue lives outside the main app.** It must stay up when everything behind it is struggling. A CDN edge function plus Redis sorted sets is the usual build. Hosted products (Queue-it, Cloudflare Waiting Room) exist if building it is not the goal.
- **Admission rate is a dial.** Operators need to turn it down when checkout slows and up when it recovers.
- **Bot defence at the door.** CAPTCHA or device checks when joining, per-account and per-card purchase limits, and verified accounts for the highest-demand events.
- **Fair release of abandoned holds.** Seats from expired holds should return to people still inside, not vanish and reappear at random.

### Changes this forces in the current code

- The seat map, hold and checkout endpoints must check a queue pass.
- The 10-minute hold needs to fit the admission window, and should extend while a payment is pending.
- The one-hold-per-user rule stays, and gains a per-event purchase limit.
- Per-event configuration is needed: on-sale time, queue on or off, admission rate, seat and purchase limits.

## Suggested order

| Phase | Work | Roughly gets you to |
| --- | --- | --- |
| 0 | Load tests (k6), metrics and tracing. Find the real limits. | Knowing where you stand |
| 1 | CDN caching for browse pages, pool sizing, search index, gateway rate limits, timeouts between services | Steady 1M users a day with no big on-sales |
| 2 | Redis for seat state and holds, pushed seat updates, section-based maps | Popular events with tens of thousands of simultaneous buyers |
| 3 | Waiting room, bot defence, per-event purchase limits | Stadium on-sales |
| 4 | Real payments with idempotency and webhooks, message queue and outbox, refunds | Taking real money safely |
| 5 | Multiple replicas with autoscaling, database per service, read replicas, partitioning, multi-region | BookMyShow-class availability |

Phases 1 and 2 are mostly changes inside the existing services. Phase 3 is a new component. Phase 4 is the one that cannot be skipped before charging anyone.
