// Sends invitation codes by email or SMS. Providers are optional; with none configured,
// the server refuses to send and the owner can show the code instead.
import nodemailer from 'nodemailer';

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Accepts +27 82 123 4567, 082 123 4567 (South African national format) or any +E.164 number.
export function normalizePhone(input) {
  const digits = String(input ?? '').replace(/[\s()-]/g, '');
  if (/^\+[1-9]\d{7,14}$/.test(digits)) return digits;
  if (/^0\d{9}$/.test(digits)) return `+27${digits.slice(1)}`;
  return null;
}

// Keeps enough to recognise the recipient, never the full address or number.
export function maskContact(channel, value) {
  if (channel === 'email') {
    const [user, domain] = value.split('@');
    return `${user.slice(0, 1)}***@${domain}`;
  }
  if (channel === 'sms') return `${value.slice(0, 3)} ** *** ${value.slice(-4)}`;
  return value;
}

const timeOf = (iso) => new Date(iso).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' });

export function inviteEmail({ ownerName, code, acceptBy, appName, appUrl }) {
  return {
    subject: `${ownerName} invited you to ${appName}`,
    text: [
      `${ownerName} has invited you to be a supporter on ${appName}.`,
      '',
      `Your code: ${code}`,
      `It works once and expires at ${timeOf(acceptBy)}.`,
      '',
      `Open the app${appUrl ? ` at ${appUrl}` : ''}, go to Support Circle, and enter the code.`,
      'You will create your own private account and see only what they choose to share.',
      '',
      'If you did not expect this message, you can ignore it.',
    ].join('\n'),
  };
}

export function inviteSms({ ownerName, code, acceptBy, appName }) {
  return `${ownerName} invited you to ${appName}. Code: ${code} (once, until ${timeOf(acceptBy)}). Open the app > Support Circle.`;
}

function emailSender(mode, smtp = {}, deps = {}) {
  if (mode === 'console') {
    return async (to, m) => {
      console.log(`[dev only] email to ${to}: ${m.subject}\n${m.text}`);
      return { id: 'console' };
    };
  }
  if (mode === 'smtp') {
    const port = Number(smtp.port || 587);
    const transport = deps.transport ?? nodemailer.createTransport({
      host: smtp.host,
      port,
      secure: port === 465,
      auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
    });
    return async (to, m) => {
      const info = await transport.sendMail({ from: smtp.from, to, subject: m.subject, text: m.text });
      return { id: info?.messageId ?? null };
    };
  }
  return null;
}

function smsSender(mode, tw = {}, deps = {}) {
  if (mode === 'console') {
    return async (to, m) => {
      console.log(`[dev only] sms to ${to}: ${m.text}`);
      return { id: 'console' };
    };
  }
  if (mode === 'twilio') {
    const doFetch = deps.fetch ?? fetch;
    return async (to, m) => {
      const params = new URLSearchParams({ To: to, Body: m.text });
      if (tw.messagingServiceSid) params.set('MessagingServiceSid', tw.messagingServiceSid);
      else params.set('From', tw.from);
      const auth = Buffer.from(`${tw.accountSid}:${tw.authToken}`).toString('base64');
      const res = await doFetch(`https://api.twilio.com/2010-04-01/Accounts/${tw.accountSid}/Messages.json`, {
        method: 'POST',
        headers: { authorization: `Basic ${auth}`, 'content-type': 'application/x-www-form-urlencoded' },
        body: params,
      });
      if (!res.ok) throw Object.assign(new Error('sms provider rejected the message'), { code: `twilio_${res.status}` });
      const json = await res.json();
      return { id: json.sid ?? null };
    };
  }
  return null;
}

// Returns { email, sms }. A null channel means "not configured". Provider details are never logged.
export function createDelivery(config = {}, deps = {}) {
  return {
    email: emailSender(config.email ?? 'none', config.smtp, deps),
    sms: smsSender(config.sms ?? 'none', config.twilio, deps),
  };
}
