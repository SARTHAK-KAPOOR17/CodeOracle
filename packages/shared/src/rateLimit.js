/** Fixed-window counters, shared by the API (request limits) and the worker (auto-fix budgets). */

// INCR + EXPIRE in one atomic step: the window starts at the first hit.
const HIT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return { count, redis.call('TTL', KEYS[1]) }
`;

/** Fixed-window counters in Redis, shared by every API instance. */
export function redisRateStore(redis, prefix = 'faultline:ratelimit:') {
  return {
    async hit(key, windowSec) {
      const [count, ttl] = await redis.eval(HIT_SCRIPT, 1, prefix + key, windowSec);
      return { count, resetSec: ttl > 0 ? ttl : windowSec };
    },
    /** Current count without spending a hit. */
    async peek(key) {
      return Number((await redis.get(prefix + key)) ?? 0);
    },
  };
}

/** In-process store for tests and single-instance development. */
export function memoryRateStore(now = () => Date.now()) {
  const windows = new Map();
  return {
    async hit(key, windowSec) {
      const t = now();
      let w = windows.get(key);
      if (!w || w.resetAt <= t) {
        w = { count: 0, resetAt: t + windowSec * 1000 };
        windows.set(key, w);
      }
      w.count += 1;
      return { count: w.count, resetSec: Math.ceil((w.resetAt - t) / 1000) };
    },
    async peek(key) {
      const w = windows.get(key);
      return w && w.resetAt > now() ? w.count : 0;
    },
  };
}
