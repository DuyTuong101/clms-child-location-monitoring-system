# CLMS Backend

The backend is a REST API built with NestJS and TypeScript.

## Requirements

- Node.js compatible with the project's dependencies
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

## Start building a feature

Generate a REST resource with a module, controller, service, DTOs, and CRUD
routes. For example:

```bash
npx nest g resource children
```

Choose **REST API** and generate CRUD entry points when prompted. The generated
service is a starting point; persistence and domain-specific behavior still
need to be implemented.

Nest feature code belongs under `src/`. Modules group features, controllers
define HTTP routes, and providers (such as services) implement application
logic.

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
