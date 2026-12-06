# SCRUM-23 warnings when GPS reporting stops

**Status** `approved`

## Problem Statement

While **monitoring** is on, a parent learns that CLMS no longer has a usable position only by looking at the child's profile, where the **geofence result** turns `UNKNOWN` ([SCRUM-12](scrum-12-gps-expiry.md)). A flat battery, a phone switched off, or a broken data path stops the reports, and nothing tells the parent. If the parent has closed the website, the gap goes unnoticed for as long as it lasts. SR1 in Answer 11 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) requires an independent watchdog to detect the loss and durably create a warning for the authorized parent within T_WARN after T_FRESH expires.

## Solution

A separate watchdog process checks the age of every monitored child's latest position four times a second. When a monitored child has had no usable position for longer than five seconds, or has never had one, the watchdog stores a **monitoring interruption warning** within one second and pushes it to the parent's browsers through the [SCRUM-22](scrum-22-push-alerts.md) subscriptions. The child's profile shows the warning apart from the out-of-area alert. The next accepted GPS report, or turning monitoring off, ends the **monitoring interruption**. The next interruption opens a new warning.

## User Stories

1. As a parent, I want a warning when my child's phone stops reporting during monitoring so that I know CLMS can no longer check the allowed area.
2. As a parent, I want the warning within six seconds of the last report's Cloud time so that I can act quickly.
3. As a parent, I want a warning when I turn monitoring on and CLMS has no usable position so that I do not assume monitoring is working.
4. As a parent, I want the warning even when no CLMS page is open so that a closed laptop lid does not hide the loss.
5. As a parent, I want the warning pushed to every browser where I turned notifications on so that I see it wherever I am.
6. As a parent, I want the push to name my child and the time of the last position so that I can judge how long reporting has stopped.
7. As a parent, I want the push to say when no position has ever been received so that I am not shown a meaningless time.
8. As a parent, I want the push to stay on screen until I dismiss it so that I do not miss it.
9. As a parent, I want clicking the push to open my child's profile so that I can see the last known location.
10. As a parent, I want the child's profile to show the warning, its start time, and the last update time so that I can see the interruption while the page is open.
11. As a parent, I want the warning shown separately from the out-of-area alert so that I can tell "outside" from "unknown".
12. As a parent, I want the warning never to say my child is safe or inside so that a loss of data is never mistaken for reassurance.
13. As a parent, I want one warning per interruption so that a long gap does not flood me.
14. As a parent, I want the warning to end when a new valid report arrives so that the profile shows monitoring has resumed.
15. As a parent, I want turning monitoring off to end the warning so that I am not warned about a child I chose to stop monitoring.
16. As a parent, I want a new warning for the next interruption so that each loss of reporting reaches me.
17. As a parent, I want no warning while monitoring is off so that an unmonitored child's phone may stay silent.
18. As a parent, I want a rejected, replayed, or older report to leave the warning open so that invalid data cannot hide the loss.
19. As a parent, I want only my own children's warnings so that another parent's warnings never reach me.
20. As a parent, I want the warning to keep working when the main backend is down so that a crashed server does not silence the loss.
21. As a parent, I want warnings created after a restart for children whose reports stopped meanwhile so that downtime does not drop warnings.
22. As an operator, I want each warning stored before it is sent, with its outcome per browser, so that failed sends are retried without sending twice.
23. As an operator, I want the health check to report whether the watchdog is running so that I notice a stopped watchdog before the demo.
24. As an operator, I want the watchdog to use the same database and push keys as the backend so that I start it with one extra command.
25. As a reviewer, I want SR1 results recorded in the Demo 1 traceability table so that the safety requirement has evidence.

## Implementation Decisions

### Watchdog process

