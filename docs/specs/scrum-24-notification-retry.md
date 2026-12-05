# SCRUM-24 retry and recover alert notifications

**Status** `implemented`

## Problem Statement

[SCRUM-22](scrum-22-push-alerts.md) records each **alert notification** and one `PENDING` **notification delivery** per **push subscription** before sending, but it sends each delivery once. A push service outage, a timeout, or a backend restart between the commit and the send leaves the parent without the notification, and nothing tries again. A browser that unsubscribed outside CLMS keeps receiving attempts that the push service rejects. SEC3 (Answer 16 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0)) requires alerts to be retried after delivery failure and recovered after restart without duplicate logical records. Answer 7 adds bounded retries with backoff, and Answer 1 asks for idempotency keys against duplicate alerts.

## Solution

The backend keeps every undelivered **notification delivery** `PENDING` and a background worker retries it with bounded exponential backoff until the push service accepts it, the push service reports a permanent error, its **out-of-area alert** closes, or one hour passes. After a restart the worker picks up every `PENDING` delivery from the database. A subscription that the push service reports as gone is deleted. A resent push carries the alert as its Web Push topic and its notification tag, so the parent sees at most one notification per alert on each browser.

## User Stories

1. As a parent, I want an alert notification that failed because the push service was down to reach my browser once the service recovers so that a short outage does not hide my child's exit.
2. As a parent, I want an alert notification that was waiting when the backend restarted to be sent after the restart so that a restart does not lose it.
3. As a parent, I want at most one notification per alert on each browser, even when CLMS sends it again, so that retries never look like a second exit.
4. As a parent, I want CLMS to stop sending an alert notification once my child is back inside, monitoring is off, or the alert otherwise closes so that I never receive a late “is outside” message about an episode that has ended.
5. As a parent, I want CLMS to stop retrying after one hour so that a very old position is not presented as news.
6. As a parent, I want a browser that I unsubscribed outside CLMS to be forgotten so that CLMS does not keep trying to reach it.
7. As a parent, I want my other browsers to keep receiving notifications when one of them is forgotten so that losing one browser does not silence the rest.
8. As a parent, I want alerts on the website to keep working while push delivery is failing so that the alert bar still tells me my child is outside.
9. As an operator, I want each delivery to record its status, the number of attempts, and the time of the next attempt so that I can see what the worker will do.
10. As an operator, I want permanent errors such as a rejected key or payload to stop retries at once so that a misconfiguration does not produce an hour of useless requests.
11. As an operator, I want retries spaced further apart after each failure so that CLMS does not hammer a push service that is struggling.
12. As an operator, I want sending to continue in the background without blocking webhook or parent API responses so that a slow push service cannot slow down monitoring.
13. As an operator, I want failures logged with the HTTP status only so that endpoints and keys stay out of the logs.
14. As an operator, I want shutdown to wait for sends already in progress so that their outcomes are recorded.
15. As an operator, I want deliveries that existed before this change to keep their recorded outcomes after the upgrade so that history is not rewritten.
16. As a developer of SCRUM-23, I want GPS-loss warning deliveries to be retried by the same worker so that warnings are as durable as out-of-area alerts.

## Implementation Decisions

### Delivery states

A **notification delivery** has one of four states. The database row is the single source of truth; the worker keeps no state other than which sends are in progress.

| State | Meaning | Next |
| --- | --- | --- |
| `PENDING` | Not yet accepted by the push service. Has an attempt count and the time of its next attempt. | Sent when due. |
| `SENT` | The push service answered `2xx`. | Final. |
| `FAILED` | The push service answered a permanent error. | Final. |
| `EXPIRED` | The **out-of-area alert** closed or the **monitoring interruption** ended, or one hour passed since the **alert notification** or **monitoring interruption warning** was created, before the push service accepted it. | Final. |

- A new delivery starts `PENDING` with zero attempts and is due at once.
- An attempt answered `2xx` becomes `SENT`. A send that finishes after its delivery expired still records `SENT`, because the parent received it.
- An attempt answered `404` or `410` deletes the **push subscription**, which deletes all its deliveries, unless the browser registered the same endpoint again with new keys during the attempt. The parent's other subscriptions are untouched.
- An attempt answered `408`, `429`, or `5xx`, a request timeout, or a network error stays `PENDING`. The delay after attempt *n* is `min(5 s × 2^(n−1), 300 s)`: 5, 10, 20, 40, 80, 160 s, then every 300 s.
- Any other answer, such as `400`, `401`, `403`, or `413`, becomes `FAILED`.
- A `PENDING` alert delivery becomes `EXPIRED` as soon as its **out-of-area alert** no longer exists or one hour has passed since its **alert notification** was created. An alert keeps existing through `UNKNOWN`, so deliveries keep retrying then.
- A `PENDING` warning delivery becomes `EXPIRED` as soon as its **monitoring interruption** ends or one hour has passed since its **monitoring interruption warning** opened.
- Registering a subscription for another parent still drops its `PENDING` deliveries, as in SCRUM-22.

