# SCRUM-36 database backup and restore

**Status** `implemented`

## Problem Statement

All Demo 1 state lives in one SQLite file on the demo laptop: parents, **child profiles**, **pairings**, **geofences**, **monitoring**, open **out-of-area alerts**, pending **notification deliveries**, and **audit records**. The API and the separate watchdog ([ADR 0003](../adr/0003-run-the-gps-watchdog-as-a-separate-process.md)) both keep it open in write-ahead logging (WAL) mode. If the file is lost or damaged, CLMS has nothing to recover from. Copying the file while the processes run can produce an inconsistent copy, because recent commits may still sit in the `-wal` file.

Answer 4.1 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) names storage failure as a hazard and asks for regular backups and tested restoration. Answer 5.2 asks for backups kept in a separate location. Control C3 in Answer 14 repeats "regular database backups with tested recovery procedures". Answer 15.3 leaves replication and high availability to the production architecture.

## Solution

An operator runs one command to write a consistent backup of the running database without stopping the API or the watchdog. After data loss, the operator stops both processes, runs a second command to restore a chosen backup, and starts them again. The restored database brings back every parent, **child profile**, **pairing**, **geofence**, **monitoring** setting, open **out-of-area alert**, and pending **notification delivery** recorded at backup time. Every parent signs in again.

Restore refuses to run while any process still has the database open. It also refuses a backup it cannot trust. It never deletes the database it replaces; it keeps it beside the restored one.

## User Stories

1. As an operator, I want to back up the database while the API and watchdog keep running so that monitoring is never interrupted for a backup.
2. As an operator, I want the backup to be one consistent snapshot so that it never holds half of a transaction, such as an alert without its notification deliveries.
3. As an operator, I want the backup to include commits that still sit in the WAL file so that the newest changes are not silently missing.
4. As an operator, I want backups written to a default timestamped file so that I can run the command without choosing a name.
5. As an operator, I want to write a backup straight to another drive so that a disk failure on the laptop does not take the backup with it.
6. As an operator, I want the backup command to refuse to overwrite an existing file so that an older backup is never destroyed by mistake.
7. As an operator, I want the backup command to refuse when there is no database so that it never creates and saves an empty one.
8. As an operator, I want a backup interrupted by a crash or power loss to leave no file under the final name so that every file under that name is complete.
9. As an operator, I want the backup command to print where it wrote the file so that I know what to copy off the machine.
10. As an operator, I want to restore a backup after data loss so that parents get their children's settings back.
11. As an operator, I want restore to work when the database file is gone entirely so that total loss is recoverable.
12. As an operator, I want restore to refuse while the API, the watchdog, or any other command has the database open so that a running process never writes to a file being replaced.
13. As an operator, I want the refusal to tell me to stop the API and the watchdog so that I know what to do next.
14. As an operator, I want restore to check the backup's integrity first so that a damaged backup never replaces a working database.
15. As an operator, I want restore to refuse a file that is not a CLMS database so that a wrong file cannot replace the real one.
16. As an operator, I want restore to refuse a backup from a newer CLMS version so that this backend never starts on a schema it does not understand.
17. As an operator, I want restore to accept a backup from an older CLMS version so that the next start upgrades it like any other database.
18. As an operator, I want the replaced database kept beside the restored one so that a mistaken restore can be undone.
19. As an operator, I want the old WAL and shared-memory files moved away with the replaced database so that they are never applied to the restored file.
20. As an operator, I want a failed restore to leave the current database untouched so that trying a bad backup costs nothing.
21. As an operator, I want restore to print which backup it restored and where the replaced database went so that I can record the recovery.
22. As a parent, I want my **child profiles**, **pairings**, **geofences**, and **monitoring** settings back after a restore so that I do not have to set them up again.
23. As a parent, I want open **out-of-area alerts** back after a restore so that a child who was outside is not reported as fine.
24. As a parent, I want pending **notification deliveries** back after a restore so that an alert recorded before the failure can still reach me.
25. As a parent, I want sessions revoked after the backup to stay revoked so that signing out still protects my account after a restore.
26. As a parent, I want to sign in with my existing password after a restore so that recovery needs nothing from me except signing in.
27. As a parent, I want **monitoring** to resume from fresh positions after a restore so that an old position is never treated as current.
28. As a member of the CLMS team, I want a rehearsed backup and restore recorded in the acceptance checklist so that the recovery procedure is tested, not only written.
29. As the author of the SCRUM-40 safety argument, I want the spec and acceptance record to state what a restore recovers and what it loses so that the argument can cite them.

