export interface Env {
  DB: D1Database;
  SESSIONS: KVNamespace;

  // vars (wrangler.toml)
  PLAID_ENV: string;
  GEMINI_MODEL: string;

  // secrets (wrangler secret put ...)
  PLAID_CLIENT_ID: string;
  PLAID_SECRET: string;
  GEMINI_API_KEY: string;
  JWT_SECRET: string;
  /** base64-encoded 32 raw bytes -> AES-256-GCM key for Plaid access tokens. */
  ENCRYPTION_KEY: string;
}

export interface AuthUser {
  id: string;
  email: string;
}

export type AppBindings = {
  Bindings: Env;
  Variables: { user: AuthUser };
};

export type Category = 'needs' | 'wants' | 'debt_savings';
export const CATEGORIES: Category[] = ['needs', 'wants', 'debt_savings'];

export type CategorizedBy = 'rule' | 'ai' | 'user';

export type PayScheduleType = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly';
export const PAY_SCHEDULE_TYPES: PayScheduleType[] = [
  'weekly',
  'biweekly',
  'semimonthly',
  'monthly',
];
