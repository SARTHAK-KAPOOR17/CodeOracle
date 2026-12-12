import { purgeExpiredData } from '@faultline/shared/privacy';
import { retentionDeleted, retentionDuration, retentionRuns } from './metrics.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** One retention run: delete what is past the retention limits and record metrics. */
export async function runRetention({
  analysisDays,
  inactiveRepoDays,
  log,
  purge = purgeExpiredData,
}) {
  const end = retentionDuration.startTimer();
  try {
    const result = await purge({ analysisDays, inactiveRepoDays });
    retentionDeleted.inc({ kind: 'repo' }, result.repos);
    retentionDeleted.inc({ kind: 'analysis' }, result.analyses);
    retentionRuns.inc({ status: 'success' });
    log.info({ ...result, analysisDays, inactiveRepoDays }, 'retention run done');
    return result;
  } catch (err) {
    retentionRuns.inc({ status: 'failure' });
    log.error({ err: { name: err.name, message: err.message } }, 'retention run failed');
    return null;
  } finally {
    end();
  }
}

/** Run shortly after start, then once a day. Returns a stop function. */
export function scheduleRetention(options, { firstDelayMs = 60_000, everyMs = DAY_MS } = {}) {
  const first = setTimeout(() => runRetention(options), firstDelayMs);
  const timer = setInterval(() => runRetention(options), everyMs);
  first.unref?.();
  timer.unref?.();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
