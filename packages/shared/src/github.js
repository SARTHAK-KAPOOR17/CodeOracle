import { App } from '@octokit/app';
import { Octokit } from '@octokit/rest';

const PEM_RE = /-----BEGIN (RSA )?PRIVATE KEY-----[\s\S]+-----END (RSA )?PRIVATE KEY-----/;

/** Decode GITHUB_APP_PRIVATE_KEY_BASE64. Throws without echoing the value. */
export function decodePrivateKey(base64) {
  const pem = Buffer.from(String(base64 ?? ''), 'base64').toString('utf8');
  if (!PEM_RE.test(pem)) {
    throw new Error('GITHUB_APP_PRIVATE_KEY_BASE64 is not a base64-encoded PEM private key');
  }
  return pem;
}

/**
 * GitHub App client. App-level calls use a short-lived app JWT; repo calls use
 * installation tokens (1 h lifetime), which are never persisted.
 */
export function createGitHubApp({ appId, privateKeyBase64, slug, OctokitImpl = Octokit }) {
  const app = new App({
    appId: Number(appId),
    privateKey: decodePrivateKey(privateKeyBase64),
    Octokit: OctokitImpl,
  });

  return {
    installUrl() {
      return `https://github.com/apps/${encodeURIComponent(slug)}/installations/new`;
    },

    /** Octokit authenticated as an installation (auto-refreshes the token). */
    getInstallationOctokit(installationId) {
      return app.getInstallationOctokit(Number(installationId));
    },

    async getInstallation(installationId) {
      const { data } = await app.octokit.request('GET /app/installations/{installation_id}', {
        installation_id: Number(installationId),
      });
      return data;
    },

    /** Uninstall the App from an account (account deletion). 404 = already uninstalled. */
    async deleteInstallation(installationId) {
      try {
        await app.octokit.request('DELETE /app/installations/{installation_id}', {
          installation_id: Number(installationId),
        });
        return 'deleted';
      } catch (err) {
        if (err?.status === 404) return 'not_found';
        throw err;
      }
    },

    async listInstallationRepos(installationId) {
      const octokit = await app.getInstallationOctokit(Number(installationId));
      return octokit.paginate('GET /installation/repositories', { per_page: 100 });
    },

    /** Raw installation token for the analyzer's git clone (Day 3). Never log it. */
    // `scope` narrows the token, e.g. { repositories: ['name'], permissions: { contents: 'read' } }.
    async createInstallationToken(installationId, scope = {}) {
      const { data } = await app.octokit.request(
        'POST /app/installations/{installation_id}/access_tokens',
        { installation_id: Number(installationId), ...scope },
      );
      return { token: data.token, expiresAt: data.expires_at };
    },
  };
}
