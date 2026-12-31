// Rate Your Professor — public site (single-page app, vanilla JS, no build step).
// Routes: "/" (professor directory) and "/professor/<id>" (profile + reviews).

const appRoot = document.getElementById('app');
const toastEl = document.getElementById('toast');

const state = {
  account: null,
  filters: { departments: [], subjects: [] },
  query: { search: '', department: '', subject: '', sort: 'rating' },
  professors: [],
  requestSeq: 0,
  render: 'home',
  currentProfessorId: null,
  authModalOpen: false,
};

/* ----------------------------------------------------------- utilities --- */

const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

function initials(name) {
  const parts = String(name || '')
    .replace(/^(dr|prof|professor|mr|mrs|ms)\.?\s+/i, '')
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', { year: 'numeric', month: 'short', day: 'numeric' });
}

function starsHtml(rating, extraClass = '') {
  const rounded = Math.round(Number(rating) || 0);
  let out = `<span class="stars ${extraClass}" aria-hidden="true">`;
  for (let i = 1; i <= 5; i += 1) {
    out += `<span class="star${i <= rounded ? ' on' : ''}">★</span>`;
  }
  return `${out}</span>`;
}

function ratingValueHtml(professor, extraClass = '') {
  if (!professor.reviewCount) {
    return `<span class="rating-value na">No ratings yet</span>`;
  }
  return `<span class="rating-line">${starsHtml(professor.averageRating, extraClass)}<span class="rating-value">${Number(
    professor.averageRating,
  ).toFixed(1)}</span></span>`;
}

let toastTimer = null;
function toast(message, isError = false) {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.classList.toggle('error', isError);
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 3800);
}

function showAlert(container, message, kind = 'danger', title = '') {
  if (!container) return;
  container.innerHTML = `<div class="alert alert-${kind}" role="alert">${
    title ? `<div><strong>${esc(title)}</strong>${esc(message)}</div>` : `<div>${esc(message)}</div>`
  }</div>`;
  container.hidden = false;
}
function clearAlert(container) {
  if (!container) return;
  container.innerHTML = '';
  container.hidden = true;
}

async function api(path, { method = 'GET', body, signal } = {}) {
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
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new Error('Connection error: could not reach the server. Check your internet connection and try again.');
  }
  let data = null;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    const message = data?.error || `Request failed with status ${response.status}.`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return data;
}

/* --------------------------------------------------------------- header --- */

function renderHeaderAuth() {
  const nav = document.querySelector('.site-nav');
  if (!nav) return;
  let authLink = nav.querySelector('[data-auth-trigger]');
  if (!authLink) {
    authLink = document.createElement('button');
    authLink.type = 'button';
    authLink.className = 'nav-link';
    authLink.setAttribute('data-auth-trigger', '');
    authLink.style.border = '0';
    authLink.style.background = 'transparent';
    authLink.style.cursor = 'pointer';
    authLink.style.font = 'inherit';
    authLink.addEventListener('click', () => {
      if (state.account) {
        api('/api/auth/logout', { method: 'POST' })
          .then(() => {
            state.account = null;
            renderHeaderAuth();
            toast('Signed out.');
            if (state.render === 'profile') renderProfile(state.currentProfessorId, { preserve: true });
          })
          .catch((err) => toast(err.message, true));
      } else {
        openAuthModal();
      }
    });
    nav.appendChild(authLink);
  }
  authLink.textContent = state.account ? `Sign out (${state.account.displayName})` : 'Sign in';
  authLink.setAttribute('aria-label', state.account ? `Sign out ${state.account.displayName}` : 'Sign in or create an account');
}

