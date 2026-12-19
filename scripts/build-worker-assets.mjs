import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';

const out = new URL('../.worker-assets/', import.meta.url);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const file of ['index.html', 'app.js', 'style.css']) {
  copyFileSync(new URL(`../public/${file}`, import.meta.url), new URL(file, out));
}

const csp =
  "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'; style-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' https://cdn.jsdelivr.net data:; connect-src 'self'; object-src 'none'; base-uri 'none'";

writeFileSync(
  new URL('_headers', out),
  [
    '/*',
    '  Cache-Control: no-store',
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: no-referrer',
    '/',
    `  Content-Security-Policy: ${csp}`,
    '/index.html',
    `  Content-Security-Policy: ${csp}`,
    '',
  ].join('\n'),
);

console.log('Built .worker-assets/ for Cloudflare Workers (OpenUI + Nebius).');
