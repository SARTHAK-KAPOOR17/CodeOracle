import { createHmac, timingSafeEqual } from 'node:crypto';

const HEADER_RE = /^sha256=([0-9a-f]{64})$/;

/**
 * Verify GitHub's X-Hub-Signature-256 over the exact raw request body.
 * Constant-time comparison; returns false for any missing/malformed input.
 */
export function verifyWebhookSignature(secret, rawBody, signatureHeader) {
  if (!secret || !Buffer.isBuffer(rawBody) || typeof signatureHeader !== 'string') return false;
  const match = HEADER_RE.exec(signatureHeader);
  if (!match) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const provided = Buffer.from(match[1], 'hex');
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export function signWebhookBody(secret, rawBody) {
  return `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}
