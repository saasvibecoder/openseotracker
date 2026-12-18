import { useEffect, useRef, useState } from 'react';

/**
 * Organization switcher (Phase 1).
 *
 * Loads the signed-in user's organizations from the API and switches the
 * active one via the `?orgId=` URL parameter, which the server-side middleware
 * uses to resolve the principal's membership. The server re-checks
 * authorization on every request — this control is navigation only.
 */

interface OrgSummary {
  id: string;
  name: string;
  role: string;
}

export default function OrgSwitcher({ currentPath }: { currentPath: string }) {
  const [orgs, setOrgs] = useState<OrgSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const query = currentPath.includes('?') ? currentPath.slice(currentPath.indexOf('?')) : '';
  const activeId = new URLSearchParams(query).get('orgId');
  const active = orgs?.find((o) => o.id === activeId) ?? orgs?.[0] ?? null;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/organizations');
        if (!res.ok) throw new Error('failed');
        const body = (await res.json()) as { data: OrgSummary[] };
        if (!cancelled) setOrgs(body.data);
      } catch {
        if (!cancelled) setError('Could not load organizations');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    function onClick(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  function switchTo(orgId: string) {
    const url = new URL(window.location.href);
    url.searchParams.set('orgId', orgId);
    setOpen(false);
    window.location.assign(url.pathname + url.search);
  }

  if (error) {
    return <p className="px-1 py-2 text-xs text-red-600">{error}</p>;
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex w-full items-center justify-between rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-700 hover:bg-neutral-50"
      >
        <span className="truncate">
          {orgs === null ? 'Loading…' : (active?.name ?? 'No organization')}
        </span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          aria-hidden="true"
          className="ml-2 shrink-0"
        >
          <path d="M3 4.5l3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>

      {open && orgs && (
        <div
          role="listbox"
          className="absolute bottom-full left-0 z-10 mb-1 w-full rounded-md border border-neutral-200 bg-white py-1 shadow-lg"
        >
          {orgs.length === 0 ? (
            <p className="px-3 py-2 text-xs text-neutral-500">No organizations yet.</p>
          ) : (
            orgs.map((org) => (
              <button
                key={org.id}
                type="button"
                role="option"
                aria-selected={active?.id === org.id}
                onClick={() => switchTo(org.id)}
                className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-neutral-100 ${
                  active?.id === org.id ? 'font-medium text-brand-700' : 'text-neutral-700'
                }`}
              >
                <span className="truncate">{org.name}</span>
                <span className="ml-2 shrink-0 text-xs text-neutral-400">{org.role}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
