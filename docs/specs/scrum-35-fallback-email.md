# SCRUM-35 fallback email and delivery status

**Status** `approved`

## Problem Statement

[SCRUM-22](scrum-22-push-alerts.md), [SCRUM-23](scrum-23-gps-loss-warnings.md), and [SCRUM-24](scrum-24-notification-retry.md) push each **out-of-area alert** and **monitoring interruption warning** to the parent's browsers and retry failed sends for up to an hour. A parent with no **push subscription**, a browser the push service rejects, or a push service outage still leaves the parent uninformed, and the website never says whether the push reached anyone. SR1(c) of Answer 11 in the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) requires the watchdog to watch dispatch progress and use an independent channel when the primary provider fails or stalls beyond the agreed delivery timeout. Answer 7 asks for a second channel from a different provider, such as email.

## Solution

When no push for an alert or warning has been sent within the 60-second **delivery timeout**, or nothing is left to try, CLMS sends one **fallback email** to the parent's account address through SMTP. The email names the child and the event and links to the child's profile. [SCRUM-42](scrum-42-alert-location-and-vietnam-time.md) later added the position. Both the backend and the watchdog run the email worker, so the email goes out while either process is down. The parent website shows a **delivery status** under each open alert and warning: whether the browser notification is waiting, sent, or failed, and whether the email is waiting, sent, or failed.

## User Stories

1. As a parent without browser notifications turned on, I want an email when my child leaves the allowed area so that I still hear about it with the website closed.
2. As a parent without browser notifications turned on, I want an email when my child's location updates stop so that I learn monitoring is interrupted.
3. As a parent whose browsers the push service rejects, I want an email as soon as every push has failed so that a broken subscription does not silence the alert.
4. As a parent during a push service outage, I want an email within about a minute so that a long retry window does not delay the news by an hour.
5. As a parent whose push was sent, I want no email so that my inbox does not repeat what my browser showed.
6. As a parent, I want exactly one email per alert or warning, even after a restart, so that duplicates never look like a second event.
7. As a parent, I want no email about an alert that closed or an interruption that ended before the email was due so that I never read a stale "is outside" message.
8. As a parent, I want no email about an alert or warning older than an hour so that an upgrade or a long outage never mails old news.
9. As a parent, I want the email to name my child, say what happened and when, and link to my child's profile so that I can act from my inbox.
10. Superseded by [SCRUM-42](scrum-42-alert-location-and-vietnam-time.md): the email gives the position, as Answer 1.3.3 requires of an alert.
11. As a parent, I want the email to go to my account email so that I need no extra setup.
12. As a parent, I want only my own children's emails so that another parent never learns about my child.
13. As a parent, I want to see under the alert whether the browser notification is waiting to send, sent, or failed so that I know whether my other devices were told.
14. As a parent, I want to see whether the fallback email is waiting to send, sent, or failed so that I know whether to check my inbox.
15. As a parent, I want the same status under the location-updates-stopped warning so that warnings are as visible as alerts.
16. As a parent, I want the status to update as deliveries succeed or fail so that the page reflects what is happening now.
17. As a parent, I want only my own alerts' delivery status so that another parent's activity stays private.
18. As a parent, I want alerts and warnings to keep showing even when no delivery can be made so that the website remains the primary view.
19. As an operator, I want to configure email with three environment variables so that I can use any SMTP provider.
20. As an operator, I want CLMS to run without email when none is configured so that development and tests need no mail server.
21. As an operator, I want a partial or invalid email configuration to stop start-up so that a typo is not discovered during an incident.
22. As an operator, I want a temporary SMTP failure retried with backoff for up to an hour so that a short mail outage does not lose the email.
23. As an operator, I want a permanent SMTP refusal to stop retries at once so that a rejected address does not produce an hour of useless attempts.
24. As an operator, I want the watchdog to send the email while the backend is stopped so that SR1(c) holds when the main process fails.
25. As an operator, I want the backend and watchdog never to send the same email twice while both run so that two workers do not duplicate mail.
26. As an operator, I want email failures logged without addresses or credentials so that logs stay free of personal data and secrets.
27. As a reviewer, I want the SR1(c) row of the Demo 1 traceability table updated with these results so that the safety argument in SCRUM-40 can cite them.

## Implementation Decisions

