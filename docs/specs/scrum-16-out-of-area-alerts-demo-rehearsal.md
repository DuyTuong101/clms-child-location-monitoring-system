# SCRUM-16 out-of-area alerts and the Demo 1 rehearsal

**Status** `ready-for-human`

## Problem Statement

The child profile page shows “Outside zone”, but not the out-of-area alert carried in the geofence snapshot. A parent cannot see which child left, where, or when, and cannot tell one outside episode from the next. The integrated website has not yet been rehearsed with real phone GPS through Arduino Cloud.

## Solution

Show the current out-of-area alert as a banner at the top of the child profile page, driven by the geofence snapshot the page already reads. Then rehearse Demo 1 on localhost with two fictitious parents and one phone sending GPS through Arduino Cloud, and record the tested revisions and observed results.

## User Stories

1. As a parent, I want a banner at the top of my child's profile when CLMS confirms my child is outside the geofence so that I notice it without scrolling.
2. As a parent, I want the banner to name the child and give the position and Cloud update time that opened the alert so that I can respond.
3. As a parent, I want one banner per outside episode, unchanged while further outside reports move the marker, so that repeated reports do not look like new exits.
4. As a parent, I want the banner to clear when a valid report places my child inside so that I know the episode ended.
5. As a parent, I want the next exit to show a new banner with its own position and time so that I can distinguish episodes.
6. As a parent, I want `Unknown`, the last known marker, and its timestamp in place of the banner while GPS has expired so that I do not take a stale alert as current.
7. As a parent, I want the same alert back when the next valid report is still outside so that a reporting gap does not look like a new exit.
8. As a parent, I want the banner hidden while the page cannot refresh so that an old result is not presented as current.
9. As a parent, I want turning monitoring off to clear the banner, and turning it on while my child is outside to show a new alert, so that the banner follows my setting.
10. As a parent, I want a saved geofence that contains my child to clear the banner immediately so that the page reflects the area in effect.
11. As a parent, I want to see alerts only for my own child profiles so that location data stays private.
12. As a screen reader user, I want each new alert announced so that I learn of an exit without looking.
13. As a phone user, I want the banner to fit a 390 px screen.
14. As a member of the demo team, I want to rehearse pairing, both geofence shapes, monitoring, exit and return, GPS expiry and recovery, and denied cross-parent access with a real phone so that the recorded demo shows working behavior.

## Implementation Decisions

