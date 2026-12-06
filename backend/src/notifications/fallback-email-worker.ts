import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { SqliteDatabase } from '../database/sqlite-database.js';
import { EmailSender, type EmailOutcome } from './email-sender.js';
import { EmailSettings } from './email-settings.js';
import {
  fallbackEmailMessage,
  type FallbackEmailSubject,
} from './fallback-email-message.js';

type EmailKey =
  { alertId: string; warningId: null } | { alertId: null; warningId: string };

type DueEmailRow = FallbackEmailSubject & { attempts: number };

const runIntervalMs = 1000;
const deliveryTimeoutMs = 60_000;
const retryWindowMs = 3_600_000;
const firstRetryDelayMs = 5000;
const maxRetryDelayMs = 300_000;
const claimLeaseMs = 60_000;

const stillOpen = `(
  (fallback_emails.alert_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM child_open_geofence_alerts AS alert
      WHERE alert.id = fallback_emails.alert_id
    )
    AND EXISTS (
      SELECT 1 FROM alert_notifications AS notification
      WHERE notification.alert_id = fallback_emails.alert_id
        AND notification.created_at > $expiredBefore
    )) OR
  (fallback_emails.warning_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM monitoring_warnings AS warning
      WHERE warning.id = fallback_emails.warning_id
        AND warning.resolved_at IS NULL AND warning.opened_at > $expiredBefore
    ))
)`;

function retryDelay(attempts: number): number {
  return Math.min(firstRetryDelayMs * 2 ** (attempts - 1), maxRetryDelayMs);
}

function emailKey(row: DueEmailRow): EmailKey {
  return row.alertId === null
    ? { alertId: null, warningId: row.warningId }
    : { alertId: row.alertId, warningId: null };
}

function subjectName(key: EmailKey): string {
  return key.alertId === null
    ? `warning ${key.warningId}`
    : `alert ${key.alertId}`;
}

