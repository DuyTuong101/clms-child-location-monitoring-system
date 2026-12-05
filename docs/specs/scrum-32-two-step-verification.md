# SCRUM-32 two-step verification at parent sign-in

**Status** `ready-for-agent`

## Problem Statement

A parent signs in with an email and a password alone. Anyone who learns the password, through phishing, reuse on another site, or a shared computer, can see the child's location and change the allowed area. Threat T1 in Answer 15 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) names the stolen parent account, and SEC1 in Answer 16 requires multi-factor authentication. The [Demo 1 open decision](clms-demo-1.md#open-decisions-and-verification) on MFA is still pending.

## Solution

A parent can turn on **two-step verification** from a new Security page. They scan a QR code with an authenticator app, confirm with an **authenticator code**, and receive ten **recovery codes** shown once. From then on, signing in asks for the password and then for an authenticator code or a recovery code. The parent can turn two-step verification off by re-entering the password and a code. Parents who never turn it on sign in exactly as before, which keeps the Demo 1 rehearsal and every automated suite working without a test-only factor.

## User Stories

1. As a parent, I want to turn on two-step verification so that a stolen password alone cannot open my account.
2. As a parent, I want to scan a QR code with my authenticator app so that setup takes seconds.
3. As a parent, I want the setup key shown as text so that I can type it when my phone cannot scan the screen.
4. As a parent, I want setup to finish only after I enter a correct code so that I never lock myself out with a mis-scanned key.
5. As a parent, I want to restart setup with a new key if I abandon it so that a half-finished setup never blocks me.
6. As a parent, I want ten recovery codes shown once when setup finishes so that I can still sign in if I lose my phone.
7. As a parent, I want to copy the recovery codes before leaving the page so that I can store them safely.
8. As a parent, I want my other signed-in browsers signed out when I turn two-step verification on so that a session opened with the password alone stops working.
9. As a parent, I want to stay signed in on the browser where I turned it on so that I can keep working.
10. As a parent with two-step verification, I want sign-in to ask for a code after my password so that only someone with my phone can finish it.
11. As a parent, I want to use a recovery code instead of an authenticator code so that a lost phone does not lock me out.
12. As a parent, I want each recovery code to work only once so that a leaked used code is worthless.
13. As a parent, I want an authenticator code to work only once so that someone watching my screen cannot reuse it.
14. As a parent, I want a code from slightly before or after now to be accepted so that a small clock difference on my phone does not block me.
15. As a parent, I want the code step to expire after ten minutes so that an unattended half sign-in cannot be finished later by someone else.
16. As a parent, I want wrong codes to count toward the sign-in limit so that an attacker who has my password cannot keep guessing codes.
17. As a parent, I want a correct password to leave my account's failure count in place until the code step succeeds so that repeating the password step does not reset the guessing limit.
18. As a parent, I want the code step to show the same retry wait as the password step so that I know how long to wait after too many attempts.
19. As a parent, I want the Security page to show whether two-step verification is on and how many recovery codes remain so that I know when to set up again.
20. As a parent, I want to turn two-step verification off after re-entering my password and an authenticator or recovery code so that someone at my unlocked browser cannot remove it.
21. As a parent who lost my phone, I want to sign in and turn two-step verification off with a recovery code so that I can set up a new phone.
22. As a parent, I want wrong passwords and codes on the turn-off form to count toward the sign-in limit so that it is not a second guessing channel.
23. As a parent, I want errors in plain language so that I understand what to do next.
24. As a phone user, I want the Security page and the code step to fit a 390 px screen.
25. As a screen reader user, I want the QR code to have a text alternative that points to the setup key.
26. As an operator, I want authenticator keys encrypted at rest with a key from an environment variable so that a copied database file does not reveal them.
27. As an operator, I want the backend to refuse to start without a valid encryption key so that two-step verification can never silently stop protecting enrolled parents.
28. As an operator, I want recovery codes stored only as slow hashes so that the database cannot reveal them.
29. As an operator, I want keys, codes, and recovery codes kept out of logs and out of every response after setup so that they do not leak.
30. As a tester, I want every automated suite to start the backend with a freshly generated encryption key so that tests never share a real key.
31. As a tester, I want parents without two-step verification to sign in unchanged so that the existing E2E, smoke, reliability, and load suites keep passing.
32. As a demo presenter, I want the two Demo 1 rehearsal parents to keep signing in with a password only so that the rehearsal flow stays unchanged.

