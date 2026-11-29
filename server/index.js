// CivicLadder Express server: serves the API and the built frontend on one port.

import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import db, { initDb } from './db.js';
import { runEscalations } from './escalation.js';
import apiRouter from './routes/api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = parseInt(process.env.PORT || '3000', 10);
const DB_PATH = process.env.DB_PATH || './data/civicladder.db';

async function main() {
  await initDb(DB_PATH);

  const app = express();
  app.use(express.json({ limit: '100kb' }));

  // Simple per-IP rate limit on the API to keep the demo honest.
  const hits = new Map();
  app.use('/api', (req, res, next) => {
    const key = req.ip || 'anon';
    const now = Date.now();
    const windowStart = now - 60_000;
    const arr = (hits.get(key) || []).filter((t) => t > windowStart);
    arr.push(now);
    hits.set(key, arr);
    if (arr.length > 120) return res.status(429).json({ error: 'TOO_MANY_REQUESTS' });
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'civicladder', time: new Date().toISOString() });
  });

  app.use('/api', apiRouter);

  // 404 for unknown API paths, JSON not HTML.
  app.use('/api', (_req, res) => res.status(404).json({ error: 'NOT_FOUND' }));

  // Frontend: in dev, mount Vite middleware inside Express so ONE port serves
  // everything (this is what the Bolt preview expects). In production, serve
  // the built dist/ with an SPA fallback.
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, '../dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => res.sendFile(path.join(distDir, 'index.html')));
    }
  }

  // Central error handler: JSON, never a crash.
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    console.error('[civicladder] error:', err.message);
    res.status(500).json({ error: 'INTERNAL_ERROR' });
  });

  app.listen(PORT, () => {
    console.log(`[civicladder] listening on http://localhost:${PORT}`);
  });

  // Escalation tick every 30 seconds.
  const tick = () => {
    try {
      runEscalations(Date.now() + db.getClockOffset());
    } catch (e) {
      console.error('[civicladder] escalation tick failed:', e.message);
    }
  };
  setInterval(tick, 30_000);
  tick();
}

main().catch((e) => {
  console.error('[civicladder] fatal startup error:', e);
  process.exit(1);
});
