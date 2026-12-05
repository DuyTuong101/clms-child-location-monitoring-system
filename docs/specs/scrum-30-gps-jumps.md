# SCRUM-30 reject implausible GPS jumps

**Status** `ready-for-agent`

## Problem Statement

A phone GPS can report a point hundreds of meters or kilometers from where the child is, then return to the true position a second later. CLMS currently accepts any fresh, newer report. One wild fix can therefore publish `INSIDE` for a child who is outside, or open a false out-of-area alert. SR2(c) in Answer 11 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) requires plausibility checks. Arduino IoT Remote supplies no accuracy estimate, so the implied speed between fixes is the only available signal.

## Solution

Compare each new fix with the last accepted fix. A **GPS jump** is a fix that would require moving faster than 50 m/s. CLMS keeps the previous position as last known, publishes `UNKNOWN` while monitoring is on, and opens no alert from the jump. The next plausible fix recovers monitoring. When no recent accepted fix exists, such as the first fix after pairing or a fix after a reporting gap, CLMS accepts the new fix unchecked. The [webhook contract](../integrations/arduino-gps-webhook.md#gps-jumps) holds the exact rule.

## User Stories

1. As a parent, I want a fix that jumps implausibly far to be ignored so that one bad GPS reading cannot tell me my child is inside the allowed area.
2. As a parent, I want a jump to open no out-of-area alert so that a bad reading does not alarm me.
3. As a parent, I want monitoring to show `UNKNOWN` after a jump so that I know CLMS cannot currently classify my child's position.
4. As a parent, I want the previous position shown as last known after a jump so that I still see where my child was last reliably reported.
5. As a parent, I want walking, cycling, and driving speeds accepted unchanged so that normal movement never interrupts monitoring.
6. As a parent, I want the first fix after pairing accepted so that monitoring starts without a reference point.
7. As a parent, I want the next plausible fix to restore monitoring so that a single outlier causes only a short interruption.
8. As a parent, I want a fix after a reporting gap longer than the freshness window accepted so that monitoring recovers when my child really moved during the gap.
9. As a parent, I want turning monitoring on or changing the geofence after a jump to report `UNKNOWN` so that CLMS never reuses the suspect period's last position to publish `INSIDE`.
10. As a parent, I want an open outside episode held through a jump so that a later plausible `OUTSIDE` fix restores the same alert instead of creating a duplicate.
11. As an operator, I want each rejected jump logged with the child and implied speed so that I can see how often the phone produces outliers.
12. As an operator, I want Arduino Cloud to receive `204` for a rejected jump so that the well-formed delivery is not treated as a transport failure.
13. As a developer of the stale-report warning (SCRUM-23), I want a rejected jump to leave the fix age untouched so that only jumps arriving for longer than the freshness window still count as reporting loss.

## Implementation Decisions

- Speed limit 50 m/s (180 km/h): highway driving in Vietnam peaks near 33 m/s, and the margin absorbs phone GPS noise between fixes one second apart. The elapsed time is floored at one second, so a move of 50 m or less is never a jump. Distance uses the great-circle distance between the two points.
- The anchor is the last accepted fix, and it counts only while its age at the new fix's Cloud update time is within the five-second freshness window (T_FRESH). A rejected fix never becomes the anchor. Re-pairing removes the stored position, so the first fix after pairing has no anchor.
- Ingestion order: token, payload, and pairing checks; duplicate event ID; age at receipt (`400`); equal or older timestamp (ignored, `204`); jump check. A rejected jump records its event ID and answers `204`.
- The stored position stays unchanged on a jump and is marked suspect until the next accepted fix clears the mark. A schema migration adds the mark beside the stored position.
- While the position is suspect, the location response reports `LAST_KNOWN` with the stored coordinates and time, and the geofence result is `UNKNOWN` when monitoring is on. Turning monitoring on and saving a changed geofence evaluate with no usable position. Existing `UNKNOWN` rules apply to open alerts: the alert is hidden, not closed.
- The jump check runs inside the existing ingestion transaction and adds one distance calculation per accepted report.
- The [parent API handoff](../api/demo-1-parent-api.md) documents the suspect case under `LAST_KNOWN`. The API shape is unchanged.
- The SCRUM-29 latency load test alternates each device between an inside point about 94 m north of the geofence center and an outside point about 128 m north. The two points are about 33 m apart, so every report is accepted. The geofences are unchanged.

## Testing Decisions

Test at the HTTP boundary, through the webhook and the owner's location and geofence routes, with controlled clocks and isolated SQLite databases. A [GPS jump suite](../../backend/test/gps-jumps.e2e-spec.ts) follows the [geofence suite](../../backend/test/circular-geofence.e2e-spec.ts) pattern. Observe red before green for each slice.

1. A jump while monitoring is on: the webhook answers `204`, location is `LAST_KNOWN` with the previous point, the result is `UNKNOWN`, and no alert opens. Cover a jump from an `INSIDE` state and a jump that would land outside.
2. Normal movement: walking and highway-speed sequences, a sub-second move under 50 m, and the first fix after pairing are accepted unchanged.
3. Recovery: a fix plausible from the anchor restores `INSIDE` or `OUTSIDE`; a fix more than five seconds after the anchor is accepted unchecked; an open outside episode keeps its alert ID through a jump. Turning monitoring on and changing the geofence during a suspect period both give `UNKNOWN`.
4. Regression: `npm run test:reliability` (cases six seconds apart, so every anchor is older than T_FRESH) and `npm run load:gps-latency` both pass. Existing suites whose consecutive fixes are far apart in time-compressed tests change their data deliberately: the geofence suite shrinks its geometry a hundredfold and spaces its classification table six seconds apart, and the other suites move their points closer together. Schema downgrade fixtures also drop the new column.

Run backend lint, typecheck, unit, HTTP E2E, and build. Record observed results in the [acceptance checklist](../acceptance/clms-demo-1.md).

## Out of Scope

Accuracy thresholds and boundary uncertainty regions: Arduino IoT Remote supplies no accuracy estimate. Detecting a jump that follows a reporting gap longer than T_FRESH. Warnings for interrupted reporting (SCRUM-23). Frontend changes.

## Further Notes

[SCRUM-30](https://clms-ase.atlassian.net/browse/SCRUM-30) tracks acceptance. The SR2 row of the [Demo 1 traceability table](clms-demo-1.md#requirement-traceability) records that accuracy checks are not possible with this provider.
