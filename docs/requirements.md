# Requirements

What CLMS does, the rule behind each function, and the test that checks it. Requirement codes SR, SEC, PERF, AV, and REL come from the group's requirements document. FR codes are numbered in this file.

The [safety argument](safety-argument.md) gives the status of each non-functional requirement, and the [test report](test-report.md) gives the measured results. Terms follow the [glossary](glossary.md).

Test names without a path are files in `backend/test/`. Names that start with `smoke-` are browser suites in `frontend/tests/`.

## Functional requirements

### Accounts

| ID | The parent can | Rules | Tests |
| --- | --- | --- | --- |
| FR1 | Sign up, sign in, and sign out | The password has 12 to 128 characters and is stored as a salted hash. A session lasts up to eight hours, and signing out revokes it at once. | `parent-access`, `smoke-parent-access` |
| FR2 | Turn on two-step verification | Optional for each parent. Sign-in then also asks for a six-digit authenticator code or one of ten single-use recovery codes. | `two-step-verification`, `smoke-two-step-verification` |

### Children and devices

| ID | The parent can | Rules | Tests |
| --- | --- | --- | --- |
| FR3 | Add a child and rename it | The name has 1 to 100 characters. Only the parent who owns a child can see or change it; any other parent receives `404`. | `children`, `smoke-add-child` |
| FR4 | Pair the child's phone | The parent enters a 12-character code that the operator issues for one device and one child. The code works once and expires after 30 minutes. A child has at most one device, and a device at most one child. | `child-pairing`, `smoke-pairing-and-location` |
| FR5 | Unpair or replace the phone | The parent confirms first. CLMS then deletes the stored position, refuses reports from the old device, and closes the open alert. Monitoring stays on and shows `UNKNOWN`. | `device-unpairing`, `smoke-unpairing` |

### Location

| ID | The parent can | Rules | Tests |
| --- | --- | --- | --- |
| FR6 | See the child's latest position on a street map | The map shows the position and its update time and refreshes every two seconds. | `arduino-location`, `smoke-street-map` |
| FR7 | Tell a current position from an old one | After five seconds without a newer report, the marker reads "Last known location". The page counts this down itself, so it also happens when the API is unreachable. | `arduino-location`, `smoke-local-expiry` |

### Allowed area and monitoring

| ID | The parent can | Rules | Tests |
| --- | --- | --- | --- |
| FR8 | Draw a circular area | A center and a radius above 0 m. The parent drags it on the map or types exact values. | `geofence`, `smoke-circle-dragging` |
| FR9 | Draw a four-point area | Four different points joined in the order given. Edges may not cross or touch, and the area must be above zero. Concave shapes are allowed. | `geofence`, `smoke-geofence-and-monitoring` |
| FR10 | Replace the area | A child has at most one area. A change during monitoring is checked before the save returns. | `geofence` |
| FR11 | Turn monitoring on and off | Turning it on checks the current position at once. Turning it off stops all checks and alerts. | `geofence`, `smoke-geofence-and-monitoring` |
| FR12 | See whether the child is inside | The result is `INSIDE`, `OUTSIDE`, or `UNKNOWN`. A point on the boundary is inside. | `geofence`, `reliability/` |

### Alerts

| ID | The parent receives | Rules | Tests |
| --- | --- | --- | --- |
| FR13 | An alert when the child leaves the area | It names the child, the position, and the time. Each exit opens one alert, which closes when the child returns. The alert bar shows it on every signed-in page. | `geofence`, `smoke-out-of-area-alert` |
| FR14 | A browser notification | It arrives even when the CLMS tab is closed. A parent can turn it on in up to ten browsers. | `push-notifications`, `smoke-browser-notifications` |
| FR15 | A warning when location updates stop | It opens within one second after the last position turns five seconds old, or after monitoring starts without a position. | `gps-loss-warnings`, `smoke-gps-loss-warning` |
| FR16 | An email when no notification could be sent | If the operator has set up email: one email per alert or warning, after 60 seconds, or at once when no browser is left to try. It holds the time, the position, a map link, and a link to the child's profile. | `fallback-email`, `smoke-fallback-email` |
| FR17 | The delivery status of each alert and warning | The website shows whether the notification and the email are waiting, sent, or failed. | `fallback-email`, `smoke-fallback-email` |

