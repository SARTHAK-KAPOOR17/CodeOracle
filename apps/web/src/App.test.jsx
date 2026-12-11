import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App.jsx';

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

/** meResponse answers /api/me; routes maps other API paths to responses. */
function renderAt(path, meResponse, routes = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      const { pathname, search } = new URL(url);
      if (pathname === '/api/me') return meResponse;
      return routes[pathname + search] ?? routes[pathname] ?? json({ error: 'Not found' }, 404);
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const unauthorized = { ok: false, status: 401, json: async () => ({ error: 'Not authenticated' }) };
const me = {
  ok: true,
  status: 200,
  json: async () => ({ id: '1', login: 'octocat', avatarUrl: 'https://a/b', email: null }),
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('App', () => {
  it('shows the tagline and GitHub login when logged out', async () => {
    renderAt('/', unauthorized);
    expect(screen.getByText('Find the faultlines before they break.')).toBeTruthy();
    expect(await screen.findByText('Login with GitHub')).toBeTruthy();
  });

  it('redirects /dashboard to the landing page when logged out', async () => {
    renderAt('/dashboard', unauthorized);
    expect(await screen.findByText('Login with GitHub')).toBeTruthy();
  });

  it('shows the user on the dashboard when logged in', async () => {
    renderAt('/dashboard', me);
    expect(await screen.findByText('octocat')).toBeTruthy();
    expect(screen.getByText('Log out')).toBeTruthy();
  });

  it('shows an error after a failed login', async () => {
    renderAt('/?login=failed', unauthorized);
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('lists repositories with their latest analysis status', async () => {
    renderAt('/dashboard', me, {
      '/api/repos': json({
        items: [
          {
            id: 'r1',
            fullName: 'octocat/api',
            isPrivate: true,
            analysesCount: 2,
            lastAnalysis: { id: 'a1', prNumber: 7, status: 'running' },
          },
        ],
      }),
    });
    expect(await screen.findByText('octocat/api')).toBeTruthy();
    expect(screen.getByText('running')).toBeTruthy();
    expect(screen.getByText('Connect repository')).toBeTruthy();
  });

  it('shows an empty state and the install result notice', async () => {
    renderAt('/dashboard?install=success', me, { '/api/repos': json({ items: [] }) });
    expect(await screen.findByText(/No repositories connected yet/)).toBeTruthy();
    expect(screen.getByText(/GitHub App installed/)).toBeTruthy();
  });

  it('lists PR analyses with status badges on the repo page', async () => {
    renderAt('/repos/r1', me, {
      '/api/repos/r1/analyses?page=1': json({
        repo: { id: 'r1', fullName: 'octocat/api' },
        items: [
          {
            id: 'a1',
            prNumber: 7,
            prTitle: 'Add payments',
            prAuthor: 'bob',
            prUrl: 'https://github.com/octocat/api/pull/7',
            headSha: 'a'.repeat(40),
            status: 'completed',
            durationMs: 2100,
            createdAt: '2026-12-11T10:00:00.000Z',
          },
        ],
        page: 1,
        pageSize: 20,
        total: 1,
      }),
    });
    expect(await screen.findByText('Add payments')).toBeTruthy();
    expect(screen.getByText('completed')).toBeTruthy();
    expect(screen.getByText('2.1 s')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'octocat/api' })).toBeTruthy();
  });

  it('shows not found for an unknown repository', async () => {
    renderAt('/repos/missing', me);
    expect(await screen.findByText('Repository not found.')).toBeTruthy();
  });
});
