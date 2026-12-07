import express from 'express';
import { rateLimit as expressRateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { hashPassword, verifyPassword, newToken, sha256, rateLimit } from './auth.js';
import { UNLOCKED, LOCKED } from '../js/permissions.js';
import { createDelivery, normalizePhone, maskContact, inviteEmail, inviteSms, EMAIL_RE } from './delivery.js';

const INVITE_MINUTES = 15;       // how long a supporter has to accept an invitation
const SESSION_DAYS = 7;
const EMERGENCY_MAX_MINUTES = 120;
const RELATIONSHIPS = ['partner', 'family', 'friend', 'carer', 'other'];
const CHECK_INS = ['okay', 'hard_day', 'flare', 'need_company'];
const CARD_FIELDS = ['name', 'allergies', 'medications', 'clinician', 'hospital', 'contacts', 'redFlags'];
const loginLimit = expressRateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: 'rate_limited' }),
});
const DEFAULT_DAILY_DELIVERY_CAP = 10;
const DUMMY_HASH = hashPassword(randomUUID()); // used to equalise login timing for unknown emails

const now = () => new Date().toISOString();
const plusMinutes = (m) => new Date(Date.now() + m * 60e3).toISOString();
const plusDays = (d) => new Date(Date.now() + d * 864e5).toISOString();
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v) => typeof v === 'string' && /^\d{2}:\d{2}$/.test(v);
const isIso = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

