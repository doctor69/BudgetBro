import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encryptSecret } from '../src/lib/crypto';
import { loadSyncableItems, syncItem, type PlaidItemRow } from '../src/services/sync';

/** Canned Plaid responses; the pipeline never talks to the real API in tests. */
function stubPlaid(pages: Record<string, unknown>[], accounts: unknown[]) {
  let page = 0;
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    if (url.endsWith('/accounts/get')) {
      return Response.json({ accounts, item: { item_id: 'plaid_item_1', institution_id: 'ins_1' } });
    }
    if (url.endsWith('/transactions/sync')) {
      const body = pages[Math.min(page, pages.length - 1)]!;
      page += 1;
      return Response.json(body);
    }
    throw new Error(`unexpected fetch to ${url} (${init?.method})`);
  });
  return { calls };
}

const plaidAccount = {
  account_id: 'plaid_acct_1',
  name: 'Everyday Checking',
  mask: '4321',
  type: 'depository',
  subtype: 'checking',
  balances: { current: 2500.5, available: 2400.25, iso_currency_code: 'USD' },
};

function plaidTxn(overrides: Record<string, unknown> = {}) {
  return {
    transaction_id: 'plaid_txn_1',
    account_id: 'plaid_acct_1',
    amount: 42.5,
    iso_currency_code: 'USD',
    date: '2026-03-04',
    name: 'STARBUCKS STORE 123',
    merchant_name: 'Starbucks',
    pending: false,
    personal_finance_category: { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_COFFEE' },
    ...overrides,
  };
}

async function seedItem(userId = `usr_${crypto.randomUUID()}`): Promise<PlaidItemRow> {
  const itemId = `itm_${crypto.randomUUID()}`;
  await env.DB.prepare(
    `INSERT INTO users (id, email, password_hash) VALUES (?1, ?2, 'x')`,
  )
    .bind(userId, `${userId}@example.com`)
    .run();
  await env.DB.prepare(
    `INSERT INTO plaid_items (id, user_id, plaid_item_id, access_token_encrypted, institution_name)
     VALUES (?1, ?2, ?3, ?4, 'Test Bank')`,
  )
    .bind(
      itemId,
      userId,
      `plaid_${itemId}`,
      await encryptSecret('access-sandbox-token', env.ENCRYPTION_KEY),
    )
    .run();

  return (await env.DB.prepare(
    `SELECT id, user_id, plaid_item_id, access_token_encrypted, institution_name, sync_cursor
       FROM plaid_items WHERE id = ?1`,
  )
    .bind(itemId)
    .first<PlaidItemRow>())!;
}

afterEach(() => vi.unstubAllGlobals());

describe('syncItem', () => {
  it('upserts accounts, transactions and the cursor, and categorizes by rule', async () => {
    const item = await seedItem();
    stubPlaid(
      [
        {
          added: [plaidTxn(), plaidTxn({
            transaction_id: 'plaid_txn_2',
            amount: 88.1,
            name: 'KROGER #442',
            merchant_name: 'Kroger',
            personal_finance_category: {
              primary: 'FOOD_AND_DRINK',
              detailed: 'FOOD_AND_DRINK_GROCERIES',
            },
          })],
          modified: [],
          removed: [],
          next_cursor: 'cursor-1',
          has_more: false,
        },
      ],
      [plaidAccount],
    );

    const result = await syncItem(env, item);
    expect(result.status).toBe('ok');
    expect(result.added).toBe(2);

    const account = await env.DB.prepare(
      'SELECT name, current_balance, available_balance FROM accounts WHERE plaid_account_id = ?1',
    )
      .bind('plaid_acct_1')
      .first<{ name: string; current_balance: number; available_balance: number }>();
    expect(account).toMatchObject({
      name: 'Everyday Checking',
      current_balance: 2500.5,
      available_balance: 2400.25,
    });

    const { results } = await env.DB.prepare(
      `SELECT plaid_transaction_id, category_assigned, categorized_by
         FROM transactions ORDER BY plaid_transaction_id`,
    ).all<{ plaid_transaction_id: string; category_assigned: string; categorized_by: string }>();
    expect(results).toEqual([
      { plaid_transaction_id: 'plaid_txn_1', category_assigned: 'wants', categorized_by: 'rule' },
      { plaid_transaction_id: 'plaid_txn_2', category_assigned: 'needs', categorized_by: 'rule' },
    ]);

    const stored = await env.DB.prepare(
      'SELECT sync_cursor, status, last_synced_at FROM plaid_items WHERE id = ?1',
    )
      .bind(item.id)
      .first<{ sync_cursor: string; status: string; last_synced_at: string }>();
    expect(stored?.sync_cursor).toBe('cursor-1');
    expect(stored?.status).toBe('active');
    expect(stored?.last_synced_at).toBeTruthy();
  });

  it('follows pagination until has_more is false', async () => {
    const item = await seedItem();
    stubPlaid(
      [
        {
          added: [plaidTxn({ transaction_id: 'page1_txn' })],
          modified: [],
          removed: [],
          next_cursor: 'cursor-1',
          has_more: true,
        },
        {
          added: [plaidTxn({ transaction_id: 'page2_txn' })],
          modified: [],
          removed: [],
          next_cursor: 'cursor-2',
          has_more: false,
        },
      ],
      [plaidAccount],
    );

    const result = await syncItem(env, item);
    expect(result.added).toBe(2);
    const cursor = await env.DB.prepare('SELECT sync_cursor FROM plaid_items WHERE id = ?1')
      .bind(item.id)
      .first<{ sync_cursor: string }>();
    expect(cursor?.sync_cursor).toBe('cursor-2');
  });

  it('keeps a user categorization when the transaction is re-synced', async () => {
    const item = await seedItem();
    stubPlaid(
      [{ added: [plaidTxn()], modified: [], removed: [], next_cursor: 'c1', has_more: false }],
      [plaidAccount],
    );
    await syncItem(env, item);

    await env.DB.prepare(
      `UPDATE transactions SET category_assigned = 'needs', categorized_by = 'user'
        WHERE plaid_transaction_id = 'plaid_txn_1'`,
    ).run();

    vi.unstubAllGlobals();
    stubPlaid(
      [
        {
          added: [],
          modified: [plaidTxn({ amount: 45.0 })],
          removed: [],
          next_cursor: 'c2',
          has_more: false,
        },
      ],
      [plaidAccount],
    );
    const refreshed = await env.DB.prepare(
      `SELECT id, user_id, plaid_item_id, access_token_encrypted, institution_name, sync_cursor
         FROM plaid_items WHERE id = ?1`,
    )
      .bind(item.id)
      .first<PlaidItemRow>();
    await syncItem(env, refreshed!);

    const txn = await env.DB.prepare(
      `SELECT amount, category_assigned, categorized_by FROM transactions
        WHERE plaid_transaction_id = 'plaid_txn_1'`,
    ).first<{ amount: number; category_assigned: string; categorized_by: string }>();
    // The amount updates, the user's decision does not.
    expect(txn).toEqual({ amount: 45.0, category_assigned: 'needs', categorized_by: 'user' });
  });

  it('deletes transactions Plaid reports as removed', async () => {
    const item = await seedItem();
    stubPlaid(
      [{ added: [plaidTxn()], modified: [], removed: [], next_cursor: 'c1', has_more: false }],
      [plaidAccount],
    );
    await syncItem(env, item);

    vi.unstubAllGlobals();
    stubPlaid(
      [
        {
          added: [],
          modified: [],
          removed: [{ transaction_id: 'plaid_txn_1' }],
          next_cursor: 'c2',
          has_more: false,
        },
      ],
      [plaidAccount],
    );
    const refreshed = await env.DB.prepare(
      `SELECT id, user_id, plaid_item_id, access_token_encrypted, institution_name, sync_cursor
         FROM plaid_items WHERE id = ?1`,
    )
      .bind(item.id)
      .first<PlaidItemRow>();
    const result = await syncItem(env, refreshed!);

    expect(result.removed).toBe(1);
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS count FROM transactions WHERE plaid_transaction_id = 'plaid_txn_1'`,
    ).first<{ count: number }>();
    expect(row?.count).toBe(0);
  });

  it('flags an item for re-auth when Plaid says the login expired', async () => {
    const item = await seedItem();
    vi.stubGlobal('fetch', async () =>
      Response.json(
        { error_code: 'ITEM_LOGIN_REQUIRED', error_message: 'the login details have changed' },
        { status: 400 },
      ),
    );

    const result = await syncItem(env, item);
    expect(result.status).toBe('reauth_required');

    const stored = await env.DB.prepare(
      'SELECT status, last_sync_error FROM plaid_items WHERE id = ?1',
    )
      .bind(item.id)
      .first<{ status: string; last_sync_error: string }>();
    expect(stored?.status).toBe('login_required');
    expect(stored?.last_sync_error).toContain('login details');
  });

  it('skips revoked items in the nightly sweep', async () => {
    const item = await seedItem();
    await env.DB.prepare(`UPDATE plaid_items SET status = 'revoked' WHERE id = ?1`)
      .bind(item.id)
      .run();
    const items = await loadSyncableItems(env, item.user_id);
    expect(items).toHaveLength(0);
  });
});
