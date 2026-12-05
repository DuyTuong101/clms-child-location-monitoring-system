import { type ExecutionContext, Injectable, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import {
  SkipThrottle,
  ThrottlerGuard,
  type ThrottlerLimitDetail,
  ThrottlerModule,
} from '@nestjs/throttler';
import type { Request } from 'express';
import { z } from 'zod';
import { isArduinoWebhookPath } from '../location/arduino-webhook-access.js';
import {
  RateLimitSettings,
  RateLimitSettingsModule,
} from './rate-limit-settings.js';
import { TooManyRequestsException } from './too-many-requests.exception.js';

type ClientRequest = Request & { user?: { id: string } | null };

const requestLimit = {
  parent: 'parent',
  anonymous: 'anonymous',
  webhook: 'webhook',
} as const;

export function SkipRequestLimits(): MethodDecorator & ClassDecorator {
  return SkipThrottle(
    Object.fromEntries(Object.values(requestLimit).map((name) => [name, true])),
  );
}

const reportedDevice = z.object({ device_id: z.string() });

function clientRequest(context: ExecutionContext): ClientRequest {
  return context.switchToHttp().getRequest<ClientRequest>();
}

function signedInParent(request: ClientRequest): string {
  return request.user?.id ?? '';
}

function isWebhook(context: ExecutionContext): boolean {
  return isArduinoWebhookPath(clientRequest(context).path);
}

function reportingDevice(request: Request): string {
  const report = reportedDevice.safeParse(request.body);
  return report.success ? `device:${report.data.device_id}` : 'unidentified';
}

@Injectable()
class RetryAfterThrottlerGuard extends ThrottlerGuard {
  protected override throwThrottlingException(
    _context: ExecutionContext,
    { timeToBlockExpire }: ThrottlerLimitDetail,
  ): Promise<void> {
    throw new TooManyRequestsException(timeToBlockExpire);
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
        generateKey: (_context, tracker, name) => `${name}:${tracker}`,
        throttlers: [
          {
            name: requestLimit.parent,
            limit: parentRequests.limit,
            ttl: parentRequests.windowMs,
            blockDuration: 0,
            skipIf: (context) => !signedInParent(clientRequest(context)),
            getTracker: (request) => signedInParent(request as ClientRequest),
          },
          {
            name: requestLimit.anonymous,
            limit: anonymousRequests.limit,
            ttl: anonymousRequests.windowMs,
            blockDuration: 0,
            skipIf: (context) =>
              isWebhook(context) ||
              Boolean(signedInParent(clientRequest(context))),
          },
          {
            name: requestLimit.webhook,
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
