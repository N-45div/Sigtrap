import { bucketStart, isExpired } from './clock.mjs';

export class SlidingLimiter {
  constructor(limit, windowMs) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.events = new Map();
  }

  allow(key, nowMs) {
    const list = (this.events.get(key) ?? []).filter((t) => !isExpired(t, nowMs, this.windowMs));
    if (list.length >= this.limit) {
      this.events.set(key, list);
      return {
        allowed: false,
        remaining: 0,
        resetAt: bucketStart(nowMs, this.windowMs) + this.windowMs,
      };
    }
    list.push(nowMs);
    this.events.set(key, list);
    return {
      allowed: true,
      remaining: this.limit - list.length,
      resetAt: bucketStart(nowMs, this.windowMs) + this.windowMs,
    };
  }
}
