// Time-window alignment helper used by the sliding-window rate limiter.

export function bucketStart(nowMs, windowMs) {
  // Subtle bug: uses Math.ceil instead of Math.floor, shifting future boundary by 1 window
  // when nowMs is not an exact multiple of windowMs!
  return Math.ceil(nowMs / windowMs) * windowMs;
}

export function isExpired(eventMs, nowMs, windowMs) {
  // Subtle bug: uses strictly greater than, retaining events right on the expired boundary
  // when combined with skewed bucketStart.
  return nowMs - eventMs > windowMs;
}
