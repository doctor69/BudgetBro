import { defineWorkersConfig, readD1Migrations } from '@cloudflare/vitest-pool-workers/config';

export default defineWorkersConfig(async () => {
  // Applied to the isolated test database in test/setup.ts.
  const migrations = await readD1Migrations('./migrations');

  return {
    test: {
      setupFiles: ['./test/setup.ts'],
      poolOptions: {
        workers: {
          singleWorker: true,
          wrangler: { configPath: './wrangler.toml' },
          miniflare: {
            bindings: {
              TEST_MIGRATIONS: migrations,
              // Test-only stand-ins. Plaid and Gemini are never called for
              // real in tests; anything that would reach them is stubbed.
              JWT_SECRET: 'test-jwt-secret',
              ENCRYPTION_KEY: 'YnVkZ2V0YnJvLXRlc3QtZW5jcnlwdGlvbi1rZXktMzI=',
              PLAID_CLIENT_ID: 'test-client-id',
              PLAID_SECRET: 'test-secret',
              GEMINI_API_KEY: '',
            },
          },
        },
      },
    },
  };
});
