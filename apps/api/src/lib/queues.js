import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { JOB_OPTIONS, QUEUES, analysisJobId, parseJob } from '@faultline/shared';

/** BullMQ producers used by the API. The API never processes jobs itself. */
export function createQueues(redisUrl, logger) {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  connection.on('error', (err) => logger.error({ err: { message: err.message } }, 'redis error'));
  const analysis = new Queue(QUEUES.ANALYSIS, { connection });
  const indexRepo = new Queue(QUEUES.INDEX_REPO, { connection });
  return {
    connection, // shared with the rate limiter
    analysis,
    indexRepo,
    async close() {
      await Promise.allSettled([analysis.close(), indexRepo.close()]);
      await connection.quit().catch(() => {});
    },
  };
}

/**
 * Validate and enqueue an analysis job; jobId makes re-deliveries a no-op.
 * `attempt` (manual re-runs) gives each re-run its own job id so BullMQ does not dedupe it away.
 */
export async function enqueueAnalysis(queue, { repoId, ...data }, { attempt } = {}) {
  const job = parseJob(QUEUES.ANALYSIS, data);
  const baseId = analysisJobId({ repoId, prNumber: job.prNumber, headSha: job.headSha });
  const jobId = attempt ? `${baseId}-rerun-${attempt}` : baseId;
  await queue.add(QUEUES.ANALYSIS, job, { ...JOB_OPTIONS[QUEUES.ANALYSIS], jobId });
  return jobId;
}
