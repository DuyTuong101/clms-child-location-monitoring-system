# SCRUM-29 GPS-to-result latency under load

**Status** `implemented`

## Problem Statement

Answer 1 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) requires that querying a location and checking it against the geofence takes less than one second, with each device reporting once per second. Answer 7 asks for a load test at that rate and an agreed device count. CLMS has no measurement, no agreed boundaries, and no agreed load, so the Performance row of the Demo 1 traceability table is still pending. The GPS webhook also accepts exactly one configured Arduino device, so many devices cannot report to one backend.

## Solution

A single repeatable command starts the compiled backend in its own process with an isolated SQLite database, prepares 100 paired devices with monitoring on, and sends one GPS report per device per second while every parent polls like the website. It prints the 50th, 95th, and 99th percentile and maximum **GPS-to-result latency**, the same figures for the parent reads, and error counts. The webhook accepts a comma-separated list of Arduino device IDs, so one backend can serve many devices.

## User Stories

1. As a parent, I want each GPS report checked against my child's geofence in under a second so that an exit reaches me while it still matters.
2. As a parent, I want that speed to hold while many other children report at the same time so that other families' traffic cannot delay my child's result.
3. As a parent, I want my website polling to stay fast while devices report so that the map and status keep up.
4. As a parent, I want each result to match the latest report once it is stored so that a fast result is also a correct one.
5. As an operator, I want to allow several Arduino devices on one webhook so that one backend can serve many paired phones.
6. As an operator, I want every listed device to still require an approved pairing and its registered Thing so that adding devices to the list grants nothing by itself.
7. As an operator, I want the single-device setting to keep working unchanged so that existing demo setups need no edits.
8. As the tester, I want one command that runs the whole measurement so that anyone can repeat it and compare runs.
9. As the tester, I want the run to use its own temporary database and its own port, 3106 unless I choose another, so that it cannot touch demo data or another local backend.
10. As the tester, I want the backend in a separate process from the load generator so that client work does not inflate the measured latency.
11. As the tester, I want a warm-up period excluded from the figures so that startup effects do not skew them.
12. As the tester, I want the device count, warm-up, and measured duration to be command options so that I can probe other loads without code changes.
13. As the tester, I want both geofence shapes and both inside and outside positions in the load so that both checkers and alert opening and closing are measured.
14. As the tester, I want errors counted by status code, network failure, and result mismatch so that a fast but failing run cannot pass.
15. As the tester, I want the rate-limit settings printed with the results so that the run proves the SCRUM-25 defaults do not throttle reports or polling.
16. As the tester, I want the command to exit with a failure code when the target is missed or any error occurs so that a failing run is obvious.
17. As the reviewer, I want the boundaries, load, and observed numbers in the acceptance checklist and the Performance row so that the requirement's evidence is traceable.

## Implementation Decisions

### Webhook device list

