import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import App from './App.jsx';

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

beforeAll(() => {
  // Recharts' ResponsiveContainer needs ResizeObserver, which jsdom lacks.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

/** meResponse answers /api/me; routes maps "METHOD path" or path to responses. */
function renderAt(path, meResponse, routes = {}) {
  const fetchMock = vi.fn(async (url, init = {}) => {
    const { pathname, search } = new URL(url);
    if (pathname === '/api/me') return meResponse;
    const method = init.method ?? 'GET';
    return (
      routes[`${method} ${pathname}`] ??
      routes[pathname + search] ??
      routes[pathname] ??
      json({ error: 'Not found' }, 404)
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return fetchMock;
}

const unauthorized = json({ error: 'Not authenticated' }, 401);
const profile = {
  id: '1',
  login: 'octocat',
  avatarUrl: 'https://a/b',
  email: null,
  hasGitHub: true,
  hasPassword: false,
};
const me = json({
  ...profile,
  twoFactor: { enabled: true, verified: true, recoveryCodesLeft: 10 },
});
const halfSignedIn = (enabled) => json({ ...profile, twoFactor: { enabled, verified: false } });

const analysis = (over = {}) => ({
  id: 'a1',
  repoId: 'r1',
  prNumber: 7,
  prTitle: 'Add payments',
  prAuthor: 'bob',
  prUrl: 'https://github.com/octocat/api/pull/7',
  headSha: 'a'.repeat(40),
  status: 'completed',
  riskScore: 72,
  riskBreakdown: { hotspot: 21, churn: 8, testGap: 20, staticSeverity: 12, size: 10.5 },
  riskReasons: ['`src/payment.js` had 7 bug-fix commits in the last year', '<b>not html</b>'],
  riskHistory: 'ok',
  issuesCount: 3,
  durationMs: 2100,
  llmTokens: { input: 1200, output: 300 },
  costUsd: 0.0021,
  counts: { critical: 1, high: 1, medium: 0, low: 1 },
  tools: [
    { name: 'gitleaks', status: 'ok', error: null },
    { name: 'llm', status: 'skipped', error: null },
  ],
  createdAt: '2026-12-11T10:00:00.000Z',
  ...over,
});

const overview = {
  repos: 2,
  analyses: 5,
  prsAnalyzed: 4,
  completed: 4,
  failed: 1,
  avgRisk: 41,
  issues: { critical: 1, high: 2, medium: 3, low: 4, total: 10 },
  llm: { inputTokens: 1000, outputTokens: 200, costUsd: 0.01 },
  riskOverTime: [{ date: '2026-12-10', analyses: 2, avgRisk: 30 }],
  recent: [analysis({ repoFullName: 'octocat/api' })],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('landing', () => {
  it('shows the tagline, how-it-works and both CTAs when logged out', async () => {
    renderAt('/', unauthorized);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(
      /Find the faultlines\s*before they break\./,
    );
    expect(screen.getByRole('heading', { name: /From pull request to reviewed/ })).toBeTruthy();
    expect(screen.getByText('Example output on sample code')).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Legal' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Get started/ }).getAttribute('href')).toBe(
      '/login?mode=signup',
    );
    expect(screen.getByRole('link', { name: 'Create account' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View the demo' }).getAttribute('href')).toBe('/demo');
  });

  it('redirects protected pages to the login page when logged out', async () => {
    renderAt('/dashboard', unauthorized);
    expect(await screen.findByRole('heading', { name: 'Sign in to Faultline' })).toBeTruthy();
  });

  it('shows an error after a failed login', async () => {
    renderAt('/?login=failed', unauthorized);
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});

describe('overview', () => {
  // The chart is lazy-loaded (see below): allow more than Vitest's 5 s per-test default so the
  // 5 s wait for it can actually elapse on a busy machine.
  it('shows stat cards, the risk chart and recent analyses', { timeout: 15_000 }, async () => {
    renderAt('/dashboard', me, { '/api/stats/overview': json(overview) });
    expect(await screen.findByText('octocat')).toBeTruthy();
    expect(await screen.findByText('PRs analyzed')).toBeTruthy();
    expect(screen.getByText('10')).toBeTruthy();
    expect(screen.getByText('41')).toBeTruthy();
    // The chart is lazy-loaded; a cold Vite transform of Recharts can exceed the 1s default.
    expect(
      await screen.findByText('Average risk score per day', {}, { timeout: 5000 }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Add payments' }).getAttribute('href')).toBe(
      '/analyses/a1',
    );
    expect(screen.getByRole('link', { name: 'octocat/api' })).toBeTruthy();
  });

  it('shows an error state with retry when the stats fail', async () => {
    renderAt('/dashboard', me, { '/api/stats/overview': json({ error: 'boom' }, 500) });
    expect(await screen.findByText('Could not load your overview.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Try again/ })).toBeTruthy();
  });

  it('shows the sidebar navigation and the install result notice', async () => {
    renderAt('/dashboard?install=success', me, { '/api/stats/overview': json(overview) });
    expect(await screen.findByText(/GitHub App installed/)).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    for (const name of ['Overview', 'Repositories', 'Settings']) {
      expect(within(nav).getByRole('link', { name })).toBeTruthy();
    }
  });
});

describe('repositories', () => {
  it('lists repo cards with visibility, risk and last analysis', async () => {
    renderAt('/repos', me, {
      '/api/repos': json({
        items: [
          {
            id: 'r1',
            fullName: 'octocat/api',
            isPrivate: true,
            analysesCount: 2,
            avgRisk: 75,
            lastAnalysis: { id: 'a1', prNumber: 7, status: 'running', createdAt: null },
          },
        ],
      }),
    });
    expect(await screen.findByText('octocat/api')).toBeTruthy();
    expect(screen.getByText('Private')).toBeTruthy();
    expect(screen.getByText('risk 75')).toBeTruthy();
    expect(screen.getByText('running')).toBeTruthy();
  });

  it('shows an empty state with a connect CTA', async () => {
    renderAt('/repos', me, { '/api/repos': json({ items: [] }) });
    expect(await screen.findByText('No repositories connected yet')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Connect repository/ }).length).toBeGreaterThan(0);
  });
});

describe('repo detail', () => {
  const page = (n, total) =>
    json({
      repo: { id: 'r1', fullName: 'octocat/api', isPrivate: false, avgRisk: 20 },
      items: [analysis({ id: `a${n}`, prTitle: `PR on page ${n}` })],
      page: n,
      pageSize: 20,
      total,
    });

  it('lists PR analyses and paginates', async () => {
    renderAt('/repos/r1', me, {
      '/api/repos/r1/analyses?page=1': page(1, 25),
      '/api/repos/r1/analyses?page=2': page(2, 25),
    });
    expect(await screen.findByText('PR on page 1')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'octocat/api' })).toBeTruthy();
    expect(screen.getByText('bob')).toBeTruthy();
    expect(screen.getByText('Page 1 of 2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(await screen.findByText('PR on page 2')).toBeTruthy();
  });

  it('shows not found for an unknown repository', async () => {
    renderAt('/repos/missing', me);
    expect(await screen.findByText('Repository not found.')).toBeTruthy();
  });
});

describe('analysis detail', () => {
  const detail = (over = {}) =>
    json({
      analysis: analysis(over),
      repo: { id: 'r1', fullName: 'octocat/api' },
      issues: [
        {
          id: 'i1',
          file: 'src/pay.js',
          lineStart: 10,
          lineEnd: 10,
          severity: 'high',
          source: 'llm',
          category: 'bug',
          title: 'Amount can be negative',
          explanation: 'No validation before charging.',
          suggestion: 'Reject amounts <= 0.',
          confidence: 0.8,
        },
        {
          id: 'i2',
          file: 'config/.env',
          lineStart: 2,
          lineEnd: 2,
          severity: 'critical',
          source: 'gitleaks',
          category: 'secret',
          title: 'Hard-coded API key',
          explanation: null,
          suggestion: null,
        },
      ],
      fixes: [],
    });

  it('shows the header, metrics and issues grouped by file', async () => {
    renderAt('/analyses/a1', me, { '/api/analyses/a1': detail() });
    expect(await screen.findByRole('link', { name: /Add payments/ })).toBeTruthy();
    expect(screen.getByText('2.1 s')).toBeTruthy();
    expect(screen.getByText('1.5K')).toBeTruthy();
    expect(screen.getByText('< $0.01')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Risk score 72 of 100' })).toBeTruthy();
    const files = screen.getAllByText(/^(src\/pay\.js|config\/\.env)$/).map((n) => n.textContent);
    expect(files).toEqual(['config/.env', 'src/pay.js']);
    expect(screen.getByText('gitleaks', { selector: 'span.font-mono' })).toBeTruthy();
    expect(screen.getByText('Reject amounts <= 0.')).toBeTruthy();
    expect(screen.getByText('Confidence 80%')).toBeTruthy();
  });

  it('explains the risk score with reasons and factor bars', async () => {
    renderAt('/analyses/a1', me, { '/api/analyses/a1': detail() });
    const reasons = await screen.findByRole('list', { name: 'Top risk reasons' });
    expect(reasons.querySelector('code').textContent).toBe('src/payment.js');
    expect(reasons.textContent).toContain('had 7 bug-fix commits in the last year');
    expect(reasons.querySelector('b')).toBeNull(); // reasons are text, never HTML
    expect(reasons.textContent).toContain('<b>not html</b>');
    const factors = screen.getByRole('list', { name: 'Risk factors' });
    expect(factors.textContent).toContain('Hotspot21 / 30');
    expect(factors.textContent).toContain('Change size10 / 10'); // capped at the weight
    expect(screen.queryByText(/Git history could not be read/)).toBeNull();
  });

  it('warns when git history was unavailable', async () => {
    renderAt('/analyses/a1', me, {
      '/api/analyses/a1': detail({ riskHistory: 'unavailable', riskReasons: [] }),
    });
    expect(await screen.findByText(/Git history could not be read/)).toBeTruthy();
    expect(screen.getByText('Nothing in this change stands out as risky.')).toBeTruthy();
  });

  it('re-runs the analysis with a JSON POST', async () => {
    const fetchMock = renderAt('/analyses/a1', me, {
      '/api/analyses/a1': detail(),
      'POST /api/analyses/a1/rerun': json({ analysis: analysis({ status: 'queued' }) }, 202),
    });
    fireEvent.click(await screen.findByRole('button', { name: /Re-run/ }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => url.endsWith('/api/analyses/a1/rerun') && init?.method === 'POST',
        ),
      ).toBe(true),
    );
    const [, init] = fetchMock.mock.calls.find(([url]) => url.endsWith('/rerun'));
    expect(init.headers['content-type']).toBe('application/json');
  });

  it('disables re-run while the analysis is in progress and shows a pending gauge', async () => {
    renderAt('/analyses/a1', me, {
      '/api/analyses/a1': detail({ status: 'running', riskScore: null }),
    });
    const button = await screen.findByRole('button', { name: /Analyzing/ });
    expect(button.disabled).toBe(true);
    expect(screen.getByRole('img', { name: 'Risk score not available yet' })).toBeTruthy();
    expect(screen.queryByText('Why this risk score')).toBeNull();
  });
});

describe('demo and settings', () => {
  const demoRepo = { id: 'd1', fullName: 'faultline-demo/shop-api', isPrivate: false, avgRisk: 48 };
  const demo = json({
    repo: demoRepo,
    items: [
      analysis({ id: 'da1', prUrl: null, prTitle: 'Order totals: support bundle discounts' }),
    ],
    stats: { analyses: 5, issues: 7, fixesVerified: 1, avgRisk: 48 },
  });

  it('shows the seeded demo without login, labelled as demo data', async () => {
    const fetchMock = renderAt('/demo', unauthorized, { '/api/demo': demo });
    expect(await screen.findByRole('heading', { name: 'faultline-demo/shop-api' })).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain('Demo data');
    expect(screen.getByText('Verified fixes')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Order totals: support bundle discounts' });
    expect(link.getAttribute('href')).toBe('/demo/analyses/da1');
    // Public page: it never asks who is signed in.
    expect(fetchMock.mock.calls.some(([url]) => url.includes('/api/me'))).toBe(false);
  });

  it('shows a demo analysis with its verified fix and no re-run button', async () => {
    renderAt('/demo/analyses/da1', unauthorized, {
      '/api/demo/analyses/da1': json({
        analysis: analysis({ id: 'da1', prUrl: null }),
        repo: demoRepo,
        issues: [],
        fixes: [
          {
            id: 'f1',
            status: 'verified',
            title: 'Loop reads one element past the end',
            file: 'src/orders/total.js',
            patch: '--- a/x\n+++ b/x\n-  i <= n\n+  i < n',
            explanation: 'Stop at the last index.',
            testLogTail: 'Tests  15 passed (15)',
            branch: 'faultline/fix-41-a1b2c3d',
            prUrl: null,
            durationMs: 71400,
          },
        ],
      }),
    });
    expect(await screen.findByText('Verified: tests pass')).toBeTruthy();
    const added = screen.getByText('+ i < n', { normalizer: (t) => t.replace(/\s+/g, ' ') });
    expect(added.className).toContain('emerald');
    expect(screen.getByText('faultline/fix-41-a1b2c3d')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /faultline-demo\/shop-api/ }).getAttribute('href'),
    ).toBe('/demo');
    expect(screen.queryByRole('button', { name: /Re-run/ })).toBeNull();
  });

  it('says when the demo is not set up', async () => {
    renderAt('/demo', unauthorized, {
      '/api/demo': json({ error: 'The demo is not set up' }, 404),
    });
    expect(await screen.findByText('The demo is not available right now.')).toBeTruthy();
  });

  it('shows the account on the settings page', async () => {
    renderAt('/settings', me);
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy();
    expect(screen.getByText('Signed in with GitHub')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download my data' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Delete account/ })).toBeTruthy();
  });
});

describe('login, sign-up and required 2FA', () => {
  it('login page offers GitHub and email, and switches to create account', async () => {
    renderAt('/login', unauthorized);
    expect(await screen.findByRole('heading', { name: 'Sign in to Faultline' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Continue with GitHub/ }).getAttribute('href')).toMatch(
      /\/api\/auth\/github$/,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Create account' }));
    expect(screen.getByRole('heading', { name: 'Create your Faultline account' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Sign up with GitHub/ })).toBeTruthy();
    expect(screen.getByLabelText('Password').getAttribute('autocomplete')).toBe('new-password');
  });

  it('email sign-in posts JSON and shows the server error', async () => {
    const fetchMock = renderAt('/login', unauthorized, {
      'POST /api/auth/login': json({ error: 'Incorrect email or password' }, 401),
    });
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'a@b.co' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Incorrect email or password');
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/api/auth/login'));
    expect(JSON.parse(call[1].body)).toEqual({ email: 'a@b.co', password: 'secret' });
    expect(call[1].headers['content-type']).toBe('application/json');
  });

  it('shows the field error from sign-up validation', async () => {
    renderAt('/login?mode=signup', unauthorized, {
      'POST /api/auth/signup': json(
        {
          error: 'Invalid request',
          details: [{ path: 'password', message: 'Use at least 12 characters' }],
        },
        400,
      ),
    });
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'a@b.co' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /I agree to the/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Use at least 12 characters');
  });

  it('keeps half-signed-in users out of the dashboard', async () => {
    renderAt('/dashboard', halfSignedIn(true));
    expect(await screen.findByRole('heading', { name: 'Two-factor authentication' })).toBeTruthy();
    cleanup();
    renderAt('/repos', halfSignedIn(false), {
      'POST /api/auth/2fa/setup': json({
        secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
        otpauthUrl: 'otpauth://totp/x',
        qrSvg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
        periodSec: 30,
      }),
    });
    expect(
      await screen.findByRole('heading', { name: 'Set up two-factor authentication' }),
    ).toBeTruthy();
  });

  it('setup shows the QR code, a live timer, and recovery codes after a valid code', async () => {
    const fetchMock = renderAt('/setup-2fa', halfSignedIn(false), {
      'POST /api/auth/2fa/setup': json({
        secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
        otpauthUrl: 'otpauth://totp/x',
        qrSvg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        periodSec: 30,
      }),
      'POST /api/auth/2fa/enable': json({
        recoveryCodes: Array.from({ length: 10 }, (_, i) => `aaaa${i}-bbbbb`),
      }),
    });
    const qr = await screen.findByRole('img', { name: /QR code/ });
    // Rendered as an image, so markup inside the SVG can never run in the page.
    expect(qr.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    expect(screen.getByText(/New code in/)).toBeTruthy();
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '12a3456' } });
    expect(screen.getByLabelText('6-digit code').value).toBe('123456');
    fireEvent.click(screen.getByRole('button', { name: /Turn on two-factor/ }));
    expect(await screen.findByRole('heading', { name: 'Save your recovery codes' })).toBeTruthy();
    expect(screen.getByText('aaaa0-bbbbb')).toBeTruthy();
    const proceed = screen.getByRole('button', { name: 'Continue to dashboard' });
    expect(proceed.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    expect(proceed.disabled).toBe(false);
    const setupCalls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/2fa/setup'));
    expect(setupCalls).toHaveLength(1); // one secret per visit
  });

  it('code page verifies with a code or a recovery code', async () => {
    const fetchMock = renderAt('/login/2fa', halfSignedIn(true), {
      'POST /api/auth/2fa/verify': json({ error: 'That code did not work.' }, 401),
    });
    fireEvent.change(await screen.findByLabelText('6-digit code'), {
      target: { value: '654321' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    expect((await screen.findByRole('alert')).textContent).toBe('That code did not work.');
    fireEvent.click(screen.getByRole('button', { name: /Use a recovery code/ }));
    fireEvent.change(screen.getByLabelText('Recovery code'), {
      target: { value: 'abcde-fghij' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    await waitFor(() => {
      const bodies = fetchMock.mock.calls
        .filter(([url]) => String(url).endsWith('/2fa/verify'))
        .map(([, init]) => JSON.parse(init.body));
      expect(bodies).toEqual([{ code: '654321' }, { recoveryCode: 'abcde-fghij' }]);
    });
  });

  it('settings shows 2FA status and offers to connect GitHub to an email account', async () => {
    renderAt(
      '/settings?github=taken',
      json({
        ...profile,
        hasGitHub: false,
        hasPassword: true,
        email: 'dev@example.com',
        twoFactor: { enabled: true, verified: true, recoveryCodesLeft: 2 },
      }),
    );
    expect(await screen.findByText(/On: authenticator app/)).toBeTruthy();
    expect(screen.getByText(/generate new ones soon/)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /Connect GitHub account/ }).getAttribute('href'),
    ).toMatch(/\/api\/auth\/github\?intent=link$/);
    expect(screen.getByText(/already connected to another Faultline account/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Connect GitHub first/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Connect repository/ })).toBeNull();
  });
});
