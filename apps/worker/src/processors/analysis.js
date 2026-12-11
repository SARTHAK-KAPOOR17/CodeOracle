import { setTimeout as sleep } from 'node:timers/promises';
import { UnrecoverableError } from 'bullmq';
import { Analysis, mongoose } from '@faultline/shared/models';

const MAX_ERROR_LENGTH = 500;

/**
 * Day 2 placeholder: queued → running → completed. Day 3 replaces the sleep with the real
 * analyzer call. Idempotent: an already-completed analysis is left untouched.
 */
export function createAnalysisProcessor({ simulatedMs = 2000 } = {}) {
  async function process(data, { log }) {
    if (!mongoose.isValidObjectId(data.analysisId)) throw new UnrecoverableError('bad analysisId');

    const started = Date.now();
    const analysis = await Analysis.findOneAndUpdate(
      { _id: data.analysisId, status: { $in: ['queued', 'running', 'failed'] } },
      { $set: { status: 'running', startedAt: new Date(started) }, $unset: { error: 1 } },
      { new: true },
    ).lean();
    if (!analysis) {
      const exists = await Analysis.exists({ _id: data.analysisId });
      if (!exists) throw new UnrecoverableError('analysis not found');
      log.info('analysis already completed; skipping');
      return { skipped: true };
    }
    log.info('analysis running');

    await sleep(simulatedMs);

    const completedAt = new Date();
    await Analysis.updateOne(
      { _id: data.analysisId },
      { $set: { status: 'completed', completedAt, durationMs: completedAt - started } },
    );
    log.info({ durationMs: completedAt - started }, 'analysis completed');
    return { status: 'completed' };
  }

  /** After the last retry: record the failure so the dashboard shows it. */
  async function onFinalFailure(job, err) {
    const id = job?.data?.analysisId;
    if (!mongoose.isValidObjectId(id)) return;
    await Analysis.updateOne(
      { _id: id, status: { $ne: 'completed' } },
      {
        $set: {
          status: 'failed',
          error: String(err?.message ?? 'unknown error').slice(0, MAX_ERROR_LENGTH),
          completedAt: new Date(),
        },
      },
    );
  }

  return { process, onFinalFailure };
}
