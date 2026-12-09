/** Same-origin API calls with bounded waits and errors that are safe to show in the UI. */
export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init, signal: init.signal ?? AbortSignal.timeout(45000),
    headers: { 'Content-Type': 'application/json', ...init.headers },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const message = typeof body.detail === 'string' ? body.detail : `Request failed (${response.status}). Please try again.`;
    throw new ApiError(message, response.status);
  }
  return response.json() as Promise<T>;
}
let pendingToken: Promise<string> | null = null;
export async function sessionToken(): Promise<string> {
  const existing = localStorage.getItem('techum-session');
  if (existing) return existing;
  if (!pendingToken) {
    pendingToken = api<{ token: string }>('/api/sessions', { method: 'POST' }).then(({ token }) => {
      localStorage.setItem('techum-session', token);
      return token;
    }).finally(() => { pendingToken = null; });
  }
  return pendingToken;
}
export async function privateApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await sessionToken();
  try {
    return await api<T>(path, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) localStorage.removeItem('techum-session');
    throw error;
  }
}