### Delivery timeout and trigger

- The **delivery timeout** is 60 seconds from the **alert notification**'s creation or the **monitoring interruption warning**'s opening.
- An open alert or warning needs a **fallback email** when no push for it was ever sent and either none of its **notification deliveries** is `PENDING` or the delivery timeout has passed. No deliveries at all covers a parent without subscriptions, a backend without push keys, and subscriptions deleted as gone.
- The **alert notification** and the **monitoring interruption warning** record when their first push was sent. Deleting a subscription deletes its delivery rows, so a `SENT` row alone would be forgotten when the parent removes that browser or the push service later reports it gone.
- An alert is open while its **out-of-area alert** exists, as in SCRUM-24. A warning is open until its **monitoring interruption** ends.
- Alerts and warnings created more than one hour ago never get a fallback email, including those that existed before the upgrade.
- Once a fallback email is recorded, it is sent even if a push succeeds later. Push retries continue independently.

### Fallback email record

- One record per alert or per warning, never both, unique on each, so a second worker or a restart cannot create another. It holds a state, an attempt count, the next attempt time, the last attempt time, a claim lease, and its creation time. Deleting the alert notification or warning deletes it.
- States mirror [SCRUM-24 delivery states](scrum-24-notification-retry.md#delivery-states): `PENDING`, `SENT`, `FAILED` for a permanent SMTP refusal, and `EXPIRED` when the alert closes, the interruption ends, or one hour passes since the alert notification or warning was created before the email was sent. A send that finishes after expiry still records `SENT`.
- A transient failure (an SMTP `4xx` or `503` reply, a timeout, a network error) stays `PENDING`, with the push backoff: `min(5 s × 2^(n−1), 300 s)` after attempt *n*. A permanent SMTP reply, every other `5xx`, becomes `FAILED`. nodemailer classifies the reply.
- The next migration adds the table and the first-push time on alert notifications and warnings, filled from existing `SENT` deliveries.

### Email worker

- Without email configuration the worker does not run and no records are created.
- The backend and the watchdog each run one worker on the same database every second. Each run expires stale `PENDING` emails, records a fallback email for each open alert or warning that needs one, then sends every due `PENDING` email it can claim.
- Claiming follows the SCRUM-24 lease: an immediate transaction sets the lease one minute ahead on a due, unclaimed `PENDING` record and sends only if that changed the row. The lease exceeds the 10-second SMTP timeouts, so a live send is never sent twice. A worker that stops mid-send leaves a lease that lapses, so the other worker or a restart retries it. A crash after the SMTP server accepted the email but before `SENT` was recorded sends it again. The SMTP timeouts measure inactivity, so a server that trickles a reply for over a minute could also let the other worker send a second copy. These are the only duplicate cases, as for push.
- The recipient is the owning parent's account email at sending time. Sending never blocks a webhook or parent API response. Shutdown stops the timer and waits for sends in progress. Logs name the alert or warning ID and the outcome only, never the address or SMTP credentials.

### Email sender

- An `EmailSender` boundary takes a recipient, subject, and plain-text body and answers `SENT`, `RETRY`, or `FAILED`. A thrown error counts as `RETRY`. E2E tests replace it with a scripted stub, as they replace `PushSender`.
- The production sender uses nodemailer over SMTP with 10-second connection, greeting, and socket timeouts. The demo can use Brevo SMTP, a different provider from the FCM push service.
- Configuration: `CLMS_SMTP_URL` (`smtp://` or `smtps://` with credentials), `CLMS_EMAIL_FROM` (an email address), and `CLMS_WEBSITE_URL` (the `http` or `https` origin parents open). Set all three or none. A partial or invalid set stops the backend and the watchdog at start-up with a message naming the variable, never its value.

### Email content

- Out-of-area alert. Subject: `CLMS: <child name> is outside the allowed area`. Body: `<child name> was outside the allowed area at <time>. CLMS could not deliver this alert to your browser. Open <child name>'s profile: <website>/dashboard/children/<child-id>`.
- Warning. Subject: `CLMS: location updates stopped for <child name>`. Body: `Location updates for <child name> stopped. Last update <time>.` or `No location has been received.` when none was ever accepted, then `CLMS cannot tell where <child name> is now. CLMS could not deliver this warning to your browser. Open <child name>'s profile: <link>`.
- The alert time is the reported position's Cloud time. The child's display name is read at sending time. [SCRUM-42](scrum-42-alert-location-and-vietnam-time.md) defines the time format and the position lines of both bodies.

### Parent API

- `activeAlert` and `monitoringWarning` in the geofence snapshot, and each entry of `GET /notifications/alerts`, gain `delivery`: `{"push":"WAITING"|"SENT"|"FAILED","email":null|"WAITING"|"SENT"|"FAILED"}`.
- `push` is `SENT` once any push for it was sent, even if that browser was removed later, otherwise `WAITING` when any delivery is `PENDING`, otherwise `FAILED`, including when there are no deliveries.
- `email` is `null` without a fallback email record, `WAITING` for `PENDING`, `SENT`, and `FAILED` for `FAILED` or `EXPIRED`.
- These responses are already limited to the signed-in parent's own children, so another parent never sees the status. Document the field in the [parent API handoff](../api/demo-1-parent-api.md). No route is added; existing polling refreshes the status.

### Website

- The out-of-area banner in the alert bar and the "Location updates stopped" notice on the child profile show one status line: `Browser notification: waiting to send`, `Browser notification: sent`, or `Browser notification: failed`, followed by ` · Email waiting to send`, ` · Email sent`, or ` · Email failed` when `email` is not null.
- The change lives in CLMS-FE on its own branch and pull request, and this repository pins the merged commit, as SCRUM-22 did.

## Testing Decisions

Test behavior at the HTTP boundary and in the browser. Observe red before green for each slice.

1. **Backend HTTP E2E** in a new suite beside the [push notification suite](../../backend/test/push-notifications.e2e-spec.ts) and [GPS-loss warning suite](../../backend/test/gps-loss-warnings.e2e-spec.ts): Vitest and Supertest with isolated SQLite files, fictitious parents, the scripted `PushSender` stub, and a recording `EmailSender` stub. `vi.setSystemTime` moves the clock; assertions wait for the one-second worker run.
   - Status: a new alert shows `push` `WAITING` and `email` null, then `SENT` after a successful push, in the snapshot and in `GET /notifications/alerts`. Another parent's reads never include it.
   - No subscription: an alert or warning emails the owner once, `email` goes `WAITING` then `SENT`, and `push` is `FAILED`. Without push keys the same happens.
   - Permanent push failure and gone subscriptions email once as soon as no delivery is pending.
   - Timeout: a push still retrying after 60 s emails once; one sent before 60 s emails none.
   - Closed first: an alert that closes or a warning that ends before its email is due emails none, and a `PENDING` email expires when its alert closes.
   - Email retries: a transient refusal or thrown error retries with backoff, a `5xx` reply becomes `FAILED`, and `email` reports it.
   - Exactly once: two workers on one database, and a restart with a `PENDING` or claimed email, send one email per alert or warning.
   - Watchdog: with the backend closed, the watchdog alone sends a warning's email.
   - Content: subject, body, recipient, and link match the decisions above.
   - Configuration: a partial or invalid email configuration fails start-up without echoing the value.
   - Migration: an upgrade from the previous schema version keeps existing deliveries and creates no email for alerts older than an hour.
2. **Browser smoke** `tests/smoke-scrum-35.mjs` in CLMS-FE on the shared `demo-browser` harness: an alert's banner and the profile's warning notice show the status line and update when it changes. The SCRUM-22 and SCRUM-23 suites keep passing.
3. Run the backend lint, typecheck, unit, E2E, and build, the reliability suite, and the GPS latency load check, plus the frontend lint, build, and smoke suites. Record observed results in the [acceptance checklist](../acceptance/clms-demo-1.md) and update the SR1 row of the [Demo 1 traceability table](clms-demo-1.md).

## Out of Scope

- SMS or any channel other than email, and HTML email.
- Per-browser delivery details, an operator screen, or a delivery history.
- Emails for SR2 causes or for alerts and warnings that are already closed.
- Letting parents choose a different email address or turn the email off.
- Confirming that the parent read the email.

## Further Notes

[SCRUM-35](https://clms-ase.atlassian.net/browse/SCRUM-35) tracks acceptance. Planned on 2026-12-06. `push` `SENT` means the push service accepted the message, not that the browser displayed it.