- Read alerts from the existing two-second geofence snapshot poll and from the snapshot returned by each geofence or monitoring write. Identify the banner by `activeAlert.id`, as documented in the [parent API](../api/demo-1-parent-api.md#geofence-monitoring). The backend already holds, closes, and restores alerts as defined by [SCRUM-10](scrum-10-circular-geofence.md) and the [SCRUM-12 recovery rules](scrum-12-gps-expiry.md#implementation-decisions), so the backend stays unchanged.
- Show the banner exactly when the page displays “Outside zone” and the snapshot carries an `activeAlert`. The displayed result keeps the [SCRUM-15 rule](scrum-15-geofence-monitoring-website.md#implementation-decisions): a failed refresh or an expired position displays `Unknown`, which hides the banner. Keep this rule in one rendering-independent function that feeds both the status badges and the banner.
- Place the banner on the child profile route only, directly under the page header and above the name and pairing cards. The dashboard and other routes keep their current behavior.
- Fill the banner from the profile's display name and `activeAlert.location`. Format `updatedAt` with the existing timestamp formatter and label it as the time the alert's position was reported. Key the banner element by the alert ID so that a new alert is announced as an alert. The visible text states the child, position, and time. The outside episode alone controls the banner, so it has no dismiss control.
- Reject a snapshot whose `activeAlert.childId` differs from the requested child, as the client already does for the snapshot's `childId`.
- Selectively port the alert child check, the `OUTSIDE`-only alert rule, and the banner styling from the unmerged CLMS-FE PR #7. Keep the freshness handling already on the frontend `main` branch.
- Describe status with the existing “Monitoring on/off” and “Inside zone”, “Outside zone”, or “Unknown” labels. The banner reports facts only, keeping reassurance wording such as “safe” off the page.
- For the live rehearsal, run ngrok in front of the Caddy filter from the [webhook runbook](../integrations/arduino-gps-webhook.md#run-the-live-demo-receiver-on-windows) so that only the webhook path is public. Record the ngrok variant in that runbook.

## Testing Decisions

Observe red before green for each slice. A good test drives CLMS the way a parent and the phone do and asserts what the API returns and what the page shows. Internal functions and component state are covered only through that behavior. Use the two existing seams:

- The frontend `node:test` suite with a stubbed `fetch` tests the alert ownership check in the request wrapper. Prior art: the SCRUM-15 geofence request tests.
- A SCRUM-16 browser smoke script on the existing harness tests everything else: compiled backend, isolated SQLite, Vite on `http://localhost`, headless Chrome, seeded fictitious parents, CLI pairing codes, and controlled GPS through the webhook fixture. Prior art: the SCRUM-15 smoke script. Its expiry, failed-refresh, and monitoring stages cover the visibility rule.

| Slice | Observable completion criteria |
| --- | --- |
| 1. Alert ownership | A snapshot whose alert names another child is rejected as a mismatched response. |
| 2. Open and hold | Controlled outside GPS shows one banner at the top with the child, position, and time from the API alert. Two further outside reports move the marker and leave the API alert ID and the banner text unchanged. |
| 3. Return and next exit | An inside report clears the banner and shows “Inside zone”, and the API returns no alert. The next outside report shows a banner with a new ID, position, and time. |
| 4. Expiry and recovery | With reports stopped while outside, the page shows `Unknown`, no banner, and the marker under “Last known location” with its timestamp. The next valid outside report restores the banner with the original ID, position, and time. |
| 5. Controls and degradation | A failed snapshot refresh hides the banner while the API still returns `OUTSIDE`. Saving a geofence that contains the position clears the banner from the save response. Disabling monitoring clears it. Enabling again while outside shows a new ID. |
| 6. Access, layout, and regression | The other parent sees the unavailable state with no banner and receives `404` for the geofence read. At 390 px the banner sits in the first viewport without horizontal overflow. The page text never includes the word “safe”. The SCRUM-13, SCRUM-14, and SCRUM-15 smoke scripts still pass. |

After all slices are green, run the frontend lint, unit tests, build, and all smoke scripts, plus the backend lint, typecheck, unit tests, HTTP E2E tests, and build. Review against repository standards and this specification, fix findings, and rerun affected checks.

### Live rehearsal

Rehearse on the frontend revision CLMS will pin and the backend from CLMS `main`, with a fresh SQLite file, a synchronized clock, two fictitious parents in separate Chrome profiles, and the phone relayed through Arduino Cloud, Apps Script, and ngrok.

1. Confirm the tunnel returns the generic `404` for `GET /children` and for a webhook POST with a dummy token.
2. Pair the phone through the website with a CLI-issued code and confirm the pairing after reload. Confirm the marker appears and its Cloud timestamps advance.
3. Measure GPS drift in the classroom: leave the phone at the seat for about a minute and note the largest spread of reported positions as the drift distance. Note the position at the spot outside the room where the presenter will stand, as far beyond the door as the corridor allows.
4. Type or pick on the map a small circle's center, and type its radius, so that the boundary lies between the seat and the outside spot, at least the drift distance from each. Turn monitoring on and confirm “Inside zone” holds for about 30 seconds.
5. Walk to the outside spot. Confirm one banner, and read `activeAlert.id` from the geofence API in a second tab. Confirm further reports keep the banner and ID. Walk back and confirm the banner clears, then walk out again and confirm a new ID.
6. While outside, lock the phone or move IoT Remote to the background, or pause Data Forwarding if reports continue. Confirm `Unknown`, no banner, and the last known marker with its timestamp. Resume while still outside and confirm the same ID returns.
7. Turn monitoring off and confirm the banner clears. Turn it on while outside and confirm a new ID.
8. Replace the circle with a four-point geofence that has one side along the classroom wall or door, at least the drift distance from the seat and the outside spot. Repeat the exit and return.
9. Sign in as the other parent. Confirm only their profile is listed, the first profile's URL shows the unavailable state with no banner, and its geofence, location, and pairing reads return `404`.
10. Disable forwarding, stop ngrok and Caddy, close the session holding the token, and delete the database.

When drift prevents a reliable walk, move the saved geofence away from the stationary phone and back to produce the exit and return, and record that the fallback was used. Record every unintended switch between `INSIDE` and `OUTSIDE` as observed.

Record the tested revisions and results in a SCRUM-16 section of the [Demo 1 acceptance checklist](../acceptance/clms-demo-1.md). Note whether each alert ID was the same or new, and record the measured drift, shape sizes, and exit method. Omit credentials, complete URLs, coordinates, Arduino IDs, and alert IDs. Mark the earlier pending website and live rehearsal rows that this rehearsal completes. Update the SR1 row in the [Demo 1 traceability table](clms-demo-1.md#requirement-traceability) with the demo coverage verified on the website.

## Out of Scope

- Alert history, read and unread state, and dismissal.
- Web Push, email, SMS, and alert delivery with the website closed.
- Banners or geofence polling on the dashboard and other routes.
- Durable monitoring-interruption warnings and the proposed one-second warning deadline from SR1.
- The Leaflet and OpenStreetMap basemap, which belongs to [SCRUM-17](https://clms-ase.atlassian.net/browse/SCRUM-17).
- Backend changes.

## Further Notes

Frontend work landed in [CLMS-FE PR #13](https://github.com/giabao182/CLMS-FE/pull/13), merged at `3dd67ed`. CLMS pins that revision and records the localhost acceptance. The live rehearsal with a real phone remains for the demo team. The [SCRUM-16 issue](https://clms-ase.atlassian.net/browse/SCRUM-16) tracks acceptance.
