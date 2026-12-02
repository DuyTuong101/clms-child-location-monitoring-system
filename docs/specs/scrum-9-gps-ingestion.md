# SCRUM-9 GPS ingestion

**Status** `implemented`

## Problem Statement

A parent can pair the demo phone with their child profile. CLMS must receive reports from the approved phone and give only the authorized parent access to the latest accepted location and its Cloud update time.

## Solution

Receive Arduino Cloud GPS reports through a temporary HTTPS endpoint for Demo 1. Save one latest location per pairing and expose it to the parent on the localhost API.

## User Stories

1. As a demo operator, I want Arduino Cloud to reach the localhost receiver so that I can verify a real phone report.
2. As a demo operator, I want the receiver credential scoped to the prepared phone so that it cannot authorize another pairing.
3. As a parent, I want a valid phone report associated with my child profile so that I can read its coordinates and update time.
4. As a parent, I want location reads protected by my session and profile ownership so that other parents cannot see my child's location.
5. As a parent, I want to see when a location has yet to be received so that I can tell whether the phone has reported.
6. As a parent, I want invalid, duplicate, and older reports to preserve the latest location so that a retry cannot move my child back to an earlier point.
7. As a demo operator, I want the position and replay protection to survive a restart so that reopening the receiver preserves its decisions.

## Implementation Decisions

- Use the [webhook contract](../integrations/arduino-gps-webhook.md) for ingress setup, authentication, validation, timestamp ordering, and replay behavior.
- Use the [SQLite ERD](../architecture/demo-1-erd.md) for the migration and storage relationships.
- Use the [parent API handoff](../api/demo-1-parent-api.md) for the location read contract.
- Use the [Demo 1 spec](clms-demo-1.md) for the monitoring boundary and broader requirement traceability.

## Testing Decisions

- Exercise the webhook and parent location read with Vitest and Supertest, using the sanitized Arduino fixture, paired demo profiles, and an isolated SQLite file. Assert accepted and rejected writes through the owner's read endpoint.
- Verify two phone-originated updates through the live HTTPS route, read the updated position as its owner, and verify the second parent's request is denied. Record runtime evidence in the [backend acceptance checklist](../acceptance/clms-demo-1.md).

## Out of Scope

- Geofence evaluation, alerts, and the time-driven transition to `UNKNOWN`.
- Location history, device replacement, and frontend work.

## Further Notes

The Jira acceptance criteria are tracked in [SCRUM-9](https://clms-ase.atlassian.net/browse/SCRUM-9).
