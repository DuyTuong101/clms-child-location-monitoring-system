# Architecture

The parts of CLMS, how a GPS report travels through them, and what the database stores. The [design decisions](design-decisions.md) explain why it is built this way.

## Parts

```mermaid
flowchart LR
    subgraph Phone["Child's phone"]
        App["Arduino IoT Remote"]
    end
    subgraph Internet
        Cloud["Arduino Cloud"]
        Relay["Google Apps Script relay"]
        Tunnel["HTTPS tunnel"]
        Push["Browser push service"]
        Mail["SMTP server"]
    end
    subgraph Computer["CLMS computer"]
        Proxy["Caddy"]
        API["API (NestJS)"]
        Watchdog["Watchdog"]
        DB[("SQLite")]
        Web["Website (React)"]
    end
    App --> Cloud --> Relay --> Tunnel --> Proxy --> API
    API <--> DB
    Watchdog <--> DB
    Web <--> API
    API --> Push
    API --> Mail
    Watchdog --> Push
    Watchdog --> Mail
```

| Part | Technology | Responsibility |
| --- | --- | --- |
| API | NestJS 12, TypeScript | Accounts, children, pairing, GPS webhook, geofences, alerts, notifications |
| Watchdog | Second Node.js process from the same code | Detects missing GPS reports, sends warnings, and retries notifications and emails |
| Website | React 19, Vite 8, Leaflet | The parent's user interface |
| Database | SQLite in write-ahead logging mode | All state, shared by the API and the watchdog |
| Relay | Google Apps Script | Forwards Arduino Cloud requests to the current tunnel address |
| Caddy and tunnel | Caddy, Cloudflare or ngrok | Expose only the webhook path to the internet |

