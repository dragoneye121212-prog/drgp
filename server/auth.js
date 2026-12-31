// Password hashing, sessions and admin bootstrap.
import crypto from 'node:crypto';
import { getDb } from './db.js';

export const SESSION_COOKIE = 'ryp_session';
const KEYLEN = 64;
const SCRYPT_PARAMS = 16384;

function nowIso() {
  return new Date().toISOString();
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, KEYLEN).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  let expected;
  try {
    expected = Buffer.from(parts[2], 'hex');
  } catch {
    return false;
  }
  if (expected.length !== KEYLEN) return false;
  const actual = crypto.scryptSync(String(password), parts[1], KEYLEN);
  return crypto.timingSafeEqual(actual, expected);
}

// Used on failed logins for unknown accounts so response time does not reveal
// whether an email address exists.
const DUMMY_HASH = crypto.scryptSync('unused-password', 'unused-salt', KEYLEN).toString('hex');

export function burnPasswordCheck(password) {
  crypto.scryptSync(String(password || 'x'), 'unused-salt', KEYLEN);
}

export function randomPassword(bytes = 9) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function mapAccount(row) {
  return {
    id: Number(row.id),
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    createdAt: row.created_at,
  };
}

export async function createSession(accountId, ttlDays = 7) {
  const db = getDb();
  const token = crypto.randomBytes(32).toString('hex');
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + ttlDays * 86_400_000).toISOString();
  await db.run(
    'INSERT INTO sessions (token, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    [token, accountId, expiresAt, createdAt],
  );
  return { token, expiresAt, ttlSeconds: Math.floor(ttlDays * 86_400) };
}

export async function getSessionAccount(token) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const db = getDb();
  const row = await db.get(
    `SELECT s.token AS token, s.expires_at AS expires_at, a.id AS id, a.email AS email,
            a.display_name AS display_name, a.role AS role, a.created_at AS created_at
       FROM sessions s JOIN accounts a ON a.id = s.account_id
      WHERE s.token = ?`,
    [token],
  );
  if (!row) return null;
  if (String(row.expires_at) <= nowIso()) {
    await db.run('DELETE FROM sessions WHERE token = ?', [token]);
    return null;
  }
  return mapAccount(row);
}

export async function destroySession(token) {
  if (!token) return;
  const db = getDb();
  await db.run('DELETE FROM sessions WHERE token = ?', [token]);
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

export function setSessionCookie(res, token, ttlSeconds, { secure = false } = {}) {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${ttlSeconds}`,
  ];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res, { secure = false } = {}) {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

/**
 * Make sure an admin account exists.
 *  - ADMIN_PASSWORD is honoured when the admin is first created, or when the
 *    current password was auto-generated (lets the owner take over later).
 *  - Otherwise a random password is generated and printed once to the server log.
 */
export async function ensureAdmin({ logger = console } = {}) {
  const db = getDb();
  const email = String(process.env.ADMIN_EMAIL || 'admin@rateyourprofessor.app').trim().toLowerCase();
  const envPassword = String(process.env.ADMIN_PASSWORD || '');

  const existing = await db.get("SELECT * FROM accounts WHERE role = 'admin' ORDER BY id LIMIT 1");

  if (!existing) {
    const generated = !envPassword;
    const password = envPassword || randomPassword();
    await db.run(
      `INSERT INTO accounts (email, display_name, password_hash, role, password_source, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [email, 'Administrator', hashPassword(password), 'admin', generated ? 'generated' : 'env', nowIso()],
    );
    if (generated) {
      logger.log(`[admin] Created admin account ${email} with generated password: ${password}`);
      logger.log('[admin] Set ADMIN_PASSWORD in your environment to choose your own password.');
    } else {
      logger.log(`[admin] Created admin account ${email} using ADMIN_PASSWORD from the environment.`);
    }
    return { created: true, email, generated };
  }

  if (envPassword && existing.password_source === 'generated') {
    await db.run(
      "UPDATE accounts SET email = ?, password_hash = ?, password_source = 'env' WHERE id = ?",
      [email, hashPassword(envPassword), existing.id],
    );
    logger.log(`[admin] Admin password updated from ADMIN_PASSWORD for ${email}.`);
    return { created: false, email, generated: false, updated: true };
  }

  return { created: false, email: existing.email, generated: false };
}
