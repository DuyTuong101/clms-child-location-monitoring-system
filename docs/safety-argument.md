# Safety argument

How CLMS meets the safety, security, and dependability requirements of the group's requirements document, and what the prototype leaves to a production system.

CLMS is a secondary safety-critical system. Its most dangerous failure is a false sense of safety: the parent believes that the child is inside the allowed area when the child is not. The rule that follows from this is simple: **CLMS shows `UNKNOWN` whenever it cannot confirm where the child is.**

## Requirement status

| Status | Meaning |
| --- | --- |
| Met | Verified on the prototype. |
| Partly met | One part is verified. The row names the part that is out of scope. |
| Out of scope | Left to a production system by decision. |
| Not applicable | The situation cannot occur in this design. |

The evidence column names test files in `backend/test/` and browser suites in `frontend/tests/`. The [test report](test-report.md) gives the results.

### Safety

A position is current for T_FRESH = 5 s. A warning must follow within T_WARN = 1 s.

| Code | Requirement | How CLMS meets it | Evidence | Status |
| --- | --- | --- | --- | --- |
| SR1(a) | An independent watchdog detects missing reports | A separate process checks every monitored child four times a second. Every cause of silence gets the same response. | `gps-loss-warnings` | Met |
| SR1(b) | Remove the current result in time and label the old position | The API derives `UNKNOWN` from the position's age on every read. An open page also counts down by itself, so it does not depend on the API. | `arduino-location`, `smoke-local-expiry` | Met |
| SR1(c) | Store the warning before sending it, retry it, and use a second channel | The warning and its notifications are stored in one transaction and retried for an hour. An email follows when no notification was sent within 60 s. | `gps-loss-warnings`, `fallback-email` | Met |
| SR1(d) | Resume only after a valid new report | A repeated, old, or future report does not end the warning. Silence never turns monitoring off. | `gps-loss-warnings` | Met |
| SR2(a) | Accept only valid, fresh reports from the approved device | CLMS checks the token, fields, device, Thing, age, and order of each report, and ignores repeated events. | `arduino-location` | Met |
| SR2(b) | The parent confirms pairing and reassignment | A pairing needs a single-use code. Unpairing needs the parent's confirmation and deletes the old position. | `child-pairing`, `device-unpairing` | Met |
| SR2(c) | Check accuracy and plausibility | A GPS jump gives `UNKNOWN`. Arduino IoT Remote sends no accuracy value, so an accuracy check is out of scope ([P8](#production-scope)). | `gps-jumps` | Partly met |
| SR2(d) | Two diverse checkers must agree | Disagreement, an error, or an answer after more than 100 ms gives `UNKNOWN`. The time is measured when a checker returns, so a checker that never returned would block the API. | `geofence`, `reliability/` | Met |
| SR2(e) | Time limits on cloud API calls | Arduino Cloud sends the reports. CLMS makes no call for a position that could hang. | [Design decision](design-decisions.md#arduino-cloud-pushes-gps-to-clms) | Not applicable |

### Security

| Code | Requirement | How CLMS meets it | Evidence | Status |
| --- | --- | --- | --- | --- |
| SEC1 | Authenticate parents and authorize every request | Salted password hashes, optional two-step verification, sign-in limits, revocable sessions, an ownership check on every child route, and audit records | `parent-access`, `children`, `two-step-verification`, `rate-limits`, `audit-records` | Met |
| SEC2 | Encrypt transport and authenticate the location source | GPS arrives over HTTPS through a temporary tunnel ([P4](#production-scope)), with a secret token, and repeated reports have no effect. The website runs on `localhost` without HTTPS ([P7](#production-scope)). | `arduino-location` | Partly met |
| SEC3 | Limit requests and keep alerts under attack | Limits per account, parent, client, and device. Alerts are stored before they are sent and are not duplicated. Every alert was delivered once under 300 abusive requests per second. | `rate-limits`, `push-notifications`, `abuse-load` | Met |

### Performance, availability, and reliability

| Code | Requirement | Result | Status |
| --- | --- | --- | --- |
| PERF | Check a location in under 1 s | 22 ms at the 95th percentile with 100 devices, measured from sending the report to the stored result | Met |
| REL-1 | Classify at least 99.9% of valid, fresh reports correctly | 100% of 10,000 | Met |
| REL-2 | Create an alert for at least 99.9% of valid out-of-area events | 100% | Met |
| AV-1 | Monitoring available 99.9% of each month | The prototype has no month of operation to measure ([P1](#production-scope)). | Out of scope |
| AV-2 | Website available 99.5% of each month | As for AV-1 | Out of scope |

## Argument

The hazard analysis in that document (Answers 8 to 10) identifies two hazards. Each leads to one claim.

### Claim 1: the loss of reports is detected safely

**Hazard H1:** the phone's battery dies, the phone is switched off, or its connection breaks, and the parent keeps seeing an old position as current.

All these causes have one visible effect: silence. CLMS therefore watches for silence instead of its causes.

| Evidence | What it shows |
| --- | --- |
| E1 Fault injection and timing | A position is current at exactly 5,000 ms and `UNKNOWN` at 5,001 ms. A warning opens within one second. Repeated reports do not extend the deadline. |
| E2 Watchdog and delivery | The watchdog warns while the API is stopped. Unsent warnings survive a restart. A push failure leads to exactly one email. |
| E3 Review of the states | Every path that ends or keeps a result was traced in the code. `smoke-local-expiry` checks that the website itself ends an old result, even without an answer from the API. |

The claim assumes that the watchdog runs, that the database is available, and that the computer's clock is correct. A stored warning does not prove that the parent read it.

### Claim 2: untrusted data never leads to INSIDE

**Hazard H2:** a wrong, old, or wrongly assigned position makes CLMS report that the child is inside.

While monitoring is on, `INSIDE` requires all of the following: the device is approved and paired, the report is valid, fresh, and newer than the last one, it is not a GPS jump, and both checkers agree on the current area. Everything else gives `UNKNOWN` or leaves the last result to expire.

| Evidence | What it shows |
| --- | --- |
| E4 Validation and association | Invalid, old, future, repeated, and unpaired reports never create a result. After a phone is replaced, its old position is gone. |
| E5 Area checks | Inside, outside, and boundary cases of both shapes match an independently written reference over 10,000 reports. Injected disagreement, errors, and late answers give `UNKNOWN`. |
| E6 Review of the publication paths | Every path that can publish `INSIDE` was inspected against the conditions above. |

The claim covers detectable faults. CLMS cannot detect a plausible but wrong GPS position, a report forged with a stolen token, or a phone paired with the wrong child. Two checkers that receive the same wrong position agree on it.

### Limits

CLMS observes the phone, not the child. It reduces false reassurance and helps a parent to react. It does not guarantee the child's safety.

## Coverage of the group document

| Answer | Topic | Where CLMS addresses it |
| --- | --- | --- |
| 1 | System functions and constraints | [Requirements](requirements.md), FR1 to FR21. Location accuracy is out of scope ([P8](#production-scope)). |
| 2 | Use cases and architecture | [Architecture](architecture.md). The prototype keeps the modular monolith and uses SQLite instead of a server database, cache, and message broker. |
| 3 | Dependability measures | Prevention: validation of every input. Removal: automated tests, static checks, and dependency audits. Tolerance: the watchdog, two checkers, stored alerts, and backups. Out of scope: operational metrics ([P2](#production-scope)) and encryption at rest ([P3](#production-scope)). |
| 4 | Failures | Phone and network failures appear as silence (SR1). Software faults are covered by SR2(d) and the tests. State survives a restart. A lost computer needs a second instance ([P1](#production-scope)). |
| 5 | Redundancy and diversity | Two diverse checkers, a second process, and a second notification channel. Redundant servers are out of scope ([P1](#production-scope)). |
| 6 | Availability and reliability targets | AV-1, AV-2, REL-1, and REL-2 above |
| 7 | Fault-tolerant architecture | Self-checking (SR2(d)), independent protection (SR1(a)), durable alerts (SR1(c)), and safe recovery (SR1(d)). A replicated deployment ([P1](#production-scope)) and a watchdog on another host ([P5](#production-scope)) are out of scope. |
| 8 to 10 | Hazards, risks, and fault trees | The analysis behind H1 and H2 |
| 11, 12 | Safety requirements and evidence | SR1, SR2, and evidence E1 to E6 above |
| 13 to 15 | Security analysis | The analysis behind SEC1 to SEC3. Protection from distributed attacks is out of scope ([P6](#production-scope)). |
| 16 | Security requirements | SEC1 to SEC3 above |

## Production scope

Answer 15.3 of the requirements document lets the prototype leave infrastructure redundancy to a production system. These items are out of scope by decision.

| Item | A production system needs | Why the prototype leaves it out | What the prototype does instead |
| --- | --- | --- | --- |
| P1 Replication and availability | Two or more instances on separate hosts, replicated storage, automatic off-site backups, and monthly availability figures | It runs on one computer and only for demonstrations. | Health check, state that survives a restart, and backup and restore commands |
| P2 Operational monitoring | Metrics, alarms, service objectives, and incident procedures | The team watches it while it runs. | Health check, delivery status, audit records, and load tests |
| P3 Encryption and retention of stored data | An encrypted database and backups, managed keys, and a retention rule for every record | The database holds only fictitious accounts on the team's computer. | Encrypted authenticator secrets, no position history in the database, and a command that deletes audit records older than 90 days |
| P4 Stable public address | A fixed host name, and a source that signs its requests | A temporary tunnel is enough for a demonstration. | HTTPS through the tunnel, a secret token, and a proxy that exposes only the webhook |
| P5 Watchdog on another host | A watchdog with its own host, storage, and warning channel | It needs a second machine. | A separate process that sends warnings itself |
| P6 Protection from large attacks | An API gateway with protection from distributed attacks | It needs a hosting provider. | Request limits, tested with attacks from one machine |
| P7 HTTPS for the website | HTTPS with secure headers | The website and the API stay on `localhost`. | A same-origin session. Only the webhook is public. |
| P8 Accuracy and a second location source | A provider that reports accuracy, and a second source of positions | The course prescribes Arduino IoT Remote, which reports no accuracy. | Rejection of GPS jumps, and a warning on silence |
