import { Hono } from 'hono';
import type { AppBindings } from '../types';
import { notFound } from '../lib/errors';
import { toISODate } from '../lib/dates';
import { loadUser } from '../services/budget';
import { generateInsight, lastWeek, type InsightRow } from '../services/insights';

export const insightRoutes = new Hono<AppBindings>();

/**
 * Latest stored insights. `?refresh=true` regenerates the current week on
 * demand -- useful before the Monday cron has run for a brand new account.
 */
insightRoutes.get('/', async (c) => {
  const user = await loadUser(c.env, c.get('user').id);
  if (!user) throw notFound('User not found');

  if (c.req.query('refresh') === 'true') {
    const generated = await generateInsight(c.env, user, lastWeek(toISODate(new Date())), 'weekly');
    if (!generated) {
      return c.json(
        {
          insights: await readInsights(c.env.DB, user.id),
          note: 'Could not generate a fresh insight right now; showing stored ones.',
        },
        200,
      );
    }
  }

  return c.json({ insights: await readInsights(c.env.DB, user.id) });
});

async function readInsights(db: D1Database, userId: string): Promise<InsightRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, period, period_start, period_end, summary, highlights, created_at
         FROM insights WHERE user_id = ?1 ORDER BY period_start DESC LIMIT 12`,
    )
    .bind(userId)
    .all<Omit<InsightRow, 'highlights'> & { highlights: string | null }>();

  return (results ?? []).map((row) => ({
    ...row,
    highlights: parseHighlights(row.highlights),
  }));
}

function parseHighlights(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((h): h is string => typeof h === 'string') : [];
  } catch {
    return [];
  }
}
