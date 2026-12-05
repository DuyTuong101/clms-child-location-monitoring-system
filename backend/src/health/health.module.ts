import {
  Controller,
  Get,
  Logger,
  Module,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { HEALTH_ROUTE } from '../configure-http.js';
import { DatabaseModule, SqliteDatabase } from '../database/sqlite-database.js';
import { SkipRequestLimits } from '../rate-limits/rate-limits.module.js';

type WatchdogState = 'running' | 'stale';

const maxHeartbeatAgeMs = 2_000;

@Controller(HEALTH_ROUTE)
@SkipRequestLimits()
class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(private readonly database: SqliteDatabase) {}

  @Public()
  @Get()
  report(): { status: 'ok'; watchdog: WatchdogState } {
    const health = this.database.health();
    if (health !== 'usable') {
      this.logger.warn(`Health check failed: database ${health}.`);
      throw new ServiceUnavailableException();
    }
    return { status: 'ok', watchdog: this.watchdogState() };
  }

  private watchdogState(): WatchdogState {
    const heartbeat = this.database.connection
      .prepare('SELECT beat_at AS beatAt FROM watchdog_heartbeats WHERE id = 1')
      .get() as { beatAt: number } | undefined;
    return heartbeat && Date.now() - heartbeat.beatAt <= maxHeartbeatAgeMs
      ? 'running'
      : 'stale';
  }
}

@Module({ imports: [DatabaseModule], controllers: [HealthController] })
export class HealthModule {}
