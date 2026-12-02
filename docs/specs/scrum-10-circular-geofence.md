# SCRUM-10 circular geofence monitoring

**Status** `implemented`

## Problem Statement

Parents need to configure a permitted area, decide when to monitor it, and see when a report places their child's paired device outside it.

## Solution

Give the owner of a child profile control of one circular geofence. Report the latest evaluation and a persistent website alert for each confirmed outside episode.

## User Stories

1. As a parent, I want to save a circle before pairing a device so that I can prepare monitoring in advance.
2. As a parent, I want an invalid circle rejected so that I can correct the configuration without losing the saved area.
3. As a parent, I want to choose when monitoring starts and stops so that saving a circle does not start monitoring on its own.
4. As a parent, I want an immediate result when I start monitoring so that I can see whether the device is already outside or lacks usable GPS.
5. As a parent, I want a point on the boundary to count as inside so that the boundary rule is consistent.
6. As a parent, I want the alert to show the child and the reported location and time that opened the episode so that I can distinguish consecutive exits.
7. As a parent, I want the alert to persist during an outside episode and clear when the episode ends.
8. As a parent, I want the result to reflect changes to an active circle as soon as I save it.
9. As a parent, I want only the owner to see or change a child's monitoring so that location and settings stay private.

## Implementation Decisions

- Store one geofence per child profile. The first save starts with monitoring off. Validate finite coordinates in geographical ranges and a finite, strictly positive radius in meters. Use the Haversine distance with a mean Earth radius of 6,371,008.8 meters. Count the boundary as `INSIDE` at floating-point precision.
- Start monitoring explicitly. Evaluate the latest accepted position immediately if its Cloud update time is from zero through five seconds before evaluation. Use `UNKNOWN` if a position is unavailable or unusable, including before pairing. Create an alert immediately if the usable position is already outside. Starting and stopping require explicit changes to the monitoring setting. Stopping clears the current result and closes the episode, while GPS ingestion continues.
- During monitoring, evaluate each GPS report that advances the accepted position under the [webhook contract](../integrations/arduino-gps-webhook.md#report-ordering-and-responses). The first `OUTSIDE` opens an alert with the child and opening position and Cloud update time. Further `OUTSIDE` results keep that alert and its opening data. `INSIDE` closes it. The next `OUTSIDE` opens a new alert.
- Saving changed geometry while monitoring evaluates the new area before responding. A usable position follows the same episode rules. If the position is unusable, publish `UNKNOWN` and hide the banner while retaining the open episode. The next accepted position either restores the same alert on `OUTSIDE` or closes it on `INSIDE`. Resubmitting identical geometry or an identical monitoring setting leaves the evaluation and episode as they were. Equivalent encodings of a center at a pole or the antimeridian describe the same geometry.
- Use the [parent API handoff](../api/demo-1-parent-api.md#geofence-monitoring) for the frontend contract and the [SQLite ERD](../architecture/demo-1-erd.md#migration-v6) for persistence and transaction boundaries.

## Testing Decisions

1. Exercise the parent routes and the existing Arduino webhook through Vitest and Supertest with controlled GPS and clocks. Assert outcomes through the owner API after successful and rejected requests.
2. Cover save and edit, ownership and session checks, boundary classification, activation with missing or unusable GPS, immediate outside alerts, deactivation, repeat outside reports, reentry, and another exit.
3. Cover edits during an outside episode, including unusable GPS and both recovery outcomes. Exercise SQLite upgrade, restart, concurrent delivery, and failed-write recovery through HTTP.

## Out of Scope

- Four-point geofences are scheduled for [SCRUM-11](https://clms-ase.atlassian.net/browse/SCRUM-11).
- Time-driven `UNKNOWN` and GPS recovery under ordinary expiry are scheduled for [SCRUM-12](https://clms-ase.atlassian.net/browse/SCRUM-12). Until then, the API can still show the last evaluation after incoming reports stop.
- Frontend integration follows SCRUM-12. GPS accuracy and uncertainty policy, loss warnings, off-site alert delivery, and broader safety verification are tracked in the [Demo 1 requirement traceability](clms-demo-1.md#requirement-traceability).

## Further Notes

The [SCRUM-10 Jira issue](https://clms-ase.atlassian.net/browse/SCRUM-10) tracks acceptance. The [backend checklist](../acceptance/clms-demo-1.md) records observed results.
