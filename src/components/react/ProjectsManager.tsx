import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError, apiFetch, apiPost } from '@/lib/api-client';
import { EmptyState, ErrorState, LoadingState } from './states';

/**
 * Projects manager (Phase 1).
 *
 * Lists the active organization's projects and supports create/delete.
 * The server re-checks membership and role on every call — `canManage` only
 * decides whether the buttons render, never whether an operation is allowed.
 */

interface Project {
  id: string;
  orgId: string;
  name: string;
  slug: string;
  description: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectsManagerProps {
  orgId: string;
  canManage: boolean;
}

export default function ProjectsManager({ orgId, canManage }: ProjectsManagerProps) {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);

  const fetchProjects = useCallback(
    async (signal: { cancelled: boolean }) => {
      try {
        const data = await apiFetch<Project[]>(`/api/organizations/${orgId}/projects`);
        if (signal.cancelled) return;
        setProjects(data);
        setError(null);
      } catch (err) {
        if (signal.cancelled) return;
        setError(err instanceof ApiClientError ? err.message : 'Could not load projects');
        setProjects([]);
      }
    },
    [orgId],
  );

  const load = useCallback(async () => {
    await fetchProjects({ cancelled: false });
  }, [fetchProjects]);

  useEffect(() => {
    const signal = { cancelled: false };
    (async () => {
      await fetchProjects(signal);
    })();
    return () => {
      signal.cancelled = true;
    };
  }, [fetchProjects]);

  async function createProject(event: React.FormEvent) {
    event.preventDefault();
    setActionError(null);
    setBusy(true);
    try {
      await apiPost(`/api/organizations/${orgId}/projects`, {
        name,
        description: description || null,
      });
      setCreating(false);
      setName('');
      setDescription('');
      await load();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : 'Could not create the project');
    } finally {
      setBusy(false);
    }
  }

  async function deleteProject(project: Project) {
    setActionError(null);
    setBusy(true);
    try {
      await apiFetch(`/api/organizations/${orgId}/projects/${project.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : 'Could not delete the project');
    } finally {
      setBusy(false);
    }
  }

  if (projects === null && !error) return <LoadingState label="Loading projects…" />;
  if (error) return <ErrorState title="Projects unavailable" message={error} />;

  return (
    <section aria-label="Projects">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-neutral-900">Projects</h2>
        {canManage && (
          <button
            type="button"
            onClick={() => {
              setActionError(null);
              setCreating(true);
            }}
            className="rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            New project
          </button>
        )}
      </div>

      {actionError && (
        <p role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {actionError}
        </p>
      )}

      {creating && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/40 p-4">
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-project-title"
            className="w-full max-w-md rounded-xl border border-neutral-200 bg-white p-6 shadow-xl"
          >
            <h3 id="new-project-title" className="text-lg font-semibold text-neutral-900">
              New project
            </h3>
            <form onSubmit={createProject} className="mt-4 space-y-4">
              <label className="block">
                <span className="text-sm font-medium text-neutral-700">Name</span>
                <input
                  type="text"
                  required
                  minLength={1}
                  maxLength={160}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-sm font-medium text-neutral-700">Description (optional)</span>
                <textarea
                  maxLength={1000}
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"
                />
              </label>
              {actionError && <p className="text-sm text-red-600">{actionError}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreating(false)}
                  className="rounded-md border border-neutral-300 px-3 py-2 text-sm text-neutral-700 hover:bg-neutral-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  {busy ? 'Creating…' : 'Create project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="mt-4">
        {projects && projects.length === 0 ? (
          <EmptyState
            title="No projects yet"
            description={
              canManage
                ? 'Create your first project to start organizing work for this organization.'
                : 'This organization has no projects yet.'
            }
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-neutral-200 bg-neutral-50 text-xs tracking-wide text-neutral-500 uppercase">
                <tr>
                  <th scope="col" className="px-4 py-3">
                    Name
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Slug
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Description
                  </th>
                  {canManage && (
                    <th scope="col" className="px-4 py-3">
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {(projects ?? []).map((project) => (
                  <tr key={project.id} className="border-b border-neutral-100 last:border-0">
                    <td className="px-4 py-3 font-medium text-neutral-900">{project.name}</td>
                    <td className="px-4 py-3 text-neutral-500">{project.slug}</td>
                    <td className="max-w-xs truncate px-4 py-3 text-neutral-500">
                      {project.description ?? '—'}
                    </td>
                    {canManage && (
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => deleteProject(project)}
                          className="rounded-md border border-neutral-200 px-2 py-1 text-xs text-red-600 hover:bg-red-50 disabled:opacity-50"
                        >
                          Delete
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
