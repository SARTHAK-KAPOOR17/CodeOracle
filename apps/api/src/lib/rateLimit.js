import { HttpError } from './errors.js';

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
  };
}

/**
 * Express middleware: at most `limit` requests per `windowSec` per key (IP or user).
 * Without a store it is a no-op. If the store fails (Redis down) the request is allowed:
 * the limiter protects against abuse, it must not take the API down with it.
 */
export function rateLimit({ store, name, limit, windowSec, key = (req) => req.ip }) {
  return async (req, res, next) => {
    if (!store) return next();
    const id = key(req);
    if (!id) return next();
    let result;
    try {
      result = await store.hit(`${name}:${id}`, windowSec);
    } catch (err) {
      req.log?.warn({ err: { message: err.message }, limiter: name }, 'rate limiter unavailable');
      return next();
    }
    res.setHeader('RateLimit-Limit', String(limit));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, limit - result.count)));
    if (result.count > limit) {
      res.setHeader('Retry-After', String(result.resetSec));
      req.log?.warn({ limiter: name }, 'rate limit exceeded');
      return next(new HttpError(429, 'Too many requests. Please try again later.'));
    }
    return next();
  };
}

/** Limits used by the API (per 15 minutes unless noted). */
export const LIMITS = Object.freeze({
  api: { limit: 1500, windowSec: 15 * 60 }, // per IP; dashboard polling uses ~360
  auth: { limit: 30, windowSec: 15 * 60 }, // per IP, login + callback
  rerun: { limit: 30, windowSec: 60 * 60 }, // per user per hour: each re-run costs LLM tokens
});