function markActiveNav() {
  document.querySelectorAll('.site-nav .nav-link[href]').forEach((link) => {
    const href = link.getAttribute('href');
    const active = href === '/' && (location.pathname === '/' || location.pathname.startsWith('/professor/'));
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

/* --------------------------------------------------------------- modal --- */

let modalEl = null;
function closeModal() {
  if (modalEl) {
    modalEl.remove();
    modalEl = null;
  }
  document.removeEventListener('keydown', modalKeydown);
}
function modalKeydown(event) {
  if (event.key === 'Escape') closeModal();
}

function openModal(innerHtml, { labelledBy } = {}) {
  closeModal();
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `<div class="modal" role="dialog" aria-modal="true"${
    labelledBy ? ` aria-labelledby="${labelledBy}"` : ''
  }>${innerHtml}</div>`;
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) closeModal();
  });
  document.body.appendChild(backdrop);
  modalEl = backdrop;
  document.addEventListener('keydown', modalKeydown);
  const focusEl = backdrop.querySelector('input, textarea, button');
  if (focusEl) setTimeout(() => focusEl.focus(), 30);
  return backdrop;
}

function openAuthModal(mode = 'login') {
  const backdrop = openModal(
    `
    <div class="btn-row" style="margin-bottom:1rem">
      <button type="button" class="btn btn-sm ${mode === 'login' ? '' : 'btn-secondary'}" data-mode="login">Sign in</button>
      <button type="button" class="btn btn-sm ${mode === 'register' ? '' : 'btn-secondary'}" data-mode="register">Create account</button>
    </div>
    <h2 id="auth-title">${mode === 'login' ? 'Student sign in' : 'Create a student account'}</h2>
    <p class="field-hint" style="margin-bottom:.9rem">Accounts are optional — you can post reviews anonymously. Signing in just keeps your display name and lets you leave reviews faster.</p>
    <div id="auth-alert" hidden></div>
    <form id="auth-form" class="form-grid" novalidate>
      ${
        mode === 'register'
          ? `<div class="field"><label for="auth-name">Display name</label><input id="auth-name" name="displayName" type="text" autocomplete="name" required minlength="2" maxlength="60" placeholder="Alex Rivera" /></div>`
          : ''
      }
      <div class="field"><label for="auth-email">Email</label><input id="auth-email" name="email" type="email" autocomplete="email" required placeholder="you@university.edu" /></div>
      <div class="field"><label for="auth-password">Password</label><input id="auth-password" name="password" type="password" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" required minlength="8" placeholder="At least 8 characters" /></div>
      <div class="modal-actions" style="margin-top:0">
        <button type="button" class="btn btn-secondary" data-close>Cancel</button>
        <button type="submit" class="btn">${mode === 'login' ? 'Sign in' : 'Create account'}</button>
      </div>
    </form>`,
    { labelledBy: 'auth-title' },
  );

  backdrop.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => openAuthModal(btn.getAttribute('data-mode')));
  });
  backdrop.querySelector('[data-close]')?.addEventListener('click', closeModal);

  const form = backdrop.querySelector('#auth-form');
  const alertBox = backdrop.querySelector('#auth-alert');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearAlert(alertBox);
    const submit = form.querySelector('button[type="submit"]');
    const payload = {
      email: form.email.value.trim(),
      password: form.password.value,
    };
    if (mode === 'register') payload.displayName = form.displayName.value.trim();
    if (!payload.email || !payload.password) {
      showAlert(alertBox, 'Email and password are required.');
      return;
    }
    submit.disabled = true;
    submit.textContent = mode === 'login' ? 'Signing in…' : 'Creating account…';
    try {
      const data = await api(`/api/auth/${mode}`, { method: 'POST', body: payload });
      state.account = data.account;
      renderHeaderAuth();
      closeModal();
      toast(`Welcome${data.account?.displayName ? `, ${data.account.displayName}` : ''}!`);
      if (state.render === 'profile' && state.currentProfessorId) renderProfile(state.currentProfessorId, { preserve: true });
      else renderHome({ preserve: true });
    } catch (err) {
      showAlert(alertBox, err.message);
      submit.disabled = false;
      submit.textContent = mode === 'login' ? 'Sign in' : 'Create account';
    }
  });
}

/* ------------------------------------------------------------- homepage --- */

