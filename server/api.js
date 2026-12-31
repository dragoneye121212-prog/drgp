// REST API router (mounted at /api).
import express from 'express';
import * as store from './store.js';
import * as auth from './auth.js';
import { getDialect } from './db.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const BANNED_WORDS = [
  'fuck', 'fucking', 'shit', 'bitch', 'bastard', 'asshole', 'slut', 'whore',
  'idiot', 'moron', 'retard', 'scumbag', 'cunt', 'dickhead',
];

function text(value, maxLength) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\u0000/g, '').trim().slice(0, maxLength);
}

function toId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function clientIp(req) {
  return String(req.ip || req.socket?.remoteAddress || 'unknown');
}

/** Very small in-memory rate limiter (per process, per IP + bucket). */
function rateLimit({ windowMs, max, bucket }) {
  const hits = new Map();
  return (req, res, next) => {
    const key = `${bucket}:${clientIp(req)}`;
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      if (hits.size > 5000) {
        for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
      }
      return next();
    }
    entry.count += 1;
    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({ success: false, error: 'Too many requests. Please wait a moment and try again.' });
    }
    return next();
  };
}

/**
 * Heuristic pre-moderation: obviously abusive or spammy reviews are queued for
 * admin approval instead of being published immediately.
 */
export function moderationReason(comment) {
  const lower = comment.toLowerCase();
  for (const word of BANNED_WORDS) {
    if (new RegExp(`\\b${word}\\b`).test(lower)) return 'profanity';
  }
  const links = comment.match(/https?:\/\/|www\./gi);
  if (links && links.length > 0) return 'links';
  if (/(.)\1{11,}/.test(comment)) return 'repeated characters';
  const letters = comment.replace(/[^a-zA-Z]/g, '');
  if (letters.length > 40 && letters === letters.toUpperCase()) return 'shouting';
  return null;
}

function handleAccount(req, res, next) {
  const cookies = auth.parseCookies(req.headers.cookie);
  const token = cookies[auth.SESSION_COOKIE] || null;
  req.sessionToken = token;
  req.account = null;
  if (!token) return next();
  auth
    .getSessionAccount(token)
    .then((account) => {
      req.account = account;
      next();
    })
    .catch(next);
}

function requireAdmin(req, res, next) {
  if (!req.account || req.account.role !== 'admin') {
    return res.status(401).json({ success: false, error: 'Admin login required.' });
  }
  return next();
}

function requireJson(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS', 'DELETE'].includes(req.method)) return next();
  if (!req.is('application/json')) {
    return res.status(415).json({ success: false, error: 'Content-Type must be application/json.' });
  }
  return next();
}

function validateProfessorInput(body) {
  const input = {
    name: text(body.name, 120),
    title: text(body.title, 80),
    department: text(body.department, 80),
    subject: text(body.subject, 100),
    email: text(body.email, 120).toLowerCase(),
    bio: text(body.bio, 1000),
  };
  const errors = [];
  if (input.name.length < 2) errors.push('Name is required (at least 2 characters).');
  if (input.department.length < 2) errors.push('Department is required (at least 2 characters).');
  if (input.subject.length < 2) errors.push('Subject is required (at least 2 characters).');
  if (input.email && !EMAIL_RE.test(input.email)) errors.push('Email address looks invalid.');
  return { input, errors };
}

