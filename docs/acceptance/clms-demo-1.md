# CLMS Demo 1 backend acceptance checklist

## SCRUM-7 parent access

Verified on Node.js 22.23.2 against backend commit `5fdd90c` and the follow-up `fix(backend): validate passwords and redact parser errors (SCRUM-7)` commit. The Supertest suite used two fictitious parent accounts, two seeded profiles, and isolated SQLite files. The compiled backend and seed CLI also passed a local smoke check with `NODE_ENV=production`.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Register and sign in | Registration returned `201`. Login returned `200`, public account fields, and a Secure, HttpOnly, SameSite=Lax cookie. A repeated normalized email returned `409`. Invalid input returned `400`. Unknown email and wrong password produced the same `401` response. |
| Pass | Own profiles | A and B each received only their own profile from `GET /children`. Each could read and rename their own profile with `200`. |
| Pass | Cross-parent access | B's GET and PATCH for A's profile both returned the same `404` as an unknown profile. A read back the original data after the rejected PATCH. |
| Pass | Anonymous access | Anonymous GET and PATCH for A's profile returned `401`. A read back the original data after the rejected PATCH. Missing and unknown list-session cookies also returned `401`. |
| Pass | Invalid and cross-origin writes | PATCH with an extra owner field or a blank display name returned `400`. A cross-origin PATCH returned `403`. A read back the original data after each rejection. |
| Pass | Sign-out and replay | Logout returned `204` and expired the cookie. Replaying the same cookie on GET and PATCH returned `401` before and after restarting the app. A separate session stayed valid and read the original data. |
| Pass | Session expiry | A read immediately before eight hours succeeded. A read and write at or after expiry returned `401`. Signing in again read the original data. |
| Pass | Credential handling | Responses and captured logs contained no test passwords, password hashes, or raw session tokens. Malformed JSON returned a generic `400` even on an unmatched path. Overlong normalized passwords returned `400`, and equivalent Unicode forms worked at sign-in. SQLite contained scrypt hashes with different salts for identical test passwords and stored only a digest of the session token. |
| Pass | Demo seed | Two runs kept both profile IDs. Reseeding kept edited names, reversed ownership was rejected, and a missing or duplicate parent left the database unseeded. The compiled CLI ran twice against the same database as the backend. |

From `backend/`, `npm test` passed 1 test and `npm run test:e2e` passed 14 tests, including `GET /`. `npm run lint`, `npm exec --no -- tsc --noEmit --incremental false`, and `npm run build` all succeeded. The compiled smoke check verified both registrations, two seed runs, sign-in, the owned-profile list, logout, and rejection of the replayed cookie. A separate curl cookie-jar check passed sign-in, protected reads, logout, and rejection of the old cookie over `http://localhost`. Rehearse those flows in the browser on `localhost` once the frontend is connected.

SCRUM-7 verifies the approved authentication and child-profile portion of SEC1. Full SEC1 acceptance remains partial. MFA, login rate limiting, and audit logging each have a pending scope decision. See the [Demo 1 requirements and ticket mapping](../specs/clms-demo-1.md#requirement-traceability) and the [parent API handoff](../api/demo-1-parent-api.md).
