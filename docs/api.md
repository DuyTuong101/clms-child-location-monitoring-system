# Parent API

The HTTP API that the website uses. All bodies are JSON, and all times in responses are ISO 8601 UTC.

The API listens on `http://localhost:3000`. The website calls it through its own origin, `http://localhost:5173`, so the browser treats both as one site.

## Rules for every route

- Sign-in sets the session cookie `__Host-clms-session` (`HttpOnly`, `Secure`, `SameSite=Lax`). It lasts eight hours.
- Every route needs a session, except registration, sign-in, and the health check.
- A parent can reach only their own children. Any other child ID answers `404`, whether or not it exists.
- A body may contain only the documented fields.
- Writes from another origin are refused with `403`.
- Error bodies are generic, such as `{"statusCode":401,"message":"Unauthorized"}`.

| Status | Meaning |
| --- | --- |
| `400` | The body, the area's shape, or the pairing code is invalid, or a password or code is wrong when two-step verification is turned on or off. |
| `401` | There is no valid session, or the credentials or second factor are wrong at sign-in. |
| `403` | The write came from another origin. |
| `404` | The parent has no child with this ID. |
| `409` | The request conflicts with the current state. The tables below give the cases. |
| `429` | Too many requests or failed sign-ins. `Retry-After` gives the seconds to wait. |

## Accounts

| Request | Body | Success |
| --- | --- | --- |
| `POST /auth/register` | `{"email":"parent@example.test","password":"<password>"}` | `201` `{"id":"<parent-id>","email":"parent@example.test"}`. `409` if the email is taken. |
| `POST /auth/login` | Same as registration | `200` with the same fields, or `{"secondFactorRequired":true}` when two-step verification is on |
| `POST /auth/second-factor` | `{"code":"123456"}` or `{"recoveryCode":"<code>"}` | `200` `{"id":"<parent-id>","email":"parent@example.test"}` |
| `POST /auth/logout` | None | `204`. Revokes the session. |

A password has 12 to 128 characters. A sign-in that waits for its second factor expires after ten minutes.

## Two-step verification

| Request | Body | Success |
| --- | --- | --- |
| `GET /auth/two-step` | None | `200` `{"enabled":false}` or `{"enabled":true,"recoveryCodesLeft":10}` |
| `POST /auth/two-step/enrollment` | None | `200` `{"secret":"<key>","uri":"otpauth://totp/…"}`. `409` if already on. |
| `POST /auth/two-step/confirmation` | `{"code":"123456"}` | `200` `{"recoveryCodes":["<code>"]}` with ten codes, shown only here. Signs out the parent's other browsers. A wrong code answers `400`. |
| `DELETE /auth/two-step` | `{"password":"<password>","code":"123456"}`, or `recoveryCode` instead of `code` | `204`. A wrong password or code answers `400`. `409` if already off. |

## Children

| Request | Body | Success |
| --- | --- | --- |
| `GET /children` | None | `200` `[{"id":"<child-id>","displayName":"Minh Anh"}]`, sorted by name |
| `POST /children` | `{"displayName":"Minh Anh"}` | `201` with the new child |
| `GET /children/<child-id>` | None | `200` with the child |
| `PATCH /children/<child-id>` | `{"displayName":"Minh Anh"}` | `200` with the updated child |

A name has 1 to 100 characters after trimming.

## Pairing

| Request | Body | Success |
| --- | --- | --- |
| `GET /children/<child-id>/pairing` | None | `200` `{"pairing":{"deviceId":"<id>","thingId":"<id>","pairedAt":"<time>"}}`, or `{"pairing":null}` |
| `POST /children/<child-id>/pairing` | `{"code":"<12 characters>"}` | `201` with the same body as `GET`. `409` if the child or the device already has one. |
| `DELETE /children/<child-id>/pairing` | `{"deviceId":"<id>"}` | `204`, also when no device is paired. `409` if another device is paired. |

