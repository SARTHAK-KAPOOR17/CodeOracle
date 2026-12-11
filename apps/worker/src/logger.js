import pino from 'pino';

export function createLogger({ level = 'info' } = {}) {
  return pino({
    level,
    base: { service: 'worker' },
    redact: {
      paths: ['*.token', '*.accessToken', '*.access_token', '*.password', '*.secret'],
      censor: '[REDACTED]',
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
