# Endo-Warrior — Proactive Satisfaction Spec

- Repo: `loycle360-spec/Endo-Warrior` · Date: 2026-12-23 · Status: DRAFT — all scores are ESTIMATEs, unvalidated with users.
- Product: Private, consent-first companion app for people living with endometriosis, adenomyosis, fibroids and overlapping pelvic-pain conditions; tracks pain/flares, meds, appointments, and optional supporter sharing (`README.md`).
- User: People with pelvic-pain conditions, plus a supporter they choose (Circle). Evidence: `README.md`, `js/permissions.js`.
- Stack: Vanilla JS PWA (`index.html`, `js/`, `sw.js`) + optional Node 22 Express API (`server/`, `node:sqlite`) + Expo WebView Android shell (`mobile/`). No build step for the web app.
- Data model: Health journal stays on-device (`localStorage` via `js/store.js`); server (`server/db.js`) stores only users, sessions, invitations, grants, summary status, emergency card/shares, access events.
- State: Functional prototype (README's own words) with 62 tests (`npm test`), CI (`.github/workflows/ci.yml`), and an EAS APK workflow. Not yet production-ready health-data service.

## 1. Purpose

- Target user: Person living with endometriosis / adenomyosis / fibroids / overlapping pelvic pain who needs to track symptoms and control what a supporter sees. Supporter is a secondary user.
- Core job: "When I'm in pain or flaring, help me record what's happening and tell the right person the right amount — without effort, guilt, or leaking private detail."
- Promise (one sentence): A private, consent-first tracker that works offline in under a minute and shares only what you explicitly allow.

## 2. Outcome table

Satisfaction = satisfaction with current alternatives (notes apps, paper diary, memory, messaging a supporter ad-hoc). Every score: ESTIMATE - validate with users.

| ID | Desired outcome | Imp. | Sat. today | Opportunity | In v1? |
|---|---|---|---|---|---|
| O1 | Minimise the time to log a flare, including "same as last flare" | 10 | 4 | 16 | Yes |
| O2 | Minimise the risk of private health detail leaking to a supporter or third party | 10 | 3 | 17 | Yes |
| O3 | Minimise the time to show a clinician a useful 90-day summary | 8 | 4 | 12 | Yes |
| O4 | Increase the likelihood of medication taken on time without guilt mechanics | 8 | 5 | 11 | Yes |
| O5 | Minimise the effort to control, pause, or revoke supporter access | 9 | 3 | 15 | Yes |
| O6 | Minimise the time to find emergency guidance during a severe flare | 9 | 5 | 13 | No — emergency card exists; validate wording with users first |
| O7 | Minimise the friction of daily check-in on a bad day ("nothing to report" in one tap) | 9 | 5 | 13 | No — exists; measure before expanding |

Opportunity = Importance + max(Importance − Satisfaction, 0). Ranking: O2 (17) > O1 (16) > O5 (15) > O6/O7 (13) > O3 (12) > O4 (11). V1 = top 5: O2, O1, O5, O3, O4.

## 3. Scope

In v1:
- O2 — Privacy-by-design sharing: locked categories can never be granted; supporter preview shows exactly what they see; audit log visible to owner.
- O1 — Flare logging: autosave, "same as last flare", back-dating up to 30 days, works offline, drafts survive app close.
- O5 — Supporter control: invite/accept/activate flow, per-category toggles, pause-all, per-supporter pause, revoke (ends emergency share immediately).
- O3 — Care summary: appointments + questions, printable 90-day visit summary (PDF via print).
- O4 — Meds: taken/late/skipped, supply countdown, refill flag, printable list. No streaks/badges.

Out of scope for v1: medical advice/diagnosis; encrypted local store (see audit — tracked as next step, needs key-lifecycle design); native export/print bridging in WebView; voice-to-text; treatment-response scoring; any analytics/trackers; social/community features.

## 4. Acceptance criteria

O1 — Flare logging
- Given the app is offline, when the user opens "I'm in a flare" and enters severity/symptom/need, then every change autosaves and the draft is still there after closing and reopening the app.
- Given a previous flare exists, when the user taps "Same as last flare", then fields copy forward and the user can edit before saving.
- Error case: Given device storage is corrupt/unavailable, when the app loads, then the corrupt-data backup path (`js/store.js`) preserves recoverable data and shows a plain-language recovery message — never a blank screen.

O2 — No leaking of private detail
- Given a supporter grant, when the supporter views shared status, then only categories in `SHAREABLE` (`check_in_status`, `medication_reminders`, `appointment_reminders`, `severe_flare_alerts` in `server/db.js`) are returned; journal/symptoms/notes are never sent (`js/sync.js` whitelist).
- Given locked categories, when any client or API call tries to grant them, then the request is refused (code: `sanitizeGrants()` in `js/permissions.js`; DB: `CHECK` constraint in `server/db.js`).
- Error case: Given no valid grant / expired / paused / revoked, when a supporter requests data, then the API returns an identical `403` with no hint about the relationship (`server/app.js`).

O5 — Supporter control
- Given an accepted invitation, when the owner activates, pauses, or revokes, then supporter reads reflect the change immediately (no caching) and an access event is recorded.
- Given the owner revokes a supporter, when an emergency share was active, then it ends immediately.
- Error case: Given an expired invitation code, when the supporter tries to accept, then acceptance fails and the owner can resend (old code cancelled, new code issued; max 10 sends/day).

O3 — Clinician summary
- Given logged data, when the user prints the visit summary, then it covers the last 90 days and includes only what the user recorded (no inferred medical claims).
- Error case: Given no entries in range, when the user opens the summary, then a clear "nothing recorded yet" state shows with a path to logging — not an empty page or error.

O4 — Medication tracking
- Given today's doses, when the user marks taken/late/skipped, then counts and supply countdown update immediately and persist offline.
- Error case: Given a dose marked in error, when the user corrects it, then history corrects without punitive messaging; reminders can be paused in Settings at any time.

## 5. Data model

On-device (browser `localStorage`, `js/store.js`; Android Keystore/Keychain PIN via Expo SecureStore for app lock only):
- Daily entries (pain 0–10, location, type, cycle link, bleeding, symptoms, impact, triggers, what helped), flare entries, meds, appointments, emergency card (local copy), settings. Read/write: device owner only. NOT encrypted at rest — see audit.

Server (`server/db.js`, SQLite via `node:sqlite`; `data/endo-warrior.db` or `DB_PATH`):
- `users` (id, email unique, display_name, password_hash, sharing_paused) — owner/supporter accounts; password hashed (scrypt per README).
- `sessions` (token_hash PK, user_id FK, expires_at) — 7-day bearer sessions stored hashed.
- `invitations` (owner_id, token_hash unique, categories, grant_expires_at, accept_by, status, supporter_id) — codes SHA-256 hashed, single-use, 15-min accept window.
- `grants` (owner_id, supporter_id, category CHECK in SHAREABLE, status, enabled, paused, valid_until, revoked_at) — PK (owner, supporter, category).
- `owner_status` (status, need, meds counts, next appointment, severe_flare_at) — summary whitelist only.
- `emergency_card`, `emergency_shares` (5–120 min window), `access_events` (owner-visible activity log).
- Read/write: owner writes own status/card/grants; supporter reads only via `GET /api/shared/:ownerId/status` gated by `canRead()`; contact details stored masked only.

Must NEVER leave the device: journal text, symptoms detail, triggers, free-text notes (per `js/sync.js` `statusPayload` whitelist). Must never be collected: precise location, advertising IDs, third-party analytics.

## 6. Non-functional requirements

- Secrets: none in client code; all provider keys via env (names in `.env.example`: `SMTP_PASS`, `TWILIO_AUTH_TOKEN`, etc.). `.env` is git-ignored — keep it that way.
- Validation: server validates every write (grants categories, expiry bounds, emergency-share 5–120 min); client never trusted.
- Auth & isolation: account + hashed sessions; every supporter read re-checks grant status/enabled/paused/expiry in DB. RLS equivalent = per-query grant checks + DB CHECK constraints (SQLite has no RLS; document this honestly).
- Transport: HTTPS in production (PWA/service worker requires secure context); `ALLOWED_ORIGINS` allowlist.
- Performance budget: flare log completable in <60s on mid-range Android; app shell loads offline from service-worker cache.
- Mobile & accessibility: installable PWA + Android WebView; larger-text, high-contrast, dark-mode, reduced-motion settings exist — hold WCAG 2.2 AA intent; every field skippable.
- Errors: plain-language messages with recovery (retry, draft restore, hand-passed code when email/SMS fails).
- Privacy: POPIA review is a release gate (README already flags it) — do not claim compliance from code alone. Export JSON/CSV + delete-all in Settings.
- AI cost cap: N/A — no paid AI APIs in current stack.
- Observability: `access_events` audit log (owner-visible); provider errors must not log recipient details (already a stated rule — keep).

## 7. Build rules for AI agents

1. One outcome (O1–O5) at a time; smallest layer first.
2. Test first (`*.test.js` beside code; `npm test` — 62 tests today); confirm failure reason before implementing.
3. Minimum change to pass; never hardcode keys; parameterise SQL; reuse `canRead()`/`sanitizeGrants()` — do not invent parallel permission paths.
4. After each layer: list changes, assumptions, unverified items.
5. No features outside section 3 without updating this spec first.

## 8. Verification gates

- `npm test` green (permissions, sync whitelist, API, delivery, hardening suites); `node --check` clean via CI.
- Secret scan + dependency audit clean; manual review of auth/grants/emergency-sharing before any real-user pilot.
- Separate test/live: local `DB_PATH` + staging origin vs production API URL (`EW_API_URL`); never pilot health data on localhost-only assumptions.
- Reversible release: EAS Update for web bundle; APK/AAB rollback = previous build; DB migrations additive only.

## 9. Definition of Done

- [ ] Section-4 criteria pass with tests (including error cases).
- [ ] README current; architecture sketch = README layout + `server/db.js` schema (keep in sync).
- [ ] Security review signed off (auth, grants, invite lifecycle, emergency share).
- [ ] Backups for server DB defined; rollback tested once.
- [ ] Satisfaction measurement (section 10) wired: in-app prompts off by default; paper/ interview script ready.
- [ ] SPEC.md scores updated after user validation (remove ESTIMATE flags only then).

## 10. Satisfaction measurement

- Prototype test: 5+ users with lived pelvic-pain experience (recruit carefully, consent-first, skip-anything rules apply to research too). Per outcome O1–O7: "How well does this serve you today?" 1–10 + verbatim quote.
- Weighted index (v1 outcomes O1,O2,O3,O4,O5): Index = Σ(Importance×Satisfaction)/ΣImportance using USER scores, not estimates. Always report per-outcome scores beside the index.
- PMF question: "How would you feel if you could no longer use this?" Target ≥40% "very disappointed" before wider rollout.
- Behavioural cross-checks: flare-log completion time, % check-ins completed on bad days, revoke/pause usage, summary prints.
- Go/no-go (set before testing): proceed to pilot only if weighted index ≥7.0 AND PMF ≥40% AND zero privacy leaks in testing. Otherwise iterate on the lowest-scoring v1 outcome.
- Re-score after tests; keep dated history here.

## 11. Current gaps (audit, read-only — not fixed by this spec)

Verified OK: `.env` not tracked (only `.env.example`); `.gitignore` covers `.env`; tests exist and CI runs them (`.github/workflows/ci.yml`); grant enforcement in code + DB CHECK; invitation codes hashed/single-use; contact masking.

Gaps found (paths):
- Local health data unencrypted: `js/store.js` (`localStorage`) — anyone with unlocked device/profile may read it; app-lock PIN does not encrypt records. README discloses this; treat as the top pilot blocker.
- Server data unencrypted at rest: `server/db.js` (SQLite file). Mitigation today: data minimisation + masking, not encryption.
- WebView limits: export/print/clipboard in Android shell (`mobile/`) — browser version required for exports; screenshots not blocked; `allowBackup: false` noted.
- No separate hosted test/live deployment defined in repo (local + EAS only); `ALLOWED_ORIGINS`/`EW_API_URL` must be set per environment before pilot.
- POPIA/clinical review outstanding (README "before real use" list) — legal/clinical gate, not a code fix.
- Invite-expiry reminder to owner not yet built (README next steps).
