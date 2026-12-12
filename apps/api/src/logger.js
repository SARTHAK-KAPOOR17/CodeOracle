import pino from 'pino';

/** Paths that may carry credentials; always redacted from logs. */
export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-internal-token"]',
  'res.headers["set-cookie"]',
  '*.token',
  '*.accessToken',
  '*.access_token',
  '*.password',
  '*.secret',
];

/** Query parameters that carry credentials (OAuth `code`/`state`, tokens); values are hidden. */
const SECRET_QUERY_KEYS = new Set(['code', 'state', 'token', 'access_token', 'client_secret']);

/** `/cb?code=abc&x=1` → `/cb?code=[REDACTED]&x=1`. Leaves URLs without such params unchanged. */
export function redactUrl(url) {
  if (typeof url !== 'string' || !url.includes('?')) return url;
  const [path, query] = url.split('?', 2);
  const params = new URLSearchParams(query);
  let changed = false;
  for (const key of params.keys()) {
    if (SECRET_QUERY_KEYS.has(key.toLowerCase())) {
      params.set(key, '[REDACTED]');
      changed = true;
    }
  }
  return changed ? `${path}?${params.toString().replaceAll('%5BREDACTED%5D', '[REDACTED]')}` : url;
}

/** pino-http `req` serializer: no credentials in the logged URL or query. */
export function serializeRequest(req) {
  req.url = redactUrl(req.url);
  if (req.query && typeof req.query === 'object') {
    req.query = Object.fromEntries(
      Object.entries(req.query).map(([k, v]) => [
        k,
        SECRET_QUERY_KEYS.has(k.toLowerCase()) ? '[REDACTED]' : v,
      ]),
    );
  }
  return req;
}

export function createLogger({ level = 'info', service = 'api' } = {}) {
  return pino({
    level,
    base: { service },
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
