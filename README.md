# CLMS: Child Location Monitoring System

CLMS lets parents see where their child's phone is, draw an area where the child is allowed to be, and receive an alert when the child leaves it or when location updates stop. It is a prototype for the Advanced Software Engineering course and runs on one computer.

![Child profile with a circular allowed area and the child inside it](docs/images/child-profile.png)

## Group 2

| Name | Student ID |
| --- | --- |
| Duong Minh Dat | 2352221 |
| Hoang Van Menh | 2452730 |
| Hoang Khang Huy | 2352376 |
| Dong Gia Bao | 2352087 |
| Do Viet Duy Tuong | 2353302 |

## Features

- Parent accounts with optional two-step verification
- Child profiles, and pairing with a phone through a single-use code
- The child's latest position on a street map, clearly marked when it is no longer current
- Circular and four-point allowed areas, with monitoring the parent turns on and off
- Alerts on the website, in the browser, and by email when a browser notification cannot be sent
- A warning when location updates stop, raised by an independent watchdog
- Audit records, database backup and restore, and a health check

## How it works

```mermaid
flowchart LR
    Phone["Phone with Arduino IoT Remote, or the GPS simulator"] -->|"GPS reports"| API
    API["API"] <--> DB[("SQLite")]
    Watchdog["Watchdog"] <--> DB
    Website["Parent website"] <--> API
    API --> Notify["Browser notifications and email"]
    Watchdog --> Notify
```

| Part | Folder | Built with |
| --- | --- | --- |
| API and watchdog | `backend/` | NestJS 12, TypeScript, SQLite |
| Parent website | `frontend/` | React 19, Vite 8, Leaflet |

## Run it

You need [Node.js](https://nodejs.org/) 22.23 or a later 22 release, and Chrome or Edge. The commands are for Windows PowerShell.

1. Get the code. The release ZIP already contains everything. To clone instead, include the website submodule:

   ```powershell
   git clone --recurse-submodules https://github.com/DuyTuong101/clms-child-location-monitoring-system.git
   ```

2. Install and build, from the project folder:

   ```powershell
   cd backend
   npm ci
   npm run build
   npm run demo:prepare-env
   cd ..\frontend
   npm ci
   cd ..
   ```

   `demo:prepare-env` creates `backend/.env` with new local keys. No other setting is needed.

3. Start each part in its own terminal, from the project folder:

   ```powershell
   cd backend; npm run start:prod:env
   ```

   ```powershell
   cd backend; npm run start:watchdog:env
   ```

   ```powershell
   cd frontend; npm run dev
   ```

4. Open `http://localhost:5173`. Use `localhost`, not `127.0.0.1`.

If something does not start, see [troubleshooting](backend/README.md#troubleshooting).

## Try it without a phone

The GPS simulator sends the same reports as a real phone.

1. Sign up with any address, such as `parent@example.test`, and a password of at least 12 characters, then sign in.
2. Choose **Add child** and create a child. The child ID is the last part of the profile page's address.
3. In a fourth terminal, issue a pairing code:

   ```powershell
   cd backend
   npm run demo:issue-pairing-code -- <child-id> simulated-phone simulated-thing
   ```

4. On the child's profile, enter the code under **Paired device**, tick the confirmation, and choose **Pair device**.
5. Start the simulator. The child appears on the map:

   ```powershell
   npm run demo:simulate-gps
   ```

6. Draw an allowed area around the child, save it, and turn monitoring on.
7. Stop the simulator with Ctrl+C and move the child out of the area. The website shows an alert:

   ```powershell
   npm run demo:simulate-gps -- --where outside
   ```

8. Stop the simulator. Within about six seconds the website warns that location updates stopped.

The [feature tour](docs/feature-tour.md) covers every other feature.

## Tests

```powershell
cd backend
npm test
npm run test:e2e
npm run test:reliability
npm run load:gps-latency
```

The [test report](docs/test-report.md) lists every suite with its latest result. The main targets are met: 100% of 10,000 simulated reports were classified correctly, and a report from one of 100 devices was checked in 22 ms at the 95th percentile, against a target of one second.

## Scope

CLMS is a prototype. By decision, it does not include replicated servers, availability measurement, encryption of the database file, or HTTPS for the website, which stays on `localhost`. The [safety argument](docs/safety-argument.md#production-scope) lists each item with its reason and what the prototype does instead.

## Documentation

| Document | Content |
| --- | --- |
| [Requirements](docs/requirements.md) | Functional and non-functional requirements, and how each is tested |
| [Safety argument](docs/safety-argument.md) | How CLMS meets the safety and security requirements, and what is left to production |
| [Architecture](docs/architecture.md) | Parts, data flow, and database |
| [Design decisions](docs/design-decisions.md) | Why CLMS is built this way |
| [Parent API](docs/api.md) | Routes the website uses |
| [GPS webhook](docs/gps-webhook.md) | How GPS reports arrive, and how to connect a real phone |
| [Test report](docs/test-report.md) | Test suites and measured results |
| [Feature tour](docs/feature-tour.md) | Try every feature by hand |
| [Glossary](docs/glossary.md) | Terms |
| [Backend](backend/README.md) and [website](frontend/README.md) | Commands, settings, and source layout |
