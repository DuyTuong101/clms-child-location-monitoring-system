import { Injectable, Module } from '@nestjs/common';

export type Limit = { limit: number; windowMs: number };

function setting(name: string, fallback: number): number {
  const value = process.env[name];
  if (value === undefined) {
    return fallback;
  }
  const parsed = Number(value);
  if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(parsed * 1_000)) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return parsed;
}

function milliseconds(name: string, fallbackSeconds: number): number {
  return setting(name, fallbackSeconds) * 1_000;
}

@Injectable()
export class RateLimitSettings {
  readonly loginAccountFailures: Limit;
  readonly loginClientFailures: Limit;
  readonly parentRequests: Limit;
  readonly anonymousRequests: Limit;
  readonly webhookDeviceRequests: Limit;

  constructor() {
    const loginWindowMs = milliseconds(
      'CLMS_RATE_LIMIT_LOGIN_WINDOW_SECONDS',
      900,
    );
    this.loginAccountFailures = {
      limit: setting('CLMS_RATE_LIMIT_LOGIN_ACCOUNT_FAILURES', 5),
      windowMs: loginWindowMs,
    };
    this.loginClientFailures = {
      limit: setting('CLMS_RATE_LIMIT_LOGIN_CLIENT_FAILURES', 20),
      windowMs: loginWindowMs,
    };
    const apiWindowMs = milliseconds('CLMS_RATE_LIMIT_API_WINDOW_SECONDS', 60);
    this.parentRequests = {
      limit: setting('CLMS_RATE_LIMIT_PARENT_REQUESTS', 300),
      windowMs: apiWindowMs,
    };
    this.anonymousRequests = {
      limit: setting('CLMS_RATE_LIMIT_ANONYMOUS_REQUESTS', 60),
      windowMs: apiWindowMs,
    };
    this.webhookDeviceRequests = {
      limit: setting('CLMS_RATE_LIMIT_WEBHOOK_DEVICE_REQUESTS', 600),
      windowMs: milliseconds('CLMS_RATE_LIMIT_WEBHOOK_WINDOW_SECONDS', 60),
    };
  }
}

@Module({
  providers: [RateLimitSettings],
  exports: [RateLimitSettings],
})
export class RateLimitSettingsModule {}
