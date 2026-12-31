// Rate Your Professor — admin dashboard (single module, no build step).
// Secure cookie session; all admin endpoints require an authenticated admin role.

const root = document.getElementById('admin-app');
const toastEl = document.getElementById('toast');

const state = {
  account: null,
  tab: 'overview',
  stats: null,
  professors: [],
  reviews: [],
  reviewFilter: { status: 'all', search: '' },
  professorSearch: '',
  loading: false,
};

const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

let toastTimer = null;
function toast(message, isError = false) {
  toastEl.textContent = message;
  toastEl.classList.toggle('error', isError);
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 3600);
}

function formatDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { year: 'numeric', month: 'short', day: 'numeric' });
}

function stars(rating) {
  const n = Math.round(Number(rating) || 0);
  let out = '<span class="stars" aria-hidden="true">';
  for (let i = 1; i <= 5; i += 1) out += `<span class="star${i <= n ? ' on' : ''}">★</span>`;
  return `${out}</span><span class="cell-muted" style="margin-left:.35rem">${n}/5</span>`;
}

async function api(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    const error = new Error('Connection error: could not reach the server. Check your connection and try again.');
    error.network = true;
    throw error;
  }
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    const error = new Error(data?.error || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return data;
}

/* ---------------------------------------------------------------- login --- */

function renderLogin(message = '') {
  root.innerHTML = `
    <div class="login-wrap">
      <div class="login-card">
        <h1>Admin sign in</h1>
        <p class="field-hint" style="margin-bottom:1rem">Sign in with the administrator account to manage professors, moderate reviews and view statistics.</p>
        <div id="login-alert" hidden></div>
        ${
          message
            ? `<div class="alert alert-warn" role="alert"><div>${esc(message)}</div></div>`
            : ''
        }
        <form id="login-form" class="form-grid" novalidate>
          <div class="field">
            <label for="login-email">Email</label>
            <input id="login-email" name="email" type="email" autocomplete="username" required placeholder="admin@rateyourprofessor.app" />
          </div>
          <div class="field">
            <label for="login-password">Password</label>
            <input id="login-password" name="password" type="password" autocomplete="current-password" required />
          </div>
          <button type="submit" class="btn" id="login-submit">Sign in</button>
        </form>
        <p class="field-hint" style="margin-top:1rem">The admin email and password come from the server's <code>ADMIN_EMAIL</code> and <code>ADMIN_PASSWORD</code> environment variables. If no password was configured, the generated password is printed once in the server log at startup.</p>
      </div>
    </div>`;

  const form = document.getElementById('login-form');
  const alertBox = document.getElementById('login-alert');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    alertBox.hidden = true;
    const email = form.email.value.trim();
    const password = form.password.value;
    if (!email || !password) {
      alertBox.innerHTML = '<div class="alert alert-danger" role="alert">Email and password are required.</div>';
      alertBox.hidden = false;
      return;
    }
    const submit = document.getElementById('login-submit');
    submit.disabled = true;
    submit.textContent = 'Signing in…';
    try {
      const data = await api('/api/auth/login', { method: 'POST', body: { email, password } });
      if (data.account?.role !== 'admin') {
        await api('/api/auth/logout', { method: 'POST' });
        alertBox.innerHTML = '<div class="alert alert-danger" role="alert">That account does not have administrator access.</div>';
        alertBox.hidden = false;
        submit.disabled = false;
        submit.textContent = 'Sign in';
        return;
      }
      state.account = data.account;
      await renderDashboard();
    } catch (err) {
      alertBox.innerHTML = `<div class="alert alert-${err.network ? 'warn' : 'danger'}" role="alert"><div>${esc(err.message)}</div></div>`;
      alertBox.hidden = false;
      submit.disabled = false;
      submit.textContent = 'Sign in';
    }
  });
}

/* ------------------------------------------------------------ dashboard --- */

