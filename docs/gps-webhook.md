# GPS webhook

How GPS reports reach CLMS, which reports it accepts, and how to connect a real phone.

## Request

Arduino Cloud sends `POST /webhooks/arduino/gps/<token>` with a JSON body when a variable of the Thing changes:

```json
{
  "event_id": "<event-id>",
  "webhook_id": "<webhook-id>",
  "device_id": "<device-id>",
  "thing_id": "<thing-id>",
  "values": [
    {
      "id": "<variable-id>",
      "name": "Gps",
      "value": { "lat": 10.77, "lon": 106.66 },
      "updated_at": "2026-01-01T00:00:00.125Z"
    }
  ]
}
```

| Field | Rule |
| --- | --- |
| `event_id`, `device_id`, `thing_id` | Not blank |
| `values` | Exactly one entry is named `Gps`. Other variables are ignored. |
| `Gps.value.lat`, `Gps.value.lon` | Numbers within ±90 and ±180 |
| `Gps.updated_at` | A valid UTC time. This is the Cloud update time, from which CLMS measures age. Arduino Cloud does not send the phone's own GPS time. |

The [test fixture](../backend/test/fixtures/arduino-gps-webhook.json) is a complete request captured from a real phone, with its identifiers and position replaced.

## Authentication

Arduino Cloud cannot sign a request or add a header, so the URL carries a secret token of 32 random bytes.

- `CLMS_ARDUINO_WEBHOOK_TOKEN` holds the token. CLMS checks it before it reads the body.
- `CLMS_ARDUINO_WEBHOOK_DEVICE_ID` lists the accepted device IDs, separated by commas.
- The device must be paired with a child, and its Thing must match the one recorded for the pairing.

Treat the complete URL as a password.

## Which reports are accepted

CLMS checks a report in this order:

| Check | Answer when it fails |
| --- | --- |
| The token is correct | `404` |
| The device is within its request limit | `429` |
| The fields are valid | `400` |
| The device is listed and paired, and its Thing matches | `403` |
| The event has not been seen before | `204`, ignored |
| The report is between 0 and 5 seconds old | `400` |
| The report is newer than the stored position | `204`, ignored |
| The report is not a GPS jump | `204`, not accepted |

An accepted report answers `204` and becomes the child's current position.

### GPS jumps

A report is a GPS jump when the child would have to move faster than 50 m/s from the last accepted position. The elapsed time counts as at least one second, so a move of 50 m or less is never a jump.

After a jump, CLMS keeps the previous position as last known and reports `UNKNOWN` until it accepts another report. The check does not apply when the last position is more than five seconds older than the new one, or when there is none.

## Connect a real phone

The [GPS simulator](../backend/README.md#simulate-gps) replaces all of these steps for a trial without a phone.

```text
Arduino IoT Remote → Arduino Cloud → Apps Script → HTTPS tunnel → Caddy → CLMS
```

The Apps Script relay gives Arduino Cloud a fixed address while the tunnel address changes. It also writes each reading to a private Google Sheet. Caddy exposes only the webhook path.

You need an Arduino Cloud account, a Google account, the Arduino IoT Remote app on the phone, [Caddy](https://caddyserver.com/docs/install), and [cloudflared](https://developers.cloudflare.com/tunnel/setup/) or [ngrok](https://ngrok.com/docs/).

### 1. Prepare CLMS

1. In Arduino IoT Remote, let the phone share its GPS as a device. In Arduino Cloud, note the device ID and the Thing ID, and check that the location variable is named `Gps`.
2. In `backend/.env`, add the device ID to `CLMS_ARDUINO_WEBHOOK_DEVICE_ID`.
3. Start CLMS and pair the device as the [README](../README.md#try-it-without-a-phone) shows, with the real device ID and Thing ID.
4. Synchronize the computer's clock. CLMS rejects reports that look old or come from the future.

### 2. Start Caddy and the tunnel

1. Save this as `Caddyfile` in an empty folder outside the repository:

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

2. In that folder, run `caddy run --config Caddyfile --adapter caddyfile`.
3. In another terminal, run `cloudflared tunnel --url http://127.0.0.1:8080`, or `ngrok http 127.0.0.1:8080`. Note the HTTPS address it prints.

The webhook URL is now `https://<tunnel-host>/webhooks/arduino/gps/<token>`, with the token from `backend/.env`.

### 3. Set up the relay

1. Create an empty Google Sheet with a tab named `Gps`. Open **Extensions → Apps Script** and paste in [`Code.gs`](../backend/apps-script/Code.gs).
2. Generate a second secret for the relay:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
   ```

3. In **Project Settings → Script Properties**, add:

   | Property | Value |
   | --- | --- |
   | `CLMS_RECEIVER_URL` | The webhook URL from step 2 |
   | `ARDUINO_WEBHOOK_KEY` | The relay secret |
   | `CLMS_SPREADSHEET_ID` | The part of the sheet's URL between `/d/` and `/edit` |

4. Choose **Deploy → New deployment → Web app**. Set **Execute as** to **Me** and **Who has access** to **Anyone**.
5. In the Thing's **Data Forwarding** settings in Arduino Cloud, enter the deployed URL that ends in `/exec`, followed by `?key=<relay secret>`.

### 4. Check it

Move the phone or refresh its GPS in the app. The child's marker appears on the website, and its update time advances with each report.

| Problem | Cause and fix |
| --- | --- |
| A row appears in the sheet, but the website does not change | The tunnel address changed. Update `CLMS_RECEIVER_URL`. |
| CLMS answers `400` to every report | The computer's clock is wrong, or the phone sends old samples. |
| CLMS answers `403` | The device ID is not listed, or the device or its Thing is not the paired one. |

When you finish, turn off Data Forwarding and stop the tunnel and Caddy.
