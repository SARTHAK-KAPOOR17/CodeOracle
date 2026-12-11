import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { HttpError } from '../src/lib/errors.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

function appThatThrows(err) {
  const app = express();
  app.get('/boom', () => {
    throw err;
  });
  app.use(errorHandler);
  return app;
}

describe('errorHandler', () => {
  it('hides 5xx details', async () => {
    const res = await request(appThatThrows(new Error('db password is hunter2'))).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });

  it('exposes HttpError messages', async () => {
    const res = await request(appThatThrows(new HttpError(403, 'Forbidden repo'))).get('/boom');
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Forbidden repo');
  });

  it('maps ZodError to 400', async () => {
    const zerr = z.object({ a: z.string() }).safeParse({}).error;
    const res = await request(appThatThrows(zerr)).get('/boom');
    expect(res.status).toBe(400);
    expect(res.body.details[0].path).toBe('a');
  });
});
