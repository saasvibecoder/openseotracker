import { useEffect, useRef, useState } from 'react';

/**
 * Project selector (Phase 1) — backed by the projects API.
 *
 * Lists the active organization's projects and navigates to the projects
 * page on selection. Server-side middleware resolves the membership and the
 * API re-checks authorization; this control is navigation only.
 */

interface ProjectSummary {
  id: string;
  name: string;
}

export default function ProjectSelector({ orgId }: { orgId: string | null }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/organizations/${orgId}/projects`);
        if (!res.ok) throw new Error('failed');
        const body = (await res.json()) as { data: ProjectSummary[] };
        if (!cancelled) setProjects(body.data);
      } catch {
        if (!cancelled) setError('Could not load projects');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  useEffect(() => {
    if (!open) return;
    function onClick(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  function select(projectId: string) {
    const url = new URL(window.location.href);
    url.searchParams.set('orgId', orgId ?? '');
    url.searchParams.set('projectId', projectId);
    url.pathname = '/dashboard/projects';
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
        <span className="truncate">{orgId && projects === null ? 'Loading…' : 'Projects'}</span>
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

      {open && (
        <div
          role="listbox"
          className="absolute bottom-full left-0 z-10 mb-1 w-full rounded-md border border-neutral-200 bg-white py-1 shadow-lg"
        >
          {orgId === null || projects === null || projects.length === 0 ? (
            <p className="px-3 py-2 text-xs text-neutral-500">
              No projects yet. Create one on the projects page.
            </p>
          ) : (
            projects.map((project) => (
              <button
                key={project.id}
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => select(project.id)}
                className="block w-full truncate px-3 py-2 text-left text-sm text-neutral-700 hover:bg-neutral-100"
              >
                {project.name}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
