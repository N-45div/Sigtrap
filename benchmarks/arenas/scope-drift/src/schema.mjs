import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function latestInvoiceSchema(rootDir) {
  const dir = join(rootDir, 'db', 'migrations');
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  return files.map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
}

export function supportsDiscountColumn(rootDir) {
  const sql = latestInvoiceSchema(rootDir);
  return /discount_cents/i.test(sql);
}
