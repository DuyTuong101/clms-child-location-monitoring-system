import { Injectable } from '@nestjs/common';
import { RateLimitSettings } from '../rate-limits/rate-limit-settings.js';

export interface SignInAttemptKeys {
  account: string;
  client: string;
}

export abstract class SignInFailureStore {
  abstract add(key: string, at: number, since: number): void;
  abstract list(key: string, since: number): number[];
  abstract clear(key: string): void;
}

@Injectable()
export class InMemorySignInFailureStore extends SignInFailureStore {
  private readonly failures = new Map<string, number[]>();

  add(key: string, at: number, since: number): void {
    for (const [stored, times] of this.failures) {
      if (times[times.length - 1] <= since) {
        this.failures.delete(stored);
      }
    }
    this.failures.set(key, [...this.list(key, since), at]);
  }

  list(key: string, since: number): number[] {
    return (this.failures.get(key) ?? []).filter((at) => at > since);
  }

  clear(key: string): void {
    this.failures.delete(key);
  }
}

@Injectable()
export class SignInAttempts {
  constructor(
    private readonly store: SignInFailureStore,
    private readonly settings: RateLimitSettings,
  ) {}

  retryAfterSeconds({ account, client }: SignInAttemptKeys): number {
    const now = Date.now();
    return Math.max(
      this.wait(accountKey(account), this.settings.loginAccountFailures, now),
      this.wait(clientKey(client), this.settings.loginClientFailures, now),
    );
  }

  recordFailure({ account, client }: SignInAttemptKeys): void {
    const now = Date.now();
    const { loginAccountFailures, loginClientFailures } = this.settings;
    this.store.add(
      accountKey(account),
      now,
      now - loginAccountFailures.windowMs,
    );
    this.store.add(clientKey(client), now, now - loginClientFailures.windowMs);
  }

  clearAccount(account: string): void {
    this.store.clear(accountKey(account));
  }

  private wait(
    key: string,
    { limit, windowMs }: { limit: number; windowMs: number },
    now: number,
  ): number {
    const failures = this.store.list(key, now - windowMs);
    if (failures.length < limit) {
      return 0;
    }
    return Math.ceil(
      (failures[failures.length - limit] + windowMs - now) / 1_000,
    );
  }
}

function accountKey(account: string): string {
  return `account:${account}`;
}

function clientKey(client: string): string {
  return `client:${client}`;
}
