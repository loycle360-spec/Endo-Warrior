# Endo-Warrior

Tracking and Support App for Endo-Warriors

A private, consent-first companion for people living with endometriosis, adenomyosis, fibroids and
overlapping pelvic-pain conditions. It tracks pain and flares, medications and repeat prescriptions,
appointments, and lets you share only what you choose with a supporter.
> Not medical advice. Not a diagnosis. Contact your clinician or emergency services when in doubt.

## Run it

```bash
npm start            # serves on http://localhost:8080
npm test             # permission-rule tests (Node 18+)
```

Open `http://localhost:8080` in a browser. Install it to your home screen from the browser menu.
ES modules and service workers need `http://localhost` or HTTPS, so opening the file directly will not work.

## What is in this version

| Screen | Purpose |
|---|---|
| Home | Check-in (doing okay / hard day / flare / needs company), flare entry point, today's summary |
| I'm in a flare | Severity, main symptom, need, what helps, note. Autosaves every change. "Same as last flare" and "Flare easing or ended" |
| Log | Daily entry: pain 0–10, location, pain type, cycle link, bleeding, symptoms, impact, triggers, what helped. "Nothing to report today" in one tap. Back-dated up to 30 days |
| Meds | Taken / late / skipped, doses-today count, supply countdown, refill-requested flag, printable list |
| Care | Appointments with questions to ask. Visit summary (90 days) printable as PDF |
| Circle | Supporters with per-category permissions. Locked categories shown as always private. Pause, revoke, edit, "what they see right now" preview, private activity log |
| Emergency | Emergency card with red-flag guidance, South African emergency numbers |
| Settings | Conditions, bleeding pattern, larger text, high contrast, dark mode, reduced motion, pause reminders, export JSON/CSV, delete all |

## Design rules built in

- Sensitive categories (journal and symptoms, medical documents, live location) cannot be enabled from the sharing UI. `sanitizeGrants()` strips them.
- Supporter access is checked against an explicit grant, an expiry date, a status, and a revocation timestamp. `canRead()` is the single gate.
- The supporter preview is built by `supporterSnapshot()`, which returns only the fields the grants allow.
- Nothing is required. Every question can be skipped, and drafts survive a closed app.
- No streaks, badges, or guilt messages. Reminders can be paused.
- No analytics, no third-party scripts, no network calls.

## Security model and limits (read before real use)

This version is a **client-only prototype**. Be clear about the gaps:

1. **Data is not encrypted.** It sits in `localStorage` on the device. Before storing real health data, encrypt it with a key derived from a passphrase or device-bound key (WebCrypto `AES-GCM`), or move to a native encrypted store.
2. **Sharing is only simulated locally.** The Circle preview shows what a supporter *would* see. Real sharing between two people needs a backend that enforces the same rules on every request. The earlier design (Express/Prisma API, PostgreSQL grants with row-level security, audit table, emergency-share table) is the intended server side. It is not included in this repository.
3. **No authentication.** Anyone with the device can open the app. Add a device lock (PIN or biometrics) before launch.
4. **Clinical content is not reviewed.** Emergency guidance and wording need review by a clinician and a South African privacy/health-data specialist before publication.

## Before launch checklist

- Encrypt local data, add a device lock, and provide a clear export and delete path (done for export and delete; encryption outstanding).
- Build the server with invitation tokens (hashed, single-use, 15-minute expiry), server-side grant checks, and an append-only audit log.
- Get a POPIA review: consent records for sharing, cross-border hosting, breach response, and special personal information.
- Run usability testing with people during flares, using a screen reader and large text.
- Replace the placeholder contact in the Circle form with a verified invitation flow.

## Project layout

```
index.html           App shell
css/styles.css       Theme, accessibility modes, print styles
js/store.js          Local persistence, corrupt-data backup
js/permissions.js    Pure sharing rules and supporter snapshot
js/app.js            Views, actions, forms, routing
js/permissions.test.js
sw.js                Offline cache for the app shell
manifest.webmanifest Installable PWA metadata
```

## Suggested next steps

- Encrypted local store with a PIN or biometric lock.
- Supporter invitations and real sync with the backend.
- Voice-to-text for notes (Web Speech API where supported).
- Treatment-response rating (0–5) per intervention.
- Printable PDF export of the visit summary with a clinician-facing layout.
