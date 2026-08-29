import { Hono } from 'hono';
import type { AppBindings } from '../types';
import { notFound } from '../lib/errors';
import { randomId } from '../lib/crypto';
import { isoDate, num, optional, parse, readJson, str } from '../lib/validate';

export const goalRoutes = new Hono<AppBindings>();

goalRoutes.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, name, target_amount, current_amount, target_date, created_at
       FROM goals WHERE user_id = ?1 ORDER BY created_at DESC`,
  )
    .bind(c.get('user').id)
    .all<{ target_amount: number; current_amount: number; target_date: string | null }>();

  const goals = (results ?? []).map((goal) => ({
    ...goal,
    progress:
      goal.target_amount > 0
        ? Math.round((goal.current_amount / goal.target_amount) * 1000) / 10
        : 0,
    remaining: Math.round((goal.target_amount - goal.current_amount) * 100) / 100,
  }));
  return c.json({ goals });
});

goalRoutes.post('/', async (c) => {
  const body = parse(await readJson(c.req.raw), {
    name: str({ min: 1, max: 100 }),
    target_amount: num({ min: 0.01, max: 100_000_000 }),
    current_amount: optional(num({ min: 0, max: 100_000_000 })),
    target_date: optional(isoDate()),
  });

  const id = randomId('gol');
  await c.env.DB.prepare(
    `INSERT INTO goals (id, user_id, name, target_amount, current_amount, target_date)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
  )
    .bind(id, c.get('user').id, body.name, body.target_amount, body.current_amount ?? 0, body.target_date ?? null)
    .run();

  const goal = await c.env.DB.prepare('SELECT * FROM goals WHERE id = ?1').bind(id).first();
  return c.json({ goal }, 201);
});

goalRoutes.patch('/:id', async (c) => {
  const body = parse(await readJson(c.req.raw), {
    name: optional(str({ min: 1, max: 100 })),
    target_amount: optional(num({ min: 0.01, max: 100_000_000 })),
    current_amount: optional(num({ min: 0, max: 100_000_000 })),
    target_date: optional(isoDate()),
  });

  const existing = await c.env.DB.prepare('SELECT id FROM goals WHERE id = ?1 AND user_id = ?2')
    .bind(c.req.param('id'), c.get('user').id)
    .first<{ id: string }>();
  if (!existing) throw notFound('No such goal');

  const updates: string[] = [];
  const values: unknown[] = [];
  for (const [column, value] of Object.entries(body)) {
    if (value === undefined) continue;
    values.push(value);
    updates.push(`${column} = ?${values.length}`);
  }
  if (updates.length > 0) {
    values.push(existing.id);
    await c.env.DB.prepare(`UPDATE goals SET ${updates.join(', ')} WHERE id = ?${values.length}`)
      .bind(...values)
      .run();
  }

  const goal = await c.env.DB.prepare('SELECT * FROM goals WHERE id = ?1').bind(existing.id).first();
  return c.json({ goal });
});

goalRoutes.delete('/:id', async (c) => {
  const result = await c.env.DB.prepare('DELETE FROM goals WHERE id = ?1 AND user_id = ?2')
    .bind(c.req.param('id'), c.get('user').id)
    .run();
  if (!result.meta.changes) throw notFound('No such goal');
  return c.json({ ok: true });
});
