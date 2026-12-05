import type { AuthenticationModuleOptions } from '@nestjs/authentication';
import { RateLimitSettings } from '../rate-limits/rate-limit-settings.js';

const encryptionKeyVariable = 'CLMS_MFA_ENCRYPTION_KEY';
const minimumKeyLength = 32;

function encryptionKey(): string {
  const key = process.env[encryptionKeyVariable] ?? '';
  if (key.length < minimumKeyLength) {
    throw new Error(
      `${encryptionKeyVariable} must be set to at least ${minimumKeyLength} characters of random text.`,
    );
  }
  return key;
}

export function parentAuthenticationOptions(
  limits: RateLimitSettings,
): AuthenticationModuleOptions {
  const { limit, windowMs } = limits.loginAccountFailures;
  return {
    session: {
      cookieName: '__Host-clms-session',
      absoluteTtl: '8h',
      idleTtl: 0,
      cookie: { secure: true, sameSite: 'lax', path: '/' },
    },
    mfa: {
      encryption: { keys: [encryptionKey()] },
      issuer: 'CLMS',
      maxAttempts: limit,
      lockoutWindow: windowMs,
    },
  };
}
