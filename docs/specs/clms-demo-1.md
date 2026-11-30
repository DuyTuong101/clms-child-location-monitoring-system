# CLMS Demo 1

**Status** `ready-for-agent`. The functional scope is agreed. The webhook payload shape was verified against a real message, and the demo ingress and timestamp rules are documented in the [Arduino Cloud GPS webhook contract](../integrations/arduino-gps-webhook.md).

## Problem Statement

Parents need to know where their child is relative to a designated area, receive an alert when the child is outside it, and see when CLMS can no longer determine the child's current location. The team needs to demonstrate these functions with real phone GPS and show that only authorized parents can access the child's location and monitoring settings.

## Solution

CLMS provides a website where parents can register, sign in, pair a device, see the child's location on a map, configure a geofence, turn monitoring on or off, and view alerts. The phone sends location data through Arduino Cloud. The CLMS backend receives webhook messages, verifies the device pairing, and checks the location against the geofence being monitored.

The team runs the CLMS website and backend locally for submission. The prerecorded demo uses two parent accounts, two child profiles assigned to different parents, and one phone reporting real GPS data. The video shows pairing, location updates, both geofence shapes, an out-of-area alert, and loss of GPS updates. The second account is used to verify access control.

## User Stories

1. As a parent, I want to register on the website so that I can start using CLMS.
2. As a parent, I want to sign in so that I can view the child profiles and monitoring settings I am authorized to access.
3. As a parent, I want to sign out so that I can end my session and protect access to location data.
4. As a parent, I want access to my child's location restricted to authorized accounts so that the child's whereabouts stay private.
5. As a parent, I want changes to my child's geofence, device pairing, and monitoring status restricted to authorized accounts so that my settings are protected.
6. As a parent, I want to enter a single-use pairing code so that I can link the correct phone to the child's profile.
7. As a parent, I want to see the child's latest GPS position and its last update time on a map so that I can judge how recent it is.
8. As a parent, I want to choose a center point and a radius in meters so that I can set up a circular geofence.
9. As a parent, I want to choose four points on the map so that I can define a closed geofence that fits the area.
10. As a parent, I want to be told when a radius or four selected points define an invalid area so that I can correct it before saving.
11. As a parent, I want to edit the saved geofence so that I can update the monitored area.
12. As a parent, I want to replace the saved geofence with the other shape so that I can choose the shape that fits the area.
13. As a parent, I want an immediate check when I turn monitoring on so that I can tell whether my child is already outside the area.
14. As a parent, I want to turn monitoring off so that CLMS stops checking the geofence and generating out-of-area alerts.
15. As a parent, I want a location exactly on the boundary to count as inside for both shapes so that the result is consistent.
16. As a parent, I want to see an alert on the website when CLMS detects that my child is outside the geofence while monitoring is active so that I can respond.
17. As a parent, I want an out-of-area alert to include the child's identity, reported location, and its update time so that I can understand the situation.
18. As a parent, I want one banner to stay visible for an out-of-area episode so that I can follow the situation without receiving a new alert for every GPS report.
19. As a parent, I want the banner to clear when a valid report places my child back inside the geofence so that I know the episode has ended.
20. As a parent, I want a new alert if my child goes outside again after returning inside so that I can distinguish the two episodes.
21. As a parent, I want to see `UNKNOWN` when the location is missing, invalid, or stale so that I know CLMS cannot determine the current position.
22. As a parent, I want an old position labeled as the last known location and displayed with its last update time so that I can judge how old it is.
23. As a parent, I want CLMS to evaluate the next valid report after a loss of location data so that monitoring can recover.
24. As a member of the demo team, I want to rehearse and record the flows with real GPS, test accounts, and expected results so that viewers can verify the demonstrated behavior.

## Implementation Decisions

### Accounts, devices, and location reports

