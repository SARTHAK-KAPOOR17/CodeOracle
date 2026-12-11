import { z } from 'zod';

const TIMEOUT_MS = 10_000;

const tokenResponse = z.object({ access_token: z.string().min(1) });
const githubUser = z.object({
  id: z.number().int().positive(),
  login: z.string().min(1),
  avatar_url: z.url().nullable().optional(),
  email: z.string().max(320).nullable().optional(), // display only; GitHub already verified it
});

/**
 * GitHub OAuth (GitHub App user authorization). The user access token is used once to read
 * the profile and is never stored or logged.
 */
export function createGitHubOAuth({ clientId, clientSecret, fetchImpl = fetch }) {
  return {
    authorizeUrl({ redirectUri, state }) {
      const url = new URL('https://github.com/login/oauth/authorize');
      url.searchParams.set('client_id', clientId);
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('state', state);
      url.searchParams.set('allow_signup', 'true');
      return url.toString();
    },

    async exchangeCode({ code, redirectUri }) {
      const res = await fetchImpl('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: redirectUri,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`GitHub token exchange failed with status ${res.status}`);
      // GitHub returns 200 with { error } on bad codes; schema parse rejects that.
      const parsed = tokenResponse.safeParse(await res.json());
      if (!parsed.success) throw new Error('GitHub token exchange returned no access token');
      return parsed.data.access_token;
    },

    async fetchUser(accessToken) {
      const res = await fetchImpl('https://api.github.com/user', {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${accessToken}`,
          'x-github-api-version': '2022-11-28',
          'user-agent': 'faultline',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`GitHub user fetch failed with status ${res.status}`);
      const user = githubUser.parse(await res.json());
      return {
        githubId: user.id,
        login: user.login,
        avatarUrl: user.avatar_url ?? undefined,
        email: user.email ?? undefined,
      };
    },
  };
}
