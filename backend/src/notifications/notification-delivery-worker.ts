import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { DatabaseSync } from 'node:sqlite';
import { SqliteDatabase } from '../database/sqlite-database.js';
import {
  claimLeaseMs,
  retryDelay,
  retryWindowMs,
  runIntervalMs,
} from './delivery-retry.js';
import { PushSender, type PushTarget } from './push-sender.js';
import { WebPushSettings } from './web-push-settings.js';

type DeliveryKey = (
  { alertId: string; warningId: null } | { alertId: null; warningId: string }
) & { endpoint: string };

type DueDelivery = {
  key: DeliveryKey;
  subject: string;
  target: PushTarget;
  topic: string;
  payload: string;
  attempts: number;
};

type DueDeliveryRow = DeliveryKey & {
  p256dh: string;
  auth: string;
  attempts: number;
  childId: string;
  childName: string;
  lat: number | null;
  lon: number | null;
  reportedAt: number | null;
  lastPositionAt: number | null;
};

type SendOutcome = 'SENT' | 'GONE' | 'RETRY' | 'FAILED';

function sendOutcome(status: number | undefined): SendOutcome {
  if (status === undefined || status === 408 || status === 429) {
    return 'RETRY';
  }
  if (status >= 200 && status <= 299) {
    return 'SENT';
  }
  if (status === 404 || status === 410) {
    return 'GONE';
  }
  return status >= 500 ? 'RETRY' : 'FAILED';
}

function isoTime(time: number | null): string | null {
  return time === null ? null : new Date(time).toISOString();
}

function pushMessage(row: DueDeliveryRow) {
  const { childId, childName } = row;
  if (row.alertId !== null) {
    return {
      id: row.alertId,
      subject: `alert ${row.alertId}`,
      payload: {
        kind: 'OUT_OF_AREA',
        alertId: row.alertId,
        childId,
        childName,
        lat: row.lat,
        lon: row.lon,
        updatedAt: isoTime(row.reportedAt),
      },
    };
  }
  return {
    id: row.warningId,
    subject: `warning ${row.warningId}`,
    payload: {
      kind: 'GPS_LOSS',
      warningId: row.warningId,
      childId,
      childName,
      lastUpdatedAt: isoTime(row.lastPositionAt),
      lat: row.lat,
      lon: row.lon,
    },
  };
}

function markPushed(
  connection: DatabaseSync,
  { alertId, warningId }: DeliveryKey,
  now: number,
): void {
  const [table, column, id] =
    alertId === null
      ? ['monitoring_warnings', 'id', warningId]
      : ['alert_notifications', 'alert_id', alertId];
  connection
    .prepare(
      `UPDATE ${table} SET pushed_at = coalesce(pushed_at, ?) WHERE ${column} = ?`,
    )
    .run(now, id);
}

function dueDelivery(row: DueDeliveryRow): DueDelivery {
  const { id, subject, payload } = pushMessage(row);
  const { endpoint, p256dh, auth, attempts } = row;
  const key = (
    row.alertId === null
      ? { alertId: null, warningId: row.warningId, endpoint }
      : { alertId: row.alertId, warningId: null, endpoint }
  ) satisfies DeliveryKey;
  return {
    key,
    subject,
    target: { endpoint, p256dh, auth },
    topic: id.replaceAll('-', ''),
    payload: JSON.stringify(payload),
    attempts,
  };
}

