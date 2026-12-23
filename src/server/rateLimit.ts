/**
 * Sliding window: at most `max` hits per key in any `windowMs`.
 * shortcut: counts live in this process, so with a second instance they must move to Redis.
 */
export function createRateLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string | number, number[]>();

  /** Records a hit and returns 0, or returns how many ms to wait if the key is over the limit. */
  return function hit(key: string | number): number {
    const t = now();
    if (hits.size > 1000) for (const [k, times] of hits) if (times.at(-1)! <= t - windowMs) hits.delete(k);
    const recent = (hits.get(key) ?? []).filter((at) => at > t - windowMs);
    if (recent.length >= max) return recent[0] + windowMs - t;
    recent.push(t);
    hits.set(key, recent);
    return 0;
  };
}
