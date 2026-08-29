import { Hono } from 'hono';
import type { AppBindings } from '../types';
import { PAY_SCHEDULE_TYPES } from '../types';
import { hashPassword, randomId, verifyPassword } from '../lib/crypto';
import { signJwt, verifyJwt } from '../lib/jwt';
import { conflict, unauthorized } from '../lib/errors';
import { email as emailCheck, isoDate, num, oneOf, optional, parse, readJson, str } from '../lib/validate';
import { requireAuth, REVOKED_PREFIX } from '../middleware/auth';

/** 30 days: long enough that a phone app rarely re-prompts, short enough to age out. */
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;

export const authRoutes = new Hono<AppBindings>();

/**
 * `password` is treated as an opaque credential -- the mobile client sends a
 * PBKDF2-stretched verifier rather than the raw password. See docs/AUTH.md.
 */
authRoutes.post('/signup', async (c) => {
  const body = parse(await readJson(c.req.raw), {
    email: emailCheck(),
    password: str({ min: 8, max: 512, trim: false }),
    pay_schedule_type: optional(oneOf(PAY_SCHEDULE_TYPES)),
    pay_amount: optional(num({ min: 0, max: 10_000_000 })),
    pay_anchor_date: optional(isoDate()),
  });

  const existing = await c.env.DB.prepare('SELECT id FROM users WHERE lower(email) = ?1')
    .bind(body.email)
    .first<{ id: string }>();
  if (existing) throw conflict('An account with that email already exists', 'email_taken');

  const id = randomId('usr');
  await c.env.DB.prepare(
    `INSERT INTO users (id, email, password_hash, pay_schedule_type, pay_amount, pay_anchor_date)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
  )
    .bind(
      id,
      body.email,
      await hashPassword(body.password),
      body.pay_schedule_type ?? 'biweekly',
      body.pay_amount ?? null,
      body.pay_anchor_date ?? null,
    )
    .run();

  const { token } = await signJwt({ sub: id, email: body.email }, c.env.JWT_SECRET, TOKEN_TTL_SECONDS);
  return c.json({ token, user: { id, email: body.email } }, 201);
});

authRoutes.post('/login', async (c) => {
  const body = parse(await readJson(c.req.raw), {
    email: emailCheck(),
    password: str({ min: 1, max: 512, trim: false }),
  });

  const user = await c.env.DB.prepare(
    'SELECT id, email, password_hash FROM users WHERE lower(email) = ?1',
  )
    .bind(body.email)
    .first<{ id: string; email: string; password_hash: string }>();

  // Same error either way so the endpoint does not confirm which emails exist.
  if (!user || !(await verifyPassword(body.password, user.password_hash))) {
    throw unauthorized('Incorrect email or password');
  }

  const { token } = await signJwt(
    { sub: user.id, email: user.email },
    c.env.JWT_SECRET,
    TOKEN_TTL_SECONDS,
  );
  return c.json({ token, user: { id: user.id, email: user.email } });
});

/** Revokes the presented token by parking its id in KV until it would expire. */
authRoutes.post('/logout', async (c) => {
  const header = c.req.header('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const payload = token ? await verifyJwt(token, c.env.JWT_SECRET) : null;
  if (payload) {
    const ttl = Math.max(60, payload.exp - Math.floor(Date.now() / 1000));
    await c.env.SESSIONS.put(REVOKED_PREFIX + payload.jti, '1', { expirationTtl: ttl });
  }
  return c.json({ ok: true });
});

authRoutes.get('/me', requireAuth, async (c) => {
  const user = await c.env.DB.prepare(
    `SELECT id, email, pay_schedule_type, pay_amount, pay_anchor_date, created_at
       FROM users WHERE id = ?1`,
  )
    .bind(c.get('user').id)
    .first();
  return c.json({ user });
});

/** Paycheck settings drive every budget period, so they get their own endpoint. */
authRoutes.patch('/me', requireAuth, async (c) => {
  const body = parse(await readJson(c.req.raw), {
    pay_schedule_type: optional(oneOf(PAY_SCHEDULE_TYPES)),
    pay_amount: optional(num({ min: 0, max: 10_000_000 })),
    pay_anchor_date: optional(isoDate()),
  });

  const updates: string[] = [];
  const values: unknown[] = [];
  for (const [column, value] of Object.entries(body)) {
    if (value === undefined) continue;
    values.push(value);
    updates.push(`${column} = ?${values.length}`);
  }
  if (updates.length > 0) {
    values.push(c.get('user').id);
    await c.env.DB.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?${values.length}`)
      .bind(...values)
      .run();
  }

  const user = await c.env.DB.prepare(
    `SELECT id, email, pay_schedule_type, pay_amount, pay_anchor_date, created_at
       FROM users WHERE id = ?1`,
  )
    .bind(c.get('user').id)
    .first();
  return c.json({ user });
});
