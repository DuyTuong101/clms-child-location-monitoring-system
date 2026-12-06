# SCRUM-34 unpair or replace a child's device

**Status** `ready-for-agent`

## Problem Statement

A pairing cannot be undone. When a child's phone is lost, broken, or handed to a sibling, the parent has no way to stop CLMS from trusting it, and the operator cannot issue a code for a new phone because the child profile is already paired. SR2(b) in Answer 11 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) requires that reassignment needs authorized parent confirmation and invalidates the previous device's cached position. Evidence E4 in Answer 12 lists "reassignment with an old cached fix" as a required test.

## Solution

The parent who owns a child profile can **unpair** its device on the website after confirming which device it is. CLMS then holds no position for the child, rejects the old device's reports, closes any open out-of-area alert, and shows `UNKNOWN` while monitoring stays on, until a newly paired device sends a valid report. **Device replacement** is an unpairing followed by the existing pairing flow: the operator issues a code for the new device and the parent redeems it. [ADR 0004](../adr/0004-let-parents-unpair-a-childs-device.md) records why pairings are no longer permanent.

## User Stories

1. As a parent, I want to unpair my child's device on the website so that CLMS stops trusting a phone my child no longer carries.
2. As a parent, I want to see when the paired device was paired before I unpair it so that I confirm the physical device I mean.
3. As a parent, I want to tick a confirmation before unpairing so that one stray click cannot remove the pairing.
4. As a parent, I want to be told before I confirm that the location is cleared, any alert closes, and monitoring shows `UNKNOWN` so that the outcome does not surprise me.
5. As a parent, I want the map to show no position after unpairing so that a location from the old phone is never presented as my child's.
6. As a parent, I want monitoring to stay on after unpairing so that a device change never silently switches off checks I chose.
7. As a parent, I want monitoring to show `UNKNOWN` after unpairing so that CLMS never tells me my child is inside based on the old phone.
8. As a parent, I want an open out-of-area alert to close when I unpair so that I am not left with an alert about a phone my child no longer carries.
9. As a parent, I want a GPS-loss warning while monitoring is on and no new device reports so that I know CLMS cannot see my child.
10. As a parent, I want the pairing form back after unpairing so that I can enter the code for the replacement phone.
11. As a parent, I want only the new phone's valid reports to set my child's position after replacement so that the two phones are never mixed.
12. As a parent, I want the first report from the new phone accepted even far from the old phone's last fix so that the old position cannot cause the new one to be rejected as a jump.
13. As a parent, I want unpairing to fail if a different device was paired in another tab meanwhile so that I never remove a device I have not seen.
14. As a parent, I want repeating an unpair that already happened to succeed quietly so that a double click or a retry after a lost response does not show an error.
15. As a parent, I want another parent unable to unpair my child's device so that nobody else can blind my monitoring.
16. As a parent, I want another parent's attempt to return the same response as an unknown child so that they learn nothing about my child.
17. As an operator, I want each unpair attempt recorded as an audit record so that I can see who removed a device association and when.
18. As an operator, I want the old device's reports rejected after unpairing so that a phone that is lost or in someone else's hands cannot place the child.
19. As an operator, I want to pair an unpaired device again, to the same or another child, with a new code so that a returned phone can be reused.
20. As an operator, I want an unpaired device to keep its registered Thing so that the device and Thing identity from ADR 0002 still holds.
21. As a demo viewer, I want to watch the parent unpair the phone and pair it again so that SR2(b) is demonstrated end to end.

## Implementation Decisions

### Parent API

- Add `DELETE /children/<child-id>/pairing` with the body `{"deviceId":"<device-id>"}`, where the device ID is the one the pairing GET returned. Only the `deviceId` field is accepted.

  | Case | Response | Effect |
  | --- | --- | --- |
  | The owned profile is paired with that device | `204` | The pairing is removed. |
  | The owned profile has no pairing | `204` | Nothing changes. |
  | The owned profile is paired with a different device | `409` | Nothing changes. |
  | The body is invalid | `400` | Nothing changes. |
  | The profile is unknown or owned by another parent | `404` | Nothing changes. |
  | No valid session, or a cross-origin write | `401`, `403` | Existing session and origin rules, nothing changes. |

- The website must require a ticked confirmation that names the child and the pairing time before sending the request. The website never shows device IDs, as the CLMS-FE parent-facing rules require, so it sends the device ID it read from the pairing GET. That ID is the server-side part of the parent's confirmation and protects against a stale page.

### What unpairing changes

All changes happen in one `BEGIN IMMEDIATE` transaction, so GPS ingestion sees either the old pairing with its state or no pairing at all.

