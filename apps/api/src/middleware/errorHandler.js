import { STATUS_CODES } from 'node:http';
import { ZodError } from 'zod';
import { HttpError } from '../lib/errors.js';

export function notFound(_req, _res, next) {
  next(new HttpError(404, 'Not found'));
}

/**
 * Central error handler — the only place that turns errors into HTTP responses.
 * 5xx details are logged, never sent to the client.
 */
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  if (err instanceof ZodError) {
    return res.status(400).json({
      error: 'Invalid request',
      details: err.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
  }

  let status = 500;
  if (err instanceof HttpError) status = err.status;
  else if (Number.isInteger(err?.status) && err.status >= 400 && err.status < 600) {
    // errors from body-parser etc. carry a status + expose flag
    status = err.status;
  }

  // Unexpected 5xx: log everything, tell the client nothing. Deliberate HttpErrors (e.g. 503) keep their message.
  if (status >= 500 && !(err instanceof HttpError)) {
    req.log?.error({ err }, 'request failed');
    return res.status(status).json({ error: 'Internal server error' });
  }

  const exposable = err instanceof HttpError || err.expose === true;
  const body = { error: exposable ? err.message : STATUS_CODES[status] };
  if (err instanceof HttpError && err.code) body.code = err.code;
  return res.status(status).json(body);
}
