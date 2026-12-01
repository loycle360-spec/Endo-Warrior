import { load, save, uid, emptyState } from './store.js';
import {
  CATEGORIES, UNLOCKED, LOCKED, defaultGrants, sanitizeGrants, supporterSnapshot, isLive,
} from './permissions.js';

let S = load();

// ---------- helpers ----------
const $ = (sel) => document.querySelector(sel);
const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nowIso = () => new Date().toISOString();
const localDay = (offset = 0) => new Date(Date.now() + offset * 864e5).toLocaleDateString('en-CA');
const today = () => localDay(0);
const fmtDate = (s) =>
  new Date(s.length === 10 ? `${s}T12:00:00` : s).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtDateTime = (s) =>
  new Date(s).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const commit = () => save(S);
const str = (fd, k) => (fd.get(k) ?? '').toString().trim();
const raw = (fd, k) => (fd.get(k) ?? '').toString();
const all = (fd, k) => fd.getAll(k).map(String);
const num = (fd, k) => {
  const v = fd.get(k);
  return v === null || v === '' ? null : Number(v);
};
const byDate = (a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || ''));
const go = (hash) => (location.hash === hash ? route() : (location.hash = hash));

function audit(type, detail = '') {
  S.audit.unshift({ id: uid(), type, detail, at: nowIso() });
  S.audit.length = Math.min(S.audit.length, 500);
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2800);
}
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- vocabulary ----------
const CONDITIONS = [
  ['endometriosis', 'Endometriosis'],
  ['adenomyosis', 'Adenomyosis'],
  ['fibroids', 'Fibroids'],
  ['pelvic_pain', 'Suspected / undiagnosed pelvic pain'],
  ['other', 'Other or related'],
];
const SYMPTOMS = [
  'Pelvic pain', 'Heavy bleeding', 'Fatigue', 'Nausea', 'Bloating', 'Bowel pain',
  'Bladder pain', 'Painful sex', 'Back pain', 'Headache', 'Poor sleep', 'Brain fog', 'Low mood',
];
const HELPED = ['Heat', 'Rest', 'Medication', 'Food / fluids', 'Gentle movement', 'Distraction', 'Support person'];
const NEEDS = ['Company', 'Practical help', 'Quiet, no advice', 'Check in later'];
const PAIN_LOCATIONS = ['Lower abdomen', 'Pelvis', 'Lower back', 'Hips / thighs', 'Rectum', 'Bladder area'];
const PAIN_TYPES = ['Cramping', 'Stabbing', 'Burning', 'Pressure', 'Throbbing'];
const CYCLE_REL = ['Menstrual', 'Cyclical, not menstrual', 'Not cycle-related', 'Not sure'];
const BLEEDING = [['none', 'None'], ['spotting', 'Spotting'], ['light', 'Light'], ['moderate', 'Moderate'], ['heavy', 'Heavy'], ['unsure', 'Not sure']];
const IMPACT = ['Missed work', 'Missed school', 'Could not do daily tasks', 'Cancelled plans', 'Exercise limited', 'Intimacy affected', 'Caregiving affected'];
const TRIGGERS = ['Stress', 'Poor sleep', 'Food', 'Alcohol', 'Exercise', 'Travel', 'Hormonal change', 'Weather'];
const MED_TYPES = [['pain', 'Pain relief'], ['hormonal', 'Hormonal treatment'], ['contraceptive', 'Contraceptive'], ['supplement', 'Supplement'], ['procedure', 'Procedure'], ['other', 'Other']];
const APPT_TYPES = ['Gynaecology', 'Pain clinic', 'GP', 'Physiotherapy', 'Psychology', 'Scan / test', 'Other'];
const RELATIONSHIPS = ['partner', 'family', 'friend', 'carer', 'other'];
const CHECKIN = { okay: 'Doing okay', hard_day: 'Having a hard day', flare: 'In flare', need_company: 'Needs company' };

