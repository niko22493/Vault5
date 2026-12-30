import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.{ts,tsx}', 'apps/*/{src,test,mock}/**/*.test.{ts,tsx}'],
    testTimeout: 15_000,
  },
});
