import { Queue } from 'bullmq';
import Docker from 'dockerode';
import { Redis } from 'ioredis';
import { QUEUES, enqueueAutofix, enqueueIndexRepo } from '@faultline/shared';
import { redisRateStore } from '@faultline/shared/rateLimit';
import { createGitHubApp } from '@faultline/shared/github';
import { mongoose } from '@faultline/shared/models';
import { createAnalyzerClient } from './analyzerClient.js';
import { createAutofixBudget } from './autofixBudget.js';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createAnalysisProcessor } from './processors/analysis.js';
import { createAutofixProcessor } from './processors/autofix.js';
import { createIndexRepoProcessor } from './processors/indexRepo.js';
import { createSandboxRunner } from './sandbox/runner.js';
import { startMetricsServer, watchQueueDepth } from './metrics.js';
import { scheduleRetention } from './retention.js';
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
  fixTimeoutMs: config.ANALYZER_FIX_TIMEOUT_MS,
});
// Producer for index-repo jobs triggered by analyses of repos without an index.
const indexQueue = new Queue(QUEUES.INDEX_REPO, { connection });
const autofixQueue = config.AUTOFIX_ENABLED ? new Queue(QUEUES.AUTOFIX, { connection }) : null;
const riskThresholds = { warnAt: config.RISK_WARN_AT, failAt: config.RISK_FAIL_AT };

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
    enqueueAutofix: autofixQueue && ((data) => enqueueAutofix(autofixQueue, data)),
    webUrl: config.WEB_URL,
    riskThresholds,
  }),
  [QUEUES.INDEX_REPO]: createIndexRepoProcessor({ githubApp, analyzer }),
};
if (config.AUTOFIX_ENABLED) {
  // dockerode reads DOCKER_HOST (the socket proxy); without it, the local socket.
  const docker = new Docker();
  processors[QUEUES.AUTOFIX] = {
    ...createAutofixProcessor({
      githubApp,
      analyzer,
      appId: config.GITHUB_APP_ID,
      webUrl: config.WEB_URL,
      riskThresholds,
      sandbox: createSandboxRunner({
        docker,
        image: config.SANDBOX_IMAGE,
        testTimeoutSec: config.SANDBOX_TIMEOUT_SEC,
        installTimeoutSec: config.SANDBOX_INSTALL_TIMEOUT_SEC,
        log: logger,
      }),
      budget: createAutofixBudget({
        store: redisRateStore(connection),
        perRepoPerDay: config.AUTOFIX_MAX_PER_REPO_PER_DAY,
        perInstallationPerDay: config.AUTOFIX_MAX_PER_INSTALLATION_PER_DAY,
      }),
    }),
    limiter: { max: config.AUTOFIX_JOBS_PER_MINUTE, duration: 60_000 },
  };
}

await connection.ping();
const workers = startWorkers({ processors, connection, logger });
const metricsServer = startMetricsServer(config.METRICS_PORT, logger);
// Depth of every queue, including ones this process only produces to.
const watched = Object.keys(processors).map((name) => new Queue(name, { connection }));
const stopWatching = watchQueueDepth(watched, { log: logger });
const stopRetention = scheduleRetention({
  analysisDays: config.RETENTION_ANALYSIS_DAYS,
  inactiveRepoDays: config.RETENTION_INACTIVE_REPO_DAYS,
  log: logger,
});
logger.info({ queues: Object.keys(processors) }, 'worker ready');

async function shutdown(signal) {
  logger.info({ signal }, 'shutting down');
  stopWatching();
  stopRetention();
  metricsServer.close();
  await Promise.allSettled([
    ...workers.map((w) => w.close()),
    ...watched.map((q) => q.close()),
    indexQueue.close(),
    autofixQueue?.close(),
  ]);
  await connection.quit().catch(() => {});
  await mongoose.disconnect().catch(() => {});
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
