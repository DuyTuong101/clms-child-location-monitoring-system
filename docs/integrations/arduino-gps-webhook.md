# Arduino Cloud GPS webhook contract

This contract covers the Arduino IoT Remote phone used in CLMS Demo 1. The payload shape came from a real delivery from the phone's Arduino Cloud Thing. The [sanitized fixture](../../backend/test/fixtures/arduino-gps-webhook.json) preserves the observed fields and types. [SCRUM-6](https://clms-ase.atlassian.net/browse/SCRUM-6)

## Observed delivery

Arduino IoT Remote publishes the phone's GPS to its Thing. Thing-level **Data Forwarding (Webhook)** submits an HTTP `POST` with `Content-Type: application/json` to the configured URL. Updates to other Thing variables can also trigger deliveries, and the JSON can include several variables. The captured request showed no authorization or signature header. The documented Thing-level setup exposes a destination URL and lists no custom authorization or signature header setting. [Arduino Cloud Webhooks](https://docs.arduino.cc/arduino-cloud/automations/webhooks)

| Field | Observed type | CLMS interpretation |
| --- | --- | --- |
| `event_id` | String | Identifies one webhook event for replay detection. |
| `webhook_id` | String | Arduino Cloud's webhook identifier. |
| `device_id` | String | Identifies the Arduino device in the approved pairing. |
| `thing_id` | String | Identifies the Arduino Thing. Check that it matches the Thing registered for the paired device. |
| `values` | Array of objects | Read the entry whose `name` is exactly `Gps`, independent of its position in the array. |
| `values[].id` | String | Identifies the Cloud Variable. |
| `Gps.value.lat`, `Gps.value.lon` | Numbers | Latitude and longitude in decimal degrees. Require finite values within `[-90, 90]` and `[-180, 180]`, respectively. |
| `Gps.updated_at` | String | Require a valid UTC timestamp for the last Arduino Cloud update of the `Gps` variable. |
| `values[].persist`, `values[].created_by` | Boolean, string | Observed Cloud Variable metadata. |

## Demo ingress and freshness

- Use an HTTPS URL with a deployment-generated random token in the path. Treat the token as a bearer credential for the demo receiver. Reject requests with a missing or invalid token before processing GPS. Then verify that the request's device and Thing match an approved pairing. The payload identifiers serve as routing and replay identifiers.
- Keep the token in deployment secrets. Redact the secret-bearing path in both proxy and application logs before exposing the receiver. Keep real tokens out of fixtures, Jira and shared examples. Restrict this approach to the demo phone and rotate the token after the demo.
- Use `Gps.updated_at` as the location timestamp for Demo 1. This is the Cloud Variable update time. The time of the iPhone's GPS fix was unavailable in the captured payload. Use the same Cloud timestamp when displaying the last known location. A missing or invalid timestamp leaves the stored position and expiration unchanged, regardless of when the webhook arrived. [Arduino Cloud Webhooks](https://docs.arduino.cc/arduino-cloud/automations/webhooks)
- Ignore a repeated `event_id`. For each approved paired device, a valid GPS value can advance the last known position only when its `Gps.updated_at` is strictly newer than the stored timestamp. An equal or older timestamp leaves the position and expiration unchanged, including when a different sensor produced a new event. A delivery without a usable `Gps` entry also leaves the last known position unchanged.
- Calculate age as current time minus `Gps.updated_at`. A valid location is fresh through 5 seconds and expires when its age exceeds 5 seconds. During active monitoring, display `UNKNOWN` once the location expires, even if the webhook is silent. A newer, fresh report allows CLMS to evaluate the location again.

## Verification at the HTTP boundary

The real capture verified the delivery shape and field types. The following tests apply once the receiver is implemented.

| Ticket | Scenario | Expected result |
| --- | --- | --- |
| SCRUM-9 | Submit a valid GPS event with the correct token for a paired device and Thing | The authorized parent can retrieve the updated position and its Cloud update timestamp. |
| SCRUM-9 | Submit a request with a missing or incorrect token | The request is rejected and stored location data stays intact. |
| SCRUM-9 | Submit a valid-token request for an unpaired device or a mismatched Thing | The request is rejected and stored location data stays intact. |
| SCRUM-9 | Replay an event, reuse its ID with a newer timestamp in a synthetic request, then submit new events with equal and older GPS timestamps | The existing location and expiration stay intact in all four cases. |
| SCRUM-9 | Submit a mixed-sensor delivery without a valid GPS value, or with a missing or invalid `Gps.updated_at` | The last known GPS position, timestamp, and expiration stay intact. |
| SCRUM-12 | Keep monitoring active and advance the clock to exactly 5 seconds, then beyond 5 seconds, without new deliveries | The location is fresh at 5 seconds. Beyond 5 seconds, the API reports `UNKNOWN` and retains the last known location with its Cloud timestamp. A newer, fresh report restores classification. |

[SCRUM-9](https://clms-ase.atlassian.net/browse/SCRUM-9) · [SCRUM-12](https://clms-ase.atlassian.net/browse/SCRUM-12)
