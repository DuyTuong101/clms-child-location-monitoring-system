# SCRUM-39 alerts under a request flood during GPS load

**Status** `implemented`

## Problem Statement

SEC3 in Answer 16 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) requires two things. An abusive client must not consume all monitoring resources. Within the agreed legitimate load and attack test profile, authorized monitoring must keep the one-second query-and-check latency. Threat T3 in Answer 15 adds that alerts must still be recorded and delivered. [SCRUM-25](scrum-25-rate-limits.md) verified each rate limit on its own. [SCRUM-29](scrum-29-gps-latency-load.md) measured latency under legitimate load with no push keys configured. [SCRUM-24](scrum-24-notification-retry.md) verified delivery with a stub sender. No run combines an attack, the legitimate load, and real push sending, so nobody has shown that out-of-area alerts survive a flood.

## Solution

One command runs the SCRUM-29 legitimate load against a compiled backend with every rate limit at its default. At the same time it runs three attack streams: sign-in guessing, webhook spam with the valid token and an unpaired device ID, and webhook spam with a wrong token. Each parent has a **push subscription** that points at a local HTTPS push service started by the command, so the backend's delivery worker really sends every **alert notification**. The command passes when three conditions hold:

- Every abusive request is refused.
- Legitimate reports and parent reads keep the SCRUM-29 budget with no errors.
- Every out-of-area crossing produces one **alert notification** with one `SENT` **notification delivery**, and the push service receives it within the **alert-to-push latency** budget.

## User Stories

1. As a parent, I want my child's out-of-area alert pushed to me while an attacker floods CLMS so that an attack cannot hide an exit.
2. As a parent, I want each exit pushed once so that the flood does not lose or duplicate notifications.
3. As a parent, I want my child's reports checked in under a second during an attack so that the result I see is current.
4. As a parent, I want my website polling to stay fast during an attack so that the map and status keep up.
5. As a parent, I want password guessing against my account refused so that the attack cannot become an account takeover.
6. As a parent, I want my existing session to keep working while sign-in is blocked for my account so that guessing against my email does not sign me out.
7. As a parent, I want webhook spam under an unknown device ID refused without affecting my child's device so that a leaked token does not stop my child's reports.
8. As an operator, I want requests with a wrong webhook token answered `404` without any work so that the public URL cannot be used to exhaust the backend.
9. As an operator, I want the run to use every rate limit at its default so that the evidence covers the configuration Demo 1 actually runs.
10. As the tester, I want one command that runs setup, attack, load, and verification so that anyone can repeat it and compare runs.
11. As the tester, I want the run isolated in its own temporary database, port, and push service so that it touches no demo data, no other backend, and no real push service.
12. As the tester, I want TLS verification kept on between the backend and the local push service so that the run sends pushes the way production does.
13. As the tester, I want the attack rate, device count, warm-up, duration, and port as command options so that I can probe other profiles without code changes.
14. As the tester, I want each attack stream's responses counted by status so that I can see which limit refused it.
15. As the tester, I want alert-to-push latency reported with percentiles so that "pushed on time" is a number.
16. As the tester, I want lost, duplicated, unsent, and late alerts counted as errors so that a run that drops one alert fails.
17. As the tester, I want the command to exit with a failure code when any target is missed so that a failing run is obvious.
18. As the SCRUM-29 tester, I want `npm run load:gps-latency` to behave exactly as before so that its recorded results stay comparable.
19. As the reviewer, I want the attack profile, thresholds, and observed numbers in the acceptance checklist and the SEC3 row so that the requirement's evidence is traceable.

## Implementation Decisions

### Legitimate load

