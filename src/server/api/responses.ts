/**
 * Standard API response envelope (see Doc/API-CONVENTIONS.md).
 *
 * Success: { data: T }
 * Error:   { error: { code, message, details? } }
 */

export type ApiErrorCode =
  | 'bad_request'
  | 'validation_error'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'quota_exceeded'
  | 'provider_not_configured'
  | 'rate_limited'
  | 'internal_error'
  | 'not_implemented';

const STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  bad_request: 400,
  validation_error: 422,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  quota_exceeded: 402,
  provider_not_configured: 503,
  rate_limited: 429,
  internal_error: 500,
  not_implemented: 503,
};

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    message: string;
    details?: unknown;
  };
}

export function jsonError(code: ApiErrorCode, message: string, details?: unknown): Response {
  const body: ApiErrorBody = {
    error: { code, message, ...(details !== undefined ? { details } : {}) },
  };
  return Response.json(body, { status: STATUS_BY_CODE[code] });
}

export function jsonOk<T>(data: T, init?: ResponseInit): Response {
  return Response.json({ data }, init);
}
