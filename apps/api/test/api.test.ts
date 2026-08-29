import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';

const app = createApp();

async function call(
  path: string,
  init: RequestInit & { token?: string; json?: unknown } = {},
): Promise<{ status: number; body: any }> {
  const { token, json, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (json !== undefined) headers.set('Content-Type', 'application/json');

  const request = new Request(`https://api.test${path}`, {
    ...rest,
    headers,
    ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
  });
  const ctx = createExecutionContext();
  const response = await app.fetch(request, env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: await response.json().catch(() => null) };
}

let counter = 0;
async function signUp(overrides: Record<string, unknown> = {}) {
  counter += 1;
  const email = `user${counter}-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const response = await call('/auth/signup', {
    method: 'POST',
    json: { email, password: 'a-very-long-test-credential', ...overrides },
  });
  expect(response.status).toBe(201);
  return { token: response.body.token as string, userId: response.body.user.id as string, email };
}

/** Inserts an institution + account directly, standing in for a Plaid link. */
async function seedAccount(userId: string): Promise<string> {
  const itemId = `itm_${crypto.randomUUID()}`;
  const accountId = `acc_${crypto.randomUUID()}`;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO plaid_items (id, user_id, plaid_item_id, access_token_encrypted, institution_name)
       VALUES (?1, ?2, ?3, 'encrypted', 'Test Bank')`,
    ).bind(itemId, userId, `plaid_${itemId}`),
    env.DB.prepare(
      `INSERT INTO accounts (id, plaid_item_id, plaid_account_id, name, type, current_balance)
       VALUES (?1, ?2, ?3, 'Checking', 'depository', 1500)`,
    ).bind(accountId, itemId, `plaid_${accountId}`),
  ]);
  return accountId;
}

