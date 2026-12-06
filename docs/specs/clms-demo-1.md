# CLMS Demo 1

**Status** `ready-for-agent`

## Problem Statement

Parents need to know whether their child is inside a designated area, receive an alert when the child leaves it, and recognize when the current position is unknown. Access to location and monitoring settings belongs to authorized parents.

## Solution

Run the parent website and backend locally. Record a demo with two parents, one child profile each, and one phone sending real GPS through Arduino Cloud. Show pairing, map updates, both geofence shapes, an out-of-area alert on the website, loss of updates, and the second parent's access restrictions.

## User Stories

1. As a parent, I want to register, sign in, and sign out so that I can control access to my account.
2. As a parent, I want only authorized accounts to view my child's location and change geofences, pairing, or monitoring settings so that the data stays private and accurate.
3. As a parent, I want to enter a single-use pairing code so that I can link the correct phone to my child's profile.
4. As a parent, I want the latest GPS position and its update time on a map so that I can judge how recent it is.
5. As a parent, I want to draw a circle using a center and radius in meters or choose four points on the map so that I can define the allowed area.
6. As a parent, I want feedback on invalid shapes and the ability to edit or replace a saved geofence so that I can correct the area.
7. As a parent, I want monitoring to check immediately when I turn it on and stop checking and alerting when I turn it off so that I control when the area is monitored.
8. As a parent, I want positions on either shape's boundary to count as inside so that the rule is consistent.
9. As a parent, I want an out-of-area alert on the website with the child, reported position, and update time so that I can respond.
10. As a parent, I want one banner per out-of-area episode that clears on return and reappears on the next exit so that I can distinguish episodes.
11. As a parent, I want `UNKNOWN` for missing, invalid, or stale data and a timestamp on the last known position so that I can judge what CLMS knows.
12. As a parent, I want the next valid report evaluated after a loss of location data so that monitoring can recover.
13. As a member of the demo team, I want to rehearse and record the flows with real GPS and test accounts so that viewers can verify the outcomes.

## Implementation Decisions

### Accounts, devices, and location reports

- Each child profile belongs to one parent. Check the server-side session and scope every protected child-facing read or write to the authenticated parent. Store salted password hashes, revoke sessions on sign-out, and omit passwords, hashes, and session credentials from API bodies and logs.
- For localhost, session details, and demo fixtures, use the [parent API handoff](../api/demo-1-parent-api.md). For SQLite and session storage rationale, read the [ADR](../adr/0001-use-sqlite-backed-parent-sessions.md).
- SCRUM-8 pairing status is `verified` at the backend HTTP boundary. The demo team issues a code for a prepared Arduino device and an intended child profile. The signed-in owner can redeem the code once before it expires at 30 minutes. Issuing another code for the same device and profile supersedes the previous unused code. See the [pairing architecture](../architecture/demo-1-pairing.md) for the components and trust boundaries.
- Arduino IoT Remote sends GPS through Arduino Cloud. See the [SCRUM-9 GPS ingestion spec](scrum-9-gps-ingestion.md) for the receiver, parent API, and acceptance sources.

### Geofences and monitoring

- Each child profile stores at most one geofence. Editing can keep the shape or replace it. Require a positive radius for circles and a positive area with a non-self-intersecting boundary for four-point shapes. Count boundary points as `INSIDE` for either shape.
- Use the [SCRUM-10 specification](scrum-10-circular-geofence.md) for the circle and shared monitoring rules. Use the [SCRUM-11 specification](scrum-11-four-point-geofence.md) for four-point geometry and shape replacement.
- Turning monitoring on checks usable data immediately, alerts if the child is outside, and returns `UNKNOWN` when no usable location is available. Turning it off stops checks and new out-of-area alerts.
- Use the [SCRUM-12 specification](scrum-12-gps-expiry.md) for GPS expiry, the last known location, and recovery.

### Alerts on the website

