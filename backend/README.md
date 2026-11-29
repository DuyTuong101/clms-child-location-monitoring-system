# CLMS Backend

The backend is a REST API built with NestJS and TypeScript.

## Requirements

- Node.js 22.23.x for the demo, with `node:sqlite`
- npm

## Install and run

From the repository root:

```bash
cd backend
npm ci
npm run start:dev
```

The API listens on port `3000` by default. Override it with `PORT`, for example:

```bash
PORT=3001 npm run start:dev
```

The starter endpoint is `GET /`:

```bash
curl http://localhost:3000/
```

It currently responds with `Hello World!`.

## Demo 1 parent API

The API provides registration, sign-in, sign-out, and authenticated access to
child profiles. Startup creates and migrates SQLite at
`.data/clms-demo-1.sqlite`. Set `CLMS_DB_PATH` to use a different file, including
a path on the demo server's persistent volume.

Use the [parent API handoff](../docs/api/demo-1-parent-api.md) to seed two demo
profiles and integrate the website. The
[acceptance checklist](../docs/acceptance/clms-demo-1.md) records the verified
HTTP outcomes.

## Common commands

Run these commands from `backend/`:

| Command | Purpose |
| --- | --- |
| `npm run start` | Start the API |
| `npm run start:dev` | Start in watch mode |
| `npm run start:prod` | Start the built application |
| `npm run build` | Compile the application |
| `npm run lint` | Lint source and test files |
| `npm test` | Run unit tests |
| `npm run test:e2e` | Run end-to-end tests |
| `npm run test:cov` | Run tests with coverage |

Build before starting the production output:

```bash
npm run build
npm run start:prod
```

## Project layout

```text
src/
  main.ts             Application bootstrap and port configuration
  app.module.ts       Root module
  app.controller.ts   Starter HTTP route
  app.service.ts      Starter service
test/                 End-to-end tests
```

See the [NestJS documentation](https://docs.nestjs.com/) for framework guides.
