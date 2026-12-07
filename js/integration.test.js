// Runs the real browser client (api.js, sync.js) against the real server.
// localStorage is replaced with an in-memory stand-in; owner and supporter take turns on "this device".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { openDb } from '../server/db.js';
import { createApp } from '../server/app.js';

const store = new Map();
globalThis.__mockLocalStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.localStorage = globalThis.__mockLocalStorage;

const { api, setApiBase, saveSession } = await import('./api.js');
const { syncAll } = await import('./sync.js');
const { emptyState } = await import('./store.js');

test('web client talks to the live API end to end', async () => {
  const db = openDb(':memory:');
  const server = createApp(db, { authMax: 1000, inviteMax: 1000 }).listen(0);
  await once(server, 'listening');
  setApiBase(`http://127.0.0.1:${server.address().port}`);
  const asOwner = (r) => saveSession({ token: r.data.token, user: r.data.user });
  try {
    const owner = await api.register('owner-e2e@example.test', 'long enough pass', 'Owner');
    assert.equal(owner.status, 201);
    asOwner(owner);
    const ownerId = owner.data.user.id;

    const S = emptyState();
    S.profile.name = 'Lo';
    S.checkIn = { status: 'flare', need: 'Company' };
    await syncAll(S);
    const syncDeadline = Date.now() + 5000;
    while (Date.now() < syncDeadline && db.prepare('SELECT status FROM owner_status WHERE owner_id = ?').get(ownerId)?.status !== 'flare') {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(db.prepare('SELECT status FROM owner_status WHERE owner_id = ?').get(ownerId)?.status, 'flare');

    const expiresAt = new Date(Date.now() + 30 * 864e5).toISOString();
    const inv = await api.invite({ relationship: 'partner', contact: '', categories: ['check_in_status'], expiresAt });
    assert.equal(inv.status, 201);

    const sup = await api.register('sup-e2e@example.test', 'long enough pass', 'Supporter');
    saveSession({ token: sup.data.token, user: sup.data.user });
    assert.equal((await api.accept(inv.data.token)).status, 200);
    assert.equal((await api.sharedStatus(ownerId)).status, 403, 'blocked until the owner turns access on');

    asOwner(owner);
    assert.equal((await api.activate(inv.data.invitationId)).status, 200);

    saveSession({ token: sup.data.token, user: sup.data.user });
    const read = await api.sharedStatus(ownerId);
    assert.equal(read.status, 200);
    assert.equal(read.data.checkIn.status, 'flare');
    assert.equal(read.data.checkIn.need, 'Company');
    assert.equal(read.data.medications, undefined);
  } finally {
    server.close();
  }
});
