import { Injectable, Logger } from '@nestjs/common';
import { SqliteDatabase } from '../database/sqlite-database.js';
import { attemptPush, isSentStatus, PushSender } from './push-sender.js';
import { WebPushSettings } from './web-push-settings.js';

type PendingDelivery = {
  warningId: string;
  childId: string;
  childName: string;
  lastPositionAt: number | null;
  endpoint: string;
  p256dh: string;
  auth: string;
};

@Injectable()
export class WarningNotifications {
  private readonly logger = new Logger(WarningNotifications.name);

  constructor(
    private readonly database: SqliteDatabase,
    private readonly settings: WebPushSettings,
    private readonly sender: PushSender,
  ) {}

  record(warningId: string, childId: string): boolean {
    const { connection } = this.database;
    if (!connection.isTransaction) {
      throw new Error('Warning deliveries must be recorded with the warning.');
    }
    if (!this.settings.keys) {
      return false;
    }
    const queued = connection
      .prepare(
        `INSERT INTO notification_deliveries (warning_id, endpoint, status, attempts, next_attempt_at)
         SELECT ?, subscription.endpoint, 'PENDING', 0, ?
         FROM push_subscriptions AS subscription
         JOIN child_profiles AS profile ON profile.parent_id = subscription.parent_id
         WHERE profile.id = ?`,
      )
      .run(warningId, Date.now(), childId);
    return queued.changes > 0;
  }

  async dispatch(warningId: string): Promise<void> {
    await Promise.all(
      this.pendingDeliveries(warningId).map((delivery) =>
        this.deliver(delivery),
      ),
    );
  }

  private pendingDeliveries(warningId: string): PendingDelivery[] {
    try {
      return this.database.connection
        .prepare(
          `SELECT delivery.warning_id AS warningId, warning.child_profile_id AS childId,
                  profile.display_name AS childName, warning.last_position_at AS lastPositionAt,
                  delivery.endpoint, subscription.p256dh, subscription.auth
           FROM notification_deliveries AS delivery
           JOIN monitoring_warnings AS warning ON warning.id = delivery.warning_id
           JOIN child_profiles AS profile ON profile.id = warning.child_profile_id
           JOIN push_subscriptions AS subscription ON subscription.endpoint = delivery.endpoint
           WHERE delivery.warning_id = ? AND delivery.status = 'PENDING'
             AND warning.resolved_at IS NULL`,
        )
        .all(warningId) as PendingDelivery[];
    } catch {
      this.logger.error('Pending warning deliveries could not be read.');
      return [];
    }
  }

  private async deliver(delivery: PendingDelivery): Promise<void> {
    const { endpoint, p256dh, auth } = delivery;
    const status = await attemptPush(this.sender, {
      target: { endpoint, p256dh, auth },
      payload: JSON.stringify({
        kind: 'GPS_LOSS',
        warningId: delivery.warningId,
        childId: delivery.childId,
        childName: delivery.childName,
        lastUpdatedAt:
          delivery.lastPositionAt === null
            ? null
            : new Date(delivery.lastPositionAt).toISOString(),
      }),
    });
    const sent = isSentStatus(status);
    if (!sent) {
      this.logger.warn(
        `Push delivery for warning ${delivery.warningId} failed with status ${status ?? 'none'}.`,
      );
    }
    try {
      this.database.connection
        .prepare(
          `UPDATE notification_deliveries SET status = ?, attempted_at = ?
           WHERE warning_id = ? AND endpoint = ? AND status = 'PENDING'`,
        )
        .run(
          sent ? 'SENT' : 'FAILED',
          Date.now(),
          delivery.warningId,
          endpoint,
        );
    } catch {
      this.logger.error(
        `The outcome of the push delivery for warning ${delivery.warningId} could not be recorded.`,
      );
    }
  }
}
