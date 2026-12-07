# SCRUM-22 out-of-area alerts in the browser

**Status** `implemented`

## Problem Statement

A parent sees an **out-of-area alert** only on the child's profile page, as a banner at the top of the content that scrolls away. If the parent is on the children overview, on another child's profile, or has closed the website, the alert goes unnoticed. Answer 1.3.3 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) requires CLMS to notify the authorized parent, and the open "Notifications" item there leaves the channel and the behavior with the website closed to be decided. SEC3 (Answer 16) requires alerts to be recorded durably before dispatch.

## Solution

Two surfaces show the same alert:

1. **Browser notifications.** On the children overview, a parent turns on notifications for the browser they are using. When an out-of-area alert opens for one of their children, the backend records one **alert notification** and sends it with Web Push to each of the parent's **push subscriptions**. The browser shows it even when the CLMS tab is closed, keeps it until the parent dismisses it, and opens the child's profile when clicked.
2. **Alert bar.** While the parent is signed in, a fixed bar under the top bar shows every open out-of-area alert of the parent's children on every page. It replaces the banner on the child profile.

## User Stories

1. As a parent, I want to turn on notifications for this browser from the children overview so that alerts reach me when the website is closed.
2. As a parent, I want the browser to ask for permission only after I click the turn-on control so that I am never prompted unexpectedly.
3. As a parent, I want instructions to re-enable notifications when I have blocked them so that I can recover from a denied prompt.
4. As a parent, I want to turn notifications off for this browser without affecting my other browsers so that each device follows its own choice.
5. As a parent, I want the overview to say when this browser cannot show notifications so that I know to use another browser.
6. As a parent, I want the overview to say when notifications are unavailable and that alerts still show on the website so that I am not left guessing.
7. As a parent, I want signing out to stop notifications in this browser so that a shared computer does not keep showing my child's location.
8. As a parent, I want one notification when my child leaves the allowed area so that I am alerted once per exit.
9. As a parent, I want no further notification while my child stays outside so that repeated reports do not flood me.
10. As a parent, I want a new notification after my child returns and leaves again so that I can distinguish exits.
11. As a parent, I want a notification when turning monitoring on or saving an allowed area finds my child already outside so that every new alert reaches me.
12. As a parent, I want the notification to name my child, the reported position, and the time so that I can respond without opening the website.
13. As a parent, I want the notification to stay on screen until I dismiss it so that I do not miss it while away from the keyboard.
14. As a parent, I want clicking the notification to open my child's profile so that I can see the map and current status.
15. As a parent, I want notifications only for my own children so that another parent's alerts never reach my browser.
16. As a parent, I want a browser that another parent turns notifications on in to stop receiving my alerts so that the browser follows whoever uses it.
17. As a parent, I want an alert bar on every signed-in page while a child is outside so that I notice it wherever I am on the website.
18. As a parent, I want one line per child outside, with the child's name, position, time, and a link to the profile, so that I can act on each alert.
19. As a parent, I want the alert bar to stay for the whole episode and clear on return, on `Unknown`, or when monitoring is turned off so that it reports only what CLMS currently knows.
20. As a parent, I want the alert bar hidden when the website cannot refresh so that an old alert is not presented as current.
21. As a screen reader user, I want each new alert announced so that I learn of an exit without looking.
22. As a phone user, I want the alert bar and the notification card to fit a 390 px screen.
23. As an operator, I want push keys set through environment variables and kept out of logs and responses so that the private key stays secret.
24. As an operator, I want a misconfigured push key set to stop the backend at start-up so that a broken configuration is noticed before the demo.
25. As an operator, I want each alert's notification recorded before sending, with the outcome per browser, so that SCRUM-24 can retry failures without sending twice.
26. As an operator, I want the backend to contact only known push services so that a parent cannot make it send requests to arbitrary hosts.

## Implementation Decisions

### Push subscriptions