The operator issues the code with [`demo:issue-pairing-code`](../backend/README.md#operator-commands). `DELETE` names the device so that an outdated page cannot unpair a newer one.

## Location

`GET /children/<child-id>/location` answers:

```json
{
  "childId": "<child-id>",
  "location": { "lat": 10.77, "lon": 106.66, "updatedAt": "2026-01-01T00:00:00.125Z" },
  "locationStatus": "FRESH",
  "freshForMs": 4875
}
```

| `locationStatus` | Meaning |
| --- | --- |
| `FRESH` | The position is at most five seconds old. |
| `LAST_KNOWN` | The position is older, or a GPS jump followed it. |
| `UNAVAILABLE` | There is no position, and `location` is `null`. |

`freshForMs` is the number of milliseconds the position stays current, or `null` when it is not `FRESH`. A client counts it down from the moment it sent the request, so it needs no synchronized clock and never shows a position as current for too long.

## Allowed area and monitoring

| Request | Body |
| --- | --- |
| `GET /children/<child-id>/geofence` | None |
| `PUT /children/<child-id>/geofence` | One of the two shapes below |
| `PUT /children/<child-id>/geofence/monitoring` | `{"enabled":true}` or `{"enabled":false}` |

```json
{ "type": "CIRCLE", "center": { "lat": 10.77, "lon": 106.66 }, "radiusMeters": 100 }
```

```json
{
  "type": "POLYGON",
  "points": [
    { "lat": 10.77, "lon": 106.66 },
    { "lat": 10.77, "lon": 106.67 },
    { "lat": 10.78, "lon": 106.67 },
    { "lat": 10.78, "lon": 106.66 }
  ]
}
```

All three requests answer `200` with the same snapshot. Turning monitoring on without a saved area answers `409`.

| Field | Value |
| --- | --- |
| `childId` | The child's ID |
| `geofence` | The saved area, or `null` |
| `monitoringEnabled` | `true` or `false` |
| `result` | `INSIDE`, `OUTSIDE`, or `UNKNOWN`. `null` while monitoring is off. |
| `freshForMs` | How long an `INSIDE` or `OUTSIDE` result stays current, otherwise `null` |
| `activeAlert` | While the result is `OUTSIDE`: `id`, `childId`, `location`, and `delivery`. Otherwise `null`. |
| `monitoringWarning` | While location updates have stopped: `id`, `startedAt`, `lastUpdatedAt`, and `delivery`. Otherwise `null`. |

`delivery` shows how the parent was notified, for example `{"push":"FAILED","email":"SENT"}`. `push` is `WAITING`, `SENT`, or `FAILED`. `email` has the same values, or `null` while no email is due.

Rules for a four-point area:

- The points are joined in the order given, and the last point connects to the first.
- The four points must differ, and the enclosed area must be above zero.
- Edges may not cross or touch each other.
- A point may not lie on a pole, an edge may not span exactly 180° of longitude, and the area may not enclose a pole.

## Notifications

| Request | Body | Success |
| --- | --- | --- |
| `GET /notifications/alerts` | None | `200` with the open alerts of the parent's children that are currently `OUTSIDE`: the fields of `activeAlert` plus `childName` and `freshForMs` |
| `GET /notifications/push-key` | None | `200` `{"publicKey":"<key>"}`. The key is `null` when notifications are not configured. |
| `PUT /notifications/subscriptions` | The browser's `PushSubscription.toJSON()` | `204`. `409` when notifications are not configured. |
| `DELETE /notifications/subscriptions` | `{"endpoint":"<url>"}` | `204` |

The API accepts only the push services of Chrome, Edge, Firefox, and Safari. A parent can register ten browsers. An eleventh replaces the oldest.

The service worker receives one of these payloads:

```json
{ "kind": "OUT_OF_AREA", "alertId": "<id>", "childId": "<id>", "childName": "Minh Anh", "lat": 10.78, "lon": 106.66, "updatedAt": "<time>" }
```

```json
{ "kind": "GPS_LOSS", "warningId": "<id>", "childId": "<id>", "childName": "Minh Anh", "lastUpdatedAt": "<time>", "lat": 10.77, "lon": 106.66 }
```

In a `GPS_LOSS` payload, `lastUpdatedAt`, `lat`, and `lon` are `null` when no position was ever received.

## Health check

`GET /health` answers `200` `{"status":"ok","watchdog":"running"}`. `"watchdog":"stale"` means that the watchdog has not reported for more than two seconds. An unusable database answers `503`. Only the CLMS computer can reach this route.