- Create one alert per confirmed `OUTSIDE` episode with the child, position, and update time. Keep the banner visible while valid reports confirm `OUTSIDE`. A valid `INSIDE` report ends the episode and clears the banner. A subsequent exit creates a new alert.
- Show open alerts in the alert bar on every signed-in page and as browser notifications, as defined in [SCRUM-22](scrum-22-push-alerts.md).
- Follow the [SCRUM-12 episode recovery rules](scrum-12-gps-expiry.md#implementation-decisions) when GPS expires. Warn the parent when reporting stops, separately from the out-of-area alert, as defined in [SCRUM-23](scrum-23-gps-loss-warnings.md).

## Testing Decisions

1. Use Vitest and Supertest at the HTTP boundary for auth, pairing, configuration, and webhook routes. Check responses, permissions, position, status, and alerts. Add geometry tests for cases difficult to reach through HTTP.
2. Submit controlled GPS through the webhook for boundary, replay, and expiry checks. Rehearse on `localhost` before filming both shapes with real GPS.

| Scenario | Observable result |
| --- | --- |
| Register, sign in, seed two parents, then sign out | Each parent can list, read, and edit their profile. Reject absent, expired, and revoked sessions, including replay on read and write. Reject cross-parent reads and writes. Read back the profile after each denied write. Verify distinct salts for equal passwords and inspect API bodies and logs for credentials. |
| Pair the prepared phone | The owner can pair the intended device. Reject unauthorized writes, unavailable codes, and conflicting pairings. Exactly one request succeeds when two requests redeem the same code. Read the pairing after every rejected write. |
| Create, edit, and replace a geofence | Save each valid shape and retain at most one. Reject nonpositive radii and zero-area or self-intersecting four-point geofences. Check inside, outside, and boundary positions for both shapes. |
| Turn monitoring on or off | A valid outside location alerts immediately on activation. Missing usable data yields `UNKNOWN`. An exit with monitoring off creates no alert. |
| Report outside, inside, then outside again | Repeated outside reports share one alert. An inside report clears the banner. The next exit creates a new alert. |

## Out of Scope

- Multiple geofences per child or monitoring several at once.
- A dedicated parent mobile app.
- SMS alerts. [SCRUM-22](scrum-22-push-alerts.md) adds browser notifications and the alert bar, and [SCRUM-35](scrum-35-fallback-email.md) adds a fallback email when no browser notification is sent.
- Alert-channel failover, infrastructure replication, and production availability and reliability verification.

## Further Notes

### Frontend integration after SCRUM-12

- Agree on the frontend revision to integrate. Replace demo data for sign-in, child profiles, pairing codes, GPS, geofences, monitoring, and exit alerts with the corresponding backend endpoints. Use the [parent API handoff](../api/demo-1-parent-api.md) for same-origin sessions, payloads, and map marker labels.
- Rehearse the integrated website on localhost with two fictitious parents and a real test phone. Cover the setup and monitoring flows in [Testing Decisions](#testing-decisions), GPS expiry and recovery, and the other parent's denied access. Record the tested revisions and observed results in the [backend acceptance checklist](../acceptance/clms-demo-1.md).
- Review the demo UI actions that require separate scope decisions. These include browsing unpaired devices, a parent display name, alert history and read/unread controls, and monitoring interruption notifications. Use [Open Decisions and Verification](#open-decisions-and-verification) for device replacement, unpairing, MFA, and GPS loss warnings.

### Open Decisions and Verification

| Open item | What to determine |
| --- | --- |
| Replacing or unpairing a device | Decided in [SCRUM-34](scrum-34-unpair-or-replace-device.md): the owning parent unpairs on the website after confirming the paired device, which clears the stored position, rejects the old device, closes the open alert, and keeps monitoring on as `UNKNOWN`. Replacement redeems a new operator-issued code. |
| GPS quality near the boundary | Decide how to use accuracy or unreliable-location indicators when Cloud metadata is available. Arduino IoT Remote sends none today, so [SCRUM-30](scrum-30-gps-jumps.md) checks only implied speed. |
| Response time after GPS loss | Decided in [SCRUM-23](scrum-23-gps-loss-warnings.md): a separate watchdog stores a warning within one second of the five-second expiry and of activation without a usable location, and pushes it, retrying failed sends through the SCRUM-24 delivery worker. |
| Multi-factor authentication (SEC1) | Decided in [SCRUM-32](scrum-32-two-step-verification.md): optional two-step verification for each parent, with authenticator codes and single-use recovery codes. Wrong codes count toward the SCRUM-25 sign-in limit. The two rehearsal parents keep it off. Making it mandatory remains out of scope. |
| Audit logging (SEC1) | Decided in [SCRUM-26](scrum-26-audit-records.md): SQLite audit records for geofence, monitoring, and pairing attempts, read by operators with a local command. Decided in [SCRUM-38](scrum-38-audit-retention.md): rejected reads of a child's profile, pairing, location, and geofence are recorded too, and an operator command deletes audit records older than 90 days. Retention of other data remains out of scope. |

### Requirement Traceability

For the original security requirements, see Answer 16 in the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0).

| Requirement | Ticket | Verification | Status |
| --- | --- | --- | --- |
| SEC1. Prevent unauthorized access and changes | SCRUM-7 through SCRUM-12, SCRUM-21, SCRUM-25, SCRUM-26, SCRUM-32 | Read the [backend checklist](../acceptance/clms-demo-1.md) for observed access, pairing, sign-in limit, two-step verification, and audit results. Verify authorization on later routes as they are added. | SCRUM-7, SCRUM-8, and SCRUM-26 backend acceptance verified. SCRUM-25 [login rate limiting](scrum-25-rate-limits.md#sign-in-failure-limit) verified at the HTTP boundary. SCRUM-21 [created profiles](scrum-21-create-child-profile.md) stay owner-only on every child route, verified at the HTTP boundary. SCRUM-32 [two-step verification](scrum-32-two-step-verification.md) verified at the HTTP boundary and in headless Chrome. SEC1 overall partial. |
| SEC2. Protect location authenticity and integrity | SCRUM-6, SCRUM-8, SCRUM-9, SCRUM-12 | Verify HTTPS, ingress authentication, approved device identity, invalid or stale reports, replay, out-of-order events, and expiry. | Read the [backend checklist](../acceptance/clms-demo-1.md) for observed results and pending evidence. |
| SEC3. Limit service exhaustion and preserve alerts | SCRUM-25 request limits, SCRUM-29 load, SCRUM-22 alert notifications, SCRUM-24 durable alerts, SCRUM-39 attack load | Test limits and monitoring under mixed load, durable alerts and warnings, recovery after restart, retries, and degraded status. | SCRUM-25 [request limits](scrum-25-rate-limits.md#request-rate-limits) verified at the HTTP boundary, including an unthrottled one-report-per-second stream. SCRUM-29 [mixed load](../acceptance/clms-demo-1.md#scrum-29-gps-to-result-latency-under-load) of 100 reporting devices and polling parents ran with the default limits and no errors. SCRUM-22 [records each alert notification](scrum-22-push-alerts.md#alert-notifications-and-deliveries) and its deliveries in the alert's transaction before sending, verified at the HTTP boundary. SCRUM-24 [retries and recovers deliveries](scrum-24-notification-retry.md#delivery-states) with bounded backoff, after restart, and without duplicate records, and removes gone subscriptions, verified at the HTTP boundary with a failing stub sender ([results](../acceptance/clms-demo-1.md#scrum-24-alert-notification-retry-and-recovery)). [GPS-loss warning deliveries](scrum-24-notification-retry.md#gps-loss-warnings) are retried the same way from the backend or the watchdog, with a shared claim so neither sends a delivery twice ([results](../acceptance/clms-demo-1.md#scrum-23-gps-loss-warnings)). SCRUM-39 [ran sign-in guessing and webhook spam](scrum-39-abuse-load.md) at 300 requests per second alongside the 100-device load with every limit at its default. All 21,000 attack requests were refused, and legitimate GPS-to-result and parent read p95 stayed under 20 ms with no errors. All 390 out-of-area alerts were recorded, marked `SENT`, and pushed once through Web Push to a local push service, with alert-to-push p95 21.3 ms ([results](../acceptance/clms-demo-1.md#scrum-39-alerts-under-a-request-flood-during-gps-load)). |
| SR1. Detect loss of location reporting | SCRUM-12 covers expiry and recovery. SCRUM-23 covers the watchdog, durable warnings, and their push. SCRUM-35 covers delivery progress and the fallback email | Stop reports, check `UNKNOWN` and the last-known timestamp, then recover with a fresh report. Check that the separate watchdog stores one warning per interruption within T_FRESH + T_WARN without parent reads, on activation without a usable position, and after restart, and that it pushes the warning. | SR1(a), (b), and (d) and the creation, push, and retries in SR1(c) verified for Demo 1. Read the [SCRUM-23 results](../acceptance/clms-demo-1.md#scrum-23-gps-loss-warnings). The rest of SR1(c), watching delivery progress and an independent email channel from the backend or the watchdog after a 60 s delivery timeout, verified at the HTTP boundary with a stub sender and in the browser with a local mail server. Read the [SCRUM-35 results](../acceptance/clms-demo-1.md#scrum-35-fallback-email-and-delivery-status). |
| SR2. Prevent unsafe use of location data | SCRUM-8 through SCRUM-12 cover parts of pairing, validation, and classification. SCRUM-27 covers SR2(d) checker cross-checking. SCRUM-30 covers the SR2(c) plausibility check | Test incorrect associations, invalid and stale data, replays, and recovery. Verify location quality and warnings separately. Read the [SCRUM-27 results](../acceptance/clms-demo-1.md#scrum-27-geofence-cross-check) for checker disagreement, exceptions, and timeouts, and the [SCRUM-30 results](../acceptance/clms-demo-1.md#scrum-30-gps-jump-rejection) for implausible jumps. | SR2(d) verified for Demo 1. SR2(c) [GPS jump](../integrations/arduino-gps-webhook.md#gps-jumps) rejection verified at the HTTP boundary. SR2(c) accuracy checks and boundary uncertainty are not possible with this provider: Arduino IoT Remote reports no accuracy estimate. SR2(e) does not apply to Demo 1: GPS is pushed to the webhook, and CLMS calls no cloud API that could time out. Report loss stays covered by SR1 expiry (SCRUM-12), which produces `UNKNOWN`. See the [SCRUM-31 scope decision](scrum-31-service-health.md#availability-and-sr2e-scope). Full SR2 verification pending. |
| Performance. Location query and geofence check in under one second | SCRUM-29 | Run `npm run load:gps-latency` with the [agreed boundaries and load](scrum-29-gps-latency-load.md#measurement-boundaries): 100 devices at one report per second with monitoring on, while parents poll. | Verified locally for Demo 1: GPS-to-result p95 under 20 ms with no errors. Read the [SCRUM-29 results](../acceptance/clms-demo-1.md#scrum-29-gps-to-result-latency-under-load). |
| Availability. AV-1 monitoring at least 99.9% and AV-2 website at least 99.5% | SCRUM-31 | Read the [SCRUM-31 results](../acceptance/clms-demo-1.md#scrum-31-service-health) for the loopback health check, a point-in-time check that the backend and SQLite are usable. | Health check verified. Monthly availability measurement and replicated deployment are outside the prototype, because Demo 1 runs one instance on a laptop behind a Quick Tunnel and Answer 15.3 leaves redundancy to the production architecture. An independent watchdog (Answers 5.3 and 7) can poll the health route later. See the [SCRUM-31 scope decision](scrum-31-service-health.md#availability-and-sr2e-scope). |
| Recovery. Regular database backups with tested restoration (Answers 4.1 and 5.2, control C3) | SCRUM-36 | Run `npm run demo:backup-database` while the API and watchdog run, then stop both, run `npm run demo:restore-database`, and restart, as the [SCRUM-36 spec](scrum-36-database-backup-restore.md#restore) describes. | Verified locally for Demo 1, including a rehearsal with the compiled API and watchdog. Read the [SCRUM-36 results](../acceptance/clms-demo-1.md#scrum-36-database-backup-and-restore). Backups are manual and unencrypted, and restore loses changes made after the backup. Replication and failover stay in the production architecture (Answer 15.3). |
| Reliability. REL-1 correct classification at least 99.9% and REL-2 alert generation at least 99.9% | SCRUM-10 and SCRUM-11 cover functional examples. SCRUM-28 measures both rates | Run `npm run test:reliability` from `backend/` under the [SCRUM-28 test conditions](scrum-28-reliability-harness.md#test-conditions-for-rel-1-and-rel-2), and read the [SCRUM-28 results](../acceptance/clms-demo-1.md#scrum-28-classification-and-alert-reliability). | REL-1 and REL-2 verified for Demo 1 at 100% over 10,000 seeded cases. Notification delivery and checker timeouts are not measured. |
| Dependability. Answer 3.2 dependency and security scanning before release, in support of SEC1 to SEC3 | SCRUM-37 | Run the [backend dependency audit](../../backend/README.md#audit-dependencies), the same check CI runs. Read the [SCRUM-37 results](../acceptance/clms-demo-1.md#scrum-37-backend-dependency-audit). | Production dependency audit with a high-severity gate and weekly Dependabot updates for backend npm packages and GitHub Actions. Development dependencies are outside the gate. See the [SCRUM-37 spec](scrum-37-dependency-audit.md#findings-policy). |