The legitimate load is the [SCRUM-29 load](scrum-29-gps-latency-load.md#load) unchanged: 100 devices, each with its own parent, one report per second each, both geofence shapes, an inside and outside cycle of 10 reports, and each parent polling location and geofence every 2 s. It runs open-loop with a 10 s warm-up and a 60 s measured period. **GPS-to-result latency**, parent read latency, the final read check, and error counting keep their SCRUM-29 definitions.

### Attack streams

Three streams run open-loop from the start of the warm-up to the end of the measured period, each at 100 requests per second by default, with sends spread evenly across each second. Together they send 1.5 times the legitimate request rate.

| Stream | Request | Expected answers |
| --- | --- | --- |
| Sign-in guessing | `POST /auth/login` with a wrong password. Emails rotate through the 100 load parents and an equal number of unregistered addresses. | `401`, then `429` once the anonymous request limit or a sign-in failure limit is reached |
| Webhook spam, valid token | A well-formed GPS report under the valid token from a device ID that is not paired or listed | `403`, then `429` once the device's webhook limit is reached |
| Webhook spam, wrong token | The same report under a random wrong token | `404` |

- Any other answer, a network failure, or a timeout on an attack request is an **abuse error**. So is a `2xx` answer.
- The sign-in guessing and valid-token streams must each receive at least one `429`, which shows that a rate limit, not only validation, refused them.
- Guessing against the load parents' emails blocks sign-in for those accounts. Their sessions were created during setup and stay valid. Every client shares the loopback address, so sign-in guessing also uses up the shared anonymous and client buckets, as [SCRUM-25](scrum-25-rate-limits.md#client-identity-on-localhost) describes. Legitimate traffic during the run is all signed-in reads and webhook reports, so it is tracked under other keys.
- The attack streams run in the same process as the legitimate load.

### Default limits through a restart

- Setup registers and signs in 200 times from loopback, which exceeds the default anonymous limit of 60 per minute. The command runs setup on a backend with `CLMS_RATE_LIMIT_ANONYMOUS_REQUESTS` raised as SCRUM-29 does. It then stops that backend and starts a new one on the same database file with no `CLMS_RATE_LIMIT_*` variable set, so every limit has its default.
- Parent sessions live in SQLite, so the cookies from setup stay valid after the restart. Rate-limit counters live in memory, so the measured backend starts with empty counters.
- The command prints the effective value of every rate-limit variable for the measured backend.

### Local push service

- Before setup, the command creates a temporary self-signed certificate for `127.0.0.1`. It uses an elliptic-curve P-256 key and an IP subject alternative name. The command starts an HTTPS push service on an ephemeral loopback port with this certificate. The backend trusts the certificate through `NODE_EXTRA_CA_CERTS`, so TLS verification stays on. Node.js has no certificate generator, so the load code builds the certificate itself instead of adding a dependency. The 16-byte random serial number has its first byte forced into `0x01`–`0x7f`, so it is always positive and has the minimal DER encoding OpenSSL requires. A first byte of `0x00` would make OpenSSL reject the certificate with an illegal padding error.
- The command generates fresh Web Push keys for the backend under test. Push keys stay set on both backends.
- `PUT /notifications/subscriptions` accepts only the public push services' hosts. So, after each parent registers, setup writes one **push subscription** for that parent directly into the database under test, with its own endpoint path on the local push service and fresh browser keys. Setup already writes the **child profile** and pairing code this way.
- The push service answers `201` to every `POST` on a known endpoint path. It records the time of receipt, the endpoint, and the `Topic` header, which carries the alert ID without hyphens. It does not decrypt payloads. A request on an unknown path answers `404` and counts as an error.
- No request leaves the machine.

### Alert verification

- An **out-of-area crossing** is an accepted report at the outside position whose predecessor among that device's accepted reports, ordered by Cloud update time, was inside or absent. The load generator counts the expected crossings for each device from the reports that received `204`.
- After the load stops, the command waits until every **notification delivery** has left `PENDING`, or for at most 10 s. It then reads the database under test. For each device:
  - The number of **alert notifications** equals the expected crossings.
  - Each **alert notification**'s reported time equals the Cloud update time of a crossing report.
  - Each **alert notification** has exactly one **notification delivery**, and its status is `SENT`.
  - The push service received each alert's topic exactly once, on that parent's endpoint.
- A missing, extra, unsent, or duplicated alert, or a push on the wrong endpoint, is an **alert error**.
- **Alert-to-push latency** starts when the load generator sends the report that opened the alert and ends when the push service receives that alert's push. The run reports it with sample count, p50, p95, p99, and maximum for alerts whose opening report was scheduled in the measured period.

### Pass thresholds

The run passes when all of the following hold:

- GPS-to-result p95 is under 1,000 ms.
- Parent read p95 is under 1,000 ms.
- At least one alert was pushed, and alert-to-push p95 is under 1,000 ms.
- The legitimate load has no errors, as SCRUM-29 counts them.
- There are no abuse errors.
- Both rate-limited attack streams received `429`. The load module also accepts an attack rate of zero, which runs no attack streams and skips this condition. Only the tests use it; the command requires a positive rate.
- There are no alert errors.

### Command

- `npm run load:abuse` runs the compiled command after `npm run build`, from `backend/`. Options: `--devices` (100), `--warmup` (10 s), `--duration` (60 s), `--attack-rate` per stream (100 requests per second), and `--port` (3116).
- The command stops before starting a backend when the port is in use. It creates a temporary directory, the certificate, the push service, the webhook token, the push keys, and the device list. It then starts the setup backend, sets up, restarts with default limits, warms up and measures under attack, drains deliveries, and verifies. It stops the backend and the push service and removes the directory, including after a failure.
- It prints the load, the attack profile, the rate-limit values, Node.js version, platform, and CPU model. It then prints GPS-to-result, parent read, and alert-to-push latency, the legitimate errors, each attack stream's answers by status, expected and recorded crossings and deliveries by status, the alert errors, and the verdict.
- It exits with code `1` when the run fails or setup fails, and `0` otherwise.

### Modules

- The SCRUM-29 load module splits into a setup phase and a drive phase that the abuse run reuses. The drive phase takes extra open-loop streams and reports each accepted report to an observer. `runGpsLatencyLoad` keeps its interface and behavior.
- The abuse load module has two entry points. Setup takes the backend's base URL, a database connection, the webhook token, the load settings, and the push service's endpoint base, and returns the prepared devices. The run takes the prepared devices, the push service, and the attack rate, and returns the report. The command restarts the backend between the two.
- The local push service is its own module: start on loopback with a certificate, list receipts, and stop. The certificate builder is a separate module.
- Backend process management moves out of the SCRUM-29 command into a shared module that both commands use: port check, start with an environment, readiness wait, and stop.

## Testing Decisions

Observe red before green for each slice. A good test drives CLMS through HTTP, as the phone, the website, and an attacker do. It asserts status codes, read results, and the returned report, plus what the push service received. Prior art: the [SCRUM-29 load suite](../../backend/test/gps-latency-load.e2e-spec.ts), the [rate limit suite](../../backend/test/rate-limits.e2e-spec.ts), and the [push notification suite](../../backend/test/push-notifications.e2e-spec.ts). Load tests use the real clock, isolated SQLite files, and an in-process backend on an ephemeral port. The in-process backend trusts the test certificate through the HTTPS global agent, because `NODE_EXTRA_CA_CERTS` is read only at process start.

| Slice | Observable completion criteria |
| --- | --- |
| 1. Local push service | A Web Push send from the backend's sender to a seeded subscription on the push service answers `201` with TLS verification on, and the service lists the receipt with its endpoint and topic. A request to an unknown path answers `404`. |
| 2. Alerts pushed under load | A run with ten devices, a one-second warm-up, a five-second measured period, and no attack reports expected crossings above zero. Recorded alert notifications equal them, every delivery is `SENT`, every topic is received once on the right endpoint, alert-to-push samples are above zero with ordered percentiles, and the verdict passes. |
| 3. Attack streams refused | The same run with a low attack rate and lowered limits reports `401` and `429` for sign-in guessing, `403` and `429` for valid-token spam, and `404` for wrong-token spam. It reports no abuse errors, no legitimate errors, no alert errors, and a passing verdict. |
| 4. Lost alerts fail the run | A run whose push service answers `400` on one parent's endpoint reports that parent's deliveries as alert errors, and the verdict fails. |
| 5. Unrefused abuse fails the run | A run with an attack rate below the lowered limits reports that a rate-limited stream received no `429`, and the verdict fails. |

Ten devices are the fewest that cross in a six-second run: device *i* starts *i* mod 10 reports into its cycle, so only devices 5 to 9 reach an outside report. The 100-device run takes about two minutes, so it runs by hand and is recorded in the acceptance checklist.

After all slices are green, run the backend lint, typecheck, unit tests, HTTP E2E tests, and build. Run `npm run load:abuse` with the defaults, and run `npm run load:gps-latency` once more to confirm SCRUM-29 is unchanged. Review against repository standards and this spec, fix findings, and rerun the affected checks.

## Out of Scope

- An attacker spoofing a paired device's ID with the valid token. The per-device webhook limit then refuses that device's real reports too. This is the known cost of keying the webhook by device behind a shared loopback address ([SCRUM-25](scrum-25-rate-limits.md#client-identity-on-localhost)).
- A signed-in parent flooding the parent API. SCRUM-25 verified the per-parent limit at the HTTP boundary.
- Distributed attacks from many addresses, DDoS protection in front of the backend, and attacks on Arduino Cloud, the tunnel, or Caddy.
- Delivery through a real push service, which SCRUM-22 verified through Firebase Cloud Messaging.
- GPS-loss warnings under attack, and the watchdog process.
- Running the full load in CI.

## Further Notes

- Before the run, record the attack profile and thresholds in a SCRUM-39 section of the [acceptance checklist](../acceptance/clms-demo-1.md). After the run, add the observed figures and the machine there, and update only the SEC3 row in the [Demo 1 spec](clms-demo-1.md#requirement-traceability). A missed target is recorded as failing with the observed numbers.
- SCRUM-35 changes the notification path in parallel. Whichever pull request merges second reruns this command.
- [SCRUM-39](https://clms-ase.atlassian.net/browse/SCRUM-39) tracks acceptance. The decisions were made during planning on 2026-12-06.
