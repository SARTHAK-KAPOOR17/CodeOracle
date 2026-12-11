import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { JOB_OPTIONS, QUEUES, analysisJobId, parseJob } from '@faultline/shared';

/** BullMQ producers used by the API. The API never processes jobs itself. */
export function createQueues(redisUrl, logger) {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  connection.on('error', (err) => logger.error({ err: { message: err.message } }, 'redis error'));
  const analysis = new Queue(QUEUES.ANALYSIS, { connection });
  return {
    analysis,
    async close() {
      await analysis.close();
      await connection.quit().catch(() => {});
    },
  };
}

/** Validate and enqueue an analysis job; jobId makes re-deliveries a no-op. */
export async function enqueueAnalysis(queue, { repoId, ...data }) {
  const job = parseJob(QUEUES.ANALYSIS, data);
  const jobId = analysisJobId({ repoId, prNumber: job.prNumber, headSha: job.headSha });
  await queue.add(QUEUES.ANALYSIS, job, { ...JOB_OPTIONS[QUEUES.ANALYSIS], jobId });
  return jobId;
}
