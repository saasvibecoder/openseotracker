import { useCallback, useState } from 'react';
import OrgSwitcher from './OrgSwitcher';
import ProjectSelector from './ProjectSelector';

interface NavItem {
  label: string;
  href: string;
  disabled?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', href: '/dashboard' },
  { label: 'Projects', href: '/dashboard/projects' },
  { label: 'Keyword Research', href: '/dashboard/keyword-research' },
  { label: 'Rank Tracking', href: '/dashboard/rank-tracking' },
  { label: 'Competitor Analysis', href: '/dashboard/competitor-analysis' },
  { label: 'Site Audit', href: '/dashboard/site-audit' },
  { label: 'Backlinks', href: '/dashboard/backlinks' },
  { label: 'AI Visibility', href: '/dashboard/ai-visibility' },
  { label: 'AI Assistant', href: '/dashboard/assistant' },
  { label: 'Billing', href: '/dashboard/billing' },
  { label: 'Settings', href: '/settings', disabled: true },
];

function isActive(currentPath: string, href: string): boolean {
  return currentPath === href || currentPath.startsWith(`${href}/`);
}

export default function Sidebar({ currentPath }: { currentPath: string }) {
  const [open, setOpen] = useState(false);

  const close = useCallback(() => setOpen(false), []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed top-3 left-3 z-40 rounded-md border border-border bg-card p-2 text-foreground shadow-card md:hidden"
        aria-label="Open navigation"
      >
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path
            d="M2 4.5h14M2 9h14M2 13.5h14"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>

      {open && (
        <button
          type="button"
          aria-label="Close navigation"
          onClick={close}
          className="fixed inset-0 z-40 bg-foreground/40 md:hidden"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 transform flex-col border-r border-border bg-card transition-transform md:static md:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-border px-4">
          <a href="/dashboard" className="text-lg font-bold tracking-tight text-primary">
            OpenSeoTracker
          </a>
          <button
            type="button"
            onClick={close}
            className="cursor-pointer rounded p-1 text-muted-foreground hover:text-foreground md:hidden"
            aria-label="Close navigation"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M4 4l8 8M12 4l-8 8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <nav className="flex-1 space-y-1 p-3 text-sm" aria-label="Main navigation">
          {NAV_ITEMS.map((item) =>
            item.disabled ? (
              <span
                key={item.href}
                title="Coming in a later phase"
                className="block cursor-not-allowed rounded-md px-3 py-2 text-muted-foreground/60"
              >
                {item.label}
              </span>
            ) : (
              <a
                key={item.href}
                href={item.href}
                onClick={close}
                aria-current={isActive(currentPath, item.href) ? 'page' : undefined}
                className={`block rounded-md px-3 py-2 transition-colors ${
                  isActive(currentPath, item.href)
                    ? 'bg-accent font-medium text-accent-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {item.label}
              </a>
            ),
          )}
        </nav>

        <div className="space-y-3 border-t border-border p-3">
          <OrgSwitcher currentPath={currentPath} />
          <ProjectSelectorSlot currentPath={currentPath} />
        </div>
      </aside>
    </>
  );
}

function ProjectSelectorSlot({ currentPath }: { currentPath: string }) {
  const orgId = new URLSearchParams(
    currentPath.includes('?') ? currentPath.slice(currentPath.indexOf('?')) : '',
  ).get('orgId');
  return <ProjectSelector orgId={orgId} />;
}
