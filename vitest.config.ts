import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Each file gets its own in-process Postgres (PGlite); run files one by one to keep memory low.
    fileParallelism: false,
  },
});