## Implementation Decisions

### Library and storage

- Use the TOTP support in `@nestjs/authentication`: `MfaService` for enrolment, codes, and recovery codes, and `SignInService` for the pending sign-in (`mfa: 'pending'`), `completeMfa()`, and `confirmMfa()`. TOTP is RFC 6238 with SHA-1, six digits, a 30-second step, and a window of one step either side. Each step is accepted once per parent. The authenticator shows the issuer `CLMS` and the parent's email.
- Implement the library's `MfaStore` contract on SQLite and register it with `AuthenticationStorage`. `saveTotp`, `claimTotpStep`, and `consumeRecoveryCode` are single atomic statements, and `recordMfaFailure` prunes, inserts, and counts in one transaction, as the contract requires.
- Migration 10 adds three tables keyed by parent with `ON DELETE CASCADE`: the authenticator (sealed secret, confirmed flag, sealed pending secret, last used step), recovery code hashes, and second-factor failure times. It also adds nullable `mfa` and `metadata` columns to `parent_sessions`, which the session store reads and writes. CLMS sets no session metadata; the column lets the store pass the library's session store contract.
- Set the library's second-factor lockout (`maxAttempts`, `lockoutWindow`) from `CLMS_RATE_LIMIT_LOGIN_ACCOUNT_FAILURES` and `CLMS_RATE_LIMIT_LOGIN_WINDOW_SECONDS`, so both limits agree. The library counts its failures in SQLite, including wrong confirmation and turn-off codes, while the sign-in limit counts in memory. After a restart, or after wrong confirmation or turn-off codes, the library can refuse a correct code at the code step with `401` before the sign-in limit answers `429`. The parent waits out the window as with any lockout. Keep the pending sign-in TTL at the library default of ten minutes.

### Encryption key

- `CLMS_MFA_ENCRYPTION_KEY` is required. It must be at least 32 characters of random text. When it is missing or shorter, the backend refuses to start with an error naming the variable but not its value. There is no switch that turns two-step verification off, because without `mfa` configured the library treats every parent as not enrolled.
- Generate a key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Document it in the backend README beside the other variables.
- Key rotation is out of scope. The library supports it later by accepting several keys.

### Sign-in flow

