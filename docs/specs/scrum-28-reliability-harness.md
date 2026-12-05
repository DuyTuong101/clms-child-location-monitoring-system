# SCRUM-28 classification and alert reliability

**Status** `ready-for-agent`

## Problem Statement

Answer 6 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) sets two reliability targets. REL-1 requires at least 99.9% of valid, up-to-date location reports to be classified correctly as `INSIDE` or `OUTSIDE` under agreed test conditions. REL-2 requires at least 99.9% of valid out-of-area events during active **monitoring** to create an **out-of-area alert**. The functional tests from SCRUM-10, SCRUM-11, and SCRUM-27 check hand-picked examples, but nothing measures either rate. A test oracle that shares code with the backend would repeat the backend's defects, so its agreement would prove nothing.

## Solution

Add a repeatable, seeded reliability run. It generates at least 10,000 cases around random **circular geofences** and **four-point geofences**, sends each position through the real Arduino webhook while monitoring is on, and reads the **geofence result** and active alert through the parent API. It compares each outcome with an independently written oracle and prints the seed, the REL-1 and REL-2 rates, and every mismatch. The run fails when either rate is below 99.9%.

## User Stories

1. As a team member, I want one command that runs at least 10,000 cases, so that REL-1 and REL-2 have quantitative evidence.
2. As a team member, I want the seed printed at the start and end of every run, so that I can rerun the exact cases.
3. As a team member, I want to pass a seed and a case count, so that I can reproduce a failure or run a larger sample.
4. As a team member, I want both shapes covered equally, so that one shape cannot hide the other's defects.
5. As a team member, I want cases near the boundary on both sides, so that the measurement stresses the hardest classifications.
6. As a team member, I want points exactly on a four-point boundary, so that the documented boundary convention (`INSIDE`) is measured.
7. As a team member, I want clear interior and exterior points, so that the rates also reflect ordinary positions.
8. As a team member, I want some geofences to cross the 180° meridian, so that longitude handling is measured.
9. As a team member, I want each case to travel through the same HTTP routes as the phone and the website, so that the measurement covers ingestion, validation, the checker comparison, persistence, and the episode rules.
10. As a reviewer, I want the oracle to share no geofence code with the backend, including both **geofence checkers**, so that agreement is evidence rather than repetition.
11. As a reviewer, I want that independence enforced by a test, so that a later edit cannot quietly import backend geometry.
12. As a reviewer, I want the oracle to use algorithms different from both checkers, so that a shared mathematical slip is unlikely.
13. As a team member, I want the REL-1 rate reported with its counts, so that I can see how many reports were classified correctly.
14. As a team member, I want the REL-2 rate reported with its counts, so that I can see how many out-of-area events created an alert.
15. As a team member, I want `UNKNOWN` on a valid fresh report counted as a mismatch, so that **checker disagreement** cannot inflate the rate.
16. As a team member, I want an alert on an `INSIDE` case listed as a false alert, so that over-alerting is visible.
17. As a team member, I want every mismatch listed with its case number, shape, category, geofence, position, expected result, and observed result, so that I can investigate each one.
18. As a team member, I want the run to stop on setup errors such as a rejected geofence save or a `429`, so that harness faults are not reported as classification errors.
19. As a team member, I want CI to run a small fixed-seed sample on every pull request, so that the harness keeps working between full runs.
20. As a team member, I want the observed results and the command recorded in the acceptance checklist and the traceability table, so that Demo 1 evidence is in one place.

## Implementation Decisions

### Test conditions for REL-1 and REL-2

These conditions are the "agreed test conditions" of REL-1.

