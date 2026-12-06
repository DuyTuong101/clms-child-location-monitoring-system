# SCRUM-41 Expire the website's monitoring result on time

**Status** `ready-for-agent`

## Problem Statement

A parent who leaves the child profile page open trusts that "Current location", `INSIDE`, and `OUTSIDE` describe the child now. SR1(b) in Answer 11 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) requires the page to remove those indications within T_WARN after T_FRESH expires, even when the server cannot be reached. SR2 forbids establishing `INSIDE` from data that is not trustworthy.

The SCRUM-40 [code inspection](../safety/demo-1-safety-argument.md#code-inspection-for-e3-and-e6) found that CLMS-FE at `e30824b` misses this in two ways, and SCRUM-41 planning found a third:

- **F1, late local expiry.** The page measures the fix's age from the HTTP `Date` header, which has one-second resolution. It underestimates the age by up to 999 ms, and counts it as zero when the header is missing, which allows up to five more seconds.
- **F2, a result not tied to its fix.** The geofence snapshot carries no freshness. The page demotes `INSIDE` only when the location feed expires or a geofence read fails, and a stalled read fails only after the 10 s request timeout. While `GET /geofence` stalls and `GET /location` stays fresh, "Inside allowed area" can stay beside a current position outside the area for about 12 s.
- **F3, a late out-of-area banner.** The alert bar on other pages keeps each read of `GET /notifications/alerts` for 5 s after the read, not after the fix. An `OUTSIDE` banner can stay up to about 10 s after its fix.

The backend is unaffected: every read derives `UNKNOWN` once the fix is more than five seconds old.

## Solution

Every backend read that reports a current position or a current `INSIDE` or `OUTSIDE` also reports how many milliseconds it stays current, measured with the backend clock that decided it is fresh. The website starts that countdown when it sends the request, so its local expiry can only come early, never late. It no longer reads the `Date` header or the parent's clock. "Current location", the `INSIDE` and `OUTSIDE` results, and out-of-area banners each expire on their own countdown, at most 250 ms after the fix turns five seconds old while the tab is visible.

## User Stories

1. As a parent, I want "Current location" to change to "Last known location" no later than 5.25 s after the fix's Cloud update time when refreshes stop, so that an old position is never presented as current.
2. As a parent, I want "Inside allowed area" to change to "Unknown" no later than 5.25 s after its fix's Cloud update time when refreshes stop, so that I never rely on an expired `INSIDE`.
3. As a parent, I want "Outside allowed area" and its banner on the profile page to give way to "Unknown" on the same deadline, so that an expired `OUTSIDE` is not shown as current.
4. As a parent, I want the out-of-area banner on the dashboard and other pages to disappear on the same deadline, so that every page agrees on what is current.
5. As a parent, I want a stalled allowed-area read to leave no result on screen past its fix's deadline, so that a slow request cannot keep an old `INSIDE` beside a newer position outside the area.
6. As a parent, I want expiry to work when the server sends no `Date` header, so that a proxy or a changed server cannot extend an old result.
7. As a parent, I want expiry to work when my computer's clock is wrong, so that a skewed clock neither hides a fresh result nor keeps an old one.
8. As a parent, I want expiry to work while the backend is unreachable, so that losing the connection cannot freeze a current result on screen.
9. As a parent, I want a hidden tab to show the expired state as soon as I return to it, so that a throttled background timer never shows me an old result.
10. As a parent, I want the result to show "Unknown" whenever the location feed is not fresh or the last allowed-area read failed, so that either feed failing is enough to withdraw a current result.
11. As a parent, I want results returned by saving an allowed area or switching monitoring to expire on the same rule, so that a write does not restart the countdown.
12. As a parent, I want a fresh report to restore "Current location" and the result at the next refresh, so that expiry does not outlast the interruption.
13. As a parent, I want results to stay visible while reports arrive normally, so that the fix does not make the page flicker to "Unknown".
14. As a reviewer, I want browser tests that time the expiry against the fix's Cloud update time in each of these cases, so that SR1(b) evidence is measured, not inferred.
15. As a reviewer, I want the SR1(b) row and the code inspection in the safety argument to show the findings fixed, so that the traceability source stays true.

## Implementation Decisions

### Parent API

- Add `freshForMs` to three responses. It is the number of milliseconds from the backend's response time until the position is no longer usable: `5001 - age`, where age is the backend time minus the fix's Cloud update time, so a position at exactly 5,000 ms reports `1` and one at 5,001 ms is no longer fresh. Compute it with the same backend time as the freshness decision it accompanies.

  | Response | `freshForMs` present | Otherwise |
  | --- | --- | --- |
  | `GET /children/<child-id>/location` | `locationStatus` is `FRESH` | `null` |
  | Geofence snapshot from `GET /children/<child-id>/geofence` and both `PUT` routes | `result` is `INSIDE` or `OUTSIDE` | `null` |
  | Each alert from `GET /notifications/alerts` | Always, because an alert is listed only while its result is `OUTSIDE` | — |

- `freshForMs` is relative, never an absolute time, so it does not depend on the parent's clock. The backend's freshness rules and every other field are unchanged. Document the field in the [parent API handoff](../api/demo-1-parent-api.md).

### Website

- The API client notes the monotonic time when it sends a location, geofence, or alerts request, and returns each `freshForMs` as a local **deadline**: that send time plus `freshForMs`. The backend decided freshness after the send, so the deadline never comes later than the backend's own expiry. The client no longer reads the `Date` header.
- "Current location" stays shown while the location feed's deadline has not passed and the last location read did not fail. The existing timer and visibility recheck enforce it, now with the new deadline.
- A geofence snapshot keeps its deadline beside it, including snapshots returned by geofence and monitoring writes. The page shows `INSIDE` or `OUTSIDE` only while all three hold: the snapshot's deadline has not passed, the location feed is fresh, and the last geofence read did not fail. Otherwise it shows `UNKNOWN`, and the profile banner follows the result as it does now. A timer and a visibility recheck enforce the snapshot deadline as they do for the location.
- The alert bar shows each polled alert only until its own deadline, replacing the 5 s after-read rule, and rerenders at the earliest deadline.
- The tolerance is 250 ms past the fix's five-second deadline while the tab is visible. It covers timer and render delay and stays within T_WARN. A hidden tab may be throttled by the browser and shows the expired state when it becomes visible again.

### Documentation

- In the [safety argument](../safety/demo-1-safety-argument.md), record F3 beside F1 and F2 in the code inspection, mark all three fixed by SCRUM-41 with their evidence, update the website path row, the E3 and E6 gaps, and the SR1(b) row and its status.
- Record results in a SCRUM-41 section of the [acceptance checklist](../acceptance/clms-demo-1.md).

## Testing Decisions

Test external behavior at the highest existing seams, and observe red before green for each slice. A good test drives a real request or a real page and times what the parent would see against the fix's Cloud update time.

1. **Backend HTTP.** In the existing [GPS ingestion](../../backend/test/arduino-location.e2e-spec.ts), [geofence](../../backend/test/circular-geofence.e2e-spec.ts), and [push notification](../../backend/test/push-notifications.e2e-spec.ts) suites, with controlled clocks, check `freshForMs` at ages 0, 4,999, and 5,000 ms, and `null` or absence when the position is `LAST_KNOWN`, `UNAVAILABLE`, after a GPS jump, or the result is `UNKNOWN` or monitoring is off. Cover both `PUT` routes.
2. **Website unit.** In the existing `tests/demo-1.test.mjs`, check that the API client turns `freshForMs` into a deadline from the send time with and without a `Date` header, and that the monitoring view and the alert filter withdraw results at their deadlines. Replace the assertions that rely on the `Date` header.
3. **Browser.** A new `tests/smoke-scrum-41.mjs` on the existing CDP harness with the real backend and controlled GPS reports, with the `Date` header stripped from API responses:
   - Refreshes stop after an `INSIDE` fix. "Current location" and "Inside allowed area" give way to "Last known location" and "Unknown" within 5,250 ms of the fix's Cloud update time.
   - `GET /geofence` stalls after an `INSIDE` fix while a fresh position outside the area keeps arriving. "Inside allowed area" gives way within 5,250 ms of the `INSIDE` fix's Cloud update time.
   - Refreshes stop after an `OUTSIDE` fix. The dashboard's out-of-area banner disappears within 5,250 ms of the fix's Cloud update time.
   - Reports arriving normally keep the result shown without a gap.

Rerun the SCRUM-14 to SCRUM-17 smoke tests for regressions. Run the backend lint, typecheck, unit tests, HTTP E2E tests, and build, and the website lint, unit tests, and build.

## Out of Scope

- Changing T_FRESH, the 2 s refresh interval, the 10 s request timeout, or the backend's freshness rules.
- A clock-synchronization check between the backend and Arduino Cloud. The safety argument already assumes synchronized clocks.
- Expiry in a tab the browser throttles while hidden, beyond rechecking when it becomes visible.
- Push notifications already delivered, which are records of an alert, not current status.

## Further Notes

[SCRUM-41](https://clms-ase.atlassian.net/browse/SCRUM-41) tracks acceptance. The CLMS-FE change lands in its own pull request against `giabao182/CLMS-FE`, and CLMS pins its merge commit.