export function createApp(db, options = {}) {
  const limits = { authMax: 20, inviteMax: 20, ...options };
  const delivery = options.delivery ?? createDelivery({});
  const appName = options.appName ?? 'Endo-Warrior';
  const appUrl = options.appUrl ?? process.env.APP_URL ?? 'http://localhost:8080';
  const dailyCap = options.dailyDeliveryCap ?? DEFAULT_DAILY_DELIVERY_CAP;
  const countDeliveriesToday = (ownerId) =>
    one(
      `SELECT COUNT(*) AS n FROM invitation_deliveries d JOIN invitations i ON i.id = d.invitation_id
        WHERE i.owner_id = ? AND d.at > ?`,
      ownerId, new Date(Date.now() - 864e5).toISOString(),
    ).n;
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

  // The web app runs on a different origin, so allow only the origins listed for it.
  // Auth is a bearer token, not cookies, so credentialed CORS is not needed.
  const allowedOrigins = options.allowedOrigins
    ?? (process.env.ALLOWED_ORIGINS || 'http://localhost:8080,http://127.0.0.1:8080').split(',').map((o) => o.trim());
  app.use((req, res, next) => {
    const origin = req.get('origin');
    if (origin && allowedOrigins.includes(origin)) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Vary', 'Origin');
      res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.set('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });
  app.use(express.json({ limit: '16kb' }));

  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const many = (sql, ...p) => db.prepare(sql).all(...p);
  const run = (sql, ...p) => db.prepare(sql).run(...p);
  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };
  const audit = (ownerId, supporterId, actorId, event, detail = '') =>
    run(
      'INSERT INTO access_events (owner_id, supporter_id, actor_id, event, detail, at) VALUES (?,?,?,?,?,?)',
      ownerId, supporterId ?? null, actorId, event, detail, now(),
    );
  const bad = (res, error, message = '') => res.status(400).json({ error, message });
  // One response for "no access", whatever the reason, so the API does not reveal relationships.
  const denied = (res) => res.status(403).json({ error: 'permission_denied' });

  const authLimit = rateLimit({ windowMs: 15 * 60e3, max: limits.authMax });
  const inviteLimit = rateLimit({ windowMs: 60 * 60e3, max: limits.inviteMax });

  const issueSession = (userId) => {
    const token = newToken();
    run(
      'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?,?,?,?)',
      sha256(token), userId, plusDays(SESSION_DAYS), now(),
    );
    return token;
  };

  function auth(req, res, next) {
    const match = /^Bearer (.+)$/.exec(req.get('authorization') || '');
    if (!match) return res.status(401).json({ error: 'unauthenticated' });
    const user = one(
      `SELECT u.id, u.email, u.display_name, u.sharing_paused
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ?`,
      sha256(match[1]), now(),
    );
    if (!user) return res.status(401).json({ error: 'unauthenticated' });
    req.user = user;
    next();
  }

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  // ---------- accounts ----------
  app.post('/api/auth/register', authLimit, (req, res) => {
    const email = text(req.body?.email, 254).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const displayName = text(req.body?.displayName, 60);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return bad(res, 'invalid_email');
    if (password.length < 12 || password.length > 256) return bad(res, 'weak_password', 'Use at least 12 characters.');
    if (!displayName) return bad(res, 'invalid_name');
    if (one('SELECT id FROM users WHERE email = ?', email)) return res.status(409).json({ error: 'email_in_use' });
    const id = randomUUID();
    run(
      'INSERT INTO users (id, email, display_name, password_hash, created_at) VALUES (?,?,?,?,?)',
      id, email, displayName, hashPassword(password), now(),
    );
    res.status(201).json({ user: { id, email, displayName }, token: issueSession(id) });
  });

  app.post('/api/auth/login', authLimit, loginLimit, (req, res) => {
    const email = text(req.body?.email, 254).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const user = one('SELECT * FROM users WHERE email = ?', email);
    const ok = verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
    if (!user || !ok) return res.status(401).json({ error: 'invalid_credentials' });
    res.json({ user: { id: user.id, email: user.email, displayName: user.display_name }, token: issueSession(user.id) });
  });

  app.post('/api/auth/logout', auth, (req, res) => {
    const token = req.get('authorization').slice(7);
    run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));
    res.status(204).end();
  });

  app.get('/api/me', auth, (req, res) => {
    res.json({ user: { id: req.user.id, email: req.user.email, displayName: req.user.display_name, sharingPaused: !!req.user.sharing_paused } });
  });

  // ---------- invitations (owner side) ----------
  // Shared by "invite" and "resend". Validates, stores a new one-time code, and sends it or returns it.
  async function issueInvitation(req, res, { relationship, categories, expiresAt, channel = 'none', contact, replaces = null }) {
    if (!RELATIONSHIPS.includes(relationship)) return bad(res, 'invalid_relationship');
    if (!['email', 'sms', 'none'].includes(channel)) return bad(res, 'invalid_channel');
    if (!Array.isArray(categories) || categories.length === 0) return bad(res, 'invalid_request', 'Choose at least one category.');
    const locked = categories.filter((c) => LOCKED.includes(c));
    if (locked.length) return bad(res, 'locked_category', `These are always private: ${locked.join(', ')}.`);
    const unknown = categories.filter((c) => !UNLOCKED.includes(c));
    if (unknown.length) return bad(res, 'unknown_category', unknown.join(', '));
    if (!isIso(expiresAt) || new Date(expiresAt) <= new Date()) return bad(res, 'invalid_expiry', 'Choose a future access end date.');

    let to = null;
    if (channel === 'email') {
      to = text(contact, 254);
      if (!EMAIL_RE.test(to)) return bad(res, 'invalid_contact', 'Enter a valid email address.');
    } else if (channel === 'sms') {
      to = normalizePhone(contact);
      if (!to) return bad(res, 'invalid_contact', 'Enter a mobile number, for example 082 123 4567 or +27 82 123 4567.');
    }
    const sender = channel === 'none' ? null : delivery[channel];
    if (channel !== 'none' && !sender) {
      return res.status(503).json({ error: 'delivery_unavailable', message: 'Sending codes is not set up on this server. Choose "Show me the code" instead.' });
    }
    if (channel !== 'none' && countDeliveriesToday(req.user.id) >= dailyCap) {
      return res.status(429).json({ error: 'delivery_limit', message: "You have reached today's limit for sending codes. Show the code yourself instead." });
    }

    const token = newToken();
    const id = randomUUID();
    const acceptBy = plusMinutes(INVITE_MINUTES);
    const storedContact = to ? maskContact(channel, to) : text(contact, 200);
    tx(() => {
      if (replaces) run("UPDATE invitations SET status = 'cancelled' WHERE id = ? AND owner_id = ? AND status = 'pending'", replaces, req.user.id);
      run(
        `INSERT INTO invitations (id, owner_id, token_hash, relationship, contact, categories,
           grant_expires_at, accept_by, status, created_at)
         VALUES (?,?,?,?,?,?,?,?, 'pending', ?)`,
        id, req.user.id, sha256(token), relationship, storedContact,
        JSON.stringify([...new Set(categories)]), new Date(expiresAt).toISOString(), acceptBy, now(),
      );
    });
    audit(req.user.id, null, req.user.id, replaces ? 'invitation_resent' : 'invitation_created', relationship);

    if (channel === 'none') {
      return res.status(201).json({
        invitationId: id,
        token, // shown once; the owner passes it on
        acceptBy,
        delivery: 'not_sent',
        message: 'Share this code with your supporter. It works once and expires in 15 minutes.',
      });
    }

    const ownerName = req.user.display_name;
    const message = channel === 'email'
      ? inviteEmail({ ownerName, code: token, acceptBy, appName, appUrl })
      : { text: inviteSms({ ownerName, code: token, acceptBy, appName }) };
    let status = 'sent';
    let providerId = null;
    try {
      providerId = (await sender(to, message))?.id ?? null;
    } catch (err) {
      status = 'failed';
      // Provider details can contain the recipient, so only the category is logged.
      console.error(`invitation ${id}: ${channel} delivery failed (${err.code ?? 'error'})`);
    }
    run(
      'INSERT INTO invitation_deliveries (invitation_id, channel, status, provider_id, at) VALUES (?,?,?,?,?)',
      id, channel, status, providerId, now(),
    );
    audit(req.user.id, null, req.user.id, status === 'sent' ? 'invitation_sent' : 'invitation_send_failed', channel);

    if (status === 'sent') {
      return res.status(201).json({
        invitationId: id,
        acceptBy,
        delivery: 'sent',
        contact: storedContact,
        message: `Code sent by ${channel === 'email' ? 'email' : 'text message'} to ${storedContact}.`,
      });
    }
    return res.status(201).json({
      invitationId: id,
      token,
      acceptBy,
      delivery: 'failed',
      message: 'We could not send the code. Share this one yourself. It works once.',
    });
  }

  app.post('/api/invitations', auth, inviteLimit, (req, res) =>
    issueInvitation(req, res, {
      relationship: req.body?.relationship,
      categories: req.body?.categories,
      expiresAt: req.body?.expiresAt,
      channel: req.body?.channel ?? 'none',
      contact: req.body?.contact,
    }),
  );

  // Only a code nobody used, and past its window, can be sent again. The old code is cancelled.
  app.post('/api/invitations/:invitationId/resend', auth, inviteLimit, (req, res) => {
    const old = one('SELECT * FROM invitations WHERE id = ? AND owner_id = ?', req.params.invitationId, req.user.id);
    if (!old) return res.status(404).json({ error: 'not_found' });
    if (old.status !== 'pending') {
      return res.status(409).json({ error: 'not_resendable', message: 'Only a code nobody used can be sent again.' });
    }
    if (old.accept_by > now()) {
      return res.status(409).json({ error: 'still_valid', message: 'This code has not expired yet. Wait for it to expire before sending a new one.' });
    }
    return issueInvitation(req, res, {
      relationship: old.relationship,
      categories: JSON.parse(old.categories),
      expiresAt: req.body?.expiresAt ?? old.grant_expires_at,
      channel: req.body?.channel ?? 'none',
      contact: req.body?.contact,
      replaces: old.id,
    });
  });

  app.post('/api/invitations/accept', auth, inviteLimit, (req, res) => {
    const token = text(req.body?.token, 200);
    if (!token) return bad(res, 'invalid_request');
    const inv = one('SELECT * FROM invitations WHERE token_hash = ?', sha256(token));
    if (!inv || inv.status !== 'pending' || inv.accept_by <= now()) {
      return res.status(410).json({ error: 'invitation_unavailable', message: 'This code is invalid, expired, or already used.' });
    }
    if (inv.owner_id === req.user.id) return bad(res, 'cannot_invite_self');

    const result = tx(() => {
      const claimed = run(
        "UPDATE invitations SET status = 'accepted', supporter_id = ?, accepted_at = ? WHERE id = ? AND status = 'pending'",
        req.user.id, now(), inv.id,
      );
      if (claimed.changes === 0) return null; // lost a race with another accept
      for (const category of JSON.parse(inv.categories)) {
        run(
          `INSERT INTO grants (owner_id, supporter_id, category, status, enabled, paused, valid_until, updated_at)
           VALUES (?,?,?, 'awaiting_activation', 1, 0, ?, ?)
           ON CONFLICT (owner_id, supporter_id, category) DO UPDATE SET
             status = 'awaiting_activation', enabled = 1, paused = 0,
             valid_until = excluded.valid_until, updated_at = excluded.updated_at, revoked_at = NULL`,
          inv.owner_id, req.user.id, category, inv.grant_expires_at, now(),
        );
      }
      audit(inv.owner_id, req.user.id, req.user.id, 'invitation_accepted');
      return true;
    });
    if (!result) return res.status(410).json({ error: 'invitation_unavailable' });
    res.json({ status: 'accepted', message: 'Accepted. The person you support must activate access before you can see anything.' });
  });

  app.post('/api/invitations/:invitationId/activate', auth, (req, res) => {
    const inv = one('SELECT * FROM invitations WHERE id = ? AND owner_id = ?', req.params.invitationId, req.user.id);
    if (!inv) return res.status(404).json({ error: 'not_found' });
    if (inv.status !== 'accepted') return res.status(409).json({ error: 'not_ready', message: 'The supporter has not accepted yet.' });
    if (inv.grant_expires_at <= now()) return res.status(409).json({ error: 'grant_end_passed', message: 'Choose a later end date and invite again.' });
    tx(() => {
      run(
        "UPDATE grants SET status = 'active', updated_at = ? WHERE owner_id = ? AND supporter_id = ? AND status = 'awaiting_activation'",
        now(), req.user.id, inv.supporter_id,
      );
      run("UPDATE invitations SET status = 'active' WHERE id = ?", inv.id);
      audit(req.user.id, inv.supporter_id, req.user.id, 'access_activated');
    });
    res.json({ status: 'active' });
  });

  // ---------- supporters (owner side) ----------
  app.get('/api/supporters', auth, (req, res) => {
    const rows = many(
      `SELECT g.supporter_id, u.display_name, g.category, g.status, g.enabled, g.paused, g.valid_until
         FROM grants g JOIN users u ON u.id = g.supporter_id
        WHERE g.owner_id = ? AND g.status != 'revoked'
        ORDER BY u.display_name, g.category`,
      req.user.id,
    );
    const map = new Map();
    for (const r of rows) {
      if (!map.has(r.supporter_id)) map.set(r.supporter_id, { supporterId: r.supporter_id, name: r.display_name, validUntil: r.valid_until, grants: [] });
      map.get(r.supporter_id).grants.push({ category: r.category, status: r.status, enabled: !!r.enabled, paused: !!r.paused });
    }
    res.json({ supporters: [...map.values()] });
  });

  app.patch('/api/supporters/:supporterId/grants', auth, (req, res) => {
    const enabled = req.body?.enabled;
    if (!enabled || typeof enabled !== 'object' || Array.isArray(enabled)) return bad(res, 'invalid_request');
    const keys = Object.keys(enabled);
    if (keys.some((k) => typeof enabled[k] !== 'boolean')) return bad(res, 'invalid_request');
    const locked = keys.filter((k) => LOCKED.includes(k));
    if (locked.length) return bad(res, 'locked_category', 'Sensitive categories cannot be shared through this endpoint.');
    const unknown = keys.filter((k) => !UNLOCKED.includes(k));
    if (unknown.length) return bad(res, 'unknown_category');
    const changed = tx(() => {
      let total = 0;
      for (const k of keys) {
        const r = run(
          "UPDATE grants SET enabled = ?, updated_at = ? WHERE owner_id = ? AND supporter_id = ? AND category = ? AND status != 'revoked'",
          enabled[k] ? 1 : 0, now(), req.user.id, req.params.supporterId, k,
        );
        if (r.changes) audit(req.user.id, req.params.supporterId, req.user.id, 'permissions_changed', `${k}=${enabled[k]}`);
        total += r.changes;
      }
      return total;
    });
    if (!changed) return res.status(404).json({ error: 'not_found' });
    res.json({ updated: changed });
  });

  const setPaused = (paused) => (req, res) => {
    const r = run(
      "UPDATE grants SET paused = ?, updated_at = ? WHERE owner_id = ? AND supporter_id = ? AND status != 'revoked'",
      paused ? 1 : 0, now(), req.user.id, req.params.supporterId,
    );
    if (!r.changes) return res.status(404).json({ error: 'not_found' });
    audit(req.user.id, req.params.supporterId, req.user.id, paused ? 'sharing_paused' : 'sharing_resumed');
    res.json({ paused });
  };
  app.post('/api/supporters/:supporterId/pause', auth, setPaused(true));
  app.post('/api/supporters/:supporterId/resume', auth, setPaused(false));

  app.delete('/api/supporters/:supporterId', auth, (req, res) => {
    const sid = req.params.supporterId;
    const revoked = tx(() => {
      const r = run(
        "UPDATE grants SET status = 'revoked', enabled = 0, paused = 0, revoked_at = ?, updated_at = ? WHERE owner_id = ? AND supporter_id = ? AND status != 'revoked'",
        now(), now(), req.user.id, sid,
      );
      run("UPDATE emergency_shares SET ended_at = ? WHERE owner_id = ? AND supporter_id = ? AND ended_at IS NULL", now(), req.user.id, sid);
      run("UPDATE invitations SET status = 'cancelled' WHERE owner_id = ? AND supporter_id = ? AND status IN ('accepted','active')", req.user.id, sid);
      if (r.changes) audit(req.user.id, sid, req.user.id, 'access_revoked');
      return r.changes;
    });
    if (!revoked) return res.status(404).json({ error: 'not_found' });
    res.json({ revoked: true, message: 'Access removed immediately.' });
  });

  const setAllPaused = (paused) => (req, res) => {
    run('UPDATE users SET sharing_paused = ? WHERE id = ?', paused ? 1 : 0, req.user.id);
    audit(req.user.id, null, req.user.id, paused ? 'all_sharing_paused' : 'all_sharing_resumed');
    res.json({ paused });
  };
  app.post('/api/me/sharing/pause', auth, setAllPaused(true));
  app.post('/api/me/sharing/resume', auth, setAllPaused(false));

  // ---------- owner data the supporter may see ----------
  app.put('/api/me/status', auth, (req, res) => {
    const b = req.body ?? {};
    if (b.status != null && !CHECK_INS.includes(b.status)) return bad(res, 'invalid_status');
    const taken = b.medsTaken ?? null;
    const total = b.medsTotal ?? null;
    if ([taken, total].some((v) => v !== null && (!Number.isInteger(v) || v < 0 || v > 50))) return bad(res, 'invalid_medications');
    if (b.nextAppointmentDate != null && !isDate(b.nextAppointmentDate)) return bad(res, 'invalid_appointment');
    if (b.nextAppointmentTime != null && !isTime(b.nextAppointmentTime)) return bad(res, 'invalid_appointment');
    if (b.severeFlareAt != null && !isIso(b.severeFlareAt)) return bad(res, 'invalid_flare_time');
    run(
      `INSERT INTO owner_status (owner_id, status, need, meds_taken, meds_total, next_appt_date, next_appt_time, severe_flare_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT (owner_id) DO UPDATE SET status = excluded.status, need = excluded.need,
         meds_taken = excluded.meds_taken, meds_total = excluded.meds_total,
         next_appt_date = excluded.next_appt_date, next_appt_time = excluded.next_appt_time,
         severe_flare_at = excluded.severe_flare_at, updated_at = excluded.updated_at`,
      req.user.id, b.status ?? null, text(b.need, 80) || null, taken, total,
      b.nextAppointmentDate ?? null, b.nextAppointmentTime ?? null, b.severeFlareAt ?? null, now(),
    );
    res.json({ saved: true });
  });

  app.put('/api/me/emergency-card', auth, (req, res) => {
    const card = {};
    for (const field of CARD_FIELDS) card[field] = text(req.body?.card?.[field], 500);
    run(
      `INSERT INTO emergency_card (owner_id, card, updated_at) VALUES (?,?,?)
       ON CONFLICT (owner_id) DO UPDATE SET card = excluded.card, updated_at = excluded.updated_at`,
      req.user.id, JSON.stringify(card), now(),
    );
    res.json({ saved: true });
  });

  // ---------- supporter reads (every request re-checks the grant) ----------
  app.get('/api/shared/:ownerId/status', auth, (req, res) => {
    const ownerId = req.params.ownerId;
    const owner = one('SELECT sharing_paused FROM users WHERE id = ?', ownerId);
    if (!owner || owner.sharing_paused) return denied(res);
    const allowed = new Set(
      many(
        `SELECT category FROM grants
          WHERE owner_id = ? AND supporter_id = ? AND status = 'active'
            AND enabled = 1 AND paused = 0 AND valid_until > ?`,
        ownerId, req.user.id, now(),
      ).map((r) => r.category),
    );
    if (allowed.size === 0) return denied(res);

    const s = one('SELECT * FROM owner_status WHERE owner_id = ?', ownerId) ?? {};
    const body = {};
    if (allowed.has('check_in_status')) body.checkIn = { status: s.status ?? null, need: s.need ?? null, at: s.updated_at ?? null };
    if (allowed.has('medication_reminders') && s.meds_total != null) {
      body.medications = { taken: s.meds_taken ?? 0, total: s.meds_total };
    }
    if (allowed.has('appointment_reminders') && s.next_appt_date) {
      body.nextAppointment = { date: s.next_appt_date, time: s.next_appt_time ?? null };
    }
    if (allowed.has('severe_flare_alerts')) {
      body.severeFlareInLast12Hours = !!s.severe_flare_at && Date.parse(s.severe_flare_at) > Date.now() - 12 * 3600e3;
    }
    audit(ownerId, req.user.id, req.user.id, 'data_viewed', [...allowed].sort().join(','));
    res.json(body);
  });

  app.get('/api/shared/:ownerId/emergency', auth, (req, res) => {
    const ownerId = req.params.ownerId;
    const share = one(
      `SELECT * FROM emergency_shares
        WHERE owner_id = ? AND supporter_id = ? AND ended_at IS NULL AND ends_at > ?
        ORDER BY ends_at DESC LIMIT 1`,
      ownerId, req.user.id, now(),
    );
    if (!share) return denied(res);
    const row = share.include_card ? one('SELECT card FROM emergency_card WHERE owner_id = ?', ownerId) : null;
    audit(ownerId, req.user.id, req.user.id, 'emergency_card_viewed', share.id);
    res.json({ endsAt: share.ends_at, card: row ? JSON.parse(row.card) : null });
  });

  // ---------- emergency sharing (owner side) ----------
  app.post('/api/emergency-shares', auth, (req, res) => {
    const { supporterId, minutes, includeCard = true } = req.body ?? {};
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > EMERGENCY_MAX_MINUTES) {
      return bad(res, 'invalid_duration', `Choose 5 to ${EMERGENCY_MAX_MINUTES} minutes.`);
    }
    if (typeof supporterId !== 'string') return bad(res, 'invalid_request');
    const known = one(
      "SELECT 1 FROM grants WHERE owner_id = ? AND supporter_id = ? AND status != 'revoked' LIMIT 1",
      req.user.id, supporterId,
    );
    if (!known) return res.status(404).json({ error: 'not_found' });
    const id = randomUUID();
    const endsAt = plusMinutes(minutes);
    run(
      'INSERT INTO emergency_shares (id, owner_id, supporter_id, include_card, started_at, ends_at) VALUES (?,?,?,?,?,?)',
      id, req.user.id, supporterId, includeCard ? 1 : 0, now(), endsAt,
    );
    audit(req.user.id, supporterId, req.user.id, 'emergency_share_started', `${minutes}min`);
    res.status(201).json({ id, endsAt, includeCard: !!includeCard });
  });

  app.post('/api/emergency-shares/:id/end', auth, (req, res) => {
    const r = run(
      'UPDATE emergency_shares SET ended_at = ? WHERE id = ? AND owner_id = ? AND ended_at IS NULL',
      now(), req.params.id, req.user.id,
    );
    if (!r.changes) return res.status(404).json({ error: 'not_found' });
    audit(req.user.id, null, req.user.id, 'emergency_share_ended', req.params.id);
    res.json({ ended: true });
  });

  // ---------- the owner's own audit trail ----------
  app.get('/api/me/activity', auth, (req, res) => {
    const rows = many(
      `SELECT e.event, e.detail, e.at, u.display_name AS supporter
         FROM access_events e LEFT JOIN users u ON u.id = e.supporter_id
        WHERE e.owner_id = ? ORDER BY e.id DESC LIMIT 100`,
      req.user.id,
    );
    res.json({ activity: rows });
  });

  // ---------- lists for the web app ----------
  app.get('/api/invitations', auth, (req, res) => {
    const rows = many(
      `SELECT i.id, i.relationship, i.status, i.accept_by, i.grant_expires_at, i.contact,
              u.display_name AS supporter,
              (SELECT channel FROM invitation_deliveries d WHERE d.invitation_id = i.id ORDER BY d.id DESC LIMIT 1) AS channel,
              (SELECT status FROM invitation_deliveries d WHERE d.invitation_id = i.id ORDER BY d.id DESC LIMIT 1) AS delivery_status
         FROM invitations i LEFT JOIN users u ON u.id = i.supporter_id
        WHERE i.owner_id = ? AND i.status IN ('pending','accepted')
        ORDER BY i.created_at DESC`,
      req.user.id,
    );
    res.json({
      invitations: rows.map((r) => ({
        id: r.id,
        relationship: r.relationship,
        status: r.status === 'pending' && r.accept_by <= now() ? 'expired' : r.status,
        acceptBy: r.accept_by,
        grantExpiresAt: r.grant_expires_at,
        supporter: r.supporter ?? null,
        contact: r.contact || null,
        canResend: r.status === 'pending' && r.accept_by <= now(),
        delivery: r.channel ? { channel: r.channel, status: r.delivery_status } : null,
      })),
    });
  });

  app.get('/api/shared-with-me', auth, (req, res) => {
    const t = now();
    const grants = many(
      `SELECT g.owner_id, u.display_name, g.category FROM grants g
         JOIN users u ON u.id = g.owner_id
        WHERE g.supporter_id = ? AND g.status = 'active' AND g.enabled = 1 AND g.paused = 0
          AND g.valid_until > ? AND u.sharing_paused = 0`,
      req.user.id, t,
    );
    const emergencies = many(
      `SELECT e.owner_id, e.ends_at, u.display_name FROM emergency_shares e
         JOIN users u ON u.id = e.owner_id
        WHERE e.supporter_id = ? AND e.ended_at IS NULL AND e.ends_at > ?`,
      req.user.id, t,
    );
    const owners = new Map();
    const ensure = (id, name) => {
      if (!owners.has(id)) owners.set(id, { ownerId: id, name, categories: [], emergency: null });
      return owners.get(id);
    };
    for (const r of grants) ensure(r.owner_id, r.display_name).categories.push(r.category);
    for (const e of emergencies) ensure(e.owner_id, e.display_name).emergency = { endsAt: e.ends_at };
    res.json({ owners: [...owners.values()] });
  });

  app.get('/api/me/emergency-shares', auth, (req, res) => {
    const rows = many(
      `SELECT e.id, e.ends_at, e.include_card, u.display_name FROM emergency_shares e
         JOIN users u ON u.id = e.supporter_id
        WHERE e.owner_id = ? AND e.ended_at IS NULL AND e.ends_at > ?
        ORDER BY e.ends_at`,
      req.user.id, now(),
    );
    res.json({
      shares: rows.map((r) => ({ id: r.id, endsAt: r.ends_at, includeCard: !!r.include_card, supporter: r.display_name })),
    });
  });

  app.use((req, res) => res.status(404).json({ error: 'not_found' }));
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid_json' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'payload_too_large' });
    console.error(err);
    res.status(500).json({ error: 'server_error' });
  });

  return app;
}