function shellHtml() {
  return `
    <div class="results-header" style="margin-bottom:1rem">
      <div>
        <h1 style="margin-bottom:.15rem">Admin dashboard</h1>
        <p class="field-hint" style="margin:0">Signed in as ${esc(state.account?.displayName || 'Administrator')} (${esc(state.account?.email || '')})</p>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" id="logout-btn">Sign out</button>
    </div>
    <div class="admin-shell">
      <nav class="admin-nav" aria-label="Admin sections">
        <button type="button" class="admin-tab" data-tab="overview">📊 Overview</button>
        <button type="button" class="admin-tab" data-tab="professors">🎓 Professors</button>
        <button type="button" class="admin-tab" data-tab="reviews">💬 Reviews</button>
      </nav>
      <section id="admin-panel">
        <div class="loading-block"><span class="spinner" aria-hidden="true"></span><p>Loading dashboard…</p></div>
      </section>
    </div>`;
}

function setActiveTab() {
  document.querySelectorAll('.admin-tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.tab === state.tab);
  });
}

async function renderDashboard() {
  root.innerHTML = shellHtml();
  document.getElementById('logout-btn').addEventListener('click', async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      /* ignore network errors on logout */
    }
    state.account = null;
    renderLogin();
  });
  document.querySelectorAll('.admin-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.tab = tab.dataset.tab;
      setActiveTab();
      renderTab();
    });
  });
  setActiveTab();
  await renderTab();
}

async function renderTab() {
  const panel = document.getElementById('admin-panel');
  if (!panel) return;
  if (state.tab === 'overview') return renderOverview(panel);
  if (state.tab === 'professors') return renderProfessors(panel);
  return renderReviews(panel);
}

