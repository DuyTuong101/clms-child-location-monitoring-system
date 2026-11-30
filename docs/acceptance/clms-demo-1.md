# CLMS Demo 1 backend acceptance checklist

## SCRUM-7 parent access

Verified on Node.js 22.23.2 with two fictitious parents, two seeded profiles, and isolated SQLite files. The local run passed 1 unit test and 14 HTTP E2E tests. The merged revision `8c1ffd5` passed lint, typecheck, both test suites, and build on GitHub. [Backend CI run](https://github.com/DuyTuong101/clms-child-location-monitoring-system/actions/runs/46379258159)

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Register and sign in | Register `201` and login `200` returned public fields. Login set a Secure, HttpOnly, SameSite=Lax cookie. Duplicate normalized email returned `409`. Invalid input returned `400`. Wrong password and unknown email returned the same `401`. |
| Pass | Own profiles | A and B could each list, read, and rename their own profile. Each list contained only its owner's profile. |
| Pass | Rejected access and writes | B received `404` when reading or editing A's profile, matching the response for an unknown profile. Anonymous reads and edits and unknown session cookies returned `401`. An owner field or blank name returned `400`. A cross-origin PATCH returned `403`. A read back the original data after each rejected edit. |
| Pass | Session lifecycle | Logout returned `204` and expired the cookie. Replayed GET and PATCH returned `401` before and after restart. A separate session stayed valid. A read succeeded just before eight hours. At expiry, reads and writes returned `401`. A new login read the original data. |
| Pass | Credential handling | Responses and logs omitted passwords, hashes, and raw tokens. Malformed JSON returned a generic `400` even on an unmatched path. Overlong normalized passwords returned `400`, and equivalent Unicode forms could sign in. Identical test passwords had distinct scrypt salts. SQLite stored the session digest. |
| Pass | Compiled API and demo seed | The compiled API and CLI passed a smoke test in production mode. Reseeding kept IDs and edited names. Reversing the owners was rejected. A missing parent or duplicate seed email left no partial seed. |
| Pass | Local cookie round trip | A curl cookie jar over `http://localhost` supported sign-in, a protected read, and sign-out. Replaying the old cookie returned `401`. |
| Pending | Local website rehearsal | Repeat the A/B access and sign-out checks in the browser after frontend integration. |

For remaining SEC1 scope and evidence, see [Requirement Traceability](../specs/clms-demo-1.md#requirement-traceability).

## SCRUM-8 device pairing

Backend revision `3e33857` passed lint, typecheck, 1 unit test, 25 HTTP E2E tests, and build locally on Node.js 22.23.2. The E2E run included [11 pairing tests](../../backend/test/child-pairing.e2e-spec.ts).

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Owner pairs and reads back the prepared device | POST returned `201` with the issued device and Thing IDs. GET returned the same association. A POST with an extra device field returned `400` and the profile stayed unpaired. |
| Pass | Rejected access and writes | Anonymous access returned `401`, a cross-origin write returned `403`, and another parent's profile returned the same `404` as an unknown profile. Owner GETs confirmed no change after denied writes. |
| Pass | Code lifecycle and target | Wrong, consumed, superseded, and wrong-profile codes returned `400`. A code worked one millisecond before expiry and failed at expiry. Rejected writes left the associations unchanged. |
| Pass | Conflicts and concurrent use | Both sides of an existing pairing produced `409` when a valid code conflicted. A retry still returned `409`. Two concurrent requests with one code returned `201` and `400`. GET returned the winning association. |
| Pass | Compiled API and CLI | A localhost curl cookie jar worked against the compiled API. Issuance kept only a digest, rejected a mismatched Thing, and rejected issuance for an already paired profile. A SQLite v3 file upgraded to v4, preserved its profile, and retained the new association across restart. |
| Pending | Website rehearsal | Verify issuance and pairing in the browser once the website's pairing form is integrated. |