async function seedTransaction(
  accountId: string,
  values: {
    amount: number;
    date: string;
    category?: 'needs' | 'wants' | 'debt_savings' | null;
    merchant?: string;
    isIncome?: boolean;
    isTransfer?: boolean;
  },
): Promise<string> {
  const id = `txn_${crypto.randomUUID()}`;
  await env.DB.prepare(
    `INSERT INTO transactions (id, account_id, plaid_transaction_id, amount, merchant_name,
                               category_assigned, categorized_by, is_income, is_transfer, date)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
  )
    .bind(
      id,
      accountId,
      `plaid_${id}`,
      values.amount,
      values.merchant ?? 'Test Merchant',
      values.category ?? null,
      values.category ? 'rule' : null,
      values.isIncome ? 1 : 0,
      values.isTransfer ? 1 : 0,
      values.date,
    )
    .run();
  return id;
}

describe('health', () => {
  it('responds without auth', async () => {
    const response = await call('/health');
    expect(response.status).toBe(200);
    expect(response.body.ok).toBe(true);
  });
});

describe('auth', () => {
  it('signs a user up and returns a usable token', async () => {
    const { token, email } = await signUp();
    const me = await call('/auth/me', { token });
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(email);
    expect(me.body.user.pay_schedule_type).toBe('biweekly');
  });

  it('never returns the password hash', async () => {
    const { token } = await signUp();
    const me = await call('/auth/me', { token });
    expect(JSON.stringify(me.body)).not.toContain('pbkdf2');
  });

  it('rejects a duplicate email', async () => {
    const { email } = await signUp();
    const response = await call('/auth/signup', {
      method: 'POST',
      json: { email, password: 'a-very-long-test-credential' },
    });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('email_taken');
  });

  it('treats email as case-insensitive', async () => {
    const { email } = await signUp();
    const response = await call('/auth/login', {
      method: 'POST',
      json: { email: email.toUpperCase(), password: 'a-very-long-test-credential' },
    });
    expect(response.status).toBe(200);
    expect(response.body.token).toBeTruthy();
  });

  it('gives the same error for a wrong password and an unknown email', async () => {
    const { email } = await signUp();
    const wrongPassword = await call('/auth/login', {
      method: 'POST',
      json: { email, password: 'wrong-credential-here' },
    });
    const unknownEmail = await call('/auth/login', {
      method: 'POST',
      json: { email: 'nobody@example.com', password: 'wrong-credential-here' },
    });
    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
  });

  it('rejects requests without a token', async () => {
    expect((await call('/accounts')).status).toBe(401);
    expect((await call('/accounts', { token: 'garbage' })).status).toBe(401);
  });

  it('guards every mounted route group, collection paths included', async () => {
    // Hono mounts a child's '/' at the parent path itself, so these are the
    // paths a wildcard middleware is easiest to get wrong.
    const guarded = [
      '/accounts',
      '/transactions',
      '/transactions/uncategorized/count',
      '/budget/summary',
      '/goals',
      '/insights',
      '/plaid/items',
    ];
    for (const path of guarded) {
      expect({ path, status: (await call(path)).status }).toEqual({ path, status: 401 });
    }
  });

  it('revokes a token on logout', async () => {
    const { token } = await signUp();
    expect((await call('/auth/me', { token })).status).toBe(200);
    expect((await call('/auth/logout', { method: 'POST', token })).status).toBe(200);
    expect((await call('/auth/me', { token })).status).toBe(401);
  });

  it('validates the signup payload', async () => {
    expect(
      (await call('/auth/signup', { method: 'POST', json: { email: 'nope', password: 'x'.repeat(20) } }))
        .status,
    ).toBe(400);
    expect(
      (await call('/auth/signup', { method: 'POST', json: { email: 'a@b.com', password: 'short' } }))
        .status,
    ).toBe(400);
  });

  it('updates paycheck settings', async () => {
    const { token } = await signUp();
    const response = await call('/auth/me', {
      method: 'PATCH',
      token,
      json: { pay_schedule_type: 'weekly', pay_amount: 1200, pay_anchor_date: '2026-01-02' },
    });
    expect(response.status).toBe(200);
    expect(response.body.user.pay_schedule_type).toBe('weekly');
    expect(response.body.user.pay_amount).toBe(1200);
  });

  it('rejects an unknown pay schedule', async () => {
    const { token } = await signUp();
    const response = await call('/auth/me', {
      method: 'PATCH',
      token,
      json: { pay_schedule_type: 'fortnightly' },
    });
    expect(response.status).toBe(400);
  });
});

describe('accounts', () => {
  it('lists linked accounts and nets debt out of net worth', async () => {
    const { token, userId } = await signUp();
    const accountId = await seedAccount(userId);
    await env.DB.prepare(
      `INSERT INTO accounts (id, plaid_item_id, plaid_account_id, name, type, current_balance)
       SELECT 'acc_card_' || ?1, plaid_item_id, 'plaid_card_' || ?1, 'Card', 'credit', 400
         FROM accounts WHERE id = ?1`,
    )
      .bind(accountId)
      .run();

    const response = await call('/accounts', { token });
    expect(response.status).toBe(200);
    expect(response.body.accounts).toHaveLength(2);
    expect(response.body.net_worth).toBe(1100);
  });

  it("does not leak another user's accounts", async () => {
    const alice = await signUp();
    const bob = await signUp();
    await seedAccount(alice.userId);
    const response = await call('/accounts', { token: bob.token });
    expect(response.body.accounts).toHaveLength(0);
  });
});

describe('transactions', () => {
  it('filters by category and date range', async () => {
    const { token, userId } = await signUp();
    const accountId = await seedAccount(userId);
    await seedTransaction(accountId, { amount: 50, date: '2026-03-02', category: 'needs' });
    await seedTransaction(accountId, { amount: 30, date: '2026-03-05', category: 'wants' });
    await seedTransaction(accountId, { amount: 20, date: '2026-04-01', category: 'wants' });

    const wants = await call('/transactions?category=wants', { token });
    expect(wants.body.transactions).toHaveLength(2);

    const march = await call('/transactions?start=2026-03-01&end=2026-03-31', { token });
    expect(march.body.transactions).toHaveLength(2);
  });

  it('rejects a bad category filter and a bad date', async () => {
    const { token } = await signUp();
    expect((await call('/transactions?category=luxuries', { token })).status).toBe(400);
    expect((await call('/transactions?start=03-01-2026', { token })).status).toBe(400);
  });

  it('serves the swipe queue oldest first', async () => {
    const { token, userId } = await signUp();
    const accountId = await seedAccount(userId);
    await seedTransaction(accountId, { amount: 10, date: '2026-03-09', merchant: 'Newer' });
    await seedTransaction(accountId, { amount: 10, date: '2026-03-01', merchant: 'Older' });
    await seedTransaction(accountId, { amount: 10, date: '2026-03-05', category: 'wants' });

    const queue = await call('/transactions?uncategorized=true', { token });
    expect(queue.body.transactions.map((t: any) => t.merchant_name)).toEqual(['Older', 'Newer']);

    const count = await call('/transactions/uncategorized/count', { token });
    expect(count.body.count).toBe(2);
  });

  it('records a swipe as a user decision', async () => {
    const { token, userId } = await signUp();
    const accountId = await seedAccount(userId);
    const id = await seedTransaction(accountId, { amount: 12, date: '2026-03-01' });

    const response = await call(`/transactions/${id}`, {
      method: 'PATCH',
      token,
      json: { category_assigned: 'wants' },
    });
    expect(response.status).toBe(200);
    expect(response.body.transaction.category_assigned).toBe('wants');
    expect(response.body.transaction.categorized_by).toBe('user');
  });

  it('can remember the swipe as a rule for that merchant', async () => {
    const { token, userId } = await signUp();
    const accountId = await seedAccount(userId);
    const id = await seedTransaction(accountId, {
      amount: 12,
      date: '2026-03-01',
      merchant: 'Corner Bodega',
    });

    await call(`/transactions/${id}`, {
      method: 'PATCH',
      token,
      json: { category_assigned: 'needs', create_rule: 'true' },
    });

    const rule = await env.DB.prepare(
      `SELECT category_assigned, priority FROM category_rules
        WHERE user_id = ?1 AND pattern = 'CORNER BODEGA'`,
    )
      .bind(userId)
      .first<{ category_assigned: string; priority: number }>();
    expect(rule?.category_assigned).toBe('needs');
    expect(rule?.priority).toBe(10);
  });

  it("refuses to recategorize another user's transaction", async () => {
    const alice = await signUp();
    const bob = await signUp();
    const accountId = await seedAccount(alice.userId);
    const id = await seedTransaction(accountId, { amount: 12, date: '2026-03-01' });

    const response = await call(`/transactions/${id}`, {
      method: 'PATCH',
      token: bob.token,
      json: { category_assigned: 'wants' },
    });
    expect(response.status).toBe(404);
  });

  it('rejects an invalid category on a swipe', async () => {
    const { token, userId } = await signUp();
    const accountId = await seedAccount(userId);
    const id = await seedTransaction(accountId, { amount: 12, date: '2026-03-01' });
    const response = await call(`/transactions/${id}`, {
      method: 'PATCH',
      token,
      json: { category_assigned: 'yolo' },
    });
    expect(response.status).toBe(400);
  });

  it('hides internal transfers unless asked for', async () => {
    const { token, userId } = await signUp();
    const accountId = await seedAccount(userId);
    await seedTransaction(accountId, { amount: 200, date: '2026-03-01', isTransfer: true });
    expect((await call('/transactions', { token })).body.transactions).toHaveLength(0);
    expect(
      (await call('/transactions?include_transfers=true', { token })).body.transactions,
    ).toHaveLength(1);
  });
});

// Each assertion below pins an explicit `date` so the summary never depends
// on when the suite happens to run.
describe('budget summary', () => {
  it('splits spending 50/30/20 against expected income', async () => {
    const { token, userId } = await signUp({
      pay_schedule_type: 'monthly',
      pay_amount: 4000,
      pay_anchor_date: '2026-03-01',
    });
    const accountId = await seedAccount(userId);
    await seedTransaction(accountId, { amount: 1200, date: '2026-03-03', category: 'needs' });
    await seedTransaction(accountId, { amount: 500, date: '2026-03-10', category: 'wants' });
    await seedTransaction(accountId, { amount: 300, date: '2026-03-15', category: 'debt_savings' });
    await seedTransaction(accountId, { amount: -4000, date: '2026-03-01', isIncome: true });

    const response = await call('/budget/summary?date=2026-03-12', { token });
    expect(response.status).toBe(200);

    const summary = response.body.summary;
    expect(summary.period).toMatchObject({ start: '2026-03-01', end: '2026-03-31' });
    expect(summary.income).toEqual({ expected: 4000, actual: 4000 });
    expect(summary.targets).toEqual({ needs: 2000, wants: 1200, debt_savings: 800 });
    expect(summary.spent).toEqual({ needs: 1200, wants: 500, debt_savings: 300 });
    expect(summary.remaining).toEqual({ needs: 800, wants: 700, debt_savings: 500 });
    expect(summary.safe_to_spend).toBe(700);
    expect(summary.targets_source).toBe('default_50_30_20');
  });

  it('nets refunds against spending', async () => {
    const { token, userId } = await signUp({ pay_schedule_type: 'monthly', pay_amount: 1000 });
    const accountId = await seedAccount(userId);
    await seedTransaction(accountId, { amount: 100, date: '2026-03-04', category: 'wants' });
    await seedTransaction(accountId, { amount: -40, date: '2026-03-06', category: 'wants' });

    const summary = (await call('/budget/summary?date=2026-03-10', { token })).body.summary;
    expect(summary.spent.wants).toBe(60);
  });

  it('excludes transfers and counts uncategorized separately', async () => {
    const { token, userId } = await signUp({ pay_schedule_type: 'monthly', pay_amount: 1000 });
    const accountId = await seedAccount(userId);
    await seedTransaction(accountId, { amount: 500, date: '2026-03-04', isTransfer: true });
    await seedTransaction(accountId, { amount: 75, date: '2026-03-05' });

    const summary = (await call('/budget/summary?date=2026-03-10', { token })).body.summary;
    expect(summary.spent).toEqual({ needs: 0, wants: 0, debt_savings: 0 });
    expect(summary.uncategorized).toEqual({ count: 1, amount: 75 });
  });

  it('falls back to actual income when no paycheck amount is set', async () => {
    const { token, userId } = await signUp({ pay_schedule_type: 'monthly' });
    const accountId = await seedAccount(userId);
    await seedTransaction(accountId, { amount: -2000, date: '2026-03-02', isIncome: true });

    const summary = (await call('/budget/summary?date=2026-03-10', { token })).body.summary;
    expect(summary.income.expected).toBe(2000);
    expect(summary.targets.wants).toBe(600);
  });

  it('scales a per-paycheck amount to the period length', async () => {
    const { token } = await signUp({
      pay_schedule_type: 'biweekly',
      pay_amount: 1500,
      pay_anchor_date: '2026-03-06',
    });
    const summary = (await call('/budget/summary?date=2026-03-10', { token })).body.summary;
    expect(summary.period).toMatchObject({ start: '2026-03-06', end: '2026-03-19', days_total: 14 });
    expect(summary.income.expected).toBe(1500);
  });

  it('honours custom targets over the default split', async () => {
    const { token } = await signUp({ pay_schedule_type: 'monthly', pay_amount: 4000 });
    const saved = await call('/budget/targets', {
      method: 'PUT',
      token,
      json: {
        period_start: '2026-03-05',
        needs_target: 2500,
        wants_target: 900,
        debt_savings_target: 600,
      },
    });
    expect(saved.status).toBe(200);

    const summary = (await call('/budget/summary?date=2026-03-20', { token })).body.summary;
    expect(summary.targets).toEqual({ needs: 2500, wants: 900, debt_savings: 600 });
    expect(summary.targets_source).toBe('custom');
  });

  it('reports the previous period too', async () => {
    const { token } = await signUp({ pay_schedule_type: 'monthly' });
    const current = (await call('/budget/summary', { token })).body.summary;
    const previous = (await call('/budget/previous', { token })).body.summary;
    expect(previous.period.end < current.period.start).toBe(true);
  });
});

describe('goals', () => {
  it('creates, lists, updates and deletes a goal', async () => {
    const { token } = await signUp();

    const created = await call('/goals', {
      method: 'POST',
      token,
      json: { name: 'Emergency fund', target_amount: 5000, current_amount: 1250 },
    });
    expect(created.status).toBe(201);
    const goalId = created.body.goal.id;

    const listed = await call('/goals', { token });
    expect(listed.body.goals[0]).toMatchObject({
      name: 'Emergency fund',
      progress: 25,
      remaining: 3750,
    });

    const updated = await call(`/goals/${goalId}`, {
      method: 'PATCH',
      token,
      json: { current_amount: 2500 },
    });
    expect(updated.body.goal.current_amount).toBe(2500);

    expect((await call(`/goals/${goalId}`, { method: 'DELETE', token })).status).toBe(200);
    expect((await call('/goals', { token })).body.goals).toHaveLength(0);
  });

  it('validates goal input', async () => {
    const { token } = await signUp();
    expect(
      (await call('/goals', { method: 'POST', token, json: { name: '', target_amount: 100 } })).status,
    ).toBe(400);
    expect(
      (await call('/goals', { method: 'POST', token, json: { name: 'x', target_amount: -5 } })).status,
    ).toBe(400);
    expect(
      (
        await call('/goals', {
          method: 'POST',
          token,
          json: { name: 'x', target_amount: 5, target_date: '2026-02-30' },
        })
      ).status,
    ).toBe(400);
  });

  it("does not expose another user's goals", async () => {
    const alice = await signUp();
    const bob = await signUp();
    const created = await call('/goals', {
      method: 'POST',
      token: alice.token,
      json: { name: 'Vacation', target_amount: 3000 },
    });

    expect((await call('/goals', { token: bob.token })).body.goals).toHaveLength(0);
    expect(
      (await call(`/goals/${created.body.goal.id}`, { method: 'DELETE', token: bob.token })).status,
    ).toBe(404);
  });
});

describe('insights', () => {
  it('returns stored insights for the user only', async () => {
    const { token, userId } = await signUp();
    await env.DB.prepare(
      `INSERT INTO insights (id, user_id, period, period_start, period_end, summary, highlights)
       VALUES (?1, ?2, 'weekly', '2026-03-02', '2026-03-08', 'You spent a lot on takeout.', ?3)`,
    )
      .bind(`ins_${crypto.randomUUID()}`, userId, JSON.stringify(['Cut takeout by $40']))
      .run();

    const response = await call('/insights', { token });
    expect(response.status).toBe(200);
    expect(response.body.insights).toHaveLength(1);
    expect(response.body.insights[0].highlights).toEqual(['Cut takeout by $40']);

    const other = await signUp();
    expect((await call('/insights', { token: other.token })).body.insights).toHaveLength(0);
  });
});

describe('error handling', () => {
  it('returns a structured 404 for unknown routes', async () => {
    const response = await call('/nope');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('not_found');
  });

  it('rejects a malformed JSON body', async () => {
    const request = new Request('https://api.test/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    const ctx = createExecutionContext();
    const response = await app.fetch(request, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(400);
  });
});