- `POST /auth/login` is unchanged for a parent without two-step verification. For a parent with it, a correct password answers `200` with `{"secondFactorRequired":true}`, without the account fields, and sets the session cookie to a pending sign-in. A pending sign-in is not signed in on any route: protected routes answer `401`.
- `POST /auth/second-factor` takes exactly one of `{"code":"123456"}` or `{"recoveryCode":"<code>"}`. On success it answers `200` with `{"id","email"}`, as login does, and rotates the session to verified under a new ID. A wrong or used code, a pending sign-in that expired, or no pending sign-in answers `401`. A malformed body answers `400`.
- Rate limits follow [SCRUM-25](scrum-25-rate-limits.md#sign-in-failure-limit), whose `SignInAttempts` reservation the new routes reuse:
  - A correct password for a parent with two-step verification removes that attempt from the client's failures but keeps it in the account's failures until the second factor succeeds.
  - Each second-factor request with a live pending sign-in reserves an attempt under the account (the pending parent's email) and the client before the code is checked. A blocked key answers `429` with `Retry-After` and the generic body. Success clears the account's failures and removes its own client record.
  - A request without a live pending sign-in answers `401` without counting, since it cannot test a code.
  - The anonymous request limit applies to the new public route as to login.

### Enrolment and turning off

All routes below require a signed-in parent, reject cross-origin writes, and use `Cache-Control: no-store`.

| Request | Body | Success response | Errors |
| --- | --- | --- | --- |
| `GET /auth/two-step` | Empty | `200` with `{"enabled":false}` or `{"enabled":true,"recoveryCodesLeft":10}` | |
| `POST /auth/two-step/enrollment` | Empty | `200` with `{"secret":"<base32>","uri":"otpauth://totp/…"}`. A new call replaces an unconfirmed key. | `409` when already on |
| `POST /auth/two-step/confirmation` | `{"code":"123456"}` | `200` with `{"recoveryCodes":["…", … ten]}`. Rotates this browser's session to verified, then ends every session of the parent that is not verified. | `400` for a wrong code or no setup in progress, `409` when already on |
| `DELETE /auth/two-step` | `{"password":"…","code":"123456"}` or `{"password":"…","recoveryCode":"…"}` | `204`. Removes the authenticator and the recovery codes. Sessions stay. | `400` for a wrong password or code, `409` when already off, `429` when the sign-in limit blocks |

- Turning off reserves a sign-in attempt for the parent's email and the client before checking the password, and succeeds it only when both the password and the code verify.
- Wrong confirmation codes count only toward the library's own lockout. The parent is already signed in, so they are not a guessing channel for the password.
- No response after confirmation contains the secret or recovery codes. Bodies and logs never contain keys, codes, or passwords. Turning two-step verification on or off creates no **audit record**; the [SCRUM-26](scrum-26-audit-records.md) action list is unchanged.
- Generating a new batch of recovery codes is out of scope. The parent turns two-step verification off and on again.

### Website (CLMS-FE)

- The signed-in top bar gains a **Security** link to `/account/security`, beside Sign out. The page has a "Two-step verification" card built from the SCRUM-19 design system:
  - Off: an explanation and a **Turn on** button. Turning on shows the QR code, drawn in the browser by the `qrcode` package, the setup key as text, and a code field. Confirming shows the ten recovery codes once, with **Copy codes** and **Done**.
  - On: the remaining recovery code count and a turn-off form with password and code fields, plus a **Use a recovery code** switch.
- The sign-in page keeps its form. When login answers `secondFactorRequired`, the same card switches to a code step with one field for the authenticator code, a **Use a recovery code** switch, and **Back** to start over. Back returns to the password form; the pending sign-in expires on its own after ten minutes. Success establishes the session and opens the dashboard. A `401` at the code step shows "That code didn't work. Try again or start over." A `429` shows a wait message.
- Parent-facing text says "two-step verification", "authenticator app", "code", and "recovery code". It never says MFA, TOTP, secret, or server details, and passes the SCRUM-18 parent-facing checks.
- The Vite dev server already forwards `/auth`.

### Automated suites and Demo 1

- Parents without two-step verification are unaffected, so existing suites keep their sign-in code. Every harness supplies a freshly generated `CLMS_MFA_ENCRYPTION_KEY`: the E2E and reliability Vitest configurations, which also cover CI, the load-test CLI when it starts the backend, and the CLMS-FE `demo-browser` harness when it spawns the backend. The FE harness change must merge before the CLMS PR, because the backend refuses to start without the key.
- The two Demo 1 rehearsal parents keep two-step verification off. The [acceptance checklist](../acceptance/clms-demo-1.md) gains an optional step: turn it on for a third fictitious parent with a real authenticator app, then sign in with a code and with a recovery code.

## Testing Decisions

Test behavior at the HTTP boundary, in the browser, and against the library's store contract. Observe red before green for each slice. A good test drives CLMS the way the website does and asserts statuses, bodies, cookies, and `Retry-After`, never internal counters or table rows. E2E tests compute codes with a test-only RFC 6238 helper, checked against the RFC 6238 SHA-1 test vectors, and move time with `vi.setSystemTime`. Prior art: the [parent access](../../backend/test/parent-access.e2e-spec.ts) and [rate limit](../../backend/test/rate-limits.e2e-spec.ts) suites.

| Slice | Observable completion criteria |
| --- | --- |
| 1. Key configuration | A missing, empty, or short key makes startup fail with an error naming `CLMS_MFA_ENCRYPTION_KEY` and not its value. Every harness passes a generated key, and all existing E2E suites pass. |
| 2. Store contract | The library's `authenticationStoreContract` with `concurrent: true` passes for the SQLite `mfa` and `sessions` stores. An upgrade from schema version 9 reaches version 10 and keeps existing sessions. |
| 3. Enrolment | Status reads off. Enrolment returns a base32 key and an `otpauth` URI with issuer `CLMS`. A wrong code answers `400` and leaves it off. A correct code returns ten distinct recovery codes, status reads on with ten left, the confirming browser stays signed in, and another browser's session answers `401`. A second enrolment answers `409`. Anonymous requests answer `401`. No later response contains the key or a recovery code. |
| 4. Sign-in with a code | Login answers `{"secondFactorRequired":true}`, and the pending cookie gets `401` on `GET /children`. A correct code answers `200` with the account and a new cookie that reads children. The same code again, from a new pending sign-in, answers `401`. A code from one step earlier is accepted. After ten minutes the pending sign-in answers `401`. A parent without two-step verification signs in as before. |
| 5. Recovery codes | A recovery code completes sign-in once, the count drops to nine, and reusing it answers `401`. |
| 6. Limits | With the defaults, the password step plus four wrong codes reach the account limit, and the next code answers `429` with `Retry-After`, even when correct. Repeating the correct password does not reset the count. A completed sign-in clears it. Malformed bodies and requests without a pending sign-in do not count. |
| 7. Turning off | A wrong password or code answers `400` and keeps it on. These failures count toward `429`. The correct password with a code, or with a recovery code, answers `204`. Status reads off, and the next login needs only the password. A second turn-off answers `409`. |
| 8. Browser smoke | `tests/smoke-scrum-32.mjs` in CLMS-FE, on the shared `demo-browser` harness, reads the setup key from the page and computes codes. Its stages cover turning on and seeing the recovery codes, signing out and in with a code, signing in with a recovery code, a wrong code message, and turning off. All earlier smoke suites still pass. |

After all slices are green, run the backend lint, typecheck, unit tests, HTTP E2E tests, and build, plus the FE lint, typecheck, unit tests, build, and smoke suites. Review against repository standards and this specification, fix findings, and rerun affected checks. Then document the routes in the [parent API handoff](../api/demo-1-parent-api.md), the key in the [backend README](../../backend/README.md), the results in the [acceptance checklist](../acceptance/clms-demo-1.md), and resolve the MFA open decision and update the SEC1 traceability row in the [Demo 1 spec](clms-demo-1.md#requirement-traceability). Set this spec's status to `implemented`.

## Out of Scope

- Making two-step verification mandatory for every parent.
- Regenerating recovery codes without turning two-step verification off.
- Encryption key rotation, WebAuthn, passkeys, SMS, and email codes.
- Remembering a trusted browser to skip the code step.
- Audit records for turning two-step verification on or off.
- Password reset and account recovery without a recovery code.

## Further Notes

[SCRUM-32](https://clms-ase.atlassian.net/browse/SCRUM-32) tracks acceptance. The plan was agreed on 2026-12-05. The ticket title says "Require", but its description makes two-step verification the parent's choice, and planning confirmed that reading. In Demo 1 every sign-in shares one loopback client key ([SCRUM-25](scrum-25-rate-limits.md#client-identity-on-localhost)). Because a correct password leaves the client's failures, a sign-in with two-step verification adds none to that shared key.