async function renderOverview(panel) {
  panel.innerHTML = `<div class="loading-block"><span class="spinner" aria-hidden="true"></span><p>Loading statistics…</p></div>`;
  try {
    const { stats } = await api('/api/admin/stats');
    state.stats = stats;
    const recent = (stats.recentReviews || [])
      .map(
        (r) => `
        <tr>
          <td class="cell-strong">${esc(r.professorName || `#${r.professorId}`)}</td>
          <td>${stars(r.rating)}</td>
          <td><span class="badge badge-${esc(r.status)}">${esc(r.status)}</span></td>
          <td class="cell-muted">${esc(formatDate(r.createdAt))}</td>
          <td style="max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.comment)}</td>
        </tr>`,
      )
      .join('');
    const top = (stats.topProfessors || [])
      .map(
        (p) => `
        <tr>
          <td class="cell-strong"><a href="/professor/${p.id}" target="_blank" rel="noopener">${esc(p.name)}</a></td>
          <td class="cell-muted">${esc(p.department)}</td>
          <td>${p.reviewCount ? `${p.averageRating.toFixed(2)} / 5` : '—'}</td>
          <td class="cell-muted">${p.reviewCount}</td>
        </tr>`,
      )
      .join('');

    panel.innerHTML = `
      <div class="stat-grid" style="margin-bottom:1rem">
        <div class="stat-card accent"><div class="stat-value">${stats.professors}</div><div class="stat-label">Professors</div></div>
        <div class="stat-card"><div class="stat-value">${stats.totalReviews}</div><div class="stat-label">Total reviews</div></div>
        <div class="stat-card"><div class="stat-value">${stats.averageRating.toFixed(2)}</div><div class="stat-label">Average rating (approved)</div></div>
        <div class="stat-card"><div class="stat-value">${stats.reviewsByStatus.pending}</div><div class="stat-label">Pending moderation</div></div>
        <div class="stat-card"><div class="stat-value">${stats.reviewsByStatus.approved}</div><div class="stat-label">Published reviews</div></div>
        <div class="stat-card"><div class="stat-value">${stats.reviewsByStatus.hidden}</div><div class="stat-label">Hidden reviews</div></div>
        <div class="stat-card"><div class="stat-value">${stats.accounts.total}</div><div class="stat-label">User accounts (${stats.accounts.students} students, ${stats.accounts.admins} admins)</div></div>
      </div>

      <div class="section-card">
        <div class="section-head"><h2>Top rated professors</h2></div>
        ${top ? `<div class="table-wrap"><table class="data"><thead><tr><th>Professor</th><th>Department</th><th>Average</th><th>Reviews</th></tr></thead><tbody>${top}</tbody></table></div>` : '<p class="field-hint">No professors yet.</p>'}
      </div>

      <div class="section-card">
        <div class="section-head"><h2>Latest reviews</h2></div>
        ${recent ? `<div class="table-wrap"><table class="data"><thead><tr><th>Professor</th><th>Rating</th><th>Status</th><th>Date</th><th>Review</th></tr></thead><tbody>${recent}</tbody></table></div>` : '<p class="field-hint">No reviews yet.</p>'}
      </div>`;
  } catch (err) {
    panel.innerHTML = `<div class="alert alert-${err.network ? 'warn' : 'danger'}" role="alert"><div>${esc(err.message)}</div></div>`;
    if (err.status === 401) renderLogin('Your session expired. Please sign in again.');
  }
}

/* ----------------------------------------------------------- professors --- */

function professorModalHtml(professor = null) {
  const p = professor || { name: '', title: '', department: '', subject: '', email: '', bio: '' };
  return `
    <h2 id="prof-modal-title">${professor ? 'Edit professor' : 'Add professor'}</h2>
    <div id="prof-modal-alert" hidden></div>
    <form id="prof-form" class="form-grid two" novalidate>
      <div class="field span-2">
        <label for="p-name">Full name *</label>
        <input id="p-name" name="name" type="text" required maxlength="120" value="${esc(p.name)}" placeholder="Dr. Amara Okafor" />
      </div>
      <div class="field">
        <label for="p-title">Title</label>
        <input id="p-title" name="title" type="text" maxlength="80" value="${esc(p.title)}" placeholder="Professor" />
      </div>
      <div class="field">
        <label for="p-email">Email</label>
        <input id="p-email" name="email" type="email" maxlength="120" value="${esc(p.email)}" placeholder="name@example.edu" />
      </div>
      <div class="field">
        <label for="p-department">Department *</label>
        <input id="p-department" name="department" type="text" required maxlength="80" value="${esc(p.department)}" placeholder="Computer Science" list="department-options" />
      </div>
      <div class="field">
        <label for="p-subject">Subject *</label>
        <input id="p-subject" name="subject" type="text" required maxlength="100" value="${esc(p.subject)}" placeholder="Algorithms &amp; Data Structures" list="subject-options" />
      </div>
      <div class="field span-2">
        <label for="p-bio">Short biography</label>
        <textarea id="p-bio" name="bio" maxlength="1000" placeholder="Research interests, teaching style, courses taught…">${esc(p.bio)}</textarea>
      </div>
      <datalist id="department-options"></datalist>
      <datalist id="subject-options"></datalist>
      <div class="modal-actions span-2">
        <button type="button" class="btn btn-secondary" data-close>Cancel</button>
        <button type="submit" class="btn">${professor ? 'Save changes' : 'Add professor'}</button>
      </div>
    </form>`;
}

function openProfessorModal(professor, onSaved) {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="prof-modal-title">${professorModalHtml(professor)}</div>`;
  document.body.appendChild(backdrop);

  const close = () => backdrop.remove();
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) close();
  });
  const onKey = (event) => {
    if (event.key === 'Escape') {
      close();
      document.removeEventListener('keydown', onKey);
    }
  };
  document.addEventListener('keydown', onKey);
  backdrop.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));

  // Populate datalists with existing departments/subjects.
  const deptList = backdrop.querySelector('#department-options');
  const subjList = backdrop.querySelector('#subject-options');
  const departments = new Set(state.professors.map((p) => p.department).filter(Boolean));
  const subjects = new Set(state.professors.map((p) => p.subject).filter(Boolean));
  if (professor) {
    departments.add(professor.department);
    subjects.add(professor.subject);
  }
  deptList.innerHTML = [...departments].sort().map((d) => `<option value="${esc(d)}"></option>`).join('');
  subjList.innerHTML = [...subjects].sort().map((s) => `<option value="${esc(s)}"></option>`).join('');

  const form = backdrop.querySelector('#prof-form');
  const alertBox = backdrop.querySelector('#prof-modal-alert');
  setTimeout(() => form.name.focus(), 40);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    alertBox.hidden = true;
    const payload = {
      name: form.name.value.trim(),
      title: form.title.value.trim(),
      department: form.department.value.trim(),
      subject: form.subject.value.trim(),
      email: form.email.value.trim(),
      bio: form.bio.value.trim(),
    };
    if (payload.name.length < 2 || payload.department.length < 2 || payload.subject.length < 2) {
      alertBox.innerHTML = '<div class="alert alert-danger" role="alert">Name, department and subject are required.</div>';
      alertBox.hidden = false;
      return;
    }
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      if (professor) {
        await api(`/api/admin/professors/${professor.id}`, { method: 'PUT', body: payload });
        toast('Professor updated.');
      } else {
        await api('/api/admin/professors', { method: 'POST', body: payload });
        toast('Professor added.');
      }
      close();
      document.removeEventListener('keydown', onKey);
      await onSaved();
    } catch (err) {
      alertBox.innerHTML = `<div class="alert alert-danger" role="alert"><div>${esc(err.message)}</div></div>`;
      alertBox.hidden = false;
      submit.disabled = false;
    }
  });
}

