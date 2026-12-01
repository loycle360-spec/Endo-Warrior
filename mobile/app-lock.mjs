const MAX_PIN_ATTEMPTS = 5;
const PIN_COOLDOWN_MS = 30_000;

/** @param {string} mode */
export function needsPinFor(mode) {
  return mode === 'pin' || mode === 'both';
}

/** @param {string} mode */
export function needsBiometricsFor(mode) {
  return mode === 'biometric' || mode === 'both';
}

/** @param {unknown} value */
export function isValidPin(value) {
  return typeof value === 'string' && /^[0-9]{6}$/.test(value);
}

/**
 * A malformed record must fail closed rather than reset the attempt count.
 * @param {string | null} stored
 * @returns {{failures: number, blockedUntil: number}}
 */
export function readPinRetry(stored) {
  if (stored === null) return { failures: 0, blockedUntil: 0 };

  const state = JSON.parse(stored);
  if (!Number.isInteger(state?.failures) || state.failures < 0 ||
      state.failures >= MAX_PIN_ATTEMPTS ||
      !Number.isSafeInteger(state.blockedUntil) || state.blockedUntil < 0) {
    throw new Error('Invalid PIN retry state');
  }
  return state;
}

/**
 * @param {{failures: number, blockedUntil: number}} retry
 * @param {string} pin
 * @param {string} expectedPin
 * @param {number} now
 * @returns {{status: 'cooldown' | 'invalid' | 'verified'} |
 *   {status: 'incorrect', retry: {failures: number, blockedUntil: number}}}
 */
export function checkPinAttempt(retry, pin, expectedPin, now) {
  if (now < retry.blockedUntil) return { status: 'cooldown' };
  if (!isValidPin(pin)) return { status: 'invalid' };
  if (pin === expectedPin) return { status: 'verified' };

  const failures = retry.failures + 1;
  const blocked = failures >= MAX_PIN_ATTEMPTS;
  return {
    status: 'incorrect',
    retry: {
      failures: blocked ? 0 : failures,
      blockedUntil: blocked ? now + PIN_COOLDOWN_MS : 0,
    },
  };
}
