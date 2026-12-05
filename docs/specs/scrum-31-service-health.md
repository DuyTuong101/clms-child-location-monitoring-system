# SCRUM-31 service health and availability scope

**Status** `implemented`

## Problem Statement

An operator running CLMS cannot ask the backend whether it can still serve monitoring. A process that is listening but has lost its SQLite database looks the same as a healthy one until a parent or a GPS report fails. The only unauthenticated route, `GET /`, returns the framework's “Hello World!” placeholder and checks nothing.

The Demo 1 requirement traceability also leaves gaps. AV-1 and AV-2 in Answer 6 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) say “Dedicated ticket pending”. SR2(e) in Answer 11 asks for a bounded timeout on every cloud API call, and the spec does not say how that applies to Demo 1.

## Solution

The backend answers `GET /health` without a session. It returns `200` when the service and its SQLite database are usable and `503` otherwise. Both responses are fixed bodies and carry no child, parent, device, or developer details. The health check replaces the placeholder route. Caddy and the website proxy still do not forward it, so only the demo machine can reach it.

The Demo 1 traceability records the scope decisions. Monthly availability measurement and a replicated deployment are outside the prototype. SR2(e) does not apply because GPS arrives by webhook and CLMS makes no cloud API call.

## User Stories

1. As an operator, I want one request that tells me whether the backend can serve monitoring so that I can check the demo machine before and during a rehearsal.
2. As an operator, I want the health check to fail when the SQLite database is closed or unreadable so that a listening but broken backend is not reported healthy.
3. As an operator, I want the health check to fail when the database schema is not the version this backend expects so that a mismatched database file is caught before parents use it.
4. As an operator, I want a failed health check to answer `503` so that standard monitors and scripts treat it as down.
5. As an operator, I want the health check to work without signing in so that a monitor needs no parent credentials.
6. As an operator, I want health checks never refused with `429` so that a monitor polling every few seconds does not report a healthy backend as down.
7. As a parent, I want health checks to leave the shared anonymous request limit untouched so that a monitor on the demo machine cannot block my sign-in.
8. As a parent, I want the health response to contain no child, parent, or device data so that the check cannot leak anything about my family.
9. As a member of the CLMS team, I want the health response free of versions, paths, error messages, and counts so that it reveals nothing useful to an attacker, as SCRUM-18 requires for the parent site.
10. As a member of the CLMS team, I want health responses marked `no-store` so that no cache serves a stale “ok”.
11. As a member of the CLMS team, I want the public tunnel to keep rejecting everything except the webhook path, health included, so that the check never becomes an internet-facing probe.
12. As a member of the CLMS team, I want the “Hello World!” placeholder removed so that the backend exposes no scaffolding and the README points to a route that checks something.
13. As a future developer of an independent watchdog (Answers 5 and 7), I want a stable health route so that the watchdog can build on it.
14. As a reviewer of the Demo 1 traceability, I want the AV-1 and AV-2 row to name this ticket and state why monthly measurement and replication are outside the prototype so that the gap is closed by a decision, not left pending.
15. As a reviewer of the Demo 1 traceability, I want the SR2 row to state why SR2(e) does not apply so that nobody looks for cloud API timeouts that cannot occur.
16. As a reviewer, I want SCRUM-31 results in the acceptance checklist so that the health behaviour has recorded evidence.

## Implementation Decisions

### Health route