function professorCardHtml(p) {
  const hasRating = p.reviewCount > 0;
  return `
    <a class="prof-card" href="/professor/${p.id}" data-link data-professor-id="${p.id}">
      <div class="prof-card-head">
        <span class="avatar" aria-hidden="true">${esc(initials(p.name))}</span>
        <div style="min-width:0">
          <h3>${esc(p.name)}</h3>
          ${p.title ? `<div class="title">${esc(p.title)}</div>` : ''}
        </div>
      </div>
      <div class="prof-meta">
        <span class="tag">${esc(p.department)}</span>
        <span class="tag subject">${esc(p.subject)}</span>
      </div>
      <div class="prof-card-foot">
        <span class="rating-line">
          ${hasRating ? `${starsHtml(p.averageRating)}<span class="rating-value">${p.averageRating.toFixed(1)}</span>` : `<span class="rating-value na">No ratings yet</span>`}
        </span>
        <span class="review-count">${p.reviewCount} ${p.reviewCount === 1 ? 'review' : 'reviews'}</span>
      </div>
    </a>`;
}

function resultsHtml() {
  const list = state.professors;
  if (!list.length) {
    return `<div class="empty-state">
      <h3>No professors match your search</h3>
      <p>Try a different name, or clear the department and subject filters.</p>
      <button type="button" class="btn btn-secondary btn-sm" id="clear-filters">Clear filters</button>
    </div>`;
  }
  return `<div class="prof-grid">${list.map(professorCardHtml).join('')}</div>`;
}

function optionsHtml(values, selected, placeholder) {
  const esc_ = esc;
  let out = `<option value="">${esc_(placeholder)}</option>`;
  for (const value of values) {
    out += `<option value="${esc_(value)}"${value === selected ? ' selected' : ''}>${esc_(value)}</option>`;
  }
  return out;
}

function buildHomeShell() {
  appRoot.innerHTML = `
    <section class="hero">
      <h1>Find your next favourite professor</h1>
      <p>Honest ratings and reviews written by students. Search by name, narrow down by department or subject, and share your own experience.</p>
      <div class="hero-stats" id="hero-stats"></div>
    </section>

    <section class="toolbar" aria-label="Search and filter professors">
      <div class="toolbar-row">
        <div class="field">
          <label for="search-input">Search by name</label>
          <div class="search-wrap">
            <input id="search-input" type="text" inputmode="search" autocomplete="off" placeholder="e.g. Okafor" maxlength="120" aria-describedby="search-help" />
          </div>
          <span class="field-hint" id="search-help">Start typing — results update as you type.</span>
        </div>
        <div class="field">
          <label for="department-select">Department</label>
          <select id="department-select"></select>
        </div>
        <div class="field">
          <label for="subject-select">Subject</label>
          <select id="subject-select"></select>
        </div>
        <div class="field">
          <label for="sort-select">Sort by</label>
          <select id="sort-select">
            <option value="rating">Highest rated</option>
            <option value="reviews">Most reviewed</option>
            <option value="name">Name (A–Z)</option>
            <option value="newest">Newest added</option>
          </select>
        </div>
      </div>
    </section>

    <div id="home-alert" hidden></div>

    <section aria-live="polite" aria-atomic="true">
      <div class="results-header">
        <h2 id="results-title">Professors</h2>
        <span class="results-count" id="results-count"></span>
      </div>
      <div id="results"></div>
    </section>`;

  const searchInput = document.getElementById('search-input');
  const departmentSelect = document.getElementById('department-select');
  const subjectSelect = document.getElementById('subject-select');
  const sortSelect = document.getElementById('sort-select');

  searchInput.value = state.query.search;
  sortSelect.value = state.query.sort;

  let debounce = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      state.query.search = searchInput.value.trim();
      syncUrl();
      loadProfessors();
    }, 220);
  });
  departmentSelect.addEventListener('change', () => {
    state.query.department = departmentSelect.value;
    syncUrl();
    loadProfessors();
  });
  subjectSelect.addEventListener('change', () => {
    state.query.subject = subjectSelect.value;
    syncUrl();
    loadProfessors();
  });
  sortSelect.addEventListener('change', () => {
    state.query.sort = sortSelect.value;
    syncUrl();
    loadProfessors();
  });

  document.getElementById('results').addEventListener('click', (event) => {
    if (event.target.closest('#clear-filters')) {
      state.query = { search: '', department: '', subject: '', sort: 'rating' };
      searchInput.value = '';
      departmentSelect.value = '';
      subjectSelect.value = '';
      sortSelect.value = 'rating';
      syncUrl();
      loadProfessors();
      searchInput.focus();
    }
  });
}

