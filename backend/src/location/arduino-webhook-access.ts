import { timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { RequestHandler } from 'express';

export const ARDUINO_WEBHOOK_ROUTE = 'webhooks/arduino/gps';
export const arduinoWebhookPath = `/${ARDUINO_WEBHOOK_ROUTE}`;

export function isArduinoWebhookPath(path: string): boolean {
  return (
    path === arduinoWebhookPath || path.startsWith(`${arduinoWebhookPath}/`)
  );
}

@Injectable()
export class ArduinoWebhookAccess {
  private readonly token: Buffer | undefined;
  private readonly deviceIds = new Set<string>();

  constructor() {
    const token = process.env.CLMS_ARDUINO_WEBHOOK_TOKEN;
    const deviceIds = (process.env.CLMS_ARDUINO_WEBHOOK_DEVICE_ID ?? '')
      .split(',')
      .map((deviceId) => deviceId.trim())
      .filter((deviceId) => deviceId.length > 0);
    if (token && /^[A-Za-z0-9_-]{43}$/.test(token) && deviceIds.length > 0) {
      const decoded = Buffer.from(token, 'base64url');
      if (decoded.toString('base64url') === token) {
        this.token = Buffer.from(token);
        this.deviceIds = new Set(deviceIds);
      }
    }
  }

  readonly requireToken: RequestHandler = (request, response, next) => {
    const receivedAt = Date.now();
    const prefix = `${arduinoWebhookPath}/`;
    const candidate = Buffer.from(request.originalUrl.slice(prefix.length));
    if (
      request.method !== 'POST' ||
      !request.originalUrl.startsWith(prefix) ||
      !this.token ||
      candidate.length !== this.token.length ||
      !timingSafeEqual(candidate, this.token)
    ) {
      response.status(404).json({ statusCode: 404, message: 'Not Found' });
      return;
    }
    response.locals.arduinoReceivedAt = receivedAt;
    next();
  };

  permitsDevice(deviceId: string): boolean {
    return this.deviceIds.has(deviceId);
  }
}
