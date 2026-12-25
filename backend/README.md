# CLMS backend

The API and the watchdog. Both are built from this folder and share one SQLite database. The [main README](../README.md) starts the whole system.

Run every command here from `backend/`, after `npm ci` and `npm run build`.

## Run

| Command | Purpose |
| --- | --- |
| `npm run demo:prepare-env` | Create `.env` and fill in the missing local keys. It never changes a value that is already set. |
| `npm run start:prod:env` | Start the API on `http://localhost:3000`. |
| `npm run start:watchdog:env` | Start the watchdog. |
| `npm run start:dev:env` | Start the API and rebuild on every change. |

`http://localhost:3000/health` answers `{"status":"ok","watchdog":"running"}` when both processes run. Restart both after you change `.env` or rebuild.

## Settings

`.env` holds the settings of both processes. Git ignores it. Keep it private, because it holds keys and passwords.

| Variable | Meaning |
| --- | --- |
| `PORT` | API port, `3000` by default |
| `CLMS_DB_PATH` | Database file, `.data/clms-demo-1.sqlite` by default |
| `CLMS_MFA_ENCRYPTION_KEY` | Required. Encrypts the authenticator secrets of two-step verification. With another key, parents must sign in with a recovery code. |
| `CLMS_ARDUINO_WEBHOOK_TOKEN`, `CLMS_ARDUINO_WEBHOOK_DEVICE_ID` | Token and accepted device IDs of the [GPS webhook](../docs/gps-webhook.md) |
| `CLMS_WEB_PUSH_PUBLIC_KEY`, `CLMS_WEB_PUSH_PRIVATE_KEY`, `CLMS_WEB_PUSH_SUBJECT` | Keys for browser notifications |
| `CLMS_SMTP_URL`, `CLMS_EMAIL_FROM`, `CLMS_WEBSITE_URL` | Fallback email |

Set all three notification variables or none, and the same for email. CLMS refuses to start with an incomplete or invalid group and names the variable.

The request limits have these defaults:

| Variable | Default | Meaning |
| --- | --- | --- |
| `CLMS_RATE_LIMIT_LOGIN_ACCOUNT_FAILURES` | `5` | Failed sign-ins for one account |
| `CLMS_RATE_LIMIT_LOGIN_CLIENT_FAILURES` | `20` | Failed sign-ins from one address |
| `CLMS_RATE_LIMIT_LOGIN_WINDOW_SECONDS` | `900` | Period for both sign-in limits |
| `CLMS_RATE_LIMIT_PARENT_REQUESTS` | `300` | Requests by one signed-in parent |
| `CLMS_RATE_LIMIT_ANONYMOUS_REQUESTS` | `60` | Requests without a session from one address |
| `CLMS_RATE_LIMIT_API_WINDOW_SECONDS` | `60` | Period for both request limits |
| `CLMS_RATE_LIMIT_WEBHOOK_DEVICE_REQUESTS` | `600` | GPS reports from one device |
| `CLMS_RATE_LIMIT_WEBHOOK_WINDOW_SECONDS` | `60` | Period for the GPS limit |

### Browser notifications

`demo:prepare-env` creates the keys. To create a pair yourself, run `npx web-push generate-vapid-keys` and use `mailto:` followed by an email address as the subject. A new pair turns notifications off for every browser until its parent turns them on again.

### Fallback email

Any SMTP account works. With Gmail, turn on 2-Step Verification, create an [app password](https://myaccount.google.com/apppasswords), and set:

```dotenv
CLMS_SMTP_URL=smtps://you%40gmail.com:<app-password>@smtp.gmail.com:465
CLMS_EMAIL_FROM=you@gmail.com
CLMS_WEBSITE_URL=http://localhost:5173
```

Write `@` in the user name as `%40`, and the app password without spaces. The parent's account address receives the email, so sign up with an address you can read.

## Simulate GPS

`npm run demo:simulate-gps` posts reports to the running API as a paired device, once per second, until you press Ctrl+C. It keeps the child inside the saved area. Without an area it repeats one position.

| Option | Default | Meaning |
| --- | --- | --- |
| `--where inside` or `--where outside` | `inside` | Keep the child in the area, or walk it out |
| `--distance <meters>` | `200` | How far beyond the area the child ends up |
| `--interval <seconds>` | `1` | Time between reports, from 1 to 4 |
| `--count <reports>` | No limit | Stop after this many reports |
| `--device <device-id>` | First listed device | Which device sends the reports |

Pass options after `--`, for example `npm run demo:simulate-gps -- --where outside`. The simulator moves the child at 25 m/s, which is below the speed that CLMS treats as a GPS jump.

## Operator commands

| Command | Purpose |
| --- | --- |
| `npm run demo:issue-pairing-code -- <child-id> <device-id> <thing-id>` | Issue a pairing code. It replaces an earlier unused code for the same child and device. |
| `npm run demo:audit-log -- [--child <child-id>] [--limit <n>]` | Print the newest audit records, 100 by default. |
| `npm run demo:audit-prune` | Delete audit records older than 90 days. |
| `npm run demo:backup-database -- [--out <file>]` | Back up the database, also while CLMS is running. The default folder is `.data/backups/`. |
| `npm run demo:restore-database -- --from <file>` | Restore a backup. Stop the API and the watchdog first. |
| `npm run demo:seed-children -- <email> <email>` | Give two registered parents one child each. The website's browser tests use it. |

A restore keeps the replaced database beside the new one, signs every parent out, and loses every change made after the backup. Run `demo:audit-prune` afterwards, because the backup may hold expired audit records. A backup is as sensitive as the database itself. Keep `CLMS_MFA_ENCRYPTION_KEY` in a different place.

## Checks

| Command | Checks |
| --- | --- |
| `npm run lint` | Code style and common mistakes |
| `npm test` | Unit tests |
| `npm run test:e2e` | API behavior over HTTP |
| `npm run test:reliability` | REL-1 and REL-2 over 10,000 simulated reports |
| `npm run load:gps-latency` | Latency with 100 devices |
| `npm run load:abuse` | Latency and alerts under 300 abusive requests per second |
| `npm audit --omit=dev --audit-level=high` | Known vulnerabilities in production packages |

Tests use temporary databases and never touch `.data/`. GitHub Actions runs the lint, unit, HTTP, and build checks and the audit on every pull request, and the audit again each week.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `.env: not found` | Run `npm run demo:prepare-env`. |
| CLMS stops and names a variable | Correct its value in `.env`. To turn off push or email, empty every variable of that group. For a request limit, delete the line to use the default. |
| `EADDRINUSE` | An earlier copy still runs. Close its terminal. |
| `/health` shows `"watchdog":"stale"` | Start the watchdog. |
| The website shows errors on every page | Start the API. If you changed `PORT`, set `CLMS_API_TARGET` before you start the website. |
| `frontend/` is empty | Run `git submodule update --init` from the project folder. |
| The map stays gray | The network blocks `tile.openstreetmap.org`. Turn on secure DNS in the browser, or use another network. |
| Notifications do not appear | Allow them for the site in the browser, and for the browser in the Windows notification settings. |
| The simulator says that the device is not paired | Issue a pairing code for the device and enter it on the website. |
| The simulator says that the token or device is refused | Restart the API, which still uses an earlier `.env`. |
| The child jumps between two places | Two simulators run for the same device. Stop one. |
| Sign-in reports too many attempts | Wait the time shown, or restart the API. Wrong two-step codes are stored in the database, so a restart does not clear them. |

To start again with no data, stop both processes and delete `.data/`.
