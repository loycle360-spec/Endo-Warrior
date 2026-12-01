import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canRead, sanitizeGrants, supporterSnapshot, isLive, LOCKED, UNLOCKED } from './permissions.js';

const future = new Date(Date.now() + 30 * 864e5).toISOString();
const past = new Date(Date.now() - 864e5).toISOString();
const supporter = (over = {}) => ({
  id: 's1', name: 'Thandi', relationship: 'partner', status: 'active', revokedAt: null,
  expiresAt: future, grants: { check_in_status: true, medication_reminders: false }, ...over,
});
const owner = (over = {}) => ({
  settings: { sharingPaused: false }, checkIn: { status: 'flare', need: 'Company', at: new Date().toISOString() },
  meds: [], doses: [], appointments: [], entries: [], ...over,
});

test('locked categories are never readable, even if forced on in data', () => {
  const s = supporter({ grants: { journal_and_symptoms: true, medical_documents: true, live_location: true } });
  for (const k of LOCKED) assert.equal(canRead(s, k), false, k);
});

test('sanitizeGrants drops anything sensitive from client input', () => {
  const g = sanitizeGrants({ journal_and_symptoms: true, live_location: true, check_in_status: true });
  assert.equal(g.journal_and_symptoms, undefined);
  assert.equal(g.live_location, undefined);
  assert.equal(g.check_in_status, true);
  assert.deepEqual(Object.keys(g).sort(), [...UNLOCKED].sort());
});

test('revoked, paused and expired supporters read nothing', () => {
  const granted = { check_in_status: true };
  assert.equal(isLive(supporter({ revokedAt: new Date().toISOString(), grants: granted })), false);
  assert.equal(isLive(supporter({ status: 'paused', grants: granted })), false);
  assert.equal(isLive(supporter({ expiresAt: past, grants: granted })), false);
  assert.equal(supporterSnapshot(owner(), supporter({ expiresAt: past })).active, false);
});

test('check-in is visible only when granted', () => {
  assert.equal(supporterSnapshot(owner(), supporter()).status, 'flare');
  const none = supporter({ grants: { check_in_status: false } });
  assert.equal(supporterSnapshot(owner(), none).status, undefined);
});

test('snapshot exposes nothing outside granted categories', () => {
  const snap = supporterSnapshot(owner({ appointments: [{ date: '2099-01-01', time: '09:00', location: 'Clinic' }] }), supporter());
  assert.equal(snap.nextAppointment, undefined);
  assert.equal(snap.medications, undefined);
  assert.equal(JSON.stringify(snap).includes('Clinic'), false);
});

test('pausing all sharing overrides every grant', () => {
  const snap = supporterSnapshot(owner({ settings: { sharingPaused: true } }), supporter());
  assert.deepEqual(snap, { active: false, reason: 'paused' });
});