- Remove the pairing row. The existing cascade removes the stored position, its GPS-jump mark, and the seen event IDs. The location GET then returns `UNAVAILABLE`.
- Leave the device registered with its Thing. Its reports answer `403` like any unpaired device, as the [webhook contract](../integrations/arduino-gps-webhook.md) already states, and change nothing.
- Keep the monitoring setting and the saved geofence. When monitoring is on, store `UNKNOWN`.
- Close the open out-of-area alert by deleting it, as an `INSIDE` result does. The notification delivery worker already expires pending deliveries of a closed alert.
- End the open monitoring interruption, if any, because its last-position time belongs to the old device. While monitoring is on, the watchdog opens a new **monitoring interruption warning** within T_WARN with no last position, and pushes it.
- Keep alert notification records and audit records. CLMS stores no location history and never reads these records as the child's position.
- A later pairing of any device starts with no stored position, so its first fix has no GPS-jump anchor and is accepted unchecked.

### Audit

- Each attempt that passes parent authentication creates an audit record with the action `PAIRING_UNPAIR`, using the existing interceptor and outcome rules of [SCRUM-26](scrum-26-audit-records.md). A new SQLite migration rebuilds the audit table only to widen its action check, keeping every existing record. The operator command prints the new action without other changes.
- The coordinator session approved this change to the audit files, which SCRUM-38 owns, on these terms: SCRUM-34 adds only the action, the route decorator, and the widening migration, and leaves retention, denied-read auditing, and the operator command to SCRUM-38. If SCRUM-35 or SCRUM-38 merges first, this branch merges that work and renumbers its migration to come last. Whichever audit table rebuild runs second keeps every action value that is on `main` when it merges, so neither migration drops the other's actions.

### Website

- On the child profile page, the paired device card gains **Unpair device**. It opens a confirmation panel that states the consequences: the location is cleared, any out-of-area alert closes, monitoring shows Unknown until a newly paired device sends a location, and pairing again needs a new code. Its checkbox names the child and the pairing time. **Unpair** without the tick shows an error on the checkbox, as the pairing form does; **Cancel** closes the panel.
- After `204`, the card shows the pairing form with the notice "Device unpaired." The map, monitoring status, and alert bar refresh at once instead of waiting for the next poll.
- After `409`, the card rereads the pairing and shows "A different device is now paired. Check it before unpairing." Other failures follow the existing pairing error handling, and `404` shows the existing unavailable-profile state.

### Documentation

- Add the route, body, and `409` meaning to the [parent API handoff](../api/demo-1-parent-api.md), and the unpairing transaction to the [ERD notes](../architecture/demo-1-erd.md).
- Mark the "Replacing or unpairing a device" row in the [Demo 1 open decisions](clms-demo-1.md#open-decisions-and-verification) as decided here.

## Testing Decisions

Test external behavior only: HTTP responses, the parent's reads, webhook responses, and audit records read through the operator read function. Follow the existing E2E setup in the pairing, GPS-loss warning, and audit suites: isolated SQLite files, two fictitious parents, seeded profiles, codes issued through the issuance function, controlled GPS through the webhook, and session cookies. Observe red before green for each slice.

1. **Unpair.** The owner unpairs with the paired device ID and gets `204`. The pairing GET returns `null`, the location GET returns `UNAVAILABLE`, and an old-device report answers `403` and leaves the location `UNAVAILABLE`.
2. **Monitoring and alerts.** With monitoring on and an open alert, unpairing keeps monitoring enabled, returns `UNKNOWN` with no active alert, and removes the alert from the open-alert list. An open monitoring interruption ends, and the watchdog opens a new one with no last position.
3. **Replacement.** After unpairing, a code issued for a new device can be redeemed. Only the new device's reports set the position. A first new-device fix far from the old device's last fix is accepted, not treated as a jump. The old device can later be paired again with a new code.
4. **Authorization and conflicts.** Another parent gets `404`, anonymous `401`, and cross-origin `403`. A different device ID gets `409`, an invalid body `400`, an unpaired profile `204`. After every rejection, the pairing, location, and monitoring snapshot are unchanged.
5. **Audit.** A successful unpair, a repeat, a `409`, and another parent's attempt each produce one `PAIRING_UNPAIR` record with the expected outcome and status. Records from before the migration survive the upgrade.
6. **Website.** A browser smoke stage, run like earlier frontend acceptance, signs in, unpairs the phone through the confirmation panel, checks that the map, monitoring status, and alert bar reset, redeems a code for a replacement device, and checks that the new device's report appears.

Run the backend lint, typecheck, unit tests, HTTP E2E tests, and build, and the frontend lint, tests, and build. Record observed results in the [acceptance checklist](../acceptance/clms-demo-1.md).

## Out of Scope

- Parent self-pairing without the operator ([SCRUM-33](https://clms-ase.atlassian.net/browse/SCRUM-33), closed as won't do).
- A single replace request or a long-lived code shipped with each device.
- Unpairing from the operator command, and deleting a registered device.
- Pairing history beyond audit records, and showing past alerts to parents.

## Further Notes

[SCRUM-34](https://clms-ase.atlassian.net/browse/SCRUM-34) tracks acceptance. Its open-alert handling stays inside the geofence code and needs no notification change. The audit migration is coordinated with the other Sprint 2 tickets that add migrations, and the branch merged second renumbers its migration.
