import { STATUS_CODES } from 'node:http';

/** An error whose message is safe to show to the client. */
export class HttpError extends Error {
  constructor(status, message, { code } = {}) {
    super(message ?? STATUS_CODES[status]);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}
