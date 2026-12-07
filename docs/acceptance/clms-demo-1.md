# CLMS Demo 1 acceptance checklist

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
| Pass | Local website rehearsal | See the [SCRUM-13 browser results](#scrum-13-parent-website-access). |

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

## SCRUM-9 GPS ingestion

The local implementation passed lint, typecheck, 1 unit test, 35 HTTP E2E tests, and build on Node.js 22.23.2. The HTTP suite included [10 GPS tests](../../backend/test/arduino-location.e2e-spec.ts).

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | GPS fixture and parent access | The paired device's fixture was accepted with `204`. The owner read the expected coordinates, Cloud update time, and child ID with `200` and `Cache-Control: no-store`. The other parent received `404` and an anonymous request received `401`. |
| Pass | Ingress and GPS rejection | Missing or wrong tokens were rejected before malformed JSON was parsed. A device outside the token scope, an unredeemed pairing, and a mismatched Thing received `403`. Invalid coordinates, ambiguous or missing GPS, and invalid timestamps received `400`. Owner reads confirmed the position was preserved. |
| Pass | Ordering and replay | An age of exactly five seconds at ingress was accepted even when the body arrived later. Future and delayed reports were rejected. Replays, equal or older GPS timestamps, and concurrent writes preserved the newest accepted point. Replay IDs for accepted and ignored events survived restart. |
| Pass | Compiled API, migration, and loopback proxy | A database built from the v4 schema at `8a3b133` upgraded on startup. Its existing parent session, child profile, and pairing remained usable. Caddy 2.11.9 validated the example, forwarded a synthetic webhook, and rejected access to parent routes. Caddy and NestJS returned the same generic `404` body. A compiled restart preserved the position and replay decision. The token was absent from captured local process output. |
| Pass | Public HTTPS route isolation | During the 2026-12-03 local rehearsal, the Quick Tunnel returned the generic `404` for `GET /children` and for a webhook POST with a dummy token. The probes used no phone data. |
| Pass | Real-phone delivery | On 2026-12-03 ICT, the paired iPhone sent GPS through Arduino Cloud, the team's Apps Script relay, and a Quick Tunnel to the compiled backend at `f74a4fa`. Owner reads returned `200` with successive Cloud update times `18:41:22.260Z` and `18:41:23.278Z` on 2026-12-02 UTC. Age at each read was at most 4,610 ms and 3,770 ms, respectively. The other parent received `404` after each update. |
| Pass | Late report after live delivery | A synthetic report sent over loopback for the same pairing had a Cloud timestamp newer than the stored position and an age above five seconds. Ingress returned `400`, and the owner read the same position and timestamp. The relay's previous destination was restored and verified. The tunnel was closed and the isolated test database was removed. |
| Pending | Integrated GitHub CI | Verify Backend CI on the exact revision integrated into `main`. Record the run URL with the Jira acceptance results. |

## SCRUM-10 circular geofence monitoring

The local backend passed lint, typecheck, 1 unit test, 54 HTTP E2E tests, and build on Node.js 22.23.2. The HTTP run included [19 circular-geofence tests](../../backend/test/circular-geofence.e2e-spec.ts) using fictitious profiles and controlled GPS.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Configure and protect a circle | The owner saved a disabled circle before pairing and replaced it. Invalid input returned `400`. Requests with missing, revoked, or expired sessions returned `401`. Cross-origin writes returned `403`, and another parent's access returned the same `404` as an unknown profile. Owner reads showed that rejected writes preserved the circle. |
| Pass | Enable and disable | Inside and boundary points returned `INSIDE`. An outside point across the antimeridian remained distinct from the center. An outside point precisely five seconds old opened an alert immediately. Missing and older positions returned `UNKNOWN`. Disabling cleared the alert while GPS continued to update. Enabling again outside produced a new ID. |
| Pass | Track one outside episode | Repeated outside reports kept the opening alert and timestamp while the map position advanced. Replays, equal and older GPS times, and rejected reports preserved the alert. An inside report cleared it, and the next exit opened a new alert. |
| Pass | Edit during monitoring | A changed circle took effect in the save response. Identical geometry preserved the result, including equivalent coordinate encodings at the antimeridian or a pole. A stale point on edit yielded `UNKNOWN`. A new outside point restored the same alert ID, and a new inside point closed the held episode. |
| Pass | Migrate, restart, and retry | A SQLite file with the v5 schema and existing demo data upgraded on restart. The owner could reuse the session and paired GPS. The open alert survived restarts, including while hidden. Two concurrent outside deliveries preserved the newest point. A forced alert-write failure rolled back the position and event reservation, and retrying the same report worked. |
| Pending | Integrated verification | Run Backend CI on the merged SCRUM-10 revision. Rehearse the banner in the website after SCRUM-12. |

## SCRUM-11 four-point geofence monitoring

The local backend on Node.js 22.23.2 passed lint, typecheck, 1 unit test, 78 HTTP E2E tests, and build. The [geofence HTTP suite](../../backend/test/circular-geofence.e2e-spec.ts) ran 43 cases with fictitious profiles, isolated SQLite databases, and controlled GPS.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Upgrade v6 | The startup test advanced from SQLite v6 to v7. Circle settings, accepted positions, sessions, and all four stored results survived restart. A held alert kept its ID and opening data when an accepted report restored `OUTSIDE`. The v5 upgrade test also passed. |
| Pass | Save and protect both shapes | An owner saved a polygon before pairing, replaced it with a circle, then saved a polygon with a different point order. SQLite held one geofence row. Denied requests returned `401`, `403`, or the same `404` as an unknown profile. Owner reads preserved the saved configuration after denial. |
| Pass | Validate and classify | Invalid bodies or boundaries returned `400` and preserved the saved area, result, and alert. Controlled GPS placed a child inside, outside, on an exact decimal diagonal, at a vertex, and just outside an edge. Tests also covered concavity, a straight-through vertex, the antimeridian, and a polygon with very small positive area. |
| Pass | Replace an active area | A fresh position was evaluated before the save response. Shape changes retained, opened, or closed an alert according to the new evaluation. Missing or stale GPS produced `UNKNOWN`, with both recovery paths verified. Equivalent boundary saves preserved the prior result and alert. |
| Pass | Preserve episodes and transactions | Repeat outside reports kept the opening alert. Reentry on an edge cleared it, and a later exit opened a new ID. Rejected and ignored reports preserved the state. Concurrent reports kept the newest position. Forced alert-write failures rolled back the accepted GPS and event reservation or the shape replacement, and retries succeeded. |
| Pending | Integrated verification | Run Backend CI on the merged SCRUM-11 revision. Rehearse both shapes in the website after SCRUM-12. |

The red runs exposed the v6 schema version, rejected polygon saves, admitted crossings, missing polygon classification, and reevaluation of equivalent boundaries. The transaction case went red when the save transaction was deliberately removed for the test. It passed after restoration.

## SCRUM-12 GPS expiry and recovery

The local backend on Node.js 22.23.2 passed lint, typecheck, 1 unit test, 81 HTTP E2E tests, and build. The new HTTP cases initially failed because the geofence API kept returning `OUTSIDE` after expiry and the location API lacked `LAST_KNOWN`. They passed with the implementation.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Expire on Cloud update time | Circle and four-point geofences returned `OUTSIDE` at 5,000 ms and `UNKNOWN` at 5,001 ms without another delivery. Monitoring stayed enabled and the active alert was hidden. Identical saves, repeated enable requests, and reads after restart returned the expired snapshot. |
| Pass | Retain the last known location | The owner received `FRESH`, `LAST_KNOWN`, or `UNAVAILABLE` as applicable, including with monitoring disabled. After expiry, the coordinates and Cloud update time stayed unchanged. Replays and invalid reports left the previous point and expired snapshot in place. Anonymous and cross-parent access returned `401` and `404`, respectively. |
| Pass | Recover and continue the outside episode | Fresh `OUTSIDE` restored the original alert ID, location, and opening time for both shapes. `INSIDE` closed the episode and a later exit opened a new alert. Existing saved configurations remained usable through upgrade and restart. |
| Pending | Integrated verification | Run Backend CI on the merged revision and rehearse the website with a demo phone. |

## SCRUM-13 parent website access

Verified frontend revision `3802a677e8a2760bd76c03f49d9a040f77bb2825` with the compiled backend at `6ca513be8b5797fe287c0a800c771c70452d71a1`. Windows Chrome and isolated SQLite used two fictitious parents and the existing seed command. Frontend lint, typecheck and build, and five unit tests passed. Backend lint, typecheck, one unit test, 81 HTTP E2E tests, and build passed. [Frontend PR](https://github.com/giabao182/CLMS-FE/pull/10) · [Frontend PR CI](https://github.com/giabao182/CLMS-FE/actions/runs/47205729343)

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Browser account flow | The browser registered both parents, displayed the normalized email, handled a duplicate email and incorrect credentials, and used the backend Secure, HttpOnly, SameSite=Lax cookie on localhost. A newly signed-in parent saw the empty list before seeding. |
| Pass | Child profile editing | Parent A opened the seeded profile, received feedback for invalid names, kept the draft after a simulated connection failure, and saw the saved name after reload. The overview and detail fit a 390 px viewport with a valid 100-character name. |
| Pass | Session and owner isolation | Sign-out and browser Back returned to sign-in. Parent B saw only their profile, and opening or attempting to rename A's profile returned the unavailable state or `404`. Signing back in as A showed the saved name. Simulated history-cache lifecycle events verified that protected content was hidden before caching and an expired session required sign-in on restoration. |
| Pass | Connected route scope | Direct navigation to MFA, tracking, devices, geofences, and alerts displayed the not-found screen. |

See the [SCRUM-13 spec](../specs/scrum-13-parent-website-access.md) for route and scope decisions.

## SCRUM-14 Arduino pairing and GPS map

Verified frontend revision `2a3070fbf051da848c184841a6f15dc673be9d7a` against the compiled backend at `653df1e1dbb4961ecde480409b6abc41fc677789`. Windows Chrome used localhost, two fictitious parents, and an isolated SQLite database. Frontend lint, eight unit tests, typecheck and build passed. Backend lint, typecheck, one unit test, 81 HTTP E2E tests, and build passed. [Frontend PR](https://github.com/giabao182/CLMS-FE/pull/11) · [Frontend main CI](https://github.com/giabao182/CLMS-FE/actions/runs/47225432699)

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Pair the prepared device | The owner redeemed an issued code and saw the saved pairing after reload. The browser explained invalid, consumed, and conflicting codes. After a simulated lost POST response, a pairing read confirmed the saved device. |
| Pass | Plot and retain accepted GPS on localhost | The grid was empty before the first controlled report. Two accepted webhook reports moved the marker and displayed their Cloud update times. Expiry and failed refreshes kept the point and timestamp under “Last known location”. A fresh report restored the current marker, including with a skewed browser clock. |
| Pass | Session, ownership, and regression | The browser cancelled a pending location request on navigation and returned to sign-in after expiry. The other parent received `404` on pairing and location requests for the first profile, including an attempted pairing write. Both the SCRUM-13 browser regression and the 390 px profile check passed. |
| Pass | Live Arduino Cloud website rehearsal | On 2026-12-04 ICT, live iPhone GPS reached the localhost website through Arduino Cloud, the team's Apps Script relay, and ngrok. A newer report moved the marker and advanced its Cloud timestamp. During a gap, the map kept the same marker and timestamp under “Last known location”. The temporary tunnel rejected public access to parent routes and invalid webhook credentials. |

[SCRUM-14](https://clms-ase.atlassian.net/browse/SCRUM-14) tracks acceptance.

## SCRUM-15 geofence and monitoring controls

Verified frontend revision `6ba2ee530c05cc1f0571d7f32a9724566510a4c8` against the compiled backend at `7111517c4f5cf04f97801466a8dc1ef34d131f56`. Windows Chrome used localhost, two fictitious parents, an isolated SQLite database, and controlled GPS through the Arduino webhook. Frontend lint, 16 unit tests, typecheck and build passed. Backend lint, typecheck, one unit test, 81 HTTP E2E tests, and build passed. [Frontend PR](https://github.com/giabao182/CLMS-FE/pull/12) · [Frontend main CI](https://github.com/giabao182/CLMS-FE/actions/runs/47363668457)

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Load and save a circle | A profile without a geofence said so and disabled the monitoring switch. A circle saved through the API reloaded on the map and in the editor. Keyboard and pointer picks set the center, a zero radius was rejected without a request, and the saved circle survived reload. |
| Pass | Save and replace four points | Four picked points saved and reloaded in their submitted order. The circle and the four-point geofence replaced each other, and the API returned one geofence. |
| Pass | Server rejection | A crossing boundary and a duplicate point reached the backend and returned `400`. The page listed the shape rules, kept the draft, and kept drawing the saved circle, which the API still returned. Discarding restored the saved circle. |
| Pass | Monitoring controls | Enabling before pairing showed `Unknown` immediately. Controlled inside and outside reports showed “Inside zone” and “Outside zone”. Disabling showed monitoring off and the API returned a `null` result. |
| Pass | Refresh and degradation | A failed snapshot refresh showed `Unknown` while the backend still returned `OUTSIDE`. A replayed `OUTSIDE` snapshot turned `Unknown` once the position expired. With snapshot reads stalled, a save during monitoring showed the result from the save response. Session expiry returned to sign-in. |
| Pass | Access, layout, and regression | The other parent saw the unavailable state and received `404` for the geofence read and both writes. The first profile kept its geofence and monitoring. The editor fit a 390 px viewport. The SCRUM-13 and SCRUM-14 browser suites passed. |
| Pending | Live Arduino Cloud rehearsal | Rehearse both shapes and monitoring with a real phone under [SCRUM-16](https://clms-ase.atlassian.net/browse/SCRUM-16). |

See the [SCRUM-15 spec](../specs/scrum-15-geofence-monitoring-website.md) for scope and decisions. [SCRUM-15](https://clms-ase.atlassian.net/browse/SCRUM-15) tracks acceptance.

## SCRUM-16 out-of-area alerts and Demo 1 rehearsal

Verified frontend revision `3dd67ed2dd35194c70bc22bec22e075dfa86343a` against the compiled backend at `1faa9df7fadc93499119d3b34bd44f437708076d`. Windows Chrome 158 used localhost, two fictitious parents, an isolated SQLite database, and controlled GPS through the Arduino webhook. Frontend lint, 17 unit tests, typecheck and build passed. Backend lint, typecheck, one unit test, 81 HTTP E2E tests, and build passed. The SCRUM-13, SCRUM-14, and SCRUM-15 browser suites passed. [Frontend PR](https://github.com/giabao182/CLMS-FE/pull/13) · [Frontend main CI](https://github.com/giabao182/CLMS-FE/actions/runs/47391596606)

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Open and hold one alert | A controlled outside report showed one banner under the page header, naming the child and giving the opening position and Cloud update time from the API alert. Two further outside reports moved the marker and kept the same alert ID and banner text. |
| Pass | Return and next exit | An inside report cleared the banner, and the API returned no alert. The next exit showed a new alert ID with its own position and time. |
| Pass | Expiry and recovery | A replayed `OUTSIDE` snapshot after expiry showed `Unknown` and the last known marker with its timestamp, without a banner. The API returned `UNKNOWN` and no alert. A fresh outside report restored the same alert ID, position, and time. |
| Pass | Controls and degradation | A failed snapshot refresh hid the banner while the API still held the alert. With snapshot reads stalled, saving a geofence that contained the position cleared the banner from the save response. A save that placed the child outside and re-enabling monitoring while outside each showed a new alert ID. A per-frame check found no painted frame where the banner and “Outside zone” disagreed. |
| Pass | Access, layout, and regression | The other parent saw the unavailable state with no banner and received `404` for the geofence read. At 390 px the banner sat directly under the header in the first viewport without horizontal overflow. The page never included the word “safe”. |
| Pending | Live Arduino Cloud rehearsal | Rehearse with a real phone through Arduino Cloud, Apps Script, and ngrok following the [SCRUM-16 live rehearsal](../specs/scrum-16-out-of-area-alerts-demo-rehearsal.md#live-rehearsal). |

The red runs showed a missing banner, a banner kept beside `Unknown` for a replayed `OUTSIDE` snapshot, a painted frame showing “Outside zone” without the banner, and an accepted alert for another child. Each passed with the implementation.

See the [SCRUM-16 spec](../specs/scrum-16-out-of-area-alerts-demo-rehearsal.md) for scope and decisions. [SCRUM-16](https://clms-ase.atlassian.net/browse/SCRUM-16) tracks acceptance.

## SCRUM-17 street map with Leaflet and OpenStreetMap

Verified frontend revision `b7533728bcbe95eb10f846aaec822033506c91d6` against the compiled backend at `e708a93ce86476400e2f92d6b53b63ad93a120f7`. Windows Chrome 158 used localhost, two fictitious parents, an isolated SQLite database, controlled GPS through the Arduino webhook, and real tiles from `tile.openstreetmap.org`. Frontend lint, 20 unit tests, typecheck and build passed. Backend lint, typecheck, one unit test, 81 HTTP E2E tests, and build passed. The SCRUM-13 to SCRUM-17 browser suites passed with intercepted tiles. [Frontend PR](https://github.com/giabao182/CLMS-FE/pull/14) · [Frontend PR CI](https://github.com/giabao182/CLMS-FE/actions/runs/47486571010)

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Map before the first report | The paired profile showed the world at zoom 2 with every tile loaded, the zoom buttons, and “© OpenStreetMap contributors” linked to the copyright page. No marker was drawn, and “Center on latest location” was disabled. |
| Pass | `FRESH` and marker movement | The first report framed the marker on real streets at zoom 17 and showed “Current location” with its coordinates and Cloud update time. A north-east report moved the marker right and up while the view stayed put. |
| Pass | `LAST_KNOWN` | After five seconds the marker stayed in place as “Last known location” with the earlier timestamp. |
| Pass | Center and layout | After “Show world view”, “Center on latest location” returned the marker to the map center at zoom 16. At 390 px the page had no horizontal overflow, the attribution stayed inside the map, and the page scrolled past the map. |
| Pass | Both shapes on the street map | A click set the circle center, and a 150 m circle saved and reloaded on the map and in the editor. Four clicks set points 1–4 in order, and the four-point geofence replaced the circle and reloaded in that order. |
| Pending | Live Arduino Cloud rehearsal | During the SCRUM-16 live rehearsal, pair a real phone, watch the marker move, stop reports to see “Last known location”, and walk out of a saved circle and back, following the [SCRUM-16 live rehearsal](../specs/scrum-16-out-of-area-alerts-demo-rehearsal.md#live-rehearsal). |

The rehearsal network's router DNS answered “non-existent domain” for `tile.openstreetmap.org`, while public resolvers returned the tile servers. The localhost run used a Chrome instance that mapped the tile host to a resolved address. Before Demo 1, turn on Chrome's secure DNS or use a public resolver on the demo laptop and phone. Without tiles, the marker, coordinates, timestamp, centering, and point picking still work.

CLMS pins frontend `3618c67e519f33b0c295e486fb8a2d015ae594cf`, the merge of PR #14, whose tree matches the verified revision. If the live rehearsal fails, move the pin back to the Demo 1 fallback `3dd67ed2dd35194c70bc22bec22e075dfa86343a`. See the [SCRUM-17 spec](../specs/scrum-17-street-map.md) for scope and decisions. [SCRUM-17](https://clms-ase.atlassian.net/browse/SCRUM-17) tracks acceptance.

## SCRUM-26 audit records

Backend revision `abc5628`, rebased on `341849e`, passed lint, typecheck, 1 unit test, 91 HTTP E2E tests, and build locally on Node.js 22.23.2. The E2E run included [10 audit tests](../../backend/test/audit-records.e2e-spec.ts) with two fictitious parents and isolated SQLite files. The success, monitoring, and pairing slices failed before their implementation. The rejected-save test failed with error recording removed. The excluded-data, route, restart, and read-filter tests passed on their first run. A forced audit insert failure showed that the earlier operator order wrote a `FAILED` record for a committed change.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Geofence saves | Saved, unchanged, invalid (`400`), another parent's (`404`), and unknown-child (`404`) saves each produced one record with the actor, requested child, `GEOFENCE_SAVE`, outcome, and status. Anonymous (`401`) and cross-origin (`403`) saves produced none. |
| Pass | Monitoring updates | Enabling without a geofence (`409`), enabling, an unchanged enable, and disabling recorded `MONITORING_ENABLE` or `MONITORING_DISABLE`. Invalid bodies recorded `MONITORING_UPDATE` with `400`. Another parent's disable recorded that parent as the actor with `404`. |
| Pass | Pairing redemptions | Two concurrent redemptions of one code recorded one `SUCCEEDED` `201` and one `REJECTED` `400`. A conflicting pairing (`409`), a wrong code (`400`), and another parent's profile (`404`) were each recorded. |
| Pass | Excluded data and access | Serialized records contained no coordinates, password, email, session token, pairing code, device or Thing ID, or webhook token. Parent requests to `/audit`, `/audit-records`, and child audit paths returned `404`. |
| Pass | Restart, upgrade, and write failure | Records survived restart. A database downgraded to v7 upgraded to v8 and resumed recording. When the audit insert failed after a committed save, the response was `500`, the geofence remained, and no record was written. |
| Pass | Compiled API and operator command | Against port 3103 and a temporary SQLite file, the compiled API recorded a save, an enable, another parent's denied disable, a pairing, and a replayed code. An anonymous save was not recorded. `npm run demo:audit-log` printed JSON Lines oldest first with ISO times. `--child` and `--limit` filtered the output, and `--limit 0` printed the usage and exited with `1`. Neither the records nor the server log contained the code, password, coordinates, device IDs, or webhook token. |
| Pending | Integrated GitHub CI | Verify Backend CI on the PR and on the merged revision. |

See the [SCRUM-26 spec](../specs/scrum-26-audit-records.md) for scope and decisions. [SCRUM-26](https://clms-ase.atlassian.net/browse/SCRUM-26) tracks acceptance.

## SCRUM-25 sign-in and request rate limits

The local backend on Node.js 22.23.2 passed lint, typecheck, 1 unit test, 100 HTTP E2E tests, and build. After rebasing onto SCRUM-26 (`a36d633`), it passed again with 110 HTTP E2E tests. Each new HTTP case failed before its implementation. Review found that concurrent wrong passwords all received `401`; the concurrency case failed until attempts were reserved before password verification. A compiled-API smoke test used port 3102 and an isolated SQLite file.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Account failure limit | Five wrong passwords returned `401`. The sixth attempt returned `429` with `Retry-After: 900` and the generic body, also with the correct password and without a session cookie. An unregistered email behaved identically. Another account still signed in. Twelve concurrent wrong passwords produced exactly five `401` and seven `429` responses. |
| Pass | Recovery and reset | One second before the oldest failure left the window, sign-in returned `429` with `Retry-After: 1`. At the boundary, the correct password signed in. A success cleared the account count and did not count against the client. Malformed bodies returned `400` and were not counted. |
| Pass | Client failure limit | With the client limit lowered to three, failures across three emails blocked sign-in for every account. |
| Pass | Parent and anonymous request limits | With lowered limits, a parent over the limit across routes received `429` with `Retry-After: 60` and `Cache-Control: no-store`, while the other parent continued. Requests without a session kept `401`. Anonymous register and login over the limit received `429`, while a signed-in parent continued. Both recovered after the window. |
| Pass | GPS webhook | With the defaults, 120 reports at one per second each returned `204` and advanced the position. With the device limit lowered to two, a rejected `400` report counted, and the third request returned `429` with `Retry-After: 58`. Five wrong-token requests returned `404` and used none of the limit. |
| Pass | Configuration | Each of the eight variables set to `0`, `-3`, `2.5`, `abc`, or empty stopped startup with "`<variable>` must be a positive integer." and no value. The compiled API exited with code 1 for a malformed value. |
| Pass | Compiled API smoke test | With the defaults, five wrong passwords returned `401` and the sixth attempt `429` with `Retry-After: 899`. The 61st anonymous request in a minute returned `429`. |
| Pending | Integrated verification | Run Backend CI on the merged revision. Rehearse sign-in and monitoring on the website with the defaults during the SCRUM-16 live rehearsal. |

All local clients share the loopback address, so the per-client limits act as one shared bucket in Demo 1. Restarting the backend clears the counters. See the [SCRUM-25 spec](../specs/scrum-25-rate-limits.md) for the limits, configuration, and load-test guidance. [SCRUM-25](https://clms-ase.atlassian.net/browse/SCRUM-25) tracks acceptance.

## SCRUM-27 geofence cross-check

Verified locally on Node.js 22.23.2 with isolated SQLite files and controlled clocks. Backend lint, typecheck, 15 unit tests, 93 HTTP E2E tests, and build passed. The E2E run included [12 cross-check tests](../../backend/test/circular-geofence.e2e-spec.ts) that inject faults into each checker in turn. The unit run included [14 secondary checker tests](../../backend/src/geofences/secondary-geofence-checker.spec.ts). After the rebase onto SCRUM-25 and SCRUM-26, lint, typecheck, 15 unit tests, 122 HTTP E2E tests, and build passed again.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Secondary checker reference cases | The secondary checker matched the expected class for interior, exterior, and exact boundary points of both shapes. Cases included the equatorial boundary circle, meridian boundaries from 80° S to 80° N, circles at the antimeridian and both poles, and every SCRUM-11 polygon case. |
| Pass | Agreement leaves behavior unchanged | All 81 pre-existing HTTP E2E tests passed with both real checkers. A seeded sweep of the compiled checkers found no disagreement. Each of these sets had 20,000 cases: points exactly on the boundary as the primary checker computes it, radii rounded to the millimeter, points between 0.99 and 1.01 radii, and four-point areas with points on edges and nearby. Before the review fix, 9,803 of the exact-boundary circle points disagreed. |
| Pass | Disagreement | For each checker, an inverted answer gave `UNKNOWN` on activation, on accepted GPS, and on a geometry change. Neither an inside nor an outside position published a classification. A later agreed `OUTSIDE` opened an alert with its own opening data, which showed that no alert had opened during the disagreement. |
| Pass | Exception, invalid answer, and timeout | For each checker, a thrown error, a non-boolean answer, and an answer after 101 ms each gave `UNKNOWN` without an alert. The faults also gave `UNKNOWN` on a geometry change. The backend logged the child ID, the checker, and `EXCEPTION` or `TIMEOUT` without coordinates, and a disagreement logged each checker's answer. An answer at exactly 100 ms was accepted. |
| Pass | Held outside episode | During an open episode, disagreements at outside and inside positions gave `UNKNOWN` and hid the alert. An agreed `OUTSIDE` restored the same alert ID and opening data, an agreed `INSIDE` closed it, and the next exit opened a new alert. |

The time budget is checked after a checker returns, so a checker that never returns still blocks the request. See the [SCRUM-27 spec](../specs/scrum-27-geofence-cross-check.md) for scope and decisions. [SCRUM-27](https://clms-ase.atlassian.net/browse/SCRUM-27) tracks acceptance.

## SCRUM-28 classification and alert reliability

Verified locally on Node.js 22.23.2 with an isolated SQLite file and a controlled clock. Backend lint, typecheck, 58 unit tests, 124 HTTP E2E tests, and build passed. The unit run included 43 [reliability harness tests](../../backend/test/reliability/). The E2E run included a 200-case fixed-seed sample through the HTTP API.

Rerun the measurement from `backend/` with `CLMS_RELIABILITY_SEED=4147280819 npm run test:reliability`. Leave out the seed to draw a new one. `CLMS_RELIABILITY_CASES` changes the case count. The run used the default rate limits and finished in about eight minutes.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | REL-1 classification | 10,000 of 10,000 valid, fresh reports were classified as the oracle expected (100.000%). No report returned `UNKNOWN`. |
| Pass | REL-2 alert creation | 4,752 of 4,752 out-of-area events during active monitoring created an alert with the reported position and update time (100.000%). No inside report produced an alert. |
| Pass | Case mix | 5,000 circles: 2,500 near the boundary, 1,250 clearly inside, and 1,250 clearly outside. 5,000 four-point geofences: 2,000 near the boundary, 1,250 clearly inside, 1,250 clearly outside, and 500 exactly on the boundary. 500 shapes crossed the 180° meridian. |
| Pass | Oracle independence | A unit test confirmed that the oracle, generator, and report import only Node built-ins and each other, and that no harness module imports backend geofence code. The oracle uses a chord distance and a triangle split, unlike either geofence checker. |
| Pass | Harness errors | A rejected geofence save stopped the run with the case number and status. The first full attempt stopped at case 4,800 when the parent session expired. The harness now signs in again every 600 cases. |

The frozen test clock keeps the 100 ms checker budget from tripping, so the run does not measure timeouts. See the [SCRUM-28 spec](../specs/scrum-28-reliability-harness.md) for test conditions and scope. [SCRUM-28](https://clms-ase.atlassian.net/browse/SCRUM-28) tracks acceptance.

## SCRUM-29 GPS-to-result latency under load

Recorded before the measured run. See the [SCRUM-29 spec](../specs/scrum-29-gps-latency-load.md) for the full decisions.

- **Start:** the load generator sends a GPS report to the webhook.
- **End:** the load generator receives `204`. The report's position, **geofence result**, and any out-of-area alert are stored in the same transaction, so the result is readable. After the run, each owner's location and geofence reads must match the newest accepted report.
- **Excluded:** Arduino Cloud, Apps Script, the tunnel, Caddy, and the website's two-second poll interval.
- **Load:** 100 paired devices with monitoring on, one report per second each, 10 s warm-up and 60 s measured. Half use a circular geofence and half a four-point geofence. Each device alternates inside and outside every 10 reports. Each parent polls location and geofence every 2 s.
- **Target:** GPS-to-result p95 under one second with no errors.

Measured on 2026-12-05 with `npm run load:gps-latency` on Windows 11, Node.js 22.23.2, and an Intel Core i9-14900HX with 32 logical CPUs. The backend ran as a separate process on port 3106, the default, with a temporary SQLite file. All rate limits kept their defaults except `CLMS_RATE_LIMIT_ANONYMOUS_REQUESTS=1000` for setup. Backend lint, typecheck, 15 unit tests, 126 HTTP E2E tests, and build passed. Each new HTTP case failed before its implementation. The error-counting case passed on its first run, and a mutation that dropped status counting made it fail.

| Status | Check | Observed result |
| --- | --- | --- |
| Fail, fixed | 100 devices, rollback journal | Two runs gave GPS-to-result p50 2,256 and 2,735 ms, p95 2,820 and 2,915 ms, p99 3,703 and 3,100 ms, and maximum 4,989 and 5,007 ms. Parent reads had a p95 near 2.9 s. Up to 140 reports arrived more than five seconds old and answered `400`, and up to 1,172 requests timed out. Every commit flushed the rollback journal, so about 200 commits per second saturated the backend. With 25, 50, and 75 devices, p95 stayed under 30 ms with no errors. |
| Pass | 100 devices, write-ahead logging | Two runs each measured 6,000 reports. GPS-to-result latency was p50 6.7 and 6.6 ms, p95 19.7 and 19.8 ms, p99 21.3 ms in both, and maximum 27.9 and 26.2 ms. Each run measured 6,000 parent reads with p95 19.4 and 19.5 ms and maximum 23.9 and 28.1 ms. No request failed and no `429` occurred. All 100 owners read the newest accepted report and the matching `INSIDE` or `OUTSIDE` result and alert. The command exited with code 0. An earlier run that stamped reports with the send time had one report in 7,000 rejected as future-dated by a few milliseconds. Reports now carry a Cloud update time 100 ms before sending. |
| Pass | Readers and ingestion | While another connection held an open read transaction, a report answered `204` and its owner read the new position. |
| Pass | Webhook device list | Two comma-separated devices with surrounding spaces and an empty entry each reported successfully. An unlisted paired device received `403` and its position stayed intact. A list with no usable entries kept the receiver answering `404`. |
| Pass | SCRUM-28 reliability command | With write-ahead logging, `npm run test:reliability` ran fast enough to exhaust the 16,384 Windows ephemeral ports and failed with `EADDRINUSE`, because supertest started a listener for every request. The harness now listens once and reuses connections. A full run then passed REL-1 with 10,000 of 10,000 and REL-2 with 4,735 of 4,735. |
| Pass | Readiness after SCRUM-31 | SCRUM-31 removed `GET /`, which the command polled for readiness, so `npm run load:gps-latency` timed out after 30 s and measured nothing while CI stayed green. The command now waits for `GET /health` and takes `--port`. A new HTTP case pointing the readiness wait at an in-process backend failed against `/` and passed against `/health`. On 2026-12-05 on the same machine, with `--port 3115` and the defaults otherwise, the run measured 6,000 reports with GPS-to-result p50 4.7, p95 18.4, p99 19.4, and maximum 24.4 ms, and 6,000 parent reads with p95 18.1 ms. No request failed, no `429` occurred, all 100 owners read the newest report, and the command exited with code 0. A port of 0, 70000, or `abc` printed the usage and exited with code 1. Backend lint, typecheck, Prettier, 57 unit tests, 173 HTTP E2E tests, and build passed. |
| Pending | Integrated verification | Run Backend CI on the merged revision. |

The figures cover CLMS only. Arduino Cloud, Apps Script, the tunnel, and Caddy add their own delay before a report reaches the backend. [SCRUM-29](https://clms-ase.atlassian.net/browse/SCRUM-29) tracks acceptance.

## SCRUM-20 drag a circular geofence on the street map

Verified frontend revision `ff10f8476ed4bbf35b1ff1aa83e636ec22d83e75` against the compiled backend at `b75af4e`. Frontend lint, 26 unit tests, typecheck, and build passed. The SCRUM-13 to SCRUM-20 browser suites passed with intercepted tiles. Backend lint, typecheck, 58 unit tests, 128 HTTP E2E tests, and build passed. [Frontend PR](https://github.com/giabao182/CLMS-FE/pull/17) · [Frontend PR CI](https://github.com/giabao182/CLMS-FE/actions/runs/47518849669)

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Drag to move | Dragging the center handle updated the center fields during the drag and moved both handles and the dashed draft. The saved area and the map stayed in place, and the API still returned the saved circle. |
| Pass | Drag to resize | Dragging the edge handle out and in set whole-meter radii of at least 1 m and kept the center. At a tiny radius the edge handle stayed on top. Tapping either handle without dragging changed nothing. |
| Pass | Fields and handles | Typing a radius or center moved the handles. Clearing and retyping the radius kept the edge handle's bearing. Discard returned the handles to the saved circle. Four-point mode showed no handles. A map click with an empty radius filled 100 m. |
| Pass | Save and leave | Save stored the dragged circle, and a reload showed it as the saved allowed area. Dragging and then leaving the profile kept the saved circle. Handles stayed still while a save was pending. |
| Pass | Touch at 390 px | Touch drags moved and resized the circle while the map stayed still, and a touch drag away from the handles still panned the map. |
| Pass | Localhost in the desktop app's browser | On localhost ports 3108 and 5188 with a temporary database and a fictitious parent, a 150 m circle near HCMUT was moved and resized to 192 m, saved, and reloaded as “Circle centered at 10.772224, 106.659908 with a 192 m radius.” At 375 px an edge drag gave 263 m without horizontal overflow. |
| Pending | Real tiles | The network's DNS still blocked `tile.openstreetmap.org`, so the localhost check ran without tiles. Repeat on the demo network with secure DNS on, as noted under SCRUM-17. |

CLMS pins frontend `394683b3418dcbd0d7df505fdb7f06d02bb8c6ff`, the merge of PR #17, whose tree matches the verified revision. See the [SCRUM-20 spec](../specs/scrum-20-drag-circular-geofence.md) for scope and decisions. [SCRUM-20](https://clms-ase.atlassian.net/browse/SCRUM-20) tracks acceptance.

## SCRUM-21 create a child profile from the dashboard

Verified CLMS-FE revision `9b86040dc557b904c98dc65e299e58fdfae4b25a`, rebased on the SCRUM-20 merge, against the compiled backend of this branch on Node.js 22.23.2, with headless Chrome, fictitious parents, isolated SQLite files, and intercepted map tiles. Backend lint, typecheck, 58 unit tests, 134 HTTP E2E tests, and build passed. Frontend lint, 31 unit tests, and build passed, and the SCRUM-13 to SCRUM-21 browser suites passed.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Create through the API | `POST /children` returned `201` with a random UUID and the trimmed name. The profile appeared in `GET /children` and `GET /children/<id>`. A 100-character name was accepted. |
| Pass | Rejected without creating | No session gave `401`. Missing, empty, whitespace-only, 101-character, non-string, and null names, and bodies with extra keys, gave `400` with the generic body. A foreign Origin gave `403`. The list stayed empty after each. |
| Pass | Owner isolation | Parent B's list omitted parent A's new profile. Parent B got the unknown-profile `404` on read, rename, pairing read and redeem, location, geofence read and save, and monitoring. Parent A still read the profile, with no pairing and no geofence. |
| Pass | Order and seed | Profiles listed by name ignoring ASCII case, then by ID. Two profiles with the same name both existed. The seed command still worked beside created profiles and kept its IDs. |
| Pass | Add child on the website | Both Add child links opened the page, and Cancel returned to the overview. Blank and 101-character names showed the field error and created nothing. A double submit created one profile. The parent landed on the new profile with “No device paired.”, Back reached the overview, and two children listed as An, Minh Anh. |
| Pass | Isolation on the website | Parent B neither listed nor opened parent A's child and saw “This child profile is unavailable for your account.” |
| Pass | Layout | The Add child page had no horizontal scroll at 390 and 1280 px, showed focus on the field and both buttons, and passed the parent-facing scan. |
| Pending | Integrated verification | Run Backend CI on the merged revision. |

CLMS pins frontend `daa57496842c82ffd8afcde78e78d5bb772edad4`, the merge of PR #18, whose tree matches the verified revision. See the [SCRUM-21 spec](../specs/scrum-21-create-child-profile.md) for scope and decisions. [SCRUM-21](https://clms-ase.atlassian.net/browse/SCRUM-21) tracks acceptance.

## SCRUM-31 service health

Verified locally on Node.js 22.23.2 with isolated SQLite files. Backend lint, typecheck, 57 unit tests, 130 HTTP E2E tests, and build passed. After rebasing onto SCRUM-20 and SCRUM-21 (`412e58b`), they passed again with 140 HTTP E2E tests. The E2E run included [7 health tests](../../backend/test/service-health.e2e-spec.ts). Each behavior test failed before its implementation. The parent-limit test passes without the parent skip because public routes do not resolve the session, so it guards against a change there. Removing the placeholder route removed its unit and E2E tests. A compiled-API smoke test used port 3110.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Healthy service | `GET /health` returned `200`, exactly `{"status":"ok"}`, and `Cache-Control: no-store`, both anonymously and with a parent session. The removed `GET /` returned `404`. |
| Pass | Unusable database | With the SQLite connection closed, and separately with a newer schema version, `GET /health` returned `503` with only `statusCode` `503` and `message` `Service Unavailable` in the body, and `no-store`. Neither body named the database, its path, or the schema version. |
| Pass | Request limits | With the anonymous limit lowered to two, five health checks returned `200`. Register and login then used the two anonymous requests, and the next login returned `429`. With the parent limit lowered to two, a signed-in parent's five health checks left two `/children` reads at `200` and the third at `429`. |
| Pass | Compiled API smoke test | The compiled API returned `200` with `{"status":"ok"}` and `no-store` on `/health`, and `404` on `/`. |
| Pending | Tunnel exposure | During the next live webhook run, check that `/health` through the tunnel returns `404`, as in step 7 of the [webhook runbook](../integrations/arduino-gps-webhook.md#run-the-live-demo-receiver-on-windows). The Caddyfile is unchanged and still matches only the webhook path. |

See the [SCRUM-31 spec](../specs/scrum-31-service-health.md) for the availability and SR2(e) scope decisions. [SCRUM-31](https://clms-ase.atlassian.net/browse/SCRUM-31) tracks acceptance.

## SCRUM-22 browser notifications and alert bar

Verified frontend revision `a0a3cde64626f5fbfd27dbddbf8f9cc20830e618` against the compiled backend on this branch. Backend lint, typecheck, 57 unit tests, 172 HTTP E2E tests, and build passed. Frontend lint, 34 unit tests, typecheck, and build passed. The SCRUM-13 to SCRUM-22 browser suites passed.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Alert notifications at the HTTP boundary | Each out-of-area alert stored one alert notification and one delivery per browser of the owning parent in the alert's transaction. Repeated outside reports and `UNKNOWN` sent nothing more, a new episode sent again, and a refused or failing send was marked `FAILED` while the report still returned `204`. |
| Pass | Push subscriptions | Only known push services were accepted, a parent kept at most ten browsers, a browser moved to the parent who registered it last and lost only its unsent deliveries, and registering without push keys returned `409`. |
| Pass | Card and alert bar in headless Chrome | The card showed unavailable, off, on, and blocked states and fit 390 px. Turning off and signing out removed the browser on the server and in the browser. The alert bar showed on the overview and the profile, linked to the profile, hid after a failed read, and showed nothing to another parent. |
| Pass | Real delivery in Chrome on Windows | On localhost ports 3107 and 5187 with a temporary database, fresh push keys, and a fictitious parent, notifications were turned on and the CLMS tab was closed. An outside report was sent through Firebase Cloud Messaging, marked `SENT`, and Chrome showed the notification. Clicking it opened the child profile. With outside reports continuing, the profile showed the alert bar. |
| Pass | Sign out | Signing out before closing the tab removed the browser's subscription, so the next alert sent nothing to it. |

CLMS pins frontend `02dc39dbdfdd4a006530d6683f455807f9e6da31`, the merge of [PR #20](https://github.com/giabao182/CLMS-FE/pull/20), which follows [PR #19](https://github.com/giabao182/CLMS-FE/pull/19). PR #20 makes the open profile alone decide its alert bar entry, after smoke-16 caught the bar painting a banner before the profile status loaded. Smoke suites 13 to 22 passed on its tree. The notification stays until dismissed because the service worker sets `requireInteraction`. Without fresh reports the result becomes `Unknown` after expiry and the alert bar hides, as the [SCRUM-22 spec](../specs/scrum-22-push-alerts.md) requires. [SCRUM-22](https://clms-ase.atlassian.net/browse/SCRUM-22) tracks acceptance.

## SCRUM-30 GPS jump rejection

Verified on branch `claude/scrum-30-gps-jumps-0b2ab8` rebased on `main` `e349657`. See the [SCRUM-30 spec](../specs/scrum-30-gps-jumps.md) and the [GPS jump rule](../integrations/arduino-gps-webhook.md#gps-jumps). Backend lint, typecheck, 57 unit tests, 180 HTTP E2E tests, and build passed. The jump and suspect-period cases failed before their implementation.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | GPS jump at the HTTP boundary | A report 2 km from an `INSIDE` position one second later answered `204`. The location stayed at the previous point as `LAST_KNOWN`, the result became `UNKNOWN`, and no out-of-area alert opened. A jump landing inside during an outside episode hid the alert, and the next plausible outside report restored the same alert ID. |
| Pass | Normal movement | The first report after pairing, walking at 1.4 m/s, highway driving at 33 m/s, a 46 m move 0.2 s later, and 98 m in two seconds were all accepted as `FRESH`. 104 m in two seconds was rejected. |
| Pass | Recovery | A report plausible from the last accepted position restored classification. A far report exactly five seconds after the last accepted position was still rejected, and one 5.001 s after it was accepted unchecked and opened an alert. Turning monitoring on and changing the geofence during a jump gave `UNKNOWN`. |
| Pass | Replay, restart, and log | Replaying a rejected jump's event ID with other coordinates was ignored. The jump state survived a restart. The backend logged the child ID and an implied speed near 1,990 m/s. |
| Pass | SCRUM-28 reliability command | `npm run test:reliability` passed REL-1 with 10,000 of 10,000 and REL-2 with 4,744 of 4,744, with no mismatches or false alerts (seed 2766791554). Cases are six seconds apart, so every report is checked against an expired position and accepted. |
| Pass | SCRUM-29 latency command | The load now alternates between points about 94 m and 128 m north of the geofence center, so no report is a jump. With the old points, a five-device run had a result mismatch. `npm run load:gps-latency -- --port 3113` with 100 devices and a temporary SQLite file measured GPS-to-result latency p50 6.8 ms, p95 20.8 ms, p99 23.3 ms, and maximum 27.8 ms over 6,000 reports, and parent reads p95 20.1 ms. No request failed, 100 of 100 devices were verified, and the command exited with code 0. |

Arduino IoT Remote reports no accuracy estimate, so SR2(c) accuracy and boundary-uncertainty checks are not possible with this provider. [SCRUM-30](https://clms-ase.atlassian.net/browse/SCRUM-30) tracks acceptance.

## SCRUM-24 alert notification retry and recovery

Verified locally on Node.js 22 with isolated SQLite files and a scripted `PushSender` stub. On the branch rebased onto `4e04a6a` (after SCRUM-30), backend lint, typecheck, 57 unit tests, 200 HTTP E2E tests, and build passed. The retry, permanent-failure, gone-subscription, and expiry tests each failed before their implementation, and the shutdown test failed with the wait for sends removed. The restart, migration, unknown-position, and slow-sender tests passed on first run because the database-driven worker already covered them; they guard those behaviors. There is no website change, so the browser suites were not rerun.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Retry with bounded backoff | A send answered `503`, `500`, `429`, or `408`, or one that threw, stayed `PENDING` with one attempt and its next attempt 5 s later. Nothing was sent a millisecond earlier. At 5 s the same payload and topic were sent again and the delivery became `SENT` with two attempts. Eight failures in a row produced delays of 5, 10, 20, 40, 80, 160, 300, and 300 s. |
| Pass | Permanent failures | Answers `400`, `401`, `403`, and `413` marked the delivery `FAILED` after one attempt, and nothing was sent a minute later. |
| Pass | Gone subscriptions | Answers `404` and `410` deleted that browser's subscription and deliveries. The parent's other browser received the alert and the next one, and the gone browser received nothing more. |
| Pass | Expiry | A waiting delivery became `EXPIRED` without another send when the child returned inside, monitoring was turned off, or a saved area put the child inside. While the position was `Unknown` the delivery was retried and sent. One hour after the alert notification a still-failing delivery became `EXPIRED`. A send that finished after its alert closed was recorded `SENT`. |
| Pass | Restart recovery | After the backend closed with a delivery waiting and a new backend opened the same database file, the delivery was sent at its scheduled time, or on the first run if it was already due. The alert keeps one notification and one delivery, and the resent push carried the same topic. |
| Pass | Non-blocking sending | A report that opened an alert returned `204` while the push service had not answered. |
| Pass | Shutdown | A send still waiting for the push service when the backend began shutting down finished 200 ms later and was recorded `SENT` before the database closed. |
| Pass | REL-1 and REL-2 regression | On the branch rebased onto `4e04a6a`, `npm run test:reliability` with seed 11238399 over 10,000 cases: REL-1 10000/10000 and REL-2 4705/4705, both 100% against the 99.9% target. |
| Pass | GPS latency regression | On the branch rebased onto `4e04a6a`, `npm run load:gps-latency -- --port 3112` with 100 devices for 60 s on Node.js 22.23.2 and an i9-14900HX: GPS-to-result p50 8.4 ms, p95 20.2 ms, p99 22.9 ms, max 31.7 ms over 6,000 samples, with no errors and 100/100 devices verified. The run has no push keys, so the delivery worker stays idle, as on a backend without push. |
| Pass | Upgrade | A schema version 10 database (after SCRUM-30) upgraded to version 11. `SENT` and `FAILED` rows kept their status with one attempt, and a `PENDING` row was sent on the first run. |

SCRUM-23 later added GPS-loss warning deliveries to the same worker with a shared claim, as the [SCRUM-24 spec](../specs/scrum-24-notification-retry.md#gps-loss-warnings) describes, and [verified their retries](#scrum-23-gps-loss-warnings). There is no manual real-delivery check; SCRUM-22 verified delivery through Firebase Cloud Messaging. [SCRUM-24](https://clms-ase.atlassian.net/browse/SCRUM-24) tracks acceptance.

## SCRUM-23 GPS loss warnings

Verified locally on this branch, rebased onto `main` `a56e4fe` after SCRUM-24, against frontend `e4ec0b9` from [CLMS-FE PR #22](https://github.com/giabao182/CLMS-FE/pull/22), merged as `8d7e70f`, which CLMS pins, with isolated SQLite files. Backend lint, typecheck, 57 unit tests, 218 HTTP E2E tests, and build passed. The E2E run included [18 GPS loss tests](../../backend/test/gps-loss-warnings.e2e-spec.ts), which start the backend and the watchdog on one database, control `Date`, and let the 250 ms sweep and the one-second delivery worker run on real timers. Deadline, interruption, snapshot, push, health, retry, and expiry tests failed before their implementation, and the both-senders test sent each push six times with the shared claim removed. The activation, restart, and upgrade tests passed on first run because the general sweep and migration already covered them. Frontend lint, 35 unit tests, typecheck, and build passed. The SCRUM-13 and SCRUM-17 to SCRUM-23 browser suites passed. The SCRUM-14, SCRUM-15, and SCRUM-16 suites time out waiting for a moved marker or an outside result, with the same steps failing against `main` `a56e4fe` without this branch, so they predate it.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Deadline without parent reads | With monitoring on and a report at Cloud time T, no warning existed at T + 5 s. After the clock passed T + 5 s, a warning row naming the child and T appeared within one second of real time, read from the database with no parent request. Later sweeps added none. |
| Pass | Activation without a usable position | Turning monitoring on with no position, and with a position a minute old, stored a warning within one second, with a null or old last update. A watchdog started after reports had stopped opened the warning on its first sweep. |
| Pass | One warning per interruption | Replayed, stale, and future reports left the warning open. A fresh report ended it in the same request, and the next interruption opened a new warning. Turning monitoring off ended it, and no warning opened while monitoring stayed off. |
| Pass | Push | Each warning sent one `GPS_LOSS` push to each browser of the owning parent, none to the other parent, and none without push keys. A `400` answer marked the delivery `FAILED` after one attempt. Out-of-area pushes now carry `kind` `OUT_OF_AREA`. |
| Pass | Retry and expiry | With the backend closed after a `503`, the watchdog sent nothing more until the next attempt time, then sent the same payload and topic again and recorded `SENT` with two attempts. A waiting delivery became `EXPIRED` when a fresh report ended the interruption and was not sent at its next attempt time. A delivery still failing one hour after the warning opened became `EXPIRED`. |
| Pass | One sender per delivery | With the backend and the watchdog both running and the push service taking 2.5 s per send, each of two browsers received the warning once and each delivery recorded one attempt. |
| Pass | Snapshot and health | `monitoringWarning` followed the open warning for the owner, also in a geofence save response, and cleared when monitoring was turned off. `GET /health` reported `"watchdog":"stale"` before the first sweep and two seconds after the watchdog stopped, and `"running"` while it swept. |
| Pass | Schema upgrade | A version 11 database with a sent alert delivery upgraded to version 12, kept the delivery with its attempt count and next attempt time and no claim, and then recorded and sent warning deliveries. The SCRUM-24 upgrade from version 10 now reaches version 12. |
| Pass | Profile and service worker in headless Chrome | After reports stopped, the profile showed “Location updates stopped” with the last update and start times, apart from the alert bar, beside `Unknown` and “Last known location”. It fit 390 px, cleared after a fresh report and after turning monitoring off, and hid when a refresh failed. A `GPS_LOSS` push showed a persistent notification naming the child and the last update, or “No location has been received.”, linked to the profile. |
| Pass | Compiled processes | On port 3111 with a temporary database, `/health` reported `stale` with only the backend running and `running` after `npm run start:watchdog`. |
| Pass | SCRUM-28 reliability | After the rebase, `npm run test:reliability` with seed 12714952 over 10,000 cases passed REL-1 with 10,000 of 10,000 and REL-2 with 4,755 of 4,755, both 100% against the 99.9% target. |
| Pass | SCRUM-29 latency | After the rebase, `npm run load:gps-latency -- --port 3111` with 100 devices for 60 s and a temporary SQLite file, on Node.js 22.23.2 and an i9-14900HX, measured GPS-to-result p50 4.6 ms, p95 18.6 ms, p99 19.6 ms, and maximum 24.9 ms over 6,000 samples, and parent reads p95 18.2 ms. No request failed and 100 of 100 devices were verified. |
| Pending | Real delivery | A warning push through a real push service with the CLMS tab closed. |

The watchdog runs the delivery worker itself, so a stopped backend does not silence warnings or their retries. See the [SCRUM-23 spec](../specs/scrum-23-gps-loss-warnings.md). [SCRUM-23](https://clms-ase.atlassian.net/browse/SCRUM-23) tracks acceptance.

## SCRUM-32 two-step verification

Verified locally on Node.js 22.23.2 with isolated SQLite files. Backend lint, typecheck, 78 unit tests, 248 HTTP E2E tests, and build passed after merging `main` `f3fab8e` (SCRUM-30, SCRUM-24, and SCRUM-23 took migrations 10 to 12, so two-step verification is migration 13). The E2E run included [30 two-step verification tests](../../backend/test/two-step-verification.e2e-spec.ts), and the unit run included the library's session and second-factor store contracts against SQLite and the RFC 6238 test vectors. Each behavior test failed before its implementation. Frontend `4a1fe32` from [CLMS-FE PR #21](https://github.com/giabao182/CLMS-FE/pull/21), merged as `442c4d7`, which CLMS pins, passed lint, 39 unit tests, typecheck, build, and the SCRUM-13 to SCRUM-23 and SCRUM-32 browser suites against this backend.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Encryption key | Without `CLMS_MFA_ENCRYPTION_KEY`, or with a shorter key, startup stopped with an error naming the variable and not its value. A generated key started the backend. |
| Pass | Turning on | Status read off. Enrolment returned a setup key and an `otpauth` URI with issuer `CLMS`. A wrong code returned `400` and left it off. A correct code returned ten distinct recovery codes, kept the confirming browser signed in, and signed out the parent's other browser with `401`. A second setup returned `409`. |
| Pass | Signing in | After the password, login returned `{"secondFactorRequired":true}`, and the pending cookie returned `401` on every protected route. A current code, or one from the previous step, completed the sign-in once; reusing it returned `401`. The pending sign-in expired after ten minutes. A parent without two-step verification signed in with the password alone. |
| Pass | Recovery codes | Each recovery code completed one sign-in, the status counted the codes left, and a used code returned `401`. |
| Pass | Sign-in limit | The password step and wrong codes counted toward the SCRUM-25 account limit, the next attempt returned `429` with `Retry-After`, and a completed sign-in cleared the count. Malformed bodies and requests without a pending sign-in were not counted. |
| Pass | Turning off | A wrong password or code returned `400`, kept it on, and counted toward `429`. The password with a current code or a recovery code returned `204`, and the next sign-in needed only the password. |
| Pass | Upgrade and logs | A schema version 12 database upgraded to version 13 and kept its sessions. Logs contained no setup key, code, recovery code, or password. |
| Pass | Website in headless Chrome | The Security page showed the QR code and setup key, fit 390 px, refused a wrong code, and showed ten recovery codes once. Sign-in asked for the code after the password, explained a wrong code, and opened the overview with a current code. A recovery code signed in once. The password and a current code turned it off. The parent-facing scan found no developer wording. |
| Pass | Reliability (SCRUM-28) | `npm run test:reliability` with seed `1907832982`: REL-1 10000/10000 and REL-2 4766/4766, both 100.000% against the 99.9% target, with no mismatches or false alerts. |
| Pass | GPS-to-result latency (SCRUM-29) | `npm run load:gps-latency -- --port 3114` with 100 devices reporting every second for 60 s: GPS-to-result p50 4.6 ms, p95 18.7 ms, p99 19.8 ms, max 26.4 ms over 6000 samples, with no network errors or result mismatches and 100/100 devices verified, against the p95 target of 1000 ms. |
| Pass | Real authenticator app | On `main` `e4f712f` with frontend `442c4d7`, a third fictitious parent scanned the QR code with an authenticator app on a phone, turned two-step verification on with its code, signed in with a current code, and turned it off with the password and a current code. |

See the [SCRUM-32 spec](../specs/scrum-32-two-step-verification.md) for the routes, limits, and key handling. [SCRUM-32](https://clms-ase.atlassian.net/browse/SCRUM-32) tracks acceptance.

## SCRUM-37 backend dependency audit

Verified locally on Node.js 22.23.2 and npm 11.17.0 on `main` `de8044b`. Backend lint, typecheck, 78 unit tests, 248 HTTP E2E tests, and build passed, with no backend code changed. The audit command is `npm audit --omit=dev --audit-level=high --package-lock-only`, as in the [backend README](../../backend/README.md#audit-dependencies).

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Gate fails on high | In a scratch project outside the repository with production dependency `lodash@4.17.20`, the command reported one high advisory and exited `1`. |
| Pass | Gate passes below high | With only `micromatch@4.0.5`, one moderate advisory, the command listed it and exited `0`. With `lodash@4.17.20` as a development dependency, it reported no vulnerabilities and exited `0`. |
| Pass | Backend production audit | From `backend/`, the command reported `found 0 vulnerabilities` and exited `0`, both without `node_modules` and after `npm ci`. |
| Pass | CI check | On [PR #32](https://github.com/DuyTuong101/clms-child-location-monitoring-system/pull/32), the “Audit production dependencies” check ran the same command on GitHub Actions, reported `found 0 vulnerabilities`, and passed in 7 s. |
| Accepted | Development dependency findings | The full `npm audit` reports seven findings, all in development tooling outside the gate: high `minimatch` through `@nestjs/cli`; high `tmp` and `undici`, moderate `@nestjs/mau`, and low `external-editor` and `inquirer`, all through `@nestjs/mau`. The running backend does not load them. The lockfile is unchanged, and Dependabot proposes their updates. |
| Pending | Dependabot pull requests | Dependabot reads its configuration from the default branch, so the first weekly update pull requests for backend npm packages and GitHub Actions appear after merge. |
| Pending | Weekly audit | Scheduled workflows run only from the default branch, so the first Monday run happens after merge. |

See the [SCRUM-37 spec](../specs/scrum-37-dependency-audit.md#findings-policy) for the findings policy. [SCRUM-37](https://clms-ase.atlassian.net/browse/SCRUM-37) tracks acceptance.

## SCRUM-38 denied-read audit records and retention

Verified locally on Node.js 22.23.2 on `main` `8798cea` merged into the SCRUM-38 branch. Backend lint, typecheck, 78 unit tests, 254 HTTP E2E tests, and build passed. The E2E run included [6 SCRUM-38 tests](../../backend/test/audit-retention.e2e-spec.ts) with two fictitious parents and isolated SQLite files, and the 10 SCRUM-26 audit tests still passed. The rejected-read and deletion tests failed before their implementation. The successful-read test passed on its first run and failed when read routes recorded successes. The upgrade test failed when the migration skipped copying records or recreating indexes. The excluded-data and write-failure tests passed on their first run.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Rejected reads | Parent B's reads of parent A's profile, pairing, location, and geofence each returned the unchanged `404` body and produced one `REJECTED` record with status `404`, parent B as the actor, child A, and `PROFILE_READ`, `PAIRING_READ`, `LOCATION_READ`, or `GEOFENCE_READ`. A read of an unknown child ID was recorded the same way. |
| Pass | Successful and anonymous reads | With a pairing, a GPS report, a geofence, monitoring on, and an open alert, parent A's reads of all four routes and of the open alerts list produced no record. An anonymous read (`401`) produced none. |
| Pass | Excluded data | Serialized read records contained no GPS or geofence coordinates, password, email, session token, pairing code, device or Thing ID, or webhook token. |
| Pass | Write failure | When the audit insert failed, a rejected read returned `500`, disclosed nothing about the child, and left no record. |
| Pass | Retention boundary | With records at 90 days plus 1 ms, exactly 90 days, and 90 days minus 1 ms before the deletion time, deletion removed only the first and reported `{"removed":1}` with the cutoff. A second run removed none. The SCRUM-26 read function returned the remaining records. |
| Pass | Upgrade | A database at schema version 13 with a SCRUM-26 record upgraded to version 14, kept the record and both indexes, and recorded a rejected read. |
| Pass | Compiled API and operator commands | Against port 3138 and a temporary SQLite file, the compiled API returned `404` to parent B for all four reads of child A and `200` to parent A. `npm run demo:audit-log` printed the four `REJECTED` read records and none for parent A. After a 91-day-old record was inserted, `npm run demo:audit-prune` printed `{"removed":1,"cutoff":"..."}` and exited `0`, and the four recent records remained. `npm run demo:audit-prune -- --days 1` printed the usage and exited `1`. Neither the records nor the server log contained the password, email, or webhook token. |
| Pending | Integrated GitHub CI | Verify Backend CI on the PR and on the merged revision. |

See the [SCRUM-38 spec](../specs/scrum-38-audit-retention.md) for scope and decisions. [SCRUM-38](https://clms-ase.atlassian.net/browse/SCRUM-38) tracks acceptance.

## SCRUM-36 database backup and restore

Verified locally on Node.js 22.23.2 on Windows 11 with isolated SQLite files. With SCRUM-38 (`27caed7`) merged in, backend lint, typecheck, 78 unit tests, 269 HTTP E2E tests, and build passed. The E2E run included [15 backup and restore tests](../../backend/test/database-backup.e2e-spec.ts). The backup, restore, in-use, untrusted-backup, replaced-database, and unopenable-path tests failed before their implementation. The crash-leftover test passed on first run and guards the WAL recovery during the lock check.

The rehearsal used the compiled API and watchdog as two processes on port 3136, a fresh rehearsal database, two fictitious parents, seeded profiles, a pairing code from the operator command, and the Arduino webhook reporting once per second.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Backup while running | With monitoring on, an open out-of-area alert, and GPS reports every second, `npm run demo:backup-database -- --out <path>` exited `0` in about 0.6 s and printed the database and backup paths. All six reports in the window around the backup returned `204`. `/health` stayed `{"status":"ok","watchdog":"running"}`. |
| Pass | Backup refusals | A second backup to the same file printed that it already exists and exited `1`. A backup with no database at `CLMS_DB_PATH` exited `1` and created no file. Invalid arguments printed the usage and exited `1`. |
| Pass | Restore refused while running | With the API and watchdog running, `npm run demo:restore-database -- --from <path>` printed `The database is in use. Stop the API and the watchdog, then restore again.` and exited `1`, leaving the database, `-wal`, and `-shm` files in place. With only the watchdog running it refused the same way. |
| Pass | Restore after data loss | With both processes stopped and the database, `-wal`, and `-shm` files deleted, restore exited `0` and printed that no database existed before. After both processes started again, `/health` returned `{"status":"ok","watchdog":"running"}`. The parent's child profile, pairing, geofence, and monitoring setting read back exactly as before the backup. |
| Pass | Open alerts after restore | The restored positions were stale, so the geofence result was `UNKNOWN` and the watchdog opened a monitoring interruption warning. The next outside report showed the same out-of-area alert, with the same ID, as before the backup. In the HTTP E2E test, the pending notification delivery was sent after the restart. |
| Pass | Sessions after restore | A cookie revoked by sign-out after the backup, and a cookie issued after the backup, both returned `401`. The parent signed in again with the same password. |
| Pass | Restore over an existing database | With both processes stopped, restore kept the replaced database as `<database>.replaced-<UTC time>` with its `-shm` file and printed that path. |

See the [SCRUM-36 spec](../specs/scrum-36-database-backup-restore.md) for the backup method, restore steps, and what a restore loses. [SCRUM-36](https://clms-ase.atlassian.net/browse/SCRUM-36) tracks acceptance.

## SCRUM-39 alerts under a request flood during GPS load

Recorded before the measured run. See the [SCRUM-39 spec](../specs/scrum-39-abuse-load.md) for the full decisions.

- **Legitimate load:** the [SCRUM-29 load](#scrum-29-gps-to-result-latency-under-load). 100 paired devices with monitoring on report once per second each, and their parents poll every 2 s. The run has a 10 s warm-up and a 60 s measured period.
- **Attack:** three open-loop streams at 100 requests per second each, from the start of the warm-up:
  - sign-in guessing with wrong passwords against the load parents and unregistered emails
  - webhook spam with the valid token and an unpaired device ID
  - webhook spam with a wrong token
- **Limits:** every SCRUM-25 rate limit at its default. Setup runs on a backend with a raised anonymous limit, and the measured backend is restarted on the same database with no rate-limit variable set.
- **Push:** each parent has a push subscription on a local HTTPS push service with a temporary certificate. The backend sends through Web Push with TLS verification on. No request leaves the machine.
- **Targets:**
  - GPS-to-result, parent read, and alert-to-push p95 are each under one second.
  - Legitimate traffic has no errors.
  - Every attack request is refused: `401` or `429` for sign-in guessing, `403` or `429` for valid-token spam, and `404` for wrong-token spam.
  - Both rate-limited streams receive `429`.
  - Every out-of-area crossing has exactly one alert notification with one `SENT` delivery, and its push is received once on the parent's endpoint.

Measured on 2026-12-06 with `npm run load:abuse` on Windows 11, Node.js 22.23.2, and an Intel Core i9-14900HX with 32 logical CPUs. The run used the defaults and port 3116, on the branch after merging SCRUM-37 and SCRUM-38 from `main`. Backend lint, typecheck, Prettier on the changed files, 78 unit tests, 259 HTTP E2E tests, and build passed. The push service and alert slices failed before their implementation. The attack, unrefused-attack, and refused-push slices passed on their first run, because the verdict logic arrived with the alert slice. Removing the `429` condition and the `SENT` check made the unrefused-attack and refused-push cases fail.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Legitimate latency under attack | GPS-to-result p50 5.6 ms, p95 19.1 ms, p99 21.1 ms, and maximum 30.4 ms over 6,000 reports. Parent reads p50 5.4 ms and p95 18.8 ms over 6,000 reads. No legitimate request failed, no legitimate `429` occurred, and all 100 owners read the newest accepted report with the matching result and alert. |
| Pass | Sign-in guessing | 7,000 attempts: 20 answered `401` before the client sign-in failure limit, and 6,980 answered `429`. None succeeded. |
| Pass | Webhook spam with the valid token | 7,000 reports from an unpaired device ID: 1,200 answered `403` and 5,800 answered `429`. The device limit allowed 600 counted requests per sliding 60 s window, and the 70 s run spanned two windows. |
| Pass | Webhook spam with a wrong token | 7,000 reports answered `404` before any parsing or counting. |
| Pass | Alerts pushed during the flood | 390 out-of-area crossings produced 390 alert notifications, each with one delivery marked `SENT`. The push service received 390 pushes, one per alert topic on the right endpoint, with no push to an unknown endpoint. Alert-to-push latency over the 300 alerts opened in the measured period was p50 8.1 ms, p95 21.3 ms, p99 24.5 ms, and maximum 27.5 ms. The command exited with code 0. |
| Pass | Earlier run before the SCRUM-38 merge | Same results within noise: GPS-to-result p95 19.7 ms, parent read p95 19.5 ms, alert-to-push p95 22.8 ms, 390 of 390 alerts pushed, and the same answers for every attack stream. |
| Pass | SCRUM-29 unchanged | After the refactor, `npm run load:gps-latency` measured GPS-to-result p50 4.7 ms, p95 18.7 ms, p99 19.6 ms, and maximum 23.3 ms over 6,000 reports, and parent reads p95 18.4 ms, with no errors and 100 of 100 devices verified. |
| Pass | Rerun after the SCRUM-36 merge | Backend lint, typecheck, 78 unit tests, 274 HTTP E2E tests, and build passed. `npm run load:abuse` measured GPS-to-result p95 21.5 ms and maximum 27.4 ms, parent read p95 20.0 ms, and alert-to-push p95 25.1 ms and maximum 33.9 ms. There were no legitimate errors. Every attack stream was answered as in the main run, and 390 of 390 alerts were sent and pushed once. The command exited with code 0. |
| Pending | Integrated verification | Run Backend CI on the merged revision. |

The run covers CLMS on one machine. It does not cover an attacker who spoofs a paired device's ID with the valid token, a signed-in parent flooding the API, distributed attacks, or delivery through a real push service. See the spec's out-of-scope list. [SCRUM-39](https://clms-ase.atlassian.net/browse/SCRUM-39) tracks acceptance.

## SCRUM-34 unpair or replace a child's device

Verified locally on Node.js 22.23.2 with isolated SQLite files. SCRUM-38 took migration 14, so widening the audit actions is migration 15. After merging `main` `e577ac1` (SCRUM-36 and SCRUM-39), backend lint, typecheck, 78 unit tests, 286 HTTP E2E tests, and build passed. The E2E run included [12 unpairing tests](../../backend/test/device-unpairing.e2e-spec.ts). Each behavior test failed before its implementation, except the replacement tests, which passed as soon as the pairing delete existed because the existing cascade removes the stored position. Frontend `4321f3e` from [CLMS-FE PR #25](https://github.com/giabao182/CLMS-FE/pull/25), merged as `4d84837` with the same tree, which CLMS pins, passed lint, 39 unit tests, typecheck, build, and the SCRUM-13 to SCRUM-23, SCRUM-32, and SCRUM-34 browser suites against this backend merged with `main` `27caed7`.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Unpair | The owner's `DELETE` with the paired device ID returned `204`. The pairing read `null`, the location read `UNAVAILABLE`, and a later report from the old device returned `403` and left the location `UNAVAILABLE`. |
| Pass | Monitoring and alerts | With monitoring on and an open alert, unpairing kept monitoring on, returned `UNKNOWN` with no active alert, and emptied the open-alert list. A report from a newly paired device opened an alert with a new ID. An open GPS-loss warning naming the old device's last position ended, and the watchdog opened a new one with no last position. |
| Pass | Replacement with an old cached fix | After unpairing, a code for a second device paired it. Its first fix, about 111 km from the old device's fix one second earlier, was accepted as `FRESH` instead of rejected as a GPS jump. The old device's later report returned `403` and left the new position in place. The first device could be paired again with a new code. |
| Pass | Authorization and conflicts | Another parent and an unknown profile both returned the same `404`. Anonymous returned `401`, a cross-origin write `403`, a different device ID `409`, and four invalid bodies `400`. The pairing, location, and monitoring snapshot were unchanged after every rejection. Repeating an unpair, or naming any device for an unpaired profile, returned `204` and changed nothing. |
| Pass | Audit records | A `409`, another parent's `404`, a `204`, and a repeated `204` each produced one `PAIRING_UNPAIR` record with the expected actor, child, outcome, and status, and no device ID. An anonymous attempt produced none. A schema version 14 database with an earlier record upgraded to version 15, kept the record, and recorded the next unpair. |
| Pass | Website in headless Chrome | **Unpair device** opened a confirmation that named the child and the pairing time and no device identifier. **Unpair** without the tick showed an error and kept the device. A stale page whose device had been replaced elsewhere showed "A different device is now paired." After unpairing, the pairing form, an empty map, Unknown with Monitoring on, and no alert bar appeared within 1.5 s. The allowed-area snapshot was read again within 500 ms of the unpair response. A newly paired device showed "No location has been received." until its own report set the position and Inside allowed area. |
| Pending | Real phone | Unpair the rehearsal phone on the website, confirm its next Arduino Cloud delivery is rejected, then pair it again with a new code and confirm the map recovers. |
| Pending | Integrated GitHub CI | Verify Backend CI on the PR and on the merged revision. |

See the [SCRUM-34 spec](../specs/scrum-34-unpair-or-replace-device.md) and [ADR 0004](../adr/0004-let-parents-unpair-a-childs-device.md). [SCRUM-34](https://clms-ase.atlassian.net/browse/SCRUM-34) tracks acceptance.

## SCRUM-35 fallback email and delivery status

Verified locally on Node.js 22.23.2 on Windows 11 with isolated SQLite files, a scripted `PushSender` stub, and a scripted `EmailSender` stub. SCRUM-34 took migration 15, so the fallback email table and the first-push times are migration 16. After merging `main` `2699e01` (SCRUM-34), backend lint, typecheck, 78 unit tests, 310 HTTP E2E tests, and build passed. The E2E run included [24 fallback email and delivery status tests](../../backend/test/fallback-email.e2e-spec.ts). Each behavior test failed before its implementation. Replacing the delivery timeout with a time far in the past made the timeout test fail. Removing the one-hour expiry passed every test at first, so a test for an email still refused an hour later was added and failed without it. Removing the claim check is not detectable in one process, because SQLite serializes the two workers' writes there. The spec review found that removing a browser deleted its `SENT` delivery, so CLMS emailed and reported the push as failed. A test reproduced it, and recording the first push time on the alert notification or warning fixed it.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Delivery status | Under the active alert, the open alerts, and the monitoring interruption warning, `delivery.push` read `WAITING` while a push was retried, `SENT` once one was sent, and `FAILED` with no subscription or after a refusal. `delivery.email` read `null` until a fallback email was recorded, then `WAITING`, `SENT`, or `FAILED`. Only the owning parent saw it. |
| Pass | No browser subscribed | With email configured and only another parent's browser subscribed, an outside report produced one email to the owner's account address, no push, and no second email 1.5 s later. |
| Pass | Watchdog | With the backend stopped, the watchdog opened a monitoring interruption warning and sent its fallback email once. |
| Pass | Content | The alert email named the child, said the child is outside the allowed area, gave the time as `YYYY-MM-DD HH:MM:SS UTC`, and linked to `/dashboard/children/<id>` on the configured website. It held no coordinates. The warning email gave the time of the last position and said CLMS cannot tell where the child is now. |
| Pass | Refused or gone pushes | A `403` refusal, and a `410` that removed the only browser, each led to the email at once, without waiting for the delivery timeout. |
| Pass | Delivery timeout | A push still retrying with `503` was emailed 60 s after the alert notification, not a millisecond earlier, and the push retries continued. A push sent before 60 s led to no email. A sent push stayed `SENT` and led to no email after that browser was removed. |
| Pass | Closed alerts and ended interruptions | An alert that closed, or an interruption that ended, before its email was due got no email. A waiting email became `EXPIRED` without another send when its alert closed. An alert or warning older than an hour got no email, including one in a database upgraded from schema version 15. |
| Pass | SMTP retries and refusals | A transient refusal stayed `WAITING`, nothing was resent at 4 s, and the retry came after 5 s. A thrown error was retried after the next backoff. A permanent refusal then reported `FAILED`, and nothing more was sent ten minutes later. An email still refused an hour after its alert reported `FAILED` and stopped. |
| Pass | One email per event | With the backend and the watchdog both running on the same database, each alert and warning was emailed once. After a restart with an email waiting, the email was sent at its scheduled time and no second record was created. |
| Pass | Configuration | Without the three email variables, CLMS ran and recorded no email. A partial or invalid configuration stopped start-up with a message naming the variable but not its value. |
| Pass | Website in headless Chrome | Frontend `f9b5f0c` from [CLMS-FE PR #26](https://github.com/giabao182/CLMS-FE/pull/26), which includes `main` `4d84837`, passed lint, 40 unit tests, typecheck, build, and the SCRUM-13 to SCRUM-23, SCRUM-32, SCRUM-34, and SCRUM-35 browser suites against this backend. In the SCRUM-35 suite, with no browser subscribed and a local mail server refusing with `451`, the alert bar showed "Browser notification: failed · Email waiting to send". After the server accepted, it showed "Email sent", and one message reached the owner with no coordinates. The location updates stopped warning showed its own status after the watchdog's email. |
| Pass | REL-1 and REL-2 regression | `npm run test:reliability` with seed 3799623516 over 10,000 cases: REL-1 10000/10000 and REL-2 4759/4759, both 100% against the 99.9% target. |
| Pass | GPS latency regression | `npm run load:gps-latency -- --port 3135`: GPS-to-result p50 9.1 ms, p95 22.3 ms, p99 24.2 ms, and maximum 32.1 ms over 6,000 reports, and parent reads p95 21.4 ms, with no errors and 100 of 100 devices verified. |
| Pass | Abuse load regression | `npm run load:abuse -- --port 3137`: GPS-to-result p95 23.0 ms, parent read p95 22.2 ms, and alert-to-push p95 29.1 ms and maximum 51.3 ms. There were no legitimate errors, every attack stream was answered as in the [SCRUM-39 run](#scrum-39-alerts-under-a-request-flood-during-gps-load), and 390 of 390 alerts were sent and pushed once. The run has no email configured, so the email worker stays idle. |
| Pending | Real mail provider | Configure a real SMTP provider, turn off browser notifications for the rehearsal parent, let the phone leave the allowed area, and confirm one email arrives within about a minute. In a rehearsal on 2026-12-07 with a simulated device and no push subscription, Gmail SMTP accepted the alert's single fallback email on the first attempt, 2.7 s after the first outside report. The operator confirmed it reached the inbox and that the website's delivery status line under the alert showed "Email sent". A real phone has not been run. |
| Pending | Integrated GitHub CI | Verify Backend CI on the PR and on the merged revision. |

**Simulated mail provider rehearsal.** On 2026-12-07 the operator ran backend revision `b279195` on a Windows laptop with Node.js 22.23.2. The API and the watchdog were started with `npm run start:prod:env` and `npm run start:watchdog:env` and shared one `backend/.env`. SMTP was Gmail over implicit TLS (`smtps://`, `smtp.gmail.com:465`), signed in with an app password for a Google Workspace school account. That account was both the sender and the rehearsal parent's account email. Before the run, a nodemailer `verify()` against the same SMTP URL succeeded. No push keys were configured and no push subscription existed.

The device was simulated, not a phone. It was paired through `npm run demo:issue-pairing-code` and the website. A local script posted Arduino-shaped webhook payloads with current `updated_at` values to `127.0.0.1:3000`. The circle geofence had a 49 m radius. Three reports at the center, two seconds apart, gave `INSIDE`. After a 6-second gap, 30 reports 349 m from the center, two seconds apart, gave `OUTSIDE` and opened an out-of-area alert.

The `fallback_emails` table recorded the following, in UTC:

- The alert's fallback email was created at 23:09:33.091 and recorded `SENT` on the first attempt at 23:09:35.267, about 2.7 s after the first outside report at 23:09:32.587. The alert had exactly one email record.
- Two monitoring interruption warning emails were also recorded `SENT` on the first attempt. The first came because monitoring was enabled before any report. The second came because the 6-second gap exceeded the 5-second freshness window. Both are expected.

`SENT` means the SMTP server accepted the message. When asked to check the school inbox, the operator confirmed that the alert email had arrived. The operator also confirmed that the website's delivery status line under the alert showed "Email sent". A real phone leaving the allowed area has not been run. Because the device was simulated, the row stays `Pending` until that run is done.

A crash between the SMTP reply and recording it, or an SMTP server slower than the claim lease, can still send one email twice, as the spec's claiming decision describes. See the [SCRUM-35 spec](../specs/scrum-35-fallback-email.md). [SCRUM-35](https://clms-ase.atlassian.net/browse/SCRUM-35) tracks acceptance.

## SCRUM-40 safety argument review

Reviewed the [Demo 1 safety argument](../safety/demo-1-safety-argument.md) on `main` `4815985` with CLMS-FE `e30824b`, the pinned frontend. The change is documentation only, so no suites were rerun. The cited results are the ones recorded in the sections above.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Revisions | The safety argument and the code inspection both name `main` `4815985` and CLMS-FE `e30824b`. |
| Pass | Answer coverage | Answers 1 to 16 each have a section. Every subsection named in the [coverage granularity](../specs/scrum-40-safety-argument.md#coverage-of-answers-116) has a row. |
| Pass | Status vocabulary | The 17 requirement rows and 48 measure and analysis rows use only `Met`, `Partly met`, `Left to production`, or `Not applicable`: 30, 19, 6, and 10 rows respectively. Eleven rows refer to a requirement row instead. Every `Partly met` and `Left to production` row links to a production scope item or SCRUM-41, and every `Not applicable` row states a reason. |
| Pass | Single source | The Requirement Traceability section of the [Demo 1 spec](../specs/clms-demo-1.md#requirement-traceability) now holds one sentence pointing to the safety argument, with no statuses. Each requirement clause has exactly one status row. |
| Pass | Links | A one-off local script resolved every relative link and heading anchor in the safety argument, the Demo 1 spec, and the SCRUM-40 spec: 0 broken. It found and fixed two wrong SCRUM-16 anchors. The script is not committed. |
| Pass | Cited results | The SCRUM-35 fallback email results support SR1(c) and E2, the SCRUM-36 backup and restore results support Answers 3.3, 4.1, and 7.5, and the SCRUM-38 retention and denied-read results support SEC1 and Answer 3.4. SCRUM-34, SCRUM-37, and SCRUM-39 are cited for SR2(b), Answer 3.2, and SEC3. |
| Pass | Code inspection | Eleven paths were inspected. Ten hold, three of them with documented limits. The website's local expiry has two findings, which the user approved as [SCRUM-41](https://clms-ase.atlassian.net/browse/SCRUM-41). SR1(b) is `Partly met` until it is fixed. |

See the [SCRUM-40 spec](../specs/scrum-40-safety-argument.md). [SCRUM-40](https://clms-ase.atlassian.net/browse/SCRUM-40) tracks acceptance.

## SCRUM-41 website result expiry

Verified locally on Node.js 22.23.2 on Windows 11 with isolated SQLite files and headless Chrome. Backend lint, typecheck, 78 unit tests, 312 HTTP E2E tests, and build passed. The E2E run checks `freshForMs` in the [GPS ingestion](../../backend/test/arduino-location.e2e-spec.ts), [geofence](../../backend/test/circular-geofence.e2e-spec.ts), and [push notification](../../backend/test/push-notifications.e2e-spec.ts) suites. Each new backend test failed before its implementation. CLMS-FE `c2ef86e` from [CLMS-FE PR #27](https://github.com/giabao182/CLMS-FE/pull/27) passed lint, typecheck, 42 unit tests, and build. Against CLMS-FE `e30824b`, the new browser suite failed as the [code inspection](../safety/demo-1-safety-argument.md#code-inspection-for-e3-and-e6) predicted: "Current location" expired about 1.93 s late, a stalled allowed-area read kept "Inside allowed area" 8.9 s late, and the dashboard banner stayed 1.97 s late.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Parent API | `freshForMs` read 5001 at age 0, 2 at 4,999 ms, and 1 at 5,000 ms, and `null` at 5,001 ms, for a `LAST_KNOWN` or `UNAVAILABLE` location, after a GPS jump, and for an `UNKNOWN` result or monitoring turned off. Both geofence `PUT` routes and every open alert carry it. No other field changed. |
| Pass | Deadline from the send time | The API client turns `freshForMs` into a deadline from the time it sends the request, with or without a `Date` header. A deadline already past when the response arrives counts as expired. |
| Pass | Refreshes stop after `INSIDE` | With the `Date` header stripped from every API response, "Current location" and "Inside allowed area" gave way to "Last known location" and "Unknown" 8 ms and 8 ms after the fix turned five seconds old. |
| Pass | Stalled allowed-area read | While `GET /geofence` stalled and a fresh position outside the area kept arriving, "Inside allowed area" gave way to "Unknown" 2 ms after its fix's deadline, with that outside position on screen as "Current location". |
| Pass | Refreshes stop after `OUTSIDE` | On the profile, "Outside allowed area" gave way to "Unknown" and the out-of-area banner disappeared 8 ms and 8 ms after the fix turned five seconds old. |
| Pass | Dashboard banner | The out-of-area banner disappeared 4 ms after its fix turned five seconds old. |
| Pass | Steady reports | Reports every second kept "Inside allowed area" and "Current location" on screen for eight seconds with no gap. |
| Pass | Browser regression | The SCRUM-13 to SCRUM-23, SCRUM-32, SCRUM-34, and SCRUM-35 browser suites passed against this backend. |
| Pending | Integrated GitHub CI | Verify Backend CI on the PR and on the merged revision. |

Every timed case stayed within the 250 ms tolerance. See the [SCRUM-41 spec](../specs/scrum-41-expire-website-result.md). [SCRUM-41](https://clms-ase.atlassian.net/browse/SCRUM-41) tracks acceptance.

## SCRUM-42 location in fallback emails and Vietnam time

Verified locally on Node.js 22.23.2 on Windows 11 with isolated SQLite files, a scripted `PushSender` stub, a recording `EmailSender` stub, and headless Chrome. The warning position is migration 17. Backend lint, typecheck, 83 unit tests, 316 HTTP E2E tests, and build passed after merging `main` `3ae97cf`. Each new backend test failed before its implementation: the alert and boundary emails still read `UTC` with no position, the watchdog's warning email had no "Last known location", the `GPS_LOSS` push had no `lat` or `lon`, and the upgrade from schema version 16 left an open warning's position null without the backfill. CLMS-FE [PR #29](https://github.com/giabao182/CLMS-FE/pull/29) passed lint, 44 unit tests, typecheck, and build, and CLMS pins its merge commit `023e16e`. Its two new unit tests failed on `1 Jan 2026, 07:00:01 (GMT+7)` and on the second formatter in `public/sw.js`.

| Status | Check | Observed result |
| --- | --- | --- |
| Pass | Alert email | The out-of-area email read "Demo Child A was outside the allowed area at 01 Jan 2026, 07:00:01.", then "Location when the alert started: 0, 0.0092" and "Map: https://www.openstreetmap.org/?mlat=0&mlon=0.0092#map=17/0/0.0092", then the push failure line and the profile link. The subject is unchanged. |
| Pass | Vietnam time | Reports at `2026-09-30T16:59:59Z` and `2026-12-31T17:00:00Z` were emailed as `30 Sep 2026, 23:59:59` and `01 Jan 2027, 00:00:00`. The website formatter gave the same output and `Unavailable timestamp` for an unreadable value. A source scan found no other date formatting in CLMS-FE. |
| Pass | Warning email | With the backend stopped, the watchdog's email gave "Last update 01 Jan 2026, 07:00:00.", "Last known location: 0, 0.0088", and its map link. A warning opened with no accepted position said "No location has been received." and had no position or link. |
| Pass | Warning push | Each `GPS_LOSS` push carried `lat` and `lon` from the last accepted position, and `null` for both when none was ever accepted. The parent API's `monitoringWarning` is unchanged. |
| Pass | Migration | An upgrade from schema version 16 filled the position of the open warning whose last update matched the child's latest location and left an older warning with a different time null. Every earlier upgrade test still reached version 17. |
| Pass | Website in headless Chrome | All 15 browser suites in the CLMS-FE README passed against this backend. SCRUM-22 and SCRUM-23 showed "Reported 01 Jan 2026, 10:04:05" and the three-line warning body with "Last known location: 10.8, 106.7" through the bundled `/sw.js`. In SCRUM-35, the email received by the local mail server gave "Location when the alert started: 10.78, 106.66" and its OpenStreetMap link. |
| Pending | Real mail provider | Repeat the SCRUM-35 Gmail rehearsal and confirm the inbox shows the position, the map link opens at the child's position, and the time reads in Vietnam time. |
| Pending | Integrated GitHub CI | Verify Frontend CI on CLMS-FE PR #29 and Backend CI on the backend PR and on the merged revisions. |

The SCRUM-35 "Content" row above records the email as it was before this change. See the [SCRUM-42 spec](../specs/scrum-42-alert-location-and-vietnam-time.md). [SCRUM-42](https://clms-ase.atlassian.net/browse/SCRUM-42) tracks acceptance.
