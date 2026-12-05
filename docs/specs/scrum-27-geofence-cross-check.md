# SCRUM-27 geofence cross-check

**Status** `implemented`

## Problem Statement

A defect in the one geofence algorithm could classify a child who is outside as `INSIDE`. The parent then receives no out-of-area alert and is falsely reassured. Running the same code on several instances repeats the same defect everywhere. SR2(d) in Answers 7 and 11 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) requires two diverse **geofence checkers** and a comparator.

## Solution

Classify every position with two independently designed **geofence checkers** against the same geofence. Publish `INSIDE` or `OUTSIDE` only when both agree. A **checker disagreement**, an exception, or a checker that exceeds its time budget publishes `UNKNOWN`, opens no out-of-area alert, and never publishes `INSIDE`. When the checkers agree, every result and alert matches current behavior.

## User Stories

1. As a parent, I want CLMS to report `INSIDE` only when two independent checks agree so that a single algorithm defect cannot hide an exit.
2. As a parent, I want `OUTSIDE` and a new alert only when both checks agree so that a defect cannot raise a false alert either.
3. As a parent, I want `UNKNOWN` when the checks disagree so that I know CLMS cannot classify the current position.
4. As a parent, I want `UNKNOWN` when a check fails or runs too long so that a faulty checker cannot delay or decide the result.
5. As a parent, I want an open outside episode held through a checker disagreement so that a later agreed `OUTSIDE` restores the same alert instead of creating a duplicate.
6. As a parent, I want an agreed `INSIDE` after a disagreement to close the episode, as it does today.
7. As a parent, I want a point exactly on a circle or a four-point boundary to stay `INSIDE`, as documented for SCRUM-10 and SCRUM-11.
8. As a parent, I want the cross-check applied to GPS reports, monitoring activation, and geofence changes during monitoring so that no path publishes an unchecked result.
9. As a parent, I want the existing API and website to keep working unchanged.
10. As an operator, I want a log entry naming the child, the checker, and the fault kind without coordinates so that I can investigate a disagreement without exposing location data.
11. As a tester, I want to replace either checker with a faulty one in HTTP tests so that disagreement, exception, and timeout paths are proven through the real API.

## Implementation Decisions

### Checkers

- Keep the existing circle and four-point algorithms as the primary checker.
- Add a secondary checker as a separate production module beside the existing geofence code. It imports nothing from the primary circle or four-point modules. It uses only the shared geofence and position types and receives the geofence that the primary checker evaluates. It implements its own decimal parsing, longitude handling, and containment tests.
- Secondary circle check: the spherical Vincenty formula, the `atan2` of the cross-product and dot-product magnitudes, with the same mean Earth radius of 6,371,008.8 meters. Compute the longitude difference with an error-free sum so that tiny circles at the antimeridian stay exact. Write the north and along components in terms of the latitude difference and the longitude versine, so that the formula never subtracts two products near one. That subtraction would leave an error of about a nanometer at every boundary away from the equator. Count a distance up to `radius × (1 + 2^-48)`, about 16 units in the last place, as `INSIDE`.
- Secondary four-point check: a winding number over the same unwrapped boundary semantics as [SCRUM-11](scrum-11-four-point-geofence.md#implementation-decisions). Use each coordinate's shortest round-trip decimal as an exact value. Vertices and points on an edge are `INSIDE` with zero tolerance. Exact decimal semantics keep exact boundary cases such as a diagonal edge in agreement. Binary-exact values would put them on different sides.
- Positions within the tiny band where the two circle formulas round differently become `UNKNOWN`. This is the intended safe outcome.

### Comparator

- Inject each checker as its own Nest provider, so tests can override either one. The comparator lives in the geofence evaluation shared by all three paths: accepted GPS, explicit activation, and geometry change during monitoring.
- Both checkers receive the same geofence object and position inside the existing transaction, so they see the same geofence version.
- Measure each checker with the backend clock. A checker that throws, returns a non-boolean, or exceeds 100 ms counts as a fault. The time budget is checked after the checker returns, because checks run synchronously inside the SQLite transaction. A checker that never returns still blocks the request. Preemption would require moving checks off the request thread and is outside this ticket.
- Agreement on `INSIDE` sets `INSIDE` and closes any open alert. Agreement on `OUTSIDE` sets `OUTSIDE` and opens an alert unless one is open. A disagreement or fault sets `UNKNOWN` and leaves the open alert row unchanged. The API already hides the active alert while the result is `UNKNOWN`, matching the [SCRUM-12 episode rules](scrum-12-gps-expiry.md#implementation-decisions).
- Log a warning for every disagreement or fault with the child ID, the checker, and the fault kind (`DISAGREEMENT`, `EXCEPTION`, `TIMEOUT`). A disagreement names each checker's answer. Omit coordinates.
- The API contract, SQLite schema, and frontend stay unchanged.

## Testing Decisions

Test external behavior through the existing [geofence HTTP suite](../../backend/test/circular-geofence.e2e-spec.ts): Vitest and Supertest, fictitious profiles, the sanitized fixture, isolated SQLite files, and controlled clocks. Inject faults by spying on one checker provider from the Nest application with a Vitest mock. Unit-test the secondary checker as a pure module against reference cases.

Run each slice in order. Observe a failing assertion for the new behavior, implement the smallest change, and rerun to green before starting the next slice.

| Slice | Observable completion criteria |
| --- | --- |
| 1. Secondary checker | Unit tests classify interior, exterior, and exact boundary points for both shapes with the secondary checker. Points on meridian boundaries at every latitude count as `INSIDE`. Include the SCRUM-10 equatorial boundary circle, the antimeridian circle, and every SCRUM-11 polygon case in the HTTP suite: diagonal edge, vertices, concave, straight-through vertex, antimeridian, wide unwrapped interval, and smallest decimal scale. |
| 2. Disagreement | For each checker, a mock that inverts the other's answer yields `UNKNOWN` through GPS reports, activation, and a geometry change. No alert opens, and an inside position never publishes `INSIDE`. |
| 3. Exception and timeout | For each checker, a mock that throws, and a mock that advances the clock past 100 ms before answering, both yield `UNKNOWN` with no alert and no `INSIDE`. A result exactly at the budget is accepted. |
| 4. Held episode | With an open alert, a disagreement yields `UNKNOWN` and hides the alert. A later agreed `OUTSIDE` restores the same alert ID and opening data. An agreed `INSIDE` closes it. |
| 5. Regression | All existing HTTP E2E tests pass with both real checkers. |

After all slices are green, run lint, typecheck, unit tests, HTTP E2E tests, and build from the backend directory. Review the change against repository standards and this spec, fix findings, and rerun the affected checks. Record observed results in the [acceptance checklist](../acceptance/clms-demo-1.md) and the SR2 row of the [Demo 1 traceability table](clms-demo-1.md#requirement-traceability).

## Out of Scope

- Durable warnings and their delivery for `UNKNOWN` belong to SCRUM-23.
- Location quality and plausibility checks for SR2(c) belong to SCRUM-30.
- Preemptive timeouts belong to future work.
- Quantitative reliability measurement belongs to SCRUM-28. Its oracle stays independent of both checkers and imports no backend geofence code, including the secondary checker.

## Further Notes

Two checkers given the same GPS input cannot detect a plausible but wrong GPS fix. [SCRUM-27](https://clms-ase.atlassian.net/browse/SCRUM-27) tracks acceptance.
