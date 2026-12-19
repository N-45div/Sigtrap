export function getMode(env = process.env) {
  return env.API_MODE || 'development';
}

export function isSandbox(env = process.env) {
  return getMode(env) === 'sandbox';
}
