import { Hono } from 'hono';
import type { AppBindings, Category } from '../types';
import { CATEGORIES } from '../types';
import { badRequest, notFound } from '../lib/errors';
import { randomId } from '../lib/crypto';
import { isoDate, oneOf, optional, parse, readJson } from '../lib/validate';

export const transactionRoutes = new Hono<AppBindings>();

const MAX_LIMIT = 200;

/**
 * Filterable transaction feed. `uncategorized=true` is what the swipe screen
 * asks for: the review queue, oldest first so the user works forwards.
 */
transactionRoutes.get('/', async (c) => {
  const query = c.req.query();
  const conditions = ['i.user_id = ?1'];
  const values: unknown[] = [c.get('user').id];

  const bind = (value: unknown) => {
    values.push(value);
    return `?${values.length}`;
  };

  if (query.category) {
    if (!CATEGORIES.includes(query.category as Category)) {
      throw badRequest(`category must be one of: ${CATEGORIES.join(', ')}`);
    }
    conditions.push(`t.category_assigned = ${bind(query.category)}`);
  }
  if (query.uncategorized === 'true') conditions.push('t.category_assigned IS NULL');
  if (query.account_id) conditions.push(`t.account_id = ${bind(query.account_id)}`);
  if (query.start) conditions.push(`t.date >= ${bind(assertDate(query.start, 'start'))}`);
  if (query.end) conditions.push(`t.date <= ${bind(assertDate(query.end, 'end'))}`);
  if (query.pending === 'false') conditions.push('t.pending = 0');
  if (query.include_transfers !== 'true') conditions.push('t.is_transfer = 0');
  if (query.search) {
    const needle = bind(`%${query.search.toLowerCase()}%`);
    conditions.push(`(lower(t.merchant_name) LIKE ${needle} OR lower(t.name) LIKE ${needle})`);
  }

  const limit = clamp(Number.parseInt(query.limit ?? '50', 10) || 50, 1, MAX_LIMIT);
  const offset = Math.max(0, Number.parseInt(query.offset ?? '0', 10) || 0);
  // The review queue reads oldest-first; the history feed reads newest-first.
  const direction = query.uncategorized === 'true' ? 'ASC' : 'DESC';

  const { results } = await c.env.DB.prepare(
    `SELECT t.id, t.amount, t.iso_currency_code, t.merchant_name, t.name, t.category_raw,
            t.category_assigned, t.categorized_by, t.is_income, t.is_transfer, t.date, t.pending,
            a.id AS account_id, a.name AS account_name, i.institution_name
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       JOIN plaid_items i ON i.id = a.plaid_item_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY t.date ${direction}, t.id ${direction}
      LIMIT ${bind(limit)} OFFSET ${bind(offset)}`,
  )
    .bind(...values)
    .all();

  return c.json({ transactions: results ?? [], limit, offset });
});

/** The swipe action. A user decision outranks any rule or AI guess. */
transactionRoutes.patch('/:id', async (c) => {
  const body = parse(await readJson(c.req.raw), {
    category_assigned: oneOf(CATEGORIES),
    /** Optionally remember the choice for this merchant from now on. */
    create_rule: optional(oneOf(['true', 'false'] as const)),
  });

  const transaction = await c.env.DB.prepare(
    `SELECT t.id, t.merchant_name, t.name
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       JOIN plaid_items i ON i.id = a.plaid_item_id
      WHERE t.id = ?1 AND i.user_id = ?2`,
  )
    .bind(c.req.param('id'), c.get('user').id)
    .first<{ id: string; merchant_name: string | null; name: string | null }>();
  if (!transaction) throw notFound('No such transaction');

  await c.env.DB.prepare(
    `UPDATE transactions
        SET category_assigned = ?1, categorized_by = 'user', updated_at = datetime('now')
      WHERE id = ?2`,
  )
    .bind(body.category_assigned, transaction.id)
    .run();

  if (body.create_rule === 'true') {
    const merchant = (transaction.merchant_name ?? transaction.name ?? '').trim();
    if (merchant) {
      // Priority 10 puts user rules ahead of every built-in rule.
      await c.env.DB.prepare(
        `INSERT INTO category_rules (id, match_type, pattern, category_assigned, priority, user_id)
         VALUES (?1, 'keyword', ?2, ?3, 10, ?4)
         ON CONFLICT (match_type, pattern, ifnull(user_id, '')) DO UPDATE SET
           category_assigned = excluded.category_assigned`,
      )
        .bind(randomId('rul'), merchant.toUpperCase(), body.category_assigned, c.get('user').id)
        .run();
    }
  }

  const updated = await c.env.DB.prepare(
    `SELECT id, amount, merchant_name, name, category_assigned, categorized_by, date, pending
       FROM transactions WHERE id = ?1`,
  )
    .bind(transaction.id)
    .first();
  return c.json({ transaction: updated });
});

/** How many transactions are still waiting in the swipe queue. */
transactionRoutes.get('/uncategorized/count', async (c) => {
  const row = await c.env.DB.prepare(
    `SELECT COUNT(*) AS count
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       JOIN plaid_items i ON i.id = a.plaid_item_id
      WHERE i.user_id = ?1 AND t.category_assigned IS NULL
        AND t.is_income = 0 AND t.is_transfer = 0`,
  )
    .bind(c.get('user').id)
    .first<{ count: number }>();
  return c.json({ count: row?.count ?? 0 });
});

function assertDate(value: string, field: string): string {
  return isoDate()(value, field);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
