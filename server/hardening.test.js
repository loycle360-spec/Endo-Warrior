import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from './db.js';
import { createApp } from './app.js';

let server;
let base;

before(async () => {
  server = createApp(openDb(':memory:'), { allowedOrigins: ['http://localhost:8080'] }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

test('security headers are present and framework fingerprint is absent', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(res.headers.get('content-security-policy'));
});

test('CORS reflects only explicitly allowed origins', async () => {
  const allowed = await fetch(`${base}/api/health`, { headers: { origin: 'http://localhost:8080' } });
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:8080');

  const denied = await fetch(`${base}/api/health`, { headers: { origin: 'https://untrusted.example' } });
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
});

test('malformed JSON is rejected with a controlled 400 response', async () => {
  const res = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"email":',
  });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'invalid_json' });
});

test('JSON payloads above the configured limit are rejected with 413', async () => {
  const res = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ padding: 'x'.repeat(17 * 1024) }),
  });
  assert.equal(res.status, 413);
  assert.deepEqual(await res.json(), { error: 'payload_too_large' });
});

test('login attempts are rate limited with a consistent error response', async () => {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const res = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'unknown@example.test', password: 'incorrect password' }),
    });
    assert.equal(res.status, 401);
  }

  const limited = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'unknown@example.test', password: 'incorrect password' }),
  });
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { error: 'rate_limited' });
  assert.ok(limited.headers.has('retry-after'));
});