function updateFilterOptions(filters) {
  state.filters = filters;
  const departmentSelect = document.getElementById('department-select');
  const subjectSelect = document.getElementById('subject-select');
  if (!departmentSelect || !subjectSelect) return;
  departmentSelect.innerHTML = optionsHtml(filters.departments || [], state.query.department, 'All departments');
  subjectSelect.innerHTML = optionsHtml(filters.subjects || [], state.query.subject, 'All subjects');
  departmentSelect.value = (filters.departments || []).includes(state.query.department) ? state.query.department : '';
  subjectSelect.value = (filters.subjects || []).includes(state.query.subject) ? state.query.subject : '';
}

function updateHeroStats() {
  const box = document.getElementById('hero-stats');
  if (!box) return;
  const totalReviews = state.professors.reduce((sum, p) => sum + (p.reviewCount || 0), 0);
  const rated = state.professors.filter((p) => p.reviewCount > 0);
  const avg = rated.length
    ? (rated.reduce((sum, p) => sum + p.averageRating, 0) / rated.length).toFixed(2)
    : '—';
  box.innerHTML = `
    <div class="hero-stat"><strong>${state.professors.length}</strong><span>Professors listed</span></div>
    <div class="hero-stat"><strong>${totalReviews}</strong><span>Student reviews</span></div>
    <div class="hero-stat"><strong>${avg}</strong><span>Average rating</span></div>`;
}

function renderResults() {
  const results = document.getElementById('results');
  const countEl = document.getElementById('results-count');
  if (!results) return;
  results.innerHTML = resultsHtml();
  if (countEl) {
    const n = state.professors.length;
    countEl.textContent = `${n} ${n === 1 ? 'professor' : 'professors'}`;
  }
}

async function loadProfessors({ silent = false } = {}) {
  const seq = ++state.requestSeq;
  const results = document.getElementById('results');
  const alertBox = document.getElementById('home-alert');
  if (!silent && results && !results.children.length) {
    results.innerHTML = `<div class="loading-block"><span class="spinner" aria-hidden="true"></span><p>Loading professors…</p></div>`;
  }
  const params = new URLSearchParams();
  for (const key of ['search', 'department', 'subject', 'sort']) {
    if (state.query[key]) params.set(key, state.query[key]);
  }
  try {
    const data = await api(`/api/professors?${params.toString()}`);
    if (seq !== state.requestSeq) return;
    clearAlert(alertBox);
    state.professors = data.professors || [];
    updateFilterOptions(data.filters || { departments: [], subjects: [] });
    updateHeroStats();
    renderResults();
  } catch (err) {
    if (seq !== state.requestSeq) return;
    if (results) results.innerHTML = '';
    showAlert(
      alertBox,
      `${err.message} The server may be restarting — pull down or reload the page to try again.`,
      'danger',
      'Could not load professors. ',
    );
  }
}

function syncUrl() {
  if (location.pathname !== '/') return;
  const params = new URLSearchParams();
  for (const key of ['search', 'department', 'subject']) {
    if (state.query[key]) params.set(key, state.query[key]);
  }
  if (state.query.sort && state.query.sort !== 'rating') params.set('sort', state.query.sort);
  const qs = params.toString();
  const next = qs ? `/?${qs}` : '/';
  if (next !== `${location.pathname}${location.search}`) history.replaceState({}, '', next);
}

