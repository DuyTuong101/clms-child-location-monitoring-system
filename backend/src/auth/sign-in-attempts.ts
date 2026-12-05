import { Injectable } from '@nestjs/common';
import {
  type Limit,
  RateLimitSettings,
} from '../rate-limits/rate-limit-settings.js';
import { TooManyRequestsException } from '../rate-limits/too-many-requests.exception.js';

export interface SignInAttemptKeys {
  account: string;
  client: string;
}

export interface ReservedSignIn {
  succeeded(): void;
  passedPassword(): void;
}

export abstract class SignInFailureStore {
  abstract record(key: string, at: number): void;
  abstract recordedAfter(key: string, after: number): number[];
  abstract discard(key: string, at?: number): void;
  abstract discardUpTo(time: number): void;
}

@Injectable()
export class InMemorySignInFailureStore extends SignInFailureStore {
  private readonly failures = new Map<string, number[]>();

  record(key: string, at: number): void {
    this.failures.set(key, [...(this.failures.get(key) ?? []), at]);
  }

  recordedAfter(key: string, after: number): number[] {
    return (this.failures.get(key) ?? []).filter((at) => at > after);
  }

  discard(key: string, at?: number): void {
    const times = this.failures.get(key) ?? [];
    const index = at === undefined ? 0 : times.indexOf(at);
    if (at === undefined || times.length <= 1) {
      this.failures.delete(key);
    } else if (index >= 0) {
      this.failures.set(key, times.toSpliced(index, 1));
    }
  }

  discardUpTo(time: number): void {
    for (const [key, times] of this.failures) {
      const live = times.filter((at) => at > time);
      if (live.length === 0) {
        this.failures.delete(key);
      } else {
        this.failures.set(key, live);
      }
    }
  }
}

@Injectable()
export class SignInAttempts {
  constructor(
    private readonly store: SignInFailureStore,
    private readonly settings: RateLimitSettings,
  ) {}

  reserve({ account, client }: SignInAttemptKeys): ReservedSignIn {
    const now = Date.now();
    const { loginAccountFailures, loginClientFailures } = this.settings;
    this.store.discardUpTo(
      now -
        Math.max(loginAccountFailures.windowMs, loginClientFailures.windowMs),
    );
    const accountKey = `account:${account}`;
    const clientKey = `client:${client}`;
    const retryAfter = Math.max(
      this.wait(accountKey, loginAccountFailures, now),
      this.wait(clientKey, loginClientFailures, now),
    );
    if (retryAfter > 0) {
      throw new TooManyRequestsException(retryAfter);
    }

    this.store.record(accountKey, now);
    this.store.record(clientKey, now);
    return {
      succeeded: () => {
        this.store.discard(accountKey);
        this.store.discard(clientKey, now);
      },
      passedPassword: () => {
        this.store.discard(clientKey, now);
      },
    };
  }

  private wait(key: string, { limit, windowMs }: Limit, now: number): number {
    const failures = this.store.recordedAfter(key, now - windowMs);
    if (failures.length < limit) {
      return 0;
    }
    return Math.ceil(
      (failures[failures.length - limit] + windowMs - now) / 1_000,
    );
  }
}
