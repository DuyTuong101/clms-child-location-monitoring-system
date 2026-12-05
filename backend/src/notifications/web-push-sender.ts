import { Injectable } from '@nestjs/common';
import { sendNotification, WebPushError } from 'web-push';
import { type PushMessage, PushSender } from './push-sender.js';
import { WebPushSettings } from './web-push-settings.js';

const timeToLiveSeconds = 3600;
const requestTimeoutMs = 10_000;

@Injectable()
export class WebPushSender extends PushSender {
  constructor(private readonly settings: WebPushSettings) {
    super();
  }

  async send({ target, payload, topic }: PushMessage): Promise<number> {
    const keys = this.settings.keys;
    if (!keys) {
      throw new Error('Web Push is not configured.');
    }
    try {
      const response = await sendNotification(
        {
          endpoint: target.endpoint,
          keys: { p256dh: target.p256dh, auth: target.auth },
        },
        payload,
        {
          vapidDetails: keys,
          TTL: timeToLiveSeconds,
          urgency: 'high',
          topic,
          timeout: requestTimeoutMs,
        },
      );
      return response.statusCode;
    } catch (error) {
      if (error instanceof WebPushError) {
        return error.statusCode;
      }
      throw error;
    }
  }
}
