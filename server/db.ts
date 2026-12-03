import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'esports.db');
export const db = new DatabaseSync(dbPath);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    contact TEXT NOT NULL UNIQUE,
    contact_type TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    ff_uid TEXT NOT NULL,
    ign TEXT NOT NULL,
    referral_code TEXT NOT NULL UNIQUE,
    referred_by_user_id TEXT NULL,
    referral_bonus_paid INTEGER NOT NULL DEFAULT 0,
    referral_earnings INTEGER NOT NULL DEFAULT 0,
    deposit_balance INTEGER NOT NULL DEFAULT 0,
    winning_balance INTEGER NOT NULL DEFAULT 0,
    total_kills INTEGER NOT NULL DEFAULT 0,
    total_wins INTEGER NOT NULL DEFAULT 0,
    total_winnings_earned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    mode TEXT NOT NULL,
    map_name TEXT NOT NULL,
    status TEXT NOT NULL,
    scheduled_at TEXT NOT NULL,
    entry_fee INTEGER NOT NULL DEFAULT 0,
    per_kill_reward INTEGER NOT NULL DEFAULT 0,
    prize_pool INTEGER NOT NULL DEFAULT 0,
    total_slots INTEGER NOT NULL,
    rules TEXT NOT NULL,
    room_id TEXT NOT NULL DEFAULT '',
    room_password TEXT NOT NULL DEFAULT '',
    room_published INTEGER NOT NULL DEFAULT 0,
    prizes_distributed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS match_entries (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    ff_uid TEXT NOT NULL,
    ign TEXT NOT NULL,
    slot_number INTEGER NOT NULL,
    kills INTEGER NOT NULL DEFAULT 0,
    rank_position INTEGER NOT NULL DEFAULT 0,
    rank_prize INTEGER NOT NULL DEFAULT 0,
    total_prize_won INTEGER NOT NULL DEFAULT 0,
    joined_at TEXT NOT NULL,
    UNIQUE(match_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS deposit_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    amount INTEGER NOT NULL,
    utr_number TEXT NOT NULL,
    screenshot_data TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    reviewed_at TEXT NULL
  );

  CREATE TABLE IF NOT EXISTS withdrawal_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    amount INTEGER NOT NULL,
    upi_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    reviewed_at TEXT NULL
  );

  CREATE TABLE IF NOT EXISTS wallet_transactions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL,
    amount INTEGER NOT NULL,
    direction TEXT NOT NULL,
    status TEXT NOT NULL,
    reference_id TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    subject_type TEXT NOT NULL,
    user_id TEXT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

const defaultSettings: Record<string, string> = {
  upiId: '7488132329@ybl',
  upiAccountName: 'RAJNISH KUMAR',
  upiQrImage: '',
  whatsappLink: 'https://whatsapp.com/channel/0029VbDi43lICVfnU5IEed0P',
  referralBonus: '20',
  minWithdrawal: '50',
  announcementText:
    'Welcome to Booyah Arena! Register your FF UID, join daily Solo, Duo, Squad & Clash Squad tournaments, and win instant UPI cash.',
  adminPasswordHash: '',
};

const insertSettingStmt = db.prepare(
  'INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)'
);
for (const [key, value] of Object.entries(defaultSettings)) {
  insertSettingStmt.run(key, value);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateUniqueReferralCode(): string {
  const checkStmt = db.prepare('SELECT id FROM users WHERE referral_code = ?');
  for (let i = 0; i < 20; i++) {
    const num = crypto.randomInt(1000, 9999);
    const code = `FF${num}`;
    if (!checkStmt.get(code)) {
      return code;
    }
  }
  return `FF${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

export interface PublicSettings {
  upiId: string;
  upiAccountName: string;
  upiQrImage: string;
  whatsappLink: string;
  referralBonus: number;
  minWithdrawal: number;
  announcementText: string;
}

export function getPublicSettings(): PublicSettings {
  const rows = db.prepare('SELECT key, value FROM app_settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const map: Record<string, string> = {};
  for (const row of rows) {
    map[row.key] = row.value;
  }
  return {
    upiId: map.upiId || '7488132329@ybl',
    upiAccountName: map.upiAccountName || 'RAJNISH KUMAR',
    upiQrImage: map.upiQrImage || '',
    whatsappLink:
      map.whatsappLink || 'https://whatsapp.com/channel/0029VbDi43lICVfnU5IEed0P',
    referralBonus: Math.max(0, Number.parseInt(map.referralBonus || '20', 10) || 0),
    minWithdrawal: Math.max(1, Number.parseInt(map.minWithdrawal || '50', 10) || 50),
    announcementText: map.announcementText || '',
  };
}

export function getSettingValue(key: string): string {
  const row = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(key) as { value: string } | undefined;
  return row ? row.value : '';
}

export function setSettingValue(key: string, value: string): void {
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value);
}

export function sanitizeHttpUrl(url: string, fallback: string): string {
  const trimmed = url.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function runInTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