## Implementation Decisions

### Backup

- Write the backup with SQLite `VACUUM INTO`. It reads one snapshot in a single read transaction, includes committed WAL content, and does not block the API's or the watchdog's writers. The output is one standalone file in rollback-journal mode, with no `-wal` or `-shm` file, and keeps the schema version (`user_version`).
- `VACUUM INTO` neither syncs its output nor writes it atomically. The command writes to a temporary file beside the target, syncs it to disk, and renames it to the final name. A failure removes the temporary file.
- Open the live database with a plain connection that never runs migrations, using the same busy timeout as the backend.
- The default target is `.data/backups/clms-<UTC timestamp>.sqlite` relative to `backend/`, for example `clms-20261206T143000Z.sqlite`. `.data/` is already ignored by Git. `--out <path>` writes anywhere else, such as a USB drive. Missing directories are created.
- Refuse, without writing, when the target already exists or when no database exists at `CLMS_DB_PATH`.
- Backups are taken by hand, before each rehearsal and demo and after significant setup. Per Answer 5.2, the operator copies each backup off the demo laptop.

### Restore

Restore runs these steps in order. Any refusal before the last two steps leaves the current database untouched.

1. Copy the backup to a staging file beside the target database, so that the final rename stays on one file system.
2. Open the staging file and reject it unless:
   - it is a SQLite database;
   - `PRAGMA integrity_check` returns `ok`;
   - its schema version is at least 1 and at most the backend's current schema version.

   A backup with an older schema version is accepted, and the next backend start upgrades it.
