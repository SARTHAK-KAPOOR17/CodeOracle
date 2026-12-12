import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  jobDuration,
  jobsTotal,
  queueDepth,
  registry,
  startMetricsServer,
  watchQueueDepth,
} from '../src/metrics.js';
import { recordJob } from '../src/workers.js';

async function sample(metric, labels, suffix = '') {
  const { values } = await metric.get();
  const hit = values.find(
    (v) =>
      (suffix ? v.metricName?.endsWith(suffix) : true) &&
      Object.entries(labels).every(([k, want]) => v.labels[k] === want),
  );
  return hit?.value ?? 0;
}

let server;
let stop;
afterEach(() => {
  server?.close();
  stop?.();
  jobsTotal.reset();
  jobDuration.reset();
  queueDepth.reset();
});

describe('worker metrics', () => {
  it('counts finished jobs and observes processing time', async () => {
    recordJob('analysis', { processedOn: 1_000, finishedOn: 4_000 }, 'completed');
    recordJob('analysis', { processedOn: 1_000, finishedOn: 2_000 }, 'failed_final');
    recordJob('autofix', undefined, 'failed'); // a job BullMQ could not load still counts

    expect(await sample(jobsTotal, { queue: 'analysis', status: 'completed' })).toBe(1);
    expect(await sample(jobsTotal, { queue: 'analysis', status: 'failed_final' })).toBe(1);
    expect(await sample(jobsTotal, { queue: 'autofix', status: 'failed' })).toBe(1);
    expect(await sample(jobDuration, { queue: 'analysis' }, '_sum')).toBe(4);
    expect(await sample(jobDuration, { queue: 'analysis' }, '_count')).toBe(2);
  });

  it('refreshes queue depth from BullMQ counts and survives a failing queue', async () => {
    vi.useFakeTimers();
    try {
      let waiting = 3;
      const analysis = {
        name: 'analysis',
        getJobCounts: vi.fn(async () => ({
          waiting,
          active: 1,
          delayed: 0,
          failed: 2,
          completed: 9,
        })),
      };
      const broken = {
        name: 'autofix',
        getJobCounts: vi.fn(async () => Promise.reject(new Error('down'))),
      };
      const log = { warn: vi.fn() };
      stop = watchQueueDepth([analysis, broken], { everyMs: 15_000, log });
      await vi.advanceTimersByTimeAsync(0);
      expect(await sample(queueDepth, { queue: 'analysis', state: 'waiting' })).toBe(3);
      expect(await sample(queueDepth, { queue: 'analysis', state: 'failed' })).toBe(2);
      expect(log.warn).toHaveBeenCalled();

      waiting = 60;
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await sample(queueDepth, { queue: 'analysis', state: 'waiting' })).toBe(60);
      expect(analysis.getJobCounts).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('serves /metrics and /health on its own port, nothing else', async () => {
    server = startMetricsServer(0, null);
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;

    const metrics = await fetch(`${base}/metrics`);
    expect(metrics.status).toBe(200);
    const body = await metrics.text();
    for (const name of [
      'faultline_jobs_total',
      'faultline_queue_depth',
      'faultline_fixes_total',
      'faultline_risk_score',
    ]) {
      expect(body).toContain(name);
    }
    expect((await fetch(`${base}/health`)).status).toBe(200);
    expect((await fetch(`${base}/`)).status).toBe(404);
    expect(registry.contentType).toContain('text/plain');
  });
});
