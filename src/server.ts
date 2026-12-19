import './env.js';
import './keepalive.js';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { createSigtrapApp, type AppDeps } from './app.js';

const CSP =
  "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'; style-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' https://cdn.jsdelivr.net data:; connect-src 'self'; object-src 'none'; base-uri 'none'";

export function createNodeApp(deps: AppDeps = {}) {
  const host = new Hono();
  const { app } = createSigtrapApp(deps);

  const readPublic = (name: string) =>
    readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');

  host.get('/', (c) => {
    c.header('Content-Security-Policy', CSP);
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
  console.log(`sigtrap (OpenUI + Nebius) listening at http://${hostname}:${port}`);
}