@Injectable()
export class FallbackEmailWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FallbackEmailWorker.name);
  private readonly inProgress = new Set<Promise<void>>();
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly database: SqliteDatabase,
    private readonly settings: EmailSettings,
    private readonly sender: EmailSender,
  ) {}

  onModuleInit(): void {
    if (this.settings.configuration) {
      this.timer = setInterval(() => this.run(), runIntervalMs);
      this.run();
    }
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    await Promise.allSettled(this.inProgress);
  }

  private run(): void {
    this.expireStale();
    this.openFallbackEmails();
    for (const row of this.dueEmails()) {
      const key = emailKey(row);
      if (this.claim(key)) {
        const sending = this.deliver(key, row).finally(() =>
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
          `UPDATE fallback_emails SET status = 'EXPIRED', claimed_until = NULL
           WHERE status = 'PENDING' AND NOT ${stillOpen}`,
        )
        .run({ expiredBefore: Date.now() - retryWindowMs });
    } catch {
      this.logger.error('Stale fallback emails could not be expired.');
    }
  }

  private openFallbackEmails(): void {
    const now = Date.now();
    const times = {
      now,
      expiredBefore: now - retryWindowMs,
      timedOutBefore: now - deliveryTimeoutMs,
    };
    try {
      const { connection } = this.database;
      connection
        .prepare(
          `INSERT INTO fallback_emails (alert_id, status, attempts, next_attempt_at, created_at)
           SELECT notification.alert_id, 'PENDING', 0, $now, $now
           FROM alert_notifications AS notification
           JOIN child_open_geofence_alerts AS alert ON alert.id = notification.alert_id
           WHERE notification.created_at > $expiredBefore
             AND NOT EXISTS (
               SELECT 1 FROM fallback_emails AS email WHERE email.alert_id = notification.alert_id
             )
             AND NOT EXISTS (
               SELECT 1 FROM notification_deliveries AS delivery
               WHERE delivery.alert_id = notification.alert_id AND delivery.status = 'SENT'
             )
             AND (notification.created_at <= $timedOutBefore OR NOT EXISTS (
               SELECT 1 FROM notification_deliveries AS delivery
               WHERE delivery.alert_id = notification.alert_id AND delivery.status = 'PENDING'
             ))
           ON CONFLICT DO NOTHING`,
        )
        .run(times);
      connection
        .prepare(
          `INSERT INTO fallback_emails (warning_id, status, attempts, next_attempt_at, created_at)
           SELECT warning.id, 'PENDING', 0, $now, $now
           FROM monitoring_warnings AS warning
           WHERE warning.resolved_at IS NULL AND warning.opened_at > $expiredBefore
             AND NOT EXISTS (
               SELECT 1 FROM fallback_emails AS email WHERE email.warning_id = warning.id
             )
             AND NOT EXISTS (
               SELECT 1 FROM notification_deliveries AS delivery
               WHERE delivery.warning_id = warning.id AND delivery.status = 'SENT'
             )
             AND (warning.opened_at <= $timedOutBefore OR NOT EXISTS (
               SELECT 1 FROM notification_deliveries AS delivery
               WHERE delivery.warning_id = warning.id AND delivery.status = 'PENDING'
             ))
           ON CONFLICT DO NOTHING`,
        )
        .run(times);
    } catch {
      this.logger.error('Fallback emails could not be recorded.');
    }
  }

  private dueEmails(): DueEmailRow[] {
    try {
      return this.database.connection
        .prepare(
          `SELECT email.alert_id AS alertId, email.warning_id AS warningId, email.attempts,
                  parent.email AS recipient, profile.id AS childId, profile.display_name AS childName,
                  notification.reported_at AS reportedAt, warning.last_position_at AS lastPositionAt
           FROM fallback_emails AS email
           LEFT JOIN alert_notifications AS notification ON notification.alert_id = email.alert_id
           LEFT JOIN monitoring_warnings AS warning ON warning.id = email.warning_id
           JOIN child_profiles AS profile
             ON profile.id = coalesce(notification.child_profile_id, warning.child_profile_id)
           JOIN parents AS parent ON parent.id = profile.parent_id
           WHERE email.status = 'PENDING' AND email.next_attempt_at <= $now
             AND (email.claimed_until IS NULL OR email.claimed_until <= $now)
           ORDER BY email.next_attempt_at`,
        )
        .all({ now: Date.now() }) as DueEmailRow[];
    } catch {
      this.logger.error('Pending fallback emails could not be read.');
      return [];
    }
  }

  private claim(key: EmailKey): boolean {
    try {
      return this.database.transaction(() => {
        const now = Date.now();
        const claimed = this.database.connection
          .prepare(
            `UPDATE fallback_emails SET claimed_until = $claimedUntil
             WHERE alert_id IS $alertId AND warning_id IS $warningId
               AND status = 'PENDING' AND next_attempt_at <= $now
               AND (claimed_until IS NULL OR claimed_until <= $now)
               AND ${stillOpen}`,
          )
          .run({
            ...key,
            now,
            claimedUntil: now + claimLeaseMs,
            expiredBefore: now - retryWindowMs,
          });
        return claimed.changes === 1;
      });
    } catch {
      this.logger.error('A pending fallback email could not be claimed.');
      return false;
    }
  }

  private async deliver(key: EmailKey, row: DueEmailRow): Promise<void> {
    const configuration = this.settings.configuration;
    const outcome: EmailOutcome = configuration
      ? await this.sender
          .send(fallbackEmailMessage(row, configuration.websiteUrl))
          .catch(() => 'RETRY' as const)
      : 'FAILED';
    const attempts = row.attempts + 1;
    if (outcome !== 'SENT') {
      this.logger.warn(
        `Fallback email for ${subjectName(key)} failed with outcome ${outcome}.`,
      );
    }
    this.record(
      key,
      outcome === 'RETRY'
        ? {
            status: 'PENDING',
            attempts,
            nextAttemptAt: Date.now() + retryDelay(attempts),
          }
        : { status: outcome, attempts },
    );
  }

  private record(
    key: EmailKey,
    outcome: {
      status: 'PENDING' | 'SENT' | 'FAILED';
      attempts: number;
      nextAttemptAt?: number;
    },
  ): void {
    try {
      this.database.connection
        .prepare(
          `UPDATE fallback_emails
           SET status = $status, attempts = $attempts, attempted_at = $now, claimed_until = NULL,
               next_attempt_at = coalesce($nextAttemptAt, next_attempt_at)
           WHERE alert_id IS $alertId AND warning_id IS $warningId
             AND (status = 'PENDING' OR ($status = 'SENT' AND status = 'EXPIRED'))`,
        )
        .run({ nextAttemptAt: null, ...outcome, ...key, now: Date.now() });
    } catch {
      this.logger.error(
        `The outcome of the fallback email for ${subjectName(key)} could not be recorded.`,
      );
    }
  }
}
