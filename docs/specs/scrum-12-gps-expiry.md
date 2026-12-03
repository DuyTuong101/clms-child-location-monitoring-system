# SCRUM-12 GPS expiry and recovery

**Status** `implemented`

## Problem Statement

An authorized parent needs to know when CLMS can no longer classify a child's position. If reports stop, an earlier geofence result and its alert can still look current.

## Solution

Show `UNKNOWN` while monitoring is active and the latest accepted GPS position is unusable. Label the retained location and show its recorded Cloud update time. Evaluate the next accepted position against the active geofence.

## User Stories

1. As a parent, I want the API to report unknown when GPS updates stop so that I can distinguish a previous evaluation from a current one.
2. As a parent, I want the last known coordinates and their update time so that I can tell when the position was recorded.
3. As a parent, I want ignored or rejected reports to leave the last known position intact so that retries and invalid data cannot restore a current evaluation.
4. As a parent, I want a fresh report to restore monitoring and an ongoing outside episode to retain its alert so that a reporting gap does not create a duplicate alert.

## Implementation Decisions

- Apply the freshness window from the [Arduino webhook contract](../integrations/arduino-gps-webhook.md#report-ordering-and-responses) to the latest accepted Cloud timestamp when returning an API response. Apply the same rule after restart with the existing saved GPS, geofence configuration, and episode. Expiry is evaluated on request with the backend clock.
- Use the [parent API handoff](../api/demo-1-parent-api.md) for the location freshness field and the geofence snapshot. All geofence snapshot responses use the same expiry rule, including idempotent monitoring and shape saves. Apply it to circles and four-point geofences.
- Hold an open outside episode through `UNKNOWN`. A newer, fresh `OUTSIDE` report restores the alert with its original ID and opening data. A fresh `INSIDE` report or explicit deactivation closes the episode. The next confirmed exit can open a new episode.
- Use the existing webhook admission, ordering, and atomic write rules. Only a report that advances the accepted position can recover monitoring after expiry.

## Testing Decisions

Use the existing [geofence](../../backend/test/circular-geofence.e2e-spec.ts) and [GPS ingestion](../../backend/test/arduino-location.e2e-spec.ts) HTTP suites with controlled clocks and isolated SQLite databases. Observe red before green for each slice.

1. Exercise GPS expiry and recovery for both shapes. Control the difference between the Cloud update and ingress times, cross the inclusive boundary without another delivery, and verify the alert lifecycle through recovery. Cover unchanged monitoring and geometry requests, legacy data and restart, and regressions in existing snapshot tests.
2. Exercise current, last known, and unavailable locations through the owner route. Verify the original coordinates and update time after expiry. Check replay and invalid reports before fresh recovery, disabled monitoring, and owner-only access.

Run the backend CI checks and review the result against Standards and Spec. Record observed results in the [acceptance checklist](../acceptance/clms-demo-1.md).

## Out of Scope

Frontend integration, GPS quality policy, durable monitoring-interruption warnings, and warning delivery deadlines belong to the [Demo 1 follow-up work](clms-demo-1.md#open-decisions-and-verification).

## Further Notes

[SCRUM-12](https://clms-ase.atlassian.net/browse/SCRUM-12) tracks acceptance.
