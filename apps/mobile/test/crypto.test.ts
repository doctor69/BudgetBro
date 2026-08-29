/**
 * Guards the contract between this app and apps/api: both must derive the same
 * verifier for the same password, or nobody can log in. The API suite asserts
 * the identical vector against its WebCrypto implementation.
 *
 * Run with: npm run test --workspace @budgetbro/mobile
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveClientVerifier, verifierSalt } from '../src/crypto.ts';

const KNOWN_ANSWER = 'WGBOTi4hNKDqaxeDxeG7mo2Ek/h5sL05QppF8mMEDTM=';

test('matches the shared known-answer vector', () => {
  assert.equal(deriveClientVerifier('hunter2', 'user@example.com'), KNOWN_ANSWER);
});

test('normalises the email before salting', () => {
  assert.equal(verifierSalt('  User@Example.COM '), 'budgetbro|v1|user@example.com');
  assert.equal(deriveClientVerifier('hunter2', '  User@Example.COM '), KNOWN_ANSWER);
});

test('produces a different verifier for a different account', () => {
  assert.notEqual(deriveClientVerifier('hunter2', 'other@example.com'), KNOWN_ANSWER);
});
