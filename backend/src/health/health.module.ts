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

@Controller(HEALTH_ROUTE)
@SkipRequestLimits()
class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(private readonly database: SqliteDatabase) {}

  @Public()
  @Get()
  report(): { status: 'ok' } {
    const health = this.database.health();
    if (health !== 'usable') {
      this.logger.warn(`Health check failed: database ${health}.`);
      throw new ServiceUnavailableException();
    }
    return { status: 'ok' };
  }
}

@Module({ imports: [DatabaseModule], controllers: [HealthController] })
export class HealthModule {}
