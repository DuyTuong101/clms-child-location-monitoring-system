import { Injectable } from '@nestjs/common';
import { SqliteDatabase } from '../database/sqlite-database.js';
import type { GpsPosition } from '../location/gps-position.js';
import { NotificationDeliveryWorker } from './notification-delivery-worker.js';
import { WebPushSettings } from './web-push-settings.js';

export type OpenedAlert = {
  alertId: string;
  childId: string;
  position: GpsPosition;
};

@Injectable()
export class AlertNotifications {
  constructor(
    private readonly database: SqliteDatabase,
    private readonly settings: WebPushSettings,
    private readonly worker: NotificationDeliveryWorker,
  ) {}

  record({ alertId, childId, position }: OpenedAlert): void {
    const { connection } = this.database;
    if (!connection.isTransaction) {
      throw new Error('Alert notifications must be recorded with the alert.');
    }
    connection
      .prepare(
        `INSERT INTO alert_notifications (alert_id, child_profile_id, lat, lon, reported_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        alertId,
        childId,
        position.lat,
        position.lon,
        position.updatedAt,
        Date.now(),
      );
    if (!this.settings.keys) {
      return;
    }
    const queued = connection
      .prepare(
        `INSERT INTO notification_deliveries (alert_id, endpoint, status, attempts, next_attempt_at)
         SELECT ?, subscription.endpoint, 'PENDING', 0, ?
         FROM push_subscriptions AS subscription
         JOIN child_profiles AS profile ON profile.parent_id = subscription.parent_id
         WHERE profile.id = ?`,
      )
      .run(alertId, Date.now(), childId);
    if (queued.changes > 0) {
      setImmediate(() => this.worker.wake());
    }
  }
}