3. Delete every parent session in the staging file (see [Sessions](#sessions)).
4. If a database exists at `CLMS_DB_PATH`, check that no other process is using it:
   - Open it with `locking_mode = EXCLUSIVE`, `BEGIN EXCLUSIVE`, and no busy timeout.
   - Any other open connection makes this fail as busy or locked: the API, the watchdog, or another CLMS command, in this or another process. Restore then refuses and asks the operator to stop the API and the watchdog.
   - A current file that SQLite reports as damaged or not a database is replaced, because no process can be using it.
   - Any other failure to open the current file is refused.
   - The lock is released before the swap. The short window between the check and the swap is accepted for a manual operator command.
   - The check runs SQLite's normal recovery, so a `-wal` left by a crashed backend is folded into the database file first. Committed changes are kept in the replaced database.
5. Move the current database and any `-wal` and `-shm` files to `<database>.replaced-<UTC timestamp>`, `<database>.replaced-<UTC timestamp>-wal`, and `<database>.replaced-<UTC timestamp>-shm`. Nothing is deleted.
6. Rename the staging file to `CLMS_DB_PATH`. If a move or this rename fails, restore moves the files already moved back to their original names.

The required procedure is: stop the API and the watchdog, run restore, then start both again. The backend start migrates the restored file and returns it to WAL mode.

### Sessions

- Restore deletes every parent session, including sessions waiting for a **second factor**. A session revoked after the backup would otherwise become valid again until it expires. Every parent signs in again with their current password and, if **two-step verification** is on, a **second factor**.
- **Recovery codes** used after the backup become usable again, and **pairing codes** consumed after the backup become unconsumed until they expire. These are accepted Demo 1 risks.

### Backup contents and protection

- A backup holds everything the database holds: password hashes, child positions, encrypted authenticator secrets, and **audit records**. Treat it as sensitive as the database itself.
- Authenticator secrets stay encrypted with `CLMS_MFA_ENCRYPTION_KEY`. Restoring **two-step verification** needs the same key, kept separately from the backups.
- Demo 1 does not encrypt backup files.

### After a restore

- The restore brings back everything recorded at backup time and loses every change made after it. That includes newer **audit records**, alerts, warnings, and positions.
- A restore can bring back **audit records** that [SCRUM-38](scrum-38-audit-retention.md) pruned after the backup was taken, including records older than its 90-day retention. After each restore, run `npm run demo:audit-prune` so the restored database meets the retention policy again. Backups kept longer than 90 days hold expired records until they are deleted.
- Stored latest positions are older than the GPS freshness window, so with **monitoring** on the **geofence result** is `UNKNOWN` until a fresh report arrives. The watchdog opens a **monitoring interruption warning** as usual. This matches Answer 7.5: monitoring resumes only from current settings and a fresh position.
- An **out-of-area alert** open at backup time stays open in the database. The website shows it only while the result is `OUTSIDE`, so it reappears, with the same alert, when the next report is still outside. An inside report closes it as usual.
- Pending **notification deliveries** resume under the [SCRUM-24 retry rules](scrum-24-notification-retry.md#delivery-states). A delivery whose retry window has ended becomes an **expired delivery**.

### Commands

Run both commands from `backend/` after `npm run build`, with the same `CLMS_DB_PATH` as the API and watchdog.

- `npm run demo:backup-database -- [--out <path>]` prints the backup path and exits `0`.
- `npm run demo:restore-database -- --from <path>` prints the restored backup and the location of the replaced database, if there was one, and exits `0`.

Invalid arguments print the usage and exit `1`. Refusals print the reason and exit `1`. The commands and the tests share one backup function and one restore function. Document both in the backend README.

## Testing Decisions

Test external behavior at the HTTP boundary with Vitest and Supertest, using the existing E2E setup: an isolated SQLite file per test, fictitious parents, seeded profiles, issued pairing codes, the Arduino webhook, and session cookies. Call the shared backup and restore functions directly, as the SCRUM-29 test calls the load function. Observe red before green for each slice.

1. **Backup of a running database.** Build state over HTTP:
   - a parent with a paired child profile;
   - a **geofence** with **monitoring** on;
   - an outside report that opens an **out-of-area alert** with a pending delivery.

   With the app still open, back up and then accept another GPS report. The backup passes an integrity check and holds the alert and the delivery. The command refuses an existing target and a missing database and writes nothing.
2. **Restore after data loss.** Close the app, delete the database and its `-wal` and `-shm` files, restore, and start the app again. Over HTTP, the parent signs in and reads the profile, pairing, geofence, monitoring setting, and open alert. The delivery is still pending in the database. The old session cookie gets `401`.
3. **Restore guards.** While the app is open, restore refuses and the database is unchanged. Restore refuses a file that is not SQLite, a damaged backup, a database with schema version 0, a backup from a newer schema, and a missing backup; the current database is unchanged each time. It also refuses when the current database path cannot be opened. With an existing database, restore moves it to the `.replaced-` name and leaves no staging file. A current file that is not a database is replaced. After a simulated crash, the replaced database and its `-shm` file keep the backend's last committed report.
4. **Commands.** A smoke run of the compiled commands against a built backend checks the printed paths and the usage errors.

Run the backend lint, typecheck, unit tests, HTTP E2E tests, and build. Rehearse a backup and restore with the compiled API and watchdog running on a rehearsal database, with no real parent data, and record the result in the [acceptance checklist](../acceptance/clms-demo-1.md).

## Out of Scope

- Scheduled or automatic backups, backup rotation, and off-site storage.
- Encrypting backup files.
- Point-in-time recovery, continuous WAL archiving, replication, and failover (Answer 15.3 keeps these in the production architecture).
- Restoring while the API or the watchdog runs.
- Any parent-facing or website change.

## Further Notes

- The Demo 1 traceability in the [Demo 1 spec](clms-demo-1.md) records SCRUM-36 in its own recovery row.
- SCRUM-40 cites this spec and the acceptance record for the recovery part of Answers 5 and 7.
