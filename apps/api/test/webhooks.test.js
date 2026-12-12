import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Analysis, Installation, Repo, User } from '@faultline/shared/models';
import { clearTestMongo, startTestMongo, stopTestMongo } from '@faultline/shared/testing/mongo';
import { signWebhookBody, verifyWebhookSignature } from '../src/lib/webhookSignature.js';
import { buildTestApp } from './helpers.js';

const SECRET = 'whsec_test_0123456789abcdef';
const HEAD = 'a'.repeat(40);
const BASE = 'b'.repeat(40);

function fakeQueues() {
  const jobIds = new Set();
  return {
    jobIds,
    analysis: {
      add: vi.fn(async (_name, _data, opts) => {
        jobIds.add(opts.jobId); // BullMQ ignores adds with an existing jobId
      }),
    },
    indexRepo: { add: vi.fn(async () => {}) },
  };
}

function send(app, event, payload, { secret = SECRET, signature, delivery = 'd-1' } = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  const req = request(app)
    .post('/api/webhooks/github')
    .set('content-type', 'application/json')
    .set('x-github-event', event)
    .set('x-github-delivery', delivery);
  const sig = signature === undefined ? signWebhookBody(secret, body) : signature;
  if (sig !== null) req.set('x-hub-signature-256', sig);
  // Send a string: superagent JSON-serializes Buffers when content-type is application/json.
  return req.send(body.toString('utf8'));
}

const account = { id: 100, login: 'alice', type: 'User' };
const prPayload = (overrides = {}) => ({
  action: 'opened',
  number: 7,
  pull_request: {
    title: 'Add payments',
    html_url: 'https://github.com/alice/api/pull/7',
    user: { login: 'bob' },
    head: { sha: HEAD, ref: 'feature/pay' },
    base: { sha: BASE },
  },
  repository: { id: 1, full_name: 'alice/api', private: true, default_branch: 'main' },
  installation: { id: 55 },
  ...overrides,
});

beforeAll(startTestMongo, 120_000);
afterAll(stopTestMongo);
beforeEach(clearTestMongo);

describe('verifyWebhookSignature', () => {
  const body = Buffer.from('{"a":1}');
  it('accepts a valid signature and rejects tampering', () => {
    expect(verifyWebhookSignature(SECRET, body, signWebhookBody(SECRET, body))).toBe(true);
    expect(
      verifyWebhookSignature(SECRET, Buffer.from('{"a":2}'), signWebhookBody(SECRET, body)),
    ).toBe(false);
    expect(verifyWebhookSignature(SECRET, body, 'sha256=zz')).toBe(false);
    expect(verifyWebhookSignature(SECRET, body, undefined)).toBe(false);
    expect(verifyWebhookSignature('', body, signWebhookBody('', body))).toBe(false);
  });
});

