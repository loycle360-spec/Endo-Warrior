import { api, session, saveSession, clearSession, apiBase, setApiBase } from './api.js';
import { UNLOCKED, LOCKED, CATEGORIES } from './permissions.js';
import { esc, fmtDate, fmtDateTime, confirmDialog } from './util.js';

const CHECKIN = { okay: 'Doing okay', hard_day: 'Having a hard day', flare: 'In flare', need_company: 'Needs company' };
const RELATIONSHIPS = ['partner', 'family', 'friend', 'carer', 'other'];
const EXPIRY_DAYS = [7, 30, 90];
const MESSAGES = {
  invalid_credentials: 'Email or password is not right.',
  email_in_use: 'That email already has an account. Try signing in.',
  weak_password: 'Use at least 12 characters for your password.',
  invalid_email: 'Check the email address.',
  locked_category: 'Journal, documents and live location always stay private.',
  invitation_unavailable: 'That code is invalid, expired, or already used.',
  not_ready: 'They have not accepted yet.',
  grant_end_passed: 'Choose a later end date and invite again.',
  cannot_invite_self: 'You cannot use your own code.',
  rate_limited: 'Too many attempts. Please wait a few minutes.',
  invalid_duration: 'Choose 5 to 120 minutes.',
  permission_denied: 'You do not have access to that.',
};

let freshCode = null; // the invitation code, shown once right after it is created

const toast = (msg) => window.dispatchEvent(new CustomEvent('ew:toast', { detail: msg }));
const rerender = () => window.dispatchEvent(new Event('ew:render'));
const okData = (r) => (r.ok ? r.data : null);

// Runs one API call, shows a plain message on failure, and returns the data (or null).
async function ask(promise) {
  try {
    const r = await promise;
    if (r.ok) return r.data ?? true;
    if (r.status === 401 && session()) {
      clearSession();
      toast('Please sign in again.');
      rerender();
      return null;
    }
    toast(MESSAGES[r.data?.error] ?? r.data?.message ?? 'Something went wrong. Try again.');
    return null;
  } catch (err) {
    toast(err.code === 'offline' ? 'No connection to the server. Try again when you are online.' : 'Something went wrong. Try again.');
    return null;
  }
}

// ---------- views ----------
function signedOutView(message = '') {
  return `
  <h2>Support Circle</h2>
  <p class="muted">Sharing needs an account so your supporters can connect with you. Your daily log stays on this device either way.</p>
  ${message ? `<div class="alert" role="status">${esc(message)}</div>` : ''}
  <section class="card">
    <form data-form="auth" class="stack">
      <label>What would you like to do?
        <select name="mode">
          <option value="login">Sign in</option>
          <option value="register">Create an account</option>
        </select>
      </label>
      <label>Your name (new accounts)<input name="displayName" autocomplete="name"></label>
      <label>Email<input name="email" type="email" required autocomplete="email"></label>
      <label>Password (at least 12 characters)<input name="password" type="password" required minlength="12" autocomplete="current-password"></label>
      <label>Server address<input name="server" value="${esc(apiBase())}" required inputmode="url"></label>
      <button class="btn btn-primary" type="submit">Continue</button>
    </form>
  </section>`;
}

function unreachableView() {
  return `
  <h2>Support Circle</h2>
  <div class="alert urgent" role="status">Cannot reach the server at <strong>${esc(apiBase())}</strong>. Your daily log is safe on this device, and sharing will update when you are back online.</div>
  <p class="small"><button class="link" data-action="sign-out">Sign out on this device</button></p>`;
}

function freshCodeCard() {
  if (!freshCode) return '';
  return `
  <section class="card warn" role="status">
    <h3>Share this code now</h3>
    ${freshCode.note ? `<p>${esc(freshCode.note)}</p>` : ''}
    <p>It works once and expires ${fmtDateTime(freshCode.acceptBy)}. You will not see it again.</p>
    <pre class="plainpre"><code>${esc(freshCode.token)}</code></pre>
    <div class="row">
      <button class="btn btn-primary" data-action="copy-code">Copy code</button>
      <button class="btn" data-action="dismiss-code">Done</button>
    </div>
  </section>`;
}

