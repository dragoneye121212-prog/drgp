// Database access layer.
//
// Two drivers are supported behind one small async interface:
//   1. SQLite  (default)  -> node-sqlite3-wasm, file stored in DATA_DIR/rate-your-professor.db
//   2. Postgres (optional) -> used when DATABASE_URL (postgres://...) is set (Neon, Supabase, ...)
//
// Everything in server/store.js is written in portable SQL. `?` placeholders are
// rewritten to $1..$n for Postgres and aggregate values are normalised in JS so
// the application behaves identically on both engines.

import fs from 'node:fs';
import path from 'node:path';

let db = null;
let dialect = 'sqlite';
let info = {};

export function getDialect() {
  return dialect;
}

export function getDbInfo() {
  return { ...info, dialect };
}

export function getDb() {
  if (!db) throw new Error('Database has not been initialised');
  return db;
}

function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

function postgresPoolConfig(url, env) {
  const parsed = new URL(url);
  const sslmode = parsed.searchParams.get('sslmode');
  // pg prefers ssl configuration in code over the URL query parameter.
  parsed.searchParams.delete('sslmode');
  const ca = env.DATABASE_CA_CERT || env.SUPABASE_DB_CA_CERT;
  const config = {
    connectionString: parsed.toString(),
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  };
  if (ca) {
    config.ssl = { ca: ca.replace(/\\n/g, '\n'), rejectUnauthorized: true };
  } else if (sslmode && sslmode !== 'disable') {
    config.ssl = { rejectUnauthorized: false };
  }
  return config;
}

/**
 * Initialise the database connection.
 * @param {{ dataDir?: string, databaseUrl?: string }} [options]
 */
export async function initDb(options = {}) {
  if (db) return db;

  const env = process.env;
  const url = options.databaseUrl || env.DATABASE_URL || '';

  if (/^postgres(ql)?:\/\//i.test(url)) {
    const pg = await import('pg');
    const Pool = pg.default ? pg.default.Pool : pg.Pool;
    const pool = new Pool(postgresPoolConfig(url, env));
    await pool.query('SELECT 1');
    dialect = 'postgres';
    info = { file: null, kind: 'postgres' };
    db = {
      kind: 'postgres',
      async all(sql, params = []) {
        const result = await pool.query(toPg(sql), params);
        return result.rows;
      },
      async get(sql, params = []) {
        const result = await pool.query(toPg(sql), params);
        return result.rows[0] ?? null;
      },
      async run(sql, params = []) {
        const result = await pool.query(toPg(sql), params);
        return { changes: result.rowCount ?? 0 };
      },
      async exec(sqlText) {
        await pool.query(sqlText);
      },
      async close() {
        await pool.end();
      },
    };
    return db;
  }

  const sqliteModule = await import('node-sqlite3-wasm');
  // The package is CommonJS: with ESM interop the class lives on `default`.
  const Database = sqliteModule.Database || sqliteModule.default?.Database || sqliteModule.default;
  const dataDir = options.dataDir || env.DATA_DIR || path.join(process.cwd(), 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'rate-your-professor.db');
  const sqlite = new Database(file);
  sqlite.exec('PRAGMA foreign_keys = ON');

  dialect = 'sqlite';
  info = { file, kind: 'sqlite' };
  db = {
    kind: 'sqlite',
    async all(sql, params = []) {
      return sqlite.all(sql, params);
    },
    async get(sql, params = []) {
      return sqlite.get(sql, params) ?? null;
    },
    async run(sql, params = []) {
      const result = sqlite.run(sql, params);
      return { changes: result.changes ?? 0, lastInsertRowid: result.lastInsertRowid };
    },
    async exec(sqlText) {
      sqlite.exec(sqlText);
    },
    async close() {
      sqlite.close();
    },
  };
  return db;
}

export async function closeDb() {
  if (!db) return;
  const current = db;
  db = null;
  await current.close();
}