describe('POST /api/webhooks/github', () => {
  let queues;
  let app;

  beforeEach(() => {
    queues = fakeQueues();
    app = buildTestApp({ GITHUB_WEBHOOK_SECRET: SECRET }, { queues });
  });

  describe('HMAC', () => {
    it('accepts a valid signature', async () => {
      const res = await send(app, 'ping', { zen: 'hi' });
      expect(res.status).toBe(202);
    });

    it('rejects an invalid signature with 401 and writes nothing', async () => {
      const res = await send(app, 'pull_request', prPayload(), {
        secret: 'wrong-secret-0123456789',
      });
      expect(res.status).toBe(401);
      expect(await Analysis.countDocuments()).toBe(0);
      expect(queues.analysis.add).not.toHaveBeenCalled();
    });

    it('rejects a missing signature with 401', async () => {
      const res = await send(app, 'pull_request', prPayload(), { signature: null });
      expect(res.status).toBe(401);
      expect(await Repo.countDocuments()).toBe(0);
    });

    it('returns 503 when no webhook secret is configured', async () => {
      const noSecret = buildTestApp({}, { queues });
      expect((await send(noSecret, 'ping', {})).status).toBe(503);
    });

    it('rejects a validly-signed body that is not JSON', async () => {
      const body = Buffer.from('not json');
      const res = await request(app)
        .post('/api/webhooks/github')
        .set('content-type', 'application/json')
        .set('x-github-event', 'ping')
        .set('x-hub-signature-256', signWebhookBody(SECRET, body))
        .send(body.toString('utf8'));
      expect(res.status).toBe(400);
    });
  });

  describe('pull_request', () => {
    it('creates a queued Analysis and enqueues a deduped job', async () => {
      const res = await send(app, 'pull_request', prPayload());
      expect(res.status).toBe(202);
      expect(res.body.enqueued).toBe(true);

      const analysis = await Analysis.findOne().lean();
      expect(analysis).toMatchObject({
        prNumber: 7,
        headSha: HEAD,
        status: 'queued',
        prAuthor: 'bob',
      });
      const repo = await Repo.findOne().lean();
      const [, data, opts] = queues.analysis.add.mock.calls[0];
      expect(opts.jobId).toBe(`${repo._id}-7-${HEAD}`);
      expect(opts.attempts).toBe(3);
      expect(data).toEqual({
        analysisId: String(analysis._id),
        installationId: 55,
        repoFullName: 'alice/api',
        prNumber: 7,
        baseSha: BASE,
        headSha: HEAD,
      });
    });

    it('re-delivered webhook creates only one Analysis (idempotent)', async () => {
      await send(app, 'pull_request', prPayload(), { delivery: 'd-1' });
      await send(app, 'pull_request', prPayload(), { delivery: 'd-1' });
      await Promise.all([
        send(app, 'pull_request', prPayload(), { delivery: 'd-2' }),
        send(app, 'pull_request', prPayload(), { delivery: 'd-3' }),
      ]);
      expect(await Analysis.countDocuments()).toBe(1);
      expect(queues.jobIds.size).toBe(1);
    });

    it('does not re-enqueue an analysis that already started', async () => {
      await send(app, 'pull_request', prPayload());
      await Analysis.updateOne({}, { status: 'completed' });
      const res = await send(app, 'pull_request', prPayload());
      expect(res.body.enqueued).toBe(false);
      expect(queues.analysis.add).toHaveBeenCalledTimes(1);
    });

    it('creates a new Analysis for a new head commit (synchronize)', async () => {
      await send(app, 'pull_request', prPayload());
      const next = prPayload({ action: 'synchronize' });
      next.pull_request.head.sha = 'c'.repeat(40);
      await send(app, 'pull_request', next);
      expect(await Analysis.countDocuments()).toBe(2);
    });

    it('ignores other actions and suspended installations', async () => {
      expect((await send(app, 'pull_request', prPayload({ action: 'closed' }))).body.ignored).toBe(
        true,
      );
      await Installation.create({
        installationId: 55,
        accountId: 100,
        accountLogin: 'alice',
        accountType: 'User',
        suspended: true,
      });
      expect((await send(app, 'pull_request', prPayload())).body.ignored).toBe(true);
      expect(await Analysis.countDocuments()).toBe(0);
    });

    it('rejects a payload with a malformed sha', async () => {
      const bad = prPayload();
      bad.pull_request.head.sha = '../../etc';
      const res = await send(app, 'pull_request', bad);
      expect(res.status).toBe(400);
      expect(await Analysis.countDocuments()).toBe(0);
    });
  });

  describe('installation events', () => {
    it('installation.created records installer, links existing user and syncs repos', async () => {
      const alice = await User.create({ githubId: 100, login: 'alice' });
      await send(app, 'installation', {
        action: 'created',
        installation: { id: 55, account },
        repositories: [{ id: 1, full_name: 'alice/api', private: false }],
        sender: { id: 100 },
      });
      const inst = await Installation.findOne({ installationId: 55 }).lean();
      expect(inst.installerGithubId).toBe(100);
      expect(String(inst.userId)).toBe(String(alice._id));
      expect(await Repo.countDocuments({ installationId: 55, active: true })).toBe(1);

      // New repo without an index -> one index-repo job (default branch head).
      const repo = await Repo.findOne({ githubRepoId: 1 }).lean();
      expect(queues.indexRepo.add).toHaveBeenCalledTimes(1);
      const [name, data, opts] = queues.indexRepo.add.mock.calls[0];
      expect(name).toBe('index-repo');
      expect(data).toEqual({
        repoId: String(repo._id),
        installationId: 55,
        repoFullName: 'alice/api',
      });
      expect(opts.jobId).toBe(`${repo._id}-latest`);
    });

    it('does not re-index repos that already have an index', async () => {
      await Repo.create({
        githubRepoId: 1,
        fullName: 'alice/api',
        installationId: 55,
        indexedSha: 'f'.repeat(40),
      });
      await send(app, 'installation_repositories', {
        action: 'added',
        installation: { id: 55, account },
        repositories_added: [
          { id: 1, full_name: 'alice/api', private: false },
          { id: 4, full_name: 'alice/fresh', private: false },
        ],
        sender: { id: 100 },
      });
      const calls = queues.indexRepo.add.mock.calls.map(([, d]) => d.repoFullName);
      expect(calls).toEqual(['alice/fresh']);
    });

    it('still handles the event when indexing cannot be enqueued', async () => {
      queues.indexRepo.add.mockRejectedValueOnce(new Error('redis down'));
      const res = await send(app, 'installation_repositories', {
        action: 'added',
        installation: { id: 55, account },
        repositories_added: [{ id: 5, full_name: 'alice/x', private: false }],
        sender: { id: 100 },
      });
      expect(res.status).toBe(202);
      expect(await Repo.countDocuments({ githubRepoId: 5, active: true })).toBe(1);
    });

    it('suspend, repositories removed and deleted update state', async () => {
      await send(app, 'installation', {
        action: 'created',
        installation: { id: 55, account },
        repositories: [
          { id: 1, full_name: 'alice/api', private: false },
          { id: 2, full_name: 'alice/web', private: false },
        ],
        sender: { id: 100 },
      });
      await send(app, 'installation', {
        action: 'suspend',
        installation: { id: 55, account },
        sender: { id: 100 },
      });
      expect((await Installation.findOne({ installationId: 55 })).suspended).toBe(true);

      await send(app, 'installation_repositories', {
        action: 'removed',
        installation: { id: 55, account },
        repositories_removed: [{ id: 2 }],
        sender: { id: 100 },
      });
      expect((await Repo.findOne({ githubRepoId: 2 })).active).toBe(false);

      await send(app, 'installation', {
        action: 'deleted',
        installation: { id: 55, account },
        sender: { id: 100 },
      });
      expect(await Installation.countDocuments()).toBe(0);
      expect(await Repo.countDocuments({ active: true })).toBe(0);
    });

    it('installation_repositories.added upserts repos', async () => {
      await send(app, 'installation_repositories', {
        action: 'added',
        installation: { id: 55, account },
        repositories_added: [{ id: 3, full_name: 'alice/new', private: true }],
        sender: { id: 100 },
      });
      expect(await Repo.findOne({ githubRepoId: 3 }).lean()).toMatchObject({
        fullName: 'alice/new',
        isPrivate: true,
      });
    });
  });

  it('acknowledges unknown events without processing', async () => {
    const res = await send(app, 'star', { action: 'created' });
    expect(res.status).toBe(202);
    expect(res.body.ignored).toBe(true);
  });
});
