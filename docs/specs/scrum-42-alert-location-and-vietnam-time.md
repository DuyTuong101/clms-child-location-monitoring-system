# SCRUM-42 location in fallback emails and warnings, and one Vietnam time format

**Status** `approved`

## Problem Statement

Answer 1.3.3 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) says an out-of-area alert identifies the child and gives "the reported location and its timestamp so that the parent can understand and respond". The browser push from [SCRUM-22](scrum-22-push-alerts.md) does this. The [SCRUM-35](scrum-35-fallback-email.md) **fallback email** that replaces it when push fails gives only the time and a profile link, so a parent who learns about the alert by email has to open the website to see where the child is. The **monitoring interruption warning** gives no position in either channel, although the last known position is where a parent would start looking.

Times also read differently by channel. The website and browser notifications show `1 Jan 2026, 10:04:05 (GMT+7)`, and the emails show `2026-01-01 03:04:05 UTC`. A parent in Vietnam has to convert the email time.

## Solution

The out-of-area fallback email gives the position that opened the alert as coordinates and an OpenStreetMap link. The warning's push and email give the child's last known position, with the link in the email. Every time a parent reads, on the website, in a browser notification, or in an email, reads `01 Jan 2026, 14:03:22` in Vietnam time. Values that code reads keep their current form.

## User Stories

1. As a parent who gets an out-of-area alert by email, I want the coordinates where the alert started so that I know where my child was without opening the website.
2. As a parent reading an alert email on my phone, I want a map link to that position so that one tap shows it on a map.
3. As a parent, I want the email and the browser notification to give the same position so that both channels tell the same story.
4. As a parent whose child's location updates stopped, I want the last known position in the browser notification so that I know where to start looking.
5. As a parent whose child's location updates stopped, I want the last known position and a map link in the email so that I can act from my inbox.
6. As a parent whose child never sent a location, I want the warning to say no location has been received, with no position, so that I am never shown a made-up place.
7. As a parent, I want the warning's position to be the one that was current when updates stopped so that a later change cannot move it.
8. As a parent, I want every date to read like `01 Jan 2026` so that day and month are never confused.
9. As a parent, I want every time in the 24-hour clock with seconds so that I can tell updates a few seconds apart.
10. As a parent in Vietnam, I want every time in Vietnam time so that I never convert from UTC.
11. As a parent, I want the website, browser notifications, and emails to use the same format so that I can compare times across them.
12. As a parent, I want the email subject unchanged so that my mail filters keep working.
13. As a developer, I want API timestamps, database values, logs, and the Arduino webhook unchanged so that clients, stored data, and tests keep working.
14. As a developer, I want one formatter in each codebase so that a format change is a one-place edit.
15. As a reviewer, I want the 1.3.3 row of the Demo 1 traceability updated with these results so that the safety argument cites the email as well as push.

## Implementation Decisions

### Display time

- Every parent-facing time reads `DD Mon YYYY, HH:mm:ss`, for example `01 Jan 2026, 14:03:22`: a two-digit day, the English three-letter month (`Jan` to `Dec`, always `Sep`), the four-digit year, a comma, and a 24-hour clock with seconds. It is in Vietnam time (`Asia/Ho_Chi_Minh`, UTC+7, no daylight saving) and carries no zone label.
- The formatter builds the text from numeric date parts and its own month names, so the output does not depend on a runtime's locale data. A time that cannot be read shows `Unavailable timestamp` on the website, as today.
- One formatter in the backend, used by the fallback email. One formatter in CLMS-FE, used by every page and by the service worker.
- Unchanged: ISO 8601 UTC timestamps in API JSON and push payloads, epoch milliseconds in SQLite, log lines, the Arduino webhook contract, and the `datetime` attribute of each `<time>` element.

### Location text

- Coordinates appear as the stored latitude and longitude, `<lat>, <lon>`, exactly as the push already shows them.
- The map link is `https://www.openstreetmap.org/?mlat=<lat>&mlon=<lon>#map=17/<lat>/<lon>`, which opens OpenStreetMap with a marker at the position. It uses the website's map provider and adds no new third party. Opening it sends the position to OpenStreetMap, as viewing the website's map tiles already does.

### Out-of-area fallback email

This reverses SCRUM-35 user story 10 and its "no coordinates" rule. SCRUM-35 kept location out of inboxes; Answer 1.3.3 requires the alert to carry it, and the email is the alert for a parent whom push cannot reach. The subject is unchanged. The body is:

