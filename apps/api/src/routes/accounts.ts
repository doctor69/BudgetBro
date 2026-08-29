import { Hono } from 'hono';
import type { AppBindings } from '../types';

export const accountRoutes = new Hono<AppBindings>();

/** Every account across every linked institution, newest balances first. */
accountRoutes.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.name, a.official_name, a.mask, a.type, a.subtype,
            a.current_balance, a.available_balance, a.iso_currency_code, a.updated_at,
            i.id AS item_id, i.institution_name, i.status AS item_status
       FROM accounts a
       JOIN plaid_items i ON i.id = a.plaid_item_id
      WHERE i.user_id = ?1
      ORDER BY i.institution_name, a.name`,
  )
    .bind(c.get('user').id)
    .all();

  const accounts = results ?? [];
  // Credit balances are debt, so netting them against cash is the number the
  // user actually cares about.
  const netWorth = accounts.reduce((total, account) => {
    const balance = Number(account.current_balance ?? 0);
    const isDebt = account.type === 'credit' || account.type === 'loan';
    return total + (isDebt ? -balance : balance);
  }, 0);

  return c.json({ accounts, net_worth: round2(netWorth) });
});

const round2 = (value: number) => Math.round(value * 100) / 100;
