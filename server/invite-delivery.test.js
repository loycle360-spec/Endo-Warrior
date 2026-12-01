import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from './db.js';
import { createApp } from './app.js';

let db;
let server;
let base;
const sent = [];
let failSms = false;
const fakeDelivery = {
  email: async (to, m) => { sent.push({ channel: 'email', to, ...m }); return { id: 'e' }; },
  sms: async (to, m) => {
    if (failSms) throw Object.assign(new Error('boom'), { code: 'twilio_500' });
    sent.push({ channel: 'sms', to, ...m });
    return { id: 's' };
  },
};

before(async () => {
  db = openDb(':memory:');
  server = createApp(db, { authMax: 10_000, inviteMax: 10_000, delivery: fakeDelivery, dailyDeliveryCap: 10 }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

async function api(method, path, { token, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

let counter = 0;
async function register(label) {
  counter += 1;
  const res = await api('POST', '/api/auth/register', {
    body: { email: `${label}${counter}@example.test`, password: 'correct horse battery', displayName: `Owner ${label}` },
  });
  return { id: res.body.user.id, token: res.body.token };
}
const inDays = (d) => new Date(Date.now() + d * 864e5).toISOString();
const codeIn = (text) => /Code: (\S+)|Your code: (\S+)/.exec(text).slice(1).find(Boolean);

test('an emailed code is never shown to the owner and works for the supporter', async () => {
  const owner = await register('mail');
  const sup = await register('mail-sup');
  const before = sent.length;
  const res = await api('POST', '/api/invitations', {
    token: owner.token,
    body: { relationship: 'partner', channel: 'email', contact: 'Thandi@Example.test', categories: ['check_in_status'], expiresAt: inDays(30) },
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.delivery, 'sent');
  assert.equal(res.body.token, undefined, 'owner does not receive the code');
  assert.equal(sent.length, before + 1);
  const msg = sent.at(-1);
  assert.equal(msg.to, 'Thandi@Example.test');
  const code = codeIn(msg.text);
  const acc = await api('POST', '/api/invitations/accept', { token: sup.token, body: { token: code } });
  assert.equal(acc.status, 200);
});

test('a texted code goes to a normalised South African number', async () => {
  const owner = await register('sms');
  const res = await api('POST', '/api/invitations', {
    token: owner.token,
    body: { relationship: 'family', channel: 'sms', contact: '082 123 4567', categories: ['check_in_status'], expiresAt: inDays(30) },
  });
  assert.equal(res.body.delivery, 'sent');
  assert.equal(sent.at(-1).to, '+27821234567');
  assert.equal(res.body.contact, '+27 ** *** 4567', 'only the masked number is returned');
});

test('invalid addresses and numbers are refused before anything is sent', async () => {
  const owner = await register('bad');
  const before = sent.length;
  const e = await api('POST', '/api/invitations', {
    token: owner.token,
    body: { relationship: 'friend', channel: 'email', contact: 'not-an-email', categories: ['check_in_status'], expiresAt: inDays(30) },
  });
  assert.equal(e.status, 400);
  assert.equal(e.body.error, 'invalid_contact');
  const s = await api('POST', '/api/invitations', {
    token: owner.token,
    body: { relationship: 'friend', channel: 'sms', contact: '123', categories: ['check_in_status'], expiresAt: inDays(30) },
  });
  assert.equal(s.body.error, 'invalid_contact');
  assert.equal(sent.length, before);
});

test('if sending fails, the owner gets the code to pass on, and it still works', async () => {
  const owner = await register('fail');
  const sup = await register('fail-sup');
  failSms = true;
  try {
    const res = await api('POST', '/api/invitations', {
      token: owner.token,
      body: { relationship: 'friend', channel: 'sms', contact: '0821234567', categories: ['check_in_status'], expiresAt: inDays(30) },
    });
    assert.equal(res.body.delivery, 'failed');
    assert.ok(res.body.token, 'code returned because it was not sent');
    const acc = await api('POST', '/api/invitations/accept', { token: sup.token, body: { token: res.body.token } });
    assert.equal(acc.status, 200);
  } finally {
    failSms = false;
  }
});

test('choosing "show me the code" sends nothing and returns the code', async () => {
  const owner = await register('none');
  const before = sent.length;
  const res = await api('POST', '/api/invitations', {
    token: owner.token,
    body: { relationship: 'carer', channel: 'none', categories: ['check_in_status'], expiresAt: inDays(30) },
  });
  assert.equal(res.body.delivery, 'not_sent');
  assert.ok(res.body.token);
  assert.equal(sent.length, before);
});

test('without a configured provider, sending is refused with a clear message', async () => {
  const bare = createApp(openDb(':memory:'), { authMax: 10_000, inviteMax: 10_000 }).listen(0);
  await new Promise((resolve) => bare.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${bare.address().port}`;
    const reg = await fetch(url + '/api/auth/register', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'bare@example.test', password: 'correct horse battery', displayName: 'Bare' }),
    });
    const { token } = await reg.json();
    const res = await fetch(url + '/api/invitations', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ relationship: 'partner', channel: 'email', contact: 'a@b.test', categories: ['check_in_status'], expiresAt: inDays(30) }),
    });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, 'delivery_unavailable');
  } finally {
    bare.close();
  }
});

test('each owner can send at most 10 codes a day', async () => {
  const owner = await register('cap');
  for (let i = 0; i < 10; i += 1) {
    const r = await api('POST', '/api/invitations', {
      token: owner.token,
      body: { relationship: 'friend', channel: 'email', contact: `p${i}@example.test`, categories: ['check_in_status'], expiresAt: inDays(30) },
    });
    assert.equal(r.status, 201);
  }
  const over = await api('POST', '/api/invitations', {
    token: owner.token,
    body: { relationship: 'friend', channel: 'email', contact: 'extra@example.test', categories: ['check_in_status'], expiresAt: inDays(30) },
  });
  assert.equal(over.status, 429);
  assert.equal(over.body.error, 'delivery_limit');
});

test('the owner sees the masked contact and delivery status, never the full address', async () => {
  const owner = await register('list');
  await api('POST', '/api/invitations', {
    token: owner.token,
    body: { relationship: 'partner', channel: 'email', contact: 'secret.person@example.test', categories: ['check_in_status'], expiresAt: inDays(30) },
  });
  const list = await api('GET', '/api/invitations', { token: owner.token });
  const json = JSON.stringify(list.body);
  assert.equal(json.includes('secret.person'), false);
  const inv = list.body.invitations[0];
  assert.equal(inv.contact, 's***@example.test');
  assert.deepEqual(inv.delivery, { channel: 'email', status: 'sent' });
});
