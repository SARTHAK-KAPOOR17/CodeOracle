import { HttpError } from './errors.js';

export { memoryRateStore, redisRateStore } from '@faultline/shared/rateLimit';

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
  login: { limit: 30, windowSec: 15 * 60 }, // per IP: password sign-in + sign-up requests
  // Failed attempts (fail closed, see routes/auth.js): per email and per user.
  loginFailures: { limit: 10, windowSec: 15 * 60 },
  twoFactorFailures: { limit: 5, windowSec: 15 * 60 },
  // per IP: requests with a bad webhook signature (GitHub's own deliveries are never counted)
  webhookInvalid: { limit: 30, windowSec: 15 * 60 },
});
