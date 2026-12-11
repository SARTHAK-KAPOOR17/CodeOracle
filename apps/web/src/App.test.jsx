import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App.jsx';

function renderAt(path, meResponse) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => meResponse),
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
});
