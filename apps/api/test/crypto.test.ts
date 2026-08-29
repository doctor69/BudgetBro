import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import {
  decryptSecret,
  deriveClientVerifier,
  encryptSecret,
  hashPassword,
  timingSafeEqual,
  verifyPassword,
} from '../src/lib/crypto';
import { signJwt, verifyJwt } from '../src/lib/jwt';

describe('password hashing', () => {
  it('verifies a correct credential and rejects a wrong one', async () => {
    const stored = await hashPassword('correct-horse-battery');
    expect(await verifyPassword('correct-horse-battery', stored)).toBe(true);
    expect(await verifyPassword('correct-horse-batteryy', stored)).toBe(false);
  });

  it('salts each hash so identical passwords do not collide', async () => {
    expect(await hashPassword('same')).not.toBe(await hashPassword('same'));
  });

  it('rejects a malformed stored hash rather than throwing', async () => {
    expect(await verifyPassword('x', 'garbage')).toBe(false);
    expect(await verifyPassword('x', 'pbkdf2$notanumber$aaaa$bbbb')).toBe(false);
  });

  it('matches the shared known-answer vector', async () => {
    // apps/mobile/test/crypto.test.ts asserts this exact value against its
    // @noble/hashes implementation. If one side changes, logins break.
    expect(await deriveClientVerifier('hunter2', 'user@example.com')).toBe(
      'WGBOTi4hNKDqaxeDxeG7mo2Ek/h5sL05QppF8mMEDTM=',
    );
  });

  it('derives a stable client verifier per email', async () => {
    const a = await deriveClientVerifier('hunter2', 'User@Example.com');
    const b = await deriveClientVerifier('hunter2', 'user@example.com');
    const c = await deriveClientVerifier('hunter2', 'other@example.com');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe('timingSafeEqual', () => {
  it('compares content, not length shortcuts', () => {
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
    expect(timingSafeEqual('abc', 'abd')).toBe(false);
    expect(timingSafeEqual('abc', 'abcd')).toBe(false);
    expect(timingSafeEqual('', '')).toBe(true);
  });
});

describe('access token encryption', () => {
  it('round-trips a Plaid access token', async () => {
    const token = 'access-production-0000-1111-2222';
    const packed = await encryptSecret(token, env.ENCRYPTION_KEY);
    expect(packed).not.toContain(token);
    expect(await decryptSecret(packed, env.ENCRYPTION_KEY)).toBe(token);
  });

  it('produces a different ciphertext each time', async () => {
    const a = await encryptSecret('same-token', env.ENCRYPTION_KEY);
    const b = await encryptSecret('same-token', env.ENCRYPTION_KEY);
    expect(a).not.toBe(b);
  });

  it('fails closed when the ciphertext is tampered with', async () => {
    const packed = await encryptSecret('secret', env.ENCRYPTION_KEY);
    const bytes = atob(packed).split('');
    bytes[bytes.length - 1] = String.fromCharCode(bytes[bytes.length - 1]!.charCodeAt(0) ^ 0xff);
    await expect(decryptSecret(btoa(bytes.join('')), env.ENCRYPTION_KEY)).rejects.toThrow();
  });

  it('rejects a key that is not 32 bytes', async () => {
    await expect(encryptSecret('x', btoa('too-short'))).rejects.toThrow(/32 raw bytes/);
  });
});

describe('jwt', () => {
  const secret = 'test-secret';

  it('round-trips a payload', async () => {
    const { token } = await signJwt({ sub: 'usr_1', email: 'a@b.com' }, secret, 60);
    const payload = await verifyJwt(token, secret);
    expect(payload?.sub).toBe('usr_1');
    expect(payload?.email).toBe('a@b.com');
    expect(payload?.jti).toBeTruthy();
  });

  it('rejects a token signed with a different secret', async () => {
    const { token } = await signJwt({ sub: 'usr_1', email: 'a@b.com' }, secret, 60);
    expect(await verifyJwt(token, 'other-secret')).toBeNull();
  });

  it('rejects a tampered payload', async () => {
    const { token } = await signJwt({ sub: 'usr_1', email: 'a@b.com' }, secret, 60);
    const [header, , signature] = token.split('.');
    const forged = btoa(JSON.stringify({ sub: 'usr_2', email: 'a@b.com', exp: 9e9 }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(await verifyJwt(`${header}.${forged}.${signature}`, secret)).toBeNull();
  });

  it('rejects an expired token', async () => {
    const { token } = await signJwt({ sub: 'usr_1', email: 'a@b.com' }, secret, -1);
    expect(await verifyJwt(token, secret)).toBeNull();
  });

  it('rejects malformed tokens', async () => {
    expect(await verifyJwt('not-a-jwt', secret)).toBeNull();
    expect(await verifyJwt('a.b', secret)).toBeNull();
  });
});
