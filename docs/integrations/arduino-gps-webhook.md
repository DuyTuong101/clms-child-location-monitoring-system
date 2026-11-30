# Arduino Cloud GPS webhook contract

Use the [sanitized capture fixture](../../backend/test/fixtures/arduino-gps-webhook.json) to test the fields and types observed from the Arduino IoT Remote demo phone in SCRUM-6.

## Observed delivery

Thing-level **Data Forwarding** sends an HTTP `POST` with `Content-Type: application/json` to the configured URL. Other variable updates can trigger deliveries containing several variables. The capture had no authorization or signature header. The setup documentation describes a destination URL and omits custom authorization and signature header settings. [Arduino Cloud Webhooks](https://docs.arduino.cc/arduino-cloud/automations/webhooks)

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

- Configure an HTTPS receiver URL with a random token in the path. Reject missing or invalid tokens before processing GPS. Match both `device_id` and `thing_id` to the approved pairing.
- Store the token as a secret. Redact the path in proxy and application logs, use placeholders in shared material, limit it to the demo phone, and rotate it after the demo.
- Display `Gps.updated_at` for current and last known positions. It is the Cloud Variable update time. The capture did not expose the phone's GPS fix time.
- Ignore duplicate `event_id` values. Only advance the stored position and expiration when a valid report has a strictly newer `Gps.updated_at`. Missing or invalid GPS or timestamps leave both intact. Apply the [Demo 1 freshness rule](../specs/clms-demo-1.md#geofences-and-monitoring) using the age from `Gps.updated_at`.

## Verification at the HTTP boundary

Run these HTTP cases when the receiver is implemented.

| Ticket | Scenario | Expected result |
| --- | --- | --- |
| SCRUM-9 | Send valid GPS with the correct token for a paired device and Thing | The owner can read the new position and Cloud timestamp. |
| SCRUM-9 | Test missing or wrong tokens, an unpaired device, and a mismatched Thing | Each request is rejected and stored location data stays intact. |
| SCRUM-9 | Replay an event unchanged, reuse its ID with a newer time, then send new IDs with equal or older times | The position and expiration stay intact in all four cases. |
| SCRUM-9 | Send mixed-sensor data with unusable GPS or a missing or invalid `Gps.updated_at` | The last known position, timestamp, and expiration stay intact. |
| SCRUM-12 | Advance the clock to the freshness limit and beyond with monitoring active and no further deliveries | At the limit the location is fresh. Beyond it the API reports `UNKNOWN` and retains the last known position and timestamp. A newer, fresh report restores classification. |
