/**
 * Client-side password stretching.
 *
 * The API is a Cloudflare Worker on the free plan, which allows 10ms of CPU
 * per request -- not enough for a modern password KDF. So the phone does the
 * expensive work: we send a PBKDF2 verifier instead of the password itself.
 * The server salts and hashes that verifier again before storing it.
 *
 * These constants MUST match apps/api/src/lib/crypto.ts. There is a shared
 * known-answer vector in both test suites to keep them honest.
 */
import { pbkdf2 } from '@noble/hashes/pbkdf2';
import { sha256 } from '@noble/hashes/sha2';

export const CLIENT_STRETCH_ITERATIONS = 200_000;

export function verifierSalt(email: string): string {
  return `budgetbro|v1|${email.trim().toLowerCase()}`;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return globalThis.btoa(binary);
}

/**
 * Roughly half a second on a modern phone -- always call it behind a spinner.
 */
export function deriveClientVerifier(password: string, email: string): string {
  const derived = pbkdf2(sha256, password, verifierSalt(email), {
    c: CLIENT_STRETCH_ITERATIONS,
    dkLen: 32,
  });
  return toBase64(derived);
}
