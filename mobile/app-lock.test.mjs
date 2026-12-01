import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkPinAttempt, readPinRetry } from './app-lock.mjs';

test('five incorrect PINs start a cooldown that survives reloading secure storage', () => {
  const now = 1_000;
  let stored = null;
  for (let count = 0; count < 5; count++) {
    const result = checkPinAttempt(readPinRetry(stored), '123456', '002234', now);
    assert.equal(result.status, 'incorrect');
    stored = JSON.stringify(result.retry);
    if (count < 4) assert.equal(result.retry.blockedUntil, 0);
  }
  const restarted = readPinRetry(stored);
  assert.equal(checkPinAttempt(restarted, '002234', '002234', now + 29_999).status, 'cooldown');
  assert.equal(checkPinAttempt(restarted, '002234', '002234', now + 30_000).status, 'verified');
  assert.equal(checkPinAttempt(restarted, '123456', '002234', now + 30_000).retry.failures, 1);
});

test('incomplete PIN entries do not count as guesses', () => {
  assert.equal(checkPinAttempt(readPinRetry(null), '001', '002234', 0).status, 'invalid');
});

test('invalid persisted retry records are rejected', () => {
  for (const value of ['null', '{}', '{"failures":5,"blockedUntil":0}', '{"failures":0,"blockedUntil":-1}']) {
    assert.throws(() => readPinRetry(value), /Invalid PIN retry state/);
  }
});
