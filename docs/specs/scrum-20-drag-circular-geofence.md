# SCRUM-20 drag a circular geofence on the street map

**Status** `ready-for-agent`

## Problem Statement

A parent can shape a **circular geofence** on the street map only by clicking to set its center and typing the radius in meters. Fitting the circle around a real place, such as a school yard, means guessing a number, saving, looking at the map, and trying again. On a phone, typing coordinates and radii is slower still.

## Solution

The street map shows two handles on the circle: a center handle and an edge handle. Dragging the center handle moves the circle; dragging the edge handle changes its radius. The center and radius fields follow every drag, and typing in the fields moves the handles, so the parent can still set exact values. Dragging changes only the draft. The parent saves it with the existing Save button and geofence API, and leaving without saving keeps the saved geofence. Dragging works with a mouse and by touch at 390 px without panning the map.

## User Stories

1. As a parent, I want a center handle on my circle so that I can move the whole circle by dragging it.
2. As a parent, I want an edge handle on my circle so that I can make it larger or smaller by dragging it.
3. As a parent, I want the center fields to update while I drag the center handle so that I can see the exact coordinates I am choosing.
4. As a parent, I want the radius field to update while I drag the edge handle so that I can see the size in meters as I go.
5. As a parent, I want a dragged radius shown in whole meters greater than zero so that the value is readable and always valid.
6. As a parent, I want the edge handle to move with the circle when I drag the center so that both handles always sit on the shape I am editing.
7. As a parent, I want the edge handle to stay where I released it on the circle so that the map does not jump after a drag.
8. As a parent, I want typing a center or radius to move the handles so that the map and fields always agree.
9. As a parent, I want to type exact values after dragging so that I can fine-tune the circle.
10. As a parent, I want handles on my saved circle before I change anything so that I can adjust the existing allowed area directly.
11. As a parent, I want my first drag to turn the circle into a dashed draft while the saved area stays filled so that I can see what is in effect and what I am changing.
12. As a parent, I want clicking the map to set the circle's center and fill a 100 m radius when none is entered so that I can create an allowed area without typing.
13. As a parent, I want a radius I already entered kept when I click a new center so that clicking only moves the circle.
14. As a parent, I want dragging never to save so that an accidental drag cannot change the allowed area that monitoring uses.
15. As a parent, I want Save to store the dragged circle so that monitoring uses the shape I see.
16. As a parent, I want reloading after Save to show the dragged circle as the saved allowed area so that I know it was stored.
17. As a parent, I want leaving the page without saving to keep the previous saved allowed area so that an unfinished edit has no effect.
18. As a parent, I want Discard changes to put the handles back on the saved circle so that I can start over.
19. As a phone user, I want to drag the handles with my finger at 390 px without the map panning so that the circle moves and not the map.
20. As a phone user, I want handles large enough to hit with a finger so that I do not miss them.
21. As a parent, I want the handles locked while the allowed area loads or a save is pending so that I cannot edit a shape that is being replaced.
22. As a keyboard user, I want to set the center and radius through the fields and the existing Enter-at-crosshair picking so that I can do everything without a pointer.
23. As a keyboard user, I want the handles left out of the tab order so that tabbing does not stop on controls that do nothing with the keyboard.
24. As a screen reader user, I want the map instructions to mention the handles and point me to the fields so that I know both ways to shape the circle.
25. As a parent, I want the four-point editor to behave as before so that this change does not disturb it.
26. As a parent, I want monitoring, the geofence result, and the out-of-area banner unchanged so that drawing a circle changes nothing until I save.

## Implementation Decisions

