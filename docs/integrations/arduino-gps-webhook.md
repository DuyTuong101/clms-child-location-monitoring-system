# Arduino Cloud GPS webhook contract

## Delivery status

**Implementation delivered:** the NestJS receiver validates Arduino GPS payloads, authenticates the backend token, stores paired locations, and provides an owner-only location read endpoint. The Apps Script relay preserves spreadsheet logging and forwards the original payload. A local-only test mode can stage valid GPS reports before pairing.

**Automated validation:** backend build and lint pass; the focused GPS receiver suite has 8 passing e2e tests, and the Apps Script relay suite has 4 passing tests.

**Live deployment verification:** still pending. Apps Script requests have reached the NestJS endpoint, but earlier requests were rejected because the device had no paired child profile. Restart the backend after enabling the local test mode, send a fresh relay event, and confirm a row in `arduino_unpaired_gps_reports` to complete the live smoke test.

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

- The NestJS receiver is `POST /integrations/arduino/gps/:token`. Configure `CLMS_ARDUINO_WEBHOOK_TOKEN` as a random 64-character hexadecimal value. Generate one with `openssl rand -hex 32`.
- In Arduino Cloud Data Forwarding, set the destination to `https://<public-host>/integrations/arduino/gps/<token>`. Use the app's public HTTPS URL, or expose local port 3000 through an HTTPS tunnel for development. Arduino Cloud cannot reach `localhost` directly.
- The route is public to Arduino Cloud but rejects requests without the configured token. Store the token in deployment secrets or the process environment, not source control. Redact the path in proxy and application logs, use placeholders in shared material, limit it to the demo phone, and rotate it after the demo.
- The receiver returns `200` with `{"accepted":true,"updated":true}` when it stores a newer GPS report. It acknowledges duplicate, stale, or non-GPS events with `updated:false`. Invalid payloads or unpaired/mismatched devices are rejected.
- A valid GPS report is associated with the child profile paired to both the reported `device_id` and `thing_id`. The latest position advances only for a strictly newer `Gps.updated_at`; duplicate `(webhook_id, event_id)` pairs are ignored.
- For a local relay connectivity test before creating a child profile, set `CLMS_ARDUINO_TEST_UNPAIRED_GPS=true` in `backend/.env` and restart the backend. Valid unpaired GPS reports are then stored as the latest report per device and Thing in `arduino_unpaired_gps_reports`, return `{"accepted":true,"updated":false,"paired":false}`, and are not assigned to a child. Remove the setting or set it to `false` after testing; this mode is disabled by default.

## Apps Script relay

Use the [Apps Script relay](../../backend/apps-script/Code.gs) if Arduino Cloud accepts a Google Apps Script web app URL but rejects the app's public host. It preserves the existing spreadsheet log (receive time, variable name, Thing ID, and value) and forwards the original JSON body to the NestJS receiver. It does not replace the HTTPS tunnel or public backend.

1. Open the existing spreadsheet-bound Apps Script project that currently writes these webhook rows, and replace its `Code.gs` with the repository's version. The script uses the active spreadsheet.
2. In **Project Settings > Script Properties**, add `ARDUINO_WEBHOOK_KEY` with a random 64-character hexadecimal value and `CLMS_RECEIVER_URL` with the full HTTPS NestJS URL, including `/integrations/arduino/gps/<backend-token>`.
3. In **Deploy > Manage deployments**, edit the existing Web app deployment, choose a new version, and deploy it. Keep **Execute as me** and allow access to anyone who can send the webhook. Google Workspace policies may restrict public deployments.
4. Configure Arduino Cloud Data Forwarding with the deployed `/exec` URL and the separate ingress key: `https://script.google.com/macros/s/<deployment-id>/exec?key=<arduino-webhook-key>`.
5. Authorize the script's external request permission when prompted. Keep both keys out of source control and rotate them after the demo.

The response reports `spreadsheet` and `application` outcomes separately. A spreadsheet write failure does not prevent forwarding to CLMS, and a CLMS failure does not erase the spreadsheet record. Object-valued variables such as `Gps` are stored as JSON text in the value cell.

To verify forwarding, open the Apps Script project's **Executions** page, select the latest `doPost`, and inspect its execution logs. The script logs a status-only JSON result: `status:"success"`, `spreadsheet:"written"`, `application:"forwarded"`, and `applicationHttpStatus:200` means the backend returned a successful response. The log does not include tokens or GPS values.

Google Content Service responses redirect to a one-time `script.googleusercontent.com` URL. Confirm that Arduino Cloud follows this response redirect by testing a real delivery; URL acceptance alone does not verify end-to-end delivery. If Arduino does not follow it, use a directly reachable backend endpoint or another relay that returns a non-redirect response.

- Display `Gps.updated_at` for current and last known positions. It is the Cloud Variable update time. The capture did not expose the phone's GPS fix time.
- Ignore duplicate `event_id` values. Only advance the stored position and expiration when a valid report has a strictly newer `Gps.updated_at`. Missing or invalid GPS or timestamps leave both intact. Apply the [Demo 1 freshness rule](../specs/clms-demo-1.md#geofences-and-monitoring) using the age from `Gps.updated_at`.

## Verification at the HTTP boundary

Run `npm run test:e2e` from `backend/` for the receiver's HTTP-boundary tests. For an Arduino Cloud smoke test, send a valid report for the paired device and Thing and verify that the `child_locations` row for that child profile contains the submitted coordinates and Cloud timestamp.

| Ticket | Scenario | Expected result |
| --- | --- | --- |
| SCRUM-9 | Send valid GPS with the correct token for a paired device and Thing | CLMS stores the new position and Cloud timestamp for the paired child profile. |
| SCRUM-9 | Test missing or wrong tokens, an unpaired device, and a mismatched Thing | Each request is rejected and stored location data stays intact. |
| SCRUM-9 | Replay an event unchanged, reuse its ID with a newer time, then send new IDs with equal or older times | The position and expiration stay intact in all four cases. |
| SCRUM-9 | Send mixed-sensor data with unusable GPS or a missing or invalid `Gps.updated_at` | The last known position, timestamp, and expiration stay intact. |
| SCRUM-12 | Advance the clock to the freshness limit and beyond with monitoring active and no further deliveries | At the limit the location is fresh. Beyond it the API reports `UNKNOWN` and retains the last known position and timestamp. A newer, fresh report restores classification. |