export function createApiRouter() {
  const router = express.Router();

  router.use(express.json({ limit: '64kb' }));
  router.use(handleAccount);
  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // ---------------------------------------------------------------- public ---

  router.get('/health', (req, res) => {
    res.json({
      success: true,
      status: 'ok',
      database: getDialect(),
      time: new Date().toISOString(),
    });
  });

  // GET /api/professors?search=&department=&subject=&sort=rating|name|reviews|newest&limit=&offset=
  router.get('/professors', async (req, res) => {
    const search = text(req.query.search ?? req.query.q, 120);
    const department = text(req.query.department, 80);
    const subject = text(req.query.subject, 100);
    const sort = ['rating', 'name', 'reviews', 'newest'].includes(text(req.query.sort, 20))
      ? text(req.query.sort, 20)
      : 'rating';
    const rawLimit = Number(req.query.limit);
    const rawOffset = Number(req.query.offset);
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 500) : 500;
    const offset = Number.isInteger(rawOffset) && rawOffset > 0 ? rawOffset : 0;

    const all = await store.listProfessors({ search, department, subject, sort });
    const professors = all.slice(offset, offset + limit);
    const filters = await store.listFilters();

    res.json({
      success: true,
      total: all.length,
      count: professors.length,
      professors,
      filters,
      query: { search, department, subject, sort, limit, offset },
    });
  });

  router.get('/filters', async (req, res) => {
    const filters = await store.listFilters();
    res.json({ success: true, ...filters });
  });

  // GET /api/professors/:id
  router.get('/professors/:id', async (req, res) => {
    const id = toId(req.params.id);
    if (!id) return res.status(400).json({ success: false, error: 'Professor id must be a positive integer.' });
    const professor = await store.getProfessor(id);
    if (!professor) return res.status(404).json({ success: false, error: 'Professor not found.' });
    const reviews = await store.listReviews(id, { status: 'approved' });
    const ratingDistribution = await store.getRatingDistribution(id);
    return res.json({ success: true, professor, reviews, ratingDistribution });
  });

  // POST /api/reviews  { professorId, rating, comment, authorName, course }
  router.post('/reviews', rateLimit({ windowMs: 10 * 60_000, max: 60, bucket: 'review' }), async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const professorId = toId(body.professorId);
    const rating = Number(body.rating);
    const comment = text(body.comment, 2000);
    const course = text(body.course, 80);
    const authorName = text(body.authorName, 60) || req.account?.displayName || 'Anonymous';

    const errors = [];
    if (!professorId) errors.push('professorId is required.');
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) errors.push('rating must be an integer from 1 to 5.');
    if (comment.length < 10) errors.push('Review text is required (at least 10 characters).');
    if (errors.length) return res.status(400).json({ success: false, error: errors[0], errors });

    const professor = await store.getProfessor(professorId);
    if (!professor) return res.status(404).json({ success: false, error: 'Professor not found.' });

    const reason = moderationReason(comment);
    const status = reason ? 'pending' : 'approved';

    const review = await store.createReview({
      professorId,
      rating,
      comment,
      course,
      authorName,
      status,
      accountId: req.account?.id ?? null,
    });
    const updated = await store.getProfessor(professorId);

    return res.status(201).json({
      success: true,
      review,
      professor: {
        id: updated.id,
        name: updated.name,
        averageRating: updated.averageRating,
        reviewCount: updated.reviewCount,
      },
      moderated: Boolean(reason),
      message: reason
        ? 'Thanks! Your review was held for moderation because it may break our content guidelines. It will appear once an admin approves it.'
        : 'Thanks! Your review has been published.',
    });
  });

  // ------------------------------------------------------------ accounts ---

  router.post('/auth/register', rateLimit({ windowMs: 60 * 60_000, max: 20, bucket: 'register' }), async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = text(body.email, 160).toLowerCase();
    const displayName = text(body.displayName, 60);
    const password = String(body.password ?? '');

    const errors = [];
    if (!EMAIL_RE.test(email)) errors.push('A valid email address is required.');
    if (displayName.length < 2) errors.push('Display name is required (at least 2 characters).');
    if (password.length < 8) errors.push('Password must be at least 8 characters.');
    if (errors.length) return res.status(400).json({ success: false, error: errors[0], errors });

    const dbExists = await import('./db.js').then((m) => m.getDb());
    const existing = await dbExists.get('SELECT id FROM accounts WHERE email = ?', [email]);
    if (existing) return res.status(409).json({ success: false, error: 'An account with that email already exists.' });

    const inserted = await dbExists.get(
      `INSERT INTO accounts (email, display_name, password_hash, role, password_source, created_at)
       VALUES (?, ?, ?, 'student', 'user', ?) RETURNING id`,
      [email, displayName, auth.hashPassword(password), store.nowIso()],
    );
    const accountId = Number(inserted.id);
    const session = await auth.createSession(accountId, 30);
    auth.setSessionCookie(res, session.token, session.ttlSeconds, { secure: req.secure });

    const account = { id: accountId, email, displayName, role: 'student' };
    return res.status(201).json({ success: true, account });
  });

  router.post('/auth/login', rateLimit({ windowMs: 15 * 60_000, max: 30, bucket: 'login' }), async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = text(body.email, 160).toLowerCase();
    const password = String(body.password ?? '');
    if (!email || !password) {
      return res.status(400).json({ success: false, error: 'Email and password are required.' });
    }

    const db = await import('./db.js').then((m) => m.getDb());
    const row = await db.get('SELECT * FROM accounts WHERE email = ?', [email]);
    if (!row) {
      auth.burnPasswordCheck(password);
      return res.status(401).json({ success: false, error: 'Invalid email or password.' });
    }
    if (!auth.verifyPassword(password, row.password_hash)) {
      return res.status(401).json({ success: false, error: 'Invalid email or password.' });
    }

    const session = await auth.createSession(Number(row.id), row.role === 'admin' ? 14 : 30);
    auth.setSessionCookie(res, session.token, session.ttlSeconds, { secure: req.secure });
    return res.json({ success: true, account: auth.mapAccount(row) });
  });

  router.post('/auth/logout', async (req, res) => {
    if (req.sessionToken) await auth.destroySession(req.sessionToken);
    auth.clearSessionCookie(res, { secure: req.secure });
    res.json({ success: true });
  });

  router.get('/auth/me', (req, res) => {
    res.json({ success: true, account: req.account });
  });

  // --------------------------------------------------------------- admin ---

  router.use('/admin', requireAdmin);

  router.get('/admin/stats', async (req, res) => {
    const stats = await store.getStats();
    res.json({ success: true, stats });
  });

  router.get('/admin/professors', async (req, res) => {
    const search = text(req.query.search ?? req.query.q, 120);
    const department = text(req.query.department, 80);
    const subject = text(req.query.subject, 100);
    const professors = await store.listProfessors({
      search,
      department,
      subject,
      sort: 'name',
      includeAllStatuses: true,
    });
    res.json({ success: true, total: professors.length, professors });
  });

  router.post('/admin/professors', async (req, res) => {
    const { input, errors } = validateProfessorInput(req.body && typeof req.body === 'object' ? req.body : {});
    if (errors.length) return res.status(400).json({ success: false, error: errors[0], errors });
    const professor = await store.createProfessor(input);
    return res.status(201).json({ success: true, professor });
  });

  router.put('/admin/professors/:id', async (req, res) => {
    const id = toId(req.params.id);
    if (!id) return res.status(400).json({ success: false, error: 'Professor id must be a positive integer.' });
    const existing = await store.getProfessor(id, { includeAllStatuses: true });
    if (!existing) return res.status(404).json({ success: false, error: 'Professor not found.' });
    const { input, errors } = validateProfessorInput(req.body && typeof req.body === 'object' ? req.body : {});
    if (errors.length) return res.status(400).json({ success: false, error: errors[0], errors });
    const professor = await store.updateProfessor(id, input);
    return res.json({ success: true, professor });
  });

  router.delete('/admin/professors/:id', async (req, res) => {
    const id = toId(req.params.id);
    if (!id) return res.status(400).json({ success: false, error: 'Professor id must be a positive integer.' });
    const deleted = await store.deleteProfessor(id);
    if (!deleted) return res.status(404).json({ success: false, error: 'Professor not found.' });
    return res.json({ success: true, deleted: true });
  });

  router.get('/admin/reviews', async (req, res) => {
    const status = ['approved', 'pending', 'hidden', 'all'].includes(text(req.query.status, 20))
      ? text(req.query.status, 20)
      : 'all';
    const professorId = toId(req.query.professorId);
    const search = text(req.query.search ?? req.query.q, 120);
    const rawLimit = Number(req.query.limit);
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 500) : 300;
    const reviews = await store.listAdminReviews({ status, professorId, search, limit });
    res.json({ success: true, total: reviews.length, reviews });
  });

  router.patch('/admin/reviews/:id', async (req, res) => {
    const id = toId(req.params.id);
    if (!id) return res.status(400).json({ success: false, error: 'Review id must be a positive integer.' });
    const status = text(req.body?.status, 20);
    if (!['approved', 'pending', 'hidden'].includes(status)) {
      return res.status(400).json({ success: false, error: 'status must be approved, pending or hidden.' });
    }
    const review = await store.setReviewStatus(id, status);
    if (!review) return res.status(404).json({ success: false, error: 'Review not found.' });
    return res.json({ success: true, review });
  });

  router.delete('/admin/reviews/:id', async (req, res) => {
    const id = toId(req.params.id);
    if (!id) return res.status(400).json({ success: false, error: 'Review id must be a positive integer.' });
    const deleted = await store.deleteReview(id);
    if (!deleted) return res.status(404).json({ success: false, error: 'Review not found.' });
    return res.json({ success: true, deleted: true });
  });

  // Redirect the human-facing docs URL to the documentation page.
  router.get('/docs', (req, res) => res.redirect('/api-docs.html'));

  // Anything else under /api is a JSON 404.
  router.use((req, res) => {
    res.status(404).json({ success: false, error: `Unknown API route: ${req.method} ${req.originalUrl}` });
  });

  return router;
}
