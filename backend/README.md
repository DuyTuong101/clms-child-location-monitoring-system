# CLMS Backend

Run the NestJS API for Demo 1 with Node.js 22.23.x and npm.

## Run locally

Set `CLMS_MFA_ENCRYPTION_KEY` as described below, then run these commands from
the repository root.

```bash
cd backend
npm ci
npm run start:dev
```

Open `http://localhost:3000/health` and check that the loopback API returns
`{"status":"ok","watchdog":"running"}`. It returns `503` when the SQLite database
is unusable, and `"watchdog":"stale"` when the watchdog below is not running. See
the [SCRUM-31 spec](../docs/specs/scrum-31-service-health.md#health-route) and the
[SCRUM-23 spec](../docs/specs/scrum-23-gps-loss-warnings.md#health).
Set `PORT` to change the port. Startup creates and migrates the SQLite file at
`.data/clms-demo-1.sqlite` relative to `backend/`, in write-ahead logging mode
with `-wal` and `-shm` files beside it. Set `CLMS_DB_PATH` to use
another local file. To tune sign-in and request limits, set the variables in the
[SCRUM-25 configuration table](../docs/specs/scrum-25-rate-limits.md#configuration).
To send browser notifications for out-of-area alerts, run
`npx web-push generate-vapid-keys` and set the three `CLMS_WEB_PUSH_` variables
described in the [SCRUM-22 spec](../docs/specs/scrum-22-push-alerts.md#sending).

The backend refuses to start without `CLMS_MFA_ENCRYPTION_KEY`, the key that
encrypts parents' authenticator keys for
[two-step verification](../docs/specs/scrum-32-two-step-verification.md#encryption-key).
Generate one once from `backend/` and keep it with the database, outside the
repository:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Starting with a different key leaves parents with two-step verification unable
to use their authenticator app. They can still sign in with a recovery code and
turn two-step verification off and on again.

To run the compiled API, use these commands from `backend/`.

```bash
npm run build
npm run start:prod
```

To email parents when a push cannot reach them, set `CLMS_SMTP_URL`
(`smtp://` or `smtps://` with credentials), `CLMS_EMAIL_FROM`, and
`CLMS_WEBSITE_URL` (the origin parents open) for both processes. Leave all three
unset to run without email. The [SCRUM-35 spec](../docs/specs/scrum-35-fallback-email.md#email-sender)
describes the rules.

In a second terminal with the same `CLMS_DB_PATH`, push, and email variables, start the
watchdog that warns parents when a monitored child's GPS reports stop. It is a
separate process, as the [SCRUM-23 spec](../docs/specs/scrum-23-gps-loss-warnings.md#watchdog-process)
explains.

```bash
npm run start:watchdog
```

## Work on the backend

- Run `npm run test:e2e` from `backend/` to check API behavior. See the [Backend CI workflow](../.github/workflows/backend-ci.yml) for the full check sequence.
- Keep Vite 8's TypeScript path resolution enabled in Vitest so Nest-generated aliases resolve in tests.
- To seed demo profiles or connect the website, use the [parent API handoff](../docs/api/demo-1-parent-api.md).
- To measure GPS-to-result latency under load, run `npm run build`, then `npm run load:gps-latency`. The [SCRUM-29 spec](../docs/specs/scrum-29-gps-latency-load.md#command) describes the options and output.
- To test real GPS on your own phone and backend, follow the [independent webhook setup](../docs/integrations/arduino-gps-webhook.md#run-the-live-demo-receiver-on-windows).
