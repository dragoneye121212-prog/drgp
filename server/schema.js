// Schema creation and first-run seed data.
import { getDb, getDialect } from './db.js';
import { SEED_PROFESSORS } from './seed-data.js';

function idColumn() {
  return getDialect() === 'postgres'
    ? 'INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY'
    : 'INTEGER PRIMARY KEY AUTOINCREMENT';
}

export async function initSchema() {
  const db = getDb();
  const ID = idColumn();

  const tables = [
    `CREATE TABLE IF NOT EXISTS professors (
      id ${ID},
      name TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL,
      subject TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS accounts (
      id ${ID},
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'student',
      password_source TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS reviews (
      id ${ID},
      professor_id INTEGER NOT NULL REFERENCES professors(id) ON DELETE CASCADE,
      account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
      rating INTEGER NOT NULL,
      comment TEXT NOT NULL DEFAULT '',
      course TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT 'Anonymous',
      status TEXT NOT NULL DEFAULT 'approved',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS idx_professors_name ON professors (name)',
    'CREATE INDEX IF NOT EXISTS idx_professors_department ON professors (department)',
    'CREATE INDEX IF NOT EXISTS idx_professors_subject ON professors (subject)',
    'CREATE INDEX IF NOT EXISTS idx_reviews_professor ON reviews (professor_id)',
    'CREATE INDEX IF NOT EXISTS idx_reviews_status ON reviews (status)',
    'CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions (account_id)',
  ];

  for (const statement of tables) {
    await db.exec(statement);
  }

  await seedIfEmpty();
}

function isoDaysAgo(days) {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

/**
 * Insert demo professors and reviews when the professors table is empty.
 * Set SEED_DATA=false to start with an empty site.
 */
export async function seedIfEmpty({ force = false } = {}) {
  if (String(process.env.SEED_DATA || '').toLowerCase() === 'false') {
    return { seeded: false, reason: 'SEED_DATA=false' };
  }
  const db = getDb();
  const row = await db.get('SELECT COUNT(*) AS c FROM professors');
  if (Number(row?.c ?? 0) > 0 && !force) {
    return { seeded: false, reason: 'already populated' };
  }

  const now = new Date().toISOString();
  let reviewCount = 0;

  for (const prof of SEED_PROFESSORS) {
    const createdAt = isoDaysAgo(45);
    const inserted = await db.get(
      `INSERT INTO professors (name, title, department, subject, email, bio, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      [prof.name, prof.title, prof.department, prof.subject, prof.email, prof.bio, createdAt, createdAt],
    );
    const professorId = Number(inserted.id);
    for (const review of prof.reviews || []) {
      const created = isoDaysAgo(review.daysAgo ?? 1);
      await db.run(
        `INSERT INTO reviews (professor_id, account_id, rating, comment, course, author_name, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [professorId, null, review.rating, review.comment, review.course || '', review.authorName || 'Anonymous', 'approved', created, created],
      );
      reviewCount += 1;
    }
  }

  return { seeded: true, professors: SEED_PROFESSORS.length, reviews: reviewCount };
}
