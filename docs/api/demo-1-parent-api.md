# Demo 1 parent API handoff

## Prepare demo profiles

1. Start the API with the [backend setup instructions](../../backend/README.md#run-locally).
2. Register two fictitious accounts through `POST /auth/register` using distinct addresses.
3. From `backend/`, run `npm run build`, then `npm run demo:seed-children -- parent-a@example.test parent-b@example.test` with the registered addresses and the backend's `CLMS_DB_PATH` setting.
4. Sign in as each parent and call `GET /children` to verify the assigned profile. The seed prints both IDs. Rerunning it for the same pair preserves IDs, owners, and edited names.

A signed-in parent can also add a child on the website with **Add child** on the dashboard, or with `POST /children`. The seed stays the fixture for tests and the Demo 1 rehearsal.

## Prepare and pair the phone

To pair the simulated phone instead of a real one, follow the [root README](../../README.md#pair-the-simulated-phone-and-send-gps).

1. Use the [pairing architecture](../architecture/demo-1-pairing.md) to find the phone setup and identify the Arduino device and Thing.
2. From `backend/`, run `npm run demo:issue-pairing-code -- <child-id> <device-id> <thing-id>`. For a profile added on the website, the child ID is the last segment of its profile URL, `/dashboard/children/<child-id>`. Run the command against the same `CLMS_DB_PATH` used by the API. Give the printed code to the intended parent. See the [pairing policy](../specs/clms-demo-1.md#accounts-devices-and-location-reports) for expiry and reissue.
3. With the owner's session, POST the code and GET the pairing to verify both Arduino IDs.

## Requests and responses

Send bodies as `application/json`. Replace the angle-bracketed placeholders with demo values.

| Request | Body | Success response |
| --- | --- | --- |
| `POST /auth/register` | `{"email":"parent-a@example.test","password":"<demo-password>"}` | `201` with `{"id":"<parent-id>","email":"parent-a@example.test"}` |
| `POST /auth/login` | Same fields as registration | `200` with the same account fields. Sets the `__Host-clms-session` cookie. For a parent with two-step verification on, `200` with `{"secondFactorRequired":true}` and a cookie that only `POST /auth/second-factor` accepts, for ten minutes. |
| `POST /auth/second-factor` | `{"code":"123456"}` or `{"recoveryCode":"<recovery-code>"}` | `200` with the account fields and a new signed-in cookie. `401` for a wrong or used code, or without a pending sign-in. |
| `GET /auth/two-step` | Empty | `200` with `{"enabled":false}` or `{"enabled":true,"recoveryCodesLeft":10}`. |
| `POST /auth/two-step/enrollment` | Empty | `200` with `{"secret":"<base32-key>","uri":"otpauth://totp/CLMS:…"}`. Draw the QR code from `uri` in the browser. `409` when already on. |
| `POST /auth/two-step/confirmation` | `{"code":"123456"}` | `200` with `{"recoveryCodes":[…]}`, ten codes shown only in this response. Signs out the parent's other browsers. `400` for a wrong code or when no setup is in progress, `409` when already on. |
| `DELETE /auth/two-step` | `{"password":"<password>","code":"123456"}` or `{"password":"<password>","recoveryCode":"<recovery-code>"}` | `204`. `400` for a wrong password or code, `409` when already off, `429` after too many failed attempts. |
| `POST /auth/logout` | Empty | `204` with an empty body. Revokes the current session and clears the cookie. |
| `GET /children` | Empty | `200` with an array such as `[{"id":"<child-id>","displayName":"Demo Child A"}]`, or `[]` when the parent has no profiles. Profiles are sorted by display name, ignoring ASCII letter case, then by ID. |
| `POST /children` | `{"displayName":"Minh Anh"}` | `201` with `{"id":"<child-id>","displayName":"Minh Anh"}`, a new profile owned by the signed-in parent. |
| `GET /children/<child-id>` | Empty | `200` with `{"id":"<child-id>","displayName":"Demo Child A"}` for an owned profile. |
| `PATCH /children/<child-id>` | `{"displayName":"Child A Updated"}` | `200` with `{"id":"<child-id>","displayName":"Child A Updated"}` for an owned profile. |
| `POST /children/<child-id>/pairing` | `{"code":"<pairing-code>"}` | `201` with `{"pairing":{"deviceId":"<device-id>","thingId":"<thing-id>","pairedAt":"2026-01-01T00:00:00.000Z"}}`. |
| `GET /children/<child-id>/pairing` | Empty | `200` with the same pairing shape, or `{"pairing":null}` when the owned profile has no device. |
| `DELETE /children/<child-id>/pairing` | `{"deviceId":"<device-id>"}` | `204` with an empty body. Unpairs that device, or changes nothing when the profile has no device. `409` when a different device is paired. |
| `GET /children/<child-id>/location` | Empty | `200` with `{"childId":"<child-id>","location":{"lat":12.345678,"lon":98.765432,"updatedAt":"2026-01-01T00:00:00.125Z"},"locationStatus":"FRESH","freshForMs":4875}`. |

Register with a valid email and a password of 12–128 UTF-16 code units. The API trims and lowercases email addresses and normalizes passwords with Unicode NFKC. The password hasher accepts up to 4,096 UTF-8 bytes after normalization. Send only `displayName` in a POST or PATCH body to `/children`. The trimmed name must contain 1–100 characters. Display names need not be unique. An invalid body creates or changes nothing.

The pairing POST accepts only the code field. It trims the code and uppercases it before validating its 12-character Base32 Crockford format. `pairedAt` is the UTC timestamp of the association.

The pairing DELETE accepts only the `deviceId` the pairing GET returned. Unpairing clears the stored location, so the location GET returns `UNAVAILABLE`, and the old device's reports are rejected. Monitoring keeps its setting: an enabled snapshot returns `UNKNOWN`, the open alert closes, and a new `monitoringWarning` with `lastUpdatedAt` `null` follows. To replace the device, issue a code for the new device and redeem it. See [SCRUM-34](../specs/scrum-34-unpair-or-replace-device.md).

The location GET returns the latest accepted coordinates and the [Cloud variable update time](../integrations/arduino-gps-webhook.md#payload). `locationStatus` applies whether monitoring is enabled or disabled.

| `locationStatus` | `location` |
| --- | --- |
| `FRESH` | Latest accepted point within the [webhook freshness window](../integrations/arduino-gps-webhook.md#report-ordering-and-responses). |
| `LAST_KNOWN` | Same stored coordinates and `updatedAt` after expiry, or at once after a [GPS jump](../integrations/arduino-gps-webhook.md#gps-jumps) until the next accepted point. Label the map marker “Last known location” and show `updatedAt`. |
| `UNAVAILABLE` | `null` before the first accepted point. |

`freshForMs` is the number of milliseconds the position stays `FRESH`, measured with the backend clock when the response was produced, or `null` when `locationStatus` is not `FRESH`. A position that is exactly 5,000 ms old reports `1`. The geofence snapshot and each open alert carry the same field for their result. A client starts the countdown when it sends the request, so its local expiry is never later than the backend's, and needs neither the `Date` header nor its own clock. See [SCRUM-41](../specs/scrum-41-expire-website-result.md).

## Geofence monitoring

All three routes return `200` with the same snapshot for the owner of the child profile.

| Request | JSON body |
| --- | --- |
| `GET /children/<child-id>/geofence` | Empty |
| `PUT /children/<child-id>/geofence` | One of the shape bodies below |
| `PUT /children/<child-id>/geofence/monitoring` | `{"enabled":true}` to start or `{"enabled":false}` to stop |

| Shape | Save body |
| --- | --- |
| Circle | `{"type":"CIRCLE","center":{"lat":10.77,"lon":106.66},"radiusMeters":100}` |
| Four-point geofence | `{"type":"POLYGON","points":[{"lat":10.77,"lon":106.66},{"lat":10.77,"lon":106.67},{"lat":10.78,"lon":106.67},{"lat":10.78,"lon":106.66}]}` |

| Response field | Value |
| --- | --- |
| `childId` | ID of the owned child profile. |
| `geofence` | The saved geofence in the same shape as the save body, or `null` before the first save. A polygon returns its four points in the submitted order. |
| `monitoringEnabled` | Boolean. |
| `result` | `INSIDE`, `OUTSIDE`, or `UNKNOWN` while monitoring is enabled, or `null` when disabled. An enabled snapshot returns `UNKNOWN` when fresh GPS is unavailable, even when no new webhook arrives, and after a [GPS jump](../integrations/arduino-gps-webhook.md#gps-jumps) until the next accepted point. |
| `freshForMs` | For `INSIDE` and `OUTSIDE`, the milliseconds the result stays current, as for the [location GET](#requests-and-responses). Otherwise `null`. |
| `activeAlert` | For `OUTSIDE`, an object such as `{"id":"<alert-id>","childId":"<child-id>","location":{"lat":10.78,"lon":106.66,"updatedAt":"2026-01-01T00:00:00.125Z"},"delivery":{"push":"WAITING","email":null}}`. For other results, `null`. |
| `monitoringWarning` | While monitoring is enabled and reporting has stopped, an object such as `{"id":"<warning-id>","startedAt":"2026-01-01T00:00:06.000Z","lastUpdatedAt":"2026-01-01T00:00:00.125Z","delivery":{"push":"SENT","email":null}}`, with `lastUpdatedAt` `null` when no position was ever received. Otherwise `null`. See [SCRUM-23](../specs/scrum-23-gps-loss-warnings.md#parent-api). |
| `delivery` | On `activeAlert`, `monitoringWarning`, and each open alert: `push` is `SENT` when any browser notification was sent, `WAITING` while one is still being tried, and `FAILED` otherwise, including when the parent has no browser subscribed. `email` is `null` until a fallback email is due, then `WAITING`, `SENT`, or `FAILED`. See [SCRUM-35](../specs/scrum-35-fallback-email.md#parent-api). |

Send only the documented body fields. A successful save replaces the previous geofence for the profile. Enabling monitoring before saving a geofence returns `409`. Disabling without a geofence returns the empty snapshot. Use `activeAlert.id` to identify the current banner and `GET /children/<child-id>/location` to refresh the map. See [SCRUM-10](../specs/scrum-10-circular-geofence.md) for monitoring rules, [SCRUM-11](../specs/scrum-11-four-point-geofence.md#polygon-geometry) for drawing and validation, and [SCRUM-12](../specs/scrum-12-gps-expiry.md) for expiry and episode recovery.

## Notifications and open alerts

| Request | Body | Success response |
| --- | --- | --- |
| `GET /notifications/alerts` | Empty | `200` with every open alert of the parent's children, each shaped like `activeAlert` plus `childName`: `[{"id":"<alert-id>","childId":"<child-id>","childName":"Demo Child A","location":{"lat":10.78,"lon":106.66,"updatedAt":"2026-01-01T00:00:00.125Z"},"delivery":{"push":"FAILED","email":"SENT"},"freshForMs":3120}]`. Each `freshForMs` counts down the alert's current `OUTSIDE` result. |
| `GET /notifications/push-key` | Empty | `200` with `{"publicKey":"<base64url>"}`, or `{"publicKey":null}` when the backend has no push keys. |
| `PUT /notifications/subscriptions` | The browser's `PushSubscription.toJSON()` | `204`. Registers this browser for the signed-in parent. |
| `DELETE /notifications/subscriptions` | `{"endpoint":"<endpoint>"}` | `204`. Removes the browser if the signed-in parent holds it, and otherwise changes nothing. |

`GET /notifications/alerts` lists an alert exactly when the child's geofence snapshot returns it as `activeAlert`. A subscription endpoint must be an `https` URL on a known push service. Registering returns `409` when the backend has no push keys. See [SCRUM-22](../specs/scrum-22-push-alerts.md) for subscription limits, notification records, and the payload the service worker receives. Every push payload carries `kind`, and [SCRUM-23](../specs/scrum-23-gps-loss-warnings.md#push-payload) defines the `GPS_LOSS` warning payload.

## Browser session and errors

Use one `http://localhost` origin for the website and API. With a separate dev server, proxy relative API requests through the website origin and preserve the browser-facing host. The browser manages the eight-hour session cookie with `HttpOnly`, `Secure`, `SameSite=Lax`, and `Path=/`. `localhost` supports the Secure cookie over local HTTP in compatible clients. [Secure-cookie behavior](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie#secure)

Responses use `Cache-Control: no-store` and omit credentials from JSON bodies. The API sends generic status text so parser errors cannot echo submitted credentials. On `401`, send the browser to sign-in. The error body is `{"statusCode":401,"message":"Unauthorized"}`.

| Status | Meaning |
| --- | --- |
| `400` | The supplied JSON, fields, or geofence geometry are invalid, or the code is unavailable for this profile. |
| `401` | Login credentials or a second-factor code are invalid, or a protected request has no valid session. A sign-in waiting for its second factor is not a valid session. |
| `403` | The backend refused a cross-origin write. |
| `404` | The profile ID is unknown to the authenticated parent. A profile owned by another parent returns this same response. |
| `409` | The email is already registered, a valid code conflicts with an existing pairing, an unpairing names a device other than the paired one, monitoring requires a saved geofence, or browser notifications are unavailable. |
| `429` | Too many failed sign-ins, second-factor codes, or turn-off attempts for the account or client, or too many requests from the parent or anonymous client. Wait the whole seconds in `Retry-After`. The body is `{"statusCode":429,"message":"Too Many Requests"}`. See the [SCRUM-25 limits](../specs/scrum-25-rate-limits.md#implementation-decisions). |

## Read audit records

Geofence saves, monitoring updates, and pairing redemptions by a signed-in parent each create an [audit record](../specs/scrum-26-audit-records.md). A signed-in parent's rejected read of `GET /children/<child-id>`, its pairing, location, or geofence also creates one, with action `PROFILE_READ`, `PAIRING_READ`, `LOCATION_READ`, or `GEOFENCE_READ` ([SCRUM-38](../specs/scrum-38-audit-retention.md)). Successful reads create none. Unpairing attempts create records with the action `PAIRING_UNPAIR`, as defined in [SCRUM-34](../specs/scrum-34-unpair-or-replace-device.md#audit). No parent route returns audit records. From `backend/`, run `npm run build`, then `npm run demo:audit-log -- [--child <child-id>] [--limit <n>]` against the API's `CLMS_DB_PATH`. The command prints the newest matching records, 100 by default, oldest first, one JSON object per line:

```json
{"id":"<record-id>","occurredAt":"2026-01-01T00:00:00.000Z","actorParentId":"<parent-id>","childId":"<child-id>","action":"MONITORING_DISABLE","outcome":"REJECTED","status":404}
```

Invalid arguments print the usage and exit with status `1`. Like the other demo commands, it creates and migrates the SQLite file when `CLMS_DB_PATH` points to a missing or older database, so check the path before running it.

Audit records are kept for 90 days. To delete older records, run `npm run demo:audit-prune` from `backend/` after a build against the same `CLMS_DB_PATH`. It takes no arguments and prints the number of deleted records and the cutoff time:

```json
{"removed":3,"cutoff":"2026-01-01T00:00:00.000Z"}
```

Records whose `occurredAt` is earlier than the cutoff are deleted. Any argument prints the usage and exits with status `1`. Nothing runs the command automatically. Like `demo:audit-log`, it creates and migrates the SQLite file at `CLMS_DB_PATH`, so check the path first.
