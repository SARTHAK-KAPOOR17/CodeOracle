import { describe, expect, it, vi } from 'vitest';
import { QUEUES } from '@faultline/shared';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { withValidation } from '../src/workers.js';

const logger = createLogger({ level: 'silent' });
const SHA = 'c'.repeat(40);
const OID = 'd'.repeat(24);

describe('withValidation', () => {
  it('passes parsed data to the processor', async () => {
    const processor = vi.fn().mockResolvedValue('ok');
    const data = {
      analysisId: OID,
      installationId: 1,
      repoFullName: 'octo/repo',
      prNumber: 3,
      baseSha: SHA,
      headSha: SHA,
    };
    const result = await withValidation(QUEUES.ANALYSIS, processor, logger)({ id: 'j1', data });
    expect(result).toBe('ok');
    expect(processor).toHaveBeenCalledWith(
      data,
      expect.objectContaining({ log: expect.anything() }),
    );
  });

  it('rejects invalid job data before the processor runs', async () => {
    const processor = vi.fn();
    const run = withValidation(QUEUES.ANALYSIS, processor, logger);
    await expect(run({ id: 'j2', data: { analysisId: 'x' } })).rejects.toThrow();
    expect(processor).not.toHaveBeenCalled();
  });
});

describe('worker loadConfig', () => {
  it('defaults the risk thresholds and rejects warn >= fail', () => {
    const base = {
      INTERNAL_TOKEN: 'x'.repeat(32),
      MONGODB_URI: 'mongodb://m/db',
      GITHUB_APP_ID: '1',
      GITHUB_APP_PRIVATE_KEY_BASE64: 'a2V5',
    };
    expect(loadConfig(base)).toMatchObject({ RISK_WARN_AT: 40, RISK_FAIL_AT: 70 });
    expect(() => loadConfig({ ...base, RISK_WARN_AT: '70', RISK_FAIL_AT: '70' })).toThrow(
      /RISK_WARN_AT: must be lower than RISK_FAIL_AT/,
    );
  });

  it('defaults auto-fix settings and validates the sandbox image', () => {
    const base = {
      INTERNAL_TOKEN: 'x'.repeat(32),
      MONGODB_URI: 'mongodb://m/db',
      GITHUB_APP_ID: '1',
      GITHUB_APP_PRIVATE_KEY_BASE64: 'a2V5',
    };
    expect(loadConfig(base)).toMatchObject({
      AUTOFIX_ENABLED: true,
      SANDBOX_IMAGE: 'node:20-bookworm',
      SANDBOX_TIMEOUT_SEC: 300,
      AUTOFIX_MAX_PER_REPO_PER_DAY: 10,
      AUTOFIX_MAX_PER_INSTALLATION_PER_DAY: 30,
      AUTOFIX_JOBS_PER_MINUTE: 4,
    });
    expect(loadConfig({ ...base, AUTOFIX_ENABLED: 'false' }).AUTOFIX_ENABLED).toBe(false);
    expect(() => loadConfig({ ...base, SANDBOX_IMAGE: 'node; rm -rf /' })).toThrow(/SANDBOX_IMAGE/);
    expect(() => loadConfig({ ...base, AUTOFIX_ENABLED: 'yes' })).toThrow(/AUTOFIX_ENABLED/);
  });

  it('names each missing variable and says how to fix it', () => {
    const load = () =>
      loadConfig({ INTERNAL_TOKEN: 'x'.repeat(32), MONGODB_URI: 'mongodb://m/db' });
    expect(load).toThrow(/GITHUB_APP_ID: required \(set it in \.env\)/);
    expect(load).toThrow(/GITHUB_APP_PRIVATE_KEY_BASE64: required/);
  });

  it('requires a strong INTERNAL_TOKEN', () => {
    expect(() => loadConfig({ INTERNAL_TOKEN: 'change-me' })).toThrow(/INTERNAL_TOKEN/);
    expect(
      loadConfig({
        INTERNAL_TOKEN: 'y'.repeat(32),
        MONGODB_URI: 'mongodb://localhost/x',
        GITHUB_APP_ID: '123',
        GITHUB_APP_PRIVATE_KEY_BASE64: 'a2V5',
      }).REDIS_URL,
    ).toBe('redis://redis:6379');
  });
});