- Every report is valid and fresh: an approved paired device, a new event ID, coordinates in range, and a Cloud update time equal to the backend clock at receipt.
- Half of the cases are circles and half are four-point geofences. With an odd count, the extra case is a circle. Each case uses a new geofence and one position.
- Circle radii range from 20 m to 5 km. The largest distance between two vertices of a four-point geofence ranges from 50 m to 5 km. About 30% of four-point geofences are concave. Centers are spread over the globe with latitude within ±80°, and no vertex lies at a pole. Five percent of the shapes of each kind cross the 180° meridian.
- Each shape cycles through a fixed pattern of position categories, so the proportions are exact:

| Category | Circle | Four-point |
| --- | --- | --- |
| Near the boundary, 1 mm to 1% of the shape size away, on either side | 50% | 40% |
| Clearly inside | 25% | 25% |
| Clearly outside | 25% | 25% |
| Exactly on the boundary: a vertex or a decimal-exact point on an edge, expected `INSIDE` | none | 10% |

- No circle position lies within 1 mm of the boundary. Floating-point distance formulas cannot settle such a position, and SCRUM-27 deliberately returns `UNKNOWN` in a band of about 1e-9 m around circle boundaries. GPS accuracy is measured in meters. Four-point boundaries are exact in decimal arithmetic, so they need no guard band.

### Case protocol

The run drives an in-process Nest application through Supertest, like the HTTP E2E suites, with an isolated SQLite file and a controlled clock. One parent and one child profile are paired with the configured Arduino device. Each case advances the clock six seconds and then:

1. Turns monitoring off, which clears the result and closes any episode.
2. Saves the case's geofence.
3. Turns monitoring on. The previous case's position is more than five seconds old, so the result is `UNKNOWN` and no alert opens.
4. Sends the case's position through the webhook with the current time as the Cloud update time.
5. Reads the geofence snapshot through the parent API.