- The website supports registration, sign-in, and sign-out. For SCRUM-7, the backend stores each password as a salted password hash and checks the server-side session on every protected request. The browser uses an HttpOnly, Secure session cookie. A session expires after eight hours and is revoked on sign-out. API bodies and logs omit passwords, hashes, and session credentials.
- For Demo 1, SQLite stores parents, child profiles, and sessions in a local database file. The website and parent API share a `localhost` origin. A child profile belongs to one parent. The backend scopes child-profile lists, reads, and writes to the authenticated parent, including when later tickets add device pairing and monitoring settings. A demo seed assigns two fictitious profiles to two pre-registered parents. [Storage and session decision](../adr/0001-use-sqlite-backed-parent-sessions.md)
- The team issues a single-use pairing code while preparing the demo phone. A parent enters it on the website to pair the phone with a profile they are authorized to manage. The backend verifies authorization, the code, and the device association. It rejects duplicate pairing and reuse of the code.
- The phone runs Arduino IoT Remote. The selected data path is phone to Arduino Cloud to the CLMS webhook. The team has confirmed that Arduino Cloud data can be received through a webhook.
- For Demo 1, protect the webhook with a random secret token in its HTTPS path. Reject requests with a missing or invalid token before processing GPS. Match both `device_id` and `thing_id` to the approved pairing and validate the coordinates and UTC timestamp from the `Gps` entry in `values`.
- Use `Gps.updated_at` for freshness and as the displayed location update time. It is the Arduino Cloud variable update timestamp. The phone's GPS fix time was unavailable in the captured payload.
- Ignore repeated `event_id` values. Update the last known position only when a valid report for the paired device has a strictly newer `Gps.updated_at`. Equal or older timestamps leave the position and expiration intact. Use only fresh locations to determine the current position.

### Geofences and monitoring

- Each child profile can store at most one geofence. A parent can edit the saved geofence or replace it with the other shape. A circle requires a positive radius. A four-point geofence requires a positive area and a boundary that does not intersect itself. For both shapes, a location exactly on the boundary counts as `INSIDE`.
- Turning monitoring on triggers an immediate check of the usable location. CLMS creates an alert at that check if the child is already outside. If no usable location is available, CLMS reports `UNKNOWN`. Turning monitoring off stops geofence checks and out-of-area alert generation for that geofence.
- While monitoring is active, a usable location can be at most five seconds old, measured from `Gps.updated_at`. Once it expires without a newer valid report, CLMS switches to `UNKNOWN` even if no further webhook arrives. If the website keeps the map marker, it labels it as the last known location and shows its Cloud update timestamp. CLMS evaluates a newer, fresh report against the current geofence to restore the monitoring status.

### Alerts on the website

- When CLMS confirms `OUTSIDE` during active monitoring, it creates one alert for the episode with the child profile, location, and location update time. Subsequent outside reports in the same episode share that alert. The banner stays visible while valid location data confirms `OUTSIDE`. An `INSIDE` report ends the episode and clears the banner. The next exit creates a new alert.
- If the report expires during an out-of-area episode, the website shows `UNKNOWN` and can show where and when the child was last recorded outside the area. The loss-of-location warning in SR1 is distinct from the out-of-area alert. Its response time and persistence need separate evaluation.
- The video shows the out-of-area alert with the parent website open.

## Testing Decisions

- **Use HTTP end-to-end tests as the primary backend test boundary.** Follow the repository's existing NestJS and Supertest setup. Exercise sign-in, pairing, configuration, and webhook endpoints, then verify the location, status, and alerts returned by the parent-facing API. Submit test reports through the webhook to make boundary and expiration cases repeatable.
- **Verify user flows on the local website.** Rehearse the scenarios below on `localhost` before filming with real GPS. Use controlled inputs to check exact boundary positions and duplicate reports. These cases supplement the real GPS recording of both geofence shapes.
- Assert observable outcomes such as API responses, access decisions, locations, statuses, and alerts. Use the HTTP and website boundaries for measurements. Add geometry-level tests where a case is difficult to reproduce through the main flow.