```text
<child name> was outside the allowed area at <time>.

Location when the alert started: <lat>, <lon>
Map: <map link>

CLMS could not deliver this alert to your browser.

Open <child name>'s profile: <website>/dashboard/children/<child-id>
```

The position and time are those of the report that opened the alert, already stored on the **alert notification**.

### Monitoring interruption warning

- A **monitoring interruption warning** stores the latitude and longitude of the child's latest accepted position when it opens, beside the time it already stores. Both are null when no position was ever accepted.
- The next migration adds both columns and fills them for existing warnings from the child's latest location when its update time equals the warning's stored time. Other warnings keep null and show no position.
- The push payload gains `lat` and `lon`, both null when there is no position: `{"kind":"GPS_LOSS","warningId":"<id>","childId":"<id>","childName":"Demo Child A","lastUpdatedAt":"<ISO>","lat":10.8,"lon":106.7}`. The parent API's `monitoringWarning` is unchanged.
- The service worker's warning body is three lines: `Last update <time>.`, `Last known location: <lat>, <lon>`, and `CLMS cannot tell where <child name> is now.`. Without a position the first line is `No location has been received.` and the second is left out.
- The warning email body is:

```text
Location updates for <child name> stopped. Last update <time>.

Last known location: <lat>, <lon>
Map: <map link>

CLMS cannot tell where <child name> is now.

CLMS could not deliver this warning to your browser.

Open <child name>'s profile: <link>
```

  Without a position the first paragraph reads `Location updates for <child name> stopped. No location has been received.` and the location paragraph is left out.

### Service worker build

- The service worker moves into CLMS-FE's TypeScript sources so it imports the website's formatter. It is still served at `/sw.js` as a classic script, so registration, scope, and existing subscriptions are unchanged.
- A Vite plugin bundles it into one self-contained file: on request in the dev server and into `dist/sw.js` in the build. It is typechecked with the WebWorker library apart from the page code.

### Documents

- SCRUM-35 user story 10 and its email content, SCRUM-23's warning payload and body, and SCRUM-22's time format point here. This spec is the authority for the display time format and for location in notifications.
- The 1.3.3 and 1.5 rows of the [safety argument](../safety/demo-1-safety-argument.md) cite these results.

## Testing Decisions

Test behavior at the HTTP boundary and in the browser. Observe red before green for each slice.

1. **Backend HTTP E2E**, in the existing [fallback email suite](../../backend/test/fallback-email.e2e-spec.ts) and [GPS-loss warning suite](../../backend/test/gps-loss-warnings.e2e-spec.ts), with the recording `EmailSender` and scripted `PushSender` stubs.
   - The alert email body has the Vietnam time, the coordinates, and the map link.
   - The warning email body has the Vietnam time of the last update, the last known coordinates, and the map link; a warning with no accepted position has neither.
   - The warning push payload carries `lat` and `lon` from the last accepted position, and null without one. A report accepted after the warning closes does not change a stored warning's position.
   - The time format at a month and year boundary, `Sep`, and an hour after 12, observed through email bodies.
   - Migration: an upgrade from the previous schema keeps an open warning and fills its position when the latest location matches.
2. **CLMS-FE unit tests** in `tests/demo-1.test.mjs`: the formatter's output for those boundary times and for an unreadable value, and the scan that every page time uses it.
3. **Browser smoke**: the SCRUM-22 and SCRUM-23 suites assert the new notification bodies through the bundled `/sw.js`. Suites that read page times, such as SCRUM-14, SCRUM-16, SCRUM-17, SCRUM-23, SCRUM-34, and SCRUM-35, keep passing with the new format.
4. Run the backend lint, typecheck, unit, E2E, and build, plus the frontend lint, unit tests, build, and every browser suite in its README. Record results in the [acceptance checklist](../acceptance/clms-demo-1.md).

## Out of Scope

- HTML email, embedded map images, or a map provider other than OpenStreetMap.
- Rounding or reformatting coordinates.
- A position in the email subject.
- Changing API, database, log, or webhook timestamps.
- Letting parents choose a time zone or format.
- Translating the interface into Vietnamese.

## Further Notes

[SCRUM-42](https://clms-ase.atlassian.net/browse/SCRUM-42) tracks acceptance. Planned on 2026-12-07 after the SCRUM-35 rehearsal showed the alert email had no position.