- A **push subscription** belongs to one parent and one browser, identified by its endpoint URL. A parent may hold up to 10. Registering an 11th removes that parent's oldest.
- Registering an endpoint that another parent holds moves it to the registering parent and drops its unsent deliveries. A browser follows whoever is signed in there.
- Accept only `https` endpoints, up to 2,048 characters, on known push services: `fcm.googleapis.com` (Chrome), hosts ending in `.notify.windows.com` (Edge), `updates.push.services.mozilla.com` (Firefox), and `web.push.apple.com` (Safari). Reject other endpoints and malformed keys with `400`. `keys.p256dh` must be the base64url form of 65 bytes and `keys.auth` of 16 bytes.
- Turning notifications on or off applies to the current browser only. There is no account-wide switch.
- Subscription changes create no **audit records**.

### Alert notifications and deliveries

- When `ChildGeofences` opens an out-of-area alert, on a webhook report, on turning monitoring on, or on saving an allowed area, the same transaction stores one **alert notification** keyed by the alert ID. It copies the child, the reported position, and its time, because the open-alert row is deleted when the episode ends. When push is configured, the transaction also stores one `PENDING` **notification delivery** for each of the owning parent's push subscriptions at that moment.
- Repeated outside reports, `UNKNOWN`, and recovery to the same alert create nothing. A new alert ID creates a new notification.
- After the transaction commits, the backend sends each pending delivery of that alert once and marks it `SENT` on a `2xx` response or `FAILED` otherwise. The HTTP response that triggered the alert does not wait for sending. [SCRUM-24](scrum-24-notification-retry.md) replaces this single attempt with retries, recovery after restart, and removal of gone subscriptions.
- Deleting a child profile, parent, or subscription deletes its notifications or deliveries through foreign keys.
- Migration 9 adds the `push_subscriptions`, `alert_notifications`, and `notification_deliveries` tables.

### Sending

- Send through the `web-push` package behind a `PushSender` provider that E2E tests replace with a stub.
- Each message has TTL 3,600 s and urgency `high`. The encrypted JSON payload carries `alertId`, `childId`, `childName` (the display name at sending time), `lat`, `lon`, and `updatedAt` as ISO UTC.
- Configure push with `CLMS_WEB_PUSH_PUBLIC_KEY`, `CLMS_WEB_PUSH_PRIVATE_KEY`, and `CLMS_WEB_PUSH_SUBJECT` (a `mailto:` or `https:` URL). With none set, push is unavailable and the website alerts keep working. With some but not all set, or an invalid value, the backend refuses to start and names the variable, never its value. Generate a key pair with `npx web-push generate-vapid-keys` from `backend/`.
- The private key never appears in responses or logs. Sending failures are logged with the HTTP status only, never the endpoint or keys.

### Parent API

All routes require a signed-in parent, reject cross-origin writes, and use `Cache-Control: no-store`. Document them in the [parent API handoff](../api/demo-1-parent-api.md).

| Request | Body | Success response |
| --- | --- | --- |
| `GET /notifications/push-key` | Empty | `200` with `{"publicKey":"<base64url>"}`, or `{"publicKey":null}` when push is unavailable. |
| `PUT /notifications/subscriptions` | The browser's `PushSubscription.toJSON()`: `endpoint`, `keys.p256dh`, `keys.auth`, and an optional `expirationTime` that is ignored | `204`. Returns `409` when push is unavailable. |
| `DELETE /notifications/subscriptions` | `{"endpoint":"<endpoint>"}` | `204`, also when the endpoint is unknown or held by another parent, which changes nothing. |
| `GET /notifications/alerts` | Empty | `200` with the open alerts of the parent's children: `[{"id":"<alert-id>","childId":"<child-id>","childName":"Demo Child A","location":{"lat":10.78,"lon":106.66,"updatedAt":"<ISO>"}}]`. An alert appears exactly when the child's geofence snapshot would return it as `activeAlert`. |

### Website

