import { useEffect, useRef, useState } from 'react';

/**
 * Project selector placeholder.
 *
 * Renders the current project (when provided) or an explicit empty state.
 * The real selector — backed by the projects API — arrives in Phase 1;
 * the component contract (value + onChange + projects list) will not change.
 */
export interface ProjectSelectorProps {
  current?: { id: string; name: string } | null;
}

export default function ProjectSelector({ current = null }: ProjectSelectorProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onClick(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex w-full items-center justify-between rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-700 hover:bg-neutral-50"
      >
        <span className="truncate">{current ? current.name : 'No project selected'}</span>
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
          {current ? (
            <div role="option" aria-selected="true" className="px-3 py-2 text-sm text-neutral-900">
              {current.name}
            </div>
          ) : (
            <p className="px-3 py-2 text-xs text-neutral-500">
              No projects yet. Create one in Phase 1.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