function inviteForm() {
  return `
  <form data-form="invite" class="stack">
    <label>Who is it?
      <select name="relationship">${RELATIONSHIPS.map((r) => `<option value="${r}">${r}</option>`).join('')}</select>
    </label>
    <fieldset><legend>How should we send the code?</legend>
      <div class="chips">
        <label class="chip"><input type="radio" name="channel" value="email" checked><span>Email it</span></label>
        <label class="chip"><input type="radio" name="channel" value="sms"><span>Text it</span></label>
        <label class="chip"><input type="radio" name="channel" value="none"><span>Show me the code</span></label>
      </div>
    </fieldset>
    <label>Their email or mobile number
      <input name="contact" autocomplete="off" inputmode="email" placeholder="name@example.com or 082 123 4567">
    </label>
    <p class="small muted">The message contains only your name, the app's name, and the one-time code. Nothing about your health is included.</p>
    <fieldset><legend>What can they see to start?</legend>
      ${UNLOCKED.map((c) => `
        <label class="check"><input type="checkbox" name="category" value="${c}" ${CATEGORIES[c].defaultOn ? 'checked' : ''}>
          <span><strong>${CATEGORIES[c].label}</strong><br><span class="small muted">${CATEGORIES[c].help}</span></span>
        </label>`).join('')}
      <p class="small"><strong>Always private:</strong> ${LOCKED.map((k) => CATEGORIES[k].label).join(', ')}.</p>
    </fieldset>
    <label>Access lasts
      <select name="days">${EXPIRY_DAYS.map((d) => `<option value="${d}" ${d === 30 ? 'selected' : ''}>${d} days</option>`).join('')}</select>
    </label>
    <button class="btn btn-primary" type="submit">Create invitation</button>
  </form>`;
}

function inviteRow(i) {
  if (i.status === 'accepted') {
    return `<div class="row"><span>${esc(i.supporter)} accepted. Turn on access when you are ready.</span>
      <button class="btn btn-primary" data-action="activate" data-id="${i.id}">Turn on access</button></div>`;
  }
  if (i.status === 'expired') {
    return `
    <div class="stack">
      <p class="small muted">A code for a ${esc(i.relationship)} expired without being used.</p>
      <details><summary>Send a new code</summary>
        <form data-form="resend" data-id="${i.id}" class="stack">
          <fieldset><legend>How should we send it?</legend>
            <div class="chips">
              <label class="chip"><input type="radio" name="channel" value="email" checked><span>Email it</span></label>
              <label class="chip"><input type="radio" name="channel" value="sms"><span>Text it</span></label>
              <label class="chip"><input type="radio" name="channel" value="none"><span>Show me the code</span></label>
            </div>
          </fieldset>
          <label>Their email or mobile number
            <input name="contact" autocomplete="off" inputmode="email" placeholder="name@example.com or 082 123 4567">
          </label>
          <p class="small muted">We do not keep the full address, so please enter it again. The old code stops working as soon as a new one is created.</p>
          <label>Access lasts
            <select name="days">${EXPIRY_DAYS.map((d) => `<option value="${d}" ${d === 30 ? 'selected' : ''}>${d} days</option>`).join('')}</select>
          </label>
          <button class="btn" type="submit">Send new code</button>
        </form>
      </details>
    </div>`;
  }
  const how = i.delivery
    ? `Sent by ${i.delivery.channel === 'email' ? 'email' : 'text'} to ${esc(i.contact)}${i.delivery.status === 'failed' ? ' (sending failed)' : ''}.`
    : 'Shared by hand.';
  return `<p class="small">${how} Waiting for them to use it until ${fmtDateTime(i.acceptBy)}.</p>`;
}

