/** Fixed-window counters, shared by the API (request limits) and the worker (auto-fix budgets). */

// INCR + EXPIRE in one atomic step: the window starts at the first hit.
const HIT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return { count, redis.call('TTL', KEYS[1]) }
`;

/**
 * Reject after `ms`. The connection is shared with BullMQ, which needs
 * maxRetriesPerRequest: null, so while Redis is down a command would wait forever. Callers
 * decide what a failure means (the API limiter fails open, auth counters fail closed).
 */
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('rate limit store timed out')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Fixed-window counters in Redis, shared by every API instance. */
export function redisRateStore(redis, { prefix = 'faultline:ratelimit:', timeoutMs = 1000 } = {}) {
  return {
    async hit(key, windowSec) {
      const [count, ttl] = await withTimeout(
        redis.eval(HIT_SCRIPT, 1, prefix + key, windowSec),
        timeoutMs,
      );
      return { count, resetSec: ttl > 0 ? ttl : windowSec };
    },
    /** Current count without spending a hit. */
    async peek(key) {
      return Number((await withTimeout(redis.get(prefix + key), timeoutMs)) ?? 0);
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
