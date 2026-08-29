import type { Env } from '../src/types';

// Module augmentation: gives `env` in tests the same shape as the Worker's Env.
declare module 'cloudflare:test' {
  interface ProvidedEnv extends Env {
    TEST_MIGRATIONS: D1Migration[];
  }
}
