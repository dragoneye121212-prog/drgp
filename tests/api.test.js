// End-to-end API, auth, moderation and persistence tests.
// Runs against a throwaway SQLite database in a temp directory.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ryp-test-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_EMAIL = 'admin@test.local';
process.env.ADMIN_PASSWORD = 'AdminPass123!';
process.env.SEED_DATA = 'true';
delete process.env.DATABASE_URL;

const { createApp } = await import('../server/app.js');
const { closeDb } = await import('../server/db.js');

let server;
let base = '';

async function startServer() {
  const app = await createApp();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
}

async function stopServer() {
  await new Promise((resolve) => server.close(resolve));
  await closeDb();
}

async function json(pathname, { method = 'GET', body, cookie } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(base + pathname, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { status: res.status, data, text, headers: res.headers };
}

let adminCookie = '';
let createdProfessorId = null;
let createdReviewId = null;
let pendingReviewId = null;

before(async () => {
  await startServer();
  const login = await json('/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@test.local', password: 'AdminPass123!' },
  });
  assert.equal(login.status, 200, `admin login failed: ${login.text}`);
  const setCookie = login.headers.getSetCookie?.() || [];
  adminCookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  assert.ok(adminCookie.includes('ryp_session'), 'session cookie not set');
});

after(async () => {
  await stopServer();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('health endpoint reports database dialect and ok status', async () => {
  const { status, data } = await json('/api/health');
  assert.equal(status, 200);
  assert.equal(data.success, true);
  assert.ok(data.database, 'database info missing');
  assert.equal(data.database.dialect, 'sqlite');
});

test('GET /api/professors returns seeded professors with ratings and counts', async () => {
  const { status, data } = await json('/api/professors');
  assert.equal(status, 200);
  assert.equal(data.success, true);
  assert.ok(Array.isArray(data.professors));
  assert.ok(data.professors.length >= 6, 'expected seeded professors');
  for (const p of data.professors) {
    assert.equal(typeof p.id, 'number');
    assert.ok(p.name);
    assert.ok(p.department);
    assert.ok(p.subject);
    assert.equal(typeof p.reviewCount, 'number');
    assert.equal(typeof p.averageRating, 'number');
  }
  assert.ok(data.filters.departments.length > 1);
  assert.ok(data.filters.subjects.length > 1);
});

test('search by name and filters by department and subject', async () => {
  const all = (await json('/api/professors')).data.professors;
  const target = all[0];

  const byName = (await json(`/api/professors?search=${encodeURIComponent(target.name.split(' ').pop())}`)).data;
  assert.ok(byName.professors.some((p) => p.id === target.id), 'name search missed the professor');

  const byDept = (await json(`/api/professors?department=${encodeURIComponent(target.department)}`)).data;
  assert.ok(byDept.professors.length > 0);
  assert.ok(byDept.professors.every((p) => p.department === target.department));

  const bySubject = (await json(`/api/professors?subject=${encodeURIComponent(target.subject)}`)).data;
  assert.ok(bySubject.professors.length > 0);
  assert.ok(bySubject.professors.every((p) => p.subject === target.subject));

  const none = (await json('/api/professors?search=zzzz-no-such-professor')).data;
  assert.equal(none.professors.length, 0);
});

test('GET /api/professors/:id returns profile, reviews and distribution', async () => {
  const list = (await json('/api/professors')).data.professors;
  const target = list[0];
  const { status, data } = await json(`/api/professors/${target.id}`);
  assert.equal(status, 200);
  assert.equal(data.professor.id, target.id);
  assert.ok(Array.isArray(data.reviews));
  assert.ok(data.reviews.length > 0);
  assert.ok(data.ratingDistribution);
  assert.equal(typeof data.ratingDistribution['5'], 'number');

  const missing = await json('/api/professors/999999');
  assert.equal(missing.status, 404);
  const bad = await json('/api/professors/not-a-number');
  assert.equal(bad.status, 400);
});

test('POST /api/reviews stores a review and updates average and count', async () => {
  const before = (await json('/api/professors')).data.professors.find((p) => p.reviewCount > 0);
  const res = await json('/api/reviews', {
    method: 'POST',
    body: {
      professorId: before.id,
      rating: 5,
      comment: 'Clear lectures and very fair grading; office hours were genuinely useful.',
      course: 'CS301',
      authorName: 'Test Student',
    },
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.data.success, true);
  assert.equal(res.data.review.rating, 5);
  assert.ok(res.data.review.createdAt, 'review date missing');
  assert.ok(res.data.review.id);
  createdReviewId = res.data.review.id;

  const after = (await json(`/api/professors/${before.id}`)).data;
  assert.equal(after.professor.reviewCount, before.reviewCount + 1);
  assert.ok(after.reviews.some((r) => r.id === createdReviewId));
});

test('POST /api/reviews validates rating range and review text', async () => {
  const prof = (await json('/api/professors')).data.professors[0];
  const badRating = await json('/api/reviews', {
    method: 'POST',
    body: { professorId: prof.id, rating: 9, comment: 'A long enough comment here.' },
  });
  assert.equal(badRating.status, 400);

  const noRating = await json('/api/reviews', {
    method: 'POST',
    body: { professorId: prof.id, comment: 'A long enough comment here.' },
  });
  assert.equal(noRating.status, 400);

  const shortComment = await json('/api/reviews', {
    method: 'POST',
    body: { professorId: prof.id, rating: 4, comment: 'ok' },
  });
  assert.equal(shortComment.status, 400);

  const missingProf = await json('/api/reviews', {
    method: 'POST',
    body: { professorId: 999999, rating: 4, comment: 'A long enough comment here.' },
  });
  assert.equal(missingProf.status, 404);
});

test('offensive reviews are held for moderation and excluded from public averages', async () => {
  const prof = (await json('/api/professors')).data.professors.find((p) => p.reviewCount > 0);
  const res = await json('/api/reviews', {
    method: 'POST',
    body: {
      professorId: prof.id,
      rating: 1,
      comment: 'This professor is a complete idiot and the worst teacher ever.',
      authorName: 'Angry Student',
    },
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.data.moderated, true);
  assert.equal(res.data.review.status, 'pending');
  pendingReviewId = res.data.review.id;

  const detail = (await json(`/api/professors/${prof.id}`)).data;
  assert.ok(!detail.reviews.some((r) => r.id === pendingReviewId), 'pending review leaked to public list');
  assert.equal(detail.professor.reviewCount, prof.reviewCount, 'pending review changed the public count');
});

test('admin endpoints reject unauthenticated requests', async () => {
  assert.equal((await json('/api/admin/stats')).status, 401);
  assert.equal((await json('/api/admin/professors')).status, 401);
  const create = await json('/api/admin/professors', {
    method: 'POST',
    body: { name: 'Unauthorized Prof', department: 'X', subject: 'Y' },
  });
  assert.equal(create.status, 401);
});

test('admin can add, edit and delete professors', async () => {
  const create = await json('/api/admin/professors', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      name: 'Dr. Priya Raman',
      title: 'Associate Professor',
      department: 'Statistics',
      subject: 'Probability Theory',
      email: 'p.raman@example.edu',
      bio: 'Works on stochastic processes.',
    },
  });
  assert.equal(create.status, 201, create.text);
  createdProfessorId = create.data.professor.id;
  assert.equal(create.data.professor.name, 'Dr. Priya Raman');

  const update = await json(`/api/admin/professors/${createdProfessorId}`, {
    method: 'PUT',
    cookie: adminCookie,
    body: {
      name: 'Dr. Priya Raman',
      title: 'Professor',
      department: 'Statistics',
      subject: 'Applied Probability',
      email: 'p.raman@example.edu',
      bio: 'Updated biography.',
    },
  });
  assert.equal(update.status, 200, update.text);
  assert.equal(update.data.professor.title, 'Professor');
  assert.equal(update.data.professor.subject, 'Applied Probability');

  const publicDetail = await json(`/api/professors/${createdProfessorId}`);
  assert.equal(publicDetail.status, 200);
  assert.equal(publicDetail.data.professor.subject, 'Applied Probability');
});

test('admin can moderate reviews (approve, hide) and stats reflect data', async () => {
  const queue = await json('/api/admin/reviews?status=pending', { cookie: adminCookie });
  assert.equal(queue.status, 200);
  assert.ok(queue.data.reviews.some((r) => r.id === pendingReviewId), 'pending review missing from admin queue');

  const approve = await json(`/api/admin/reviews/${pendingReviewId}`, {
    method: 'PATCH',
    cookie: adminCookie,
    body: { status: 'approved' },
  });
  assert.equal(approve.status, 200, approve.text);
  assert.equal(approve.data.review.status, 'approved');

  const hidden = await json(`/api/admin/reviews/${pendingReviewId}`, {
    method: 'PATCH',
    cookie: adminCookie,
    body: { status: 'hidden' },
  });
  assert.equal(hidden.status, 200);
  assert.equal(hidden.data.review.status, 'hidden');

  const stats = await json('/api/admin/stats', { cookie: adminCookie });
  assert.equal(stats.status, 200);
  assert.equal(typeof stats.data.stats.professors, 'number');
  assert.equal(typeof stats.data.stats.totalReviews, 'number');
  assert.ok(stats.data.stats.professors >= 7);
  assert.equal(typeof stats.data.stats.averageRating, 'number');
});

test('data persists after the server and database are restarted', async () => {
  assert.ok(createdProfessorId, 'prerequisite professor missing');
  await stopServer();
  await startServer();

  const detail = await json(`/api/professors/${createdProfessorId}`);
  assert.equal(detail.status, 200, 'professor did not survive restart');
  assert.equal(detail.data.professor.name, 'Dr. Priya Raman');

  const profs = (await json('/api/professors?search=Raman')).data.professors;
  assert.ok(profs.some((p) => p.id === createdProfessorId));

  // Session cookie stays valid because sessions are stored in the database.
  const stats = await json('/api/admin/stats', { cookie: adminCookie });
  assert.equal(stats.status, 200, 'admin session did not survive restart');
});

test('admin can delete reviews and professors, which removes them from the public API', async () => {
  const delReview = await json(`/api/admin/reviews/${pendingReviewId}`, {
    method: 'DELETE',
    cookie: adminCookie,
  });
  assert.equal(delReview.status, 200, delReview.text);

  const delProf = await json(`/api/admin/professors/${createdProfessorId}`, {
    method: 'DELETE',
    cookie: adminCookie,
  });
  assert.equal(delProf.status, 200, delProf.text);

  const gone = await json(`/api/professors/${createdProfessorId}`);
  assert.equal(gone.status, 404);
});

test('student accounts can register, sign in and sign out', async () => {
  const email = `student-${Date.now()}@example.edu`;
  const register = await json('/api/auth/register', {
    method: 'POST',
    body: { email, password: 'StudentPass123!', displayName: 'Test Student' },
  });
  assert.equal(register.status, 201, register.text);
  const cookie = (register.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  assert.ok(cookie.includes('ryp_session'));

  const me = await json('/api/auth/me', { cookie });
  assert.equal(me.status, 200);
  assert.equal(me.data.account.email, email);
  assert.equal(me.data.account.role, 'student');

  const logout = await json('/api/auth/logout', { method: 'POST', cookie });
  assert.equal(logout.status, 200);
  const meAfter = await json('/api/auth/me', { cookie });
  assert.equal(meAfter.data.account, null);
});

test('static pages are served: site, admin dashboard, control app and API docs', async () => {
  for (const pathname of ['/', '/admin.html', '/control-app.html', '/api-docs.html', '/professor/1']) {
    const res = await fetch(base + pathname);
    assert.equal(res.status, 200, `${pathname} returned ${res.status}`);
    const body = await res.text();
    assert.ok(body.length > 200, `${pathname} body too small`);
  }
  const control = await fetch(base + '/control-app.html');
  const html = await control.text();
  assert.ok(html.includes('/api/reviews') && html.includes('/api/professors'), 'control app does not call the API');
  assert.ok(html.includes('5 * 60 * 1000'), 'control app 5-minute refresh missing');
  assert.equal(control.headers.get('content-security-policy')?.includes("script-src 'self' 'unsafe-inline'"), true);
});