| Scenario | Observable result |
| --- | --- |
| Register, sign in, then sign out | A valid account can enter the parent area. The API rejects absent, expired, and revoked sessions. Replay the exact signed-out cookie on a protected read and write and verify both are rejected. |
| Two parents sign in after their two fictitious child profiles are seeded | Each parent can list, read, and edit their own permitted profile. Each list contains only that parent's profile. |
| Parent B and an unauthenticated caller try to read and edit parent A's child profile | The backend rejects both operations for both callers. Parent A reads the profile again after each rejected edit and verifies the stored data is unchanged. |
| Inspect authentication responses, logs, and isolated demo test storage | API bodies and application logs contain no credentials. Identical test passwords produce hashes with different salts, and the database contains no plaintext password. |
| Enter a pairing code, then try to reuse it | The first use pairs the correct device with the profile. The second use is rejected. |
| The phone sends GPS data through Arduino Cloud | With a valid token and pairing, the profile shows the position and its Cloud update timestamp. A missing or wrong token, unpaired device, or mismatched Thing causes the request to be rejected. |
| The webhook repeats an event or delivers an equal or older GPS update | The accepted position and its expiration stay intact. |
| Create, edit, and replace a geofence | Both shapes can be saved. The profile holds at most one geofence. CLMS rejects a zero or negative radius and a self-intersecting or zero-area four-point geofence. |
| Send inside, outside, and exact-boundary locations for each shape | Both shapes produce the expected classifications. Boundary points count as `INSIDE`. |
| Turn monitoring on when already outside or when no usable location is available | A valid outside location produces an alert during the activation check. Missing usable location data produces `UNKNOWN`. |
| Send several outside reports, then an inside report, then another outside report | The first episode creates one alert with a persistent banner. The inside report clears the banner. The next episode creates a new alert. |
| Turn monitoring off, then move the phone outside the geofence | The out-of-area alert count stays the same while monitoring is off. |
| Stop GPS reports | The location remains fresh at exactly five seconds after `Gps.updated_at`. Beyond five seconds, the website shows `UNKNOWN` and labels any retained position as the last known location with its Cloud update timestamp. |
| Receive a valid report after `UNKNOWN` | CLMS evaluates the new report against the current geofence and displays the resulting status. |

## Out of Scope

- Storing multiple geofences for one child profile or monitoring several geofences for that profile at the same time.
- A dedicated mobile app for parents. Arduino IoT Remote provides GPS reporting on the demo phone.
- Demonstrating email, Web Push, SMS, or out-of-area alert delivery with the parent website closed.
- Demonstrating alert-channel failover, infrastructure replication, or compliance with availability and reliability targets under production workloads.

## Further Notes

### Open Decisions and Verification

| Open item | What to determine |
| --- | --- |
| Webhook ingress verification | The payload shape, demo token approach, and ordering rules are captured in the [webhook contract](../integrations/arduino-gps-webhook.md). Use the captured payload fixture for local tests. During SCRUM-9, decide how Arduino Cloud can reach the local receiver for the real-phone check and verify the configured token over that connection. The phone's GPS fix time remains unverified. |
| Editing a geofence during active monitoring | Decide when a saved change takes effect, when CLMS rechecks the location, and what happens to an open alert episode. |
| Replacing or revoking a device | Decide how the parent confirms the change, how CLMS stops trusting the previous device, and when it invalidates the stored position. |
| `UNKNOWN` during an out-of-area episode | Decide how to handle the episode if the next valid report still places the child outside. The agreed behavior during signal loss is to show `UNKNOWN` and identify the last recorded indication that the child was outside. |
| GPS quality near the boundary | Determine how to use accuracy or unreliable-location indicators once the available Arduino Cloud metadata is known. The exact-boundary rule is already agreed. |
| Latency and load | The source document calls for location retrieval and geofence checking in under one second, with an expected rate of one location report per second per device. Define the measurement start, end, and test load for the webhook flow. |
| Response time after GPS loss | The five-second age limit is agreed for the demo. Section 11.1 also proposes a maximum of one second to enter `UNKNOWN` and create a warning after expiry or activation without a usable location. Decide whether that deadline is a demo acceptance criterion and how to verify SR1 warning persistence and delivery. |
| Multi-factor authentication (SEC1) | Scope decision pending. Confirm enrollment and enforcement requirements. |
| Login rate limiting (SEC1) | Scope decision pending. Confirm login attempt thresholds and how they are measured. |
| Audit logging (SEC1) | Scope decision pending. Confirm storage and access for actor, target, time, and outcome records for protected changes. |

