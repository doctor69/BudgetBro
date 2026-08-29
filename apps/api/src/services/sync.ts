/**
 * Transaction sync pipeline: pull from Plaid, upsert into D1, categorize.
 * Called by the nightly cron and by the manual refresh endpoint.
 */
import { decryptSecret, randomId } from '../lib/crypto';
import type { Category, Env } from '../types';
import { classify, loadRules } from './categorize';
import { GeminiClient } from './gemini';
import { PlaidApiError, PlaidClient, type PlaidTransaction } from './plaid';

export interface PlaidItemRow {
  id: string;
  user_id: string;
  plaid_item_id: string;
  access_token_encrypted: string;
  institution_name: string | null;
  sync_cursor: string | null;
}

export interface SyncResult {
  itemId: string;
  added: number;
  modified: number;
  removed: number;
  aiCategorized: number;
  status: 'ok' | 'reauth_required' | 'error';
  error?: string;
}

/** Plaid pages at 500; 20 pages is ~10k transactions, far past a normal backfill. */
const MAX_PAGES = 20;
/** Ceiling on Gemini calls per item per run, so one messy account cannot eat the daily quota. */
const AI_BATCH_SIZE = 25;
const MAX_AI_BATCHES = 2;

export async function syncItem(env: Env, item: PlaidItemRow): Promise<SyncResult> {
  const plaid = PlaidClient.fromEnv(env);
  const result: SyncResult = {
    itemId: item.id,
    added: 0,
    modified: 0,
    removed: 0,
    aiCategorized: 0,
    status: 'ok',
  };

  let accessToken: string;
  try {
    accessToken = await decryptSecret(item.access_token_encrypted, env.ENCRYPTION_KEY);
  } catch (error) {
    return { ...result, status: 'error', error: `Could not decrypt access token: ${String(error)}` };
  }

  try {
    await refreshAccounts(env, plaid, item, accessToken);

    const rules = await loadRules(env.DB, item.user_id);
    let cursor = item.sync_cursor;
    let hasMore = true;
    let pages = 0;
    const uncategorized: { id: string; merchant: string; amount: number; categoryRaw: string | null }[] = [];

    while (hasMore && pages < MAX_PAGES) {
      pages += 1;
      const page = await plaid.syncTransactions(accessToken, cursor);

      const accountMap = await loadAccountMap(env, item.id);
      const statements: D1PreparedStatement[] = [];

      for (const transaction of [...page.added, ...page.modified]) {
        const accountId = accountMap.get(transaction.account_id);
        if (!accountId) continue; // Account belongs to an Item we do not track.
        const { statement, needsAi } = upsertTransactionStatement(env, accountId, transaction, rules);
        statements.push(statement);
        if (needsAi) {
          uncategorized.push({
            id: transaction.transaction_id,
            merchant: transaction.merchant_name ?? transaction.name ?? '',
            amount: transaction.amount,
            categoryRaw: transaction.personal_finance_category?.detailed ?? null,
          });
        }
      }

      for (const removed of page.removed) {
        statements.push(
          env.DB.prepare('DELETE FROM transactions WHERE plaid_transaction_id = ?1').bind(
            removed.transaction_id,
          ),
        );
      }

      await runBatched(env.DB, statements);
      result.added += page.added.length;
      result.modified += page.modified.length;
      result.removed += page.removed.length;

      cursor = page.next_cursor;
      hasMore = page.has_more;
    }

    result.aiCategorized = await categorizeWithAi(env, uncategorized);

    await env.DB.prepare(
      `UPDATE plaid_items
          SET sync_cursor = ?1, last_synced_at = datetime('now'),
              last_sync_error = NULL, status = 'active'
        WHERE id = ?2`,
    )
      .bind(cursor, item.id)
      .run();

    return result;
  } catch (error) {
    const reauth = error instanceof PlaidApiError && error.requiresReauth;
    const message = error instanceof Error ? error.message : String(error);
    await env.DB.prepare(
      `UPDATE plaid_items SET status = ?1, last_sync_error = ?2 WHERE id = ?3`,
    )
      .bind(reauth ? 'login_required' : 'active', message.slice(0, 500), item.id)
      .run();
    return { ...result, status: reauth ? 'reauth_required' : 'error', error: message };
  }
}

async function refreshAccounts(
  env: Env,
  plaid: PlaidClient,
  item: PlaidItemRow,
  accessToken: string,
): Promise<void> {
  const { accounts } = await plaid.getAccounts(accessToken);
  const statements = accounts.map((account) =>
    env.DB.prepare(
      `INSERT INTO accounts (id, plaid_item_id, plaid_account_id, name, official_name, mask,
                             type, subtype, current_balance, available_balance, iso_currency_code,
                             updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, datetime('now'))
       ON CONFLICT (plaid_account_id) DO UPDATE SET
         name = excluded.name,
         official_name = excluded.official_name,
         mask = excluded.mask,
         type = excluded.type,
         subtype = excluded.subtype,
         current_balance = excluded.current_balance,
         available_balance = excluded.available_balance,
         iso_currency_code = excluded.iso_currency_code,
         updated_at = datetime('now')`,
    ).bind(
      randomId('acc'),
      item.id,
      account.account_id,
      account.name,
      account.official_name ?? null,
      account.mask ?? null,
      account.type ?? null,
      account.subtype ?? null,
      account.balances?.current ?? null,
      account.balances?.available ?? null,
      account.balances?.iso_currency_code ?? 'USD',
    ),
  );
  await runBatched(env.DB, statements);
}

