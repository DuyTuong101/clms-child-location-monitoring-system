# SCRUM-17 street map with Leaflet and OpenStreetMap

**Status** `implemented`

## Problem Statement

The child profile page plots the Arduino device's position on a coordinate grid without streets or places. A parent cannot relate the marker to familiar surroundings, and placing a geofence around a real place, such as a classroom, means typing coordinates or guessing them on the grid.

## Solution

Replace the coordinate grid with one interactive street map that uses Leaflet and OpenStreetMap tiles. The map shows the GPS marker for each location status, the saved geofence, and the draft. It keeps pointer and keyboard point picking from [SCRUM-15](scrum-15-geofence-monitoring-website.md). The parent can pan, zoom, and return the map to the latest accepted position.

## User Stories

1. As a parent, I want my child's position drawn on a street map so that I can recognize the nearby streets and places.
2. As a parent, I want to pan and zoom the map so that I can see the surroundings at the scale I need.
3. As a parent, I want one control that returns the map to the latest accepted position so that I can find my child again after exploring.
4. As a parent, I want that control unavailable before any position exists so that it never moves me to a meaningless place.
5. As a parent, I want the map shown without a marker before the first accepted report so that I do not mistake an empty map for a position.
6. As a parent, I want a current-location marker, the coordinates, and the Cloud update time while the location is `FRESH` so that I know how recent it is.
7. As a parent, I want the marker to move when a newer report arrives so that I can follow my child.
8. As a parent, I want the map to stay where I put it when new reports arrive so that my panning and point picking are not interrupted.
9. As a parent, I want a `LAST_KNOWN` marker kept in place with its timestamp and labelled “Last known location” so that I do not take an old position as current.
10. As a parent, I want the map to frame my child's position and saved geofence when I open the profile so that I see both without searching.
11. As a parent, I want a world view when no position or geofence exists yet so that I can navigate to the area I want to protect.
12. As a parent, I want the saved geofence drawn on the street map so that I can see which streets and buildings it covers.
13. As a parent, I want my unsaved draft drawn differently from the saved area, with its points labelled, so that I know what is in effect.
14. As a parent, I want to click a place on the street map to set the selected geofence point so that I can draw around real places.
15. As a keyboard user, I want to pan the focused map with the arrow keys and set the point under a fixed center crosshair with Enter so that I can draw without a pointer.
16. As a screen reader user, I want the map center coordinates announced as I pan so that I know which point Enter will set.
17. As a parent, I want the existing fit controls for the draft, for the location and geofence, and for the world view so that I can reframe the map quickly.
18. As a parent, I want the page to scroll normally with the mouse wheel over the map so that the map does not trap my scrolling.
19. As a phone user, I want the map, its controls, and its attribution to fit a 390 px screen with the page still scrollable so that I can use it on the go.
20. As a parent, I want the marker, coordinates, timestamp, geofence, and point picking to keep working when map tiles fail to load so that a poor connection does not hide my child's status.
21. As a parent, I want the out-of-area banner and the monitoring status to behave as before so that the new map changes nothing about alerts.
22. As a map contributor, I want OpenStreetMap credited visibly on the map so that the data licence is respected.
23. As the CLMS team, I want tile use to follow the OpenStreetMap tile usage policy so that the service does not block the website.

## Implementation Decisions

