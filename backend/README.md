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

To email parents when a push cannot reach them, set `CLMS_SMTP_URL`
(`smtp://` or `smtps://` with credentials), `CLMS_EMAIL_FROM`, and
`CLMS_WEBSITE_URL` (the origin parents open) for both processes. Leave all three
empty to run without email. The [SCRUM-35 spec](../docs/specs/scrum-35-fallback-email.md#email-sender)
describes the rules.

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