// ---------- input builders ----------
const pairs = (items) => items.map((i) => (Array.isArray(i) ? i : [i, i]));
const radios = (name, items, sel) =>
  pairs(items).map(([v, l]) => `<label class="chip"><input type="radio" name="${name}" value="${esc(v)}" ${sel === v ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('');
const checks = (name, items, sel = []) =>
  pairs(items).map(([v, l]) => `<label class="chip"><input type="checkbox" name="${name}" value="${esc(v)}" ${sel.includes(v) ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('');
const rows = (arr) =>
  arr.length ? `<ul class="plain">${arr.map(([k, v]) => `<li>${esc(k)} · ${v}×</li>`).join('')}</ul>` : '<p class="muted">Nothing recorded yet.</p>';
const tally = (arr) =>
  Object.entries(arr.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1]).slice(0, 6);
const addDays = (n) => localDay(n);

// ---------- derived data ----------
const activeFlare = () => S.entries.filter((e) => e.kind === 'flare' && !e.endedAt).at(-1) ?? null;
const activeMeds = () => S.meds.filter((m) => !m.archived);
const takenToday = (medId) =>
  S.doses.filter((d) => d.day === today() && d.medId === medId && (d.status === 'taken' || d.status === 'late')).length;
const daysLeft = (m) => (m.remaining == null || !m.dosesPerDay ? null : Math.floor(m.remaining / m.dosesPerDay));
const refillsDue = () => activeMeds().filter((m) => daysLeft(m) !== null && daysLeft(m) <= (m.refillLeadDays ?? 7));
const upcomingAppts = () => S.appointments.filter((a) => a.date >= today()).sort(byDate);

function visitSummary(days = 90) {
  const since = localDay(-days);
  const daily = S.entries.filter((e) => e.kind === 'daily' && e.date >= since);
  const flares = S.entries.filter((e) => e.kind === 'flare' && e.at.slice(0, 10) >= since);
  const pains = daily.map((e) => e.painScore).filter((v) => typeof v === 'number');
  return {
    flares: flares.length,
    avgPain: pains.length ? (pains.reduce((a, b) => a + b, 0) / pains.length).toFixed(1) : null,
    absences: daily.filter((e) => (e.impact || []).some((i) => i.startsWith('Missed'))).length,
    heavy: daily.filter((e) => e.bleeding === 'heavy').length,
    taken: S.doses.filter((d) => d.day >= since && (d.status === 'taken' || d.status === 'late')).length,
    topSymptoms: tally([...daily.flatMap((e) => e.symptoms || []), ...flares.map((f) => f.symptom).filter(Boolean)]),
    topHelped: tally([...daily.flatMap((e) => e.helped || []), ...flares.flatMap((f) => f.helped || [])]),
  };
}

// ---------- views ----------
function viewHome() {
  const meds = activeMeds();
  const doneMeds = meds.filter((m) => takenToday(m.id) > 0).length;
  const next = upcomingAppts()[0];
  const refills = refillsDue();
  const flare = activeFlare();
  const loggedToday = S.entries.some((e) => e.kind === 'daily' && e.date === today());
  const ci = S.checkIn;
  return `
  <section class="hero">
    <p class="kicker">${S.profile.name ? `Hi ${esc(S.profile.name)}` : 'Welcome'}</p>
    <h2>Today is a blank page, not a test.</h2>
    <p class="muted">Log what you can, when you can.</p>
  </section>
  ${flare ? `<a class="alert" href="#/flare">A flare is open since ${fmtDateTime(flare.at)}. Open flare mode.</a>` : ''}
  <a class="btn btn-primary big" href="#/flare">I'm in a flare</a>
  <section class="card">
    <h3>How are you right now?</h3>
    <div class="chips">
      ${Object.entries(CHECKIN).map(([v, l]) => `<button class="chip-btn ${ci?.status === v ? 'on' : ''}" data-action="checkin" data-status="${v}">${l}</button>`).join('')}
    </div>
    ${ci ? `<p class="small muted">Updated ${fmtDateTime(ci.at)}</p>` : ''}
  </section>
  <section class="card">
    <h3>Today</h3>
    <ul class="plain">
      <li>Medications: ${doneMeds} of ${meds.length} taken</li>
      <li>Next appointment: ${next ? `${fmtDate(next.date)} ${esc(next.time)}` : '<a href="#/care">None booked</a>'}</li>
      <li>Repeat prescriptions: ${refills.length ? `${refills.map((m) => esc(m.name)).join(', ')} due soon` : 'All good'}</li>
      <li>Daily log: ${loggedToday ? 'Logged ✓' : '<a href="#/log">Log in under 30 seconds</a>'}</li>
    </ul>
  </section>`;
}

function viewFlare() {
  const d = S.draft?.kind === 'flare' ? S.draft : {};
  const last = S.entries.filter((e) => e.kind === 'flare').at(-1);
  return `
  <div class="flare-screen">
    <a href="#/home" class="back">← Home</a>
    <h2>I'm in a flare</h2>
    <p class="muted">Tap what fits. Skip anything. Everything saves as you go.</p>
    <form id="flareForm" data-form="flare" class="stack">
      <fieldset><legend>How severe right now?</legend>
        <div class="grid-2 big">${radios('severity', [['mild', 'Mild'], ['moderate', 'Moderate'], ['severe', 'Severe'], ['unbearable', 'Unbearable']], d.severity)}</div>
      </fieldset>
      <fieldset><legend>Main symptom</legend>
        <div class="chips">${radios('symptom', SYMPTOMS.slice(0, 8), d.symptom)}</div>
      </fieldset>
      <fieldset><legend>What do you need?</legend>
        <div class="chips">${radios('need', NEEDS, d.need)}</div>
      </fieldset>
      <fieldset><legend>What helps?</legend>
        <div class="chips">${checks('helped', HELPED, d.helped || [])}</div>
      </fieldset>
      <label>Note (voice typing works too)
        <textarea name="notes" rows="2">${esc(d.notes)}</textarea>
      </label>
      <p id="draftStatus" class="small muted" aria-live="polite">${S.draft ? 'Draft saved on this device' : 'Nothing saved yet'}</p>
      <div class="row">
        <button class="btn btn-primary big" type="submit">Save flare</button>
        <button class="btn" type="button" data-action="close-flare">Close for now</button>
      </div>
    </form>
    <div class="row">
      ${last ? '<button class="btn" data-action="same-as-last">Same as last flare</button>' : ''}
      ${activeFlare() ? '<button class="btn" data-action="flare-easing">Flare easing or ended</button>' : ''}
    </div>
    <p class="small muted">Not a diagnosis. If symptoms feel severe or unusual, seek medical help now.</p>
  </div>`;
}

function viewLog() {
  const min = localDay(-30);
  return `
  <h2>Daily log</h2>
  <p class="muted">Rough estimates are fine. Skip anything you do not want to answer.</p>
  <button class="btn" data-action="quick-nothing">Nothing to report today</button>
  <form data-form="daily" class="stack card">
    <label>Date
      <input type="date" name="date" value="${today()}" min="${min}" max="${today()}">
    </label>
    <fieldset><legend>Pain (0 = none, 10 = worst)</legend>
      <div class="pain-scale">${Array.from({ length: 11 }, (_, i) => `<label class="pain-btn"><input type="radio" name="painScore" value="${i}"><span>${i}</span></label>`).join('')}</div>
    </fieldset>
    <fieldset><legend>Where</legend><div class="chips">${checks('painLocation', PAIN_LOCATIONS)}</div></fieldset>
    <fieldset><legend>What it feels like</legend><div class="chips">${checks('painType', PAIN_TYPES)}</div></fieldset>
    <fieldset><legend>Connection to my cycle</legend><div class="chips">${radios('cycleRelation', CYCLE_REL)}</div></fieldset>
    <fieldset><legend>Bleeding</legend><div class="chips">${radios('bleeding', BLEEDING)}</div></fieldset>
    <fieldset><legend>Other symptoms</legend><div class="chips">${checks('symptom', SYMPTOMS)}</div></fieldset>
    <fieldset><legend>How it affected me</legend><div class="chips">${checks('impact', IMPACT)}</div></fieldset>
    <fieldset><legend>Possible triggers</legend><div class="chips">${checks('trigger', TRIGGERS)}</div></fieldset>
    <fieldset><legend>What helped</legend><div class="chips">${checks('helped', HELPED)}</div></fieldset>
    <label>Note (optional)<textarea name="note" rows="3"></textarea></label>
    <button class="btn btn-primary" type="submit">Save entry</button>
  </form>`;
}

function medForm(m = {}) {
  return `
  <form data-form="med" class="stack">
    <label>Name<input name="name" required value="${esc(m.name)}"></label>
    <label>Dose<input name="dose" placeholder="e.g. 500 mg" value="${esc(m.dose)}"></label>
    <label>Purpose<input name="purpose" value="${esc(m.purpose)}"></label>
    <fieldset><legend>Type</legend><div class="chips">${radios('type', MED_TYPES, m.type || 'pain')}</div></fieldset>
    <label>Times (e.g. 08:00, 20:00)<input name="times" value="${esc(m.times)}"></label>
    <label>Doses per day<input type="number" name="dosesPerDay" min="1" max="12" value="${m.dosesPerDay ?? 1}"></label>
    <label>Units left in pack<input type="number" name="remaining" min="0" value="${m.remaining ?? ''}"></label>
    <label>Warn me this many days before running out<input type="number" name="refillLeadDays" min="1" max="60" value="${m.refillLeadDays ?? 7}"></label>
    <label>Prescriber<input name="prescriber" value="${esc(m.prescriber)}"></label>
    <label>Pharmacy<input name="pharmacy" value="${esc(m.pharmacy)}"></label>
    <button class="btn btn-primary" type="submit">Save medication</button>
  </form>`;
}

function viewMeds() {
  const meds = activeMeds();
  return `
  <h2>Medications</h2>
  ${meds.length ? meds.map(medCard).join('') : '<p class="muted">Add painkillers, hormonal treatment, supplements, and procedures below.</p>'}
  <details class="card"><summary>+ Add medication</summary>${medForm()}</details>
  <button class="btn" data-action="print">Print medication list</button>`;
}

function medCard(m) {
  const left = daysLeft(m);
  const low = left !== null && left <= (m.refillLeadDays ?? 7);
  return `
  <article class="card">
    <header><h3>${esc(m.name)} ${esc(m.dose)}</h3>
      <p class="small muted">${esc(m.purpose)} · ${esc(m.times) || 'times not set'} · ${esc(m.prescriber)} ${esc(m.pharmacy)}</p>
    </header>
    <p class="small">${takenToday(m.id)} of ${m.dosesPerDay} taken today</p>
    ${left !== null ? `<p class="${low ? 'warn-text' : ''}">About ${left} day${left === 1 ? '' : 's'} of supply left${m.refillRequestedAt ? ' · refill requested' : ''}</p>` : ''}
    <div class="row">
      <button class="btn btn-primary" data-action="dose" data-id="${m.id}" data-status="taken">Taken</button>
      <button class="btn" data-action="dose" data-id="${m.id}" data-status="late">Taken late</button>
      <button class="btn" data-action="dose" data-id="${m.id}" data-status="skipped">Skipped</button>
    </div>
    <div class="row small">
      ${low && !m.refillRequestedAt ? `<button class="btn" data-action="refill" data-id="${m.id}">Mark refill requested</button>` : ''}
      <button class="link" data-action="archive-med" data-id="${m.id}">Stop tracking</button>
    </div>
  </article>`;
}

function apptForm(a = {}) {
  return `
  <form data-form="appt" class="stack">
    <label>Date<input type="date" name="date" required value="${a.date ?? ''}"></label>
    <label>Time<input type="time" name="time" value="${a.time ?? ''}"></label>
    <fieldset><legend>Type</legend><div class="chips">${radios('type', APPT_TYPES, a.type || 'Gynaecology')}</div></fieldset>
    <label>Clinician<input name="clinician" value="${esc(a.clinician)}"></label>
    <label>Location or video link<input name="location" value="${esc(a.location)}"></label>
    <label>Questions to ask (one per line)<textarea name="questions" rows="4">${esc(a.questions)}</textarea></label>
    <button class="btn btn-primary" type="submit">Save appointment</button>
  </form>`;
}

function apptCard(a) {
  const qs = (a.questions || '').split('\n').filter(Boolean);
  return `
  <article class="card">
    <h3>${fmtDate(a.date)} ${esc(a.time)}</h3>
    <p class="small muted">${esc(a.type)} · ${esc(a.clinician)} · ${esc(a.location)}</p>
    ${qs.length ? `<ul class="plain small">${qs.map((q) => `<li>${esc(q)}</li>`).join('')}</ul>` : ''}
    <button class="link" data-action="remove-appt" data-id="${a.id}">Remove</button>
  </article>`;
}

function viewCare() {
  const up = upcomingAppts();
  const past = S.appointments.filter((a) => a.date < today()).sort(byDate).reverse().slice(0, 10);
  return `
  <h2>Care</h2>
  <section class="card"><h3>Upcoming</h3>${up.length ? up.map(apptCard).join('') : '<p class="muted">Nothing booked.</p>'}</section>
  <a class="btn btn-primary" href="#/prep">Build visit summary</a>
  <details class="card"><summary>+ Add appointment</summary>${apptForm()}</details>
  ${past.length ? `<section class="card"><h3>Past</h3>${past.map(apptCard).join('')}</section>` : ''}`;
}

function viewPrep() {
  const s = visitSummary(90);
  const next = upcomingAppts()[0];
  const qs = next?.questions ? next.questions.split('\n').filter(Boolean) : [];
  return `
  <div class="toolbar no-print">
    <a href="#/care" class="back">← Care</a>
    <button class="btn" data-action="print">Print or save as PDF</button>
  </div>
  <h2>Visit summary</h2>
  <p class="muted">Last 90 days · made ${fmtDate(today())} · from self-logged data. Not a diagnosis.</p>
  <section class="card"><h3>Overview</h3>
    <ul class="plain">
      <li>Flares logged: ${s.flares}</li>
      <li>Average pain (0–10): ${s.avgPain ?? 'not recorded'}</li>
      <li>Days with missed work or school: ${s.absences}</li>
      <li>Heavy bleeding days: ${s.heavy}</li>
      <li>Medication doses logged as taken: ${s.taken}</li>
    </ul>
  </section>
  <section class="card"><h3>Top symptoms</h3>${rows(s.topSymptoms)}</section>
  <section class="card"><h3>What helped</h3>${rows(s.topHelped)}</section>
  <section class="card"><h3>Medications</h3>
    ${activeMeds().map((m) => `<p>${esc(m.name)} ${esc(m.dose)}: ${esc(m.purpose)}</p>`).join('') || '<p class="muted">None recorded.</p>'}
  </section>
  <section class="card"><h3>My questions</h3>
    ${qs.length ? `<ol>${qs.map((q) => `<li>${esc(q)}</li>`).join('')}</ol>` : '<p class="muted">Add questions to your next appointment.</p>'}
  </section>`;
}

function renderPreview(p) {
  if (!p.active) {
    return `<p class="muted">Nothing is shared right now${p.reason === 'paused' ? ' because sharing is paused' : ' because access is off or expired'}.</p>`;
  }
  const lines = [];
  if (p.status) lines.push(`Check-in: ${CHECKIN[p.status] ?? p.status}${p.need ? ` · needs: ${p.need}` : ''}`);
  if (p.medications) lines.push(`Medications: ${p.medications.taken} of ${p.medications.total} taken today`);
  if (p.nextAppointment) lines.push(`Next appointment: ${fmtDate(p.nextAppointment.date)} ${p.nextAppointment.time}`);
  if (p.severeFlare) lines.push('Severe flare logged in the last 12 hours');
  return lines.length
    ? lines.map((l) => `<p class="small">${esc(l)}</p>`).join('')
    : '<p class="muted">Nothing from the enabled options has data yet.</p>';
}

function supporterForm(s) {
  const grants = s ? s.grants : defaultGrants();
  const exp = s ? s.expiresAt.slice(0, 10) : addDays(90);
  return `
  <form data-form="supporter" ${s ? `data-id="${s.id}"` : ''} class="stack">
    <label>Name<input name="name" required value="${esc(s?.name)}" autocomplete="off"></label>
    <label>Relationship
      <select name="relationship">${RELATIONSHIPS.map((r) => `<option value="${r}" ${s?.relationship === r ? 'selected' : ''}>${r}</option>`).join('')}</select>
    </label>
    <label>Contact (kept on this device only)<input name="contact" value="${esc(s?.contact)}" placeholder="Phone or email"></label>
    <fieldset><legend>Tick what they can see</legend>
      ${UNLOCKED.map((k) => `
        <label class="check"><input type="checkbox" name="grant" value="${k}" ${grants[k] ? 'checked' : ''}>
          <span><strong>${CATEGORIES[k].label}</strong><br><span class="small muted">${CATEGORIES[k].help}</span></span>
        </label>`).join('')}
      <p class="small"><strong>Always private:</strong> ${LOCKED.map((k) => CATEGORIES[k].label).join(', ')}.</p>
    </fieldset>
    <label>Access ends<input type="date" name="expiresAt" required value="${exp}" min="${today()}"></label>
    <button class="btn btn-primary" type="submit">${s ? 'Save changes' : 'Add supporter'}</button>
  </form>`;
}

function supporterCard(s) {
  const status = s.revokedAt ? 'revoked' : s.status === 'paused' ? 'paused' : isLive(s) ? 'active' : 'expired';
  const on = UNLOCKED.filter((k) => s.grants[k]).map((k) => CATEGORIES[k].label);
  return `
  <article class="card supporter">
    <header>
      <h3>${esc(s.name)} <span class="badge ${status}">${status}</span></h3>
      <p class="small muted">${esc(s.relationship)} · access ends ${fmtDate(s.expiresAt)}</p>
    </header>
    <p class="small">Can see: ${on.length ? on.join(', ') : 'nothing right now'}</p>
    <p class="small muted">Never: ${LOCKED.map((k) => CATEGORIES[k].label).join(', ')}</p>
    ${s.revokedAt ? '' : `
      <div class="row">
        <button class="btn" data-action="toggle-supporter" data-id="${s.id}">${s.status === 'paused' ? 'Resume' : 'Pause'}</button>
        <button class="btn danger" data-action="revoke" data-id="${s.id}">Revoke access</button>
      </div>
      <details><summary>Edit access</summary>${supporterForm(s)}</details>`}
    <details><summary>What ${esc(s.name)} sees right now</summary>${renderPreview(supporterSnapshot(S, s))}</details>
  </article>`;
}

function viewCircle() {
  const paused = S.settings.sharingPaused;
  return `
  <h2>Support Circle</h2>
  <p class="muted">You control what is shared. Supporters see only the boxes you tick.</p>
  <section class="card ${paused ? 'warn' : ''}">
    <p><strong>${paused ? 'All sharing is paused.' : 'Sharing is on.'}</strong></p>
    <button class="btn ${paused ? 'btn-primary' : ''}" data-action="pause-all">${paused ? 'Resume sharing' : 'Pause all sharing'}</button>
  </section>
  ${S.supporters.length ? S.supporters.map(supporterCard).join('') : '<p class="muted">No supporters yet. Add someone you trust.</p>'}
  <details class="card"><summary>+ Add a supporter</summary>${supporterForm()}</details>
  <section class="card"><h3>Private activity log</h3>
    ${S.audit.slice(0, 20).map((a) => `<p class="small">${fmtDateTime(a.at)} · ${esc(a.type.replace(/_/g, ' '))} ${esc(a.detail)}</p>`).join('') || '<p class="muted">Nothing yet.</p>'}
  </section>`;
}

function viewEmergency() {
  const e = S.emergency;
  const meds = activeMeds();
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

function viewSettings() {
  const p = S.profile;
  const st = S.settings;
  return `
  <h2>Settings</h2>
  <section class="card"><h3>About you</h3>
    <form data-form="profile" class="stack">
      <label>Name (optional)<input name="name" value="${esc(p.name)}"></label>
      <fieldset><legend>Conditions (select all that apply)</legend>
        ${CONDITIONS.map(([v, l]) => `<label class="check"><input type="checkbox" name="condition" value="${v}" ${p.conditions.includes(v) ? 'checked' : ''}> ${l}</label>`).join('')}
      </fieldset>
      <fieldset><legend>Bleeding pattern</legend>
        <div class="chips">${radios('cycleType', [['regular', 'Regular'], ['irregular', 'Irregular'], ['none', 'No periods'], ['na', 'Not applicable']], p.cycleType)}</div>
      </fieldset>
      <button class="btn btn-primary" type="submit">Save</button>
    </form>
  </section>
  <section class="card"><h3>Comfort</h3>
    ${[['largeText', 'Larger text'], ['highContrast', 'High contrast'], ['darkMode', 'Dark mode'], ['reducedMotion', 'Reduce motion'], ['remindersPaused', 'Pause reminders (no streaks, no guilt)']]
      .map(([k, l]) => `<label class="check"><input type="checkbox" data-setting="${k}" ${st[k] ? 'checked' : ''}> ${l}</label>`).join('')}
  </section>
  <section class="card"><h3>Your data</h3>
    <p class="small muted">Stored only on this device in this version. Nothing is sent to a server.</p>
    <div class="row">
      <button class="btn" data-action="export-json">Export everything (JSON)</button>
      <button class="btn" data-action="export-csv">Export entries (CSV)</button>
    </div>
    <form data-form="wipe" class="stack">
      <label>Type DELETE to erase everything on this device<input name="confirm" autocomplete="off"></label>
      <button class="btn danger" type="submit">Delete all data</button>
    </form>
  </section>
  <p class="small muted">Endo-Warrior is a personal record, not medical advice or a diagnosis. Talk to your clinician about symptoms and treatment.</p>`;
}

const VIEWS = {
  home: viewHome, flare: viewFlare, log: viewLog, meds: viewMeds, care: viewCare,
  prep: viewPrep, circle: viewCircle, settings: viewSettings, emergency: viewEmergency,
};

function route() {
  const name = location.hash.replace(/^#\/?/, '').split('?')[0] || 'home';
  const key = VIEWS[name] ? name : 'home';
  document.body.dataset.view = key;
  $('#main').innerHTML = VIEWS[key]();
  document.querySelectorAll('[data-nav]').forEach((a) => {
    a.setAttribute('aria-current', a.dataset.nav === key ? 'page' : 'false');
  });
  window.scrollTo(0, 0);
}

function applySettings() {
  const r = document.documentElement;
  const s = S.settings;
  r.classList.toggle('large-text', !!s.largeText);
  r.classList.toggle('high-contrast', !!s.highContrast);
  r.classList.toggle('dark', !!s.darkMode);
  r.classList.toggle('reduce-motion', !!s.reducedMotion);
}

function autosaveFlare() {
  const f = $('#flareForm');
  if (!f) return;
  const fd = new FormData(f);
  S.draft = {
    kind: 'flare',
    severity: str(fd, 'severity') || null,
    symptom: str(fd, 'symptom') || null,
    need: str(fd, 'need') || null,
    helped: all(fd, 'helped'),
    notes: raw(fd, 'notes'),
    startedAt: S.draft?.startedAt ?? nowIso(),
    updatedAt: nowIso(),
  };
  commit();
  const status = $('#draftStatus');
  if (status) status.textContent = 'Draft saved on this device';
}

// ---------- actions (buttons) ----------
const actions = {
  checkin(el) {
    S.checkIn = { status: el.dataset.status, need: null, at: nowIso() };
    commit();
    audit('check_in', el.dataset.status);
    route();
    toast('Updated');
  },
  'close-flare'() {
    go('#/home');
    toast('Your draft is kept. Come back any time.');
  },
  'same-as-last'() {
    const last = S.entries.filter((e) => e.kind === 'flare').at(-1);
    if (!last) return toast('No earlier flare to copy yet.');
    S.draft = {
      ...(S.draft ?? { kind: 'flare', startedAt: nowIso() }),
      severity: last.severity,
      symptom: last.symptom,
      updatedAt: nowIso(),
    };
    commit();
    route();
  },
  'flare-easing'() {
    const f = activeFlare();
    if (!f) return;
    f.endedAt = nowIso();
    commit();
    audit('flare_ended');
    route();
    toast('Marked as easing. Be gentle with yourself.');
  },
  'quick-nothing'() {
    S.entries.push({ id: uid(), kind: 'daily', date: today(), at: nowIso(), painScore: 0, bleeding: 'none', symptoms: [], impact: [], triggers: [], helped: [], painLocations: [], painTypes: [], note: '' });
    commit();
    audit('daily_logged', 'nothing to report');
    go('#/home');
    toast('Logged. Thank you.');
  },
  dose(el) {
    const m = S.meds.find((x) => x.id === el.dataset.id);
    if (!m) return;
    const status = el.dataset.status;
    S.doses.push({ id: uid(), medId: m.id, day: today(), status, at: nowIso() });
    if ((status === 'taken' || status === 'late') && m.remaining > 0) m.remaining -= 1;
    commit();
    audit('dose', `${status}: ${m.name}`);
    route();
  },
  refill(el) {
    const m = S.meds.find((x) => x.id === el.dataset.id);
    if (!m) return;
    m.refillRequestedAt = nowIso();
    commit();
    route();
    toast('Refill marked as requested. Remember to call or visit the pharmacy.');
  },
  'archive-med'(el) {
    const m = S.meds.find((x) => x.id === el.dataset.id);
    if (!m || !confirm(`Stop tracking ${m.name}? Past entries are kept.`)) return;
    m.archived = true;
    commit();
    route();
  },
  'remove-appt'(el) {
    if (!confirm('Remove this appointment?')) return;
    S.appointments = S.appointments.filter((a) => a.id !== el.dataset.id);
    commit();
    route();
  },
  'toggle-supporter'(el) {
    const s = S.supporters.find((x) => x.id === el.dataset.id);
    if (!s || s.revokedAt) return;
    s.status = s.status === 'paused' ? 'active' : 'paused';
    commit();
    audit(s.status === 'paused' ? 'sharing_paused' : 'sharing_resumed', s.name);
    route();
  },
  revoke(el) {
    const s = S.supporters.find((x) => x.id === el.dataset.id);
    if (!s || !confirm(`Remove ${s.name}'s access? They will no longer see anything shared.`)) return;
    s.status = 'revoked';
    s.revokedAt = nowIso();
    commit();
    audit('access_revoked', s.name);
    route();
    toast(`${s.name}'s access is removed.`);
  },
  'pause-all'() {
    S.settings.sharingPaused = !S.settings.sharingPaused;
    commit();
    audit(S.settings.sharingPaused ? 'all_sharing_paused' : 'all_sharing_resumed');
    route();
  },
  print: () => window.print(),
  'export-json'() {
    download(`endo-warrior-${today()}.json`, JSON.stringify(S, null, 2), 'application/json');
  },
  'export-csv'() {
    const cols = ['date', 'kind', 'painScore', 'bleeding', 'severity', 'symptom', 'symptoms', 'impact', 'triggers', 'helped', 'note'];
    const cell = (v) => `"${String(Array.isArray(v) ? v.join('; ') : v ?? '').replace(/"/g, '""')}"`;
    const body = S.entries
      .map((e) => ({ ...e, date: e.date ?? e.at.slice(0, 10), note: e.note ?? e.notes ?? '' }))
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((r) => cols.map((c) => cell(r[c])).join(','));
    download(`endo-warrior-entries-${today()}.csv`, [cols.join(','), ...body].join('\n'), 'text/csv');
  },
};

// ---------- forms ----------
const forms = {
  flare(form) {
    const fd = new FormData(form);
    const draft = S.draft?.kind === 'flare' ? S.draft : {};
    const entry = {
      id: uid(),
      kind: 'flare',
      at: draft.startedAt ?? nowIso(),
      severity: str(fd, 'severity') || null,
      symptom: str(fd, 'symptom') || null,
      need: str(fd, 'need') || null,
      helped: all(fd, 'helped'),
      notes: raw(fd, 'notes'),
      endedAt: null,
    };
    S.entries.push(entry);
    if (entry.need) S.checkIn = { status: 'flare', need: entry.need, at: nowIso() };
    S.draft = null;
    audit('flare_logged', entry.severity || 'severity not set');
    commit();
    go('#/home');
    toast('Saved. You can add more later.');
  },
  daily(form) {
    const fd = new FormData(form);
    const date = str(fd, 'date') || today();
    S.entries.push({
      id: uid(),
      kind: 'daily',
      date,
      at: nowIso(),
      painScore: num(fd, 'painScore'),
      bleeding: str(fd, 'bleeding') || null,
      painLocations: all(fd, 'painLocation'),
      painTypes: all(fd, 'painType'),
      cycleRelation: str(fd, 'cycleRelation') || null,
      symptoms: all(fd, 'symptom'),
      impact: all(fd, 'impact'),
      triggers: all(fd, 'trigger'),
      helped: all(fd, 'helped'),
      note: raw(fd, 'note'),
    });
    audit('daily_logged', date);
    commit();
    go('#/home');
    toast('Saved. Thank you for logging.');
  },
  med(form) {
    const fd = new FormData(form);
    const name = str(fd, 'name');
    if (!name) return toast('Add a medication name.');
    S.meds.push({
      id: uid(),
      name,
      dose: str(fd, 'dose'),
      purpose: str(fd, 'purpose'),
      type: str(fd, 'type') || 'other',
      times: str(fd, 'times'),
      dosesPerDay: num(fd, 'dosesPerDay') || 1,
      remaining: num(fd, 'remaining'),
      refillLeadDays: num(fd, 'refillLeadDays') ?? 7,
      prescriber: str(fd, 'prescriber'),
      pharmacy: str(fd, 'pharmacy'),
      refillRequestedAt: null,
      archived: false,
    });
    audit('medication_added', name);
    commit();
    route();
    toast('Medication saved.');
  },
  appt(form) {
    const fd = new FormData(form);
    const date = str(fd, 'date');
    if (!date) return toast('Choose a date.');
    S.appointments.push({
      id: uid(),
      date,
      time: str(fd, 'time'),
      type: str(fd, 'type'),
      clinician: str(fd, 'clinician'),
      location: str(fd, 'location'),
      questions: raw(fd, 'questions').trim(),
    });
    commit();
    route();
    toast('Appointment saved.');
  },
  supporter(form) {
    const fd = new FormData(form);
    const name = str(fd, 'name');
    const expires = new Date(`${str(fd, 'expiresAt')}T23:59:59`);
    if (!name) return toast('Add a name.');
    if (!(expires > new Date())) return toast('Choose a future end date.');
    const grants = sanitizeGrants(Object.fromEntries(all(fd, 'grant').map((k) => [k, true])));
    const fields = {
      name,
      relationship: str(fd, 'relationship'),
      contact: str(fd, 'contact'),
      grants,
      expiresAt: expires.toISOString(),
    };
    const id = form.dataset.id;
    if (id) {
      const s = S.supporters.find((x) => x.id === id);
      if (!s || s.revokedAt) return toast('This supporter was removed. Invite them again.');
      Object.assign(s, fields);
      audit('permissions_changed', name);
      toast('Access updated.');
    } else {
      S.supporters.push({ id: uid(), ...fields, status: 'active', createdAt: nowIso(), revokedAt: null });
      audit('supporter_added', name);
      toast(`${name} added with the boxes you ticked.`);
    }
    commit();
    route();
  },
  profile(form) {
    const fd = new FormData(form);
    S.profile = {
      name: str(fd, 'name'),
      conditions: all(fd, 'condition'),
      cycleType: str(fd, 'cycleType'),
    };
    commit();
    toast('Saved.');
  },
  emergency(form) {
    const fd = new FormData(form);
    S.emergency = {
      contacts: raw(fd, 'contacts').trim(),
      hospital: str(fd, 'hospital'),
      clinician: str(fd, 'clinician'),
      allergies: str(fd, 'allergies'),
      redFlags: raw(fd, 'redFlags').trim(),
    };
    commit();
    route();
    toast('Emergency card saved.');
  },
  wipe(form) {
    const fd = new FormData(form);
    if (str(fd, 'confirm') !== 'DELETE') return toast('Type DELETE to confirm.');
    S = emptyState();
    commit();
    applySettings();
    go('#/home');
    toast('All data erased from this device.');
  },
};

// ---------- wiring ----------
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  const fn = el && actions[el.dataset.action];
  if (fn) {
    e.preventDefault();
    fn(el);
  }
});
document.addEventListener('submit', (e) => {
  const form = e.target;
  const fn = form.dataset?.form && forms[form.dataset.form];
  if (!fn) return;
  e.preventDefault();
  fn(form);
});
for (const type of ['input', 'change']) {
  document.addEventListener(type, (e) => {
    if (e.target.closest('#flareForm')) autosaveFlare();
    const key = e.target.dataset?.setting;
    if (key) {
      S.settings[key] = e.target.checked;
      commit();
      applySettings();
    }
  });
}
window.addEventListener('hashchange', route);
applySettings();
if (!location.hash) location.hash = '#/home';
route();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Offline mode unavailable', err));
}
