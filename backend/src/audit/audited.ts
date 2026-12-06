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
import {
  type AuditAction,
  type AuditAttempt,
  type AuditReadAction,
  appendAuditRecord,
} from './audit-records.js';

type AuditActionResolver = (body: unknown) => AuditAction;
type AuditPolicy = {
  resolveAction: AuditActionResolver;
  recordSuccess: boolean;
};

const auditActionKey = Symbol('clms.auditAction');

@Injectable()
class AuditRecorder implements NestInterceptor {
  constructor(
    private readonly database: SqliteDatabase,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const policy = this.reflector.get<AuditPolicy | undefined>(
      auditActionKey,
      context.getHandler(),
    );
    const http = context.switchToHttp();
    const request = http.getRequest<Request & { user?: { id?: unknown } }>();
    const actorParentId = request.user?.id;
    if (!policy || typeof actorParentId !== 'string') {
      return next.handle();
    }
    const attempt: AuditAttempt = {
      actorParentId,
      childId: String(request.params.id ?? ''),
      action: policy.resolveAction(request.body),
    };
    return next.handle().pipe(
      catchError((error: unknown) => {
        appendAuditRecord(
          this.database,
          attempt,
          error instanceof HttpException
            ? error.getStatus()
            : HttpStatus.INTERNAL_SERVER_ERROR,
        );
        return throwError(() => error);
      }),
      tap(() => {
        if (!policy.recordSuccess) {
          return;
        }
        appendAuditRecord(
          this.database,
          attempt,
          http.getResponse<Response>().statusCode,
        );
      }),
    );
  }
}

function applyAuditPolicy(policy: AuditPolicy) {
  return applyDecorators(
    SetMetadata(auditActionKey, policy),
    UseInterceptors(AuditRecorder),
  );
}

export function Audited(action: AuditAction | AuditActionResolver) {
  return applyAuditPolicy({
    resolveAction: typeof action === 'function' ? action : () => action,
    recordSuccess: true,
  });
}

export function AuditedRead(action: AuditReadAction) {
  return applyAuditPolicy({
    resolveAction: () => action,
    recordSuccess: false,
  });
}
