// Rate Your Professor — HTTP server entrypoint.
import { closeDb } from './db.js';
import { createApp } from './app.js';

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

async function main() {
  const app = await createApp();
  const server = app.listen(PORT, HOST, () => {
    console.log(`[server] Rate Your Professor listening on http://${HOST}:${PORT}`);
    console.log(`[server] Admin dashboard: http://${HOST}:${PORT}/admin.html`);
    console.log(`[server] Control app:     http://${HOST}:${PORT}/control-app.html`);
    console.log(`[server] API docs:        http://${HOST}:${PORT}/api-docs.html`);
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 70_000;

  const shutdown = async (signal) => {
    console.log(`[server] ${signal} received, shutting down...`);
    server.close(async () => {
      await closeDb();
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