The API, the watchdog, and the website run on one computer. The relay, the tunnel, and Caddy are needed only with a real phone. The [GPS simulator](../backend/README.md#simulate-gps) sends reports straight to the API.

## Backend modules

| Folder in `backend/src/` | Responsibility |
| --- | --- |
| `auth` | Registration, sign-in, sessions, two-step verification, sign-in limits |
| `children` | Child profiles, pairing codes, pairing and unpairing |
| `location` | GPS webhook, freshness, GPS jumps, latest position, GPS simulator |
| `geofences` | Both area shapes, the two checkers, monitoring, and out-of-area alerts |
| `notifications` | Push subscriptions, delivery and retry workers, fallback email, delivery status |
| `watchdog` | The watchdog process and its heartbeat |
| `audit` | Audit records and their retention |
| `rate-limits` | Request limits and their settings |
| `health` | The health check |
| `database` | Schema, migrations, backup, and restore |
| `load` | Latency and abuse load tests |
| `setup` | Creates `backend/.env` |

## From a GPS report to an alert

```mermaid
sequenceDiagram
    participant S as GPS source
    participant A as API
    participant D as SQLite
    participant P as Push service
    participant W as Parent's browser
    S->>A: POST report with token
    A->>A: Check token, limit, fields, device
    A->>D: Begin transaction
    A->>D: Record event, check age, order, and jump
    A->>D: Store position
    A->>A: Run both geofence checkers
    A->>D: Store result, alert, and notifications
    A->>D: Commit
    A-->>S: 204
    A->>P: Send notification
    P-->>W: Show notification
    W->>A: Read position, result, and alerts every 2 s
```

1. The report is checked before anything is stored. The [GPS webhook](gps-webhook.md) lists the rules.
2. The position, the geofence result, and the alert are stored in one transaction. A failure leaves none of them.
3. Notifications are sent after the commit, so a slow push service does not delay GPS reports.

## Geofence results and alerts

| Situation while monitoring is on | Result | Alert |
| --- | --- | --- |
| Both checkers place a fresh position inside or on the boundary | `INSIDE` | An open alert closes |
| Both checkers place a fresh position outside | `OUTSIDE` | One opens unless one is already open |
| No fresh position, a GPS jump, or the checkers fail or disagree | `UNKNOWN` | An open alert is hidden but kept |

After `UNKNOWN`, the next accepted `OUTSIDE` report shows the same alert again, and an `INSIDE` report closes it.

## When reports stop

1. Every 250 ms the watchdog looks for monitored children whose last position is missing or older than five seconds.
2. It stores one warning for each interruption, together with its notifications.
3. The warning ends when the API accepts a new position or the parent turns monitoring off or unpairs the device.

The watchdog also records a heartbeat, which `GET /health` reports as `running` or `stale`.

## Notifications and email

Each alert or warning creates one delivery for each of the parent's browsers.

| Push service answer | Effect |
| --- | --- |
| Accepted | The delivery is `SENT`. |
| Temporary error or timeout | It stays `PENDING` and is retried after 5, 10, 20, 40, 80, and 160 s, then every 300 s. |
| Browser no longer registered | The push subscription is deleted. |
| Any other error | The delivery is `FAILED`. |

A delivery becomes `EXPIRED` when its alert closes, its interruption ends, or one hour passes. The API and the watchdog both send, and each claims a delivery in the database first, so only one of them sends it.

The fallback email is created once when no notification has been sent within 60 seconds, or as soon as no delivery is pending. It follows the same states and retry times.

## Database

All tables are SQLite `STRICT` tables. Times are Unix milliseconds. Deleting a parent or child also deletes the rows that belong to it, except audit records.

```mermaid
erDiagram
    parents ||--o{ parent_sessions : has
    parents ||--o| parent_authenticators : enrolls
    parents ||--o{ parent_recovery_codes : holds
    parents ||--o{ parent_second_factor_failures : records
    parents ||--o{ push_subscriptions : registers
    parents ||--o{ child_profiles : owns
    child_profiles ||--o{ pairing_codes : targets
    arduino_devices ||--o{ pairing_codes : authorizes
    child_profiles ||--o| child_device_pairings : has
    arduino_devices ||--o| child_device_pairings : joins
    child_device_pairings ||--o| child_latest_locations : holds
    child_device_pairings ||--o{ arduino_gps_events : remembers
    child_profiles ||--o| child_geofences : has
    child_geofences ||--o| child_open_geofence_alerts : opens
    child_profiles ||--o{ alert_notifications : causes
    child_profiles ||--o{ monitoring_warnings : causes
    alert_notifications ||--o{ notification_deliveries : sends
    monitoring_warnings ||--o{ notification_deliveries : sends
    push_subscriptions ||--o{ notification_deliveries : receives
    alert_notifications ||--o| fallback_emails : "falls back to"
    monitoring_warnings ||--o| fallback_emails : "falls back to"
```

| Table | Content |
| --- | --- |
| `parents` | Email address and password hash |
| `parent_sessions` | Digest of the session cookie, its expiry, and its second-factor state |
| `parent_authenticators` | Encrypted authenticator secret |
| `parent_recovery_codes` | Hashes of unused recovery codes |
| `parent_second_factor_failures` | Times of wrong second-factor codes |
| `child_profiles` | Display name and owning parent |
| `arduino_devices` | Device ID and its Thing ID |
| `pairing_codes` | Digest of each code and when it was issued, used, replaced, or expires |
| `child_device_pairings` | The current pairing of a child and a device |
| `child_latest_locations` | The last accepted position, its time, and whether a GPS jump followed it |
| `arduino_gps_events` | Event IDs already received for a pairing |
| `child_geofences` | The circle or four points and the current result. No result means monitoring is off. |
| `child_open_geofence_alerts` | The open alert, with the position and time that opened it |
| `alert_notifications` | One row per alert, kept after the alert closes |
| `monitoring_warnings` | One row per monitoring interruption, with the last known position |
| `push_subscriptions` | A browser's push address and keys |
| `notification_deliveries` | Status, attempts, and next attempt for each browser |
| `fallback_emails` | Status, attempts, and next attempt for each email |
| `watchdog_heartbeats` | Time of the watchdog's last check |
| `audit_records` | Parent, child, action, outcome, and time. It has no foreign keys, so records outlive the child. |

The schema and its migrations are in [`sqlite-database.ts`](../backend/src/database/sqlite-database.ts). The API and the watchdog apply missing migrations when they start.

## Trust boundaries

- The API listens on `127.0.0.1` only. The tunnel reaches Caddy, which forwards only the webhook path.
- The webhook accepts a report only with the secret token and an approved device.
- Every other route except registration, sign-in, and the health check needs a session. The parent's ID comes from that session, never from the request.
- An operator works on the CLMS computer. Pairing codes, audit records, and backups have no web route.
