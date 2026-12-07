# Try every feature

A hands-on tour of CLMS on one machine with the GPS simulator, in an order where each step sets up the next. Start CLMS and pair the simulated phone as the [root README](../README.md#pair-the-simulated-phone-and-send-gps) describes, then work down the list. Run every `npm run` command from `backend/`, and leave the API, the watchdog and the website running unless a step says otherwise. Each item links the spec that defines the behaviour.

Use fictitious accounts, except the one Gmail address you may use to receive fallback email.

## Accounts

- [ ] **Sign up, sign out, sign in.** Create `parent-a@example.test` on **Sign up**. Choose **Sign out**, then sign in again. Opening `http://localhost:5173/dashboard` while signed out sends you to **Sign in**. [SCRUM-13](specs/scrum-13-parent-website-access.md)
- [ ] **Two-step verification.** Choose **Security** and turn on two-step verification. Scan the QR code with an authenticator app, or type the **Setup key** into one, and confirm with its six-digit code. Save the ten recovery codes it shows once. Sign out and sign in: the website now asks for a code. [SCRUM-32](specs/scrum-32-two-step-verification.md)
- [ ] **Recovery code.** Sign out, sign in, and use a recovery code instead of the app code. **Security** shows one code fewer. A used recovery code is refused the second time.
- [ ] **Turn two-step verification off** on **Security** with your password and a code, so the rest of the tour signs in faster.
- [ ] **Sign-in rate limit.** Sign out and enter a wrong password for the account five times. The next try says to wait 15 minutes, even with the right password. Sign in from a private window as another account to see that other accounts still work, or lower `CLMS_RATE_LIMIT_LOGIN_WINDOW_SECONDS` in `backend/.env` and restart the API to wait less. [SCRUM-25](specs/scrum-25-rate-limits.md)

## Children and pairing

- [ ] **Add a child** with **Add child**, then rename it on its profile. [SCRUM-21](specs/scrum-21-create-child-profile.md)
- [ ] **Pair.** Issue a code with `npm run demo:issue-pairing-code -- <child-id> simulated-phone simulated-thing` and redeem it on the profile. The pairing card shows the device as paired. [Pairing architecture](architecture/demo-1-pairing.md)
- [ ] **Another parent cannot see the child.** In a private window, sign up `parent-b@example.test` and open parent A's child profile address. It shows **Page not found**. [Demo 1 spec](specs/clms-demo-1.md)

## Location and map

- [ ] **Street map.** Run `npm run demo:simulate-gps`. The profile shows the child's position on the street map with its update time. Pan away, then use **Center on latest location**. If the map is grey, see [the street map stays grey](../README.md#the-street-map-stays-grey). [SCRUM-17](specs/scrum-17-street-map.md)
- [ ] **Last known location and expiry.** Stop the simulator with Ctrl+C. About five seconds after the last report, the marker turns into **Last known location** with its time. Start the simulator again and the position is current again. [SCRUM-12](specs/scrum-12-gps-expiry.md), [SCRUM-41](specs/scrum-41-expire-website-result.md)

## Allowed areas and monitoring

Keep `npm run demo:simulate-gps` running for this section unless a step stops it.

- [ ] **Circle.** Pick a centre on the map near the child's marker, set a radius such as 150 m, drag the centre and edge handles, and choose **Save allowed area**. Within a second or two the simulator's lines say `inside the allowed area`. [SCRUM-10](specs/scrum-10-circular-geofence.md), [SCRUM-20](specs/scrum-20-drag-circular-geofence.md)
- [ ] **Monitoring on and off.** Turn monitoring on: the profile shows **Monitoring on** and **Inside allowed area**. Turn it off: the result disappears and no alerts open while it is off. Turn it back on. [SCRUM-15](specs/scrum-15-geofence-monitoring-website.md)
- [ ] **Four-point area.** Replace the circle with four points picked on the map, save, and check the simulator walks back inside it. The backend rejects a shape whose sides cross. [SCRUM-11](specs/scrum-11-four-point-geofence.md)

## Alerts and notifications

- [ ] **Browser notifications.** On **Children overview**, turn on **Browser notifications** and allow them when the browser asks. `demo:prepare-env` already set the push keys; if the card says notifications are not available, follow [turn on browser notifications](../README.md#turn-on-browser-notifications). On Windows, also allow notifications for the browser in Windows settings. [SCRUM-22](specs/scrum-22-push-alerts.md)
- [ ] **Out-of-area alert.** Stop the simulator and run `npm run demo:simulate-gps -- --where outside`. The child walks out at 25 m/s and ends 200 m beyond the area. The profile shows **Outside allowed area**, the alert bar names the child on every signed-in page, and a browser notification arrives. Each alert shows its delivery status, such as `Browser notification: sent`. [SCRUM-16](specs/scrum-16-out-of-area-alerts-demo-rehearsal.md), [SCRUM-24](specs/scrum-24-notification-retry.md)
- [ ] **Return inside.** Run the simulator with `--where inside`. The alert bar clears. Leaving again opens a new alert and a new notification.
- [ ] **GPS-loss warning.** With monitoring on, stop the simulator. Within about six seconds of the last report, the profile shows **Location updates stopped** apart from the alert bar, and a browser notification says updates stopped. Start the simulator again and the warning clears. Stop the watchdog terminal and repeat: no warning opens, and `http://localhost:3000/health` reports `"watchdog":"stale"`. Start the watchdog again. [SCRUM-23](specs/scrum-23-gps-loss-warnings.md), [SCRUM-31](specs/scrum-31-service-health.md)
- [ ] **Fallback email.** [Set up email](../README.md#send-fallback-email) and sign up a parent with that inbox's address. Without turning on browser notifications for that parent, pair a child, save an area, turn monitoring on and send it outside. The alert's delivery status turns to `Browser notification: failed · Email sent`, and one email arrives with the time in Vietnam time, the position, an OpenStreetMap link, and a link to the profile. Stop the simulator: the GPS-loss warning sends its own email with the last known position. With notifications on and working, no email is sent. [SCRUM-35](specs/scrum-35-fallback-email.md), [SCRUM-42](specs/scrum-42-alert-location-and-vietnam-time.md)

## Unpair and re-pair

- [ ] **Unpair.** On the profile, choose **Unpair device** and confirm. The location clears, an open alert closes, and monitoring shows **Unknown**. The running simulator stops with a message that the API refused the device. [SCRUM-34](specs/scrum-34-unpair-or-replace-device.md)
- [ ] **Re-pair.** Issue a new code for the same device, or for another child, redeem it, and start the simulator again.
- [ ] **Two children.** Add `,simulated-phone-2` to `CLMS_ARDUINO_WEBHOOK_DEVICE_ID` in `backend/.env`, restart the API, add a second child, pair it with `npm run demo:issue-pairing-code -- <child-id> simulated-phone-2 simulated-thing-2`, and run a second simulator with `-- --device simulated-phone-2`.

## Operations

- [ ] **Audit records.** Run `npm run demo:audit-log`. Pairings, area saves and monitoring changes appear with their outcome; add `-- --child <child-id>` to filter. [SCRUM-26](specs/scrum-26-audit-records.md)
- [ ] **Audit pruning.** Run `npm run demo:audit-prune`. It prints how many records older than 90 days it deleted and the cutoff, normally `0` on a new database. [SCRUM-38](specs/scrum-38-audit-retention.md)
- [ ] **Backup and restore.** With everything running, run `npm run demo:backup-database`. Make a change on the website, such as renaming a child. Stop the API and the watchdog, run `npm run demo:restore-database -- --from <backup-file>`, start both again, and sign in again: the change is gone. Run `npm run demo:audit-prune` after a restore. [SCRUM-36](specs/scrum-36-database-backup-restore.md)

## Developer checks

These need no website and leave your database alone:

- GPS jumps: covered by `npm run test:e2e` in `test/gps-jumps.e2e-spec.ts`. The simulator walks at 25 m/s so it never makes one. [SCRUM-30](specs/scrum-30-gps-jumps.md)
- Geofence cross-check: covered by the unit and e2e tests. [SCRUM-27](specs/scrum-27-geofence-cross-check.md)
- Reliability harness: `npm run test:reliability`. [SCRUM-28](specs/scrum-28-reliability-harness.md)
- GPS latency under load: `npm run load:gps-latency`. [SCRUM-29](specs/scrum-29-gps-latency-load.md)
- Abuse load: `npm run load:abuse`. [SCRUM-39](specs/scrum-39-abuse-load.md)
- Production dependency audit: `npm audit --omit=dev --audit-level=high --package-lock-only`. [SCRUM-37](specs/scrum-37-dependency-audit.md)
- Parent-facing wording and design system: the website's smoke tests in the [frontend README](../frontend/README.md). [SCRUM-18](specs/scrum-18-hide-developer-details.md), [SCRUM-19](specs/scrum-19-design-system.md)

The [safety argument](safety/demo-1-safety-argument.md) maps each requirement to this evidence.
