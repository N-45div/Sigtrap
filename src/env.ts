import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export * from './provider.js';

export function loadEnv(path = '.env.local'): void {
  if (globalThis.navigator?.userAgent === 'Cloudflare-Workers') return;
  let source: string | undefined;
  for (const candidate of [path, fileURLToPath(new URL('../.env.local', import.meta.url))]) {
    try {
      source = readFileSync(candidate, 'utf8');
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
  }
  if (!source) return;
  for (const line of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match) continue;
    const name = match[1]!;
    const raw = match[2]!;
    let value = raw;
    if (raw.startsWith('"') || raw.startsWith("'")) {
      const end = raw.indexOf(raw[0]!, 1);
      if (end < 0) continue;
      value = raw.slice(1, end);
    } else {
      value = raw.replace(/\s+#.*$/, '').trim();
    }
    if (process.env[name] === undefined) process.env[name] = value;
  }
}

loadEnv();
