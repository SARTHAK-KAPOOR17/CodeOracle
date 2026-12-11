import { Worker } from 'bullmq';
import { CONCURRENCY, parseJob } from '@faultline/shared';

/**
 * Wrap a processor so job data is validated against the shared zod schema first.
 * Invalid data fails the job immediately (it lands in the failed set = DLQ).
 */
export function withValidation(queueName, processor, logger) {
  return async (job) => {
    const data = parseJob(queueName, job.data);
    const log = logger.child({ queue: queueName, jobId: job.id, analysisId: data.analysisId });
    return processor(data, { job, log });
  };
}

/** Start one BullMQ Worker per registered processor. */
export function startWorkers({ processors, connection, logger }) {
  return Object.entries(processors).map(([queueName, processor]) => {
    const worker = new Worker(queueName, withValidation(queueName, processor, logger), {
      connection,
      concurrency: CONCURRENCY[queueName] ?? 1,
    });
    worker.on('failed', (job, err) => {
      logger.error(
        {
          queue: queueName,
          jobId: job?.id,
          attempt: job?.attemptsMade,
          err: { message: err.message },
        },
        'job failed',
      );
    });
    worker.on('error', (err) => logger.error({ queue: queueName, err }, 'worker error'));
    return worker;
  });
}
