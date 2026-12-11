import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Repo } from '@faultline/shared/models';
import { clearTestMongo, startTestMongo, stopTestMongo } from '@faultline/shared/testing/mongo';
import { createIndexRepoProcessor } from '../src/processors/indexRepo.js';
import { createLogger } from '../src/logger.js';

const log = createLogger({ level: 'silent' });
const TOKEN = 'ghs_installation_token';
const HEAD = 'e'.repeat(40);

beforeAll(startTestMongo, 120_000);
afterAll(stopTestMongo);
beforeEach(clearTestMongo);

function setup({ index, request, createInstallationToken } = {}) {
  const octokit = {
    request:
      request ??
      vi.fn(async (route) => {
        if (route === 'GET /repos/{owner}/{repo}') return { data: { default_branch: 'main' } };
        return { data: HEAD }; // commits/{ref} with the sha media type
      }),
  };
  const githubApp = {
    getInstallationOctokit: vi.fn(async () => octokit),
    createInstallationToken: createInstallationToken ?? vi.fn(async () => ({ token: TOKEN })),
  };
  const analyzer = {
    index:
      index ??
      vi.fn(async () => ({
        status: 'indexed',
        chunks: 42,
        files: 7,
        skipped_files: 1,
        truncated: false,
        duration_ms: 900,
      })),
  };
  return {
    octokit,
    githubApp,
    analyzer,
    process: createIndexRepoProcessor({ githubApp, analyzer }),
  };
}

const job = (repo, extra = {}) => ({
  repoId: String(repo._id),
  installationId: 9,
  repoFullName: 'o/r',
  ...extra,
});

describe('index-repo processor', () => {
  it('indexes the default branch head and records it on the repo', async () => {
    const repo = await Repo.create({ githubRepoId: 1, fullName: 'o/r', installationId: 9 });
    const s = setup();
    const res = await s.process(job(repo), { log });
    expect(res).toEqual({ indexed: true, sha: HEAD, chunks: 42 });
    expect(s.octokit.request).toHaveBeenCalledWith('GET /repos/{owner}/{repo}/commits/{ref}', {
      owner: 'o',
      repo: 'r',
      ref: 'main',
      headers: { accept: 'application/vnd.github.sha' },
    });
    expect(s.analyzer.index).toHaveBeenCalledWith({
      repo_id: String(repo._id),
      repo_full_name: 'o/r',
      token: TOKEN,
      sha: HEAD,
    });
    const fresh = await Repo.findById(repo._id).lean();
    expect(fresh).toMatchObject({ indexedSha: HEAD, indexedChunks: 42 });
    expect(fresh.indexedAt).toBeInstanceOf(Date);
  });

  it('uses the stored default branch and an explicit sha without extra API calls', async () => {
    const repo = await Repo.create({
      githubRepoId: 1,
      fullName: 'o/r',
      installationId: 9,
      defaultBranch: 'develop',
    });
    const s = setup();
    await s.process(job(repo), { log });
    expect(s.octokit.request).toHaveBeenCalledTimes(1);
    expect(s.octokit.request.mock.calls[0][1].ref).toBe('develop');

    const t = setup();
    const sha = 'a'.repeat(40);
    await t.process(job(repo, { sha }), { log });
    expect(t.githubApp.getInstallationOctokit).not.toHaveBeenCalled();
    expect(t.analyzer.index.mock.calls[0][0].sha).toBe(sha);
  });

  it('skips repos already indexed at the head, inactive repos and empty repos', async () => {
    const repo = await Repo.create({
      githubRepoId: 1,
      fullName: 'o/r',
      installationId: 9,
      indexedSha: HEAD,
    });
    const s = setup();
    expect(await s.process(job(repo), { log })).toEqual({ skipped: 'up to date', sha: HEAD });
    expect(s.analyzer.index).not.toHaveBeenCalled();

    await Repo.updateOne({ _id: repo._id }, { $set: { active: false } });
    expect(await s.process(job(repo), { log })).toEqual({ skipped: 'inactive' });

    const empty = await Repo.create({ githubRepoId: 2, fullName: 'o/e', installationId: 9 });
    const conflict = Object.assign(new Error('Git Repository is empty.'), { status: 409 });
    const e = setup({ request: vi.fn(async () => Promise.reject(conflict)) });
    expect(await e.process(job(empty), { log })).toEqual({ skipped: 'empty repository' });
  });

  it('leaves indexedSha unset when the analyzer has RAG disabled', async () => {
    const repo = await Repo.create({ githubRepoId: 1, fullName: 'o/r', installationId: 9 });
    const s = setup({
      index: vi.fn(async () => ({
        status: 'skipped',
        duration_ms: 0,
        reason: 'RAG not configured',
      })),
    });
    expect(await s.process(job(repo), { log })).toEqual({ skipped: 'RAG not configured' });
    expect((await Repo.findById(repo._id).lean()).indexedSha).toBeUndefined();
  });

  it('does not retry permanent failures', async () => {
    const repo = await Repo.create({ githubRepoId: 1, fullName: 'o/r', installationId: 9 });
    const gone = Object.assign(new Error('Not Found'), { status: 404 });
    const s = setup({ createInstallationToken: vi.fn(async () => Promise.reject(gone)) });
    await expect(s.process(job(repo, { sha: HEAD }), { log })).rejects.toMatchObject({
      name: 'UnrecoverableError',
    });

    const bad = Object.assign(new Error('analyzer returned 422'), { retryable: false });
    const t = setup({ index: vi.fn(async () => Promise.reject(bad)) });
    await expect(t.process(job(repo, { sha: HEAD }), { log })).rejects.toMatchObject({
      name: 'UnrecoverableError',
    });
  });
});
