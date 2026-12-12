import express, { Router } from 'express';
import { HttpError } from '../lib/errors.js';
import { LIMITS } from '../lib/rateLimit.js';
import { verifyWebhookSignature } from '../lib/webhookSignature.js';
import { WEBHOOK_HANDLERS } from '../services/webhookHandlers.js';

const EVENT_RE = /^[a-z_]{1,64}$/;
const DELIVERY_RE = /^[\w-]{1,64}$/;

/**
 * POST /api/webhooks/github. Must be mounted before express.json(): the HMAC is computed
 * over the raw bytes, and the body is parsed only after the signature checks out.
 */
export function webhooksRouter({
  config,
  queues,
  handlers = WEBHOOK_HANDLERS,
  rateLimitStore,
  metrics,
}) {
  const router = Router();
  const count = (event, status) => metrics?.webhooks.inc({ event, status });
  const { limit, windowSec } = LIMITS.webhookInvalid;

  // Webhooks are exempt from the API limits (GitHub sends bursts), but a client that keeps
  // sending bad signatures is blocked: it is probing the secret. Fails open if Redis is down.
  async function blocked(req) {
    if (!rateLimitStore) return false;
    try {
      return (await rateLimitStore.peek(`webhook-invalid:${req.ip}`)) >= limit;
    } catch {
      return false;
    }
  }
  async function countInvalid(req) {
    await rateLimitStore?.hit(`webhook-invalid:${req.ip}`, windowSec).catch(() => {});
  }

  router.post(
    '/webhooks/github',
    express.raw({ type: () => true, limit: '25mb' }),
    async (req, res) => {
      const secret = config.GITHUB_WEBHOOK_SECRET;
      if (!secret) throw new HttpError(503, 'Webhooks are not configured');

      if (await blocked(req)) {
        count('unknown', 'rate_limited');
        req.log.warn('webhook rejected: too many invalid signatures');
        res.setHeader('Retry-After', String(windowSec));
        throw new HttpError(429, 'Too many requests. Please try again later.');
      }
      if (!verifyWebhookSignature(secret, req.body, req.headers['x-hub-signature-256'])) {
        await countInvalid(req);
        count('unknown', 'invalid_signature');
        req.log.warn('webhook rejected: invalid signature');
        throw new HttpError(401, 'Invalid signature');
      }

      const event = String(req.headers['x-github-event'] ?? '');
      const rawDelivery = String(req.headers['x-github-delivery'] ?? '');
      const deliveryId = DELIVERY_RE.test(rawDelivery) ? rawDelivery : undefined;
      if (!EVENT_RE.test(event)) throw new HttpError(400, 'Missing event header');

      let payload;
      try {
        payload = JSON.parse(req.body.toString('utf8'));
      } catch {
        throw new HttpError(400, 'Invalid JSON');
      }

      const log = req.log.child({ deliveryId, event, action: payload?.action });
      const handler = handlers[event];
      if (!handler) {
        count(event, 'ignored');
        log.debug('webhook event ignored');
        return res.status(202).json({ received: true, ignored: true });
      }

      // Handler errors become 500s so GitHub marks the delivery failed and it can be redelivered.
      let result;
      try {
        result = await handler(payload, { queues, log });
      } catch (err) {
        count(event, 'error');
        throw err;
      }
      count(event, result?.ignored ? 'ignored' : 'processed');
      log.info({ result }, 'webhook processed');
      return res.status(202).json({ received: true, ...result });
    },
  );

  return router;
}
