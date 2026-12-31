# Rate Your Professor

A complete professor-rating website: responsive public site, real REST API, persistent database,
secure admin dashboard and a separate single-file HTML control app. Built with Node.js + Express
and vanilla HTML/CSS/JS — no build tooling, no paid services, no external API keys.

## Features

- **Public site** (`/`) — directory of all professors, search by name/department/subject, filter by
  department and subject, sort by rating/review count/name, average stars and review counts.
- **Professor profile** (`/professor/<id>`) — details, average rating, rating breakdown, all approved
  reviews and a form to submit a 1–5 star rating plus written review.
- **Student accounts** (optional) — register/sign in; signed-in students get their name attached to reviews.
- **REST API** — `GET /api/professors`, `GET /api/professors/:id`, `POST /api/reviews` plus auth and admin routes.
  Full reference: `public/api-docs.html` (served at `/api-docs.html`).
- **Admin dashboard** (`/admin.html`) — secure cookie login, statistics, add/edit/delete professors,
  moderation queue (approve / hide / delete reviews).
- **Control app** (`/control-app.html`) — standalone single-file HTML app that connects to the API,
  auto-loads professors, shows ratings and review counts, searches and selects professors, submits
  reviews, refreshes data every 5 minutes and shows connection errors clearly. You can open the file
  directly from disk and point it at any deployed server URL.
- **Persistent database** — SQLite file by default; set `DATABASE_URL` to use a free Postgres
  (Neon, Supabase, …) so data survives redeploys on hosts with ephemeral filesystems.

## Project structure

```
server/
  index.js       HTTP entrypoint (listens on 0.0.0.0:$PORT)
  app.js         Express app factory: security headers/CSP, /api router, static files
  api.js         REST routes (professors, reviews, auth, admin)
  store.js       Portable SQL data access (SQLite + Postgres)
  db.js          Database layer: node-sqlite3-wasm (default) or pg via DATABASE_URL
  schema.js      Tables + first-run seed
  seed-data.js   Sample professors and reviews
  auth.js        scrypt password hashing, DB-backed sessions, admin bootstrap
public/
  index.html     Public site shell
  app.mjs        Public site logic (router, search/filters, profile, reviews, accounts)
  admin.html     Admin dashboard shell
  admin.mjs      Admin logic
  control-app.html  Standalone single-file control app (inline CSS + JS)
  api-docs.html  API documentation page
  styles.css     Shared responsive styles (mobile-first, Android + desktop)
  favicon.svg
scripts/build.mjs   Pre-flight check (syntax of all JS + inline control-app script, assets, data dir)
tests/api.test.js   End-to-end tests: API, validation, moderation, auth, admin CRUD, persistence
```

## Installation (local)

Requires Node.js 20 or newer.

```bash
npm install
npm start            # http://localhost:3000
```

- Website: http://localhost:3000
- Admin dashboard: http://localhost:3000/admin.html
- Control app: http://localhost:3000/control-app.html
- API docs: http://localhost:3000/api-docs.html

The first start creates `data/rate-your-professor.db` and seeds sample professors and reviews.
The SQLite database is created automatically — nothing else to install.

### Admin sign-in

The admin account is created on first start. By default its email is
`admin@rateyourprofessor.app` and a random password is generated and printed once in the
server log (`[admin] Generated admin password: ...`). To choose your own credentials, set
`ADMIN_EMAIL` and `ADMIN_PASSWORD` before starting:

```bash
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='choose-a-strong-password' npm start
```

Changing `ADMIN_PASSWORD` later updates the existing admin account on next start.

### Tests

```bash
npm test             # build check + tests/api.test.js (uses a throwaway temp database)
```

## Configuration

All variables are optional. See `.env.example`.

| Variable | Purpose | Default |
| --- | --- | --- |
| `PORT` | HTTP port | `3000` |
| `DATA_DIR` | Directory for the SQLite file | `./data` |
| `DATABASE_URL` | Postgres connection string; when set, Postgres is used instead of SQLite | unset |
| `DATABASE_CA_CERT` / `SUPABASE_DB_CA_CERT` | Trusted CA PEM for strict TLS to Postgres | unset |
| `ADMIN_EMAIL` | Admin login email | `admin@rateyourprofessor.app` |
| `ADMIN_PASSWORD` | Admin login password (random and logged if unset) | generated |
| `SEED_DATA` | `false` to start with an empty database | `true` |

Secrets are only read on the server. No secret is ever sent to the browser.

## API quick reference

```bash
curl http://localhost:3000/api/professors
curl "http://localhost:3000/api/professors?search=okafor&department=Computer%20Science"
curl http://localhost:3000/api/professors/1
curl -X POST http://localhost:3000/api/reviews \
  -H 'Content-Type: application/json' \
  -d '{"professorId":1,"rating":5,"comment":"Clear lectures and fair grading.","course":"CS301","authorName":"Alex"}'
```

Full documentation with response examples: `public/api-docs.html`.

## The control app

`public/control-app.html` is a single self-contained file (no external assets). Options:

1. Open the deployed URL `/control-app.html` — it talks to the same origin's API.
2. Download the file and open it locally — enter the API base URL (e.g. `https://your-app.example`)
   in the Connection panel. Cross-origin API requests are allowed by the server (CORS `*` for `/api`).

It reloads professors automatically every 5 minutes (countdown and last-sync time are shown), has a
manual Refresh button, searches and selects professors, displays average ratings and review counts,
and shows clear error banners when the API is unreachable.

## Deployment

### AppJet hosting

1. Push the repository (AppJet syncs automatically).
2. Deploy from the repository branch; the server listens on `0.0.0.0:$PORT`.
3. **Persistence:** AppJet's Free plan has no persistent disk, so the container filesystem — and
   therefore the SQLite file — is reset on redeploy. For data to survive redeploys, add a free
   Postgres `DATABASE_URL` in **Settings → Environment variables** (Neon and Supabase both have free
   tiers that need no credit card). The app detects `DATABASE_URL` automatically, creates its tables
   and seeds demo data on first connect.
4. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in **Settings → Environment variables**, then open
   `/admin.html` and sign in.

### Any Node host (Render, Railway, Fly, VPS, Docker)

```bash
npm ci --omit=dev
PORT=3000 npm start
```

Point a persistent volume at `DATA_DIR` (e.g. `/data`) to keep the SQLite file across restarts.

### Using free Postgres (Neon / Supabase)

1. Create a free project (no credit card required).
2. Copy the Postgres connection string into `DATABASE_URL`.
3. For Supabase, also copy the CA certificate PEM into `DATABASE_CA_CERT`.
4. Start the app — tables (`professors`, `reviews`, `accounts`, `sessions`) and seed data are created
   automatically.

## Editing guide

- **Styles:** `public/styles.css` (CSS variables at the top control colours, spacing, radii).
- **Public UI:** `public/app.mjs` — rendering functions return HTML strings; state lives at the top.
- **Admin UI:** `public/admin.mjs`.
- **Control app:** `public/control-app.html` — everything is in one file; edit the `CONFIG` block at
  the top of the script for the default API URL and refresh interval (`REFRESH_MS = 5 * 60 * 1000`).
- **Blocked words / moderation:** `BANNED_WORDS` in `server/api.js`.
- **Sample data:** `server/seed-data.js` (only inserted into an empty database).

## Cost

Everything uses free open-source packages and can run on free-tier infrastructure. There are no paid
AI calls, no paid API subscriptions and no credit-card requirement. Nothing in the app activates any
paid service.