### Operation

| ID | The operator can | Rules | Tests |
| --- | --- | --- | --- |
| FR18 | Read audit records | CLMS records every attempt by a signed-in parent to change an area, monitoring, or a pairing, and every refused read of a child's data. | `audit-records`, `audit-retention` |
| FR19 | Back up and restore the database | A backup runs while CLMS is running. A restore signs every parent out. | `database-backup` |
| FR20 | Check that CLMS is healthy | `GET /health` reports the state of the API, the database, and the watchdog. | `service-health` |
| FR21 | Simulate GPS without a phone | The simulator sends the same reports as the real phone, inside or outside the area. | `gps-simulator` |

## Non-functional requirements

### Safety

| Code | Requirement | How CLMS meets it | Tests |
| --- | --- | --- | --- |
| SR1 | Detect the loss of location reports and never present old data as current | A separate watchdog process checks every monitored child four times a second. A position older than 5 s gives `UNKNOWN`. A warning is stored within 1 s, then sent and retried. | `gps-loss-warnings`, `smoke-local-expiry` |
| SR2 | Never report `INSIDE` from data that cannot be trusted | CLMS rejects old, future, and unpaired reports and ignores duplicate and out-of-order ones. A move faster than 50 m/s is a GPS jump and is not accepted. Two independent checkers must agree. | `arduino-location`, `gps-jumps`, `geofence` |

### Security

| Code | Requirement | How CLMS meets it | Tests |
| --- | --- | --- | --- |
| SEC1 | Authenticate parents and authorize every request | Salted hashes, revocable sessions, optional two-step verification, and an ownership check on every child route. Five failed sign-ins block an account for up to 15 minutes. A command deletes audit records older than 90 days. | `parent-access`, `rate-limits`, `audit-records` |
| SEC2 | Protect location data and its source | GPS arrives over HTTPS with a secret token in the URL. The device and Thing must match an approved pairing. | `arduino-location` |
| SEC3 | Stay available and keep alerts under abuse | Limits per account, parent, anonymous client, and device. An alert is stored before it is sent, and retried for up to an hour. | `rate-limits`, `push-notifications`, `abuse-load` |

### Performance and reliability

| Code | Target | Check |
| --- | --- | --- |
| PERF | A location report is checked against the area in under 1 s | `npm run load:gps-latency`, `npm run load:abuse` |
| REL-1 | At least 99.9% of valid, fresh reports are classified correctly | `npm run test:reliability` |
| REL-2 | At least 99.9% of valid out-of-area events create an alert | `npm run test:reliability` |
| AV-1 | Monitoring is available at least 99.9% of each month | Out of scope for the prototype |
| AV-2 | The website is available at least 99.5% of each month | Out of scope for the prototype |

## Fixed values

| Value | Setting |
| --- | --- |
| Age at which a position stops being current (T_FRESH) | 5 s from the Arduino Cloud update time |
| Time to raise a GPS-loss warning (T_WARN) | 1 s |
| Fastest plausible movement | 50 m/s |
| Time budget of each geofence checker | 100 ms |
| Notification retries | After 5, 10, 20, 40, 80, and 160 s, then every 300 s, for up to one hour |
| Wait before the fallback email | 60 s |
| Pairing code lifetime | 30 minutes |
| Audit record retention | 90 days |

Request limits are configurable. The [backend README](../backend/README.md#settings) lists them.

## Out of scope

The prototype leaves these out by decision:

- More than one allowed area per child
- A mobile app for parents
- SMS alerts
- Pairing a phone without a code from the operator
- A history of past positions in CLMS
- Mandatory two-step verification
- Production infrastructure, which the [safety argument](safety-argument.md#production-scope) describes as P1 to P8