async function loadAccountMap(env: Env, itemId: string): Promise<Map<string, string>> {
  const { results } = await env.DB.prepare(
    'SELECT id, plaid_account_id FROM accounts WHERE plaid_item_id = ?1',
  )
    .bind(itemId)
    .all<{ id: string; plaid_account_id: string }>();
  return new Map((results ?? []).map((row) => [row.plaid_account_id, row.id]));
}

function upsertTransactionStatement(
  env: Env,
  accountId: string,
  transaction: PlaidTransaction,
  rules: Parameters<typeof classify>[1],
): { statement: D1PreparedStatement; needsAi: boolean } {
  const { category, isIncome: income, isTransfer: transfer } = classify(transaction, rules);

  // A user's manual swipe is the last word: re-syncing the same transaction
  // must not overwrite it with a rule guess.
  const statement = env.DB.prepare(
    `INSERT INTO transactions (id, account_id, plaid_transaction_id, amount, iso_currency_code,
                               merchant_name, name, category_raw, category_assigned, categorized_by,
                               is_income, is_transfer, date, pending)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
     ON CONFLICT (plaid_transaction_id) DO UPDATE SET
       amount = excluded.amount,
       merchant_name = excluded.merchant_name,
       name = excluded.name,
       category_raw = excluded.category_raw,
       is_income = excluded.is_income,
       is_transfer = excluded.is_transfer,
       date = excluded.date,
       pending = excluded.pending,
       category_assigned = CASE WHEN transactions.categorized_by = 'user'
                                THEN transactions.category_assigned
                                ELSE excluded.category_assigned END,
       categorized_by = CASE WHEN transactions.categorized_by = 'user'
                             THEN 'user' ELSE excluded.categorized_by END,
       updated_at = datetime('now')`,
  ).bind(
    randomId('txn'),
    accountId,
    transaction.transaction_id,
    transaction.amount,
    transaction.iso_currency_code ?? 'USD',
    transaction.merchant_name ?? null,
    transaction.name ?? null,
    transaction.personal_finance_category?.detailed ?? null,
    category,
    category ? 'rule' : null,
    income ? 1 : 0,
    transfer ? 1 : 0,
    transaction.date,
    transaction.pending ? 1 : 0,
  );

  return { statement, needsAi: !category && !income && !transfer };
}

/** Second pass: ask Gemini about what the rules could not place. */
async function categorizeWithAi(
  env: Env,
  candidates: { id: string; merchant: string; amount: number; categoryRaw: string | null }[],
): Promise<number> {
  const gemini = GeminiClient.fromEnv(env);
  if (!gemini.configured || candidates.length === 0) return 0;

  let updated = 0;
  const batches = Math.min(MAX_AI_BATCHES, Math.ceil(candidates.length / AI_BATCH_SIZE));
  for (let i = 0; i < batches; i++) {
    const batch = candidates.slice(i * AI_BATCH_SIZE, (i + 1) * AI_BATCH_SIZE);
    const assignments = await gemini.categorize(batch);
    if (assignments.size === 0) continue;

    const statements = [...assignments.entries()].map(([plaidTransactionId, category]) =>
      env.DB.prepare(
        `UPDATE transactions
            SET category_assigned = ?1, categorized_by = 'ai', updated_at = datetime('now')
          WHERE plaid_transaction_id = ?2 AND categorized_by IS NOT 'user'`,
      ).bind(category satisfies Category, plaidTransactionId),
    );
    await runBatched(env.DB, statements);
    updated += statements.length;
  }
  return updated;
}

/** D1 caps how much one batch can carry; 50 statements is comfortably inside it. */
async function runBatched(db: D1Database, statements: D1PreparedStatement[]): Promise<void> {
  for (let i = 0; i < statements.length; i += 50) {
    await db.batch(statements.slice(i, i + 50));
  }
}

/** Every item the nightly cron should touch. */
export async function loadSyncableItems(env: Env, userId?: string): Promise<PlaidItemRow[]> {
  const query = userId
    ? env.DB.prepare(
        `SELECT id, user_id, plaid_item_id, access_token_encrypted, institution_name, sync_cursor
           FROM plaid_items WHERE status != 'revoked' AND user_id = ?1`,
      ).bind(userId)
    : env.DB.prepare(
        `SELECT id, user_id, plaid_item_id, access_token_encrypted, institution_name, sync_cursor
           FROM plaid_items WHERE status != 'revoked'`,
      );
  const { results } = await query.all<PlaidItemRow>();
  return results ?? [];
}
