import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { SqliteDatabase } from '../database/sqlite-database.js';
import { PushSender, type PushTarget } from './push-sender.js';
import { WebPushSettings } from './web-push-settings.js';

type DueDelivery = {
  alertId: string;
  childId: string;
  childName: string;
  lat: number;
  lon: number;
  reportedAt: number;
  target: PushTarget;
  attempts: number;
};

type DueDeliveryRow = Omit<DueDelivery, 'target'> & PushTarget;

type SendOutcome = 'SENT' | 'GONE' | 'RETRY' | 'FAILED';

const runIntervalMs = 1000;
const firstRetryDelayMs = 5000;
const maxRetryDelayMs = 300_000;
const retryWindowMs = 3_600_000;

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

function retryDelay(attempts: number): number {
  return Math.min(firstRetryDelayMs * 2 ** (attempts - 1), maxRetryDelayMs);
}

@Injectable()
export class NotificationDeliveryWorker
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(NotificationDeliveryWorker.name);
  private readonly inProgress = new Map<string, Promise<void>>();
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
    await Promise.allSettled(this.inProgress.values());
  }

  wake(): void {
    if (this.timer) {
      this.run();
    }
  }

  private run(): void {
    this.expireStale();
    for (const delivery of this.dueDeliveries()) {
      const key = `${delivery.alertId}\n${delivery.target.endpoint}`;
      if (!this.inProgress.has(key)) {
        this.inProgress.set(
          key,
          this.deliver(delivery).finally(() => this.inProgress.delete(key)),
        );
      }
    }
  }

  private expireStale(): void {
    try {
      this.database.connection
        .prepare(
          `UPDATE notification_deliveries SET status = 'EXPIRED'
           WHERE status = 'PENDING' AND (
             NOT EXISTS (
               SELECT 1 FROM child_open_geofence_alerts AS alert
               WHERE alert.id = notification_deliveries.alert_id
             ) OR EXISTS (
               SELECT 1 FROM alert_notifications AS notification
               WHERE notification.alert_id = notification_deliveries.alert_id
                 AND notification.created_at <= ?
             )
           )`,
        )
        .run(Date.now() - retryWindowMs);
    } catch {
      this.logger.error('Stale push deliveries could not be expired.');
    }
  }

  private dueDeliveries(): DueDelivery[] {
    try {
      const rows = this.database.connection
        .prepare(
          `SELECT delivery.alert_id AS alertId, notification.child_profile_id AS childId,
                  profile.display_name AS childName, notification.lat, notification.lon,
                  notification.reported_at AS reportedAt, delivery.endpoint,
                  subscription.p256dh, subscription.auth, delivery.attempts
           FROM notification_deliveries AS delivery
           JOIN alert_notifications AS notification ON notification.alert_id = delivery.alert_id
           JOIN child_profiles AS profile ON profile.id = notification.child_profile_id
           JOIN push_subscriptions AS subscription ON subscription.endpoint = delivery.endpoint
           WHERE delivery.status = 'PENDING' AND delivery.next_attempt_at <= ?
           ORDER BY delivery.next_attempt_at`,
        )
        .all(Date.now()) as DueDeliveryRow[];
      return rows.map(({ endpoint, p256dh, auth, ...delivery }) => ({
        ...delivery,
        target: { endpoint, p256dh, auth },
      }));
    } catch {
      this.logger.error('Pending push deliveries could not be read.');
      return [];
    }
  }

  private async deliver(delivery: DueDelivery): Promise<void> {
    const status = await this.send(delivery);
    const outcome = sendOutcome(status);
    const attempts = delivery.attempts + 1;
    if (outcome !== 'SENT') {
      this.logger.warn(
        `Push delivery for alert ${delivery.alertId} failed with status ${status ?? 'none'}.`,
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
        topic: delivery.alertId.replaceAll('-', ''),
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

  private removeGoneSubscription({ alertId, target }: DueDelivery): void {
    try {
      this.database.connection
        .prepare(
          `DELETE FROM push_subscriptions
           WHERE endpoint = $endpoint AND p256dh = $p256dh AND auth = $auth`,
        )
        .run(target);
    } catch {
      this.logger.error(
        `The gone push subscription for alert ${alertId} could not be removed.`,
      );
    }
  }

  private record(
    { alertId, target }: DueDelivery,
    outcome: {
      status: 'PENDING' | 'SENT' | 'FAILED';
      attempts: number;
      nextAttemptAt?: number;
    },
  ): void {
    try {
      this.database.connection
        .prepare(
          `UPDATE notification_deliveries
           SET status = $status, attempts = $attempts, attempted_at = $now,
               next_attempt_at = coalesce($nextAttemptAt, next_attempt_at)
           WHERE alert_id = $alertId AND endpoint = $endpoint
             AND (status = 'PENDING' OR ($status = 'SENT' AND status = 'EXPIRED'))`,
        )
        .run({
          nextAttemptAt: null,
          ...outcome,
          alertId,
          endpoint: target.endpoint,
          now: Date.now(),
        });
    } catch {
      this.logger.error(
        `The outcome of the push delivery for alert ${alertId} could not be recorded.`,
      );
    }
  }
}