@Injectable()
export class NotificationDeliveryWorker
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(NotificationDeliveryWorker.name);
  private readonly inProgress = new Set<Promise<void>>();
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly database: SqliteDatabase,
    private readonly settings: WebPushSettings,
    private readonly sender: PushSender,
  ) {}

  onModuleInit(): void {
    if (this.settings.keys) {
      this.timer = setInterval(() => this.run(), runIntervalMs);
      this.run();
    }
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    await Promise.allSettled(this.inProgress);
  }

  wake(): void {
    if (this.timer) {
      this.run();
    }
  }

  private run(): void {
    this.expireStale();
    for (const delivery of this.dueDeliveries()) {
      if (this.claim(delivery.key)) {
        const sending = this.deliver(delivery).finally(() =>
          this.inProgress.delete(sending),
        );
        this.inProgress.add(sending);
      }
    }
  }

  private expireStale(): void {
    try {
      this.database.connection
        .prepare(
          `UPDATE notification_deliveries SET status = 'EXPIRED', claimed_until = NULL
           WHERE status = 'PENDING' AND (
             (alert_id IS NOT NULL AND (
               NOT EXISTS (
                 SELECT 1 FROM child_open_geofence_alerts AS alert
                 WHERE alert.id = notification_deliveries.alert_id
               ) OR EXISTS (
                 SELECT 1 FROM alert_notifications AS notification
                 WHERE notification.alert_id = notification_deliveries.alert_id
                   AND notification.created_at <= $expiredBefore
               )
             )) OR
             (warning_id IS NOT NULL AND EXISTS (
               SELECT 1 FROM monitoring_warnings AS warning
               WHERE warning.id = notification_deliveries.warning_id
                 AND (warning.resolved_at IS NOT NULL OR warning.opened_at <= $expiredBefore)
             ))
           )`,
        )
        .run({ expiredBefore: Date.now() - retryWindowMs });
    } catch {
      this.logger.error('Stale push deliveries could not be expired.');
    }
  }

  private dueDeliveries(): DueDelivery[] {
    try {
      const rows = this.database.connection
        .prepare(
          `SELECT delivery.alert_id AS alertId, delivery.warning_id AS warningId,
                  delivery.endpoint, subscription.p256dh, subscription.auth, delivery.attempts,
                  coalesce(notification.child_profile_id, warning.child_profile_id) AS childId,
                  profile.display_name AS childName,
                  coalesce(notification.lat, warning.last_lat) AS lat,
                  coalesce(notification.lon, warning.last_lon) AS lon,
                  notification.reported_at AS reportedAt, warning.last_position_at AS lastPositionAt
           FROM notification_deliveries AS delivery
           LEFT JOIN alert_notifications AS notification ON notification.alert_id = delivery.alert_id
           LEFT JOIN monitoring_warnings AS warning ON warning.id = delivery.warning_id
           JOIN child_profiles AS profile
             ON profile.id = coalesce(notification.child_profile_id, warning.child_profile_id)
           JOIN push_subscriptions AS subscription ON subscription.endpoint = delivery.endpoint
           WHERE delivery.status = 'PENDING' AND delivery.next_attempt_at <= $now
             AND (delivery.claimed_until IS NULL OR delivery.claimed_until <= $now)
           ORDER BY delivery.next_attempt_at`,
        )
        .all({ now: Date.now() }) as DueDeliveryRow[];
      return rows.map(dueDelivery);
    } catch {
      this.logger.error('Pending push deliveries could not be read.');
      return [];
    }
  }

  private claim(key: DeliveryKey): boolean {
    try {
      return this.database.transaction(() => {
        const now = Date.now();
        const claimed = this.database.connection
          .prepare(
            `UPDATE notification_deliveries SET claimed_until = $claimedUntil
             WHERE alert_id IS $alertId AND warning_id IS $warningId AND endpoint = $endpoint
               AND status = 'PENDING' AND next_attempt_at <= $now
               AND (claimed_until IS NULL OR claimed_until <= $now)
               AND NOT EXISTS (
                 SELECT 1 FROM monitoring_warnings AS warning
                 WHERE warning.id = notification_deliveries.warning_id
                   AND warning.resolved_at IS NOT NULL
               )`,
          )
          .run({ ...key, now, claimedUntil: now + claimLeaseMs });
        return claimed.changes === 1;
      });
    } catch {
      this.logger.error('A pending push delivery could not be claimed.');
      return false;
    }
  }

  private async deliver(delivery: DueDelivery): Promise<void> {
    const status = await this.send(delivery);
    const outcome = sendOutcome(status);
    const attempts = delivery.attempts + 1;
    if (outcome !== 'SENT') {
      this.logger.warn(
        `Push delivery for ${delivery.subject} failed with status ${status ?? 'none'}.`,
      );
    }
    switch (outcome) {
      case 'GONE':
        this.removeGoneSubscription(delivery);
        return;
      case 'RETRY':
        this.record(delivery, {
          status: 'PENDING',
          attempts,
          nextAttemptAt: Date.now() + retryDelay(attempts),
        });
        return;
      default:
        this.record(delivery, { status: outcome, attempts });
    }
  }

  private async send(delivery: DueDelivery): Promise<number | undefined> {
    try {
      return await this.sender.send({
        target: delivery.target,
        topic: delivery.topic,
        payload: delivery.payload,
      });
    } catch {
      return undefined;
    }
  }

  private removeGoneSubscription({ key, subject, target }: DueDelivery): void {
    try {
      const { connection } = this.database;
      connection
        .prepare(
          `DELETE FROM push_subscriptions
           WHERE endpoint = $endpoint AND p256dh = $p256dh AND auth = $auth`,
        )
        .run(target);
      connection
        .prepare(
          `UPDATE notification_deliveries SET claimed_until = NULL
           WHERE alert_id IS $alertId AND warning_id IS $warningId AND endpoint = $endpoint`,
        )
        .run(key);
    } catch {
      this.logger.error(
        `The gone push subscription for ${subject} could not be removed.`,
      );
    }
  }

  private record(
    { key, subject }: DueDelivery,
    outcome: {
      status: 'PENDING' | 'SENT' | 'FAILED';
      attempts: number;
      nextAttemptAt?: number;
    },
  ): void {
    try {
      this.database.transaction(() => {
        const { connection } = this.database;
        const now = Date.now();
        connection
          .prepare(
            `UPDATE notification_deliveries
             SET status = $status, attempts = $attempts, attempted_at = $now, claimed_until = NULL,
                 next_attempt_at = coalesce($nextAttemptAt, next_attempt_at)
             WHERE alert_id IS $alertId AND warning_id IS $warningId AND endpoint = $endpoint
               AND (status = 'PENDING' OR ($status = 'SENT' AND status = 'EXPIRED'))`,
          )
          .run({ nextAttemptAt: null, ...outcome, ...key, now });
        if (outcome.status === 'SENT') {
          markPushed(connection, key, now);
        }
      });
    } catch {
      this.logger.error(
        `The outcome of the push delivery for ${subject} could not be recorded.`,
      );
    }
  }
}