function confirmDialog({ title, message, confirmLabel = 'Delete', danger = true, onConfirm }) {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title" style="max-width:430px">
      <h2 id="confirm-title">${esc(title)}</h2>
      <p>${esc(message)}</p>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" data-cancel>Cancel</button>
        <button type="button" class="btn ${danger ? 'btn-danger' : ''}" data-confirm>${esc(confirmLabel)}</button>
      </div>
    </div>`;
  document.body.appendChild(backdrop);
  const close = () => backdrop.remove();
  backdrop.querySelector('[data-cancel]').addEventListener('click', close);
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) close();
  });
  backdrop.querySelector('[data-confirm]').addEventListener('click', async () => {
    const btn = backdrop.querySelector('[data-confirm]');
    btn.disabled = true;
    try {
      await onConfirm();
      close();
    } catch (err) {
      btn.disabled = false;
      toast(err.message, true);
    }
  });
}

async function loadProfessors() {
  const params = new URLSearchParams();
  if (state.professorSearch) params.set('search', state.professorSearch);
  const data = await api(`/api/admin/professors?${params.toString()}`);
  state.professors = data.professors || [];
}

async function renderProfessors(panel) {
  panel.innerHTML = `<div class="loading-block"><span class="spinner" aria-hidden="true"></span><p>Loading professors…</p></div>`;
  try {
    await loadProfessors();
  } catch (err) {
    panel.innerHTML = `<div class="alert alert-${err.network ? 'warn' : 'danger'}" role="alert"><div>${esc(err.message)}</div></div>`;
    if (err.status === 401) renderLogin('Your session expired. Please sign in again.');
    return;
  }

  const rows = state.professors
    .map(
      (p) => `
      <tr>
        <td class="cell-strong">${esc(p.name)}${p.title ? `<div class="cell-muted">${esc(p.title)}</div>` : ''}</td>
        <td>${esc(p.department)}</td>
        <td>${esc(p.subject)}</td>
        <td>${p.reviewCount ? `${p.averageRating.toFixed(2)} (${p.reviewCount})` : '<span class="cell-muted">No ratings</span>'}</td>
        <td class="actions">
          <button type="button" class="btn btn-secondary btn-sm" data-edit="${p.id}">Edit</button>
          <button type="button" class="btn btn-danger btn-sm" data-delete="${p.id}">Delete</button>
        </td>
      </tr>`,
    )
    .join('');

  panel.innerHTML = `
    <div class="section-card">
      <div class="section-head">
        <h2>Professors (${state.professors.length})</h2>
        <div class="btn-row">
          <input id="prof-search" type="text" placeholder="Search professors…" value="${esc(state.professorSearch)}" style="min-width:190px" aria-label="Search professors" />
          <button type="button" class="btn btn-sm" id="add-prof">+ Add professor</button>
        </div>
      </div>
      ${
        state.professors.length
          ? `<div class="table-wrap"><table class="data">
              <thead><tr><th>Name</th><th>Department</th><th>Subject</th><th>Rating</th><th>Actions</th></tr></thead>
              <tbody>${rows}</tbody>
            </table></div>`
          : `<div class="empty-state"><h3>No professors found</h3><p>${state.professorSearch ? 'Try a different search term.' : 'Add your first professor to get started.'}</p></div>`
      }
    </div>`;

  const refresh = async () => {
    await renderProfessors(panel);
  };

  document.getElementById('add-prof').addEventListener('click', () => openProfessorModal(null, refresh));

  const searchInput = document.getElementById('prof-search');
  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      state.professorSearch = searchInput.value.trim();
      const caret = searchInput.selectionStart;
      await renderProfessors(panel);
      const nextInput = document.getElementById('prof-search');
      if (nextInput) {
        nextInput.focus();
        try {
          nextInput.setSelectionRange(caret, caret);
        } catch {
          /* ignore */
        }
      }
    }, 260);
  });

  panel.querySelectorAll('[data-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const professor = state.professors.find((p) => p.id === Number(btn.dataset.edit));
      if (professor) openProfessorModal(professor, refresh);
    });
  });
  panel.querySelectorAll('[data-delete]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const professor = state.professors.find((p) => p.id === Number(btn.dataset.delete));
      if (!professor) return;
      confirmDialog({
        title: 'Delete professor?',
        message: `“${professor.name}” and all ${professor.reviewCount} of their reviews will be permanently removed. This cannot be undone.`,
        confirmLabel: 'Delete professor',
        onConfirm: async () => {
          await api(`/api/admin/professors/${professor.id}`, { method: 'DELETE' });
          toast('Professor deleted.');
          await refresh();
        },
      });
    });
  });
}

/* --------------------------------------------------------------- reviews --- */

async function renderReviews(panel) {
  panel.innerHTML = `<div class="loading-block"><span class="spinner" aria-hidden="true"></span><p>Loading reviews…</p></div>`;
  const params = new URLSearchParams({ status: state.reviewFilter.status, limit: '300' });
  if (state.reviewFilter.search) params.set('search', state.reviewFilter.search);
  try {
    const data = await api(`/api/admin/reviews?${params.toString()}`);
    state.reviews = data.reviews || [];
  } catch (err) {
    panel.innerHTML = `<div class="alert alert-${err.network ? 'warn' : 'danger'}" role="alert"><div>${esc(err.message)}</div></div>`;
    if (err.status === 401) renderLogin('Your session expired. Please sign in again.');
    return;
  }

  const counts = { all: state.reviews.length };
  const rows = state.reviews
    .map(
      (r) => `
      <tr>
        <td class="cell-strong">${esc(r.professorName || `#${r.professorId}`)}</td>
        <td>${stars(r.rating)}</td>
        <td class="cell-muted">${esc(r.authorName || 'Anonymous')}${r.course ? `<div class="cell-muted">${esc(r.course)}</div>` : ''}</td>
        <td style="max-width:320px"><div style="white-space:normal;overflow-wrap:anywhere">${esc(r.comment)}</div></td>
        <td class="cell-muted">${esc(formatDate(r.createdAt))}</td>
        <td><span class="badge badge-${esc(r.status)}">${esc(r.status)}</span></td>
        <td class="actions">
          ${
            r.status !== 'approved'
              ? `<button type="button" class="btn btn-sm" data-approve="${r.id}">Approve</button>`
              : `<button type="button" class="btn btn-secondary btn-sm" data-hide="${r.id}">Hide</button>`
          }
          <button type="button" class="btn btn-danger btn-sm" data-delete-review="${r.id}">Delete</button>
        </td>
      </tr>`,
    )
    .join('');

  panel.innerHTML = `
    <div class="section-card">
      <div class="section-head">
        <h2>Review moderation</h2>
        <div class="btn-row">
          <select id="review-status-filter" aria-label="Filter by status">
            <option value="all"${state.reviewFilter.status === 'all' ? ' selected' : ''}>All statuses</option>
            <option value="pending"${state.reviewFilter.status === 'pending' ? ' selected' : ''}>Pending</option>
            <option value="approved"${state.reviewFilter.status === 'approved' ? ' selected' : ''}>Approved</option>
            <option value="hidden"${state.reviewFilter.status === 'hidden' ? ' selected' : ''}>Hidden</option>
          </select>
          <input id="review-search" type="text" placeholder="Search reviews…" value="${esc(state.reviewFilter.search)}" style="min-width:190px" aria-label="Search reviews" />
        </div>
      </div>
      ${
        state.reviews.length
          ? `<div class="table-wrap"><table class="data">
              <thead><tr><th>Professor</th><th>Rating</th><th>Author</th><th>Review</th><th>Date</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>${rows}</tbody>
            </table></div>`
          : `<div class="empty-state"><h3>No reviews here</h3><p>Nothing matches the current filter.</p></div>`
      }
    </div>`;

  document.getElementById('review-status-filter').addEventListener('change', (event) => {
    state.reviewFilter.status = event.target.value;
    renderReviews(panel);
  });
  const searchInput = document.getElementById('review-search');
  let timer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.reviewFilter.search = searchInput.value.trim();
      renderReviews(panel);
    }, 280);
  });

  const refresh = () => renderReviews(panel);
  const patch = async (id, status) => {
    try {
      await api(`/api/admin/reviews/${id}`, { method: 'PATCH', body: { status } });
      toast(status === 'approved' ? 'Review approved.' : 'Review hidden.');
      await refresh();
    } catch (err) {
      toast(err.message, true);
    }
  };
  panel.querySelectorAll('[data-approve]').forEach((b) =>
    b.addEventListener('click', () => patch(b.dataset.approve, 'approved')),
  );
  panel.querySelectorAll('[data-hide]').forEach((b) =>
    b.addEventListener('click', () => patch(b.dataset.hide, 'hidden')),
  );
  panel.querySelectorAll('[data-delete-review]').forEach((b) => {
    b.addEventListener('click', () => {
      const review = state.reviews.find((r) => r.id === Number(b.dataset.deleteReview));
      confirmDialog({
        title: 'Delete review?',
        message: `This review by “${review?.authorName || 'Anonymous'}” will be permanently deleted.`,
        confirmLabel: 'Delete review',
        onConfirm: async () => {
          await api(`/api/admin/reviews/${review.id}`, { method: 'DELETE' });
          toast('Review deleted.');
          await refresh();
        },
      });
    });
  });
}

/* ------------------------------------------------------------------ boot --- */

async function boot() {
  try {
    const me = await api('/api/auth/me');
    if (me.account?.role === 'admin') {
      state.account = me.account;
      await renderDashboard();
      return;
    }
    renderLogin();
  } catch (err) {
    if (err.network) {
      root.innerHTML = `<div class="alert alert-warn" role="alert"><div><strong>Connection problem. </strong>${esc(err.message)}</div></div>
        <button type="button" class="btn btn-secondary" id="retry-btn">Try again</button>`;
      document.getElementById('retry-btn').addEventListener('click', boot);
      return;
    }
    renderLogin();
  }
}

boot();
