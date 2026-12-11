import { Redis } from 'ioredis';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { startWorkers } from './workers.js';

const bootLogger = createLogger();

let config;
try {
  config = loadConfig();
} catch (err) {
  bootLogger.fatal(err.message);
  process.exit(1);
}

const logger = createLogger({ level: config.LOG_LEVEL });
// BullMQ requires maxRetriesPerRequest: null for blocking connections.
const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
connection.on('error', (err) => logger.error({ err: { message: err.message } }, 'redis error'));

// Processors are registered per day: analysis (Day 2), index-repo (Day 6), autofix (Day 8).
const processors = {};

await connection.ping();
const workers = startWorkers({ processors, connection, logger });
logger.info({ queues: Object.keys(processors) }, 'worker ready');

async function shutdown(signal) {
  logger.info({ signal }, 'shutting down');
  await Promise.allSettled(workers.map((w) => w.close()));
  await connection.quit().catch(() => {});
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