### Retry worker

- Without push keys there is nothing to send, and the worker does not run.
- The backend and the [SCRUM-23 watchdog](scrum-23-gps-loss-warnings.md#watchdog-process) each run one worker on the same database. A worker runs every second and right after a transaction that records a new alert or warning commits. Each run first expires stale `PENDING` deliveries, then sends every due `PENDING` delivery that no worker has claimed.
- Before sending, a worker claims the delivery: in an immediate transaction it sets `claimed_until` to one minute ahead on a due `PENDING` row whose lease is empty or past, and sends only when that update changed the row. Recording the outcome, or finding a gone subscription re-registered with new keys, clears the lease. A warning delivery is never claimed once its **monitoring interruption** has ended. A worker that stops mid-send leaves a lease that lapses after a minute, so another worker retries it. The lease exceeds the 10 s request timeout, so a live send is never sent twice.
- After a restart every `PENDING` delivery that is due is sent on the first run. Deliveries that are backing off wait for their scheduled time.
- Delivery is at least once. A crash after the push service accepted a send but before `SENT` was recorded sends it again after the restart. Each push carries the alert or warning ID without hyphens as its Web Push `Topic`, so the push service replaces an undelivered copy, and the service worker sets the notification `tag` to the same ID, so the browser replaces a shown copy. No new **alert notification**, warning, or delivery row is ever created by a retry.
- Each send keeps the SCRUM-22 message: TTL 3,600 s, urgency `high`, a 10 s request timeout, and the child's display name at sending time.
- Sending never blocks a webhook or parent API response. Shutdown stops the timer and waits for sends in progress.
- Failures are logged with the alert or warning ID and HTTP status only.

### Schema

Migration 11 rebuilds `notification_deliveries` with an attempt count, the next attempt time, and `EXPIRED` in the status check. Existing `SENT` and `FAILED` rows keep their status. Existing `PENDING` rows become due at once, so the first run sends or expires them.

### GPS-loss warnings

[SCRUM-23](scrum-23-gps-loss-warnings.md) records GPS-loss warning deliveries in the same table. Migration 12 adds the `claimed_until` lease column with them. The worker sends and retries warning deliveries exactly like alert deliveries, with the `GPS_LOSS` payload, and the watchdog's worker keeps alert and warning deliveries going while the backend is stopped.

### Website

No website change. The alert bar reads open alerts from the database, independently of push delivery.

## Testing Decisions

Test behavior at the HTTP boundary. Observe red before green for each slice.

1. **Backend HTTP E2E**, extending the SCRUM-22 suite: Vitest and Supertest with isolated SQLite files, fictitious parents, seeded profiles and pairings, webhook reports, and the `PushSender` stub, now scripted per call to answer a status or throw. `vi.setSystemTime` moves the clock; assertions wait for the one-second worker run.
   - Retry: a `503` and a thrown error leave the delivery `PENDING` with the next attempt 5 s later; advancing the clock sends it again with the same alert payload and topic; the delays double and stop growing at 300 s.
   - Success after failure marks `SENT`, and every attempt carries the same payload and topic.
   - Permanent: `400` and `403` mark `FAILED` and no further call happens.
   - Gone subscription: `404` and `410` delete the subscription and its deliveries; the parent's other subscription still receives the alert.
   - Expiry: returning inside, turning monitoring off, or saving a geofence that closes the alert marks a backing-off delivery `EXPIRED` with no further call; `UNKNOWN` keeps it `PENDING`; one hour after the notification it becomes `EXPIRED`.
   - Restart: with the sender failing, close the application, open a new one on the same database file, and the `PENDING` delivery is sent with no new notification or delivery rows. A delivery that fell due while the backend was down is sent on the first run after the restart.
   - Responses: a webhook report that opens an alert answers before a slow sender finishes.
   - Migration: an upgrade from schema version 10 keeps `SENT` and `FAILED` rows and resumes `PENDING` ones.
2. No website or browser smoke change, because the website is unchanged.
3. Record the E2E results against SEC3 in the [acceptance checklist](../acceptance/clms-demo-1.md) and the [Demo 1 traceability table](clms-demo-1.md). There is no manual real-delivery check; SCRUM-22 already verified real delivery through FCM.

## Out of Scope

- A second notification provider, email, SMS, or the watchdog's independent warning channel from Answer 7.
- Showing delivery status to parents or an operator screen.
- Multiple backend processes sharing one database, apart from the SCRUM-23 watchdog described above.
- Creating GPS-loss warnings (SCRUM-23).

## Further Notes

[SCRUM-24](https://clms-ase.atlassian.net/browse/SCRUM-24) tracks acceptance. Decisions were made during planning on 2026-12-05. The one-hour window matches the push TTL. At most 17 attempts happen per delivery inside the window.
