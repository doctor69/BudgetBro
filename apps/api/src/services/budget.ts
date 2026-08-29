/**
 * Budget maths. Shared by the summary endpoint and the weekly insight job so
 * the number the user reads in an AI summary is the same one on the dashboard.
 */
import { daysBetween, payPeriodFor, paychecksPerYear, type Period } from '../lib/dates';
import type { Category, Env, PayScheduleType } from '../types';

export interface UserRow {
  id: string;
  email: string;
  pay_schedule_type: PayScheduleType;
  pay_amount: number | null;
  pay_anchor_date: string | null;
}

export type CategoryTotals = Record<Category, number>;

export interface BudgetSummary {
  period: Period & { days_total: number; days_remaining: number };
  income: { expected: number; actual: number };
  targets: CategoryTotals;
  spent: CategoryTotals;
  remaining: CategoryTotals;
  percent_of_income: CategoryTotals;
  uncategorized: { count: number; amount: number };
  /** Wants budget left for the rest of the period -- the headline number. */
  safe_to_spend: number;
  safe_to_spend_per_day: number;
  targets_source: 'custom' | 'default_50_30_20';
}

/** The classic 50/30/20 split, used whenever the user has not overridden it. */
export const DEFAULT_SPLIT: CategoryTotals = { needs: 0.5, wants: 0.3, debt_savings: 0.2 };

const zeroTotals = (): CategoryTotals => ({ needs: 0, wants: 0, debt_savings: 0 });
const round2 = (value: number) => Math.round(value * 100) / 100;

export async function loadUser(env: Env, userId: string): Promise<UserRow | null> {
  return env.DB.prepare(
    `SELECT id, email, pay_schedule_type, pay_amount, pay_anchor_date FROM users WHERE id = ?1`,
  )
    .bind(userId)
    .first<UserRow>();
}

export function periodForUser(user: UserRow, onISO: string): Period {
  return payPeriodFor(onISO, user.pay_schedule_type, user.pay_anchor_date);
}

/**
 * What the user expects to earn in one period. Falls back to what actually
 * landed, so a user who never entered a paycheck amount still gets targets.
 */
export function expectedIncome(user: UserRow, period: Period, actualIncome: number): number {
  if (user.pay_amount == null) return actualIncome;
  // pay_amount is per paycheck; a monthly period may hold more than one.
  const periodDays = daysBetween(period.start, period.end) + 1;
  const daysPerPaycheck = 365 / paychecksPerYear(user.pay_schedule_type);
  return round2(user.pay_amount * Math.max(1, Math.round(periodDays / daysPerPaycheck)));
}

export async function categoryTotals(
  env: Env,
  userId: string,
  period: Period,
): Promise<{ spent: CategoryTotals; income: number; uncategorized: { count: number; amount: number } }> {
  const { results } = await env.DB.prepare(
    `SELECT t.category_assigned AS category,
            t.is_income AS is_income,
            COUNT(*) AS count,
            -- Refunds arrive as negative amounts, so summing nets them out.
            SUM(t.amount) AS total
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       JOIN plaid_items i ON i.id = a.plaid_item_id
      WHERE i.user_id = ?1
        AND t.date BETWEEN ?2 AND ?3
        AND t.is_transfer = 0
      GROUP BY t.category_assigned, t.is_income`,
  )
    .bind(userId, period.start, period.end)
    .all<{ category: Category | null; is_income: number; count: number; total: number }>();

  const spent = zeroTotals();
  let income = 0;
  const uncategorized = { count: 0, amount: 0 };

  for (const row of results ?? []) {
    const total = Number(row.total ?? 0);
    if (row.is_income === 1) {
      // Money in is negative under Plaid's sign convention.
      income += -total;
    } else if (row.category) {
      spent[row.category] = round2(spent[row.category] + total);
    } else {
      uncategorized.count += Number(row.count ?? 0);
      uncategorized.amount = round2(uncategorized.amount + total);
    }
  }

  return { spent, income: round2(income), uncategorized };
}

/** Custom targets saved for this period, if the user set any. */
async function customTargets(env: Env, userId: string, period: Period): Promise<CategoryTotals | null> {
  const row = await env.DB.prepare(
    `SELECT needs_target, wants_target, debt_savings_target
       FROM budgets WHERE user_id = ?1 AND period_start = ?2`,
  )
    .bind(userId, period.start)
    .first<{ needs_target: number; wants_target: number; debt_savings_target: number }>();
  if (!row) return null;
  return {
    needs: row.needs_target,
    wants: row.wants_target,
    debt_savings: row.debt_savings_target,
  };
}

export async function buildSummary(
  env: Env,
  user: UserRow,
  period: Period,
  todayISO: string,
): Promise<BudgetSummary> {
  const { spent, income, uncategorized } = await categoryTotals(env, user.id, period);
  const expected = expectedIncome(user, period, income);

  const custom = await customTargets(env, user.id, period);
  const targets: CategoryTotals = custom ?? {
    needs: round2(expected * DEFAULT_SPLIT.needs),
    wants: round2(expected * DEFAULT_SPLIT.wants),
    debt_savings: round2(expected * DEFAULT_SPLIT.debt_savings),
  };

  const remaining: CategoryTotals = {
    needs: round2(targets.needs - spent.needs),
    wants: round2(targets.wants - spent.wants),
    debt_savings: round2(targets.debt_savings - spent.debt_savings),
  };

  const share = (value: number) => (expected > 0 ? round2((value / expected) * 100) : 0);
  const daysTotal = daysBetween(period.start, period.end) + 1;
  // Today still counts as a day you can spend on.
  const daysRemaining = Math.max(0, Math.min(daysTotal, daysBetween(todayISO, period.end) + 1));

  return {
    period: { ...period, days_total: daysTotal, days_remaining: daysRemaining },
    income: { expected, actual: income },
    targets,
    spent,
    remaining,
    percent_of_income: {
      needs: share(spent.needs),
      wants: share(spent.wants),
      debt_savings: share(spent.debt_savings),
    },
    uncategorized,
    safe_to_spend: remaining.wants,
    safe_to_spend_per_day: daysRemaining > 0 ? round2(remaining.wants / daysRemaining) : 0,
    targets_source: custom ? 'custom' : 'default_50_30_20',
  };
}

/** Biggest merchants in a period, used to give the AI something concrete. */
export async function topMerchants(
  env: Env,
  userId: string,
  period: Period,
  limit = 8,
): Promise<{ merchant: string; amount: number; category: Category }[]> {
  const { results } = await env.DB.prepare(
    `SELECT COALESCE(t.merchant_name, t.name, 'Unknown') AS merchant,
            t.category_assigned AS category,
            SUM(t.amount) AS amount
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       JOIN plaid_items i ON i.id = a.plaid_item_id
      WHERE i.user_id = ?1 AND t.date BETWEEN ?2 AND ?3
        AND t.is_transfer = 0 AND t.is_income = 0 AND t.category_assigned IS NOT NULL
      GROUP BY merchant, t.category_assigned
      HAVING amount > 0
      ORDER BY amount DESC
      LIMIT ?4`,
  )
    .bind(userId, period.start, period.end, limit)
    .all<{ merchant: string; amount: number; category: Category }>();
  return (results ?? []).map((row) => ({ ...row, amount: round2(Number(row.amount)) }));
}
