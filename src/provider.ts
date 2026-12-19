export type Provider = 'nexus' | 'serverless';

function env(name: string): string | undefined {
  return typeof process === 'undefined' ? undefined : process.env[name];
}

export function nexusKey(): string {
  const key = env('FIREWORKS_API_KEY');
  if (!key) throw new Error('FIREWORKS_API_KEY is missing');
  return key;
}

export function serverlessKey(): string | null {
  return env('FIREWORKS_SERVERLESS_API_KEY') || null;
}

export function defaultProvider(): Provider {
  const configured = env('SIGTRAP_PROVIDER');
  if (configured === 'serverless' || configured === 'nexus') return configured;
  return serverlessKey() ? 'serverless' : 'nexus';
}

export function serverlessModel(): string {
  return env('SIGTRAP_SERVERLESS_MODEL') || 'accounts/fireworks/models/deepseek-v4p1-flash-1214';
}

export function redact(value: string): string {
  for (const secret of [env('FIREWORKS_API_KEY'), serverlessKey()]) {
    if (secret) value = value.split(secret).join('[REDACTED]');
  }
  return value.replace(/Bearer\s+[^\s"']+/gi, 'Bearer [REDACTED]')
    .replace(/(\b\w*(?:API_KEY|TOKEN|SECRET|PASSWORD)\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s"']+)/gi, '$1[REDACTED]');
}
