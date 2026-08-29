import type { MiddlewareHandler } from 'hono';
import type { AppBindings } from '../types';
import { verifyJwt } from '../lib/jwt';
import { unauthorized } from '../lib/errors';

export const REVOKED_PREFIX = 'revoked:';

/** Requires a valid `Authorization: Bearer <jwt>` and puts the user on the context. */
export const requireAuth: MiddlewareHandler<AppBindings> = async (c, next) => {
  const header = c.req.header('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) throw unauthorized('Missing bearer token');

  const payload = await verifyJwt(token, c.env.JWT_SECRET);
  if (!payload) throw unauthorized('Invalid or expired token');

  // Logout writes the token id here; KV's 1k writes/day is plenty because we
  // only write on explicit logout, never on login.
  if (await c.env.SESSIONS.get(REVOKED_PREFIX + payload.jti)) {
    throw unauthorized('Session has been revoked');
  }

  c.set('user', { id: payload.sub, email: payload.email });
  await next();
};
