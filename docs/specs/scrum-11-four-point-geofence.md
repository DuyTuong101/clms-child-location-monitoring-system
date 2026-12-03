# SCRUM-11 four-point geofence monitoring

**Status** `implemented`

## Problem Statement

A circle may cover places a parent wants to exclude or miss places they want to include. Parents need to define the permitted area with four points and replace a saved circle without interrupting monitoring.

## Solution

Let the owner of a child profile save a circle or a four-point geofence through the existing parent API. Use the saved shape to classify accepted GPS positions and report out-of-area alerts.

## User Stories

1. As a parent, I want to save a four-point geofence before pairing a device so that I can prepare monitoring.
2. As a parent, I want the saved points in the order I chose so that I can reload the boundary I drew.
3. As a parent, I want an invalid shape rejected so that I can correct it without losing my saved settings.
4. As a parent, I want to switch between a circle and a four-point geofence so that the configured area fits the places my child can visit.
5. As a parent, I want a position on an edge or vertex to count as inside so that both shapes follow the same boundary rule.
6. As a parent, I want a changed area to take effect when I save it during monitoring so that the response reflects the new boundary.
7. As a parent, I want another way of expressing the same boundary to preserve the current result and alert so that reordering points does not interrupt monitoring.
8. As a parent, I want an ongoing outside episode to retain its opening location and time so that I can identify when the episode started.
9. As a parent, I want access to be limited to the owner of the child profile so that my child's location and settings stay private.
10. As a parent upgrading a Demo 1 database, I want to keep my saved circle, monitoring state, and open alert through restart.

## Implementation Decisions

### Parent API

Use the [Demo 1 parent API handoff](../api/demo-1-parent-api.md#geofence-monitoring) for both wire shapes, the snapshot envelope, monitoring controls, access rules, and errors. Select the strict request shape by `type` and keep [SCRUM-10 circle validation](scrum-10-circular-geofence.md#implementation-decisions).

Each polygon point has only finite numeric `lat` and `lon` fields in the existing GPS ranges of `[-90, 90]` and `[-180, 180]`. Apply the polygon geometry rules below. Reject invalid bodies and invalid geometry with the generic `400` response and preserve the stored configuration, result, and alert.

### Polygon geometry

- Join the submitted points in order with straight segments in longitude and latitude, including the segment from the fourth point back to the first. Accept either direction and any starting vertex. Unwrap longitude along each edge by its shortest displacement. Treat `180°` and `−180°` as equivalent representations. Reject an edge with exactly `180°` of longitude displacement, a boundary that winds around the full longitude cycle, and a vertex at either pole.
- Require four distinct geographic points and a simple boundary with positive area. Reject intersections or touches between nonadjacent edges, overlap between adjacent edges, and zero absolute signed area. Accept concave boundaries. Accept three consecutive collinear points when the boundary continues through the middle point and the shape still meets the other validity rules.
- Use each parsed coordinate's shortest round-trip decimal as an exact value for unwrapping, orientation, signed area, and segment membership. The fixed-point scale covers all such decimals, including `5e-324`, the smallest positive JavaScript number. For an accepted GPS position, test the equivalent longitude in the polygon's unwrapped interval. A position with no equivalent longitude in that interval is `OUTSIDE`. A vertex or a point collinear with an edge and between its endpoints is `INSIDE`. For other points, use ray crossing with a half-open latitude test on edges so that rays through vertices obey the same parity rule. Classify points on either side according to their position, with zero boundary tolerance.
- Compare boundaries for geometric equivalence. A different starting point, reversed order, equivalent antimeridian spelling, or a moved collinear middle point can describe the same boundary. Save the submitted representation and preserve the existing evaluation and open episode when the boundary is equivalent.

### Monitoring and outside episodes

Apply the [SCRUM-10 evaluation and episode rules](scrum-10-circular-geofence.md#implementation-decisions) to both shapes. A save that switches shape is a geometry change in either direction. During monitoring, evaluate that change before returning the save response. Use the same evaluation and episode handling for a configuration change, explicit activation, and GPS accepted under the [webhook ordering rules](../integrations/arduino-gps-webhook.md#report-ordering-and-responses). Select only the containment check by shape.

### SQLite v7

Use the [Demo 1 SQLite ERD](../architecture/demo-1-erd.md#migration-v7) for the v7 schema, transactional replacement, and preservation of v6 circles, results, and open alerts.

## Testing Decisions

Use the existing [circular-geofence HTTP suite](../../backend/test/circular-geofence.e2e-spec.ts) as prior art. Drive the parent routes and Arduino webhook through Vitest and Supertest with fictitious profiles, the sanitized fixture, isolated SQLite files, and controlled clocks. Assert the owner's HTTP response and read the saved state through the owner API. Use SQLite directly to prepare the v6 fixture, verify the one-row invariant, or inject a write failure.

Run each slice in this order. Observe a failing HTTP assertion for the new behavior, implement the smallest change, and rerun to green before starting the next slice.

| Slice | Observable completion criteria |
| --- | --- |
| 1. Upgrade v6 | Open a database with the actual v6 schema. Verify existing circle configurations, disabled and enabled states, stored positions, sessions, and visible and held alerts across upgrade and restart. An accepted outside position restores a held alert with the same ID and opening data. |
| 2. Save and protect both shapes | Save a polygon before pairing and replace either shape with the other. Verify ordered readback and one stored geofence per profile. Exercise owner access, missing or unusable sessions, cross-origin writes, and the identical `404` for another parent's profile or an unknown profile. Read back after denied writes. |
| 3. Reject invalid inputs | Exercise missing or extra points, extra fields, invalid or nonfinite coordinates, duplicate vertices, crossing, touching or overlapping edges, zero area, `180°` edges, a full winding, and polar vertices. Read back the existing shape, result, and alert after rejection. |
| 4. Classify GPS | Feed controlled interior, exterior, exact diagonal edge, vertex, and near-edge exterior positions through the webhook. Include a concave polygon, a straight-through middle vertex, and an antimeridian-crossing polygon. |
| 5. Replace while monitoring | Replace a circle with a polygon and cover the reverse direction. Check immediate evaluation with usable GPS, retaining and closing an existing alert, and opening an alert when the new shape classifies the position as outside. Check missing or stale GPS and both recovery outcomes. Verify equivalent boundary saves preserve the stored evaluation and alert even after GPS has aged. |
| 6. Exercise the episode and transaction lifecycle | Enable with an already outside position. Verify repeated outside reports, reentry, a new exit, disabling, and reenabling. Check that ignored or rejected reports preserve the current state. Exercise concurrent accepted reports and write failure with retry to verify consistent position, result, and alert state. |

After all slices are green, run the Backend CI checks from the backend directory. Run lint, typecheck, unit tests, HTTP E2E tests, and build. Review the change against both repository standards and this specification, fix findings, and rerun affected checks. Record observed results in the [backend acceptance checklist](../acceptance/clms-demo-1.md).

## Out of Scope

- Automatic transition to `UNKNOWN` due to elapsed time belongs to [SCRUM-12](https://clms-ase.atlassian.net/browse/SCRUM-12).
- Frontend integration and website rehearsal follow SCRUM-12 under the [Demo 1 plan](clms-demo-1.md#frontend-integration-after-scrum-12).

## Further Notes

The approved starting revision is `aa8c5bd` on `main`, verified by [Backend CI](https://github.com/DuyTuong101/clms-child-location-monitoring-system/actions/runs/46972761221). The [SCRUM-11 issue](https://clms-ase.atlassian.net/browse/SCRUM-11) tracks acceptance.
