import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { connectMongo, disconnectMongo, getDbState } from './db.js';
import { createQueues } from './lib/queues.js';
import { redisRateStore } from './lib/rateLimit.js';
import { createLogger } from './logger.js';
import { createApiMetrics, startMetricsServer } from './metrics.js';
import { migrateUserIndexes } from '@faultline/shared/models';

const bootLogger = createLogger({ level: 'info' });

let config;
try {
  config = loadConfig();
} catch (err) {
  bootLogger.fatal(err.message);
  process.exit(1);
}

const logger = createLogger({ level: config.LOG_LEVEL });
const queues = createQueues(config.REDIS_URL, logger);
const metrics = createApiMetrics();
const metricsServer = startMetricsServer(metrics.registry, config.METRICS_PORT, logger);
const app = createApp({
  metrics,
  config,
  logger,
  getDbState,
  queues,
  rateLimitStore: redisRateStore(queues.connection),
});
const abort = new AbortController();

const server = app.listen(config.API_PORT, () => {
  logger.info({ port: config.API_PORT, env: config.NODE_ENV }, 'api listening');
});
connectMongo(config.MONGODB_URI, logger, { signal: abort.signal })
  .then(() => migrateUserIndexes())
  .catch((err) => logger.error({ err: { message: err.message } }, 'user index migration failed'));

async function shutdown(signal) {
  logger.info({ signal }, 'shutting down');
  abort.abort();
  server.close();
  metricsServer.close();
  await queues.close().catch(() => {});
  await disconnectMongo().catch(() => {});
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