- **Frontend only.** The backend and the parent API stay unchanged: the geofence API already accepts any finite center and radius greater than zero. CLMS changes this spec, the Demo 1 acceptance checklist, and the frontend pin.
- **Circle handles.** In Circle mode, whenever the draft parses to a valid **circular geofence**, the map shows a center handle at the center and an edge handle on the circle. When the draft is unchanged, the handles sit on the saved circle and only the saved area is drawn. The first drag marks the draft as changed, which draws the dashed draft and leaves the saved area filled, as editing does today. With an invalid draft or in Four-point mode the map shows no handles.
- **Handle rendering.** Draw each handle as a draggable Leaflet marker with a token-styled icon and a hit area of at least 44 px. Leaflet ignores map drags while a marker drag is active, which keeps the map still during a touch drag. Handles take no keyboard focus, carry no accessible name, and are hidden from assistive technology. Each handle consumes its own clicks, so a tap on a handle never reaches map picking. The edge handle stacks above the center handle, so a radius dragged down to the center can be dragged out again. The center handle shows the `move` cursor and the edge handle `grab`; both show `not-allowed` while locked.
- **Center drag.** Dragging the center handle sets the draft center to the handle position, rounded to six decimal places like map picking, on every drag event. The radius stays as typed or dragged. Longitudes wrap into −180 to 180 as map picking does.
- **Edge drag.** Dragging the edge handle sets the radius to the great-circle distance from the draft center to the handle, rounded to the nearest whole meter and at least 1 m, on every drag event. The center stays. The edge handle starts due east of the center and keeps the bearing where the parent last released it, including while the radius is briefly empty or the shape is switched, until the draft is saved, discarded, or replaced by a newer saved geofence, which return it to due east. The bearing is display state only and is never saved.
- **Fields stay the source.** The center and radius fields remain the draft. A drag writes the fields; the handles and dashed circle always follow the parsed fields. Typed radii keep accepting decimals as today, and validation and error text stay unchanged.
- **Map click.** A click or Enter at the crosshair in Circle mode sets the center as today. When the radius field is empty or invalid, the same pick fills 100 m.
- **Pure rules.** Keep the drag rules free of Leaflet so the unit suite can run them: the radius for a dragged edge position, the edge handle position for a center, radius, and bearing, the rounding, and the 100 m default.
- **Locking.** Handles stop dragging under the same condition that disables map picking: while the allowed area loads or a write is pending.
- **Saving.** Dragging never calls the API. Save, Discard changes, and leaving the page behave as today.
- **Instructions.** The map instructions add that in Circle mode the center handle moves the circle and the edge handle changes the radius, and that the fields set exact values.
- **Design system.** The handles take colours, border, and shadow from tokens; add any new token to the token file first. The map section of the design system document names the handles.

## Testing Decisions

Observe red before green for each slice. A good test drives the website the way a parent does and asserts what the page shows and what the API stores. Use the two existing seams:

- The frontend `node:test` suite tests the pure drag rules. Prior art: the SCRUM-15 draft and the SCRUM-17 map view tests.
- The browser smoke harness tests everything else. Add a SCRUM-20 smoke script on the shared harness, which already intercepts OpenStreetMap tiles. It drags with Chrome DevTools Protocol mouse and touch input, reads handle positions on screen, and reads the saved geofence through the parent API.

| Slice | Observable completion criteria |
| --- | --- |
| 1. Drag rules | The unit suite gives the whole-meter radius for an edge position at a known distance, at least 1 m for an edge on the center, the edge position for a center, radius, and bearing, and 100 m for an empty or invalid radius after a pick. |
| 2. Center drag | A saved circle shows both handles. Dragging the center handle with the mouse updates the center fields during the drag and moves both handles and the dashed draft. The saved area stays drawn. No geofence write reaches the API. |
| 3. Edge drag | Dragging the edge handle away from the center raises the radius field to a whole number, and dragging it toward the center lowers it, never below 1. The center fields stay unchanged. An edge handle over the center handle is the one on top, and tapping either handle without dragging changes nothing. |
| 4. Fields to handles | Typing a center moves both handles to the matching screen position; typing a radius moves the edge handle, and clearing and retyping it keeps the edge handle's bearing. Clicking the map with an empty radius fills 100 and shows both handles. Four-point mode shows no handles. |
| 5. Save and leave | Save after dragging stores the dragged center and radius, and a reload shows them as the saved circle. Dragging, then leaving and returning, shows the previous saved circle. Discard changes returns the handles to the saved circle. |
| 6. Touch at 390 px | At a 390 px viewport, a touch drag on the center handle and on the edge handle changes the fields while the map center stays the same. |
| 7. Regression | The SCRUM-13 to SCRUM-19 smoke suites and the unit suite pass. Handles are locked while a save is pending. |

After all slices are green, run the frontend lint, unit tests, build, and every smoke script, plus the backend lint, typecheck, unit tests, HTTP E2E tests, and build. Review against repository standards and this specification, fix findings, and rerun affected checks.

### Localhost acceptance

In one interactive Chrome session with real tiles, drag a circle around a real place, save, reload, and confirm the saved circle. Repeat at 390 px with touch emulation. Record the tested revisions and results in a SCRUM-20 section of the [Demo 1 acceptance checklist](../acceptance/clms-demo-1.md).

## Out of Scope

- Dragging the points of a **four-point geofence**.
- Keyboard-operable handles; the fields and crosshair picking remain the keyboard path.
- Any backend, parent API, or database change, and any radius limit beyond the existing greater-than-zero rule.
- A prompt when leaving the page with an unsaved draft.
- Automatic saving.

## Further Notes

[SCRUM-17](scrum-17-street-map.md) supplies the street map, map picking, and draft overlay; [SCRUM-19](scrum-19-design-system.md) supplies the tokens and shared components the handles use. SCRUM-21 and SCRUM-22 change CLMS-FE in parallel, so the frontend pull request rebases on the latest frontend `main` before merge, and the CLMS pin follows the merged frontend commit.
