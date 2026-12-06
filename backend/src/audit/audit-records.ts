import { randomUUID } from 'node:crypto';
import type { SqliteDatabase } from '../database/sqlite-database.js';

export type AuditAction =
  | 'GEOFENCE_SAVE'
  | 'PAIRING_REDEEM'
  | 'PAIRING_UNPAIR'
  | 'MONITORING_ENABLE'
  | 'MONITORING_DISABLE'
  | 'MONITORING_UPDATE';
export type AuditOutcome = 'SUCCEEDED' | 'REJECTED' | 'FAILED';

export type AuditRecord = {
  id: string;
  occurredAt: string;
  actorParentId: string;
  childId: string;
  action: AuditAction;
  outcome: AuditOutcome;
  status: number;
};

export type AuditAttempt = Pick<
  AuditRecord,
  'actorParentId' | 'childId' | 'action'
>;
export type AuditRecordFilter = { childId?: string; limit?: number };

type AuditRecordRow = Omit<AuditRecord, 'occurredAt'> & { occurredAt: number };

export const defaultAuditRecordLimit = 100;
export const maxAuditChildIdLength = 200;

function outcomeOf(status: number): AuditOutcome {
  if (status >= 500) {
    return 'FAILED';
  }
  return status >= 400 ? 'REJECTED' : 'SUCCEEDED';
}

export function appendAuditRecord(
  database: SqliteDatabase,
  attempt: AuditAttempt,
  status: number,
): void {
  database.connection
    .prepare(
      `INSERT INTO audit_records (id, occurred_at, actor_parent_id, child_id, action, outcome, status)
       VALUES ($id, $occurredAt, $actorParentId, $childId, $action, $outcome, $status)`,
    )
    .run({
      id: randomUUID(),
      occurredAt: Date.now(),
      ...attempt,
      childId: attempt.childId.slice(0, maxAuditChildIdLength),
      outcome: outcomeOf(status),
      status,
    });
}

export function readAuditRecords(
  database: SqliteDatabase,
  filter: AuditRecordFilter = {},
): AuditRecord[] {
  const rows = database.connection
    .prepare(
      `SELECT id, occurredAt, actorParentId, childId, action, outcome, status FROM (
         SELECT rowid AS position, id, occurred_at AS occurredAt,
                actor_parent_id AS actorParentId, child_id AS childId,
                action, outcome, status
         FROM audit_records
         WHERE $childId IS NULL OR child_id = $childId
         ORDER BY occurred_at DESC, rowid DESC
         LIMIT $limit
       ) ORDER BY occurredAt, position`,
    )
    .all({
      childId: filter.childId ?? null,
      limit: filter.limit ?? defaultAuditRecordLimit,
    }) as AuditRecordRow[];
  return rows.map((row) => ({
    ...row,
    occurredAt: new Date(row.occurredAt).toISOString(),
  }));
}