function renderHome({ preserve = false } = {}) {
  state.render = 'home';
  state.currentProfessorId = null;
  if (!preserve || !document.getElementById('results')) buildHomeShell();
  else {
    const searchInput = document.getElementById('search-input');
    if (searchInput) searchInput.value = state.query.search;
  }
  markActiveNav();
  loadProfessors();
}

/* -------------------------------------------------------------- profile --- */

function reviewItemHtml(review) {
  return `
    <article class="review-item">
      <div class="review-head">
        <div class="btn-row" style="gap:.5rem">
          ${starsHtml(review.rating)}
          <span class="review-author">${esc(review.authorName || 'Anonymous')}</span>
          ${review.course ? `<span class="review-course">${esc(review.course)}</span>` : ''}
        </div>
        <time class="review-date" datetime="${esc(review.createdAt)}">${esc(formatDate(review.createdAt))}</time>
      </div>
      <p class="review-body">${esc(review.comment)}</p>
    </article>`;
}

function distributionHtml(dist) {
  const total = Object.values(dist).reduce((a, b) => a + b, 0) || 1;
  let out = '<ul class="dist" aria-label="Rating distribution">';
  for (let star = 5; star >= 1; star -= 1) {
    const count = dist[star] || 0;
    const pct = Math.round((count / total) * 100);
    out += `<li><span>${star} ★</span><span class="bar"><span style="width:${pct}%"></span></span><span>${count}</span></li>`;
  }
  return `${out}</ul>`;
}

function profileHtml(professor, reviews, dist) {
  const hasRating = professor.reviewCount > 0;
  return `
    <a class="back-link" href="/" data-link>← All professors</a>

    <article class="profile-card">
      <div class="profile-top">
        <div class="profile-identity">
          <span class="avatar" aria-hidden="true">${esc(initials(professor.name))}</span>
          <div style="min-width:0">
            <h1 style="margin-bottom:.15rem">${esc(professor.name)}</h1>
            ${professor.title ? `<p style="margin:0 0 .45rem;color:var(--muted)">${esc(professor.title)}</p>` : ''}
            <div class="prof-meta">
              <span class="tag">${esc(professor.department)}</span>
              <span class="tag subject">${esc(professor.subject)}</span>
              ${professor.email ? `<span class="tag neutral">${esc(professor.email)}</span>` : ''}
            </div>
          </div>
        </div>
        <div>
          <div class="score-box">
            <div>
              <div class="score-big">${hasRating ? `${professor.averageRating.toFixed(1)}<small>/5</small>` : '—'}</div>
              <div class="score-label">${professor.reviewCount} ${professor.reviewCount === 1 ? 'student review' : 'student reviews'}</div>
            </div>
            <div style="margin-left:auto;text-align:right">
              ${starsHtml(professor.averageRating, 'lg')}
              <div class="score-label">${hasRating ? `Average rating` : 'Be the first to rate'}</div>
            </div>
          </div>
          ${distributionHtml(dist)}
        </div>
      </div>
      ${professor.bio ? `<div style="padding:0 1.3rem 1.2rem"><p class="profile-bio" style="margin:0">${esc(professor.bio)}</p></div>` : ''}
    </article>

    <div class="section-card" id="review-form-card">
      <div class="section-head">
        <h2>Rate ${esc(professor.name)}</h2>
      </div>
      <div id="review-alert" hidden></div>
      <form id="review-form" class="form-grid" novalidate>
        <div class="field">
          <span class="field-label" id="rating-label">Your rating (1–5 stars)</span>
          <div class="star-input" role="radiogroup" aria-labelledby="rating-label">
            ${[5, 4, 3, 2, 1]
              .map(
                (n) => `<input type="radio" id="star-${n}" name="rating" value="${n}" required /><label for="star-${n}" title="${n} star${n > 1 ? 's' : ''}" aria-label="${n} star${n > 1 ? 's' : ''}">★</label>`,
              )
              .join('')}
          </div>
          <span class="field-hint" id="rating-hint">Tap a star to choose your rating.</span>
        </div>
        <div class="form-grid two" style="gap:.9rem">
          <div class="field">
            <label for="review-course">Course / module (optional)</label>
            <input id="review-course" name="course" type="text" maxlength="80" placeholder="e.g. CS301" autocomplete="off" />
          </div>
          <div class="field">
            <label for="review-author">Display name (optional)</label>
            <input id="review-author" name="authorName" type="text" maxlength="60" placeholder="Anonymous" autocomplete="nickname" value="${esc(state.account?.displayName || '')}" />
          </div>
        </div>
        <div class="field">
          <label for="review-comment">Your review</label>
          <textarea id="review-comment" name="comment" minlength="10" maxlength="2000" required placeholder="What was the teaching like? Lectures, feedback, exams, office hours…"></textarea>
          <span class="field-hint"><span id="comment-count">0</span> / 2000 characters — minimum 10.</span>
        </div>
        <div class="btn-row">
          <button type="submit" class="btn" id="review-submit">Submit review</button>
          <span class="field-hint">Reviews are public. Keep them respectful, specific and free of personal attacks.</span>
        </div>
      </form>
    </div>

    <div class="section-card">
      <div class="section-head">
        <h2>Student reviews</h2>
        <span class="review-count">${reviews.length} ${reviews.length === 1 ? 'review' : 'reviews'}</span>
      </div>
      <div class="review-list" id="review-list">
        ${
          reviews.length
            ? reviews.map(reviewItemHtml).join('')
            : `<div class="empty-state"><h3>No reviews yet</h3><p>Be the first student to share your experience.</p></div>`
        }
      </div>
    </div>`;
}

