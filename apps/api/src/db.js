import mongoose from 'mongoose';
import { setTimeout as sleep } from 'node:timers/promises';

mongoose.set('strictQuery', true);

export function getDbState() {
  return mongoose.connection.readyState === 1 ? 'up' : 'down';
}

/** Connect with exponential backoff (max 30s) so the API can boot before Mongo is reachable. */
export async function connectMongo(uri, logger, { signal } = {}) {
  let delay = 1000;
  while (!signal?.aborted) {
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
      logger.info('mongo connected');
      return;
    } catch (err) {
      // Log name + message only: never the URI, which contains credentials.
      logger.error(
        { err: { name: err.name, message: err.message }, retryInMs: delay },
        'mongo connection failed',
      );
      await sleep(delay);
      delay = Math.min(delay * 2, 30_000);
    }
  }
}

export async function disconnectMongo() {
  await mongoose.disconnect();
}
