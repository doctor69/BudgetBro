/**
 * Minimal HS256 JWT. Workers has no Node crypto, and pulling a JWT library in
 * for two functions is not worth the dependency -- HMAC via WebCrypto is a
 * dozen lines and is the whole spec surface we use.
 */
import { base64UrlDecode, base64UrlEncode, timingSafeEqual } from './crypto';

export interface JwtPayload {
  sub: string;
  email: string;
  /** Token id, so a logout can add it to the KV revocation list. */
  jti: string;
  iat: number;
  exp: number;
}

const enc = new TextEncoder();

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export async function signJwt(
  payload: Omit<JwtPayload, 'iat' | 'exp' | 'jti'> & Partial<Pick<JwtPayload, 'jti'>>,
  secret: string,
  ttlSeconds: number,
): Promise<{ token: string; payload: JwtPayload }> {
  const now = Math.floor(Date.now() / 1000);
  const full: JwtPayload = {
    ...payload,
    jti: payload.jti ?? crypto.randomUUID(),
    iat: now,
    exp: now + ttlSeconds,
  };
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(full));
  const data = `${header}.${body}`;
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(data));
  return { token: `${data}.${base64UrlEncode(signature)}`, payload: full };
}

/** Returns the payload, or null if the token is malformed, forged or expired. */
export async function verifyJwt(token: string, secret: string): Promise<JwtPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, signature] = parts as [string, string, string];

  const expected = base64UrlEncode(
    await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(`${header}.${body}`)),
  );
  if (!timingSafeEqual(expected, signature)) return null;

  let payload: JwtPayload;
  try {
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(body)));
  } catch {
    return null;
  }
  if (typeof payload?.sub !== 'string' || typeof payload?.exp !== 'number') return null;
  if (payload.exp <= Math.floor(Date.now() / 1000)) return null;
  return payload;
}