function wireReviewForm(professorId) {
  const form = document.getElementById('review-form');
  if (!form) return;
  const alertBox = document.getElementById('review-alert');
  const comment = form.querySelector('#review-comment');
  const counter = document.getElementById('comment-count');
  const ratingHint = document.getElementById('rating-hint');
  const radios = [...form.querySelectorAll('input[name="rating"]')];

  comment.addEventListener('input', () => {
    if (counter) counter.textContent = String(comment.value.length);
  });
  radios.forEach((radio) => {
    radio.addEventListener('change', () => {
      if (ratingHint) {
        ratingHint.textContent = ratingHint.dataset.original || 'Tap a star to choose your rating.';
      }
    });
  });
  if (ratingHint) ratingHint.dataset.original = ratingHint.textContent;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearAlert(alertBox);
    const checked = radios.find((r) => r.checked);
    const commentValue = comment.value.trim();
    if (!checked) {
      showAlert(alertBox, 'Please choose a star rating from 1 to 5.');
      return;
    }
    if (commentValue.length < 10) {
      showAlert(alertBox, 'Please write at least 10 characters in your review.');
      comment.focus();
      return;
    }
    const submit = document.getElementById('review-submit');
    submit.disabled = true;
    submit.textContent = 'Submitting…';
    try {
      const data = await api('/api/reviews', {
        method: 'POST',
        body: {
          professorId,
          rating: Number(checked.value),
          comment: commentValue,
          course: form.course.value.trim(),
          authorName: form.authorName.value.trim(),
        },
      });
      showAlert(alertBox, data.message || 'Thanks! Your review was submitted.', data.moderated ? 'warn' : 'success', data.moderated ? 'Held for moderation: ' : 'Thank you! ');
      form.reset();
      if (counter) counter.textContent = '0';
      if (ratingHint) ratingHint.textContent = ratingHint.dataset.original;
      if (state.account) form.authorName.value = state.account.displayName;
      toast(data.moderated ? 'Review submitted — waiting for moderation' : 'Review published. Thanks!');
      await loadProfileData(professorId);
    } catch (err) {
      showAlert(alertBox, err.message || 'Could not submit review.', 'danger', 'Submission failed. ');
      toast('Could not submit review', true);
    } finally {
      submit.disabled = false;
      submit.textContent = 'Submit review';
    }
  });
}

