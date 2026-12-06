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
import { recordHeartbeat, sweepIntervalMs } from './watchdog-heartbeat.js';

type MonitoredChild = {
  childId: string;
  lastPositionAt: number | null;
  lat: number | null;
  lon: number | null;
};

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
    try {
      this.database.transaction(() => {
        const now = Date.now();
        this.openWarnings(now);
        recordHeartbeat(this.database.connection, now);
      });
    } catch {
      this.logger.error('The monitoring watchdog sweep failed.');
    }
  }

  private openWarnings(now: number): void {
    const { connection } = this.database;
    const children = connection
      .prepare(
        `SELECT geofence.child_profile_id AS childId, position.updated_at AS lastPositionAt,
                position.lat, position.lon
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
      `INSERT INTO monitoring_warnings (id, child_profile_id, last_position_at, last_lat, last_lon, opened_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const { childId, lastPositionAt, lat, lon } of children) {
      if (lastPositionAt !== null && isUsableGpsTime(lastPositionAt, now)) {
        continue;
      }
      const warningId = randomUUID();
      open.run(warningId, childId, lastPositionAt, lat, lon, now);
      this.notifications.record(warningId, childId);
    }
  }
}
