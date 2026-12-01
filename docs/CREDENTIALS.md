# Credentials checklist

Keep every secret in a password manager or the platform's secret store. Never paste them into chat, email, issues, or commits. Each one should have a named owner, and be rotated if it is ever exposed.

Run `node scripts/check-credentials.mjs` to see which ones are set on this machine. It reports set or missing only, and never prints values.

## 1. GitHub (code push)

| Item | Where to get it | Settings |
|---|---|---|
| Fine-grained personal access token | GitHub → Settings → Developer settings → Fine-grained tokens | Resource owner: `loycle360-spec`. Repository: `Endo-Warrior` only. Permission: Contents read and write. Expiry: 30–90 days |

**Action needed now:** the token shared earlier in this chat was exposed. Revoke it on GitHub (Settings → Developer settings → Fine-grained tokens → Delete), then create a new one.

Store it with the GitHub CLI (`gh auth login`), or with git's credential helper. Do not put it in a remote URL.

## 2. Expo / EAS (Android builds and updates)

| Item | Where to get it | Used for |
|---|---|---|
| Expo account | expo.dev sign-up | Owns the project and builds |
| `EXPO_TOKEN` (access token) | expo.dev → Account settings → Access tokens | Non-interactive `eas build` and `eas update`. Set it in your shell or in CI secrets, never in files |

Once: run `npx eas-cli@latest init` in `mobile/`, then commit the project ID it writes to `app.json`.

## 3. Android signing

EAS creates and stores the Android keystore for you. Back it up with `eas credentials` before you rely on it. If you lose it, Google Play will refuse updates to the app.

## 4. Google Play (AAB upload)

| Item | Where to get it | Used for |
|---|---|---|
| Google Play Console developer account | play.google.com/console, one-time fee | Publishing the app |
| Service account JSON key | Play Console → Setup → API access → create a service account, grant release permissions | `eas submit` to Play. Store as an EAS secret, not in the repo |

## 5. API server (hosting and HTTPS)

| Variable | Example | Purpose |
|---|---|---|
| `PORT` | `4000` | Listening port (the host often sets this) |
| `DB_PATH` | `/data/endo-warrior.db` | SQLite file. Use a persistent disk, or the data is lost on redeploy |
| `ALLOWED_ORIGINS` | `https://app.endo-warrior.test` | Origins allowed to call the API. Must match the app origin |
| `APP_URL` | `https://app.endo-warrior.test` | Shown in invitation emails |

The host must serve HTTPS. Installed Android builds refuse plain HTTP.

## 6. Email (invitation codes)

| Variable | Example | Notes |
|---|---|---|
| `EMAIL_PROVIDER` | `smtp` | `none` until configured |
| `SMTP_HOST`, `SMTP_PORT` | `smtp.provider.example`, `587` | From your email provider |
| `SMTP_USER`, `SMTP_PASS` | | Use a sending-only key or app password, not your main login |
| `MAIL_FROM` | `Endo-Warrior <no-reply@yourdomain>` | The sender domain needs SPF/DKIM set up, or mail lands in spam |

## 7. SMS (invitation codes)

| Variable | Where to get it | Notes |
|---|---|---|
| `SMS_PROVIDER` | `twilio` | `none` until configured |
| `TWILIO_ACCOUNT_SID` | Twilio Console | Starts with `AC` |
| `TWILIO_AUTH_TOKEN` | Twilio Console | Rotate it if exposed |
| `TWILIO_FROM` or `TWILIO_MESSAGING_SERVICE_SID` | Twilio Console → Phone Numbers / Messaging | Choose one |

Before texting people in South Africa, register your sender and confirm you have a lawful basis to contact each person (POPIA).

## 8. Mobile build settings (not secret, but must be right)

| Variable | Used by | Example |
|---|---|---|
| `EW_API_URL` | `npm run bundle:web` | `https://api.yourdomain.com` |
| `EW_APP_ORIGIN` | `npm run bundle:web` | `https://app.endo-warrior.test` (must match `ALLOWED_ORIGINS`) |

## Who holds what

- **Owner:** one named person holds the GitHub, Expo, Play, hosting, Twilio, and email accounts.
- **Backups:** store recovery codes for each account in the password manager.
- **Rotation:** rotate every secret after any exposure, and review the list every quarter.
