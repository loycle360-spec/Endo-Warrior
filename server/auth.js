import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const SCRYPT = { N: 16384, r: 8, p: 1 };

export const sha256 = (value) => createHash('sha256').update(value).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password, stored) {
  const [alg, saltB64, hashB64] = String(stored).split('$');
  if (alg !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, SCRYPT);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// Fixed-window limiter keyed by IP + route with automatic garbage collection of expired windows.
export function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const nowMs = Date.now();
    if (hits.size > 2000) {
      for (const [k, v] of hits) {
        if (v.reset <= nowMs) hits.delete(k);
      }
    }
    const key = `${req.ip}:${req.path}`;
    let entry = hits.get(key);
    if (!entry || entry.reset <= nowMs) {
      entry = { count: 0, reset: nowMs + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.reset - nowMs) / 1000)));
      return res.status(429).json({ error: 'rate_limited' });
    }
    next();
  };
}
