/**
 * Browser-side API client conventions (see Doc/API-CONVENTIONS.md).
 *
 * - All endpoints return `{ data }` on success or `{ error: { code, message, details? } }` on failure.
 * - This client throws `ApiClientError` on non-2xx so React components can
 *   branch on a typed error instead of parsing response bodies everywhere.
 * - No credentials option: session cookies are same-origin by default.
 */

export class ApiClientError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

interface ApiErrorBody {
  error?: { code?: string; message?: string; details?: unknown };
}

export async function apiFetch<T>(input: string, init?: RequestInit): Promise<T> {
  const res = await fetch(input, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  if (res.status === 204) return undefined as T;

  const body: unknown = await res.json().catch(() => null);

  if (!res.ok) {
    const err = (body as ApiErrorBody | null)?.error;
    throw new ApiClientError(
      err?.code ?? 'internal_error',
      err?.message ?? 'Request failed',
      res.status,
      err?.details,
    );
  }

  return (body as { data: T }).data;
}

export function apiPost<T>(input: string, payload?: unknown): Promise<T> {
  const init: RequestInit = { method: 'POST' };
  if (payload !== undefined) init.body = JSON.stringify(payload);
  return apiFetch<T>(input, init);
}

export function apiPatch<T>(input: string, payload?: unknown): Promise<T> {
  const init: RequestInit = { method: 'PATCH' };
  if (payload !== undefined) init.body = JSON.stringify(payload);
  return apiFetch<T>(input, init);
}

export function apiDelete<T>(input: string): Promise<T> {
  return apiFetch<T>(input, { method: 'DELETE' });
}
