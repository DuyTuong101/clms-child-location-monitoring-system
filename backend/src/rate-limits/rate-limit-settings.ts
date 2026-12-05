import { Injectable, Module } from '@nestjs/common';

type Limit = { limit: number; windowMs: number };

function setting(name: string, fallback: number): number {
  return Number(process.env[name] ?? fallback);
}

function seconds(name: string, fallback: number): number {
  return setting(name, fallback) * 1_000;
}

@Injectable()
export class RateLimitSettings {
  readonly loginAccountFailures: Limit;
  readonly loginClientFailures: Limit;

  constructor() {
    const loginWindowMs = seconds('CLMS_RATE_LIMIT_LOGIN_WINDOW_SECONDS', 900);
    this.loginAccountFailures = {
      limit: setting('CLMS_RATE_LIMIT_LOGIN_ACCOUNT_FAILURES', 5),
      windowMs: loginWindowMs,
    };
    this.loginClientFailures = {
      limit: setting('CLMS_RATE_LIMIT_LOGIN_CLIENT_FAILURES', 20),
      windowMs: loginWindowMs,
    };
  }
}

@Module({
  providers: [RateLimitSettings],
  exports: [RateLimitSettings],
})
export class RateLimitSettingsModule {}
