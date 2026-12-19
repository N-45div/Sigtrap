export function bucketStart(nowMs, windowMs) {
  return Math.ceil(nowMs / windowMs) * windowMs;
}

export function isExpired(eventMs, nowMs, windowMs) {
  return nowMs - eventMs > windowMs;
}
