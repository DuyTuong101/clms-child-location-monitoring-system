import { Body, Controller, HttpCode, Module, Param, Post } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { ArduinoGpsWebhook, arduinoWebhookBody } from './arduino-gps-webhook.js';
import type { z } from 'zod';
import { DatabaseModule } from '../database/sqlite-database.js';

@Controller('integrations/arduino')
class ArduinoWebhookController {
  constructor(private readonly webhook: ArduinoGpsWebhook) {}

  @Public()
  @Post('gps/:token')
  @HttpCode(200)
  receive(
    @Param('token') token: string,
    @Body({ schema: arduinoWebhookBody })
    body: z.infer<typeof arduinoWebhookBody>,
  ): { accepted: true; updated: boolean } {
    return this.webhook.receive(token, body);
  }
}

@Module({
  imports: [DatabaseModule],
  controllers: [ArduinoWebhookController],
  providers: [ArduinoGpsWebhook],
})
export class ArduinoModule {}