function supporterCard(s) {
  const paused = s.grants.some((g) => g.paused);
  const cats = s.grants.map((g) => `
    <label class="check"><input type="checkbox" data-grant="${g.category}" data-supporter="${s.supporterId}"
      ${g.enabled ? 'checked' : ''} ${g.status === 'active' ? '' : 'disabled'}>
      <span>${CATEGORIES[g.category].label}${g.status === 'active' ? '' : ' (waiting for you to turn on access)'}</span>
    </label>`).join('');
  return `
  <article class="card">
    <header>
      <h3>${esc(s.name)} <span class="badge ${paused ? 'paused' : 'active'}">${paused ? 'paused' : 'sharing'}</span></h3>
      <p class="small muted">Access ends ${fmtDate(s.validUntil)}</p>
    </header>
    ${cats}
    <p class="small muted">Always private: ${LOCKED.map((k) => CATEGORIES[k].label).join(', ')}</p>
    <div class="row">
      <button class="btn" data-action="pause-supporter" data-id="${s.supporterId}" data-on="${paused ? '0' : '1'}">${paused ? 'Resume' : 'Pause'}</button>
      <button class="btn danger" data-action="revoke-supporter" data-id="${s.supporterId}">Revoke access</button>
    </div>
  </article>`;
}

function emergencyCardHtml(card) {
  return `
  <dl class="plain small">
    ${card.name ? `<dt>Name</dt><dd>${esc(card.name)}</dd>` : ''}
    ${card.allergies ? `<dt>Allergies</dt><dd>${esc(card.allergies)}</dd>` : ''}
    ${card.medications ? `<dt>Medications</dt><dd>${esc(card.medications)}</dd>` : ''}
    ${card.clinician ? `<dt>Clinician</dt><dd>${esc(card.clinician)}</dd>` : ''}
    ${card.hospital ? `<dt>Nearest hospital</dt><dd>${esc(card.hospital)}</dd>` : ''}
    ${card.contacts ? `<dt>Contacts</dt><dd>${esc(card.contacts)}</dd>` : ''}
    ${card.redFlags ? `<dt>Red flags</dt><dd>${esc(card.redFlags)}</dd>` : ''}
  </dl>`;
}

function sharedCard(o) {
  const st = o.status ?? {};
  const lines = [];
  if (st.checkIn) lines.push(`Check-in: ${CHECKIN[st.checkIn.status] ?? 'not set yet'}${st.checkIn.need ? ` · needs: ${st.checkIn.need}` : ''}`);
  if (st.medications) lines.push(`Medications: ${st.medications.taken} of ${st.medications.total} taken today`);
  if (st.nextAppointment) lines.push(`Next appointment: ${fmtDate(st.nextAppointment.date)}${st.nextAppointment.time ? ` ${st.nextAppointment.time}` : ''}`);
  if ('severeFlareInLast12Hours' in st) {
    lines.push(st.severeFlareInLast12Hours ? 'A severe flare was logged in the last 12 hours' : 'No severe flare in the last 12 hours');
  }
  const areas = o.categories.map((c) => CATEGORIES[c]?.label).filter(Boolean).join(', ');
  const emergency = o.emergency
    ? `<div class="alert urgent"><strong>Emergency sharing is on until ${fmtDateTime(o.emergency.endsAt)}.</strong>
         ${o.emergencyCard ? emergencyCardHtml(o.emergencyCard) : '<p class="small">No card was included.</p>'}</div>`
    : '';
  return `
  <article class="card">
    <h3>${esc(o.name)}</h3>
    <p class="small muted">You can see: ${esc(areas) || 'emergency details only'}</p>
    ${lines.map((l) => `<p>${esc(l)}</p>`).join('') || (o.categories.length ? '<p class="muted">Nothing shared yet.</p>' : '')}
    ${emergency}
  </article>`;
}

