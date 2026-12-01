import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from './db.js';
import { createApp } from './app.js';

let db;
let server;
let base;

before(async () => {
  db = openDb(':memory:');
  server = createApp(db, { authMax: 10_000, inviteMax: 10_000 }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

async function api(method, path, { token, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

let counter = 0;
async function register(label) {
  counter += 1;
  const res = await api('POST', '/api/auth/register', {
    body: { email: `${label}${counter}@example.test`, password: 'correct horse battery', displayName: label },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { id: res.body.user.id, token: res.body.token };
}

const inDays = (d) => new Date(Date.now() + d * 864e5).toISOString();

async function invite(owner, categories, overrides = {}) {
  const res = await api('POST', '/api/invitations', {
    token: owner.token,
    body: { relationship: 'partner', contact: 'friend@example.test', categories, expiresAt: inDays(30), ...overrides },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

async function pairActive(owner, supporter, categories) {
  const inv = await invite(owner, categories);
  const acc = await api('POST', '/api/invitations/accept', { token: supporter.token, body: { token: inv.token } });
  assert.equal(acc.status, 200, JSON.stringify(acc.body));
  const act = await api('POST', `/api/invitations/${inv.invitationId}/activate`, { token: owner.token });
  assert.equal(act.status, 200, JSON.stringify(act.body));
  return inv;
}

test('register, login, and reject wrong passwords', async () => {
  const user = await register('login');
  const ok = await api('POST', '/api/auth/login', { body: { email: `login${counter}@example.test`, password: 'correct horse battery' } });
  assert.equal(ok.status, 200);
  const bad = await api('POST', '/api/auth/login', { body: { email: `login${counter}@example.test`, password: 'wrong password!!' } });
  assert.equal(bad.status, 401);
  const unknown = await api('POST', '/api/auth/login', { body: { email: 'nobody@example.test', password: 'whatever long pass' } });
  assert.equal(unknown.status, 401);
  assert.ok(user.token);
});

test('passwords must be at least 12 characters', async () => {
  const res = await api('POST', '/api/auth/register', { body: { email: 'short@example.test', password: 'short', displayName: 'S' } });
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'weak_password');
});

test('locked categories can never be invited', async () => {
  const owner = await register('lockedinv');
  for (const category of ['journal_and_symptoms', 'medical_documents', 'live_location']) {
    const res = await api('POST', '/api/invitations', {
      token: owner.token,
      body: { relationship: 'partner', categories: ['check_in_status', category], expiresAt: inDays(30) },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'locked_category');
  }
});

test('unauthenticated requests are refused', async () => {
  const res = await api('GET', '/api/supporters');
  assert.equal(res.status, 401);
});

test('full flow: invite, accept, activate, then read only granted categories', async () => {
  const owner = await register('owner');
  const sup = await register('supporter');
  await api('PUT', '/api/me/status', {
    token: owner.token,
    body: { status: 'flare', need: 'Company', medsTaken: 1, medsTotal: 3, nextAppointmentDate: '2099-01-01', nextAppointmentTime: '09:00' },
  });

  const inv = await invite(owner, ['check_in_status']);
  const before = await api('GET', `/api/shared/${owner.id}/status`, { token: sup.token });
  assert.equal(before.status, 403, 'no access before accepting');

  await api('POST', '/api/invitations/accept', { token: sup.token, body: { token: inv.token } });
  const beforeActivate = await api('GET', `/api/shared/${owner.id}/status`, { token: sup.token });
  assert.equal(beforeActivate.status, 403, 'no access until the owner activates');

  const act = await api('POST', `/api/invitations/${inv.invitationId}/activate`, { token: owner.token });
  assert.equal(act.status, 200);

  const read = await api('GET', `/api/shared/${owner.id}/status`, { token: sup.token });
  assert.equal(read.status, 200);
  assert.equal(read.body.checkIn.status, 'flare');
  assert.equal(read.body.checkIn.need, 'Company');
  assert.equal(read.body.medications, undefined, 'medications not granted');
  assert.equal(read.body.nextAppointment, undefined, 'appointments not granted');
});

test('invitation codes work once and expire after 15 minutes', async () => {
  const owner = await register('single');
  const sup = await register('single-sup');
  const inv = await invite(owner, ['check_in_status']);

  const first = await api('POST', '/api/invitations/accept', { token: sup.token, body: { token: inv.token } });
  assert.equal(first.status, 200);
  const second = await api('POST', '/api/invitations/accept', { token: sup.token, body: { token: inv.token } });
  assert.equal(second.status, 410, 'reuse is refused');

  const owner2 = await register('expiry');
  const sup2 = await register('expiry-sup');
  const inv2 = await invite(owner2, ['check_in_status']);
  db.prepare('UPDATE invitations SET accept_by = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), inv2.invitationId);
  const expired = await api('POST', '/api/invitations/accept', { token: sup2.token, body: { token: inv2.token } });
  assert.equal(expired.status, 410, 'expired code is refused');
});

test('a code cannot be used to invite yourself', async () => {
  const owner = await register('selfinv');
  const inv = await invite(owner, ['check_in_status']);
  const res = await api('POST', '/api/invitations/accept', { token: owner.token, body: { token: inv.token } });
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'cannot_invite_self');
});

test('only the owner can activate an invitation', async () => {
  const owner = await register('activator');
  const sup = await register('activator-sup');
  const stranger = await register('stranger');
  const inv = await invite(owner, ['check_in_status']);
  await api('POST', '/api/invitations/accept', { token: sup.token, body: { token: inv.token } });
  const res = await api('POST', `/api/invitations/${inv.invitationId}/activate`, { token: stranger.token });
  assert.equal(res.status, 404);
});

test('a stranger with no grant reads nothing', async () => {
  const owner = await register('private');
  const stranger = await register('nosy');
  await pairActive(owner, await register('friend'), ['check_in_status']);
  const res = await api('GET', `/api/shared/${owner.id}/status`, { token: stranger.token });
  assert.equal(res.status, 403);
  assert.equal(res.body.error, 'permission_denied');
});

test('toggling a category off hides it immediately', async () => {
  const owner = await register('toggle');
  const sup = await register('toggle-sup');
  await api('PUT', '/api/me/status', { token: owner.token, body: { status: 'okay', medsTaken: 2, medsTotal: 2 } });
  await pairActive(owner, sup, ['check_in_status', 'medication_reminders']);

  let read = await api('GET', `/api/shared/${owner.id}/status`, { token: sup.token });
  assert.ok(read.body.medications);

  const patch = await api('PATCH', `/api/supporters/${sup.id}/grants`, {
    token: owner.token,
    body: { enabled: { medication_reminders: false } },
  });
  assert.equal(patch.status, 200);
  read = await api('GET', `/api/shared/${owner.id}/status`, { token: sup.token });
  assert.equal(read.body.medications, undefined);
  assert.ok(read.body.checkIn);
});

test('sensitive categories cannot be enabled through the grants endpoint', async () => {
  const owner = await register('patchlocked');
  const sup = await register('patchlocked-sup');
  await pairActive(owner, sup, ['check_in_status']);
  const res = await api('PATCH', `/api/supporters/${sup.id}/grants`, {
    token: owner.token,
    body: { enabled: { journal_and_symptoms: true } },
  });
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'locked_category');
});

test('pausing one supporter stops reads; resuming restores them', async () => {
  const owner = await register('pause');
  const sup = await register('pause-sup');
  await pairActive(owner, sup, ['check_in_status']);
  await api('POST', `/api/supporters/${sup.id}/pause`, { token: owner.token });
  assert.equal((await api('GET', `/api/shared/${owner.id}/status`, { token: sup.token })).status, 403);
  await api('POST', `/api/supporters/${sup.id}/resume`, { token: owner.token });
  assert.equal((await api('GET', `/api/shared/${owner.id}/status`, { token: sup.token })).status, 200);
});

test('pausing all sharing overrides every grant', async () => {
  const owner = await register('pauseall');
  const sup = await register('pauseall-sup');
  await pairActive(owner, sup, ['check_in_status']);
  await api('POST', '/api/me/sharing/pause', { token: owner.token });
  assert.equal((await api('GET', `/api/shared/${owner.id}/status`, { token: sup.token })).status, 403);
  await api('POST', '/api/me/sharing/resume', { token: owner.token });
  assert.equal((await api('GET', `/api/shared/${owner.id}/status`, { token: sup.token })).status, 200);
});

test('revocation takes effect on the very next request', async () => {
  const owner = await register('revoke');
  const sup = await register('revoke-sup');
  await pairActive(owner, sup, ['check_in_status']);
  assert.equal((await api('GET', `/api/shared/${owner.id}/status`, { token: sup.token })).status, 200);
  const del = await api('DELETE', `/api/supporters/${sup.id}`, { token: owner.token });
  assert.equal(del.status, 200);
  assert.equal((await api('GET', `/api/shared/${owner.id}/status`, { token: sup.token })).status, 403);
});

test('expired grants stop working even when enabled', async () => {
  const owner = await register('expgrant');
  const sup = await register('expgrant-sup');
  await pairActive(owner, sup, ['check_in_status']);
  db.prepare('UPDATE grants SET valid_until = ? WHERE owner_id = ? AND supporter_id = ?')
    .run(new Date(Date.now() - 1000).toISOString(), owner.id, sup.id);
  assert.equal((await api('GET', `/api/shared/${owner.id}/status`, { token: sup.token })).status, 403);
});

test('severe flare alert is shared only with the alerts category', async () => {
  const owner = await register('alerts');
  const sup = await register('alerts-sup');
  await api('PUT', '/api/me/status', { token: owner.token, body: { severeFlareAt: new Date().toISOString() } });
  await pairActive(owner, sup, ['check_in_status']);
  const res = await api('GET', `/api/shared/${owner.id}/status`, { token: sup.token });
  assert.equal(res.body.severeFlareInLast12Hours, undefined);
});

test('emergency card is visible only during an active, unexpired share', async () => {
  const owner = await register('emergency');
  const sup = await register('emergency-sup');
  await pairActive(owner, sup, ['check_in_status']);
  await api('PUT', '/api/me/emergency-card', {
    token: owner.token,
    body: { card: { name: 'Lo', allergies: 'Penicillin', medications: 'Ibuprofen', contacts: 'Sister 082 000 0000' } },
  });

  assert.equal((await api('GET', `/api/shared/${owner.id}/emergency`, { token: sup.token })).status, 403, 'no share yet');

  const share = await api('POST', '/api/emergency-shares', { token: owner.token, body: { supporterId: sup.id, minutes: 30 } });
  assert.equal(share.status, 201);
  const during = await api('GET', `/api/shared/${owner.id}/emergency`, { token: sup.token });
  assert.equal(during.status, 200);
  assert.equal(during.body.card.allergies, 'Penicillin');

  await api('POST', `/api/emergency-shares/${share.body.id}/end`, { token: owner.token });
  assert.equal((await api('GET', `/api/shared/${owner.id}/emergency`, { token: sup.token })).status, 403, 'ended share');
});

test('emergency shares expire on their own', async () => {
  const owner = await register('emexp');
  const sup = await register('emexp-sup');
  await pairActive(owner, sup, ['check_in_status']);
  const share = await api('POST', '/api/emergency-shares', { token: owner.token, body: { supporterId: sup.id, minutes: 5 } });
  db.prepare('UPDATE emergency_shares SET ends_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), share.body.id);
  assert.equal((await api('GET', `/api/shared/${owner.id}/emergency`, { token: sup.token })).status, 403);
});

test('emergency shares are capped at 120 minutes', async () => {
  const owner = await register('emcap');
  const sup = await register('emcap-sup');
  await pairActive(owner, sup, ['check_in_status']);
  const res = await api('POST', '/api/emergency-shares', { token: owner.token, body: { supporterId: sup.id, minutes: 600 } });
  assert.equal(res.status, 400);
});

test('revoking a supporter ends their emergency share', async () => {
  const owner = await register('emrevoke');
  const sup = await register('emrevoke-sup');
  await pairActive(owner, sup, ['check_in_status']);
  await api('PUT', '/api/me/emergency-card', { token: owner.token, body: { card: { name: 'Lo' } } });
  await api('POST', '/api/emergency-shares', { token: owner.token, body: { supporterId: sup.id, minutes: 60 } });
  await api('DELETE', `/api/supporters/${sup.id}`, { token: owner.token });
  assert.equal((await api('GET', `/api/shared/${owner.id}/emergency`, { token: sup.token })).status, 403);
});

test('every supporter read is recorded in the owner activity log', async () => {
  const owner = await register('audit');
  const sup = await register('audit-sup');
  await pairActive(owner, sup, ['check_in_status']);
  await api('GET', `/api/shared/${owner.id}/status`, { token: sup.token });
  const log = await api('GET', '/api/me/activity', { token: owner.token });
  const events = log.body.activity.map((a) => a.event);
  assert.ok(events.includes('data_viewed'));
  assert.ok(events.includes('access_activated'));
  assert.equal(log.body.activity.find((a) => a.event === 'data_viewed').supporter, 'audit-sup');
});

test('owner cannot change grants for a supporter they do not have', async () => {
  const owner = await register('noone');
  const other = await register('other');
  const sup = await register('noone-sup');
  await pairActive(other, sup, ['check_in_status']);
  const res = await api('PATCH', `/api/supporters/${sup.id}/grants`, {
    token: owner.token,
    body: { enabled: { check_in_status: false } },
  });
  assert.equal(res.status, 404);
});

test('CORS allows only the web app origin; API responses are cross-origin readable', async () => {
  const ok = await fetch(base + '/api/health', { headers: { origin: 'http://localhost:8080' } });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:8080');
  assert.equal(ok.headers.get('cross-origin-resource-policy'), 'cross-origin');
  const other = await fetch(base + '/api/health', { headers: { origin: 'https://evil.example' } });
  assert.equal(other.headers.get('access-control-allow-origin'), null);
  const pre = await fetch(base + '/api/supporters', { method: 'OPTIONS', headers: { origin: 'http://localhost:8080' } });
  assert.equal(pre.status, 204);
});

test('supporters see the people who share with them, with only granted categories', async () => {
  const owner = await register('swm');
  const sup = await register('swm-sup');
  await pairActive(owner, sup, ['check_in_status', 'medication_reminders']);
  const list = await api('GET', '/api/shared-with-me', { token: sup.token });
  assert.equal(list.status, 200);
  const entry = list.body.owners.find((o) => o.ownerId === owner.id);
  assert.deepEqual([...entry.categories].sort(), ['check_in_status', 'medication_reminders']);

  await api('DELETE', `/api/supporters/${sup.id}`, { token: owner.token });
  const after = await api('GET', '/api/shared-with-me', { token: sup.token });
  assert.equal(after.body.owners.find((o) => o.ownerId === owner.id), undefined);
});

test('owner sees invitations move from pending to accepted, then leave the list once active', async () => {
  const owner = await register('invlist');
  const sup = await register('invlist-sup');
  const inv = await invite(owner, ['check_in_status']);
  const find = async () => (await api('GET', '/api/invitations', { token: owner.token })).body.invitations.find((i) => i.id === inv.invitationId);
  assert.equal((await find()).status, 'pending');
  await api('POST', '/api/invitations/accept', { token: sup.token, body: { token: inv.token } });
  assert.equal((await find()).status, 'accepted');
  await api('POST', `/api/invitations/${inv.invitationId}/activate`, { token: owner.token });
  assert.equal(await find(), undefined);
});

test('an unused code past its window is listed as expired', async () => {
  const owner = await register('invexp');
  const inv = await invite(owner, ['check_in_status']);
  db.prepare('UPDATE invitations SET accept_by = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), inv.invitationId);
  const list = await api('GET', '/api/invitations', { token: owner.token });
  assert.equal(list.body.invitations.find((i) => i.id === inv.invitationId).status, 'expired');
});

test('owner lists active emergency shares and can end them', async () => {
  const owner = await register('emlist');
  const sup = await register('emlist-sup');
  await pairActive(owner, sup, ['check_in_status']);
  const share = await api('POST', '/api/emergency-shares', { token: owner.token, body: { supporterId: sup.id, minutes: 15 } });
  const listed = await api('GET', '/api/me/emergency-shares', { token: owner.token });
  assert.equal(listed.body.shares.length, 1);
  assert.equal(listed.body.shares[0].id, share.body.id);
  await api('POST', `/api/emergency-shares/${share.body.id}/end`, { token: owner.token });
  assert.equal((await api('GET', '/api/me/emergency-shares', { token: owner.token })).body.shares.length, 0);
});
