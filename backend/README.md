# CLMS Backend

Run the NestJS API for Demo 1 with Node.js 22.23.x and npm. To run the whole
system, with the watchdog, the website and simulated GPS, follow the
[root README](../README.md).

## Run locally

From the repository root, install, build, and create `backend/.env` with the
local keys filled in, then start the API in watch mode with `.env` loaded:

```bash
cd backend
npm ci
npm run build
npm run demo:prepare-env
npm run start:dev:env
```

`npm run demo:prepare-env` copies `.env.example` to `.env` if it is missing and
fills only empty values: `CLMS_MFA_ENCRYPTION_KEY`, a `CLMS_WEB_PUSH_` key pair
when none of the three push variables is set, `CLMS_ARDUINO_WEBHOOK_TOKEN`, and
`CLMS_ARDUINO_WEBHOOK_DEVICE_ID=simulated-phone`. It prints the names it filled,
never the values. `npm run start:dev:env` rebuilds `dist/` on every change. Once
it has started, run `npm run start:watchdog:env` in a second terminal, and
restart it after changing watchdog code. `npm run start:dev` starts without
`.env`, so set the variables in that terminal yourself.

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
`npm run demo:prepare-env` generates one. To generate one yourself, run this
once from `backend/` and keep the key with the database, outside the
repository:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Starting with a different key leaves parents with two-step verification unable
to use their authenticator app. They can still sign in with a recovery code and
turn two-step verification off and on again.