### Requirement Traceability

SEC1 covers authentication, session invalidation, credential protection, and authorization across all child-facing routes. SCRUM-7 covers the approved parent authentication and child-profile criteria. Full SEC1 acceptance requires evidence for the remaining protected operations and the three open account-protection decisions. Security requirements come from Answer 16 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0).

| Requirement | Ticket | Verification | Status |
| --- | --- | --- | --- |
| SEC1. Prevent unauthorized access and changes | SCRUM-7. SCRUM-8 through SCRUM-12 for subsequent child-facing operations | [Verified SCRUM-7 backend checklist](../acceptance/clms-demo-1.md). Verify authorization on later routes as they are added. | SCRUM-7 backend acceptance verified. SEC1 overall partial. |
| SEC2. Protect location authenticity and integrity | SCRUM-6, SCRUM-8, SCRUM-9, SCRUM-12 | Verify HTTPS, ingress authentication, approved device identity, invalid or stale reports, replay, out-of-order events, and expiry. | Webhook contract documented. Runtime verification pending. |
| SEC3. Limit service exhaustion and preserve alerts | Dedicated ticket pending | Test limits and monitoring under mixed load, durable alerts and warnings, recovery after restart, retries, and degraded status. | Open. |
| SR1. Detect loss of location reporting | SCRUM-12 covers the demo expiry and recovery behavior | Stop reports, check `UNKNOWN` and the last-known timestamp, then recover with a fresh report. Evaluate durable warnings and the proposed one-second warning deadline separately. | Demo coverage planned. Full verification pending. |
| SR2. Prevent unsafe use of location data | SCRUM-8 through SCRUM-12 cover parts of pairing, validation, and classification | Test incorrect associations, invalid and stale data, replays, and recovery. Verify location quality, checker disagreement, and warnings separately. | Demo coverage planned. Full verification pending. |
| Performance. Location query and geofence check in under one second | SCRUM-9 through SCRUM-11 related. Dedicated measurement ticket pending | Agree on the measurement boundaries and load, including one report per device per second, and record latency. | Measurement pending. |
| Availability. AV-1 monitoring at least 99.9% and AV-2 website at least 99.5% | Dedicated ticket pending | Measure each service's availability over a month. | Outside Demo 1 acceptance. |
| Reliability. REL-1 correct classification at least 99.9% and REL-2 alert generation at least 99.9% | SCRUM-10 and SCRUM-11 cover functional examples | Measure valid location and out-of-area outcomes under agreed conditions. | Quantitative verification pending. |

### Starting Point and Sources

- The backend provides the SCRUM-7 parent API with HTTP end-to-end tests using Vitest and Supertest. The frontend is an empty scaffold. See the [parent API handoff](../api/demo-1-parent-api.md) for integration details and the [acceptance checklist](../acceptance/clms-demo-1.md) for verified scenarios.
- The [Arduino Cloud GPS webhook contract](../integrations/arduino-gps-webhook.md) is based on a real payload. The test matrix above is the starting point for the acceptance checklist and recording script.
- The group document contains the original features, use-case diagram, safety requirements, and device integration guidance. The choices specific to the demo come from the scope discussion. [Doc tab](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) · [Development tab](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.4knu37tf9bpt)
