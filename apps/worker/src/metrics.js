import { createServer } from 'node:http';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

/** Worker metrics (ARCHITECTURE §9), served on METRICS_PORT. */
export const registry = new Registry();
collectDefaultMetrics({ register: registry });

export const riskScore = new Histogram({
  name: 'faultline_risk_score',
  help: 'Bug Risk Score (0-100) of analyzed PRs',
  buckets: [10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
  registers: [registry],
});

export const fixesTotal = new Counter({
  name: 'faultline_fixes_total',
  help: 'Auto-fix attempts by result (verified, failed, skipped)',
  labelNames: ['result'],
  registers: [registry],
});

export const jobsTotal = new Counter({
  name: 'faultline_jobs_total',
  help: 'Finished jobs by queue and status (completed, failed, failed_final)',
  labelNames: ['queue', 'status'],
  registers: [registry],
});

export const jobDuration = new Histogram({
  name: 'faultline_job_duration_seconds',
  help: 'Job processing time',
  labelNames: ['queue'],
  buckets: [1, 5, 15, 30, 60, 120, 300, 600, 1200],
  registers: [registry],
});

export const queueDepth = new Gauge({
  name: 'faultline_queue_depth',
  help: 'Jobs per queue and state, refreshed every 15 s',
  labelNames: ['queue', 'state'],
  registers: [registry],
});

export const llmCostUsd = new Counter({
  name: 'faultline_llm_cost_usd_total',
  help: 'Estimated LLM cost of analyses (needs LLM_*_USD_PER_MTOK)',
  registers: [registry],
});

export const retentionDeleted = new Counter({
  name: 'faultline_retention_deleted_total',
  help: 'Records deleted by the retention job, by kind (repo, analysis)',
  labelNames: ['kind'],
  registers: [registry],
});

export const retentionRuns = new Counter({
  name: 'faultline_retention_runs_total',
  help: 'Retention job runs by status (success, failure)',
  labelNames: ['status'],
  registers: [registry],
});

export const retentionDuration = new Histogram({
  name: 'faultline_retention_duration_seconds',
  help: 'Duration of one retention job run',
  buckets: [0.1, 0.5, 1, 5, 15, 60, 300],
  registers: [registry],
});

export const QUEUE_STATES = ['waiting', 'active', 'delayed', 'failed', 'completed'];

/** Refresh queue_depth from BullMQ counts every `everyMs`. Returns a stop function. */
export function watchQueueDepth(queues, { everyMs = 15_000, log } = {}) {
  const refresh = async () => {
    for (const queue of queues) {
      try {
        const counts = await queue.getJobCounts(...QUEUE_STATES);
        for (const state of QUEUE_STATES) {
          queueDepth.set({ queue: queue.name, state }, counts[state] ?? 0);
        }
      } catch (err) {
        log?.warn({ queue: queue.name, err: { message: err.message } }, 'queue depth unavailable');
      }
    }
  };
  refresh();
  const timer = setInterval(refresh, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

/** GET /metrics and GET /health (container healthcheck) on an internal port. */
export function startMetricsServer(port, log) {
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
      return;
    }
    if (req.method !== 'GET' || req.url !== '/metrics') {
      res.writeHead(404).end();
      return;
    }
    try {
      res.writeHead(200, { 'content-type': registry.contentType }).end(await registry.metrics());
    } catch (err) {
      log?.error({ err: { message: err.message } }, 'metrics failed');
      res.writeHead(500).end();
    }
  });
  server.listen(port, () => log?.info({ port }, 'metrics listening'));
  return server;
}
