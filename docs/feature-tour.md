# Feature tour

A walk through every CLMS feature on one computer, in an order where each step prepares the next.

First complete [Run it](../README.md#run-it) and [Try it without a phone](../README.md#try-it-without-a-phone). Run every `npm run` command from `backend/`, and leave the API, the watchdog, and the website running unless a step says otherwise.

## Accounts

1. **Sign out and in.** Choose **Sign out**, then open `http://localhost:5173/dashboard`. CLMS sends you to **Sign in**.
2. **Two-step verification.** Open **Security** and turn it on. Scan the QR code with an authenticator app, enter the code, and save the ten recovery codes. Sign out and in again: CLMS now asks for a code.
3. **Recovery code.** Sign in with a recovery code instead. **Security** shows one code fewer, and the used code no longer works.
4. **Turn it off** on **Security** with your password and a code, so that the next steps are faster.
5. **Sign-in limit.** Enter a wrong password five times. The sixth attempt is refused for up to 15 minutes, even with the right password. Restart the API to continue at once.

## Children and pairing

1. **Add a child** with **Add child**, then rename it on its profile.
2. **Privacy between parents.** In a private window, sign up as a second parent and open the first parent's child profile address. CLMS says that the profile is unavailable for this account.

## Location

1. **Current position.** Run `npm run demo:simulate-gps`. The marker follows the reports. Pan away, then choose **Center on latest location**.
2. **Old position.** Stop the simulator. After five seconds the marker reads **Last known location**. Start the simulator again, and the position is current again.

## Allowed area and monitoring

Keep the simulator running.

1. **Circle.** Pick a center, drag the center and edge handles, and choose **Save allowed area**.
2. **Monitoring.** With monitoring on, the profile shows **Inside allowed area**. Turn it off: the result disappears. Turn it on again.
3. **Four points.** Switch to a four-point area, pick four points, and save. CLMS rejects a shape whose edges cross.

## Alerts

1. **Browser notifications.** On **Children overview**, choose **Turn on notifications** and allow them. On Windows, also allow notifications for the browser in the system settings.
2. **Leave the area.** Stop the simulator and run `npm run demo:simulate-gps -- --where outside`. The profile shows **Outside allowed area**, the alert bar appears on every page, and a browser notification arrives. The alert shows `Browser notification: sent`.
3. **Return.** Run the simulator without the option. The alert closes. The next exit opens a new one.
4. **Location updates stop.** Stop the simulator while monitoring is on. Within about six seconds the profile shows **Location updates stopped**, and a notification arrives. Start the simulator again, and the warning closes.
5. **Independent watchdog.** Stop the API while the simulator runs. The simulator stops, and the watchdog still sends the notification.
6. **Fallback email.** [Set up email](../backend/README.md#fallback-email) and sign up with an address you can read. Unpair the first child's phone, because one phone serves one child. Without turning on browser notifications, add a child for the new account, pair it with a new code, save an area, turn monitoring on, and leave the area. One email arrives with the time, the position, and a map link.

## Unpair and replace a phone

1. **Unpair.** On the profile, choose **Unpair device** and confirm. The position disappears, monitoring shows **Unknown**, and the simulator reports that CLMS refused the device.
2. **Pair again.** Issue a new code and enter it. Use another device ID to replace the phone; first add that ID to `CLMS_ARDUINO_WEBHOOK_DEVICE_ID` in `backend/.env`, separated by a comma, restart the API, and run the simulator with `--device <new-id>`.

## Operation

1. **Audit records.** Run `npm run demo:audit-log`. It lists the pairings, area changes, monitoring changes, and refused reads from this tour.
2. **Backup and restore.** Run `npm run demo:backup-database`, then rename a child. Stop the API and the watchdog, run `npm run demo:restore-database -- --from <backup-file>`, and start both again. After you sign in, the old name is back.
3. **Health.** Open `http://localhost:3000/health`. Stop the watchdog and reload: it reports `"watchdog":"stale"`.
