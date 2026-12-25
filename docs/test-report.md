# Test report

The test suites, their results on the submitted version, and the checks with a real phone. The [requirements](requirements.md) name the suite for each function.

## Automated tests

Run on 25 December 2026 on Windows 11 with Node.js 22.23.2 and an Intel Core i9-14900HX.

| Suite | Command | What it checks | Result |
| --- | --- | --- | --- |
| Backend unit tests | `npm test` in `backend/` | Geofence checkers, storage, settings, the reliability harness, and the GPS relay | 90 of 90 passed |
| Backend HTTP tests | `npm run test:e2e` in `backend/` | Every API route, the watchdog, notifications, email, backup, and database upgrades | 325 of 325 passed |
| Website unit tests | `npm test` in `frontend/` | Page logic, wording, and color contrast | 44 of 44 passed |
| Browser suites | `npm run test:smoke` in `frontend/` | Each feature in Chrome against the real API and watchdog | 15 of 15 passed |
| Dependency audit | `npm audit --omit=dev --audit-level=high` in `backend/` | Known vulnerabilities in production packages | None found |

The HTTP tests replace the push service, the mail server, and in most cases the clock, so they can test exact deadlines and failures.

## Reliability (REL-1 and REL-2)

`npm run test:reliability` sends 10,000 random reports through the webhook. It covers both area shapes, positions near and on the boundary, and areas that cross the 180° meridian. An independently written reference decides the correct answer, and it shares no code with CLMS.

| Measure | Target | Result |
| --- | --- | --- |
| Reports classified correctly | At least 99.9% | 10,000 of 10,000 |
| Out-of-area events that created an alert | At least 99.9% | 4,716 of 4,716 |
| False alerts | None | 0 |

## Latency (PERF)

`npm run load:gps-latency` runs 100 devices for 60 seconds. Each sends one report per second, while its parent's page reads the position and the result every two seconds. Latency runs from sending a report until its result is stored and readable. Arduino Cloud, the relay, and the tunnel are not included, because CLMS does not control them.

| Measure | Median | 95th percentile | Maximum | Target |
| --- | --- | --- | --- | --- |
| Report to result | 8.9 ms | 22.0 ms | 29.9 ms | 95th percentile under 1,000 ms |
| Parent read | 8.2 ms | 21.4 ms | 30.6 ms | 95th percentile under 1,000 ms |

No request failed in 6,000 reports and 6,000 reads.

## Behavior under attack (SEC3)

`npm run load:abuse` repeats the latency run while three attackers send 100 requests per second each, for 70 seconds including the warm-up.

| Measure | Result |
| --- | --- |
| Report to result, 95th percentile | 22.2 ms |
| Report to browser notification, 95th percentile | 27.2 ms |
| Alerts | 390 of 390 exits opened one alert, and each alert was pushed once |
| Password guessing | 7,000 attempts, all refused |
| Reports from an unpaired device | 7,000 reports, all refused |
| Reports with a wrong token | 7,000 reports, all refused |

The attack comes from one machine. Distributed attacks are [out of scope](safety-argument.md#production-scope).

## Checks with real services

| Check | Result |
| --- | --- |
| GPS from an iPhone through Arduino Cloud, the relay, and the tunnel | On 3 and 4 December 2026 the reports reached CLMS and moved the marker on the website. During a gap, the marker changed to "Last known location". Another parent could not read the position. |
| Access through the tunnel | Requests to the parent API and requests with a wrong token were refused. |
| Browser notification | On Windows, Chrome showed an out-of-area alert, sent through Google's push service, while the CLMS tab was closed. |
| Fallback email | On 7 December 2026 one alert email reached a real inbox through Gmail. The GPS reports in this check were simulated. |

These were single checks by hand, not repeated measurements.

## Not tested

- Notifications for a GPS-loss warning through a real push service
- Unpairing and replacing a real phone
- Browsers other than Chrome in the automated suites