async function loadCircle() {
  const [me, sup, inv, shared, activity] = await Promise.all([
    api.me(), api.supporters(), api.invitations(), api.sharedWithMe(), api.activity(),
  ]);
  if ([me, sup, inv, shared, activity].some((r) => r.status === 401)) return null;
  const owners = await Promise.all(
    (okData(shared)?.owners ?? []).map(async (o) => ({
      ...o,
      status: o.categories.length ? okData(await api.sharedStatus(o.ownerId)) : null,
      emergencyCard: o.emergency ? okData(await api.sharedEmergency(o.ownerId))?.card ?? null : null,
    })),
  );
  return {
    me: okData(me)?.user,
    supporters: okData(sup)?.supporters ?? [],
    invitations: okData(inv)?.invitations ?? [],
    owners,
    activity: okData(activity)?.activity ?? [],
  };
}

export async function viewCircle() {
  if (!session()) return signedOutView();
  let data;
  try {
    data = await loadCircle();
  } catch (err) {
    return err.code === 'offline' ? unreachableView() : signedOutView('Something went wrong loading your circle.');
  }
  if (!data) {
    clearSession();
    return signedOutView('Your session ended. Please sign in again.');
  }
  const paused = !!data.me?.sharingPaused;
  return `
  <h2>Support Circle</h2>
  <p class="muted">Signed in as ${esc(data.me?.displayName)}. <button class="link" data-action="sign-out">Sign out</button></p>
  ${freshCodeCard()}
  <section class="card ${paused ? 'warn' : ''}">
    <p><strong>${paused ? 'All sharing is paused. Supporters see nothing.' : 'Sharing is on.'}</strong></p>
    <button class="btn ${paused ? 'btn-primary' : ''}" data-action="pause-all">${paused ? 'Resume sharing' : 'Pause all sharing'}</button>
  </section>

  <section class="card"><h3>Invite someone</h3>${inviteForm()}</section>
  ${data.invitations.length ? `<section class="card"><h3>Codes</h3>${data.invitations.map(inviteRow).join('')}</section>` : ''}

  <section><h3>People I support</h3>
    ${data.supporters.length ? data.supporters.map(supporterCard).join('') : '<p class="muted">No one yet. Invite someone you trust.</p>'}
  </section>

  <section class="card"><h3>Shared with me</h3>
    <form data-form="accept" class="row">
      <label style="flex:1">Enter a code someone gave you<input name="token" autocomplete="off" required></label>
      <button class="btn" type="submit">Accept</button>
    </form>
    ${data.owners.length ? data.owners.map(sharedCard).join('') : '<p class="muted">Nobody has shared with you yet.</p>'}
  </section>

  <details class="card"><summary>Activity log</summary>
    ${data.activity.slice(0, 30).map((a) => `<p class="small">${fmtDateTime(a.at)} · ${esc(a.event.replace(/_/g, ' '))}${a.supporter ? ` · ${esc(a.supporter)}` : ''}</p>`).join('') || '<p class="muted">Nothing yet.</p>'}
  </details>`;
}

function emergencyControls(supporters, shares) {
  const active = shares.map((s) => `
    <div class="row"><span>Sharing with ${esc(s.supporter)} until ${fmtDateTime(s.endsAt)}</span>
      <button class="btn danger" data-action="end-emergency" data-id="${s.id}">End now</button></div>`).join('');
  if (!supporters.length) return `${active}<p class="muted">Invite a supporter first, on the Support Circle screen.</p>`;
  return `
  ${active ? `<section class="card warn">${active}</section>` : ''}
  <details class="card"><summary>Start emergency sharing</summary>
    <form data-form="emergency-start" class="stack">
      <label>Who?
        <select name="supporterId">${supporters.map((s) => `<option value="${s.supporterId}">${esc(s.name)}</option>`).join('')}</select>
      </label>
      <fieldset><legend>For how long?</legend>
        <div class="chips">${[30, 60, 120].map((m, i) => `<label class="chip"><input type="radio" name="minutes" value="${m}" ${i === 0 ? 'checked' : ''}><span>${m} min</span></label>`).join('')}</div>
      </fieldset>
      <label class="check"><input type="checkbox" name="includeCard" checked> <span>Include my emergency card (allergies, medications, contacts)</span></label>
      <button class="btn danger" type="submit">Start now</button>
    </form>
  </details>`;
}

