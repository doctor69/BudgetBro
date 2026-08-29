/**
 * WebCrypto helpers. Everything here has to run inside a Cloudflare Worker,
 * which on the free plan gets 10ms of CPU per invocation -- so the server-side
 * password KDF is deliberately cheap and the expensive stretching happens on
 * the client (see `deriveClientVerifier` and docs/AUTH.md).
 */

/** Iterations applied server-side to whatever credential the client sends. */
export const SERVER_HASH_ITERATIONS = 10_000;
/** Iterations a client should apply to the raw password before sending it. */
export const CLIENT_STRETCH_ITERATIONS = 200_000;

const enc = new TextEncoder();

export function randomId(prefix?: string): string {
  const id = crypto.randomUUID();
  return prefix ? `${prefix}_${id}` : id;
}

export function toBase64(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i++) binary += String.fromCharCode(view[i]!);
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function base64UrlEncode(bytes: ArrayBuffer | Uint8Array | string): string {
  const b64 = typeof bytes === 'string' ? btoa(bytes) : toBase64(bytes);
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  return fromBase64(padded + '='.repeat((4 - (padded.length % 4)) % 4));
}

/** Length-independent comparison; avoids leaking hash bytes through timing. */
export function timingSafeEqual(a: string, b: string): boolean {
  const av = enc.encode(a);
  const bv = enc.encode(b);
  let diff = av.length ^ bv.length;
  const len = Math.max(av.length, bv.length);
  for (let i = 0; i < len; i++) diff |= (av[i] ?? 0) ^ (bv[i] ?? 0);
  return diff === 0;
}

async function pbkdf2(
  secret: string,
  salt: Uint8Array,
  iterations: number,
  bits = 256,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    key,
    bits,
  );
  return new Uint8Array(derived);
}

/**
 * What a client should send as `password`: the raw password stretched with a
 * deterministic per-account salt so the plaintext never leaves the device and
 * a stolen database still costs 200k PBKDF2 iterations per guess.
 */
export async function deriveClientVerifier(password: string, email: string): Promise<string> {
  const salt = enc.encode(`budgetbro|v1|${email.trim().toLowerCase()}`);
  return toBase64(await pbkdf2(password, salt, CLIENT_STRETCH_ITERATIONS));
}

/** Stored form: `pbkdf2$<iterations>$<salt-b64>$<hash-b64>`. */
export async function hashPassword(credential: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(credential, salt, SERVER_HASH_ITERATIONS);
  return `pbkdf2$${SERVER_HASH_ITERATIONS}$${toBase64(salt)}$${toBase64(hash)}`;
}

export async function verifyPassword(credential: string, stored: string): Promise<boolean> {
  const [scheme, iterations, salt, hash] = stored.split('$');
  if (scheme !== 'pbkdf2' || !iterations || !salt || !hash) return false;
  const rounds = Number.parseInt(iterations, 10);
  if (!Number.isFinite(rounds) || rounds <= 0) return false;
  const candidate = await pbkdf2(credential, fromBase64(salt), rounds);
  return timingSafeEqual(toBase64(candidate), hash);
}

async function aesKey(base64Key: string): Promise<CryptoKey> {
  const raw = fromBase64(base64Key);
  if (raw.length !== 32) {
    throw new Error('ENCRYPTION_KEY must be 32 raw bytes, base64 encoded');
  }
  return crypto.subtle.importKey('raw', raw as BufferSource, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

/** AES-256-GCM. Output is base64(iv[12] || ciphertext || tag). */
export async function encryptSecret(plaintext: string, base64Key: string): Promise<string> {
  const key = await aesKey(base64Key);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plaintext)),
  );
  const packed = new Uint8Array(iv.length + ciphertext.length);
  packed.set(iv, 0);
  packed.set(ciphertext, iv.length);
  return toBase64(packed);
}

export async function decryptSecret(packedBase64: string, base64Key: string): Promise<string> {
  const key = await aesKey(base64Key);
  const packed = fromBase64(packedBase64);
  const iv = packed.subarray(0, 12);
  const ciphertext = packed.subarray(12);
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ciphertext as BufferSource,
  );
  return new TextDecoder().decode(plaintext);
}
