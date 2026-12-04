# SCRUM-15 geofence and monitoring controls on the Demo 1 website

**Status** `implemented`

## Problem Statement

The backend can save a circular or four-point geofence and report the monitoring result, but the Demo 1 website cannot. A parent has no way to define the permitted area for their child profile, correct a rejected shape, or turn monitoring on and off from the browser.

## Solution

Add geofence editing and monitoring controls to the existing child profile page. The parent picks points on the coordinate map or types coordinates, saves the shape through the [parent API](../api/demo-1-parent-api.md#geofence-monitoring), and sees the saved area, the monitoring setting, and the server's geofence result. The page keeps that result current while it is open.

## User Stories

1. As a parent, I want to see whether my child profile has a saved geofence when I open the profile so that I know whether monitoring can start.
2. As a parent, I want the saved area drawn on the same map as the GPS marker so that I can compare the position with the area.
3. As a parent, I want to choose between a circular geofence and a four-point geofence so that the area fits the places my child visits.
4. As a parent, I want to pick a circle's center on the map and enter its radius in meters so that I can describe a round area.
5. As a parent, I want to pick four points on the map in order so that I can describe a four-sided area.
6. As a parent, I want to type or adjust each coordinate so that I can place points precisely or without a pointer.
7. As a keyboard user, I want to move a map cursor and select a point with the keyboard so that I can draw without a mouse.
8. As a parent, I want my unsaved draft drawn differently from the saved area so that I know what is in effect.
9. As a parent, I want to discard a draft and return to the saved area so that I can abandon an edit.
10. As a parent, I want to save before pairing a device so that I can prepare monitoring in advance.
11. As a parent, I want the saved shape and point order after reload so that I can trust what was stored.
12. As a parent, I want to replace a circle with a four-point geofence and the reverse so that I can change the shape.
13. As a parent, I want obvious input mistakes caught before sending so that I can fix them quickly.
14. As a parent, I want a clear message when the server rejects a shape so that I know which rules to follow.
15. As a parent, I want the previously saved area to remain visible and in effect after a rejection so that a mistake does not remove protection.
16. As a parent, I want to turn monitoring on only after a geofence is saved so that the control explains what it needs.
17. As a parent, I want the monitoring setting and result returned by the server shown as soon as I change it so that I know what CLMS is doing.
18. As a parent, I want `UNKNOWN` shown when monitoring is on without a usable position, including before pairing, so that I do not mistake missing data for safety.
19. As a parent, I want the result to update while the page is open so that a later exit, return, or GPS expiry is visible.
20. As a parent, I want the result to fall back to `UNKNOWN` when the page cannot refresh so that a stale result is not presented as current.
21. As a parent, I want a saved change to take effect in the result immediately while monitoring is on.
22. As a parent, I want only my own child profiles' geofences and monitoring visible and editable so that the settings stay private.
23. As a parent, I want an expired session to return me to sign-in so that I can continue safely.
24. As a phone user, I want the controls to fit a 390 px screen so that I can manage monitoring on the go.

## Implementation Decisions

- Place the controls on the child profile route from [SCRUM-13](scrum-13-parent-website-access.md). Keep the other placeholder routes unavailable. The geofence and monitoring section works whether or not a device is paired. Pairing and location behavior from SCRUM-14 stays unchanged.
- Use one coordinate map for the GPS marker, the saved geofence, and the draft. Keep projection, circle tracing, and antimeridian handling in a rendering-independent geometry module so that [SCRUM-17](https://clms-ase.atlassian.net/browse/SCRUM-17) can replace the SVG map with a street map.
- Selectively port the geofence types, request wrappers, geometry, interactive map, and editor from the unmerged frontend integration branch in CLMS-FE PR #7. Adapt them to the request client, session handling, and page structure already on the frontend `main` branch.
- Check only required fields, finite numbers, coordinate ranges, a positive radius, and four points before sending. The backend is the single authority for four-point geometry under [SCRUM-11](scrum-11-four-point-geofence.md#polygon-geometry). Its `400` carries no detail, so the website shows one message that summarizes the shape rules, keeps the draft for correction, and keeps showing the saved area.
- Apply the snapshot from every successful save or monitoring change immediately. Disable the monitoring switch without a saved geofence and explain `409` if the server still returns it.
- Read the geofence snapshot every two seconds alongside the location poll. When a refresh fails or the latest position has passed its server-time freshness deadline, show `UNKNOWN` instead of the last result. On `401`, return to sign-in. On `404`, show the unavailable profile state.
- Show the monitoring setting and result with the existing status labels: “Monitoring on/off” and “Inside zone”, “Outside zone”, or “Unknown”. Leave `activeAlert` for the SCRUM-16 banner.

## Testing Decisions

- Observe red before green for each slice. Test the request wrappers and geometry with the frontend `node:test` suite by stubbing `fetch`. Test user-visible behavior with a SCRUM-15 browser smoke script on the existing harness: compiled backend, isolated SQLite, Vite on `http://localhost`, headless Chrome, seeded fictitious parents, CLI pairing codes, and controlled GPS through the webhook fixture.
- Prior art: the SCRUM-13 and SCRUM-14 smoke scripts and the geofence flow in the PR #7 smoke script.

| Slice | Observable completion criteria |
| --- | --- |
| 1. Request wrappers | Read, save, and monitoring requests use the documented paths, methods, and bodies. A snapshot for another child is rejected. A protected `401` expires the session. `409` has its own message. |
| 2. Load the saved area | The geometry traces circles and four-point boundaries across the antimeridian. A profile without a geofence says so. A geofence saved through the API appears on the map and in the editor after reload. |
| 3. Save a circle | Pointer and keyboard selection set the center. A saved circle survives reload. A zero radius is rejected without a request. |
| 4. Save and replace four points | Four points survive reload in order. Replacing a circle with four points and back leaves one geofence. |
| 5. Server rejection | Self-intersecting and duplicate-point shapes reach the server, show the rejection message, and leave the saved area drawn and returned by the API. |
| 6. Monitoring | The switch is disabled without a geofence. Enabling without GPS shows `Unknown`. Controlled inside and outside GPS show the matching result. Disabling shows monitoring off. |
| 7. Refresh and degradation | Stopping GPS shows `Unknown` without user action. A failed snapshot refresh shows `Unknown`. A save during monitoring shows the result from the save response. An expired session returns to sign-in. |
| 8. Access and layout | Another parent gets the unavailable state and cannot change the geofence or monitoring. The page has no horizontal overflow at 390 px. SCRUM-13 and SCRUM-14 smoke checks still pass. |

After all slices are green, run the frontend lint, unit tests, build, and all smoke scripts, plus the backend lint, typecheck, unit tests, HTTP E2E tests, and build. Review against repository standards and this specification, fix findings, and rerun affected checks. Record the tested revisions and results in the [Demo 1 acceptance checklist](../acceptance/clms-demo-1.md).

## Out of Scope

- The out-of-area banner and the Demo 1 rehearsal belong to [SCRUM-16](https://clms-ase.atlassian.net/browse/SCRUM-16).
- The Leaflet and OpenStreetMap basemap belongs to [SCRUM-17](https://clms-ase.atlassian.net/browse/SCRUM-17).
- Deleting a geofence, convexity or maximum-size rules, and detailed backend validation errors.
- Removing the earlier mock geofence screens and types.

## Further Notes

Frontend work landed in [CLMS-FE PR #12](https://github.com/giabao182/CLMS-FE/pull/12) from `main` at `2a3070f`. CLMS pins the tested frontend revision. The [SCRUM-15 issue](https://clms-ase.atlassian.net/browse/SCRUM-15) tracks acceptance.
