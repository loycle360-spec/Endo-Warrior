import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from './db.js';
import { createApp } from './app.js';

let server;
let base;
const sent = [];
const fakeDelivery = {
  email: async (to, m) => { sent.push({ to, ...m }); return { id: 'e' }; },
  sms: async (to, m) => { sent.push({ to, ...m }); return { id: 's' }; },
};
const db = openDb(':memory:');

before(async () => {
  server = createApp(db, { authMax: 10_000, inviteMax: 10_000, delivery: fakeDelivery }).listen(0);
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
const expireInvitation = (id) =>
  db.prepare('UPDATE invitations SET accept_by = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), id);
const codeFrom = (text) => /Your code: (\S+)/.exec(text)[1];

test('an expired, unused code can be sent again, and the old one stops working', async () => {
  const owner = await register('resend');
  const sup = await register('resend-sup');
  const first = await api('POST', '/api/invitations', {
    token: owner.token,
    body: { relationship: 'partner', channel: 'email', contact: 'a@example.test', categories: ['check_in_status'], expiresAt: inDays(30) },
  });
  const oldCode = codeFrom(sent.at(-1).text);
  expireInvitation(first.body.invitationId);

  const again = await api('POST', `/api/invitations/${first.body.invitationId}/resend`, {
    token: owner.token,
    body: { channel: 'email', contact: 'a@example.test', expiresAt: inDays(30) },
  });
  assert.equal(again.status, 201);
  assert.equal(again.body.delivery, 'sent');
  const newCode = codeFrom(sent.at(-1).text);
  assert.notEqual(newCode, oldCode);

  assert.equal((await api('POST', '/api/invitations/accept', { token: sup.token, body: { token: oldCode } })).status, 410);
  assert.equal((await api('POST', '/api/invitations/accept', { token: sup.token, body: { token: newCode } })).status, 200);
});

test('a code that has not expired yet cannot be resent', async () => {
  const owner = await register('early');
  const inv = await api('POST', '/api/invitations', {
    token: owner.token,
    body: { relationship: 'friend', channel: 'none', categories: ['check_in_status'], expiresAt: inDays(30) },
  });
  const res = await api('POST', `/api/invitations/${inv.body.invitationId}/resend`, {
    token: owner.token,
    body: { channel: 'none', expiresAt: inDays(30) },
  });
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'still_valid');
});

test('a code that was already accepted cannot be resent', async () => {
  const owner = await register('used');
  const sup = await register('used-sup');
  const inv = await api('POST', '/api/invitations', {
    token: owner.token,
    body: { relationship: 'friend', channel: 'none', categories: ['check_in_status'], expiresAt: inDays(30) },
  });
  await api('POST', '/api/invitations/accept', { token: sup.token, body: { token: inv.body.token } });
  expireInvitation(inv.body.invitationId);
  const res = await api('POST', `/api/invitations/${inv.body.invitationId}/resend`, {
    token: owner.token,
    body: { channel: 'none', expiresAt: inDays(30) },
  });
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'not_resendable');
});

test('only the owner can resend a code', async () => {
  const owner = await register('own');
  const stranger = await register('stranger');
  const inv = await api('POST', '/api/invitations', {
    token: owner.token,
    body: { relationship: 'friend', channel: 'none', categories: ['check_in_status'], expiresAt: inDays(30) },
  });
  expireInvitation(inv.body.invitationId);
  const res = await api('POST', `/api/invitations/${inv.body.invitationId}/resend`, {
    token: stranger.token,
    body: { channel: 'none', expiresAt: inDays(30) },
  });
  assert.equal(res.status, 404);
});

test('resending by text needs the number again, because the full number is not kept', async () => {
  const owner = await register('nonum');
  const inv = await api('POST', '/api/invitations', {
    token: owner.token,
    body: { relationship: 'family', channel: 'none', categories: ['check_in_status'], expiresAt: inDays(30) },
  });
  expireInvitation(inv.body.invitationId);
  const noNumber = await api('POST', `/api/invitations/${inv.body.invitationId}/resend`, {
    token: owner.token,
    body: { channel: 'sms', expiresAt: inDays(30) },
  });
  assert.equal(noNumber.status, 400);
  assert.equal(noNumber.body.error, 'invalid_contact');
  const withNumber = await api('POST', `/api/invitations/${inv.body.invitationId}/resend`, {
    token: owner.token,
    body: { channel: 'sms', contact: '082 123 4567', expiresAt: inDays(30) },
  });
  assert.equal(withNumber.status, 201);
  assert.equal(sent.at(-1).to, '+27821234567');
});

test('if the access end date has passed, a new one must be chosen', async () => {
  const owner = await register('dates');
  const inv = await api('POST', '/api/invitations', {
    token: owner.token,
    body: { relationship: 'friend', channel: 'none', categories: ['check_in_status'], expiresAt: inDays(1) },
  });
  expireInvitation(inv.body.invitationId);
  db.prepare('UPDATE invitations SET grant_expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), inv.body.invitationId);
  const noDate = await api('POST', `/api/invitations/${inv.body.invitationId}/resend`, {
    token: owner.token,
    body: { channel: 'none' },
  });
  assert.equal(noDate.status, 400);
  assert.equal(noDate.body.error, 'invalid_expiry');
  const withDate = await api('POST', `/api/invitations/${inv.body.invitationId}/resend`, {
    token: owner.token,
    body: { channel: 'none', expiresAt: inDays(14) },
  });
  assert.equal(withDate.status, 201);
});

test('the owner list marks expired codes as resendable', async () => {
  const owner = await register('flag');
  const inv = await api('POST', '/api/invitations', {
    token: owner.token,
    body: { relationship: 'friend', channel: 'none', categories: ['check_in_status'], expiresAt: inDays(30) },
  });
  expireInvitation(inv.body.invitationId);
  const list = await api('GET', '/api/invitations', { token: owner.token });
  const row = list.body.invitations.find((i) => i.id === inv.body.invitationId);
  assert.equal(row.status, 'expired');
  assert.equal(row.canResend, true);
});
