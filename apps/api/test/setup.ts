import { applyD1Migrations, env } from 'cloudflare:test';

// One migrated schema for the whole run; each test file gets isolated storage.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
