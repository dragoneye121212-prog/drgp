// Data access functions. Portable SQL (works on SQLite and Postgres).
import { getDb } from './db.js';

export function nowIso() {
  return new Date().toISOString();
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function mapProfessor(row) {
  const reviewCount = num(row.review_count);
  const ratingSum = num(row.rating_sum);
  return {
    id: num(row.id),
    name: row.name,
    title: row.title || '',
    department: row.department,
    subject: row.subject,
    email: row.email || '',
    bio: row.bio || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    reviewCount,
    averageRating: reviewCount ? Math.round((ratingSum / reviewCount) * 100) / 100 : 0,
  };
}

export function mapReview(row) {
  return {
    id: num(row.id),
    professorId: num(row.professor_id),
    professorName: row.professor_name || undefined,
    rating: num(row.rating),
    comment: row.comment || '',
    course: row.course || '',
    authorName: row.author_name || 'Anonymous',
    status: row.status,
    accountId: row.account_id === null || row.account_id === undefined ? null : num(row.account_id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const AGGREGATE_SELECT = (statusClause) => `
  (SELECT COUNT(*) FROM reviews r WHERE r.professor_id = p.id ${statusClause}) AS review_count,
  (SELECT COALESCE(SUM(r.rating), 0) FROM reviews r WHERE r.professor_id = p.id ${statusClause}) AS rating_sum`;

function sortProfessors(list, sort) {
  const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  switch (sort) {
    case 'name':
      return list.sort(byName);
    case 'reviews':
      return list.sort((a, b) => b.reviewCount - a.reviewCount || b.averageRating - a.averageRating || byName(a, b));
    case 'newest':
      return list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || byName(a, b));
    case 'rating':
    default:
      return list.sort((a, b) => b.averageRating - a.averageRating || b.reviewCount - a.reviewCount || byName(a, b));
  }
}

/**
 * List professors with average rating and review count.
 * @param {{search?: string, department?: string, subject?: string, sort?: string, includeAllStatuses?: boolean}} options
 */
export async function listProfessors(options = {}) {
  const { search = '', department = '', subject = '', sort = 'rating', includeAllStatuses = false } = options;
  const db = getDb();
  const where = [];
  const params = [];

  if (search) {
    where.push('LOWER(p.name) LIKE ?');
    params.push(`%${search.toLowerCase()}%`);
  }
  if (department) {
    where.push('LOWER(p.department) = ?');
    params.push(department.toLowerCase());
  }
  if (subject) {
    where.push('LOWER(p.subject) = ?');
    params.push(subject.toLowerCase());
  }

  const statusClause = includeAllStatuses ? '' : "AND r.status = 'approved'";
  const pendingSelect = includeAllStatuses
    ? `, (SELECT COUNT(*) FROM reviews r WHERE r.professor_id = p.id AND r.status = 'pending') AS pending_count`
    : '';

  const sql = `SELECT p.*, ${AGGREGATE_SELECT(statusClause)}${pendingSelect}
    FROM professors p
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;

  const rows = await db.all(sql, params);
  const professors = rows.map((row) => {
    const prof = mapProfessor(row);
    if (includeAllStatuses) prof.pendingCount = num(row.pending_count);
    return prof;
  });
  return sortProfessors(professors, sort);
}

export async function getProfessor(id, { includeAllStatuses = false } = {}) {
  const db = getDb();
  const statusClause = includeAllStatuses ? '' : "AND r.status = 'approved'";
  const pendingSelect = `, (SELECT COUNT(*) FROM reviews r WHERE r.professor_id = p.id AND r.status = 'pending') AS pending_count`;
  const row = await db.get(
    `SELECT p.*, ${AGGREGATE_SELECT(statusClause)}${pendingSelect} FROM professors p WHERE p.id = ?`,
    [id],
  );
  if (!row) return null;
  const prof = mapProfessor(row);
  prof.pendingCount = num(row.pending_count);
  return prof;
}

export async function listReviews(professorId, { status = 'approved', limit = 200 } = {}) {
  const db = getDb();
  const rows = await db.all(
    `SELECT * FROM reviews
      WHERE professor_id = ? ${status === 'all' ? '' : 'AND status = ?'}
      ORDER BY created_at DESC, id DESC
      LIMIT ?`,
    status === 'all' ? [professorId, limit] : [professorId, status, limit],
  );
  return rows.map(mapReview);
}

export async function getRatingDistribution(professorId) {
  const db = getDb();
  const rows = await db.all(
    `SELECT rating AS rating, COUNT(*) AS c FROM reviews
      WHERE professor_id = ? AND status = 'approved'
      GROUP BY rating`,
    [professorId],
  );
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const row of rows) {
    const rating = num(row.rating);
    if (rating >= 1 && rating <= 5) distribution[rating] = num(row.c);
  }
  return distribution;
}

export async function listFilters() {
  const db = getDb();
  const departments = await db.all('SELECT DISTINCT department AS v FROM professors ORDER BY department');
  const subjects = await db.all('SELECT DISTINCT subject AS v FROM professors ORDER BY subject');
  const dedupe = (rows) => {
    const seen = new Map();
    for (const row of rows) {
      const value = String(row.v ?? '').trim();
      if (!value) continue;
      const key = value.toLowerCase();
      if (!seen.has(key)) seen.set(key, value);
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  };
  return { departments: dedupe(departments), subjects: dedupe(subjects) };
}

export async function createReview(input) {
  const db = getDb();
  const now = nowIso();
  const inserted = await db.get(
    `INSERT INTO reviews (professor_id, account_id, rating, comment, course, author_name, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    [
      input.professorId,
      input.accountId ?? null,
      input.rating,
      input.comment,
      input.course || '',
      input.authorName || 'Anonymous',
      input.status || 'approved',
      now,
      now,
    ],
  );
  return getReview(Number(inserted.id));
}

export async function getReview(id) {
  const db = getDb();
  const row = await db.get(
    `SELECT r.*, p.name AS professor_name FROM reviews r
       JOIN professors p ON p.id = r.professor_id
      WHERE r.id = ?`,
    [id],
  );
  return row ? mapReview(row) : null;
}

export async function listAdminReviews({ status = 'all', professorId = null, search = '', limit = 200 } = {}) {
  const db = getDb();
  const where = [];
  const params = [];
  if (status && status !== 'all') {
    where.push('r.status = ?');
    params.push(status);
  }
  if (professorId) {
    where.push('r.professor_id = ?');
    params.push(professorId);
  }
  if (search) {
    where.push('(LOWER(r.comment) LIKE ? OR LOWER(r.author_name) LIKE ? OR LOWER(p.name) LIKE ?)');
    const needle = `%${search.toLowerCase()}%`;
    params.push(needle, needle, needle);
  }
  params.push(limit);
  const rows = await db.all(
    `SELECT r.*, p.name AS professor_name FROM reviews r
       JOIN professors p ON p.id = r.professor_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT ?`,
    params,
  );
  return rows.map(mapReview);
}

export async function setReviewStatus(id, status) {
  const db = getDb();
  await db.run('UPDATE reviews SET status = ?, updated_at = ? WHERE id = ?', [status, nowIso(), id]);
  return getReview(id);
}

export async function deleteReview(id) {
  const db = getDb();
  const result = await db.run('DELETE FROM reviews WHERE id = ?', [id]);
  return result.changes > 0;
}

export async function createProfessor(input) {
  const db = getDb();
  const now = nowIso();
  const inserted = await db.get(
    `INSERT INTO professors (name, title, department, subject, email, bio, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    [input.name, input.title || '', input.department, input.subject, input.email || '', input.bio || '', now, now],
  );
  return getProfessor(Number(inserted.id), { includeAllStatuses: true });
}

export async function updateProfessor(id, input) {
  const db = getDb();
  await db.run(
    `UPDATE professors SET name = ?, title = ?, department = ?, subject = ?, email = ?, bio = ?, updated_at = ? WHERE id = ?`,
    [input.name, input.title || '', input.department, input.subject, input.email || '', input.bio || '', nowIso(), id],
  );
  return getProfessor(id, { includeAllStatuses: true });
}

export async function deleteProfessor(id) {
  const db = getDb();
  // Reviews (and sessions are unrelated) cascade via the foreign key; delete explicitly
  // as well so the behaviour is identical even if foreign keys are disabled.
  await db.run('DELETE FROM reviews WHERE professor_id = ?', [id]);
  const result = await db.run('DELETE FROM professors WHERE id = ?', [id]);
  return result.changes > 0;
}

export async function getStats() {
  const db = getDb();
  const profRow = await db.get('SELECT COUNT(*) AS c FROM professors');
  const statusRows = await db.all(
    'SELECT status AS status, COUNT(*) AS c, COALESCE(SUM(rating), 0) AS s FROM reviews GROUP BY status',
  );
  const accountRows = await db.all('SELECT role AS role, COUNT(*) AS c FROM accounts GROUP BY role');

  const byStatus = { approved: { count: 0, sum: 0 }, pending: { count: 0, sum: 0 }, hidden: { count: 0, sum: 0 } };
  let totalReviews = 0;
  for (const row of statusRows) {
    const key = row.status;
    const count = num(row.c);
    totalReviews += count;
    if (!byStatus[key]) byStatus[key] = { count: 0, sum: 0 };
    byStatus[key] = { count, sum: num(row.s) };
  }
  for (const key of Object.keys(byStatus)) {
    byStatus[key].count = 0;
    byStatus[key].sum = 0;
  }
  for (const row of statusRows) {
    const key = row.status;
    for (const target of Object.keys(byStatus)) {
      if (key === target) byStatus[target] = { count: num(row.c), sum: num(row.s) };
    }
  }

  const accounts = { students: 0, admins: 0, total: 0 };
  for (const row of accountRows) {
    const count = num(row.c);
    accounts.total += count;
    if (row.role === 'admin') accounts.admins = count;
    else accounts.students += count;
  }

  const approved = byStatus.approved || { count: 0, sum: 0 };
  const allProfessors = await listProfessors({ includeAllStatuses: true });
  const recentReviews = await listAdminReviews({ status: 'all', limit: 6 });

  return {
    professors: num(profRow?.c),
    totalReviews,
    reviewsByStatus: {
      approved: byStatus.approved?.count ?? 0,
      pending: byStatus.pending?.count ?? 0,
      hidden: byStatus.hidden?.count ?? 0,
    },
    averageRating: approved.count ? Math.round((approved.sum / approved.count) * 100) / 100 : 0,
    accounts,
    topProfessors: [...allProfessors]
      .sort((a, b) => b.averageRating - a.averageRating || b.reviewCount - a.reviewCount || a.name.localeCompare(b.name))
      .slice(0, 5),
    recentReviews,
  };
}
