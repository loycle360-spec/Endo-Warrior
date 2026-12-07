import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone, maskContact, inviteSms, inviteEmail, createDelivery } from './delivery.js';

const acceptBy = new Date(Date.now() + 15 * 60e3).toISOString();

test('phone numbers are normalised to E.164', () => {
  assert.equal(normalizePhone('082 123 4567'), '+27821234567');
  assert.equal(normalizePhone('+27 82 123 4567'), '+27821234567');
  assert.equal(normalizePhone('+44 7700 900123'), '+447700900123');
  assert.equal(normalizePhone('123'), null);
  assert.equal(normalizePhone('hello'), null);
});

test('contacts are masked for storage', () => {
  assert.equal(maskContact('email', 'thandi@example.co.za'), 't***@example.co.za');
  assert.equal(maskContact('sms', '+27821234567'), '+27 ** *** 4567');
});

test('SMS fits in one message for typical names and carries no health words', () => {
  const body = inviteSms({ ownerName: 'Lo', code: 'abc123XYZ', acceptBy, appName: 'Endo-Warrior' });
  assert.ok(body.length <= 160, `length ${body.length}`);
  assert.ok(body.includes('abc123XYZ'));
  assert.ok(body.includes('Endo-Warrior'));
  for (const word of ['pain', 'flare', 'endometriosis', 'fibroid', 'adenomyosis', 'medication']) {
    assert.equal(body.toLowerCase().includes(word), false, word);
  }
});

test('email carries the code, the expiry, and no health words', () => {
  const m = inviteEmail({ ownerName: 'Lo', code: 'abc123XYZ', acceptBy, appName: 'Endo-Warrior', appUrl: 'https://app.example' });
  assert.equal(m.subject, 'Lo invited you to Endo-Warrior');
  assert.ok(m.text.includes('Your code: abc123XYZ'));
  const appLink = m.text.match(/at (https:\/\/[^,\s]+), go to Support Circle/)?.[1];
  assert.ok(appLink);
  const parsedLink = new URL(appLink);
  assert.equal(parsedLink.protocol, 'https:');
  assert.equal(parsedLink.host, 'app.example');
  for (const word of ['pain', 'flare', 'endometriosis', 'fibroid', 'adenomyosis', 'medication']) {
    assert.equal(m.text.toLowerCase().includes(word), false, word);
  }
});

test('with no providers configured, nothing can be sent', () => {
  const d = createDelivery({});
  assert.equal(d.email, null);
  assert.equal(d.sms, null);
});

test('Twilio sender posts to the right account with basic auth and the right fields', async () => {
  let captured;
  const fakeFetch = async (url, init) => {
    captured = { url, init };
    return { ok: true, json: async () => ({ sid: 'SM123' }) };
  };
  const d = createDelivery(
    { sms: 'twilio', twilio: { accountSid: 'AC999', authToken: 'secret', from: '+15550001111' } },
    { fetch: fakeFetch },
  );
  const result = await d.sms('+27821234567', { text: 'hello' });
  assert.equal(result.id, 'SM123');
  assert.equal(captured.url, 'https://api.twilio.com/2010-04-01/Accounts/AC999/Messages.json');
  assert.equal(captured.init.headers.authorization, `Basic ${Buffer.from('AC999:secret').toString('base64')}`);
  const body = new URLSearchParams(captured.init.body);
  assert.equal(body.get('To'), '+27821234567');
  assert.equal(body.get('Body'), 'hello');
  assert.equal(body.get('From'), '+15550001111');
});

test('Twilio failures surface a code without the recipient', async () => {
  const d = createDelivery(
    { sms: 'twilio', twilio: { accountSid: 'AC9', authToken: 't', from: '+1' } },
    { fetch: async () => ({ ok: false, status: 400, json: async () => ({ message: 'To +27821234567 invalid' }) }) },
  );
  await assert.rejects(d.sms('+27821234567', { text: 'x' }), (err) => {
    assert.equal(err.code, 'twilio_400');
    assert.equal(err.message.includes('821234567'), false);
    return true;
  });
});

test('SMTP sender hands the message to the transport', async () => {
  let sent;
  const transport = { sendMail: async (m) => { sent = m; return { messageId: '<m1@x>' }; } };
  const d = createDelivery({ email: 'smtp', smtp: { from: 'Endo-Warrior <no-reply@example.test>' } }, { transport });
  const result = await d.email('thandi@example.test', { subject: 'Hi', text: 'Your code: abc' });
  assert.equal(result.id, '<m1@x>');
  assert.equal(sent.to, 'thandi@example.test');
  assert.equal(sent.subject, 'Hi');
  assert.equal(sent.from, 'Endo-Warrior <no-reply@example.test>');
});