To email parents when a push cannot reach them, set `CLMS_SMTP_URL`
(`smtp://` or `smtps://` with credentials), `CLMS_EMAIL_FROM`, and
`CLMS_WEBSITE_URL` (the origin parents open) for both processes. Leave all three
empty to run without email. The [SCRUM-35 spec](../docs/specs/scrum-35-fallback-email.md#email-sender)
describes the rules, and the root README has a
[Gmail example](../README.md#send-fallback-email).

### Run the compiled API and the watchdog

The compiled API and the watchdog run as two processes. The watchdog warns
parents when a monitored child's GPS reports stop, as the
[SCRUM-23 spec](../docs/specs/scrum-23-gps-loss-warnings.md#watchdog-process)
explains. Both must share the same database, keys, and email settings, so keep
them in one `backend/.env` file. From `backend/`, copy the example and fill it
in:

```bash
cp .env.example .env
```

`.env.example` lists every variable the two processes read. `PORT`,
`CLMS_DB_PATH`, and the rate limits hold their defaults. Set
`CLMS_MFA_ENCRYPTION_KEY`, and fill in the push, email, and Arduino webhook
groups you use; leave a group empty to turn it off. `.env` holds
`CLMS_MFA_ENCRYPTION_KEY` and SMTP credentials, so keep it out of the
repository: Git ignores it, and you copy it to the demo laptop yourself, kept
apart from database backups.

Build, then start the API in one terminal and the watchdog in a second, both
from `backend/`:

```bash
npm run build
npm run start:prod:env
```

```bash
npm run start:watchdog:env
```

Both scripts stop at once with `.env: not found` when `backend/.env` is
missing. To set the variables in each terminal yourself instead, run
`npm run start:prod` and `npm run start:watchdog`.

The `demo:` commands below also read `backend/.env` when it exists, so they use
the same `CLMS_DB_PATH` as the API. A variable already set in the terminal wins
over the file.

## Simulate GPS without a phone

With the API running and a device paired, run from `backend/` after
`npm run build`:

```bash
npm run demo:simulate-gps -- [--where inside|outside] [--distance <metres>] [--interval <seconds>] [--count <reports>] [--device <device-id>]
```

| Option | Default | Meaning |
| --- | --- | --- |
| `--where` | `inside` | Keep the child inside the saved allowed area, or take it outside. |
| `--distance` | `200` | With `outside`, how many metres beyond the area the child ends up: beyond the circle's edge, or north of the four-point area's northernmost corner. |
| `--interval` | `1` | Seconds between reports, from 1 to 4. |
| `--count` | none | Stop after this many reports. Without it, run until Ctrl+C. |
| `--device` | first ID | Which device in `CLMS_ARDUINO_WEBHOOK_DEVICE_ID` to send as. |

The simulator reads `CLMS_ARDUINO_WEBHOOK_TOKEN`, `CLMS_ARDUINO_WEBHOOK_DEVICE_ID`,
`PORT` and `CLMS_DB_PATH` from `.env`. It looks up which child the device is
paired with, the device's Thing, the child's allowed area and the last accepted
position in the database, and posts
[Arduino-shaped reports](../docs/integrations/arduino-gps-webhook.md#payload)
to `http://127.0.0.1:<PORT>/webhooks/arduino/gps/<token>`. Each report has a new
event ID and the current time as `updated_at`. It prints one line per report,
with the position, whether it is inside the area, and the response status, and
never prints the token.

It follows the webhook's rules so every report is accepted:

- Reports older than five seconds are rejected, so it stamps each with the
  current time. Run it on the API's machine.
- A move faster than 50 m/s within five seconds of the last accepted point is a
  [GPS jump](../docs/integrations/arduino-gps-webhook.md#gps-jumps). When the
  last point is that recent, it walks toward the target at 25 m/s instead of
  jumping; otherwise it goes straight there.
- A gap over five seconds opens a GPS-loss warning while monitoring is on, so
  the interval is at most four seconds. Stop the simulator to test the warning.

Without a saved area it repeats the last accepted position, or a fixed point in
Ho Chi Minh City for a new pairing. It rereads the area before every report, so
it follows the parent's edits. It stops with a message when the device is not
paired, when the API refuses the token (`404`) or the device (`403`), when a
report is rejected (`400`), or when the API cannot be reached. The
[simulator suite](test/gps-simulator.e2e-spec.ts) checks this at the HTTP
boundary.

## Back up and restore the database

Run both commands from `backend/` after `npm run build`, with the same
`CLMS_DB_PATH` as the API and the watchdog. The
[SCRUM-36 spec](../docs/specs/scrum-36-database-backup-restore.md#restore)
describes what each step checks and what a restore loses.

Back up while the API and the watchdog keep running. The backup goes to
`.data/backups/clms-<UTC time>.sqlite` unless `--out` names another file. Copy
it off the demo laptop. It is as sensitive as the database, so keep
`CLMS_MFA_ENCRYPTION_KEY` separately.

```bash
npm run demo:backup-database -- --out <path>
```

To restore, stop the API and the watchdog first, because restore refuses while
any process has the database open. Then start both again; every parent signs in
again. The replaced database stays beside the restored one as
`<database>.replaced-<UTC time>`. Then run `npm run demo:audit-prune`, because
the backup may hold audit records past their retention.

```bash
npm run demo:restore-database -- --from <path>
```

## Work on the backend

- Run `npm run test:e2e` from `backend/` to check API behavior. See the [Backend CI workflow](../.github/workflows/backend-ci.yml) for the full check sequence.
- Keep Vite 8's TypeScript path resolution enabled in Vitest so Nest-generated aliases resolve in tests.
- To seed demo profiles or connect the website, use the [parent API handoff](../docs/api/demo-1-parent-api.md).
- To measure GPS-to-result latency under load, run `npm run build`, then `npm run load:gps-latency`. The [SCRUM-29 spec](../docs/specs/scrum-29-gps-latency-load.md#command) describes the options and output.
- To test real GPS on your own phone and backend, follow the [independent webhook setup](../docs/integrations/arduino-gps-webhook.md#run-the-live-demo-receiver-on-windows).

## Audit dependencies

The [Backend dependency audit workflow](../.github/workflows/backend-dependency-audit.yml)
checks production dependencies against published advisories on every pull
request, on every push to `main`, and every Monday. Run the same audit from
`backend/` before you push a dependency change.

```bash
npm audit --omit=dev --audit-level=high --package-lock-only
```

It reads only `package-lock.json` and fails on a high or critical advisory.
Moderate and low advisories are listed without failing. Development tools such
as the Nest CLI are outside the check.

When the audit fails, upgrade the affected package, or pin a fixed version of a
transitive package with npm `overrides` in `package.json`. The audit has no
allowlist, so it stays red until the fix lands. Explain any delay in the pull
request or Jira issue that tracks the fix.

Dependabot opens update pull requests every Monday for the backend npm packages
and the GitHub Actions in the workflows, as configured in
[`dependabot.yml`](../.github/dependabot.yml). Only a repository admin can turn
on Dependabot alerts and Dependabot security updates, in the security section of
the repository settings. See the [SCRUM-37 spec](../docs/specs/scrum-37-dependency-audit.md).
