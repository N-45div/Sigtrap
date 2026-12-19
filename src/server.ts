import './env.js';
import './keepalive.js';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { createSigtrapApp, type AppDeps } from './app.js';

function readJsonOptional(relPath: string): unknown {
  try {
    return JSON.parse(readFileSync(new URL(relPath, import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

export function createNodeApp(deps: AppDeps = {}) {
  const host = new Hono();
  const speedSpike = deps.speedSpike ?? readJsonOptional('../spikes/results/01-speed-race.json');
  const benchmarks = deps.benchmarks ?? readJsonOptional('../benchmarks/results/codex-ab.json');
  const { app } = createSigtrapApp({ ...deps, speedSpike, benchmarks });

  const readPublic = (name: string) =>
    readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');

  host.get('/', (c) => {
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'",
    );
    return c.html(readPublic('index.html'));
  });
  host.get('/app.js', (c) =>
    c.body(readPublic('app.js'), 200, { 'Content-Type': 'text/javascript; charset=utf-8' }),
  );
  host.get('/style.css', (c) =>
    c.body(readPublic('style.css'), 200, { 'Content-Type': 'text/css; charset=utf-8' }),
  );
  host.route('/', app);
  return { app: host };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 3456);
  const hostname = process.env.HOST ?? '127.0.0.1';
  const { app } = createNodeApp();
  serve({ fetch: app.fetch, port, hostname });
  console.log(`sigtrap listening at http://${hostname}:${port}`);
}