export async function viewEmergency(S) {
  const e = S.emergency;
  const meds = S.meds.filter((m) => !m.archived);
  let controls = '<p class="muted">Sign in on the Support Circle screen to share your emergency card with a supporter.</p>';
  if (session()) {
    try {
      const [sup, shares] = await Promise.all([api.supporters(), api.myEmergencyShares()]);
      controls = sup.ok && shares.ok
        ? emergencyControls(sup.data.supporters, shares.data.shares)
        : '<p class="muted">Could not load emergency sharing right now.</p>';
    } catch {
      controls = '<p class="muted">No connection to the server. Emergency sharing needs one. Your card below works offline.</p>';
    }
  }
  return `
  <a href="#/home" class="back">← Home</a>
  <h2>Emergency card</h2>
  <div class="alert urgent" role="note">
    <strong>If it is an emergency, call now. Do not wait for the app.</strong>
    In South Africa dial <strong>112</strong> from a mobile or <strong>10177</strong> for an ambulance.
    Seek urgent care for severe chest pain, fainting, heavy bleeding that will not stop, sudden severe pain,
    or any thoughts of harming yourself (SADAG: 0800 567 567).
  </div>
  <section class="card">
    <h3>${esc(S.profile.name) || 'Name not set'}</h3>
    <p>Allergies: ${esc(e.allergies) || 'None recorded'}</p>
    <p>Medications: ${meds.map((m) => `${esc(m.name)} ${esc(m.dose)}`).join(', ') || 'None recorded'}</p>
    <p>Clinician: ${esc(e.clinician) || '—'}</p>
    <p>Nearest hospital: ${esc(e.hospital) || '—'}</p>
    <p>Emergency contacts:</p><pre class="plainpre">${esc(e.contacts) || '—'}</pre>
    <p>My red flags: ${esc(e.redFlags) || '—'}</p>
  </section>
  <section><h3>Share with a supporter</h3>${controls}</section>
  <details class="card"><summary>Edit emergency card</summary>
    <form data-form="emergency" class="stack">
      <label>Emergency contacts (one per line: name, number)<textarea name="contacts" rows="3">${esc(e.contacts)}</textarea></label>
      <label>Nearest hospital<input name="hospital" value="${esc(e.hospital)}"></label>
      <label>My clinician<input name="clinician" value="${esc(e.clinician)}"></label>
      <label>Allergies<input name="allergies" value="${esc(e.allergies)}"></label>
      <label>My personal red flags<textarea name="redFlags" rows="3">${esc(e.redFlags)}</textarea></label>
      <button class="btn btn-primary" type="submit">Save card</button>
    </form>
  </details>`;
}

