import { Hono } from 'hono';
import type { AppBindings } from '../types';
import { notFound } from '../lib/errors';
import { toISODate, previousPeriod } from '../lib/dates';
import { isoDate, num, optional, parse, readJson } from '../lib/validate';
import { buildSummary, loadUser, periodForUser } from '../services/budget';
import { randomId } from '../lib/crypto';

export const budgetRoutes = new Hono<AppBindings>();

/**
 * Needs/Wants/Debt-Savings for the pay period containing `?date=` (default
 * today), plus the "safe to spend" figure the dashboard leads with.
 */
budgetRoutes.get('/summary', async (c) => {
  const user = await loadUser(c.env, c.get('user').id);
  if (!user) throw notFound('User not found');

  const today = toISODate(new Date());
  const on = c.req.query('date') ? isoDate()(c.req.query('date'), 'date') : today;
  const period = periodForUser(user, on);

  return c.json({ summary: await buildSummary(c.env, user, period, today) });
});

/** The same shape for the previous period, for trend arrows in the app. */
budgetRoutes.get('/previous', async (c) => {
  const user = await loadUser(c.env, c.get('user').id);
  if (!user) throw notFound('User not found');

  const today = toISODate(new Date());
  const current = periodForUser(user, today);
  const period = previousPeriod(current, user.pay_schedule_type, user.pay_anchor_date);

  return c.json({ summary: await buildSummary(c.env, user, period, today) });
});

/**
 * Overrides the 50/30/20 defaults for one period. Stored per period so a raise
 * or an unusual month does not rewrite history.
 */
budgetRoutes.put('/targets', async (c) => {
  const user = await loadUser(c.env, c.get('user').id);
  if (!user) throw notFound('User not found');

  const body = parse(await readJson(c.req.raw), {
    period_start: optional(isoDate()),
    needs_target: num({ min: 0, max: 10_000_000 }),
    wants_target: num({ min: 0, max: 10_000_000 }),
    debt_savings_target: num({ min: 0, max: 10_000_000 }),
  });

  const today = toISODate(new Date());
  const period = periodForUser(user, body.period_start ?? today);

  await c.env.DB.prepare(
    `INSERT INTO budgets (id, user_id, period_start, period_end,
                          needs_target, wants_target, debt_savings_target)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT (user_id, period_start) DO UPDATE SET
       period_end = excluded.period_end,
       needs_target = excluded.needs_target,
       wants_target = excluded.wants_target,
       debt_savings_target = excluded.debt_savings_target`,
  )
    .bind(
      randomId('bud'),
      user.id,
      period.start,
      period.end,
      body.needs_target,
      body.wants_target,
      body.debt_savings_target,
    )
    .run();

  return c.json({ summary: await buildSummary(c.env, user, period, today) });
});
