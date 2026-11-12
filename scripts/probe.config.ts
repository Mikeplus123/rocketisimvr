import { defineConfig } from 'vitest/config';

/** Runs the development probes in scripts/ (kept out of the normal test run). */
export default defineConfig({
  test: { environment: 'node', include: ['scripts/**/*.test.ts'] },
});