- The watchdog is a second Node process built from the backend code base and started with `npm run start:watchdog` after `npm run build`. It opens the same SQLite file, applies migrations like the backend, and reads the same push configuration. A partial or invalid push configuration stops it at start-up, as for the backend. [ADR 0003](../adr/0003-run-the-gps-watchdog-as-a-separate-process.md) records why it is a separate process.
- Every 250 ms the watchdog runs one sweep in an immediate transaction. The sweep opens a warning for each **child profile** whose **monitoring** is on, which has no open warning, and whose latest accepted GPS position is missing or older than five seconds by its Cloud update time. This is the [SCRUM-12](scrum-12-gps-expiry.md) usability rule. Checking and inserting in one immediate transaction serializes the sweep with GPS ingestion, so a report committed first prevents the warning.
- Only a missing or stale position opens a warning. `UNKNOWN` from **checker disagreement** ([SCRUM-27](scrum-27-geofence-cross-check.md)) or from a rejected GPS jump (SCRUM-30) belongs to SR2 and opens none.
- Turning monitoring on without a usable position opens the warning in the next sweep, inside the one-second deadline.
- At the end of each sweep the watchdog records a heartbeat time in the database.
- The watchdog also runs the [SCRUM-24 delivery worker](scrum-24-notification-retry.md#retry-worker), which sends every due delivery, alert or warning. It wakes the worker after the sweep's transaction commits, so it sends the new warning's deliveries at once and keeps retrying deliveries while the backend is stopped.

### Ending a warning

- The backend ends the open warning in the transaction that advances the child's latest position. This happens when a webhook report passes authentication, pairing, event-ID, age, and ordering checks and its Cloud time is newer than the stored one. The resulting **geofence result** does not matter. A report rejected or ignored by these checks, or held back by SCRUM-30 as a jump, leaves the warning open.
- Turning monitoring off ends the open warning in the same transaction.
- An ended warning keeps its row with the time it ended. Ending sends no push.
- Deleting a **child profile** deletes its warnings and their deliveries through foreign keys.

### Storage

Migration 12 adds the warning records and generalizes **notification deliveries**, so one outbox holds both kinds for the SCRUM-24 delivery worker.

- `monitoring_warnings`: ID, **child profile**, the Cloud time of the last position or null when none was ever accepted, the time opened, and the time ended or null. A partial unique index allows one open warning per **child profile**.
- `notification_deliveries` is rebuilt so that each row names either an alert or a warning, never both, with one row per subscription for each. When push is configured, the warning's transaction stores one `PENDING` delivery for each of the owning parent's **push subscriptions** at that moment, as for alerts.
- The backend and the watchdog both send from this table. Each claims a delivery in the database before sending it, so a delivery is sent by one process at a time. The [SCRUM-24 delivery states](scrum-24-notification-retry.md#delivery-states) define retries and expiry for both kinds.
- The rebuild keeps the SCRUM-24 attempt count, next attempt time, and `EXPIRED` state, and adds the claim lease. Downgrade fixtures for older schema upgrade tests drop the warning tables.

### Push payload

- Every push carries `kind`. Out-of-area alerts send `"OUT_OF_AREA"` with the SCRUM-22 fields unchanged.
- Warnings send `{"kind":"GPS_LOSS","warningId":"<id>","childId":"<id>","childName":"Demo Child A","lastUpdatedAt":"<ISO>"}`, with `lastUpdatedAt` null when no position was ever accepted. [SCRUM-42](scrum-42-alert-location-and-vietnam-time.md) adds `lat` and `lon`. Each message has TTL 3,600 s and urgency `high`, like alerts.

### Parent API

- The geofence snapshot from `GET`, `PUT /children/<child-id>/geofence`, and `PUT .../geofence/monitoring` gains `monitoringWarning`. It is `{"id":"<warning-id>","startedAt":"<ISO>","lastUpdatedAt":"<ISO>"}` while monitoring is on and a warning is open, with `lastUpdatedAt` null when no position was ever accepted, and `null` otherwise. Document it in the [parent API handoff](../api/demo-1-parent-api.md).
- No new route is added. The profile already polls the snapshot every two seconds, so the [SCRUM-25](scrum-25-rate-limits.md) limit of 300 requests a minute still allows three open profile tabs.

### Health

- `GET /health` returns `{"status":"ok","watchdog":"running"}` when the last heartbeat is at most two seconds old, and `{"status":"ok","watchdog":"stale"}` otherwise, including before the first heartbeat. A stale watchdog does not turn the response into `503`, because the backend can still serve parents. The `503` rules of [SCRUM-31](scrum-31-service-health.md) are unchanged.

### Website

- The service worker shows a `GPS_LOSS` push titled “Location updates stopped for <child name>”. The body is “Last update <time>. CLMS cannot tell where <child name> is now.”, or “No location has been received. CLMS cannot tell where <child name> is now.” when `lastUpdatedAt` is null. [SCRUM-42](scrum-42-alert-location-and-vietnam-time.md) adds the last known position and defines the time format. It sets `tag` to the warning ID and `requireInteraction`, and a click opens the profile as for alerts. A push without `kind` is shown as an out-of-area alert.
- The child profile shows a warning notice titled “Location updates stopped” beside the monitoring status, apart from the out-of-area alert in the alert bar. It repeats the push body and adds “Warning started <time>”. It shows while the latest snapshot has a `monitoringWarning` and hides when a refresh fails, which already shows its own retry notice. The existing `UNKNOWN` status and the “Last known location” label from SCRUM-12 and SCRUM-15 stay as they are.
- The alert bar and the children overview are unchanged.

## Testing Decisions

Test behavior at the HTTP boundary and in the browser. Observe red before green for each slice.

1. **Backend HTTP E2E** with Vitest and Supertest, as in the [push notification suite](../../backend/test/push-notifications.e2e-spec.ts). Each test starts the backend application and the watchdog application on one isolated SQLite file, replaces `PushSender` with the recording stub, and controls `Date` with `vi.setSystemTime` while timers stay real. Tests read warning and delivery rows straight from the database and send no parent request before asserting that the warning exists.
   - Deadline: with monitoring on and a report at Cloud time T, no warning exists at T + 5 s, and one exists with an open time no later than T + 6 s after the clock passes T + 5 s.
   - Activation without a position, and with a stale one: a warning with a null or stale last update time appears within one second.
   - One warning per interruption: further sweeps add none, a fresh report ends it, a rejected, replayed, or older report does not, and the next interruption opens a new warning.
   - Monitoring off ends the warning, and no warning opens while monitoring is off.
   - Push: one `GPS_LOSS` payload per subscription of the owning parent, none for the other parent, none without push configuration, and `FAILED` on a permanent refusal.
   - Retry: a refused send is retried from the watchdog while the backend is stopped, a waiting delivery expires when reporting resumes and an hour after the warning opened, and a slow send with both processes running is sent once per subscription.
   - Snapshot: `monitoringWarning` follows the open warning for the owner only, including in write responses.
   - Health: `watchdog` is `stale` before the watchdog starts and `running` after a sweep.
   - Migration: an upgrade from schema version 11 reaches 12 and keeps existing deliveries with their attempts.
   - Restart: a watchdog started after reports stopped opens the warning on its first sweep.
2. **Browser smoke** `tests/smoke-scrum-23.mjs` in CLMS-FE, on the shared `demo-browser` harness, which also starts the compiled watchdog. With real time it sends one report, turns monitoring on, waits for reports to stop, and checks the profile notice and its removal after a fresh report. A push delivered to the service worker through the DevTools protocol produces the expected warning notification. The SCRUM-16 and SCRUM-22 suites keep passing.

Run the backend checks and the frontend lint, build, and smoke suites, then review against Standards and Spec. Record observed results in the [acceptance checklist](../acceptance/clms-demo-1.md) and in the SR1 row of the [Demo 1 traceability table](clms-demo-1.md).

## Out of Scope

- Watching delivery progress and a fallback notification channel from SR1(c).
- Warnings for SR2 causes: **checker disagreement**, rejected GPS jumps, and invalid reports.
- Showing warnings in the alert bar, on the children overview, or in a warning history.
- A push when reporting resumes.
- Health checks run by the watchdog against the backend.

## Further Notes

[SCRUM-23](https://clms-ase.atlassian.net/browse/SCRUM-23) tracks acceptance. Planned on 2026-12-05. A phone that reports less often than every five seconds opens and ends a warning for each gap, and each opening sends a push, as the ticket requires. The same happens when Cloud delivery is slow enough that accepted reports arrive close to five seconds old.