- **One map.** The street map replaces the coordinate grid entirely and keeps the SCRUM-15 one-map decision: one map shows the marker, the saved geofence, and the draft. Remove the grid and its viewport and projection code. Keep the rendering-independent geometry: circle tracing, saved-geofence boundaries, longitude wrapping, and unwrapping across the antimeridian. Draft parsing and point picking stay unchanged.
- **Libraries.** Use the stable Leaflet 1.9 line with React Leaflet 5, which matches the website's React 19.
- **Map view rules.** Keep tile settings, initial framing, the center target, and the marker label in a module that imports no Leaflet code, so the unit suite can test it without a browser.
- **Tiles.** Follow the [OSMF tile usage policy](https://operations.osmfoundation.org/policies/tiles/). Request tiles from exactly `https://tile.openstreetmap.org/{z}/{x}/{y}.png`. A build can override that URL with `VITE_CLMS_TILE_URL`. Allow zoom levels up to 19, keep Leaflet's default tile buffer, and offer no prefetch or offline mode. Send the browser's default headers and Referrer-Policy, with no cache-busting.
- **Attribution.** Show “© OpenStreetMap contributors” in the bottom-right corner of the map, linked to the [OpenStreetMap copyright page](https://www.openstreetmap.org/copyright). Keep it visible at 390 px.
- **Privacy.** Tile requests reveal the area being viewed, and therefore the child's approximate location, to the OpenStreetMap tile servers. Demo 1 accepts this on localhost. A production deployment needs a contracted tile provider or self-hosted tiles.
- **Framing.** The first time the page knows a position or a saved geofence, frame both once. With neither, show the world at zoom 2. After that, the map moves only on the parent's action, and new reports move just the marker.
- **Controls.** Use Leaflet's zoom buttons. Add “Center on latest location”, which centers the latest accepted position at zoom 16 or closer and is disabled until a position exists. Keep “Fit draft”, “Fit location and geofence”, and “Show world view”. Turn off scroll-wheel zoom and keep double-click zoom and drag or touch panning. Bound the map's height so the page scrolls past it at 390 px.
- **Marker.** Draw a circle marker rather than an image icon. Its style and accessible name distinguish “Current location” from “Last known location”, and `UNAVAILABLE` draws none. The location heading, coordinates, and Cloud update time below the map stay as they are, following the location status table in the [parent API](../api/demo-1-parent-api.md#requests-and-responses).
- **Overlays.** Draw the saved geofence solid and the draft dashed, with draft points labelled C or 1–4. Their accessible names are “Saved geofence” and “Draft geofence”. Unwrap shapes that cross the antimeridian so they draw as one continuous ring, and draw the marker and draft points on the same world copy as the saved geofence.
- **Point picking.** A single click sets the selected geofence point to the coordinates under the pointer, and a double-click only zooms. The map is focusable: the arrow keys pan it, and Enter sets the point under a fixed center crosshair. A polite live region announces “Map center at” with the center coordinates. Picking stays disabled while the geofence loads or a write is pending, as it is now.
- **Unchanged.** Location and geofence polling, freshness, the displayed geofence result, the out-of-area banner, the geofence editor, monitoring controls, and the backend.

## Testing Decisions

Observe red before green for each slice. A good test drives CLMS the way a parent and the phone do and asserts what the API returns and what the page shows. Use the two existing seams:

- The frontend `node:test` suite tests the map view rules and the kept geometry. The tests for the removed grid projection give way to framing and center-target tests. Prior art: the SCRUM-15 geometry tests.
- The browser smoke harness tests everything else. Extend the shared harness to intercept requests matching the policy tile URL through the Chrome DevTools Protocol, fulfil them with a generated 256×256 PNG, record each request, and fail every tile on demand. Every suite then runs without contacting OpenStreetMap. Add a SCRUM-17 smoke script. The SCRUM-13 to SCRUM-16 scripts change their map selectors and keep every behavioral assertion with two exceptions. The SCRUM-14 check that the map expands to include a distant report now asserts the opposite, as framing requires, and centers the marker. The SCRUM-15 script paces arrow keys to Leaflet's pan animation and adds the fit-control, Enter-coordinate, and double-click checks of slice 5. Because the map never pans on its own, marker movement is measured by its on-screen position within the map.

| Slice | Observable completion criteria |
| --- | --- |
| 1. Map view rules | The tile settings give the policy URL, the override, the linked attribution, and maximum zoom 19. Framing covers the position and the saved geofence, or gives the world at zoom 2 without either. The center target is the latest position at zoom 16 or closer. A geofence across the antimeridian frames as one ring in submitted order. |
| 2. Tile interception | Each smoke suite records its tile requests and sends none to OpenStreetMap. A tile failure can be forced for every tile. |
| 3. Location states | Before the first report, the map shows attribution linked to the copyright page, zoom buttons, and no marker. Two `FRESH` reports show the matching coordinates and `<time>` values and move the marker right and up for a north-east report. After expiry, the marker stays in place under “Last known location” with the earlier timestamp. Every tile request uses `https`, the exact host, a `Referer`, and no `no-cache` header. |
| 4. Center and framing | “Center on latest location” is disabled before the first report. After panning away, it returns the marker to the map center. Later reports leave the map view unchanged. Scroll-wheel input leaves the zoom unchanged. |
| 5. Geofence on the street map | The saved and draft geofences appear with their accessible names. A click sets the coordinates under the pointer. Arrow keys and Enter set the announced center coordinates. A double-click zooms in without setting a point. The three fit controls work. Every SCRUM-15 stage passes on the street map. |
| 6. Tiles unavailable | With every tile failing, the marker, attribution, coordinates, timestamp, “Center on latest location”, and point picking still work. |
| 7. Regression and layout | The SCRUM-13, SCRUM-14, and SCRUM-16 suites pass with updated map selectors. At 390 px, the page has no horizontal overflow, the banner stays in the first viewport, and the page scrolls past the map. No coordinate-grid code remains. |

After all slices are green, run the frontend lint, unit tests, build, and all smoke scripts, plus the backend lint, typecheck, unit tests, HTTP E2E tests, and build. Review against repository standards and this specification, fix findings, and rerun affected checks.

### Localhost acceptance

Open the website in one interactive Chrome session with real tiles and drive the three location statuses with controlled GPS through the webhook fixture. Confirm the attribution at 390 px and “Center on latest location”, and draw, save, and reload both geofence shapes on the street map.

Before the Demo 1 recording, rehearse briefly with a real phone through Arduino Cloud, Apps Script, and ngrok, following the [SCRUM-16 live rehearsal](scrum-16-out-of-area-alerts-demo-rehearsal.md#live-rehearsal) setup and cleanup. Pair the phone, watch the marker move, stop reports to see “Last known location”, and walk out of a saved circle and back.

Record the tested revisions and results in a SCRUM-17 section of the [Demo 1 acceptance checklist](../acceptance/clms-demo-1.md). Name frontend `3dd67ed` as the fallback revision for Demo 1.

## Out of Scope

- Vector tiles, satellite imagery, other tile providers, self-hosted tiles, and tile proxies.
- Offline maps, location history trails, and several children on one map.
- Street maps on the dashboard and other routes.
- Address search and reverse geocoding.
- Dragging geofence points or the radius on the map.
- Following the marker automatically.
- Backend changes.

## Further Notes

Deliver in order: this spec, a separate CLMS-FE pull request, then a CLMS pull request that pins the tested frontend revision and records acceptance. CLMS pins the merged frontend once every check and the localhost acceptance pass. The phone rehearsal runs with the SCRUM-16 live rehearsal, and if it fails, the Demo 1 recording falls back to frontend `3dd67ed`. The [SCRUM-17 issue](https://clms-ase.atlassian.net/browse/SCRUM-17) tracks acceptance.
