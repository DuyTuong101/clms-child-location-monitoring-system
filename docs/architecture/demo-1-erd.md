# Demo 1 SQLite ERD

```mermaid
erDiagram
    parents ||--o{ parent_sessions : has
    parents ||--o{ child_profiles : owns
    child_profiles ||--o{ pairing_codes : targets
    arduino_devices ||--o{ pairing_codes : authorizes
    child_profiles ||--o| child_device_pairings : has
    arduino_devices ||--o| child_device_pairings : participates
    child_device_pairings ||--o| child_latest_locations : holds
    child_device_pairings ||--o{ arduino_gps_events : identifies
    child_profiles ||--o| child_geofences : configures
    child_geofences ||--o| child_open_geofence_alerts : holds
    parents {
        text id PK
        text email UK
        text password_hash
    }
    parent_sessions {
        text id PK
        text parent_id FK
        integer created_at
        integer expires_at
        integer last_active_at
    }
    child_profiles {
        text id PK
        text parent_id FK
        text display_name
    }
    arduino_devices {
        text device_id PK
        text thing_id
    }
    pairing_codes {
        text code_digest PK
        text device_id FK
        text child_profile_id FK
        integer issued_at
        integer expires_at
        integer consumed_at
        integer superseded_at
    }
    child_device_pairings {
        text child_profile_id PK, FK
        text device_id FK, UK
        integer paired_at
    }
    child_latest_locations {
        text child_profile_id PK, FK
        real lat
        real lon
        integer updated_at
    }
    arduino_gps_events {
        text child_profile_id PK, FK
        text event_id PK
    }
    child_geofences {
        text child_profile_id PK, FK
        real center_lat
        real center_lon
        real radius_meters
        text result
    }
    child_open_geofence_alerts {
        text child_profile_id PK, FK
        text id UK
        real lat
        real lon
        integer updated_at
    }
```

## Migration v4

The startup migrator adds three `STRICT` tables and the code lookup index in one transaction. It preserves existing accounts, sessions, and profiles. Profile deletion cascades to its codes and pairing. A device remains referenced while a code or pairing uses it. Timestamps use integer Unix milliseconds. See the [SQLite migration](../../backend/src/database/sqlite-database.ts) for the executable schema and [ADR 0002](../adr/0002-bind-pairings-to-arduino-identity.md) for the identity and cardinality decision.

## Pairing transaction

Issuance registers the device if needed, supersedes the previous unused code for the target device and profile, and inserts the new digest in one write transaction.

Redemption starts with `BEGIN IMMEDIATE`. It checks the signed-in parent's ownership, finds an eligible code scoped to the profile, and rejects an existing pairing on either side. It then marks the eligible code consumed and inserts the association before committing. A failed insert rolls back consumption. A second writer using the same code sees the first writer's committed result.

## Migration v5

The startup migrator adds two `STRICT` tables to the existing database. A pairing owns at most one `child_latest_locations` row. It stores the latest accepted coordinates and Cloud update time in Unix milliseconds. `arduino_gps_events` uniquely identifies each seen event within a pairing, persists the IDs across restarts, and stores no payload. Deleting the pairing cascades to both tables.

The ingest transaction uses `BEGIN IMMEDIATE` to check the pairing, reserve the event ID, and conditionally advance the position as one write. The [webhook contract](../integrations/arduino-gps-webhook.md#report-ordering-and-responses) defines which events can advance it.

## Migration v6

The startup migrator adds two `STRICT` tables and preserves v5 data. A profile owns at most one circle. A `NULL` result encodes disabled monitoring. An open alert has its own ID and copies the opening coordinates and Cloud update time in Unix milliseconds, so subsequent location writes can advance the map position independently. Closing an alert deletes its row. Profile deletion cascades to the circle and its open alert.

Parent writes check ownership, change configuration or monitoring, evaluate when required, and read the response snapshot in one `BEGIN IMMEDIATE` transaction. The API returns the snapshot after commit. The owner GET joins the circle and alert in one query. GPS ingestion evaluates the active circle only when its conditional position upsert advances the stored point, using the existing ingest transaction for the event ID, position, result, and open alert. The [SCRUM-10 specification](../specs/scrum-10-circular-geofence.md) defines when an episode opens, remains open, or closes.

## Relationships for later tickets

| Ticket | Relationship to design |
| --- | --- |
| [SCRUM-11](https://clms-ase.atlassian.net/browse/SCRUM-11) | Extend the single geofence on a child profile to support a four-point shape. |
| [SCRUM-12](https://clms-ase.atlassian.net/browse/SCRUM-12) | Derive freshness from the newest accepted position. Retain that position and its timestamp for the last-known view while monitoring reports `UNKNOWN`. |
