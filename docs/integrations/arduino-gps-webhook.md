# Arduino Cloud GPS webhook contract

Use the [sanitized capture fixture](../../backend/test/fixtures/arduino-gps-webhook.json) to test the fields and types observed from the Arduino IoT Remote demo phone in SCRUM-6.

## Observed delivery

Thing-level **Data Forwarding** sends an HTTP `POST` with `Content-Type: application/json` to the configured URL. Other variable updates can trigger deliveries containing several variables. The capture had no authorization or signature header. The setup documentation describes a destination URL and omits custom authorization and signature header settings. [Arduino Cloud Webhooks](https://docs.arduino.cc/arduino-cloud/automations/webhooks)

## Payload

| Field | Observed type | CLMS interpretation |
| --- | --- | --- |
| `event_id` | String | A nonblank identifier for one webhook event. |
| `webhook_id` | String | Arduino Cloud's webhook identifier. |
| `device_id` | String | A nonblank identifier for the Arduino device. |
| `thing_id` | String | A nonblank identifier for the Arduino Thing. |
| `values` | Array of objects | Require exactly one entry whose `name` is `Gps`, independent of its position. Ignore the other named sensor entries. |
| `values[].id` | String | Identifies the Cloud Variable. |
| `Gps.value.lat`, `Gps.value.lon` | Numbers | Latitude and longitude in decimal degrees. Require finite values within `[-90, 90]` and `[-180, 180]`, respectively. |
| `Gps.updated_at` | String | Require a valid calendar date and UTC time with seconds, up to three fractional digits, and a `Z` suffix. This is the Cloud Variable update time. The capture did not expose the phone's GPS fix time. |
| `values[].persist`, `values[].created_by` | Boolean, string | Observed Cloud Variable metadata. |

## Ingress authentication

Use `POST /webhooks/arduino/gps/<token>` over HTTPS. Set `CLMS_ARDUINO_WEBHOOK_TOKEN` to 32 random bytes encoded as unpadded base64url and `CLMS_ARDUINO_WEBHOOK_DEVICE_ID` to the prepared phone's Arduino device ID. To accept several devices, separate their IDs with commas. Spaces around each ID and empty entries are ignored. The receiver requires the token and at least one device ID and checks the token before parsing JSON. The payload `device_id` must match a configured device. Both IDs must match an approved pairing and its registered Thing in SQLite. The pairing provides the destination child profile.

Treat the full webhook URL as a bearer credential. Keep request paths and bodies out of logs, shell command arguments, and shared evidence. Cloudflare terminates public HTTPS, carries traffic over its tunnel to `cloudflared`, and forwards it over loopback through Caddy to NestJS. The parent API stays on localhost.

## Report ordering and responses

After authentication, payload validation, and pairing checks, record the event ID for the life of the demo pairing. Ignore a seen ID even if the payload timestamp changes. For a new ID, reject GPS whose age at receipt is outside the inclusive range of zero to five seconds. Advance the position only if the Cloud update time is strictly newer than the stored one and the point is not a [GPS jump](#gps-jumps). The [Demo 1 spec](../specs/clms-demo-1.md#geofences-and-monitoring) defines how later monitoring derives freshness from that time. [Unpairing](../specs/scrum-34-unpair-or-replace-device.md) forgets the pairing's event IDs and stored point, and the device's later reports answer `403`.

| Status | Outcome |
| --- | --- |
| `204` | A position advanced, the event ID was already seen, a valid point has a timestamp equal to or older than the stored point, or the point is a GPS jump. The body is empty. |
| `400` | The JSON or GPS fields are invalid, or a new event's valid timestamp is too old or in the future. A structurally valid event from the paired device is remembered even when rejected for age. |
| `403` | The device is outside the token's scope, the device is unpaired, or the Thing does not match. |
| `404` | The receiver is disabled, the URL is missing a valid token, or the method or path does not match. |
| `429` | The device exceeded its [webhook request limit](../specs/scrum-25-rate-limits.md#request-rate-limits). `Retry-After` gives the whole seconds to wait. The report is not recorded. |

## GPS jumps

Arduino IoT Remote sends no accuracy estimate, so CLMS judges a point only by the implied speed from the stored point, the last accepted fix. A **GPS jump** is a point whose great-circle distance from the stored point exceeds 50 m/s multiplied by the time between their Cloud update times, with that time floored at one second. A move of 50 m or less is therefore never a jump. The check applies only while the stored point is at most five seconds older than the new point. A point with no stored point, such as the first after pairing, or with an older stored point is accepted unchecked.

A jump leaves the stored point and its time unchanged and marks it suspect until the next accepted point. While it is suspect, the [location response](../api/demo-1-parent-api.md#requests-and-responses) reports it as last known and active monitoring reports `UNKNOWN`. A jump does not count as a report for freshness. The backend logs each jump with the child ID and implied speed. The [SCRUM-30 spec](../specs/scrum-30-gps-jumps.md) records why these values were chosen.

## Run the live demo receiver on Windows

To try CLMS without a phone, use the [GPS simulator](../../backend/README.md#simulate-gps-without-a-phone) instead of these steps. Each tester uses their own phone, Arduino Thing, private spreadsheet and Apps Script project, and local CLMS instance. Script properties apply to the project, so sharing a project also shares its CLMS destination.

```text
Arduino IoT Remote → Arduino Cloud Thing → Apps Script /exec → Quick Tunnel → local CLMS webhook
                                              └─→ private Google Sheet
```

1. Use the SCRUM-9 backend and fictitious parent accounts. Prepare and pair your Arduino IoT Remote phone using the [parent API handoff](../api/demo-1-parent-api.md#prepare-and-pair-the-phone). Synchronize the demo machine's clock. Use the same local SQLite file for the API and pairing CLI. Stop the API after pairing so you can restart it with ingress enabled.
2. Install [Caddy](https://caddyserver.com/docs/install) and [`cloudflared`](https://developers.cloudflare.com/tunnel/setup/). Save this configuration as `Caddyfile` in a temporary directory and run `caddy validate --config Caddyfile --adapter caddyfile`, then `caddy run --config Caddyfile --adapter caddyfile` there. Use a separate terminal for the tunnel.

   ```caddyfile
   {
       admin off
       persist_config off
       log {
           output discard
       }
   }

   http://:8080 {
       bind 127.0.0.1

       @arduino {
           method POST
           path_regexp ^/webhooks/arduino/gps/[A-Za-z0-9_-]{43}$
       }

       handle @arduino {
           reverse_proxy 127.0.0.1:3000 {
               header_up -Cookie
               header_up -Authorization
           }
       }

       handle {
           header Content-Type application/json
           respond `{"statusCode":404,"message":"Not Found"}` 404
       }
   }
   ```

3. Start the temporary tunnel. Copy the `https://…trycloudflare.com` address printed by this command. [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

   ```powershell
   cloudflared tunnel --loglevel info --url http://127.0.0.1:8080 2>&1 |
       ForEach-Object {
           if ($_ -match '\|\s+(https://[a-z0-9-]+\.trycloudflare\.com)\s+\|') {
               $Matches[1]
           }
       }
   ```

   To use ngrok instead, run `ngrok http 127.0.0.1:8080` and copy the HTTPS forwarding address it prints. The tunnel still reaches only Caddy, which exposes only the webhook path. Use that host wherever the steps below name the Quick Tunnel host. [ngrok documentation](https://ngrok.com/docs/)

4. In a private PowerShell session in `backend/`, set the device ID and generate a process-local token. With clipboard history and sync disabled, copy the full CLMS webhook URL for step 5. Keep this session open so the backend can inherit the token.

   ```powershell
   $clmsTunnelHost = '<quick-tunnel-host-without-https>'
   $env:CLMS_ARDUINO_WEBHOOK_DEVICE_ID = '<arduino-device-id>'
   $env:CLMS_ARDUINO_WEBHOOK_TOKEN = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))"
   Set-Clipboard -Value "https://$clmsTunnelHost/webhooks/arduino/gps/$($env:CLMS_ARDUINO_WEBHOOK_TOKEN)"
   ```

5. Create an empty private Google Sheet with a tab named `Gps`. Open **Extensions → Apps Script** and copy in the [team relay template](https://github.com/DuyTuong101/clms-child-location-monitoring-system/blob/6cf727e7aee887293bcef1b9e9361ae8bf2dcfd6/backend/apps-script/Code.gs). In `writeReadings`, replace the statement that calls `getActiveSpreadsheet()` with the two lines below. The web app needs to open a specific spreadsheet and tab. [Google Apps Script bound-script methods](https://developers.google.com/apps-script/guides/bound#special_methods)

   ```javascript
   const spreadsheetId = PropertiesService.getScriptProperties().getProperty('CLMS_TEST_SPREADSHEET_ID');
   const sheet = SpreadsheetApp.openById(spreadsheetId).getSheetByName('Gps');
   ```

   In **Project Settings → Script Properties**, add these values and save. [Google Apps Script property settings](https://developers.google.com/apps-script/guides/properties#manage_script_properties_manually)

   | Property | Value |
   | --- | --- |
   | `CLMS_RECEIVER_URL` | Full CLMS webhook URL copied in step 4, including the path and token. |
   | `ARDUINO_WEBHOOK_KEY` | A separate random URL-safe secret for requests from Arduino Cloud. |
   | `CLMS_TEST_SPREADSHEET_ID` | The ID between `/d/` and `/edit` in the private spreadsheet's URL. |

   To generate and copy the Arduino key separately from the CLMS token, run these commands. Paste the value into `ARDUINO_WEBHOOK_KEY`, then clear the clipboard with `Set-Clipboard -Value ' '`.

   ```powershell
   $clmsRelayKey = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))"
   Set-Clipboard -Value $clmsRelayKey
   ```

6. Deploy through **Deploy → New deployment → Web app**. Set **Execute as** to **Me** and **Who has access** to **Anyone** so Arduino Cloud can call the web app. In your Arduino Thing's **Data Forwarding**, paste the deployed URL ending in `/exec` and append `?key=<ARDUINO_WEBHOOK_KEY>` using your relay key. Keep both complete URLs private. [Google Apps Script web app deployment](https://developers.google.com/apps-script/guides/web#deploy_a_script_as_a_web_app)
7. Run `npm run build` and `npm run start:prod` on port `3000` in the backend terminal from step 4. Start `npm run start:watchdog` in another terminal with the same environment, and check that `GET /health` on localhost reports `"watchdog":"running"`. Check that the tunnel rejects a POST with a dummy token, a request to `/children`, and a request to `/health` with `404`. The health check stays on loopback. Trigger two GPS updates in IoT Remote. Read `GET /children/<child-id>/location` on localhost after each update. The owner should see a position and increasing `updatedAt` values. The other parent should receive `404`. A spreadsheet row confirms arrival at Apps Script. The owner reads confirm CLMS ingestion. [Parent API handoff](../api/demo-1-parent-api.md#requests-and-responses)
8. Record the results in the [acceptance checklist](../acceptance/clms-demo-1.md#scrum-9-gps-ingestion) with credentials, complete URLs, coordinates, and Arduino IDs removed. Disable forwarding on your test Thing, stop the tunnel and Caddy, and close the backend session to discard the token. For the next run, generate a fresh token and update `CLMS_RECEIVER_URL` with the new tunnel address and token. Reuse the same Apps Script deployment URL and Arduino key.

If Apps Script reports a DNS error for a `trycloudflare.com` address, check that the tunnel is running and update `CLMS_RECEIVER_URL` to the address printed by the current tunnel. If CLMS rejects a report for age, check clock synchronization and confirm IoT Remote is sending new GPS samples.

## Verification at the HTTP boundary

| Ticket | Scenario | Expected result |
| --- | --- | --- |
| SCRUM-9 | Send valid GPS with the correct token for a paired device and Thing | The owner can read the new position and Cloud timestamp. |
| SCRUM-9 | Test missing or wrong tokens, an unpaired device, and a mismatched Thing | Each request is rejected and stored location data stays intact. |
| SCRUM-9 | Replay an event unchanged, reuse its ID with a newer time, then send new IDs with equal or older times | The position and expiration stay intact in all four cases. |
| SCRUM-9 | Send mixed-sensor data with unusable GPS or a missing or invalid `Gps.updated_at` | The last known position, timestamp, and expiration stay intact. |
| SCRUM-12 | Advance the clock to the freshness limit and beyond with monitoring active and no further deliveries | At the limit the location is fresh. Beyond it the API reports `UNKNOWN` and retains the last known position and timestamp. A newer, fresh report restores classification. |
| SCRUM-30 | Send a point far beyond 50 m/s from the stored point, then a plausible point, then a far point more than five seconds after the stored point | The jump answers `204`, keeps the stored point as last known, and reports `UNKNOWN` without an alert. The plausible point and the late far point are both accepted. |