- A service worker at `/sw.js` shows each push as a notification titled “<child name> is outside the allowed area”, with the body “Location when the alert started: <lat>, <lon>” and “Reported <time>”, formatted as [SCRUM-42](scrum-42-alert-location-and-vietnam-time.md) defines. It sets `tag` to the alert ID and `requireInteraction`. A click closes the notification and focuses a CLMS tab already open on `/dashboard/children/<child-id>`, or opens a new tab there, so a tab with unsaved changes is never navigated away.
- A “Browser notifications” card on the children overview shows the state of this browser: unsupported, unavailable, blocked (with instructions to allow notifications in the site settings and reload), off, or on. Turning on asks for permission inside the click, registers the service worker, subscribes with the public key, and registers the subscription. If registration fails, the browser subscription is removed and an error is shown. Turning off deletes the subscription on the server and in the browser.
- When the overview finds an existing browser subscription, it registers it again, so it belongs to the signed-in parent.
- Signing out deletes this browser's subscription on the server, then in the browser, then ends the session. A failed deletion does not block signing out.
- The alert bar lives in the signed-in layout, sticky under the top bar. It reads `GET /notifications/alerts` every two seconds. It shows one danger notice per alert with `aria-label="Out-of-area alert"` and `role="alert"`, the title “<child name> is outside the allowed area”, the position and reported time in the existing banner wording, and a “View profile” link except on that child's own profile. It has no dismiss control. It hides after a failed read and when the last successful read is older than five seconds. The child profile no longer renders its own banner. On a child's profile, that child's entry comes only from the profile's own geofence status, so the bar matches the status in every frame as SCRUM-16 requires, even before the profile's first read.
- The Vite dev server forwards `/notifications` to the backend, like `/auth` and `/children`. Open alerts live under `/notifications` because `/alerts` is a website path that shows Page not found.

## Testing Decisions

Test behavior at the HTTP boundary and in the browser. Observe red before green for each slice.

1. **Backend HTTP E2E** (Vitest and Supertest with isolated SQLite files, two fictitious parents, seeded profiles, pairings, and webhook reports, as in the existing suites). Replace `PushSender` with a stub that records calls and can fail.
   - Push key: `null` without configuration, the public key with it, and no private key in any response.
   - Subscriptions: anonymous `401`, cross-origin `403`, rejected endpoints and keys, the 10-per-parent cap, transfer between parents, owner-only deletion, `409` without push.
   - Notifications: one notification per alert across repeated outside reports and `UNKNOWN` recovery; a new notification for a new episode, for turning monitoring on outside, and for a geofence save that puts the child outside; deliveries only to the owning parent's subscriptions; none and no stub call without push; a failing sender marks the delivery `FAILED` while the webhook still succeeds.
   - Alerts: `GET /notifications/alerts` lists only the parent's open alerts and follows the `activeAlert` rule for `UNKNOWN` and monitoring off.
   - Migration: an upgrade from schema version 8 reaches version 9.
   - Start-up: a partial or invalid push configuration fails without printing key values.
2. **Browser smoke** (`tests/smoke-scrum-22.mjs` in CLMS-FE on the shared `demo-browser` harness, no network). Stages cover the unavailable card, turning on with granted permission, the blocked explanation, turning off, signing out, a push delivered to the service worker through the DevTools protocol producing the expected notification, and the alert bar on the overview and the profile. The existing smoke suites, including SCRUM-16, keep passing.
3. **Real delivery**, recorded in the [acceptance checklist](../acceptance/clms-demo-1.md): with generated keys, Chrome or Edge on Windows shows the notification with the CLMS tab closed, keeps it until dismissed, and opens the child profile with the alert bar on click.

## Out of Scope

- Retrying failed deliveries, recovering pending deliveries after restart, removing gone subscriptions, and expiry policy (SCRUM-24).
- GPS-loss warnings and their notifications (SCRUM-23).
- Email, SMS, or a second notification provider.
- An account-wide notification switch, alert history, and read or unread state.

## Further Notes

[SCRUM-22](https://clms-ase.atlassian.net/browse/SCRUM-22) tracks acceptance. The alert bar was added to the ticket during planning on 2026-12-05. The website requires a secure context for push, which `localhost` provides. On Windows, Chrome delivers notifications with every Chrome window closed only while “Continue running background apps when Google Chrome is closed” is on. The alert bar adds 30 requests a minute per tab, so a parent stays under the [SCRUM-25](scrum-25-rate-limits.md) limit of 300 a minute with up to three child profile tabs open.
