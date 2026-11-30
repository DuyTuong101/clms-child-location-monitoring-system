# Demo 1 parent API handoff

## Prepare demo profiles

1. Start the API with the [backend setup instructions](../../backend/README.md#run-locally).
2. Register two fictitious accounts through `POST /auth/register` using distinct addresses.
3. From `backend/`, run `npm run build`, then `npm run demo:seed-children -- parent-a@example.test parent-b@example.test` with the registered addresses and the backend's `CLMS_DB_PATH` setting.
4. Sign in as each parent and call `GET /children` to verify the assigned profile. The seed prints both IDs. Rerunning it for the same pair preserves IDs, owners, and edited names.

## Requests and responses

Send bodies as `application/json`. Replace the angle-bracketed placeholders with demo values.

| Request | Body | Success response |
| --- | --- | --- |
| `POST /auth/register` | `{"email":"parent-a@example.test","password":"<demo-password>"}` | `201` with `{"id":"<parent-id>","email":"parent-a@example.test"}` |
| `POST /auth/login` | Same fields as registration | `200` with the same account fields. Sets the `__Host-clms-session` cookie. |
| `POST /auth/logout` | Empty | `204` with an empty body. Revokes the current session and clears the cookie. |
| `GET /children` | Empty | `200` with an array such as `[{"id":"<child-id>","displayName":"Demo Child A"}]`, or `[]` when the parent has no profiles. |
| `GET /children/<child-id>` | Empty | `200` with `{"id":"<child-id>","displayName":"Demo Child A"}` for an owned profile. |
| `PATCH /children/<child-id>` | `{"displayName":"Child A Updated"}` | `200` with `{"id":"<child-id>","displayName":"Child A Updated"}` for an owned profile. |

Register with a valid email and a password of 12–128 UTF-16 code units. The API trims and lowercases email addresses, normalizes passwords with Unicode NFKC, and limits the normalized password to 4,096 UTF-8 bytes. Send only `displayName` in a PATCH body. The trimmed name must contain 1–100 characters.

## Browser session and errors

Use one `http://localhost` origin for the website and API. With a separate dev server, proxy relative API requests through the website origin and preserve the browser-facing host. The browser manages the eight-hour session cookie with `HttpOnly`, `Secure`, `SameSite=Lax`, and `Path=/`. `localhost` supports the Secure cookie over local HTTP in compatible clients. [Secure-cookie behavior](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie#secure)

Responses use `Cache-Control: no-store` and omit credentials from JSON bodies. On `401`, send the browser to sign-in. The error body is `{"statusCode":401,"message":"Unauthorized"}`.

| Status | Meaning |
| --- | --- |
| `400` | The supplied JSON or fields are invalid. |
| `401` | Login credentials are invalid, or a protected request has no valid session. |
| `403` | The backend refused a cross-origin write. |
| `404` | The profile ID is unknown to the authenticated parent. A profile owned by another parent returns this same response. |
| `409` | The email is already registered. |
