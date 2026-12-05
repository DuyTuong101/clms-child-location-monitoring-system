import { randomUUID } from 'node:crypto';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { SqliteDatabase } from '../database/sqlite-database.js';
import { isUsableGpsTime } from '../location/gps-position.js';
import { WarningNotifications } from '../notifications/warning-notifications.js';

const sweepIntervalMs = 250;

type MonitoredChild = { childId: string; lastFixAt: number | null };

@Injectable()
export class MonitoringWatchdog
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(MonitoringWatchdog.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly database: SqliteDatabase,
    private readonly notifications: WarningNotifications,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => this.sweep(), sweepIntervalMs);
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  private sweep(): void {
    let queued: string[];
    try {
      queued = this.database.transaction(() => this.openWarnings(Date.now()));
    } catch {
      this.logger.error('The monitoring watchdog sweep failed.');
      return;
    }
    for (const warningId of queued) {
      void this.notifications.dispatch(warningId);
    }
  }

  private openWarnings(now: number): string[] {
    const { connection } = this.database;
    const children = connection
      .prepare(
        `SELECT geofence.child_profile_id AS childId, position.updated_at AS lastFixAt
         FROM child_geofences AS geofence
         LEFT JOIN child_latest_locations AS position ON position.child_profile_id = geofence.child_profile_id
         WHERE geofence.result IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM monitoring_warnings AS warning
             WHERE warning.child_profile_id = geofence.child_profile_id AND warning.resolved_at IS NULL
           )`,
      )
      .all() as MonitoredChild[];
    const open = connection.prepare(
      `INSERT INTO monitoring_warnings (id, child_profile_id, last_fix_at, opened_at)
       VALUES (?, ?, ?, ?)`,
    );
    const queued: string[] = [];
    for (const { childId, lastFixAt } of children) {
      if (lastFixAt !== null && isUsableGpsTime(lastFixAt, now)) {
        continue;
      }
      const warningId = randomUUID();
      open.run(warningId, childId, lastFixAt, now);
      if (this.notifications.record(warningId, childId)) {
        queued.push(warningId);
      }
    }
    connection
      .prepare(
        `INSERT INTO watchdog_heartbeats (id, beat_at) VALUES (1, ?)
         ON CONFLICT (id) DO UPDATE SET beat_at = excluded.beat_at`,
      )
      .run(now);
    return queued;
  }
}
