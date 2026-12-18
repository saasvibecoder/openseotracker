import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiClientError } from '@/lib/api-client';

/**
 * Minimal data-fetching convention for islands. Deliberately hand-rolled:
 * no client-side state libraries are allowed in Phase 0 (per spec). When
 * caching/dedup needs grow, replace the internals without changing this hook's
 * contract.
 */

export type ApiState<T> =
  | { status: 'loading' }
  | { status: 'success'; data: T }
  | { status: 'error'; error: ApiClientError };

export function useApi<T>(url: string): { state: ApiState<T>; refetch: () => void } {
  const [state, setState] = useState<ApiState<T>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });

    apiFetch<T>(url)
      .then((data) => {
        if (!cancelled) setState({ status: 'success', data });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setState({
            status: 'error',
            error:
              error instanceof ApiClientError
                ? error
                : new ApiClientError('network_error', 'Network error', 0),
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [url, attempt]);

  const refetch = useCallback(() => setAttempt((n) => n + 1), []);

  return { state, refetch };
}
