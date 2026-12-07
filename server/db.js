import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// Categories that may ever be granted. Enforced in the database as well as in code.
const SHAREABLE = "'check_in_status','medication_reminders','appointment_reminders','severe_flare_alerts'";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  sharing_paused INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invitations (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  relationship TEXT NOT NULL,
  contact TEXT NOT NULL DEFAULT '',
  categories TEXT NOT NULL,
  grant_expires_at TEXT NOT NULL,
  accept_by TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','active','cancelled')),
  supporter_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  accepted_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS grants (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  supporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN (${SHAREABLE})),
  status TEXT NOT NULL CHECK (status IN ('awaiting_activation','active','revoked')),
  enabled INTEGER NOT NULL DEFAULT 1,
  paused INTEGER NOT NULL DEFAULT 0,
  valid_until TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revoked_at TEXT,
  PRIMARY KEY (owner_id, supporter_id, category)
);
CREATE TABLE IF NOT EXISTS owner_status (
  owner_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status TEXT,
  need TEXT,
  meds_taken INTEGER,
  meds_total INTEGER,
  next_appt_date TEXT,
  next_appt_time TEXT,
  severe_flare_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS emergency_card (
  owner_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  card TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS emergency_shares (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  supporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  include_card INTEGER NOT NULL DEFAULT 1,
  started_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE TABLE IF NOT EXISTS access_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL,
  supporter_id TEXT,
  actor_id TEXT NOT NULL,
  event TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invitation_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invitation_id TEXT NOT NULL REFERENCES invitations(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('email','sms')),
  status TEXT NOT NULL CHECK (status IN ('sent','failed')),
  provider_id TEXT,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_grants_lookup ON grants (supporter_id, owner_id, status);
CREATE INDEX IF NOT EXISTS idx_events_owner ON access_events (owner_id, id);
CREATE INDEX IF NOT EXISTS idx_deliveries_at ON invitation_deliveries (at);
CREATE INDEX IF NOT EXISTS idx_deliveries_invitation ON invitation_deliveries (invitation_id, id);
CREATE INDEX IF NOT EXISTS idx_invitations_owner_status_created ON invitations (owner_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_emergency_shares_lookup ON emergency_shares (owner_id, supporter_id, ended_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_emergency_shares_supporter ON emergency_shares (supporter_id, ended_at, ends_at);
`;

export function openDb(path = process.env.DB_PATH || './data/endo-warrior.db') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON;');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  return db;
}
