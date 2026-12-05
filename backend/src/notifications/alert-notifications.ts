import { Injectable, Logger } from '@nestjs/common';
import { SqliteDatabase } from '../database/sqlite-database.js';
import type { GpsPosition } from '../location/gps-position.js';
import { PushSender } from './push-sender.js';
import { WebPushSettings } from './web-push-settings.js';

export type OpenedAlert = {
  alertId: string;
  childId: string;
  position: GpsPosition;
};

type PendingDelivery = {
  alertId: string;
  childId: string;
  childName: string;
  lat: number;
  lon: number;
  reportedAt: number;
  endpoint: string;
  p256dh: string;
  auth: string;
};

@Injectable()
export class AlertNotifications {
  private readonly logger = new Logger(AlertNotifications.name);

  constructor(
    private readonly database: SqliteDatabase,
    private readonly settings: WebPushSettings,
    private readonly sender: PushSender,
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
        `INSERT INTO notification_deliveries (alert_id, endpoint, status)
         SELECT ?, subscription.endpoint, 'PENDING'
         FROM push_subscriptions AS subscription
         JOIN child_profiles AS profile ON profile.parent_id = subscription.parent_id
         WHERE profile.id = ?`,
      )
      .run(alertId, childId);
    if (queued.changes > 0) {
      setImmediate(() => void this.dispatch(alertId));
    }
  }

  private async dispatch(alertId: string): Promise<void> {
    const pending = this.pendingDeliveries(alertId);
    await Promise.all(pending.map((delivery) => this.deliver(delivery)));
  }

  private pendingDeliveries(alertId: string): PendingDelivery[] {
    try {
      return this.database.connection
        .prepare(
          `SELECT delivery.alert_id AS alertId, notification.child_profile_id AS childId,
                  profile.display_name AS childName, notification.lat, notification.lon,
                  notification.reported_at AS reportedAt, delivery.endpoint,
                  subscription.p256dh, subscription.auth
           FROM notification_deliveries AS delivery
           JOIN alert_notifications AS notification ON notification.alert_id = delivery.alert_id
           JOIN child_profiles AS profile ON profile.id = notification.child_profile_id
           JOIN push_subscriptions AS subscription ON subscription.endpoint = delivery.endpoint
           WHERE delivery.alert_id = ? AND delivery.status = 'PENDING'`,
        )
        .all(alertId) as PendingDelivery[];
    } catch {
      this.logger.error('Pending push deliveries could not be read.');
      return [];
    }
  }

  private async deliver(delivery: PendingDelivery): Promise<void> {
    const status = await this.send(delivery);
    const sent = status !== undefined && status >= 200 && status <= 299;
    if (!sent) {
      this.logger.warn(
        `Push delivery for alert ${delivery.alertId} failed with status ${status ?? 'none'}.`,
      );
    }
    this.recordOutcome(delivery, sent ? 'SENT' : 'FAILED');
  }

  private async send(delivery: PendingDelivery): Promise<number | undefined> {
    const { endpoint, p256dh, auth } = delivery;
    try {
      return await this.sender.send({
        target: { endpoint, p256dh, auth },
        payload: JSON.stringify({
          alertId: delivery.alertId,
          childId: delivery.childId,
          childName: delivery.childName,
          lat: delivery.lat,
          lon: delivery.lon,
          updatedAt: new Date(delivery.reportedAt).toISOString(),
        }),
      });
    } catch {
      return undefined;
    }
  }

  private recordOutcome(
    { alertId, endpoint }: PendingDelivery,
    status: 'SENT' | 'FAILED',
  ): void {
    try {
      this.database.connection
        .prepare(
          `UPDATE notification_deliveries SET status = ?, attempted_at = ?
           WHERE alert_id = ? AND endpoint = ? AND status = 'PENDING'`,
        )
        .run(status, Date.now(), alertId, endpoint);
    } catch {
      this.logger.error(
        `The outcome of the push delivery for alert ${alertId} could not be recorded.`,
      );
    }
  }
}
