import { Controller, Get, Module } from '@nestjs/common';
import { Public } from '@nestjs/authentication';

export const HEALTH_ROUTE = 'health';

@Controller(HEALTH_ROUTE)
class HealthController {
  @Public()
  @Get()
  report(): { status: 'ok' } {
    return { status: 'ok' };
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