- `CLMS_ARDUINO_WEBHOOK_DEVICE_ID` holds one or more Arduino device IDs separated by commas. Each entry is trimmed and empty entries are ignored. The receiver is enabled when the token is valid and at least one ID remains.
- A payload `device_id` outside the list answers `403`, as today. A listed device still needs an approved pairing whose registered Thing matches the payload. [ADR 0002](../adr/0002-bind-pairings-to-arduino-identity.md) is unchanged.
- Update the [webhook contract](../integrations/arduino-gps-webhook.md#ingress-authentication) to describe the list.

### Measurement boundaries

- **GPS-to-result latency** starts just before the load generator sends a report to the webhook and ends when it receives `204`. Ingestion validates the report, runs both **geofence checkers**, and stores the position, **geofence result**, and **out-of-area alert** in one transaction before answering, so a `204` means the result is stored and readable.
- Arduino Cloud, Apps Script, the tunnel, Caddy, and the website's two-second poll interval are outside the boundary. Their delays are not under CLMS control.
- After the measured period, each device's owner reads its location and geofence through the parent API. The location time must equal the newest report that received `204`, and the result and active alert must match that report's position. Every mismatch is an error.
- Parent read latency, measured from sending a poll `GET` to its response, is reported separately and is not part of GPS-to-result latency.

### Load

| Setting | Default | Option |
| --- | --- | --- |
| Devices, each with its own parent and child profile | 100 | `--devices` |
| Reports per device | One per second | Fixed |
| Warm-up, excluded from the figures | 10 s | `--warmup` |
| Measured duration | 60 s | `--duration` |
| Parent polling | `GET` location and `GET` geofence every 2 s per parent | Fixed |
| Backend port on `127.0.0.1` | 3106 | `--port` |

- Even-numbered devices use a **circular geofence** and odd-numbered devices a **four-point geofence**. **Monitoring** is on for all of them.
- Each device alternates between an inside position and an outside position every 10 reports. Device *i* starts *i* mod 10 reports into its cycle, so alert openings spread across seconds and runs repeat identically.
- Sending is open-loop: each device sends on its own one-second schedule whether or not its previous report has been answered, so a slow response cannot hide later delays. Device schedules are spread evenly across each second.
- Each report carries a new event ID and a Cloud update time 100 ms before it is sent, so it is fresh and newer than the stored position. A real Cloud update also precedes its delivery. The lead absorbs millisecond clock differences between the load generator and the backend, which otherwise rejected about one report in 7,000 as future-dated.
- A request belongs to the measured period when its scheduled send time falls inside it. Percentiles use the nearest-rank method over the measured samples.
- Errors are counted over the warm-up and the measured period.

### Setup and rate limits

- Child profiles cannot be created through the API. After each parent registers, the load module writes the child profile, registered device, and pairing code directly into the database under test.
- Over HTTP, each parent registers, signs in, redeems its pairing code, saves its geofence, and turns monitoring on.
- Register and sign-in make 200 anonymous requests from loopback, which share one bucket. The command sets `CLMS_RATE_LIMIT_ANONYMOUS_REQUESTS` to 1000, or four times the device count when that is larger, for the backend under test. It drops every other `CLMS_RATE_LIMIT_*` value inherited from the shell. Every other [SCRUM-25 limit](scrum-25-rate-limits.md#load-testing-scrum-29) keeps its default: one report per second per device is a tenth of the device limit, and polling is 60 requests per minute per parent against a limit of 300.
- Every `429` counts as an error. The command prints the effective value of each rate-limit variable with the results.

### Database journal

The first 100-device run failed with a GPS-to-result p95 near 2.9 seconds. Every request commits to SQLite: ingestion in its transaction, and each parent read when the session's last activity time is updated. With the default rollback journal, each commit costs several disk flushes and blocks while another connection reads, so about 200 commits per second saturated the single-threaded backend. The backend now opens its database in write-ahead logging mode and keeps full synchronous commits. Commits need fewer flushes, durability is unchanged, and readers such as the operator commands no longer block ingestion.

### Command

- `npm run load:gps-latency` runs the compiled command after `npm run build`, from `backend/`. It accepts the options in the load table.
- The command creates a temporary directory, generates a webhook token and the device IDs, starts the compiled backend on the chosen port with that database, the token, the device list, and the raised anonymous limit, and waits up to 30 s for its public [health check](scrum-31-service-health.md) to answer `200`. It stops before starting the backend when the port is already in use. It then sets up, warms up, measures, verifies, stops the backend, and removes the directory, including after a failure.
- It prints the load, the rate-limit values, Node.js version, platform, and CPU model, then GPS-to-result and parent read latency (sample count, p50, p95, p99, maximum in milliseconds) and errors grouped by status code, network failure, and result mismatch.
- It exits with code `1` when GPS-to-result p95 is one second or more, when any error occurs, or when setup fails. Otherwise it exits with `0`.
- The load logic is one module whose entry point takes the backend's base URL, a connection to its database, the webhook token, and the load settings, and returns the report. The command wraps it with process and directory management. The readiness wait is its own module, so tests can point it at an in-process backend. Tests call both modules against an in-process backend.

## Testing Decisions

Observe red before green for each slice. A good test drives CLMS through HTTP, as the phone and website do, and asserts status codes, read results, and the returned report. It does not assert internal state. Use isolated SQLite files and `vi.stubEnv` as the [GPS ingestion](../../backend/test/arduino-location.e2e-spec.ts) and [rate limit](../../backend/test/rate-limits.e2e-spec.ts) suites do. Load tests use the real clock and an in-process backend listening on an ephemeral port.

| Slice | Observable completion criteria |
| --- | --- |
| 1. Webhook device list | With two devices listed, each paired device's report answers `204` and its owner reads the new position. An unlisted paired device answers `403` and its stored position stays intact. Entries with surrounding spaces match, empty entries are ignored, and a list with no usable entries leaves the receiver answering `404`. |
| 2. Load report | A run with four devices, a one-second warm-up, and a three-second measured period returns a GPS-to-result sample count equal to devices times measured seconds within one report per device, a parent read sample count above zero, ordered percentiles no greater than the maximum, zero errors, and a passing verdict. Every device passes the final read check, and both geofence shapes ran. |
| 3. Errors fail the run | A run that includes a device missing from the backend's device list reports that device's `403` responses under status `403`, reports its read mismatch, and returns a failing verdict. |
| 4. Readers do not block ingestion | While another database connection holds an open read transaction, a paired device's report answers `204` and its owner reads the new position. |
| 5. Backend readiness | The command's readiness wait, pointed at a started in-process backend, resolves within two seconds. Added after SCRUM-31 removed `GET /`, which the wait had polled, so the command timed out while CI stayed green. |

The 100-device run takes about two minutes, so it runs by hand rather than in CI. Record it in the acceptance checklist.

After all slices are green, run the backend lint, typecheck, unit tests, HTTP E2E tests, and build. Run the command with the defaults. Review against repository standards and this spec, fix findings, and rerun the affected checks.

## Out of Scope

- Latency outside CLMS: Arduino Cloud, Apps Script, the tunnel, and Caddy.
- Out-of-area alert delivery to the parent, durable alerts, and warnings (SCRUM-24).
- Several backend instances, a shared database, or further SQLite tuning such as relaxed synchronous commits.
- Running the load test in CI or against the public tunnel.
- Availability and reliability measurement (SCRUM-28).

## Further Notes

- Before the run, record the boundaries and load from this spec in a SCRUM-29 section of the [acceptance checklist](../acceptance/clms-demo-1.md). After the run, add the observed figures and the machine there, and update the Performance row and the SEC3 row in the [Demo 1 spec](clms-demo-1.md#requirement-traceability). A missed target is recorded as failing with the observed numbers.
- SCRUM-28 edits the same Demo 1 rows and acceptance checklist, so the two pull requests merge one at a time.
