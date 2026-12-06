import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  Put,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import { NOTIFICATIONS_ROUTE } from '../configure-http.js';
import { DatabaseModule } from '../database/sqlite-database.js';
import { AlertNotifications } from './alert-notifications.js';
import { DeliveryStatuses } from './delivery-statuses.js';
import { EmailSender } from './email-sender.js';
import { EmailSettings } from './email-settings.js';
import { FallbackEmailWorker } from './fallback-email-worker.js';
import { NotificationDeliveryWorker } from './notification-delivery-worker.js';
import { PushSender } from './push-sender.js';
import {
  PushSubscriptions,
  subscriptionBody,
  type SubscriptionBody,
  unsubscribeBody,
} from './push-subscriptions.js';
import { WarningNotifications } from './warning-notifications.js';
import { SmtpEmailSender } from './smtp-email-sender.js';
import { WebPushSender } from './web-push-sender.js';
import { WebPushSettings } from './web-push-settings.js';

@Controller(NOTIFICATIONS_ROUTE)
class NotificationsController {
  constructor(
    private readonly settings: WebPushSettings,
    private readonly subscriptions: PushSubscriptions,
  ) {}

  @Get('push-key')
  pushKey(): { publicKey: string | null } {
    return { publicKey: this.settings.keys?.publicKey ?? null };
  }

  @Put('subscriptions')
  @HttpCode(204)
  subscribe(
    @CurrentUser('id') parentId: string,
    @Body({ schema: subscriptionBody }) subscription: SubscriptionBody,
  ): void {
    this.subscriptions.register(parentId, subscription);
  }

  @Delete('subscriptions')
  @HttpCode(204)
  unsubscribe(
    @CurrentUser('id') parentId: string,
    @Body({ schema: unsubscribeBody })
    { endpoint }: z.infer<typeof unsubscribeBody>,
  ): void {
    this.subscriptions.remove(parentId, endpoint);
  }
}

@Module({
  imports: [DatabaseModule],
  controllers: [NotificationsController],
  providers: [
    WebPushSettings,
    PushSubscriptions,
    AlertNotifications,
    DeliveryStatuses,
    EmailSettings,
    FallbackEmailWorker,
    NotificationDeliveryWorker,
    WarningNotifications,
    { provide: PushSender, useClass: WebPushSender },
    { provide: EmailSender, useClass: SmtpEmailSender },
  ],
  exports: [AlertNotifications, DeliveryStatuses, WarningNotifications],
})
export class NotificationsModule {}
