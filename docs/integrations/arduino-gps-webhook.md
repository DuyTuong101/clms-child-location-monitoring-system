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

Use `POST /webhooks/arduino/gps/<token>` over HTTPS. Set `CLMS_ARDUINO_WEBHOOK_TOKEN` to 32 random bytes encoded as unpadded base64url and `CLMS_ARDUINO_WEBHOOK_DEVICE_ID` to the prepared phone's Arduino device ID. The receiver requires both settings and checks the token before parsing JSON. The payload `device_id` must match the configured device. Both IDs must match an approved pairing and its registered Thing in SQLite. The pairing provides the destination child profile.

Treat the full webhook URL as a bearer credential. Keep request paths and bodies out of logs, shell command arguments, and shared evidence. Cloudflare terminates public HTTPS, carries traffic over its tunnel to `cloudflared`, and forwards it over loopback through Caddy to NestJS. The parent API stays on localhost.

## Report ordering and responses

After authentication, payload validation, and pairing checks, record the event ID for the life of the demo pairing. Ignore a seen ID even if the payload timestamp changes. For a new ID, reject GPS whose age at receipt is outside the inclusive range of zero to five seconds. Advance the position only if the Cloud update time is strictly newer than the stored one. The [Demo 1 spec](../specs/clms-demo-1.md#geofences-and-monitoring) defines how later monitoring derives freshness from that time.

| Status | Outcome |
| --- | --- |
| `204` | A position advanced, the event ID was already seen, or a valid point has a timestamp equal to or older than the stored point. The body is empty. |
| `400` | The JSON or GPS fields are invalid, or a new event's valid timestamp is too old or in the future. A structurally valid event from the paired device is remembered even when rejected for age. |
| `403` | The device is outside the token's scope, the device is unpaired, or the Thing does not match. |
| `404` | The receiver is disabled, the URL is missing a valid token, or the method or path does not match. |

## Run the live demo receiver on Windows

1. Use a test phone and fictitious parent accounts. Prepare the Arduino IoT Remote phone and pair it using the [parent API handoff](../api/demo-1-parent-api.md#prepare-and-pair-the-phone). Synchronize the demo machine's clock. Use the same local SQLite file for the API and pairing CLI. Stop the API after pairing so you can restart it with ingress enabled.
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

3. Start the temporary tunnel. This command extracts only the startup hostname from the connector output. Update the forwarding URL if a tunnel restart changes the hostname. [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

   ```powershell
   cloudflared tunnel --loglevel info --url http://127.0.0.1:8080 2>&1 |
       ForEach-Object {
           if ($_ -match '\|\s+(https://[a-z0-9-]+\.trycloudflare\.com)\s+\|') {
               $Matches[1]
           }
       }
   ```

4. In a private PowerShell session in `backend/`, set the device ID and generate a process-local token. With clipboard history and sync disabled, copy the URL and paste it into the private Arduino Cloud Thing Data Forwarding settings.

   ```powershell
   $clmsTunnelHost = '<quick-tunnel-host-without-https>'
   $env:CLMS_ARDUINO_WEBHOOK_DEVICE_ID = '<arduino-device-id>'
   $env:CLMS_ARDUINO_WEBHOOK_TOKEN = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))"
   Set-Clipboard -Value "https://$clmsTunnelHost/webhooks/arduino/gps/$($env:CLMS_ARDUINO_WEBHOOK_TOKEN)"
   ```

   Clear the clipboard with `Set-Clipboard -Value ' '` after pasting. Save the URL only if Arduino Cloud enables the save control. If it rejects the hostname, preserve the current forwarding setting, stop the tunnel, and record the blocker in the [acceptance checklist](../acceptance/clms-demo-1.md#scrum-9-gps-ingestion). Once the URL is accepted, run `npm run build` and `npm run start:prod` on port `3000` in the backend terminal.

5. Check that the public hostname rejects a POST with a dummy token and a request to `/children`. Trigger two GPS updates from the prepared phone. Read the [parent location API](../api/demo-1-parent-api.md#requests-and-responses) after each update and verify the owner sees the associated child and the increasing Cloud timestamps. Read the same profile as the other parent and expect `404`. Record the outcomes in the [acceptance checklist](../acceptance/clms-demo-1.md#scrum-9-gps-ingestion) with token, full URL, coordinates, and Arduino identifiers removed.
6. Disable Thing Data Forwarding, stop `cloudflared` and Caddy, and discard the token from the private backend session. Generate a fresh token for the next rehearsal. If a report was rejected for age, check clock synchronization and confirm the phone is producing new `Gps` updates before retrying.

## Verification at the HTTP boundary

| Ticket | Scenario | Expected result |
| --- | --- | --- |
| SCRUM-9 | Send valid GPS with the correct token for a paired device and Thing | The owner can read the new position and Cloud timestamp. |
| SCRUM-9 | Test missing or wrong tokens, an unpaired device, and a mismatched Thing | Each request is rejected and stored location data stays intact. |
| SCRUM-9 | Replay an event unchanged, reuse its ID with a newer time, then send new IDs with equal or older times | The position and expiration stay intact in all four cases. |
| SCRUM-9 | Send mixed-sensor data with unusable GPS or a missing or invalid `Gps.updated_at` | The last known position, timestamp, and expiration stay intact. |
| SCRUM-12 | Advance the clock to the freshness limit and beyond with monitoring active and no further deliveries | At the limit the location is fresh. Beyond it the API reports `UNKNOWN` and retains the last known position and timestamp. A newer, fresh report restores classification. |
