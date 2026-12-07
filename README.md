# CLMS: Child Location Monitoring System

CLMS lets a parent see where their child's phone last reported, draw an allowed area on a street map, and get an alert when the child leaves it or when location updates stop. It runs on one laptop as three processes that share one SQLite file:

| Part | Folder | What it does |
| --- | --- | --- |
| API | `backend/` | NestJS service on `http://localhost:3000`. Accounts, children, pairing, GPS webhook, allowed areas, alerts, push and email. |
| Watchdog | `backend/` | Second Node process from the same build. Warns parents when a monitored child's GPS reports stop, and retries notifications. |
| Website | `frontend/` | React and Vite parent website on `http://localhost:5173`. A Git submodule of [CLMS-FE](https://github.com/giabao182/CLMS-FE). |

In the real demo a phone running Arduino IoT Remote sends GPS through Arduino Cloud, Apps Script and a tunnel. You need none of that to run CLMS locally: the **GPS simulator** posts the same webhook payloads to the API from your own machine.

## Get the code

Clone with the submodule, or the `frontend/` folder stays empty:

```powershell
git clone --recurse-submodules https://github.com/DuyTuong101/clms-child-location-monitoring-system.git
```

If you already cloned without it, or after every `git pull` that moves the website, run this from the repository root:

```powershell
git submodule update --init
```

## Install

Use **Node.js 22.23.x** with its npm for the whole system. Backend CI pins it, and the website installs, lints, tests and builds on it too. Check with `node -v`. Use Chrome or Edge for browser notifications.

From the repository root, install and build the backend, create its settings file, and install the website:

```powershell
cd backend
npm ci
npm run build
npm run demo:prepare-env
cd ..\frontend
npm ci
cd ..
```

`npm run demo:prepare-env` copies `backend/.env.example` to `backend/.env` and fills, only where they are empty, the two-step verification key, a browser-push key pair, the GPS webhook token, and the simulated device ID `simulated-phone`. Rerunning it never changes a value you set. Git ignores `.env`; never commit or share it. Email stays off until you [set it up](#send-fallback-email).

## Start CLMS

Open three terminals. Both backend commands read `backend/.env`.

```powershell
cd backend
npm run start:prod:env
```

```powershell
cd backend
npm run start:watchdog:env
```

```powershell
cd frontend
npm run dev
```

Open `http://localhost:3000/health`. It should answer `{"status":"ok","watchdog":"running"}`; `"stale"` means the watchdog terminal is not running. Then open `http://localhost:5173`, or the address Vite prints if that port is taken. Always use `localhost`, not `127.0.0.1`, so the session cookie and browser notifications work.

Restart the API and the watchdog after you change `backend/.env` or pull backend changes (run `npm run build` first). The website reloads by itself.

## Pair the simulated phone and send GPS

1. On the website, choose **Sign up** and create a fictitious parent, such as `parent-a@example.test` with a password of at least 12 characters.
2. Choose **Add child**, enter a name, and open the child's profile. Copy the child ID, the last part of the address: `/dashboard/children/<child-id>`.
3. In a fourth terminal, from `backend/`, issue a pairing code for the simulated device. The device ID must be listed in `CLMS_ARDUINO_WEBHOOK_DEVICE_ID`; the Thing ID is any name you choose and must stay the same for that device.

   ```powershell
   npm run demo:issue-pairing-code -- <child-id> simulated-phone simulated-thing
   ```

4. On the child's profile, under **Paired device**, enter the printed 12-character code, tick the confirmation that the code is for the child's device, and choose **Pair device**. The code is single-use and expires after 30 minutes.
5. Start the simulator from `backend/`. It sends one report a second until you press Ctrl+C:

   ```powershell
   npm run demo:simulate-gps
   ```

   The map shows the child at a fixed point in Ho Chi Minh City until you save an allowed area. After that the simulator keeps the child inside the area. Stop it and run it again with `-- --where outside` to walk the child out. Run one simulator per device: two at once pull the child back and forth.

The simulator reads the token, device IDs, port and database from `backend/.env`, finds the child the device is paired with, and posts Arduino-shaped reports to the API with the current time. It never prints the token. The [backend README](backend/README.md#simulate-gps-without-a-phone) lists its options and the rules it follows.

To try every feature in a sensible order, follow the [feature checklist](docs/try-every-feature.md).

## Turn on browser notifications

Until the API has a VAPID key pair, the **Browser notifications** card on **Children overview** says "Browser notifications are not available right now." `npm run demo:prepare-env` creates a pair when all three push variables in `backend/.env` are empty. To set one yourself, for example in a `.env` made before that command existed:

1. From `backend/`, run:

   ```powershell
   npx web-push generate-vapid-keys
   ```

   It prints a **Public Key** of 87 characters and a **Private Key** of 43 characters.

2. Put them in `backend/.env`, with a contact address for the push service as the subject:

   ```dotenv
   CLMS_WEB_PUSH_PUBLIC_KEY=<Public Key>
   CLMS_WEB_PUSH_PRIVATE_KEY=<Private Key>
   CLMS_WEB_PUSH_SUBJECT=mailto:you@example.com
   ```

   The subject is `mailto:` followed by an address, or an `https://` URL. Set all three or none: the API and the watchdog refuse to start, naming the variable, when only some are set or one is invalid. Keep the private key as secret as the rest of `.env`.

3. Restart the API and the watchdog.
4. Reload the website. On **Children overview**, choose **Turn on notifications** and allow notifications when the browser asks. The card then says notifications are on for this browser. On Windows, also allow notifications for the browser under **Settings → System → Notifications**. If the card says notifications are blocked, allow them from the site settings icon next to the address bar and reload.

Keep the key pair once parents use it. A new pair makes every existing browser subscription useless: the card shows notifications as off again, and each parent turns them on again.

To rehearse the [fallback email](#send-fallback-email), leave the three push variables empty, or do not turn notifications on for that parent. With no browser to notify, CLMS sends the email within about a second of the alert or warning instead of after the 60-second delivery timeout.

## Send fallback email

When a browser notification for an alert or warning is not sent within a minute, or the parent has no browser to send it to, CLMS emails the parent's account address once. To turn this on, set all three variables in `backend/.env` and restart the API and the watchdog. With a Gmail or Google Workspace account:

1. Turn on [2-Step Verification](https://myaccount.google.com/signinoptions/two-step-verification) for the Google account, then create an [app password](https://myaccount.google.com/apppasswords). Google shows 16 letters in four groups.
2. Fill in `backend/.env`, writing `@` in the user name as `%40` and the app password as the 16 letters without spaces:

   ```dotenv
   CLMS_SMTP_URL=smtps://you%40gmail.com:abcdefghijklmnop@smtp.gmail.com:465
   CLMS_EMAIL_FROM=you@gmail.com
   CLMS_WEBSITE_URL=http://localhost:5173
   ```

   Make `CLMS_EMAIL_FROM` the same address as the account in the URL; Gmail rewrites or rejects any other sender. `CLMS_WEBSITE_URL` is the address the email links to.

3. For testing, sign up on the website with that same Gmail address, so the email lands in an inbox you can read. A fictitious `example.test` parent never receives mail. To get the email at once rather than after a minute, leave browser notifications off for that parent.

The API and the watchdog refuse to start, naming the variable, if only some of the three are set or one is invalid. Leave all three empty to run without email. The [SCRUM-35 spec](docs/specs/scrum-35-fallback-email.md) has the full rules.

## Work on the backend

`npm run start:dev:env` from `backend/` runs the API in watch mode with `backend/.env` loaded, and rebuilds `backend/dist` on each change. Once it has started, run `npm run start:watchdog:env` in a second terminal; restart the watchdog yourself after changing its code. The [backend README](backend/README.md) covers the checks CI runs, backups, and the real-phone setup.

## Troubleshooting

### The street map stays grey

The marker and allowed area show, but no streets. Your network's DNS cannot resolve `tile.openstreetmap.org`; some VNPT home routers answer that it does not exist. Any one of these fixes it:

- In Chrome, open `chrome://settings/security`, turn on **Use secure DNS**, and choose Cloudflare (1.1.1.1) or Google (Public DNS). In Edge, the setting is under `edge://settings/privacy`.
- Use another network, such as a phone hotspot.
- Load tiles from another provider whose terms allow it: set `VITE_CLMS_TILE_URL` to its Leaflet tile URL template, such as `https://<host>/{z}/{x}/{y}.png`, in the terminal before `npm run dev`. In PowerShell: `$env:VITE_CLMS_TILE_URL = '<template>'`.

Check with `nslookup tile.openstreetmap.org`. A `Non-existent domain` answer, while `nslookup tile.openstreetmap.org 1.1.1.1` returns addresses, confirms the cause.

### Other problems

| Symptom | Fix |
| --- | --- |
| `.env: not found` | Run `npm run demo:prepare-env` in `backend/`. |
| The overview says browser notifications are not available right now | The API has no push keys. [Turn on browser notifications](#turn-on-browser-notifications). |
| The API stops with `CLMS_MFA_ENCRYPTION_KEY` or a `CLMS_WEB_PUSH_`, `CLMS_SMTP_URL` or rate-limit variable named | Fix or empty that variable in `backend/.env`; push and email variables are all set or all empty. |
| `/health` shows `"watchdog":"stale"` | Start `npm run start:watchdog:env` in `backend/`. |
| The website shows errors on every page | The API is not running on port 3000. Start it, or set `CLMS_API_TARGET` for Vite if you changed `PORT`. |
| `frontend/` is empty or `npm ci` finds no `package.json` | Run `git submodule update --init` from the repository root. |
| The simulator says the device is not paired | Issue and redeem a pairing code for that device, against the same database as the API. |
| The simulator says the token or device is refused | The API was started before `backend/.env` changed. Restart it. |
| The child jumps between two places | Another simulator for the same device is still running. Close it; on Windows, check Task Manager for a leftover `node` process. |
| Sign-in says too many attempts | Wait the time shown, or lower `CLMS_RATE_LIMIT_LOGIN_WINDOW_SECONDS` in `backend/.env` and restart the API. |
| `EADDRINUSE` on port 3000 or 5173 | An earlier copy is still running. Close its terminal. |

To start again with an empty system, stop the API and the watchdog and delete `backend/.data/`. You can also point `CLMS_DB_PATH` in `backend/.env` at another file to keep several databases.

## Repository map

- [`backend/README.md`](backend/README.md): backend commands, checks, backup and restore, dependency audit.
- [`frontend/README.md`](frontend/README.md): website routes, browser smoke tests, conventions.
- [`docs/try-every-feature.md`](docs/try-every-feature.md): hands-on tour of every feature.
- [`docs/specs/`](docs/specs/): one spec per Jira ticket, the source of each rule.
- [`docs/api/demo-1-parent-api.md`](docs/api/demo-1-parent-api.md): the parent API.
- [`docs/integrations/arduino-gps-webhook.md`](docs/integrations/arduino-gps-webhook.md): the GPS webhook and the real-phone setup.
- [`docs/acceptance/clms-demo-1.md`](docs/acceptance/clms-demo-1.md): acceptance records.
- [`docs/adr/`](docs/adr/), [`docs/safety/`](docs/safety/), [`GLOSSARY.md`](GLOSSARY.md): decisions, the safety argument, and domain terms.
- [`AGENTS.md`](AGENTS.md): conventions for commits, comments and documentation.
