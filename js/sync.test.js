import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statusPayload, cardPayload } from './sync.js';

const day = new Date().toLocaleDateString('en-CA');
const sample = () => ({
  checkIn: { status: 'flare', need: 'Company' },
  profile: { name: 'Lo' },
  emergency: { allergies: 'Penicillin', contacts: 'Sister 082 000 0000', hospital: '', clinician: 'Dr N', redFlags: 'Fever' },
  meds: [
    { id: 'a', name: 'Ibuprofen', dose: '400 mg' },
    { id: 'b', name: 'Hormone', dose: '' },
    { id: 'c', name: 'Old', dose: '', archived: true },
  ],
  doses: [
    { medId: 'a', day, status: 'taken' },
    { medId: 'b', day, status: 'skipped' },
  ],
  appointments: [
    { date: '2099-02-01', time: '10:00' },
    { date: '2099-01-15', time: '09:00' },
  ],
  entries: [
    { kind: 'flare', severity: 'unbearable', at: new Date().toISOString(), symptom: 'Pelvic pain', notes: 'private note' },
  ],
});

test('status payload contains only the whitelisted fields', () => {
  const p = statusPayload(sample());
  assert.deepEqual(Object.keys(p).sort(), [
    'medsTaken', 'medsTotal', 'need', 'nextAppointmentDate', 'nextAppointmentTime', 'severeFlareAt', 'status',
  ]);
  const text = JSON.stringify(p);
  assert.equal(text.includes('private note'), false);
  assert.equal(text.includes('Pelvic pain'), false);
});

test('medication counts ignore archived medicines and count only taken doses today', () => {
  const p = statusPayload(sample());
  assert.equal(p.medsTotal, 2);
  assert.equal(p.medsTaken, 1);
});

test('the nearest future appointment is chosen', () => {
  const p = statusPayload(sample());
  assert.equal(p.nextAppointmentDate, '2099-01-15');
  assert.equal(p.nextAppointmentTime, '09:00');
});

test('a severe flare older than 12 hours is not sent', () => {
  const S = sample();
  S.entries[0].at = new Date(Date.now() - 13 * 3600e3).toISOString();
  assert.equal(statusPayload(S).severeFlareAt, null);
});

test('emergency card payload has the agreed fields and a combined medication list', () => {
  const c = cardPayload(sample());
  assert.deepEqual(Object.keys(c).sort(), ['allergies', 'clinician', 'contacts', 'hospital', 'medications', 'name', 'redFlags']);
  assert.equal(c.medications, 'Ibuprofen 400 mg, Hormone');
});
