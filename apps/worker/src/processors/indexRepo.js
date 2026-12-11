import { UnrecoverableError } from 'bullmq';
import { Repo, mongoose } from '@faultline/shared/models';

function isPermanentGitHubError(err) {
  return [401, 403, 404].includes(err?.status);
}

/**
 * index-repo job (Day 6): resolve the default branch head (unless a sha is given), skip if it
 * is already indexed, ask the analyzer to chunk + embed it, then record Repo.indexedSha.
 */
export function createIndexRepoProcessor({ githubApp, analyzer }) {
  async function resolveHead(octokit, fullName, repo) {
    const [owner, name] = fullName.split('/');
    let branch = repo.defaultBranch;
    if (!branch) {
      const { data } = await octokit.request('GET /repos/{owner}/{repo}', { owner, repo: name });
      branch = data.default_branch;
    }
    const { data } = await octokit.request('GET /repos/{owner}/{repo}/commits/{ref}', {
      owner,
      repo: name,
      ref: branch,
      headers: { accept: 'application/vnd.github.sha' },
    });
    const sha = typeof data === 'string' ? data.trim() : data?.sha;
    if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error('could not resolve the branch head');
    return { sha, branch };
  }

  return async function process(data, { log }) {
    if (!mongoose.isValidObjectId(data.repoId)) throw new UnrecoverableError('bad repoId');
    const repo = await Repo.findById(data.repoId).lean();
    if (!repo?.active) {
      log.info('repository inactive or gone; not indexing');
      return { skipped: 'inactive' };
    }

    let sha = data.sha;
    let token;
    try {
      if (!sha) {
        const octokit = await githubApp.getInstallationOctokit(data.installationId);
        ({ sha } = await resolveHead(octokit, data.repoFullName, repo));
      }
      ({ token } = await githubApp.createInstallationToken(data.installationId));
    } catch (err) {
      // 409 = empty repository (no commits yet): nothing to index until something is pushed.
      if (err?.status === 409) return { skipped: 'empty repository' };
      const message = `could not prepare indexing (${err.status ?? err.name})`;
      if (isPermanentGitHubError(err)) throw new UnrecoverableError(message);
      throw new Error(message);
    }

    if (repo.indexedSha === sha) {
      log.info({ sha }, 'already indexed at this commit');
      return { skipped: 'up to date', sha };
    }

    let result;
    try {
      result = await analyzer.index({
        repo_id: String(repo._id),
        repo_full_name: data.repoFullName,
        token,
        sha,
      });
    } catch (err) {
      if (err.retryable === false) throw new UnrecoverableError(err.message);
      throw err;
    }

    if (result.status === 'skipped') {
      log.info({ reason: result.reason }, 'indexing skipped by analyzer');
      return { skipped: result.reason ?? 'not configured' };
    }
    await Repo.updateOne(
      { _id: repo._id },
      { $set: { indexedSha: sha, indexedAt: new Date(), indexedChunks: result.chunks } },
    );
    log.info(
      {
        sha,
        chunks: result.chunks,
        files: result.files,
        skippedFiles: result.skipped_files,
        truncated: result.truncated,
        durationMs: result.duration_ms,
      },
      'repository indexed',
    );
    return { indexed: true, sha, chunks: result.chunks };
  };
}
