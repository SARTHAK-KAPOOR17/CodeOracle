import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { LEGAL_PAGES, LEGAL_VERSION, RETENTION } from './legal/company.js';

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const unauthorized = json({ error: 'Not authenticated' }, 401);
const profile = {
  id: '1',
  login: 'octocat',
  avatarUrl: null,
  email: null,
  hasGitHub: true,
  hasPassword: false,
  twoFactor: { enabled: true, verified: true, recoveryCodesLeft: 10 },
};

function renderAt(path, meResponse, routes = {}) {
  const fetchMock = vi.fn(async (url, init = {}) => {
    const { pathname } = new URL(url);
    if (pathname === '/api/me') return meResponse;
    return routes[`${init.method ?? 'GET'} ${pathname}`] ?? json({ error: 'Not found' }, 404);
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

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.documentElement.classList.remove('dark');
});

describe('legal pages', () => {
  it.each(LEGAL_PAGES)('renders $label without signing in', async ({ to, label }) => {
    renderAt(to, unauthorized);
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe(label);
    expect(screen.getByText(/Effective/)).toBeTruthy();
    // Placeholders are flagged until the operator fills them in.
    expect(screen.getByRole('note').textContent).toMatch(/BRACKETS/);
  });

  it('states the retention periods the worker enforces', async () => {
    renderAt('/legal/privacy', unauthorized);
    await screen.findByRole('heading', { name: '5. How long we keep it' });
    expect(
      screen.getByText(`${RETENTION.analysisDays} days, then deleted automatically`),
    ).toBeTruthy();
  });

  it('uses the same terms version as the API', () => {
    // Tests run from apps/web.
    const shared = readFileSync(
      resolve(process.cwd(), '../../packages/shared/src/privacy.js'),
      'utf8',
    );
    expect(shared).toContain(`export const LEGAL_VERSION = '${LEGAL_VERSION}';`);
    expect(shared).toMatch(new RegExp(`analysisDays: ${RETENTION.analysisDays},`));
    expect(shared).toMatch(new RegExp(`inactiveRepoDays: ${RETENTION.inactiveRepoDays},`));
  });
});

describe('terms acceptance', () => {
  it('sign-up needs the unticked-by-default checkbox and sends acceptTerms', async () => {
    const fetchMock = renderAt('/login?mode=signup', unauthorized, {
      'POST /api/auth/signup': json({ next: 'setup' }, 201),
    });
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'a@b.co' } });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'correct horse battery' },
    });
    const box = screen.getByRole('checkbox', { name: /I agree to the/ });
    const submit = screen.getAllByRole('button', { name: 'Create account' }).at(-1);
    expect(box.checked).toBe(false);
    expect(submit.disabled).toBe(true);
    fireEvent.click(box);
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/api/auth/signup'))).toBe(true),
    );
    const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/api/auth/signup'));
    expect(JSON.parse(call[1].body)).toEqual({
      email: 'a@b.co',
      password: 'correct horse battery',
      acceptTerms: true,
    });
  });

  it('sends users who have not accepted the current terms to the acceptance page', async () => {
    const fetchMock = renderAt(
      '/dashboard',
      json({ ...profile, terms: { version: LEGAL_VERSION, accepted: false, acceptedAt: null } }),
      { 'POST /api/auth/terms/accept': json({ terms: { accepted: true } }) },
    );
    expect(await screen.findByRole('heading', { name: 'One last step' })).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Accept and continue' });
    expect(button.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(button);
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/api/auth/terms/accept'))).toBe(
        true,
      ),
    );
    const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/api/auth/terms/accept'));
    expect(JSON.parse(call[1].body)).toEqual({ accept: true, version: LEGAL_VERSION });
  });

  it('keeps Settings (data download and deletion) open without accepting', async () => {
    renderAt(
      '/settings',
      json({ ...profile, terms: { version: LEGAL_VERSION, accepted: false, acceptedAt: null } }),
    );
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download my data' })).toBeTruthy();
  });
});

describe('account deletion', () => {
  it('needs the code and DELETE, then calls the API', async () => {
    const fetchMock = renderAt('/settings', json(profile), {
      'POST /api/account/delete': { ok: true, status: 204, json: async () => null },
    });
    fireEvent.click(await screen.findByRole('button', { name: /Delete account/ }));
    const submit = screen.getByRole('button', { name: 'Delete my account' });
    fireEvent.change(screen.getByRole('textbox', { name: '6-digit code' }), {
      target: { value: '123456' },
    });
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: 'DELETE' } });
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/api/account/delete'))).toBe(
        true,
      ),
    );
    const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/api/account/delete'));
    expect(JSON.parse(call[1].body)).toEqual({ code: '123456', confirm: 'DELETE' });
    expect(
      await screen.findByText('Your account and data have been deleted.', {}, { timeout: 5000 }),
    ).toBeTruthy();
  });
});

describe('cookie notice and theme', () => {
  it('shows the essential-cookies notice once', async () => {
    renderAt('/', unauthorized);
    const notice = await screen.findByRole('region', { name: 'Cookie notice' });
    expect(notice.textContent).toMatch(/No analytics, advertising or tracking/);
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByRole('region', { name: 'Cookie notice' })).toBeNull();
    expect(window.localStorage.getItem('faultline.cookieNotice')).toBe('1');
  });

  it('defaults to light and switches to dark with the toggle', async () => {
    renderAt('/', unauthorized);
    const group = await screen.findByRole('radiogroup', { name: 'Color theme' });
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(screen.getByRole('radio', { name: 'Light' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem('faultline.theme')).toBe('dark');
    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    expect(window.localStorage.getItem('faultline.theme')).toBe('light');
  });
});
