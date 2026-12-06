# Demo 1 safety argument and production scope

This document traces each hazard, requirement, and measure in Answers 1–16 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) to the CLMS behavior that addresses it and the evidence that verifies it. It also lists what Demo 1 leaves to a production architecture. The [SCRUM-40 spec](../specs/scrum-40-safety-argument.md) records how the document is organized.

## Revision and statuses

Written against CLMS `main` at `4815985` and CLMS-FE at `e30824b`, the frontend revision that CLMS pins. Every ticket from SCRUM-7 to SCRUM-39 that has results in the [acceptance checklist](../acceptance/clms-demo-1.md) is merged at that revision. SCRUM-41 later updated the SR1(b) row, evidence E1, E3, and E6, and the website path of the code inspection for its fix to the website's local expiry. The simulated SCRUM-35 mail provider rehearsal later updated the SR1(c) row and evidence E2. SCRUM-42 later updated the SR1(c), 1.3.3, and 1.5 rows when the fallback email and the warning gained the position.

This document is the only place that records the status of a requirement or measure. Each ticket that changes the evidence for a row updates that row here in the same pull request and records its results in the acceptance checklist.

| Status | Meaning |
| --- | --- |
| `Met` | Verified under Demo 1 conditions, with results recorded in the acceptance checklist. |
| `Partly met` | Some of it is verified. The row names the missing part and its destination, a [production scope](#production-scope) item or a Jira ticket. |
| `Left to production` | Deliberately outside the prototype. The row links to the production scope item that gives the reason. |
| `Not applicable` | Does not apply to Demo 1, or is analysis rather than a measure. The row states the reason. |

Demo 1 conditions are one backend and one watchdog process on a laptop, sharing one SQLite file, with the parent website on `localhost`. GPS comes from Arduino IoT Remote through Arduino Cloud, the team's Apps Script relay, and a Cloudflare Quick Tunnel. Load figures come from one Windows 11 machine. Rows that say "pending" name a recorded check that has not run yet. They do not lower a status, because the status rests on the results that have run.

## Requirement status

T_FRESH is 5 s, measured from the Arduino Cloud update time of the report. T_WARN is 1 s (Answer 11.1). The Cloud update time is the closest timestamp the provider exposes. The phone's own GPS fix time is not available ([webhook payload](../integrations/arduino-gps-webhook.md#payload)).

| ID | Requirement | Tickets | Evidence | Status |
| --- | --- | --- | --- | --- |
| SR1(a) | An independent watchdog checks report age without new reports. Every cause of power loss gets the same response. | SCRUM-12, SCRUM-23 | [SCRUM-23 results](../acceptance/clms-demo-1.md#scrum-23-gps-loss-warnings): the deadline without parent reads, activation without a usable position, and a watchdog started after reports stopped. [SCRUM-12 results](../acceptance/clms-demo-1.md#scrum-12-gps-expiry-and-recovery): `UNKNOWN` at 5,001 ms. The watchdog is a separate process on the same machine ([ADR 0003](../adr/0003-run-the-gps-watchdog-as-a-separate-process.md)). Moving it off the host is [P5](#p5-off-host-independent-watchdog). | `Met` |
| SR1(b) | Within the deadline, remove current `INSIDE` and `OUTSIDE` and label the marker "Last known location" with its time. An open page expires current status locally. | SCRUM-12, SCRUM-14, SCRUM-15, SCRUM-16, SCRUM-17, SCRUM-41 | [SCRUM-12](../acceptance/clms-demo-1.md#scrum-12-gps-expiry-and-recovery) at the HTTP boundary. In the browser, failed refreshes and a skewed clock in [SCRUM-14](../acceptance/clms-demo-1.md#scrum-14-arduino-pairing-and-gps-map), a failed refresh and a replayed snapshot showing `Unknown` in [SCRUM-15](../acceptance/clms-demo-1.md#scrum-15-geofence-and-monitoring-controls) and [SCRUM-16](../acceptance/clms-demo-1.md#scrum-16-out-of-area-alerts-and-demo-1-rehearsal), and "Last known location" after five seconds in [SCRUM-17](../acceptance/clms-demo-1.md#scrum-17-street-map-with-leaflet-and-openstreetmap). [SCRUM-41 results](../acceptance/clms-demo-1.md#scrum-41-website-result-expiry): with the `Date` header removed, "Current location", `INSIDE`, and the dashboard's out-of-area banner expired at most 250 ms after the fix turned five seconds old when refreshes stopped, and a stalled geofence read no longer kept `INSIDE` beside a current position outside the area. Each read carries the backend's remaining freshness, which the page counts down from when it sent the request, so local expiry never comes after the backend's. A tab the browser throttles while hidden expires when it becomes visible again. The backend never serves an expired result. | `Met` |
| SR1(c) | The warning names the child, the last update, and the interruption. It is persisted before dispatch and retried, and the watchdog falls back to an independent channel. | SCRUM-23, SCRUM-24, SCRUM-35, SCRUM-42 | [SCRUM-23 results](../acceptance/clms-demo-1.md#scrum-23-gps-loss-warnings) for the stored warning, push, retries, and one sender per delivery. [SCRUM-24 results](../acceptance/clms-demo-1.md#scrum-24-alert-notification-retry-and-recovery) for bounded retries and restart recovery. [SCRUM-35 results](../acceptance/clms-demo-1.md#scrum-35-fallback-email-and-delivery-status) for delivery status and one fallback email after the 60 s delivery timeout, also sent by the watchdog with the backend stopped. [SCRUM-42 results](../acceptance/clms-demo-1.md#scrum-42-location-in-fallback-emails-and-vietnam-time) for the last known position in the warning push and email. In a simulated rehearsal, Gmail SMTP accepted the fallback email, and the operator confirmed it reached the inbox and the website showed "Email sent". Pending: a warning through a real push service, and the fallback email with a real phone. | `Met` |
| SR1(d) | Monitoring resumes only after a report passes SR2 and is checked against the current geofence. Device silence never turns monitoring off. | SCRUM-12, SCRUM-23 | [SCRUM-12 results](../acceptance/clms-demo-1.md#scrum-12-gps-expiry-and-recovery): monitoring stayed enabled after expiry, and a fresh report restored or closed the episode. [SCRUM-23 results](../acceptance/clms-demo-1.md#scrum-23-gps-loss-warnings): replayed, stale, and future reports left the warning open. The [code inspection](#code-inspection-for-e3-and-e6) covers the monitoring setting. | `Met` |
| SR2(a) | Valid coordinates, a valid source timestamp, age within T_FRESH, and a matching approved device. Duplicate and out-of-order reports never replace newer state or refresh its age. | SCRUM-6, SCRUM-8, SCRUM-9, SCRUM-12 | [SCRUM-9 results](../acceptance/clms-demo-1.md#scrum-9-gps-ingestion) for ingress, rejection, ordering, replay, and a late report after live delivery. [Report ordering rules](../integrations/arduino-gps-webhook.md#report-ordering-and-responses). | `Met` |
| SR2(b) | Pairing and reassignment need the parent's confirmation. Conflicting associations are rejected. Reassignment invalidates the old position. | SCRUM-8, SCRUM-14, SCRUM-34 | [SCRUM-8 results](../acceptance/clms-demo-1.md#scrum-8-device-pairing) for single-use codes and conflicts. [SCRUM-34 results](../acceptance/clms-demo-1.md#scrum-34-unpair-or-replace-a-childs-device) for confirmed unpairing, the old device's rejected reports, and a replacement that ignored the old fix ([ADR 0004](../adr/0004-let-parents-unpair-a-childs-device.md)). Pending: unpairing and pairing again with the real phone. | `Met` |
| SR2(c) | Accuracy and plausibility checks. An unacceptable accuracy, a GPS jump, or uncertainty across the boundary gives `UNKNOWN`. | SCRUM-30 | [SCRUM-30 results](../acceptance/clms-demo-1.md#scrum-30-gps-jump-rejection) for GPS jump rejection. The jump check is skipped for the first report after pairing and after a gap of more than five seconds, as the [GPS jump rule](../integrations/arduino-gps-webhook.md#gps-jumps) decides. Arduino IoT Remote reports no accuracy estimate, so accuracy and boundary-uncertainty checks go to [P8](#p8-second-location-source-and-accuracy-metadata). | `Partly met` |
| SR2(d) | Two diverse checkers evaluate the same report and geofence version. Disagreement, an exception, or a timeout gives `UNKNOWN`. | SCRUM-27, SCRUM-28 | [SCRUM-27 results](../acceptance/clms-demo-1.md#scrum-27-geofence-cross-check) and [SCRUM-28 results](../acceptance/clms-demo-1.md#scrum-28-classification-and-alert-reliability). The 100 ms budget is checked after a checker returns, so a checker that never returns blocks the request instead of producing `UNKNOWN`. Both checkers are synchronous code in the same process. | `Met` |
| SR2(e) | Bounded timeouts on cloud API calls. A failed current-location query gives `UNKNOWN`. | SCRUM-31 | GPS is pushed to the webhook, and CLMS calls no cloud location API that could hang. Report loss is covered by SR1. See the [SCRUM-31 scope decision](../specs/scrum-31-service-health.md#availability-and-sr2e-scope). | `Not applicable` |
| SEC1 | Authenticate parents and authorize every child request server-side. Salted hashes, MFA, a login limit, session invalidation, no credentials in logs, and audit records of changes. | SCRUM-7, SCRUM-8, SCRUM-10 to SCRUM-12, SCRUM-21, SCRUM-25, SCRUM-26, SCRUM-32, SCRUM-34, SCRUM-38 | [SCRUM-7](../acceptance/clms-demo-1.md#scrum-7-parent-access), [SCRUM-21](../acceptance/clms-demo-1.md#scrum-21-create-a-child-profile-from-the-dashboard), [SCRUM-25](../acceptance/clms-demo-1.md#scrum-25-sign-in-and-request-rate-limits), [SCRUM-26](../acceptance/clms-demo-1.md#scrum-26-audit-records), [SCRUM-32](../acceptance/clms-demo-1.md#scrum-32-two-step-verification), [SCRUM-34](../acceptance/clms-demo-1.md#scrum-34-unpair-or-replace-a-childs-device), and [SCRUM-38](../acceptance/clms-demo-1.md#scrum-38-denied-read-audit-records-and-retention) results. Two-step verification is optional for each parent, as [SCRUM-32](../specs/scrum-32-two-step-verification.md) decided. Denied reads are audited and records are deleted after 90 days. | `Met` |
| SEC2 | TLS for location data and credentials, an authenticated location source, and the SR2 validation, freshness, and anti-replay rules. | SCRUM-6, SCRUM-8, SCRUM-9, SCRUM-12, SCRUM-30 | [SCRUM-9 results](../acceptance/clms-demo-1.md#scrum-9-gps-ingestion) for the token checked before parsing, device and Thing matching, replay, and public route isolation. GPS reaches CLMS over HTTPS through Cloudflare, but Arduino Cloud sends no signature, so the webhook URL token is the only source credential ([ingress authentication](../integrations/arduino-gps-webhook.md#ingress-authentication)). The parent website and its session cookie travel over plain HTTP on `localhost`, which goes to [P7](#p7-tls-for-the-parent-website). The temporary tunnel goes to [P4](#p4-stable-public-ingress). | `Partly met` |
| SEC3 | Rate limits at the public boundary, the latency target under the agreed attack profile, and alerts recorded before dispatch, retried, and recovered without duplicates. | SCRUM-22, SCRUM-24, SCRUM-25, SCRUM-29, SCRUM-35, SCRUM-39 | [SCRUM-25](../acceptance/clms-demo-1.md#scrum-25-sign-in-and-request-rate-limits), [SCRUM-22](../acceptance/clms-demo-1.md#scrum-22-browser-notifications-and-alert-bar), [SCRUM-24](../acceptance/clms-demo-1.md#scrum-24-alert-notification-retry-and-recovery), and [SCRUM-39](../acceptance/clms-demo-1.md#scrum-39-alerts-under-a-request-flood-during-gps-load) results. Under 300 attack requests per second alongside 100 reporting devices, every attack request was refused, legitimate p95 stayed near 20 ms, and all 390 alerts were pushed once. Distributed attacks beyond one machine go to [P6](#p6-large-scale-ddos-protection-and-an-api-gateway). | `Met` |
| PERF | Location query and geofence check in under one second (Answer 1.3.2). | SCRUM-29 | [SCRUM-29 results](../acceptance/clms-demo-1.md#scrum-29-gps-to-result-latency-under-load) with the [agreed boundaries](../specs/scrum-29-gps-latency-load.md#measurement-boundaries): GPS-to-result p95 under 20 ms for 100 devices. Arduino Cloud, Apps Script, and the tunnel are outside the boundary. | `Met` |
| AV-1 | Monitoring and alert generation available at least 99.9% of each month. | SCRUM-31 | The [SCRUM-31 health check](../acceptance/clms-demo-1.md#scrum-31-service-health) is a point-in-time check. Demo 1 has no month of operation to measure. See [P1](#p1-replicated-deployment-and-availability-measurement). | `Left to production` |
| AV-2 | Parent website available at least 99.5% of each month. | SCRUM-31 | As for AV-1. See [P1](#p1-replicated-deployment-and-availability-measurement). | `Left to production` |
| REL-1 | At least 99.9% of valid, fresh reports correctly classified. | SCRUM-10, SCRUM-11, SCRUM-28 | [SCRUM-28 results](../acceptance/clms-demo-1.md#scrum-28-classification-and-alert-reliability): 10,000 of 10,000 against an independent oracle, repeated after later tickets. | `Met` |
| REL-2 | At least 99.9% of valid out-of-area events during monitoring create an alert. | SCRUM-28 | [SCRUM-28 results](../acceptance/clms-demo-1.md#scrum-28-classification-and-alert-reliability): every event created an alert. Delivery is covered by SR1(c) and SEC3, not REL-2. | `Met` |

## Safety argument

### Hazards and requirements

CLMS is a secondary safety-critical system. Its most dangerous failure is a false sense of safety: the parent believes the child is inside the allowed area when the child is not (Answer 8.1). Answer 8 identifies two hazards, and Answers 9 and 10 rate them intolerable and break them into causes:

- **H1, loss of location reporting.** Battery depletion, device shutdown, or interrupted power stops reports. SR1 addresses it by detecting the common effect, silence.
- **H2, failed or incorrect location data.** An unavailable source, a wrong position from GPS error or a wrong association, or a stale report taken as current. SR2 addresses it by refusing to establish `INSIDE` from untrusted data, and SR1 handles any resulting silence.

Answer 12 states SR1 as claim C1 and SR2 as claim C2, each supported by three pieces of evidence.

### Claim C1: loss of reporting is detected safely

| Evidence | Demo 1 results | Criteria met | Missing |
| --- | --- | --- | --- |
| E1 Fault injection and timing | [SCRUM-12](../acceptance/clms-demo-1.md#scrum-12-gps-expiry-and-recovery) expiry at 5,000 and 5,001 ms. [SCRUM-23](../acceptance/clms-demo-1.md#scrum-23-gps-loss-warnings) warnings within one second of expiry and of activation, with replays leaving the warning open. Browser expiry in SCRUM-14 to SCRUM-17, and in [SCRUM-41](../acceptance/clms-demo-1.md#scrum-41-website-result-expiry) timed against the fix's Cloud update time. | All H1 causes appear as stopped reports, which SR1(a) says is enough. Both deadlines hold, replays do not extend them, and recovery needs a new valid report. | Timings use a controlled clock at the HTTP boundary, not a real phone through Arduino Cloud. Only the SCRUM-14 live rehearsal observed a real gap. |
| E2 Watchdog and delivery resilience | [SCRUM-23](../acceptance/clms-demo-1.md#scrum-23-gps-loss-warnings) with the backend stopped and after restart. [SCRUM-24](../acceptance/clms-demo-1.md#scrum-24-alert-notification-retry-and-recovery) retries and restart recovery. [SCRUM-35](../acceptance/clms-demo-1.md#scrum-35-fallback-email-and-delivery-status) fallback email, also from the watchdog, with one email per event. | Detection without the backend, warnings that survive restart, retries without duplicate logical warnings, the 60 s delivery timeout, and creation, push, and email recorded separately. | Demo 1 has no separate location worker and no cloud API to hang. In a simulated rehearsal, Gmail SMTP accepted the fallback email, and the operator confirmed it reached the inbox and the website showed "Email sent". A real push for a warning and the fallback email with a real phone are pending. Parent receipt and acknowledgement are not recorded. |
| E3 Safety state review | The specs for [SCRUM-12](../specs/scrum-12-gps-expiry.md) and [SCRUM-23](../specs/scrum-23-gps-loss-warnings.md) as the state specification, ESLint and TypeScript in Backend CI, and the [code inspection](#code-inspection-for-e3-and-e6). | Every SR1 clause traced to code and tests at a recorded revision. | The team's approval is the review of the SCRUM-40 pull request. The website's local expiry findings are fixed by [SCRUM-41](https://clms-ase.atlassian.net/browse/SCRUM-41). |

**Conclusion.** The status of each clause is in the SR1 rows under [Requirement status](#requirement-status). C1 holds for Demo 1 within these assumptions: the watchdog runs and shares the database, the machine clock is synchronized, and Arduino Cloud update times reflect the report. SR1 detects the consequence of a power fault but does not restore power. A persisted warning is not proof that the parent received it or acted on it.

### Claim C2: untrustworthy data cannot establish INSIDE

| Evidence | Demo 1 results | Criteria met | Missing |
| --- | --- | --- | --- |
| E4 Location validation and association | [SCRUM-9](../acceptance/clms-demo-1.md#scrum-9-gps-ingestion) validation, ordering, and replay. [SCRUM-8](../acceptance/clms-demo-1.md#scrum-8-device-pairing) pairing conflicts. [SCRUM-30](../acceptance/clms-demo-1.md#scrum-30-gps-jump-rejection) jumps. [SCRUM-34](../acceptance/clms-demo-1.md#scrum-34-unpair-or-replace-a-childs-device) replacement with an old cached fix. [SCRUM-7](../acceptance/clms-demo-1.md#scrum-7-parent-access) and [SCRUM-21](../acceptance/clms-demo-1.md#scrum-21-create-a-child-profile-from-the-dashboard) cross-parent access. | Rejected input never establishes `INSIDE` or refreshes age. Age is tested at, below, and above T_FRESH. Conflicts are rejected and replacement clears the old state. | Accuracy checks, because the provider sends no accuracy ([P8](#p8-second-location-source-and-accuracy-metadata)). Invalid current-query responses do not apply. |
| E5 Geofence and degraded operation | [SCRUM-10](../acceptance/clms-demo-1.md#scrum-10-circular-geofence-monitoring) and [SCRUM-11](../acceptance/clms-demo-1.md#scrum-11-four-point-geofence-monitoring) inside, outside, and boundary cases. [SCRUM-27](../acceptance/clms-demo-1.md#scrum-27-geofence-cross-check) disagreement, exceptions, and late answers. [SCRUM-28](../acceptance/clms-demo-1.md#scrum-28-classification-and-alert-reliability) against an independent oracle. | Both checkers use the same report and geofence. Outside cases alert, disagreement gives `UNKNOWN`, recovery needs a new valid report, and disabled monitoring never alerts. | Uncertainty overlapping the boundary needs accuracy data ([P8](#p8-second-location-source-and-accuracy-metadata)). There is no cloud API outage to inject. |
| E6 Safety argument and publication path review | This document and the [code inspection](#code-inspection-for-e3-and-e6) of every path that publishes `INSIDE`. | `INSIDE` requires monitoring on, an approved matching device, a valid fresh report, a passing jump check, the current geofence, and agreement by both checkers. Failure paths give `UNKNOWN`. | None found on the website after [SCRUM-41](https://clms-ase.atlassian.net/browse/SCRUM-41), which ties each shown result to its fix's freshness. |

**Conclusion.** The status of each clause is in the SR2 rows under [Requirement status](#requirement-status). C2 holds for detectable faults. A plausible but wrong GPS position, a forged report sent with a stolen webhook URL, and a wrong physical pairing still need operational controls. Two checkers given the same input cannot detect a wrong input.

### Limits of the argument

These requirements reduce false reassurance and support intervention. They do not guarantee the child's safety or that a parent receives and acts on every warning (Answer 11). CLMS monitors the device, not the child (Answer 4.3).

## Coverage of Answers 1–16

Measure rows carry their own status. Rows that only refer to requirement rows carry none, so each status appears once.

### Answer 1: system description

| Item | Addressed by | Status |
| --- | --- | --- |
| 1.3.1 Geofence configuration and monitoring control | Circular and four-point geofences, editing, and activation in [SCRUM-10](../specs/scrum-10-circular-geofence.md), [SCRUM-11](../specs/scrum-11-four-point-geofence.md), [SCRUM-15](../specs/scrum-15-geofence-monitoring-website.md), and [SCRUM-20](../specs/scrum-20-drag-circular-geofence.md), with their acceptance results. | `Met` |
| 1.3.2 Location retrieval and geofence checking | Arduino Cloud pushes reports to the webhook instead of CLMS polling an API ([SCRUM-9](../specs/scrum-9-gps-ingestion.md)). Each report is tied to its device and child by the pairing and carries its Cloud update time. Latency: see PERF. | `Met` |
| 1.3.3 Parent notification | The alert names the child, position, and time in the alert bar, the browser notification, and the fallback email, and opens on activation when the child is already outside ([SCRUM-16](../acceptance/clms-demo-1.md#scrum-16-out-of-area-alerts-and-demo-1-rehearsal), [SCRUM-22](../acceptance/clms-demo-1.md#scrum-22-browser-notifications-and-alert-bar), [SCRUM-42](../acceptance/clms-demo-1.md#scrum-42-location-in-fallback-emails-and-vietnam-time)). Every channel gives the time in Vietnam time in one format. Disabled monitoring creates no alert ([SCRUM-10](../acceptance/clms-demo-1.md#scrum-10-circular-geofence-monitoring)). | `Met` |
| 1.4 Validate inputs and report an unknown position | See SR1(b), SR2(a), and SR2(c). | — |
| 1.5 Geofence boundaries | Boundary points count as inside. Circles need a positive radius, and four-point geofences need a positive area without self-intersection ([Demo 1 spec](../specs/clms-demo-1.md#geofences-and-monitoring)). | `Met` |
| 1.5 Notifications | Browser push and the alert bar ([SCRUM-22](../specs/scrum-22-push-alerts.md)), one alert per outside episode, and a fallback email when the parent is not reachable by push ([SCRUM-35](../specs/scrum-35-fallback-email.md)) that carries the same position ([SCRUM-42](../specs/scrum-42-alert-location-and-vietnam-time.md)). | `Met` |
| 1.5 Timing | Latency boundaries and load agreed in [SCRUM-29](../specs/scrum-29-gps-latency-load.md#measurement-boundaries). | `Met` |
| 1.5 Location quality | T_FRESH is 5 s ([SCRUM-12](../specs/scrum-12-gps-expiry.md)). Accuracy cannot be agreed, because the provider sends none. See [P8](#p8-second-location-source-and-accuracy-metadata). | `Partly met` |
| 1.5 Configuration | At most one geofence per child ([Demo 1 spec](../specs/clms-demo-1.md#geofences-and-monitoring)). | `Met` |

### Answer 2: use cases and architecture

| Item | Addressed by | Status |
| --- | --- | --- |
| 2.1 to 2.3 Use cases, characteristics, and style | Analysis. Demo 1 keeps the modular monolith but uses SQLite instead of a relational database, cache, broker, and time-series store, receives GPS by webhook, and runs the watchdog as a second process. | `Not applicable` |

### Answer 3: dependability measures

| Item | Addressed by | Status |
| --- | --- | --- |
| 3.1 Prevent faults and clarify requirements | A spec for every ticket, Answer 1.5 settled above, server-side validation of shapes and reports, and a documented policy for invalid, duplicate, out-of-order, and expired reports ([report ordering](../integrations/arduino-gps-webhook.md#report-ordering-and-responses)). Supports SR2(a). | `Met` |
| 3.2 Detect and remove faults before release | Red-before-green tests at the HTTP boundary, browser suites, load runs (SCRUM-29, SCRUM-39), lint and typecheck in Backend CI, pull request review, the [dependency audit](../acceptance/clms-demo-1.md#scrum-37-backend-dependency-audit) from SCRUM-37 with Dependabot, and the [code inspection](#code-inspection-for-e3-and-e6). Supports SEC1 to SEC3. | `Met` |
| 3.3 Tolerate faults and recover safely | Alerts and warnings recorded before dispatch and retried with idempotent records (SEC3, SR1(c)). The [health check](../acceptance/clms-demo-1.md#scrum-31-service-health). `UNKNOWN` instead of a stale `INSIDE` (SR1(b)). [Backup and restore](../acceptance/clms-demo-1.md#scrum-36-database-backup-and-restore) rehearsed with the API and watchdog running. There are no external API calls to time out. | `Met` |
| 3.4 Protect location data and access | Authorization, rate limits, and audit records (SEC1, SEC3). Logs omit credentials and coordinates. Audit retention is 90 days ([SCRUM-38](../specs/scrum-38-audit-retention.md)). Missing: TLS for the website ([P7](#p7-tls-for-the-parent-website)), encryption at rest, and retention for other stored data ([P3](#p3-encryption-at-rest-and-retention-of-all-stored-data)). | `Partly met` |
| 3.5 Monitor and manage operationally | Test results and change records are kept in the acceptance checklist and Git. Missing: metrics, alarms, and incident procedures ([P2](#p2-service-metrics-alarms-and-incident-procedures)). | `Partly met` |
| 3.6 Verify critical behavioral rules | Automated checks that disabled monitoring never alerts, activation checks at once, alerts go only to the owner, and missing or stale data gives `UNKNOWN` (SCRUM-10, SCRUM-12, SCRUM-28). Missing: service-level objectives reviewed against production monitoring ([P1](#p1-replicated-deployment-and-availability-measurement), [P2](#p2-service-metrics-alarms-and-incident-procedures)). | `Partly met` |

### Answer 4: failures

| Item | Addressed by | Status |
| --- | --- | --- |
| 4.1 Child's device failure | SR1 detects silence and warns the parent. | `Met` |
| 4.1 Server or host failure | State survives a restart, deliveries resume ([SCRUM-24](../acceptance/clms-demo-1.md#scrum-24-alert-notification-retry-and-recovery)), and the watchdog sends warnings while the backend is stopped. Missing: a second instance ([P1](#p1-replicated-deployment-and-availability-measurement)). | `Partly met` |
| 4.1 Storage failure | Manual [backup and restore](../acceptance/clms-demo-1.md#scrum-36-database-backup-and-restore). Missing: replicated storage and automated off-site backups ([P1](#p1-replicated-deployment-and-availability-measurement)). | `Partly met` |
| 4.1 Network failure | A lost path to CLMS appears as silence (SR1), and failed pushes and emails are retried (SR1(c)). Missing: redundant networks and ingress ([P1](#p1-replicated-deployment-and-availability-measurement), [P4](#p4-stable-public-ingress)). | `Partly met` |
| 4.2 Geofence-checking logic error | Geodesic checks on both shapes, diverse checkers, and an independent oracle. See SR2(d) and REL-1. | — |
| 4.2 Monitoring-state inconsistency | No cache. The monitoring setting and result live in SQLite and change in one transaction. Activation checks at once ([SCRUM-10](../acceptance/clms-demo-1.md#scrum-10-circular-geofence-monitoring)). | `Met` |
| 4.2 Overload and latency failure | See PERF and SEC3. | — |
| 4.2 Integration failure | A changed payload fails validation and the position expires to `UNKNOWN` (SR2(a), SR1). A failing push provider is retried and backed by email (SR1(c)). No outbound cloud API exists to hang. | `Met` |
| 4.2 Authorization defect | See SEC1. | — |
| 4.3 Parent configuration error | Shape validation, the saved area drawn on the street map, and a visible monitoring state ([SCRUM-15](../acceptance/clms-demo-1.md#scrum-15-geofence-and-monitoring-controls), [SCRUM-17](../acceptance/clms-demo-1.md#scrum-17-street-map-with-leaflet-and-openstreetmap)). A valid but unintended area cannot be detected. | `Met` |
| 4.3 Incorrect device–child association | See SR2(b). | — |
| 4.3 Child or user action on the device | Appears as silence. See SR1. | — |
| 4.3 Administrator or deployment error | Start-up refuses invalid configuration for rate limits, the MFA key, and email (SCRUM-25, SCRUM-32, SCRUM-35). Backend CI and the dependency audit gate merges. A clock that makes valid reports look old gives `UNKNOWN` and a warning, not `INSIDE`. Missing: release rollback and incident procedures ([P2](#p2-service-metrics-alarms-and-incident-procedures)). | `Partly met` |
| 4.3 Alert not acted upon | Outside CLMS. The email fallback reduces the chance of a missed push. See [Limits of the argument](#limits-of-the-argument). | `Not applicable` |

### Answer 5: redundancy and diversity

| Item | Addressed by | Status |
| --- | --- | --- |
| 5.1 Definitions | Analysis. | `Not applicable` |
| 5.2 Single application deployment | One instance. See [P1](#p1-replicated-deployment-and-availability-measurement). | `Left to production` |
| 5.2 Data and messaging layer | SQLite with manual backups (SCRUM-36), and no broker or cache. Replication goes to [P1](#p1-replicated-deployment-and-availability-measurement). | `Left to production` |
| 5.2 Alert delivery | Alerts and warnings stored before dispatch and retried ([SCRUM-24](../acceptance/clms-demo-1.md#scrum-24-alert-notification-retry-and-recovery)). | `Met` |
| 5.3 Identical instances share faults | Diverse verification by the secondary checker and an independent oracle (SR2(d), REL-1). The watchdog is a separate process but on the same host ([P5](#p5-off-host-independent-watchdog)). | `Partly met` |
| 5.3 Single location source | Device silence is reported to the parent (SR1). A second path or positioning source goes to [P8](#p8-second-location-source-and-accuracy-metadata). | `Partly met` |
| 5.3 Single notification channel | Fallback email through SMTP, a different provider from browser push ([SCRUM-35](../acceptance/clms-demo-1.md#scrum-35-fallback-email-and-delivery-status)). | `Met` |
| 5.3 Infrastructure independence | One laptop. See [P1](#p1-replicated-deployment-and-availability-measurement). | `Left to production` |

### Answer 6: availability and reliability requirements

See AV-1, AV-2, REL-1, and REL-2 under [Requirement status](#requirement-status).

### Answer 7: fault-tolerant architecture

| Item | Addressed by | Status |
| --- | --- | --- |
| 7.1 Redundant deployment | Monitoring resumes from saved state after a restart, but there is one instance. See [P1](#p1-replicated-deployment-and-availability-measurement). | `Left to production` |
| 7.2 Self-monitoring | See SR2(d). | — |
| 7.3 Independent protection | The watchdog checks freshness, sends warnings by push and email, and reports a heartbeat to the health route ([SCRUM-23](../specs/scrum-23-gps-loss-warnings.md)). Missing: hosting outside the main system ([P5](#p5-off-host-independent-watchdog)). | `Partly met` |
| 7.4 Replicated storage and durable alerts | Durable alerts, no duplicate records, and a fallback provider (SEC3, SR1(c)). Missing: replicated storage ([P1](#p1-replicated-deployment-and-availability-measurement)). | `Partly met` |
| 7.5 Degraded operation and recovery | Missing data gives `UNKNOWN`. After a restart or a [restore](../specs/scrum-36-database-backup-restore.md#after-a-restore), CLMS uses current settings and waits for a fresh report (SR1(d)). | `Met` |

### Answers 8 to 10: hazards, risk, and fault trees

| Item | Addressed by | Status |
| --- | --- | --- |
| 8 Hazards, accidents, and damage | Analysis used in [Hazards and requirements](#hazards-and-requirements). | `Not applicable` |
| 9 Risk classification | Analysis. Rates H1 and H2 intolerable, which motivates SR1 and SR2. | `Not applicable` |
| 10 Fault trees | Analysis. Its branches map to SR1 and SR2 in Answer 11.4. | `Not applicable` |

### Answers 11 and 12: safety requirements and evidence

See the SR1 and SR2 rows under [Requirement status](#requirement-status), and the [Safety argument](#safety-argument) for claims C1 and C2 and evidence E1 to E6.

### Answer 13: confidentiality, integrity, and availability

| Item | Addressed by | Status |
| --- | --- | --- |
| 13.1 Definitions | Analysis. | `Not applicable` |
| 13.2 Confidentiality violation | See SEC1. | — |
| 13.3 Integrity violation | See SEC1 and SEC2. | — |
| 13.4 Availability violation | See SEC3. | — |

### Answer 14: assets, vulnerabilities, attacks, threats, and controls

| Item | Addressed by | Status |
| --- | --- | --- |
| 14.1 to 14.4 Assets, vulnerabilities, attacks, and threats | Analysis that leads to controls C1 to C3 and requirements SEC1 to SEC3. | `Not applicable` |
| 14.5 C1 Strong authentication | Salted hashes, optional two-step verification, sign-in limits, and revocable sessions (SEC1). | `Met` |
| 14.5 C2 Access control and data integrity | Server-side authorization and least privilege (SEC1), plus device identity, freshness, and anti-replay (SR2(a)). Missing: TLS for the website ([P7](#p7-tls-for-the-parent-website)). | `Partly met` |
| 14.5 C3 API protection and resilience | Rate limits, durable alerts, health monitoring, and tested backups (SEC3, SCRUM-31, SCRUM-36). Missing: a gateway with DDoS protection ([P6](#p6-large-scale-ddos-protection-and-an-api-gateway)) and redundant instances ([P1](#p1-replicated-deployment-and-availability-measurement)). | `Partly met` |

### Answer 15: asset and threat analysis

| Item | Addressed by | Status |
| --- | --- | --- |
| 15.1 Asset analysis | Analysis. | `Not applicable` |
| 15.2 T1 Unauthorized disclosure | The listed controls are in place (SEC1). | `Met` |
| 15.2 T2 Manipulation of location or configuration | Source authentication, association checks, validation, audit records, and `UNKNOWN` on untrusted data (SEC1, SEC2, SR2). Plausible spoofing stays undetectable, as Answer 15.2 expects. Missing: accuracy checks ([P8](#p8-second-location-source-and-accuracy-metadata)). | `Partly met` |
| 15.2 T3 Service disruption | Rate limits, alerts recorded before dispatch, recovery after restart, and `UNKNOWN` warnings (SEC3). Missing: large-scale DDoS protection and replication ([P6](#p6-large-scale-ddos-protection-and-an-api-gateway), [P1](#p1-replicated-deployment-and-availability-measurement)). | `Partly met` |
| 15.3 Priorities | Cross-parent access, data integrity, and alert preservation were done first. Infrastructure redundancy is in the [production scope](#production-scope). | — |

### Answer 16: security requirements

See SEC1, SEC2, and SEC3 under [Requirement status](#requirement-status).

## Production scope

Answer 15.3 lets the prototype leave infrastructure redundancy to a proposed production architecture. Each item below gives its source Answers, the reason Demo 1 leaves it out, and what Demo 1 does instead.

### P1 Replicated deployment and availability measurement

- **Source:** Answers 4.1, 5.2, 5.3, 7.1, 7.4, 15.3, and AV-1 and AV-2.
- **Needed:** at least two instances on separate hosts or zones behind a redundant load balancer, replicated storage with controlled failover, automated off-site backups, and monthly availability measured against AV-1 and AV-2.
- **Why left out:** Demo 1 runs one instance on a laptop for a recorded demo, so it has no month of operation to measure and no second host. SQLite is a single file.
- **Demo 1 instead:** the [health check](../specs/scrum-31-service-health.md), durable state that survives restarts, and manual [backup and restore](../specs/scrum-36-database-backup-restore.md).

### P2 Service metrics, alarms, and incident procedures

- **Source:** Answers 3.5, 3.6, and 4.3.
- **Needed:** metrics for availability, report age, check latency, delivery backlog, and delivery failures, with alarms, service-level objectives, and documented incident, rollback, and recovery procedures.
- **Why left out:** Demo 1 runs only during rehearsals with the team watching it.
- **Demo 1 instead:** the health route with the watchdog heartbeat, delivery status on the website ([SCRUM-35](../specs/scrum-35-fallback-email.md)), the operator audit log, and load runs on demand.

### P3 Encryption at rest and retention of all stored data

- **Source:** Answer 3.4.
- **Needed:** encryption of the database and its backups, keys managed outside the host, and a retention and deletion policy for every stored record.
- **Why left out:** the SQLite file and backups stay on the team's laptop, and only fictitious parents use them.
- **Demo 1 instead:** authenticator secrets are encrypted with a key from the environment ([SCRUM-32](../specs/scrum-32-two-step-verification.md)). CLMS keeps only the latest position, not a location history. Audit records are deleted after 90 days ([SCRUM-38](../specs/scrum-38-audit-retention.md)).

### P4 Stable public ingress

- **Source:** Answers 13.4 and 15.2 T3, and SEC2.
- **Needed:** a fixed public hostname with managed TLS, ideally a provider that signs webhook requests, in place of the temporary Quick Tunnel and the Apps Script relay.
- **Why left out:** a Quick Tunnel needs no account or domain, and its address changes on every start, which is acceptable for a rehearsal.
- **Demo 1 instead:** HTTPS through Cloudflare, a 32-byte URL token, and Caddy that forwards only the webhook path ([runbook](../integrations/arduino-gps-webhook.md#run-the-live-demo-receiver-on-windows)).

### P5 Off-host independent watchdog

- **Source:** Answers 5.3 and 7.3.
- **Needed:** a watchdog hosted outside the main system with its own view of report freshness and its own warning channel, so that a failed host or database cannot silence it.
- **Why left out:** an off-host watchdog needs a second machine and its own storage. [ADR 0003](../adr/0003-run-the-gps-watchdog-as-a-separate-process.md) records the trade-off.
- **Demo 1 instead:** a separate watchdog process that shares SQLite, sends and retries warnings, and sends the fallback email itself.

### P6 Large-scale DDoS protection and an API gateway

- **Source:** Answers 14.5 C3 and 15.2 T3, and SEC3.
- **Needed:** an API gateway or provider-level protection that absorbs distributed floods before they reach CLMS.
- **Why left out:** Answer 15.2 notes that application rate limits cannot guarantee availability under a large attack, and that this protection requires hosting support and cost.
- **Demo 1 instead:** application rate limits ([SCRUM-25](../specs/scrum-25-rate-limits.md)), verified under a one-machine attack load ([SCRUM-39](../specs/scrum-39-abuse-load.md)).

### P7 TLS for the parent website

- **Source:** Answer 3.4 and SEC2.
- **Needed:** HTTPS for the website and parent API, with secure cookies and HSTS.
- **Why left out:** the website and API run on `localhost` on the demo laptop, so parent traffic never leaves the machine.
- **Demo 1 instead:** a same-origin `localhost` session ([ADR 0001](../adr/0001-use-sqlite-backed-parent-sessions.md)). Only the GPS webhook is exposed, over HTTPS.

### P8 Second location source and accuracy metadata

- **Source:** Answers 1.5, 5.3, and 15.2 T2, and SR2(c).
- **Needed:** a location provider that reports accuracy, so CLMS can reject inaccurate fixes and treat uncertainty across the boundary as `UNKNOWN`, plus a second reporting path or positioning source.
- **Why left out:** Arduino IoT Remote is the course's prescribed provider, and it reports no accuracy estimate.
- **Demo 1 instead:** GPS jump rejection by implied speed ([SCRUM-30](../specs/scrum-30-gps-jumps.md)), and silence reported as SR1 requires.

## Code inspection for E3 and E6

The inspection read the backend at `main` `4815985` and CLMS-FE at `e30824b` without running the suites. It checked each path against the invariants of E3 and E6. Earlier results in the [acceptance checklist](../acceptance/clms-demo-1.md) observe the same behavior through tests.

| Path | Invariant | Result |
| --- | --- | --- |
| GPS report to `INSIDE` | The device is configured for the webhook token and paired with a matching Thing. The report is fresh, passes the jump check, is classified against the geofence read in the same transaction, and both checkers agree. | Holds, with the jump-check gap noted under SR2(c). |
| Turning monitoring on | Only a fresh position that is not marked as a jump can produce `INSIDE` or `OUTSIDE`. Otherwise the result is `UNKNOWN`. | Holds |
| Saving a geofence during monitoring | A changed shape is evaluated again in the save transaction. An identical shape keeps its result. | Holds |
| Checker cross-check | Disagreement, an exception, a non-boolean answer, or an answer over 100 ms gives `UNKNOWN`. | Holds. A checker that never returns cannot be interrupted, as noted under SR2(d). |
| Restart and stored results | Nothing is cached in memory. Every read of the location, the geofence snapshot, or the open alerts derives `UNKNOWN` once the position is more than five seconds old. Alerts are listed only while the derived result is `OUTSIDE`. | Holds |
| Freshness and ordering | Age comes from the Cloud update time. Future and old reports are rejected, seen event IDs and equal or older times are ignored, and writes are serialized by an immediate transaction. | Holds. Age is judged on arrival, so a report almost five seconds old can end a warning and the watchdog opens a new one a moment later. The parent still sees `UNKNOWN`. |
| Watchdog | A separate process sweeps every 250 ms, opens one warning per interruption, records its heartbeat in the same transaction, and runs its own push and email workers. | Holds |
| Recording before sending | Alert notifications, warning deliveries, and fallback emails are written in the triggering transaction or before they are claimed, and the workers send only committed rows. | Holds |
| Monitoring setting | Only the parent turning monitoring off clears it. The watchdog, expiry, jumps, and unpairing never change it. | Holds |
| Unpairing and replacement | Removing the pairing deletes the stored position and event IDs in the same transaction, sets `UNKNOWN`, and later reports from the old device answer `403`. | Holds |
| Website local expiry | An open page expires current status on its own, even when the backend is unreachable. | Findings F1 to F3 below, fixed by SCRUM-41. Holds at the SCRUM-41 revision. |

- **F1, late local expiry. Fixed by SCRUM-41.** At `e30824b` the website measured the position's age from the HTTP `Date` header, which has one-second resolution, so it could underestimate the age by up to 999 ms. After refreshes stopped, "Current location" and a current result could stay about one second past T_FRESH. Without a `Date` header the age counted as zero.
- **F2, a result not tied to its position. Fixed by SCRUM-41.** At `e30824b` the geofence snapshot carried no position time. The page demoted `INSIDE` only when the location feed expired or a geofence read failed, and a stalled read failed only after the 10 s request timeout. While `GET /geofence` stalled and `GET /location` stayed fresh, the page could show "Inside allowed area" beside a current position outside the area for about 12 s.
- **F3, a late out-of-area banner. Fixed by SCRUM-41.** Found while planning SCRUM-41. At `e30824b` the alert bar on other pages kept each read of the open alerts for 5 s after the read, not after the fix, so an `OUTSIDE` banner could stay about 10 s after its fix.

The user approved one ticket for F1 and F2, [SCRUM-41](https://clms-ase.atlassian.net/browse/SCRUM-41), which also took F3. SCRUM-40 changes no code. SCRUM-41 fixes all three: the location, the geofence snapshot, and each open alert report how long they stay current, and the website counts that down from when it sent the request instead of reading the `Date` header. Its [browser results](../acceptance/clms-demo-1.md#scrum-41-website-result-expiry) time each case against the fix's Cloud update time.
