import { randomBytes } from 'node:crypto';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    env: {
      CLMS_MFA_ENCRYPTION_KEY: randomBytes(32).toString('base64url'),
    },
    include: ['test/reliability/**/*.reliability-spec.ts'],
    testTimeout: 3_600_000,
    hookTimeout: 60_000,
  },
});
