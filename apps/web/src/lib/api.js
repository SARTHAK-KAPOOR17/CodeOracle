export const API_URL = (import.meta.env.VITE_API_URL ?? 'http://localhost:4000').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** fetch wrapper: sends the session cookie, parses JSON, throws ApiError on non-2xx. */
export async function apiFetch(path, { method = 'GET', body } = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    credentials: 'include',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new ApiError(res.status, data?.error ?? res.statusText);
    err.details = Array.isArray(data?.details) ? data.details : undefined;
    throw err;
  }
  return data;
}

/** GitHub OAuth start (sign in / create account). `link` attaches GitHub to this account. */
export const loginUrl = `${API_URL}/api/auth/github`;
export const linkGitHubUrl = `${API_URL}/api/auth/github?intent=link`;
