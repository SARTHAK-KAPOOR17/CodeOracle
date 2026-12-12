/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s): the format every authenticator app supports. */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const PERIOD_SEC = 30;
const DIGITS = 6;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text) {
  const clean = String(text)
    .toUpperCase()
    .replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error('invalid base32');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** 160-bit secret, base32 (what the user may type into the app by hand). */
export const generateTotpSecret = () => base32Encode(randomBytes(20));

export const currentStep = (nowMs = Date.now()) => Math.floor(nowMs / 1000 / PERIOD_SEC);

export function totpAt(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const bin = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(bin % 10 ** DIGITS).padStart(DIGITS, '0');
}

/**
 * The time step a code belongs to (current step ±1 for clock drift), or null. A step at or
 * below `afterStep` is refused: each code works once (replay protection).
 */
export function verifyTotp(secret, code, { nowMs = Date.now(), afterStep = -1, window = 1 } = {}) {
  const given = String(code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(given)) return null;
  const now = currentStep(nowMs);
  let match = null;
  for (let step = now - window; step <= now + window; step += 1) {
    const ok = timingSafeEqual(Buffer.from(totpAt(secret, step)), Buffer.from(given));
    if (ok && step > afterStep && match === null) match = step;
  }
  return match;
}

export function otpauthUrl({ secret, account, issuer = 'Faultline' }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${label}?${params}`;
}

/** One-time recovery codes: shown once, stored as SHA-256 (they are high-entropy). */
export function generateRecoveryCodes(count = 10) {
  return Array.from({ length: count }, () => {
    const raw = base32Encode(randomBytes(7)).slice(0, 10).toLowerCase();
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

export const hashRecoveryCode = (code) =>
  createHash('sha256').update(String(code).toLowerCase().replace(/[\s-]/g, '')).digest('hex');
