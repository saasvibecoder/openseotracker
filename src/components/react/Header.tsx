import Breadcrumbs, { type Breadcrumb } from './Breadcrumbs';
import ThemeToggle from './ThemeToggle';
import UserMenu from './UserMenu';

export interface HeaderProps {
  breadcrumbs: Breadcrumb[];
  user: { name: string; email: string };
}

export default function Header({ breadcrumbs, user }: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-border bg-card px-4 md:px-6">
      <Breadcrumbs items={breadcrumbs} />
      <div className="flex items-center gap-2">
        <ThemeToggle />
        <UserMenu name={user.name} email={user.email} />
      </div>
    </header>
  );
}
