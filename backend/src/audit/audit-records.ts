import { randomUUID } from 'node:crypto';
import {
  applyDecorators,
  type CallHandler,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  type NestInterceptor,
  SetMetadata,
  UseInterceptors,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { catchError, type Observable, tap, throwError } from 'rxjs';
import { SqliteDatabase } from '../database/sqlite-database.js';

export type AuditAction =
  | 'GEOFENCE_SAVE'
  | 'PAIRING_REDEEM'
  | 'MONITORING_ENABLE'
  | 'MONITORING_DISABLE'
  | 'MONITORING_UPDATE';
type AuditOutcome = 'SUCCEEDED' | 'REJECTED' | 'FAILED';

export type AuditRecord = {
  id: string;
  occurredAt: string;
  actorParentId: string;
  childId: string;
  action: AuditAction;
  outcome: AuditOutcome;
  status: number;
};

type AuditRecordRow = Omit<AuditRecord, 'occurredAt'> & { occurredAt: number };
type ActionOf = (body: unknown) => AuditAction;

export const defaultAuditRecordLimit = 100;
const maxChildIdLength = 200;
const AUDIT_ACTION = Symbol('clms.auditAction');

function outcomeOf(status: number): AuditOutcome {
  if (status >= 500) {
    return 'FAILED';
  }
  return status >= 400 ? 'REJECTED' : 'SUCCEEDED';
}

export function readAuditRecords(
  database: SqliteDatabase,
  filter: { childId?: string; limit?: number } = {},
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

@Injectable()
export class AuditRecorder implements NestInterceptor {
  constructor(
    private readonly database: SqliteDatabase,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const actionOf = this.reflector.get<ActionOf | undefined>(
      AUDIT_ACTION,
      context.getHandler(),
    );
    const http = context.switchToHttp();
    const request = http.getRequest<Request & { user?: { id?: unknown } }>();
    const actorParentId = request.user?.id;
    if (!actionOf || typeof actorParentId !== 'string') {
      return next.handle();
    }
    const attempt = {
      actorParentId,
      childId: String(request.params.id ?? '').slice(0, maxChildIdLength),
      action: actionOf(request.body),
    };
    return next.handle().pipe(
      tap(() => {
        this.record(attempt, http.getResponse<Response>().statusCode);
      }),
      catchError((error: unknown) => {
        this.record(
          attempt,
          error instanceof HttpException
            ? error.getStatus()
            : HttpStatus.INTERNAL_SERVER_ERROR,
        );
        return throwError(() => error);
      }),
    );
  }

  private record(
    attempt: Pick<AuditRecord, 'actorParentId' | 'childId' | 'action'>,
    status: number,
  ): void {
    this.database.connection
      .prepare(
        `INSERT INTO audit_records (id, occurred_at, actor_parent_id, child_id, action, outcome, status)
         VALUES ($id, $occurredAt, $actorParentId, $childId, $action, $outcome, $status)`,
      )
      .run({
        id: randomUUID(),
        occurredAt: Date.now(),
        ...attempt,
        outcome: outcomeOf(status),
        status,
      });
  }
}

export function Audited(action: AuditAction | ActionOf) {
  return applyDecorators(
    SetMetadata(
      AUDIT_ACTION,
      typeof action === 'function' ? action : () => action,
    ),
    UseInterceptors(AuditRecorder),
  );
}
