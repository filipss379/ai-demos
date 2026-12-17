import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Needs the stack's Postgres (`make up`); see test/e2e-env.ts.
    globalSetup: ['./test/e2e-global-setup.ts'],
    setupFiles: ['./test/e2e-env.ts'],
    // The files share one database and each runs the migrations on startup.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
