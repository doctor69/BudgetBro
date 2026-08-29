/**
 * Typed client for the BudgetBro Worker API.
 */
import Constants from 'expo-constants';

export const API_URL =
  process.env.EXPO_PUBLIC_API_URL ??
  (Constants.expoConfig?.extra?.apiUrl as string | undefined) ??
  'http://localhost:8787';

export type Category = 'needs' | 'wants' | 'debt_savings';

export interface CategoryTotals {
  needs: number;
  wants: number;
  debt_savings: number;
}

export interface User {
  id: string;
  email: string;
  pay_schedule_type: 'weekly' | 'biweekly' | 'semimonthly' | 'monthly';
  pay_amount: number | null;
  pay_anchor_date: string | null;
}

export interface Account {
  id: string;
  name: string;
  mask: string | null;
  type: string | null;
  subtype: string | null;
  current_balance: number | null;
  available_balance: number | null;
  institution_name: string | null;
  item_id: string;
  item_status: 'active' | 'login_required' | 'revoked';
}

export interface Transaction {
  id: string;
  amount: number;
  merchant_name: string | null;
  name: string | null;
  category_raw: string | null;
  category_assigned: Category | null;
  categorized_by: 'rule' | 'ai' | 'user' | null;
  date: string;
  pending: number;
  account_name: string;
  institution_name: string | null;
}

export interface BudgetSummary {
  period: { start: string; end: string; days_total: number; days_remaining: number };
  income: { expected: number; actual: number };
  targets: CategoryTotals;
  spent: CategoryTotals;
  remaining: CategoryTotals;
  percent_of_income: CategoryTotals;
  uncategorized: { count: number; amount: number };
  safe_to_spend: number;
  safe_to_spend_per_day: number;
  targets_source: 'custom' | 'default_50_30_20';
}

export interface Goal {
  id: string;
  name: string;
  target_amount: number;
  current_amount: number;
  target_date: string | null;
  progress: number;
  remaining: number;
}

export interface Insight {
  id: string;
  period: 'weekly' | 'monthly';
  period_start: string;
  period_end: string;
  summary: string;
  highlights: string[];
  created_at: string;
}

export interface LinkedItem {
  id: string;
  institution_name: string | null;
  status: 'active' | 'login_required' | 'revoked';
  last_synced_at: string | null;
  last_sync_error: string | null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** The session is gone; the UI should bounce back to the login screen. */
  get isAuthError(): boolean {
    return this.status === 401;
  }
}

type RequestOptions = {
  method?: string;
  body?: unknown;
  token?: string | null;
  query?: Record<string, string | number | boolean | undefined>;
};

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const url = new URL(API_URL + path);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;

  let response: Response;
  try {
    response = await fetch(url.toString(), {
      method: options.method ?? 'GET',
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch {
    throw new ApiError(0, 'network_error', 'Could not reach BudgetBro. Check your connection.');
  }

  const text = await response.text();
  const payload = text ? safeJson(text) : null;

  if (!response.ok) {
    const error = (payload as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(
      response.status,
      error?.code ?? 'unknown_error',
      error?.message ?? `Request failed (${response.status})`,
    );
  }
  return payload as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export const api = {
  signup: (body: { email: string; password: string }) =>
    request<{ token: string; user: { id: string; email: string } }>('/auth/signup', {
      method: 'POST',
      body,
    }),

  login: (body: { email: string; password: string }) =>
    request<{ token: string; user: { id: string; email: string } }>('/auth/login', {
      method: 'POST',
      body,
    }),

  logout: (token: string) => request<{ ok: true }>('/auth/logout', { method: 'POST', token }),

  me: (token: string) => request<{ user: User }>('/auth/me', { token }),

  updateMe: (token: string, body: Partial<Pick<User, 'pay_schedule_type' | 'pay_amount' | 'pay_anchor_date'>>) =>
    request<{ user: User }>('/auth/me', { method: 'PATCH', token, body }),

  createLinkToken: (token: string, body: { item_id?: string } = {}) =>
    request<{ link_token: string; expiration: string }>('/plaid/link-token', {
      method: 'POST',
      token,
      body,
    }),

  exchangePublicToken: (token: string, publicToken: string) =>
    request<{ item: LinkedItem; sync: string }>('/plaid/exchange-token', {
      method: 'POST',
      token,
      body: { public_token: publicToken },
    }),

  listItems: (token: string) => request<{ items: LinkedItem[] }>('/plaid/items', { token }),

  unlinkItem: (token: string, itemId: string) =>
    request<{ ok: true }>(`/plaid/items/${itemId}`, { method: 'DELETE', token }),

  syncAll: (token: string) => request<{ results: unknown[] }>('/plaid/sync', { method: 'POST', token }),

  accounts: (token: string) =>
    request<{ accounts: Account[]; net_worth: number }>('/accounts', { token }),

  transactions: (
    token: string,
    query: {
      category?: Category;
      uncategorized?: boolean;
      start?: string;
      end?: string;
      search?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) => request<{ transactions: Transaction[] }>('/transactions', { token, query }),

  uncategorizedCount: (token: string) =>
    request<{ count: number }>('/transactions/uncategorized/count', { token }),

  categorize: (token: string, id: string, category: Category, createRule = false) =>
    request<{ transaction: Transaction }>(`/transactions/${id}`, {
      method: 'PATCH',
      token,
      body: { category_assigned: category, create_rule: createRule ? 'true' : 'false' },
    }),

  budgetSummary: (token: string, date?: string) =>
    request<{ summary: BudgetSummary }>('/budget/summary', { token, query: { date } }),

  previousBudget: (token: string) =>
    request<{ summary: BudgetSummary }>('/budget/previous', { token }),

  goals: (token: string) => request<{ goals: Goal[] }>('/goals', { token }),

  createGoal: (token: string, body: { name: string; target_amount: number; current_amount?: number; target_date?: string }) =>
    request<{ goal: Goal }>('/goals', { method: 'POST', token, body }),

  updateGoal: (token: string, id: string, body: Partial<{ name: string; target_amount: number; current_amount: number }>) =>
    request<{ goal: Goal }>(`/goals/${id}`, { method: 'PATCH', token, body }),

  deleteGoal: (token: string, id: string) =>
    request<{ ok: true }>(`/goals/${id}`, { method: 'DELETE', token }),

  insights: (token: string, refresh = false) =>
    request<{ insights: Insight[]; note?: string }>('/insights', {
      token,
      query: refresh ? { refresh: 'true' } : {},
    }),
};
