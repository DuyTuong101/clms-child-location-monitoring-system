import {
  Controller,
  Get,
  Logger,
  Module,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { SkipThrottle } from '@nestjs/throttler';
import {
  DatabaseModule,
  SqliteDatabase,
} from '../database/sqlite-database.js';

export const HEALTH_ROUTE = 'health';

@Controller(HEALTH_ROUTE)
@SkipThrottle({ parent: true, anonymous: true, webhook: true })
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
