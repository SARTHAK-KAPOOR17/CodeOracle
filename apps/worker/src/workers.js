import { UnrecoverableError, Worker } from 'bullmq';
import { CONCURRENCY, parseJob } from '@faultline/shared';
import { jobDuration, jobsTotal } from './metrics.js';

/** Count a finished job and how long it ran (processedOn -> finishedOn). */
export function recordJob(queueName, job, status) {
  jobsTotal.inc({ queue: queueName, status });
  if (job?.processedOn && job?.finishedOn && job.finishedOn >= job.processedOn) {
    jobDuration.observe({ queue: queueName }, (job.finishedOn - job.processedOn) / 1000);
  }
}

/**
 * Wrap a processor so job data is validated against the shared zod schema first.
 * Invalid data can never succeed, so it fails immediately without retries (→ failed set = DLQ).
 */
export function withValidation(queueName, processor, logger) {
  return async (job) => {
    let data;
    try {
      data = parseJob(queueName, job.data);
    } catch (err) {
      throw new UnrecoverableError(`invalid job data: ${err.issues?.length ?? 0} issue(s)`);
    }
    const log = logger.child({
      queue: queueName,
      jobId: job.id,
      analysisId: data.analysisId,
      repo: data.repoFullName,
      prNumber: data.prNumber,
    });
    return processor(data, { job, log });
  };
}

/** True when BullMQ will not retry this job again. */
export function isFinalFailure(job, err) {
  if (err instanceof UnrecoverableError || err?.name === 'UnrecoverableError') return true;
  return (job?.attemptsMade ?? 0) >= (job?.opts?.attempts ?? 1);
}

/**
 * Start one BullMQ Worker per registered processor.
 * A processor may be a function or { process, onFinalFailure }.
 */
export function startWorkers({ processors, connection, logger }) {
  return Object.entries(processors).map(([queueName, entry]) => {
    const { process, onFinalFailure, limiter } =
      typeof entry === 'function' ? { process: entry } : entry;
    const worker = new Worker(queueName, withValidation(queueName, process, logger), {
      connection,
      concurrency: CONCURRENCY[queueName] ?? 1,
      ...(limiter && { limiter }), // BullMQ rate limit, shared by every worker process
    });
    worker.on('completed', (job) => recordJob(queueName, job, 'completed'));
    worker.on('failed', async (job, err) => {
      const final = isFinalFailure(job, err);
      recordJob(queueName, job, final ? 'failed_final' : 'failed');
      logger.error(
        {
          queue: queueName,
          jobId: job?.id,
          attempt: job?.attemptsMade,
          final,
          err: { message: err.message },
        },
        'job failed',
      );
      if (final && onFinalFailure) {
        await onFinalFailure(job, err).catch((e) =>
          logger.error({ queue: queueName, err: { message: e.message } }, 'onFinalFailure failed'),
        );
      }
    });
    worker.on('error', (err) => logger.error({ queue: queueName, err }, 'worker error'));
    return worker;
  });
}
