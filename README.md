# Endo-Warrior

Tracking and Support App for Endo-Warriors

A private, consent-first companion for people living with endometriosis, adenomyosis, fibroids and
overlapping pelvic-pain conditions. It tracks pain and flares, medications and repeat prescriptions,
appointments, and lets you share only what you choose with a supporter.
> Not medical advice. Not a diagnosis. Contact your clinician or emergency services when in doubt.

## Run it

```bash
npm run api          # API on http://localhost:4000
npm run web          # web app on http://localhost:8080
npm test             # full web/API test suite (Node.js 22.13.0+; uses node:sqlite)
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
- No analytics or third-party tracking scripts. The optional first-party API is contacted only when you configure/sign in to Support Circle; the app also registers its service worker.

## Security model and limits (read before real use)

This is a functional prototype with an optional Express API, not a production-ready health-data service.

1. **Local health data is not encrypted.** Journal entries, symptoms, medication details, appointments and the emergency card are stored in browser `localStorage`. Anyone with access to an unlocked device/browser profile may be able to read them. The native Android app now offers an optional app-access lock: no lock, six-digit PIN, biometrics, or biometrics with PIN fallback. The PIN is stored using Android Keystore / iOS Keychain via Expo SecureStore. This gate does not encrypt the WebView's localStorage health records.
2. **Server data is not encrypted at rest by this application.** When signed in, selected status summaries and the emergency card are sent to the API. The API stores them in SQLite; configure encrypted disk/database storage and protected backups at the hosting layer before handling real health information.
3. **Authentication and sharing controls exist, but need independent security review.** Passwords are scrypt-hashed, session and invitation tokens are stored as hashes, and supporter reads are checked against server-side grants. This does not replace penetration testing, secure deployment, key/secret management, monitoring or a privacy impact assessment.
4. **Account/data lifecycle is incomplete.** There is no self-service account deletion or complete server-side personal-data export yet. Deleting local app data does not delete information already sent to the server.
5. **Clinical and legal review is outstanding.** Emergency guidance, South African emergency contact details, consent flows and handling of special personal information require review by qualified clinicians and POPIA/privacy specialists before public release.

Do not use this prototype as the sole repository for medical records or as an emergency-response service. It is not medical advice or a diagnosis.

## Stabilisation and pre-release checklist

- Encrypt local health data at rest in the WebView store; the native PIN/biometric gate is an additional access control, not a replacement for encryption.
- Protect server database files, backups and transport; deploy the API only over HTTPS.
- Implement account deletion, server-side data export, retention limits and documented breach response.
- Complete independent API/security testing, including authorisation, invitation lifecycle and emergency-sharing edge cases.
- Obtain POPIA and clinical review; test accessibility and usability with people who experience pelvic pain.
- Test the Android build on physical devices and supported Android versions. A successful web bundle is not a substitute for device testing.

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

## Connecting the app to the server

Run both in two terminals:

```bash
npm run api    # API on http://localhost:4000
npm run web    # web app on http://localhost:8080
```

Open the app, go to **Support Circle**, create an account (or sign in), and check the server address. The web app allows the origin `http://localhost:8080` by default; set `ALLOWED_ORIGINS` for another address.

What syncs when you are signed in:
- **Check-in, flare, medication doses, and appointments** send only the summary fields shown in `js/sync.js` (`statusPayload`). Journal text, symptoms, triggers, and notes never leave the device.
- **The emergency card** is saved to the server each time you save it locally.
- **Support Circle** runs entirely on the server: invite, accept, turn on access, change boxes, pause, revoke, and the activity log.
- **Emergency sharing** starts and ends from the Emergency screen.

When signed out, or offline, everything keeps working on the device. Sharing simply waits.

## Sending invitation codes

Codes can be emailed, texted, or shown to the owner, who passes them on. The owner never sees a code that was sent.

Providers are off by default. Turn them on with environment variables:

| Variable | Values | Purpose |
|---|---|---|
| `EMAIL_PROVIDER` | `smtp`, `console`, `none` | `smtp` uses `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` |
| `SMS_PROVIDER` | `twilio`, `console`, `none` | `twilio` uses `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and either `TWILIO_FROM` or `TWILIO_MESSAGING_SERVICE_SID` |
| `APP_URL` | URL | Shown in the email so the supporter knows where to go |

`console` prints the message, code included, to the server log. Use it for development only.

Rules that apply to every send:
- The message contains only the owner's name, the app name, the code, and the expiry time. It contains no health information.
- The full email address or phone number is never stored. Only a masked version (for example `+27 ** *** 4567`) is kept.
- A failed send shows the owner the code to pass on by hand.
- Each owner can send at most 10 codes a day.
- A code can be sent again only after it has expired unused. Sending a new one cancels the old one at once.
- Provider error details are not logged, because they can contain the recipient.

Before sending texts to people in South Africa, check that your SMS sender is registered and that you have a lawful basis to contact the recipient. The owner initiates the invitation, but POPIA still applies to the number you hold.

## Android app (Expo)

The `mobile/` folder is an Expo app. It shows the same web app inside a native WebView. The web app is bundled into the app, so it opens offline. The native shell offers user-selectable no-lock, PIN, biometric, or biometric + PIN protection. PINs are stored in the platform secure store, not in the web app. Changes to the web app reach installed phones through EAS Update.

| Output | Command | Use |
|---|---|---|
| APK | `npm run build:apk` (in `mobile/`) | Install directly on Android devices, or share a download link |
| AAB | `npm run build:aab` | Upload to Google Play Console |
| Update | `npm run update` | Push web-app changes to installed phones without a new build |

Steps, once:

1. **Expo Go testing:** Install the Expo Go version compatible with SDK 58. In `mobile/`, run `npm install`, `npm run bundle:web`, then `npx expo start --tunnel`. Scan the QR code in Expo Go. Expo Go is the development preview; it is not where you install the standalone APK.
2. **EAS APK build:** Before dispatching the workflow, set up Android signing for the same EAS project:
   - In `mobile/`, run `npx --yes eas-cli@latest login` and `npx --yes eas-cli@latest init`. Create or link `endo-warrior` under the Expo account that will own the CI build.
   - Run `npx --yes eas-cli@latest credentials:configure-build --platform android --profile preview`. Follow the prompts to use the existing Android keystore or generate one if this is a new app. Confirm EAS stores the keystore for the linked project before running the workflow; the non-interactive build cannot provision it.
   - Add the `EXPO_TOKEN` repository secret. The workflow uses the token’s default Expo account; set the optional Actions variable `EAS_PROJECT_OWNER` if the project is under another account or organization. Set the `EW_API_URL` repository Actions variable to your deployed HTTPS API URL (see the next step).
   - Open **Actions → Android EAS preview APK → Run workflow**. Download the APK from the resulting EAS build page.
3. **API configuration:** Deploy the API over HTTPS (for example Render, Fly.io, or Railway). Installed apps refuse plain HTTP. Set `ALLOWED_ORIGINS=https://app.endo-warrior.test` on the API, so the app's origin is allowed.
4. **Local build alternative:** Install dependencies with `npm install` in `mobile/`. Log in with `npx --yes eas-cli@latest login` (or set `EXPO_TOKEN` in your shell) and use `npx --yes eas-cli@latest init` to link the project if needed. The build and update scripts fetch EAS CLI through `npx`. Set your API configuration before building:

