export type Provider = 'nebius';

function env(name: string): string | undefined {
  return typeof process === 'undefined' ? undefined : process.env[name];
}

export function nebiusKey(): string {
  const key = env('NEBIUS_API_KEY')?.trim();
  if (!key) throw new Error('NEBIUS_API_KEY is missing');
  return key;
}

export function hasNebiusKey(): boolean {
  return Boolean(env('NEBIUS_API_KEY')?.trim());
}

export function nebiusBaseUrl(): string {
  const raw = env('NEBIUS_BASE_URL') || 'https://api.tokenfactory.nebius.com/v1';
  return raw.replace(/\/+$/, '');
}

export function defaultModel(): string {
  return env('NEBIUS_MODEL') || 'deepseek-ai/DeepSeek-V4.1-Flash-1017-fast';
}

export function defaultProvider(): Provider {
  return 'nebius';
}

export function redact(value: string): string {
  const secret = env('NEBIUS_API_KEY');
  if (secret) value = value.split(secret).join('[REDACTED]');
  return value
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [REDACTED]')
    .replace(
      /(\b\w*(?:API_KEY|TOKEN|SECRET|PASSWORD)\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s"']+)/gi,
      '$1[REDACTED]',
    );
}
