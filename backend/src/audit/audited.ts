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
  appendAuditRecord,
} from './audit-records.js';

type AuditActionResolver = (body: unknown) => AuditAction;

const auditActionKey = Symbol('clms.auditAction');

@Injectable()
class AuditRecorder implements NestInterceptor {
  constructor(
    private readonly database: SqliteDatabase,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const resolveAction = this.reflector.get<AuditActionResolver | undefined>(
      auditActionKey,
      context.getHandler(),
    );
    const http = context.switchToHttp();
    const request = http.getRequest<Request & { user?: { id?: unknown } }>();
    const actorParentId = request.user?.id;
    if (!resolveAction || typeof actorParentId !== 'string') {
      return next.handle();
    }
    const attempt: AuditAttempt = {
      actorParentId,
      childId: String(request.params.id ?? ''),
      action: resolveAction(request.body),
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
        appendAuditRecord(
          this.database,
          attempt,
          http.getResponse<Response>().statusCode,
        );
      }),
    );
  }
}

export function Audited(action: AuditAction | AuditActionResolver) {
  return applyDecorators(
    SetMetadata(
      auditActionKey,
      typeof action === 'function' ? action : () => action,
    ),
    UseInterceptors(AuditRecorder),
  );
}