```bash
cd mobile
export EW_API_URL=https://your-api.example.com
export EW_APP_ORIGIN=https://app.endo-warrior.test
npm run build:apk
```

Run `bundle:web` again whenever the web app changes, before running `npm run update`. The APK and AAB scripts bundle the web app automatically.

Known limits of the WebView build:
- **Export (JSON and CSV) and print** use browser downloads and the print dialog, which the WebView does not provide. Use the browser version for exports until they are bridged to the native share sheet.
- **Clipboard copy** of an invitation code depends on the WebView. If copying fails, the code can be selected and copied by hand.
- **Screenshots are not blocked.** Backups are off (`allowBackup: false`).

## Suggested next steps

- Encrypted local health-data store with a separate key lifecycle.
- Encryption of the on-device data with a PIN lock.
- A reminder to the owner when a code is about to expire unused.
- Voice-to-text for notes (Web Speech API where supported).
- Treatment-response rating (0–5) per intervention.
- Printable PDF export of the visit summary with a clinician-facing layout.

## Backend API (v0.2)

Node 22+ (uses the built-in `node:sqlite`). Start with `npm run api` (port 4000, or `PORT`). Data is kept in `data/endo-warrior.db`, or `DB_PATH`.

| Method | Path | Who | What it does |
|---|---|---|---|
| POST | `/api/auth/register`, `/login`, `/logout` | anyone | Accounts (scrypt-hashed passwords, 7-day bearer sessions stored hashed) |
| POST | `/api/invitations` | owner | Creates a one-time code (15-minute accept window). Locked categories are refused |
| POST | `/api/invitations/accept` | supporter | Redeems the code. Grants stay `awaiting_activation` |
| POST | `/api/invitations/:id/resend` | owner | Sends a new code for an expired, unused invitation. The old code is cancelled |
| POST | `/api/invitations/:id/activate` | owner | Turns the accepted grants on |
| GET | `/api/supporters` | owner | Each supporter and their grant states |
| PATCH | `/api/supporters/:id/grants` | owner | Toggles categories. Locked categories are refused |
| POST | `/api/supporters/:id/pause`, `/resume` | owner | Pauses one supporter |
| POST | `/api/me/sharing/pause`, `/resume` | owner | Pauses all sharing |
| DELETE | `/api/supporters/:id` | owner | Revokes access and ends any emergency share immediately |
| PUT | `/api/me/status` | owner | Shares check-in, medication counts, next appointment, severe-flare time. No journal text |
| PUT | `/api/me/emergency-card` | owner | Emergency card fields |
| GET | `/api/shared/:ownerId/status` | supporter | Returns only the categories currently granted. Otherwise `403` |
| POST | `/api/emergency-shares` | owner | Time-limited emergency share (5–120 minutes) |
| POST | `/api/emergency-shares/:id/end` | owner | Ends it immediately |
| GET | `/api/shared/:ownerId/emergency` | supporter | Emergency card while a share is active |
| GET | `/api/me/activity` | owner | Last 100 access events (who viewed what, when) |

**How the rules are enforced:**
- Every supporter read queries the grants table for that exact owner, supporter, and category, and checks status, enabled, paused, and expiry. Nothing is cached.
- The database itself refuses sensitive categories (`CHECK` constraint), in addition to the code.
- A denied request returns the same `403` whatever the reason, so the API does not reveal who has a relationship with whom.
- Invitation codes are stored only as SHA-256 hashes and can be used once.
- Emergency sharing is independent of "pause all", but revocation ends it. This is a deliberate choice: an emergency should not depend on a pause switch. Change it in `server/app.js` if you disagree.

**Not yet included:** encryption of stored data at rest (contact details are now masked, not encrypted).

Run the tests with `npm test`. There are 62 in total: 6 for the permission rules, 3 for the sync whitelist, 22 for the API, 7 for the web client's API wiring, 1 end-to-end test, 9 for delivery providers, 7 for invitation delivery, and 7 for resending.
