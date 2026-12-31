// Rate Your Professor — HTTP server.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { closeDb, initDb } from './db.js';
import { initSchema } from './schema.js';
import { createApiRouter } from './api.js';
import { ensureAdmin } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  // The standalone control app (single-file HTML) carries its own inline script and
  // may be pointed at another origin's API, so it gets a slightly wider policy.
  const isControlApp = req.path === '/control-app.html';
  res.setHeader(
    'Content-Security-Policy',
    (isControlApp
      ? [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data:",
          "font-src 'self'",
          "connect-src 'self' https: http:",
          "base-uri 'self'",
          "frame-ancestors 'none'",
        ]
      : [
          "default-src 'self'",
          "script-src 'self'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data:",
          "font-src 'self'",
          "connect-src 'self'",
          "base-uri 'self'",
          "form-action 'self'",
          "frame-ancestors 'none'",
        ]
    ).join('; '),
  );
  if (req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
}

export async function createApp() {
  await initDb();
  await initSchema();
  await ensureAdmin();

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeaders);

  app.use('/api', createApiRouter());

  app.use(
    express.static(PUBLIC_DIR, {
      etag: true,
      index: 'index.html',
      maxAge: 0,
      setHeaders(res, filePath) {
        if (/\.(?:html|mjs|js|json)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );

  // Unknown files -> 404; other GET routes are handled client-side by index.html.
  app.use((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return res.status(404).json({ success: false, error: 'Not found.' });
    }
    if (path.extname(req.path)) {
      return res.status(404).type('txt').send('Not found');
    }
    return res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ success: false, error: 'Request body is too large.' });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ success: false, error: 'Request body must be valid JSON.' });
    }
    console.error('[error]', err?.stack || err);
    if (res.headersSent) return res.end();
    return res.status(500).json({ success: false, error: 'Unexpected server error.' });
  });

  return app;
}

async function main() {
  const app = await createApp();
  const server = app.listen(PORT, HOST, () => {
    console.log(`[server] Rate Your Professor listening on http://${HOST}:${PORT}`);
    console.log(`[server] Control app: http://${HOST}:${PORT}/control-app.html`);
    console.log(`[server] Admin dashboard: http://${HOST}:${PORT}/admin.html`);
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 70_000;

  const shutdown = async (signal) => {
    console.log(`[server] ${signal} received, shutting down...`);
    server.close(() => {
      closeDb();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[server] Failed to start:', err?.stack || err);
  process.exit(1);
});