// ---------- actions and forms ----------
export const circleActions = {
  'sign-out': async () => {
    if (session()) await api.logout().catch(() => {});
    clearSession();
    freshCode = null;
    rerender();
    toast('Signed out. Your daily log stays on this device.');
  },
  'dismiss-code': () => {
    freshCode = null;
    rerender();
  },
  'copy-code': async () => {
    try {
      await navigator.clipboard.writeText(freshCode.token);
      toast('Code copied.');
    } catch {
      toast('Select the code and copy it by hand.');
    }
  },
  activate: async (el) => {
    if (await ask(api.activate(el.dataset.id))) {
      toast('Access is on. They can see what you ticked.');
      rerender();
    }
  },
  'pause-supporter': async (el) => {
    const on = el.dataset.on === '1';
    if (await ask(api.pauseSupporter(el.dataset.id, on))) {
      toast(on ? 'Paused. They see nothing for now.' : 'Sharing resumed.');
      rerender();
    }
  },
  'revoke-supporter': async (el) => {
    const ok = await confirmDialog("Remove this person's access? They will no longer see anything shared.", { okLabel: 'Remove access', danger: true });
    if (!ok) return;
    if (await ask(api.revoke(el.dataset.id))) {
      toast('Access removed.');
      rerender();
    }
  },
  'pause-all': async () => {
    const me = await ask(api.me());
    if (!me) return;
    const on = !me.user.sharingPaused;
    if (await ask(api.pauseAll(on))) {
      toast(on ? 'All sharing is paused.' : 'Sharing is on again.');
      rerender();
    }
  },
  'end-emergency': async (el) => {
    if (await ask(api.endEmergency(el.dataset.id))) {
      toast('Emergency sharing ended.');
      rerender();
    }
  },
};

// After a code is created or resent: a sent code is reported, a code the owner must share is shown once.
function showIssued(data) {
  if (!data) return;
  if (data.delivery === 'sent') {
    toast(data.message);
    rerender();
    return;
  }
  freshCode = {
    token: data.token,
    acceptBy: data.acceptBy,
    note: data.delivery === 'failed' ? data.message : null,
  };
  rerender();
}

export const circleForms = {
  async auth(form) {
    const fd = new FormData(form);
    setApiBase(String(fd.get('server') || ''));
    const email = String(fd.get('email') || '').trim();
    const password = String(fd.get('password') || '');
    const data = fd.get('mode') === 'register'
      ? await ask(api.register(email, password, String(fd.get('displayName') || '').trim()))
      : await ask(api.login(email, password));
    if (!data) return;
    saveSession({ token: data.token, user: data.user });
    toast('Signed in.');
    rerender();
  },
  async invite(form) {
    const fd = new FormData(form);
    const channel = String(fd.get('channel') || 'email');
    const days = Number(fd.get('days')) || 30;
    const data = await ask(api.invite({
      relationship: String(fd.get('relationship')),
      channel,
      contact: channel === 'none' ? '' : String(fd.get('contact') || '').trim(),
      categories: fd.getAll('category').map(String),
      expiresAt: new Date(Date.now() + days * 864e5).toISOString(),
    }));
    showIssued(data);
  },
  async resend(form) {
    const fd = new FormData(form);
    const channel = String(fd.get('channel') || 'email');
    const days = Number(fd.get('days')) || 30;
    const data = await ask(api.resend(form.dataset.id, {
      channel,
      contact: channel === 'none' ? '' : String(fd.get('contact') || '').trim(),
      expiresAt: new Date(Date.now() + days * 864e5).toISOString(),
    }));
    showIssued(data);
  },
  async accept(form) {
    const token = String(new FormData(form).get('token') || '').trim();
    if (!token) return;
    if (await ask(api.accept(token))) {
      toast('Accepted. They need to turn on access before you see anything.');
      rerender();
    }
  },
  async 'emergency-start'(form) {
    const fd = new FormData(form);
    const started = await ask(api.startEmergency({
      supporterId: String(fd.get('supporterId')),
      minutes: Number(fd.get('minutes')),
      includeCard: fd.get('includeCard') === 'on',
    }));
    if (started) {
      toast('Emergency sharing is on. You can end it at any time.');
      rerender();
    }
  },
};

// Called when a supporter checkbox changes. Reverts the box if the server refuses.
export async function circleChange(el) {
  const ok = await ask(api.patchGrants(el.dataset.supporter, { [el.dataset.grant]: el.checked }));
  if (ok) toast(el.checked ? 'Shared.' : 'Stopped sharing that.');
  else el.checked = !el.checked;
}
