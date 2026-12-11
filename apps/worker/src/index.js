import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { QUEUES, enqueueIndexRepo } from '@faultline/shared';
import { createGitHubApp } from '@faultline/shared/github';
import { mongoose } from '@faultline/shared/models';
import { createAnalyzerClient } from './analyzerClient.js';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createAnalysisProcessor } from './processors/analysis.js';
import { createIndexRepoProcessor } from './processors/indexRepo.js';
import { startWorkers } from './workers.js';

const bootLogger = createLogger();

let config;
let githubApp;
try {
  config = loadConfig();
  githubApp = createGitHubApp({
    appId: config.GITHUB_APP_ID,
    privateKeyBase64: config.GITHUB_APP_PRIVATE_KEY_BASE64,
  });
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

const analyzer = createAnalyzerClient({
  baseUrl: config.ANALYZER_URL,
  internalToken: config.INTERNAL_TOKEN,
  timeoutMs: config.ANALYZER_TIMEOUT_MS,
  indexTimeoutMs: config.ANALYZER_INDEX_TIMEOUT_MS,
});
// Producer for index-repo jobs triggered by analyses of repos without an index.
const indexQueue = new Queue(QUEUES.INDEX_REPO, { connection });

// autofix (Day 8) is registered on its day.
const processors = {
  [QUEUES.ANALYSIS]: createAnalysisProcessor({
    githubApp,
    analyzer,
    appId: config.GITHUB_APP_ID,
    pricing: {
      inputPerMTok: config.LLM_INPUT_USD_PER_MTOK,
      outputPerMTok: config.LLM_OUTPUT_USD_PER_MTOK,
    },
    enqueueIndex: (data) => enqueueIndexRepo(indexQueue, data),
    webUrl: config.WEB_URL,
    riskThresholds: { warnAt: config.RISK_WARN_AT, failAt: config.RISK_FAIL_AT },
  }),
  [QUEUES.INDEX_REPO]: createIndexRepoProcessor({ githubApp, analyzer }),
};

await connection.ping();
const workers = startWorkers({ processors, connection, logger });
logger.info({ queues: Object.keys(processors) }, 'worker ready');

async function shutdown(signal) {
  logger.info({ signal }, 'shutting down');
  await Promise.allSettled([...workers.map((w) => w.close()), indexQueue.close()]);
  await connection.quit().catch(() => {});
  await mongoose.disconnect().catch(() => {});
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