- `GET /health` is public: it needs no session and works with or without a cookie. A signed-in parent's cookie does not change the response.
- Healthy: `200` with the body `{"status":"ok","watchdog":"running"}` or `"watchdog":"stale"`. [SCRUM-23](scrum-23-gps-loss-warnings.md#health) added the watchdog field.
- Unhealthy: `503` with the generic body `{"statusCode":503,"message":"Service Unavailable"}`. Nothing about the cause reaches the response.
- Both responses carry `Cache-Control: no-store`.
- No body ever contains a version, uptime, path, error text, count, or identifier.

### What healthy means

- Read `PRAGMA user_version` on the backend's existing SQLite connection. The service is healthy when the read succeeds and the value equals the number of migrations this backend ships.
- An exception from the read, such as a closed connection, or a different version answers `503`. Log one line naming the failure kind, never the database path or the error message.
- The check never writes and never takes `BEGIN IMMEDIATE`. A write probe would wait up to the five-second busy timeout under load and turn the health check into lock contention.
- The database provider reports its own health as usable, unreadable, or an unexpected schema, so the migration count stays inside it. The health module is the only caller.
- Closing the database at shutdown skips a connection that is already closed, so a test can close it to simulate an unreadable database.

### Library

Build the route by hand instead of using `@nestjs/terminus`. Terminus has no indicator for `node:sqlite`, so a custom indicator would be needed anyway. Its default failure body also lists each indicator's error details, which this route must not expose.

### Rate limits

The health route skips every [SCRUM-25 request limit](scrum-25-rate-limits.md#request-rate-limits) through one decorator that the rate-limits module derives from its throttler names, so a new limit is skipped too. Without the skip, it falls into the anonymous bucket, which on loopback is one bucket shared with register and login. A monitor would then consume sign-in capacity, and an exhausted bucket would make health answer `429`. Skipping is safe:

- Caddy forwards only the webhook path.
- The website's Vite proxy forwards only `/auth` and `/children`.
- Each request costs one pragma read.

### Exposure

- The Caddyfile and the Vite proxy stay unchanged.
- Step 7 of the [webhook runbook](../integrations/arduino-gps-webhook.md#run-the-live-demo-receiver-on-windows) adds a check that `GET /health` through the tunnel answers `404`, next to the existing dummy-token and `/children` checks. CI has no Caddy, so this check is manual.

### Placeholder removal

Remove the `GET /` “Hello World!” controller and service. The backend README tells the reader to open `http://localhost:3000/health` and expect `{"status":"ok"}`.

### Availability and SR2(e) scope

In the [Demo 1 spec requirement traceability](clms-demo-1.md#requirement-traceability):

- **Availability row:** the ticket is SCRUM-31. Verification is the point-in-time loopback health check. Status: monthly availability measurement and replicated deployment are outside Demo 1. Demo 1 runs one instance on a laptop behind a Quick Tunnel, so there is no month of operation to measure. Answer 15.3 lets the prototype leave infrastructure redundancy to the proposed production architecture. An independent watchdog (Answers 5.3 and 7) can poll the health route later.
- **SR2 row:** add that SR2(e) does not apply to Demo 1. GPS is pushed to the webhook, and CLMS calls no Arduino Cloud or location API that could hang. Loss of reports stays covered by SR1 expiry (SCRUM-12), which produces `UNKNOWN`.

## Testing Decisions

Observe red before green for each slice. A good test drives the backend over HTTP and asserts status codes, headers, and exact bodies, never the health service's internals. Use the existing HTTP E2E seam: the app module with the HTTP configuration and an isolated SQLite database. Make the database unusable through the app's own database provider, by closing its connection or setting a newer schema version, and then request `/health`. Prior art: the [rate-limits](../../backend/test/rate-limits.e2e-spec.ts) and [parent access](../../backend/test/parent-access.e2e-spec.ts) suites.

| Slice | Observable completion criteria |
| --- | --- |
| 1. Healthy | `GET /health` answers `200`, `{"status":"ok"}` exactly, and `Cache-Control: no-store`, both anonymously and with a valid parent session. The removed `GET /` answers `404`. |
| 2. Unhealthy | After the database connection is closed, `GET /health` answers `503` with exactly the generic body and `no-store`. A database whose schema version is newer than the backend's also answers `503`. Neither body contains the database path or the error text. |
| 3. Unthrottled | With `CLMS_RATE_LIMIT_ANONYMOUS_REQUESTS` lowered to 2, five health requests all answer `200`, and a following anonymous login still gets its normal response rather than `429`. With `CLMS_RATE_LIMIT_PARENT_REQUESTS` lowered to 2, a signed-in parent's five health requests leave both parent API requests within the limit. |

After all slices are green, run the backend lint, typecheck, unit tests, HTTP E2E tests, and build. Review against repository standards and this spec, fix findings, and rerun affected checks. Then update the backend README, the webhook runbook step 7, the Demo 1 traceability rows, and a new SCRUM-31 section of the [acceptance checklist](../acceptance/clms-demo-1.md), and set this spec's status to `implemented`.

## Out of Scope

- Measuring availability over a month, uptime SLOs, alarms, and an independent watchdog.
- Replicated instances, load balancers, failover, and a shared counter store.
- Readiness checks for components CLMS does not have, such as a cache, broker, or cloud API.
- Exposing the health route through Caddy, the tunnel, or the website.
- Website changes.

## Further Notes

- The health route is the first unauthenticated route outside the parent API and the webhook, so the API exception filter passes its errors through unchanged. The route throws a `503` exception without a message, so the body is always the generic one and no error text can reach it.
- Public routes do not resolve the parent session, so a signed-in parent's health checks are anonymous to the throttler. The parent-limit test therefore guards against a change in that behaviour rather than failing on the current code.
- The Nest testing logger drops warnings, so the failure log line is visible only in a running backend.
