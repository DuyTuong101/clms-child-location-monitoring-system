import { Injectable } from '@nestjs/common';
import { SqliteDatabase } from '../database/sqlite-database.js';
import { NotificationDeliveryWorker } from './notification-delivery-worker.js';
import { WebPushSettings } from './web-push-settings.js';

@Injectable()
export class WarningNotifications {
  constructor(
    private readonly database: SqliteDatabase,
    private readonly settings: WebPushSettings,
    private readonly worker: NotificationDeliveryWorker,
  ) {}

  record(warningId: string, childId: string): void {
    const { connection } = this.database;
    if (!connection.isTransaction) {
      throw new Error('Warning deliveries must be recorded with the warning.');
    }
    if (!this.settings.keys) {
      return;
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
    if (queued.changes > 0) {
      setImmediate(() => this.worker.wake());
    }
  }
}
