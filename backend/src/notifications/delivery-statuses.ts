import { Injectable } from '@nestjs/common';
import { SqliteDatabase } from '../database/sqlite-database.js';

type Progress = 'WAITING' | 'SENT' | 'FAILED';

export type DeliveryStatus = { push: Progress; email: Progress | null };

const emailProgress: Record<string, Progress> = {
  PENDING: 'WAITING',
  SENT: 'SENT',
  FAILED: 'FAILED',
  EXPIRED: 'FAILED',
};

type Subject = { alertId: string } | { warningId: string };

@Injectable()
export class DeliveryStatuses {
  constructor(private readonly database: SqliteDatabase) {}

  of(subject: Subject): DeliveryStatus {
    const [column, id] =
      'alertId' in subject
        ? ['alert_id', subject.alertId]
        : ['warning_id', subject.warningId];
    const row = this.database.connection
      .prepare(
        `SELECT coalesce(max(status = 'SENT'), 0) AS sent,
                coalesce(max(status = 'PENDING'), 0) AS pending,
                (SELECT status FROM fallback_emails WHERE ${column} = $id) AS email
         FROM notification_deliveries WHERE ${column} = $id`,
      )
      .get({ id }) as { sent: number; pending: number; email: string | null };
    const push = row.sent ? 'SENT' : row.pending ? 'WAITING' : 'FAILED';
    return {
      push,
      email: row.email === null ? null : emailProgress[row.email],
    };
  }
}
