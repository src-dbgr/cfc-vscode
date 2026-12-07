import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/unit/**/*.test.ts'],
    // The tests of the process runner start real processes and wait for them to end.
    testTimeout: 20_000,
  },
});
