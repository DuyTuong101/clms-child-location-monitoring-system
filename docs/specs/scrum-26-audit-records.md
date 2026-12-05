# SCRUM-26 audit records for monitoring changes

**Status** `implemented`

## Problem Statement

SEC1 in Answer 16 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) requires access-restricted audit logs for changes to geofences, device associations, and monitoring status. Threat T2 lists unauthorized changes to the same settings. CLMS keeps no record of who attempted these changes or what happened, so the team cannot investigate a disabled monitor or a probe against another parent's child.

## Solution

Every signed-in parent's attempt to save a geofence, redeem a pairing code, or set monitoring creates one **audit record**. The record names the parent, the targeted child profile, the action, the time, and the outcome, including rejected attempts. The record contains no coordinates, credentials, or codes. No parent route returns audit records. An operator reads them with a local command against the backend's SQLite file.

## User Stories

1. As an operator, I want each successful geofence save recorded so that I can see who changed a child's permitted area and when.
2. As an operator, I want each successful pairing redemption recorded so that I can see who associated a device with a child.
3. As an operator, I want monitoring changes recorded as enable or disable so that I can find out who turned monitoring off.
4. As an operator, I want rejected attempts recorded with their HTTP status so that I can distinguish invalid input, a missing or foreign child, and a conflict.
5. As an operator, I want an attempt on another parent's child recorded with the requested child ID so that I can detect cross-parent probing.
6. As an operator, I want an attempt that left the setting unchanged recorded as succeeded so that every authorized request leaves a trace.
7. As an operator, I want server errors recorded as failed so that I can find changes whose outcome needs checking.
8. As an operator, I want to filter records by child and limit how many I read so that I can investigate one child quickly.
9. As an operator, I want records printed one JSON object per line with ISO UTC times so that I can read them in a terminal or pipe them to other tools.
10. As an operator, I want records kept after a child profile is deleted so that its history remains available.
11. As a parent, I want audit records free of coordinates, passwords, session tokens, pairing codes, and webhook tokens so that the log does not expose my child or my account.
12. As a parent, I want no parent route to return audit records so that another parent cannot learn about my activity.
13. As a parent, I want my changes to keep their existing responses so that auditing does not change how the website behaves.

## Implementation Decisions

- Record attempts that pass parent authentication on three routes: the geofence save, the monitoring update, and the pairing redemption. Requests rejected earlier are not recorded because no actor is known. These include absent or revoked sessions (`401`), cross-origin writes (`403`), malformed JSON, and any limit applied before authentication.
- Record each attempt in one Nest interceptor applied to these routes. It runs after authentication and observes schema validation, service rejections, and server errors. It writes after the outcome is known, in its own statement, outside the business transaction, so a rejection that rolls back the change still leaves its record. If the record cannot be written, the response is `500`. After a committed change, the change remains and no record describes it. After a rejection, the original status is replaced. This window is accepted for the single-process Demo 1 backend.
- Store records in an append-only `audit_records` table added by the next SQLite migration. The table has no foreign keys, so it accepts unknown or foreign child IDs and keeps records after a profile is deleted. Records are kept indefinitely.
- Each record has these fields:

  | Field | Value |
  | --- | --- |
  | `id` | Random UUID. |
  | `occurredAt` | Backend clock in milliseconds at the end of the attempt. The command prints it as ISO UTC. |
  | `actorParentId` | The signed-in parent's ID, never the email. |
  | `childId` | The child ID from the request path, up to 200 characters. |
  | `action` | `GEOFENCE_SAVE`, `PAIRING_REDEEM`, `MONITORING_ENABLE`, `MONITORING_DISABLE`, or `MONITORING_UPDATE` when the monitoring body is invalid and the requested direction is unknown. |
  | `outcome` | `SUCCEEDED` for a `2xx` response, including an unchanged setting. `REJECTED` for a `4xx` response. `FAILED` for a `5xx` response. |
  | `status` | The HTTP status code returned to the parent. |

- Store no other request or response data. Leave out geofence shape and coordinates, positions, pairing codes, device and Thing IDs, session cookies, passwords, and tokens.
- Add the operator command `npm run demo:audit-log -- [--child <child-id>] [--limit <n>]`, run from `backend/` after a build against the API's `CLMS_DB_PATH`. It prints the newest `n` matching records, 100 by default, oldest first, as JSON Lines. Invalid arguments print the usage and exit with status `1`. The command and the tests share one read function. Document the command in the [parent API handoff](../api/demo-1-parent-api.md).
- Parent routes and responses remain the same.

## Testing Decisions

Test external behavior at the HTTP boundary with Vitest and Supertest. Use the existing E2E setup: isolated SQLite files, two fictitious parents, seeded profiles, issued pairing codes, and session cookies. Read records through the same function as the operator command, as the pairing tests use the pairing code issuance function. Observe red before green for each slice.

1. **Geofence saves.** A successful save, an unchanged save, an invalid body, and another parent's child each produce one record with the expected actor, child, action, outcome, and status. Anonymous and cross-origin saves produce none.
2. **Monitoring updates.** Enable, disable, an unchanged request, enabling without a geofence (`409`), an invalid body, and another parent's child produce the expected actions and outcomes.
3. **Pairing redemptions.** A successful redemption, a wrong code (`400`), a conflicting pairing (`409`), and another parent's child each produce one record. Two concurrent redemptions of one code produce one `SUCCEEDED` record and one `REJECTED` record.
4. **Excluded data and access.** Serialized records contain no submitted coordinates, password, session cookie value, pairing code, device or Thing ID, or webhook token. No parent route returns audit records. Records survive a restart and a SQLite upgrade from the previous schema version.
5. **Operator reads.** The read function filters by child, applies the limit, orders oldest first, and returns ISO times. A smoke run of the compiled API and command checks the output and the usage error.

Run the backend lint, typecheck, unit tests, HTTP E2E tests, and build. Record observed results in the [acceptance checklist](../acceptance/clms-demo-1.md).

## Out of Scope

- Audit records for sign-in, sign-out, registration, profile renames, pairing code issuance, and GPS ingestion.
- A parent or administrator interface for audit records.
- Retention limits, deletion, export, and tamper evidence. These remain part of the SEC1 retention policy follow-up in the [Demo 1 open decisions](clms-demo-1.md#open-decisions-and-verification).
- Recording requests rejected before authentication.

## Further Notes

[SCRUM-26](https://clms-ase.atlassian.net/browse/SCRUM-26) tracks acceptance. The [Demo 1 audit logging row](clms-demo-1.md#open-decisions-and-verification) and the SEC1 traceability row point here once the implementation is verified.
