# Demo 1 parent API handoff

[SCRUM-7](https://clms-ase.atlassian.net/browse/SCRUM-7) provides the parent login flow and child-profile API for the local Demo 1 website. Use a single `http://localhost` origin for the website and parent API. If the website uses a separate dev server, proxy relative API requests through the website's `localhost` origin and preserve the browser-facing host. The browser manages the session cookie.

## Run and prepare demo profiles

From `backend/`, use Node.js 22.23.x, then run `npm ci` and `npm run start:dev`. For the compiled backend, run `npm run build` and `npm run start:prod`. The backend listens on port 3000 by default. Set `PORT` to override it.

Startup creates the SQLite file and applies migrations. The default path is `.data/clms-demo-1.sqlite` relative to `backend/`. Set `CLMS_DB_PATH` to use a different writable local file. Run the seed command with the same setting as the backend.

1. Register two fictitious parent accounts through `POST /auth/register` using distinct addresses and chosen demo passwords.
2. Build the backend with `npm run build`, then run `npm run demo:seed-children -- parent-a@example.test parent-b@example.test` with the addresses registered in step 1.
3. Sign in as each parent and read `GET /children`. The seed also prints the two profile IDs. Rerunning the command for the same pair keeps those IDs, owners, and any saved display names.

## Requests and responses

Use `Content-Type: application/json` for requests with a body. The examples use fictitious data. Angle-bracketed values are placeholders.

| Request | Body | Success response |
| --- | --- | --- |
| `POST /auth/register` | `{"email":"parent-a@example.test","password":"<demo-password>"}` | `201` with `{"id":"<parent-id>","email":"parent-a@example.test"}` |
| `POST /auth/login` | Same fields as registration | `200` with the same account fields. Sets the `__Host-clms-session` cookie. |
| `POST /auth/logout` | Empty | `204` with an empty body. Revokes the current session and clears the cookie. |
| `GET /children` | Empty | `200` with an array such as `[{"id":"<child-id>","displayName":"Demo Child A"}]`, or `[]` when the parent has no profiles. |
| `GET /children/<child-id>` | Empty | `200` with `{"id":"<child-id>","displayName":"Demo Child A"}` for an owned profile. |
| `PATCH /children/<child-id>` | `{"displayName":"Child A Updated"}` | `200` with `{"id":"<child-id>","displayName":"Child A Updated"}` for an owned profile. |

Email addresses are trimmed, lowercased, and checked for valid format and length. New passwords must be 12–128 UTF-16 code units. The backend normalizes passwords with Unicode NFKC for registration and login. The normalized UTF-8 password can be at most 4,096 bytes. Display names are trimmed and must contain 1–100 characters after trimming. The PATCH body accepts only `displayName`.

The cookie is `HttpOnly`, `Secure`, and `SameSite=Lax`, with `Path=/`. Use `localhost` in the browser URL so clients that support the [localhost Secure-cookie exception](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie#secure) can use the cookie over local HTTP. The session expires eight hours after sign-in. The browser sends the cookie automatically in same-origin requests. JSON success and error bodies contain no credentials. These routes send `Cache-Control: no-store`.

| Status | Meaning |
| --- | --- |
| `400` | The supplied JSON or fields are invalid. |
| `401` | Login credentials are invalid, or a protected request has no valid session. |
| `403` | The backend refused a cross-origin write. |
| `404` | The profile ID is unknown to the authenticated parent. A profile owned by another parent returns this same response. |
| `409` | Registration used an email that is already registered. |

For example, an invalid or revoked cookie on `GET /children/<child-id>` returns `{"statusCode":401,"message":"Unauthorized"}`. On `401`, send the browser to sign-in before making another protected request. See the [acceptance checklist](../acceptance/clms-demo-1.md) for the endpoints and outcomes verified against the backend.
