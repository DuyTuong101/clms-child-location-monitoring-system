# SCRUM-38 denied-read audit records and retention

**Status** `implemented`

## Problem Statement

SEC1 in Answer 16 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) requires CLMS to reject one parent's attempts to read another parent's child records, and Answer 3 asks for failed authorization to be recorded under a clear retention and deletion policy. [SCRUM-26](scrum-26-audit-records.md) records attempted changes only. An operator cannot see a parent probing other children's locations, and audit records are kept forever, so the [Demo 1 open decisions](clms-demo-1.md#open-decisions-and-verification) still list retention as open.

## Solution

When a signed-in parent's read of a child-scoped route is rejected, CLMS creates one **audit record** with outcome `REJECTED`. Successful reads leave no record. Audit records are kept for 90 days. An operator removes older records with a local command that reports how many it removed. Parent responses stay the same.

## User Stories

1. As an operator, I want a rejected read of a child's location recorded so that I can detect a parent trying to track another parent's child.
2. As an operator, I want a rejected read of a child's geofence recorded so that I can detect probing of the permitted area, monitoring state, and open alert.
3. As an operator, I want a rejected read of a child's pairing recorded so that I can detect probing of device associations.
4. As an operator, I want a rejected read of a child profile recorded so that I can detect enumeration of child IDs.
5. As an operator, I want reads of unknown child IDs recorded like reads of another parent's child so that guessing IDs leaves the same trace.
6. As an operator, I want each read record to name the parent, the requested child ID, the read, the time, the outcome, and the status so that it matches the SCRUM-26 records.
7. As an operator, I want server errors on audited reads recorded as failed so that I can find reads whose outcome needs checking.
8. As an operator, I want successful reads left out so that routine polling does not flood the audit records.
9. As an operator, I want read records returned by the existing read command and its child filter so that I investigate reads and changes together.
10. As an operator, I want audit records kept for 90 days so that I can investigate an incident reported weeks later.
11. As an operator, I want one command that deletes records older than 90 days so that CLMS does not keep parents' activity longer than the policy allows.
12. As an operator, I want the command to report how many records it removed and the cutoff it used so that I can confirm the policy was applied.
13. As an operator, I want a record exactly 90 days old kept so that the boundary is predictable.
14. As an operator, I want the command to reject any argument so that nobody shortens the retention period by mistake.
15. As an operator, I want records created before this change kept through the schema upgrade so that SCRUM-26 history survives.
16. As a parent, I want a rejected read to return the same `404` as before so that auditing reveals nothing about other parents' children.
17. As a parent, I want read records free of coordinates, geofence shapes, device and Thing IDs, credentials, codes, and tokens so that the log does not expose my child or my account.
18. As a parent, I want no parent route to return audit records so that another parent cannot learn about my activity.
19. As a parent, I want my own successful reads to behave and respond as before so that polling my child's location keeps working.

## Implementation Decisions

- Audit these four read routes with the SCRUM-26 interceptor, after parent authentication:

  | Route | Action |
  | --- | --- |
  | `GET /children/<child-id>` | `PROFILE_READ` |
  | `GET /children/<child-id>/pairing` | `PAIRING_READ` |
  | `GET /children/<child-id>/location` | `LOCATION_READ` |
  | `GET /children/<child-id>/geofence` | `GEOFENCE_READ` |

  The geofence read carries the geofence, monitoring state, geofence result, and open alert, so it covers the "geofence, monitoring state, or alerts" of the ticket. `GET /notifications/alerts` lists only the signed-in parent's own children and takes no child ID, so it cannot be rejected for another parent's child and is not audited. `GET /children` is not audited for the same reason.
- On an audited read, record `4xx` responses as `REJECTED` and `5xx` responses as `FAILED`. Do not record `2xx` responses. A changed route still records every outcome as in SCRUM-26. An unknown child ID and another parent's child both answer `404` and are recorded the same way. Requests rejected before authentication remain unrecorded.
- Record fields, the write after the outcome is known, and the `500` on a failed audit write follow SCRUM-26 unchanged. A rejected read whose record cannot be written still discloses nothing.
- Add one SQLite migration that rebuilds `audit_records` with the four read actions allowed and copies existing records unchanged. Keep both indexes.
- Retention period: 90 days, measured from `occurredAt`. A record is expired when its `occurredAt` is strictly earlier than the moment of deletion minus 90 days. Retention and deletion cover audit records only.
- Add the operator command `npm run demo:audit-prune`, run from `backend/` after a build against the API's `CLMS_DB_PATH`. It takes no arguments, deletes expired records in one statement, and prints one JSON line `{"removed":<n>,"cutoff":"<ISO UTC>"}`. Any argument prints the usage and exits with status `1`. The command and the tests share one deletion function that takes the current time. Nothing runs it automatically. Document the command and the retention period in the [parent API handoff](../api/demo-1-parent-api.md).
- The SCRUM-26 read command `npm run demo:audit-log` is unchanged and returns read records as well.

## Testing Decisions

Test external behavior at the HTTP boundary with Vitest and Supertest in the existing audit E2E setup: isolated SQLite files, two fictitious parents, seeded profiles, session cookies, and a fake clock. Read records through the SCRUM-26 read function and delete them through the shared deletion function. Observe red before green for each slice.

1. **Rejected reads.** Parent B's reads of each of parent A's four routes, and a read of an unknown child ID, each produce one `REJECTED` record with status `404`, the right action, actor, and child, and an unchanged response body.
2. **Successful reads.** Parent A's reads of all four routes, with a geofence, monitoring on, a pairing, and a location in place, produce no record. The open alerts list produces none. An anonymous read produces none.
3. **Excluded data.** Serialized read records contain no coordinates, device or Thing ID, password, session cookie value, pairing code, or webhook token.
4. **Retention.** With records at more than 90 days, exactly 90 days, and less than 90 days before the deletion time, deletion removes only the first, reports the count and cutoff, and leaves the read command working.
5. **Upgrade.** A database at the previous schema version with SCRUM-26 records upgrades, keeps those records, and accepts read records.
6. **Compiled command.** A smoke run of the compiled API and both commands checks the deletion output, the usage error, and that read records appear in `demo:audit-log`.

Run the backend lint, typecheck, unit tests, HTTP E2E tests, and build. Record observed results in the [acceptance checklist](../acceptance/clms-demo-1.md).

## Out of Scope

- Recording successful reads.
- Retention and deletion of locations, geofences, alerts, warnings, notifications, sessions, or other data.
- Removing deleted audit records from backups made by [SCRUM-36](https://clms-ase.atlassian.net/browse/SCRUM-36). A restored backup can bring back records older than 90 days until the command runs again.
- Running deletion automatically, export, tamper evidence, and a parent or administrator interface for audit records.

## Further Notes

[SCRUM-38](https://clms-ase.atlassian.net/browse/SCRUM-38) tracks acceptance. [SCRUM-40](https://clms-ase.atlassian.net/browse/SCRUM-40) cites these results in the Demo 1 safety argument.