function updateProfileSummary(professor, reviews, dist) {
  const form = document.getElementById('review-form');
  const list = document.getElementById('review-list');
  if (!form || !list) return;
  // Re-render the whole profile view but keep the form and scroll position.
  const scrollY = window.scrollY;
  appRoot.innerHTML = profileHtml(professor, reviews, dist);
  wireReviewForm(professor.id);
  if (state.account) {
    const authorInput = document.getElementById('review-author');
    if (authorInput) authorInput.value = state.account.displayName;
  }
  window.scrollTo(0, scrollY);
}

async function loadProfileData(professorId) {
  const data = await api(`/api/professors/${professorId}`);
  updateProfileSummary(data.professor, data.reviews || [], data.ratingDistribution || {});
  state.currentProfessorId = data.professor.id;
  document.title = `${data.professor.name} — Rate Your Professor`;
}

async function renderProfile(professorId, { preserve = false } = {}) {
  state.render = 'profile';
  state.currentProfessorId = professorId;
  markActiveNav();
  const alertHost = !preserve;

  if (!preserve || !document.getElementById('review-form')) {
    appRoot.innerHTML = `<a class="back-link" href="/" data-link>← All professors</a><div id="profile-alert" hidden></div><div class="loading-block"><span class="spinner" aria-hidden="true"></span><p>Loading professor…</p></div>`;
  }
  try {
    const data = await api(`/api/professors/${professorId}`);
    document.title = `${data.professor.name} — Rate Your Professor`;
    appRoot.innerHTML = `<div id="profile-alert-hidden" hidden></div>${profileHtml(data.professor, data.reviews || [], data.ratingDistribution || {})}`;
    wireReviewForm(data.professor.id);
    if (state.account) {
      const authorInput = document.getElementById('review-author');
      if (authorInput) authorInput.value = state.account.displayName;
    }
    if (!alertHost && preserve) {
      const host = document.getElementById('profile-alert-hidden');
      if (host) host.remove();
    }
  } catch (err) {
    appRoot.innerHTML = `<a class="back-link" href="/" data-link>← All professors</a>
      <div class="alert alert-danger" role="alert">
        <div><strong>Could not load this professor. </strong>${esc(err.message)}
        ${err.status === 404 ? 'The profile may have been removed by an administrator.' : ''}</div>
      </div>
      <a class="btn btn-secondary" href="/" data-link>Back to all professors</a>`;
    document.title = 'Professor not found — Rate Your Professor';
  }
}

/* --------------------------------------------------------------- router --- */

function routeFromLocation() {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const match = path.match(/^\/professor\/(\d+)$/);
  if (match) return { name: 'profile', id: Number(match[1]) };
  if (path === '/admin') return { name: 'redirect', to: '/admin.html' };
  return { name: 'home' };
}

function renderRoute() {
  const route = routeFromLocation();
  if (route.name === 'redirect') {
    location.href = route.to;
    return;
  }
  if (route.name === 'profile') {
    renderProfile(route.id);
    return;
  }
  const params = new URLSearchParams(location.search);
  state.query = {
    search: params.get('search') || '',
    department: params.get('department') || '',
    subject: params.get('subject') || '',
    sort: ['rating', 'reviews', 'name', 'newest'].includes(params.get('sort')) ? params.get('sort') : 'rating',
  };
  document.title = 'Rate Your Professor — student reviews and ratings';
  renderHome();
}

function navigate(path) {
  if (path === `${location.pathname}${location.search}`) {
    renderRoute();
    return;
  }
  history.pushState({}, '', path);
  renderRoute();
  window.scrollTo(0, 0);
}

document.addEventListener('click', (event) => {
  const link = event.target.closest('a[data-link]');
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
  const href = link.getAttribute('href');
  if (!href || href.startsWith('http') || href.startsWith('//')) return;
  event.preventDefault();
  navigate(href);
});

window.addEventListener('popstate', renderRoute);

async function boot() {
  renderHeaderAuth();
  try {
    const me = await api('/api/auth/me');
    state.account = me.account || null;
    renderHeaderAuth();
  } catch {
    /* offline or server starting: the route render will surface the error */
  }
  renderRoute();
}

boot();
