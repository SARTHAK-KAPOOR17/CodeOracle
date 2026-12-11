import { Redis } from 'ioredis';
import { QUEUES } from '@faultline/shared';
import { mongoose } from '@faultline/shared/models';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createAnalysisProcessor } from './processors/analysis.js';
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

try {
  await mongoose.connect(config.MONGODB_URI, { serverSelectionTimeoutMS: 15_000 });
} catch (err) {
  // Never log the URI (it contains credentials). Exit and let the restart policy retry.
  logger.fatal({ err: { name: err.name, message: err.message } }, 'mongo connection failed');
  process.exit(1);
}

// index-repo (Day 6) and autofix (Day 8) are registered on their days.
const processors = {
  [QUEUES.ANALYSIS]: createAnalysisProcessor({ simulatedMs: config.PLACEHOLDER_ANALYSIS_MS }),
};

await connection.ping();
const workers = startWorkers({ processors, connection, logger });
logger.info({ queues: Object.keys(processors) }, 'worker ready');

async function shutdown(signal) {
  logger.info({ signal }, 'shutting down');
  await Promise.allSettled(workers.map((w) => w.close()));
  await connection.quit().catch(() => {});
  await mongoose.disconnect().catch(() => {});
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
