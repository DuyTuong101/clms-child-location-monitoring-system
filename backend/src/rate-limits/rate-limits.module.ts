import { type ExecutionContext, Injectable, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import {
  ThrottlerGuard,
  type ThrottlerLimitDetail,
  ThrottlerModule,
} from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { arduinoWebhookPath } from '../location/arduino-webhook-access.js';
import {
  RateLimitSettings,
  RateLimitSettingsModule,
} from './rate-limit-settings.js';

type ParentRequest = Request & { user?: { id: string } | null };

function signedInParent(request: ParentRequest): string | undefined {
  return request.user?.id;
}

function parentRequest(context: ExecutionContext): ParentRequest {
  return context.switchToHttp().getRequest<ParentRequest>();
}

function isWebhook(context: ExecutionContext): boolean {
  return parentRequest(context).path.startsWith(`${arduinoWebhookPath}/`);
}

function reportingDevice(request: Request): string {
  const body: unknown = request.body;
  const deviceId =
    typeof body === 'object' && body !== null && 'device_id' in body
      ? body.device_id
      : undefined;
  return typeof deviceId === 'string' ? `device:${deviceId}` : 'unidentified';
}

@Injectable()
class RetryAfterThrottlerGuard extends ThrottlerGuard {
  protected override async throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Retry-After', detail.timeToBlockExpire);
    await super.throwThrottlingException(context, detail);
  }
}

@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      imports: [RateLimitSettingsModule],
      inject: [RateLimitSettings],
      useFactory: ({
        parentRequests,
        anonymousRequests,
        webhookDeviceRequests,
      }: RateLimitSettings) => ({
        setHeaders: false,
        errorMessage: 'Too Many Requests',
        generateKey: (_context, tracker, name) => `${name}:${tracker}`,
        throttlers: [
          {
            name: 'parent',
            limit: parentRequests.limit,
            ttl: parentRequests.windowMs,
            blockDuration: 0,
            skipIf: (context) => !signedInParent(parentRequest(context)),
            getTracker: (request) => signedInParent(request as ParentRequest)!,
          },
          {
            name: 'anonymous',
            limit: anonymousRequests.limit,
            ttl: anonymousRequests.windowMs,
            blockDuration: 0,
            skipIf: (context) =>
              isWebhook(context) ||
              Boolean(signedInParent(parentRequest(context))),
          },
          {
            name: 'webhook',
            limit: webhookDeviceRequests.limit,
            ttl: webhookDeviceRequests.windowMs,
            blockDuration: 0,
            skipIf: (context) => !isWebhook(context),
            getTracker: (request) => reportingDevice(request as Request),
          },
        ],
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: RetryAfterThrottlerGuard }],
})
export class RateLimitsModule {}
