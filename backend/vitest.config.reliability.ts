import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/reliability/**/*.reliability-spec.ts'],
    testTimeout: 3_600_000,
    hookTimeout: 60_000,
  },
});
