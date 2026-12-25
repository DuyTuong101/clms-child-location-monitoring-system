# Design decisions

The choices that shaped CLMS, with the reason and the cost of each. The [architecture](architecture.md) shows the result.

## Arduino Cloud pushes GPS to CLMS

Arduino Cloud sends each GPS update to a CLMS webhook. CLMS never asks a cloud API for the position.

- **Why:** a report arrives as soon as the phone updates, and no outgoing call can hang. The loss of reports appears as silence, which the watchdog detects.
- **Cost:** CLMS needs a public HTTPS address. Arduino Cloud does not sign its requests, so the secret token in the URL is the only proof of the source.

## One SQLite database

The API and the watchdog share one local SQLite file in write-ahead logging mode.

- **Why:** the prototype runs on one machine. Accounts, positions, alerts, and unsent notifications survive a restart, and one transaction can cover a report with its result and alert. Write-ahead logging lets both processes work together and keeps latency low.
- **Cost:** there is no replication, so a lost machine stops the service.

## Sessions stored in the database

The browser holds an opaque cookie, and the database holds its digest.

- **Why:** signing out revokes the session at once, even for a stolen copy of the cookie. A self-contained token would stay valid until it expires.
- **Cost:** each request reads the database.

## Pairing binds a device and its Thing to one child

A child has at most one device and a device at most one child. CLMS records the device's Thing when it issues the first code and refuses a report whose Thing differs.

- **Why:** each report has exactly one possible child.
- **Cost:** a second phone for the same child is not supported.

## The parent unpairs a device

The owning parent can remove a pairing on the website. This deletes the stored position and the event history in the same transaction.

- **Why:** SR2(b) asks for the parent's confirmation and for the old position to become invalid.
- **Rejected:** a single "replace" action. The parent needs a new code for the new phone in any case.

## The watchdog is a separate process

The watchdog runs beside the API as its own Node process. It detects missing reports and also sends notifications and emails.

- **Why:** a timer inside the API would fail together with the API. SR1(a) asks for an independent check.
- **Cost:** both processes share a machine and a database, so losing either silences the watchdog. Hosting it elsewhere is [out of scope](safety-argument.md#production-scope).

## Two geofence checkers

Two algorithms, written separately, check each position. CLMS publishes a result only when both answer within 100 ms and agree. Otherwise the result is `UNKNOWN`. The checkers run inside the API, so a late answer is discarded, but a checker that never returned would block the API.

| Shape | Primary checker | Secondary checker |
| --- | --- | --- |
| Circle | Haversine distance | Vincenty formula on a sphere |
| Four points | Ray crossing | Winding number |

- **Why:** a mistake in one algorithm cannot produce a false `INSIDE`.
- **Cost:** both receive the same position, so they cannot detect a wrong position.

## GPS jumps are judged by speed

A report that needs more than 50 m/s from the last accepted position is not accepted. Highway traffic in Vietnam stays near 33 m/s, and the margin absorbs GPS noise.

- **Why:** Arduino IoT Remote sends no accuracy estimate, so speed is the only plausibility check available.
- **Cost:** the first report after pairing, or after a gap of more than five seconds, has nothing to compare with and is accepted.

## Alerts are stored before they are sent

An alert and its notifications are written in the same transaction as the GPS report. Workers in both processes send them afterwards and retry on failure.

- **Why:** a crash or an unreachable push service cannot lose an alert, and a slow one cannot delay the next report.
- **Cost:** a crash at the wrong moment can send a notification twice. Both copies carry the same tag, so the browser shows one.

## Email is the fallback channel

- **Why:** SR1(c) asks for a second, independent channel. SMTP does not depend on the browser's push service.
- **Cost:** the email holds the child's position, so it is only as private as the parent's mailbox.

## Request limits live in memory

- **Why:** the prototype runs one API instance, and counting in memory adds no database writes.
- **Cost:** a restart clears the counters. Wrong two-step codes are the exception: they are counted in the database. Several instances would need a shared store.
