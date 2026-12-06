export function createRateLimiter({ windowMs = 60_000, maxRequests = 240, now = () => Date.now() } = {}) {
  const buckets = new Map();

  function allow(scopeKey, selfId, limit = maxRequests) {
    const key = `${scopeKey}:${selfId}`;
    const ts = now();
    let entry = buckets.get(key);
    if (!entry || ts >= entry.resetAt) {
      entry = { count: 0, resetAt: ts + windowMs };
      buckets.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > limit) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - ts) / 1000));
      return { allowed: false, retryAfterSec };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  const timer = setInterval(() => {
    const ts = now();
    for (const [key, entry] of buckets.entries()) {
      if (ts >= entry.resetAt) {
        buckets.delete(key);
      }
    }
  }, windowMs);
  timer.unref?.();

  function close() {
    clearInterval(timer);
    buckets.clear();
  }

  return { allow, close };
}
