import { Injectable } from '@nestjs/common';
import { SqliteDatabase } from '../database/sqlite-database.js';

type Progress = 'WAITING' | 'SENT' | 'FAILED';

export type DeliveryStatus = { push: Progress; email: Progress | null };

type EmailState = 'PENDING' | 'SENT' | 'FAILED' | 'EXPIRED';

const emailProgress: Record<EmailState, Progress> = {
  PENDING: 'WAITING',
  SENT: 'SENT',
  FAILED: 'FAILED',
  EXPIRED: 'FAILED',
};

type Notified = { alertId: string } | { warningId: string };

@Injectable()
export class DeliveryStatuses {
  constructor(private readonly database: SqliteDatabase) {}

  of(notified: Notified): DeliveryStatus {
    const [column, pushed, id] =
      'alertId' in notified
        ? [
            'alert_id',
            'SELECT pushed_at FROM alert_notifications WHERE alert_id = $id',
            notified.alertId,
          ]
        : [
            'warning_id',
            'SELECT pushed_at FROM monitoring_warnings WHERE id = $id',
            notified.warningId,
          ];
    const row = this.database.connection
      .prepare(
        `SELECT (${pushed}) IS NOT NULL AS sent,
                EXISTS (
                  SELECT 1 FROM notification_deliveries WHERE ${column} = $id AND status = 'PENDING'
                ) AS pending,
                (SELECT status FROM fallback_emails WHERE ${column} = $id) AS email`,
      )
      .get({ id }) as {
      sent: number;
      pending: number;
      email: EmailState | null;
    };
    const push = row.sent ? 'SENT' : row.pending ? 'WAITING' : 'FAILED';
    return {
      push,
      email: row.email === null ? null : emailProgress[row.email],
    };
  }
}