The parent signs in again every 600 cases, one simulated hour, so the run never outlives a parent session. Each case makes four parent requests and one webhook request every six simulated seconds, which stays within the [SCRUM-25 defaults](scrum-25-rate-limits.md#configuration). The run uses no rate-limit overrides. Any `429`, a rejected save, a rejected report, or an unexpected status stops the run as a harness error.

The frozen test clock means the SCRUM-27 100 ms checker budget is never exceeded during the run. The run measures checker disagreement and exceptions, not timeouts.

Only the GPS report path during active monitoring is measured. The immediate check on activation and geometry changes during monitoring keep their functional tests.

### Counting

- REL-1: the denominator is every case. A case is correct when the observed result equals the oracle's label. `UNKNOWN` and the opposite label are mismatches. An `INSIDE` case with an active alert is also listed as a false alert.
- REL-2: the denominator is every case the oracle labels `OUTSIDE`. A case passes when the snapshot has an active alert whose location and update time equal the reported position.
- The run passes when both rates are at least 99.9%, compared in integer arithmetic. Every mismatch is listed whether the run passes or fails.

### Oracle

The oracle is written from the SCRUM-10 and SCRUM-11 rules and uses algorithms different from both geofence checkers.

- Circle: the central angle from the 3D chord between unit vectors on a sphere of mean radius 6,371,008.8 m. Distance below the radius is `INSIDE`. A distance within 1 µm of the radius is undecided, because the chord formula cannot settle it. The generator never produces an undecided case.
- Four-point: unwrap longitude along each edge by its shortest displacement, choose a diagonal that lies inside the shape, split it into two triangles, and test the point against each triangle with orientation signs. All arithmetic uses exact rationals built with `BigInt` from each coordinate's shortest round-trip decimal. A point with no equivalent longitude in the unwrapped interval is `OUTSIDE`. Vertices and edge points are `INSIDE`.

### Generator

- A seeded pseudo-random generator written for the harness drives every choice. The seed is an unsigned 32-bit integer. When none is given, the run draws one and prints it.
- Circle positions come from the spherical destination formula at a chosen distance and bearing. The generator checks that the oracle's distance is within 1e-6 m of the intended distance and resamples otherwise.
- Four-point vertices use seven decimal places. Shapes are star-shaped around their center: consecutive vertices are 65° to 165° apart. A concave shape gets one vertex much closer to the center than the others. The generator rejects shapes with collinear consecutive vertices. Exact edge points are built as decimal strings with at most 15 significant digits, so their JSON numbers keep the same decimal value.
- The generator labels each case with the oracle and checks that the label matches the category's intent. Near-boundary four-point positions take their label from the oracle.

### Independence

The oracle, the generator, and the report module import only Node built-ins and each other. No module in the reliability harness imports a backend geofence module. A unit test reads the harness sources and fails on any other import. The runner may import the application module and the database, pairing, and seeding helpers that the HTTP E2E suites use.

### Commands and configuration

- A dedicated Vitest configuration and npm script, `test:reliability`, run the full measurement. `CLMS_RELIABILITY_SEED` sets the seed and `CLMS_RELIABILITY_CASES` sets the case count, defaulting to 10,000. Invalid values stop the run with an error naming the variable.
- The HTTP E2E suite runs 200 cases with a fixed seed and expects no mismatches.
- The report prints the seed, the case count per shape and category, both rates with their counts, and every mismatch.

## Testing Decisions

A good test exercises behavior the team relies on: the oracle's labels for known positions, the generator's determinism and proportions, the report's arithmetic, and end-to-end agreement through HTTP. It never asserts on backend geometry internals.

Prior art: the [geofence HTTP suite](../../backend/test/circular-geofence.e2e-spec.ts) for the app, clock, pairing, and webhook setup, and the [secondary checker unit tests](../../backend/src/geofences/secondary-geofence-checker.spec.ts) for reference geometry cases.

Run each slice in order. Observe a failing assertion for the new behavior, implement the smallest change, and rerun to green before starting the next slice.

| Slice | Observable completion criteria |
| --- | --- |
| 1. Oracle | Unit tests label interior, exterior, and boundary circle positions, including an antimeridian circle and a polar circle. Points on the boundary of an equatorial circle through one degree of longitude are undecided. They label every SCRUM-11 four-point reference case: diagonal edge, vertices, concave, straight-through vertex, antimeridian, and smallest decimal scale. |
| 2. Independence | A unit test fails when a harness module imports anything outside the allowed set and passes on the current harness. |
| 3. Generator | The same seed yields identical cases, and different seeds differ. The category proportions match the table exactly. Every four-point shape passes the oracle's validity checks. Every circle position is at least 1 mm from the boundary, and every label matches its category. |
| 4. Report | Given synthetic observations, the report computes both rates, applies the 99.9% threshold at its boundary, lists every mismatch, and lists false alerts. |
| 5. HTTP run | The E2E suite drives 200 fixed-seed cases through the API with no mismatches and no harness errors. A rejected save stops the run as a harness error. |
| 6. Full run | `test:reliability` runs 10,000 cases, prints the seed and both rates, and passes. Invalid configuration values stop the run. |

After all slices are green, run lint, typecheck, unit tests, HTTP E2E tests, and build from the backend directory, plus the full reliability run. Review the change against repository standards and this spec, fix findings, and rerun the affected checks. Record the command, seed, counts, and rates in the [acceptance checklist](../acceptance/clms-demo-1.md) and the Reliability row of the [Demo 1 traceability table](clms-demo-1.md#requirement-traceability).

## Out of Scope

- Notification delivery for REL-2, which waits for a delivery channel.
- Availability measurement for AV-1 and AV-2.
- Latency under load, which belongs to SCRUM-29.
- Stale, invalid, duplicate, or out-of-order reports, which SR2 tests cover.
- Location quality and plausibility checks, which belong to SCRUM-30.
- Checker timeouts, which the frozen test clock cannot trigger.

## Further Notes

The run measures the software against a model of the world. It cannot detect a plausible but wrong GPS fix. [SCRUM-28](https://clms-ase.atlassian.net/browse/SCRUM-28) tracks acceptance.
