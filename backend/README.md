# CLMS Backend

Run the NestJS API for Demo 1 with Node.js 22.23.x and npm.

## Run locally

From the repository root, run these commands.

```bash
cd backend
npm ci
openssl rand -hex 32
npm run start:dev
```

Add the generated token as `CLMS_ARDUINO_WEBHOOK_TOKEN=<generated-value>` in
`backend/.env` before starting the API. The API loads this file at startup. It is
ignored by Git; do not commit it.
Open `http://localhost:3000/` and check that the API returns `Hello World!`.
Set `PORT` to change the port. Startup creates and migrates the SQLite file at
`.data/clms-demo-1.sqlite` relative to `backend/`. Set `CLMS_DB_PATH` to use
another local file.

The token enables the Arduino GPS receiver. Configure Arduino Cloud Data
Forwarding to POST to
`https://<public-host>/integrations/arduino/gps/<token>`. For local development,
expose port 3000 through an HTTPS tunnel and use its public URL; Arduino Cloud
cannot reach `localhost` directly. Keep the token secret and redact the URL path
from access logs.

To run the compiled API, use these commands from `backend/`.

```bash
npm run build
npm run start:prod
```

## Work on the backend

- Run `npm run test:e2e` from `backend/` to check API behavior. See the [Backend CI workflow](../.github/workflows/backend-ci.yml) for the full check sequence.
- Keep Vite 8's TypeScript path resolution enabled in Vitest so Nest-generated aliases resolve in tests.
- To seed demo profiles or connect the website, use the [parent API handoff](../docs/api/demo-1-parent-api.md).
- For the receiver contract and payload validation, see the [Arduino GPS webhook guide](../docs/integrations/arduino-gps-webhook.md).
- If Arduino Cloud rejects the app host, use the optional [Apps Script relay](./apps-script/Code.gs) described in the webhook guide.
