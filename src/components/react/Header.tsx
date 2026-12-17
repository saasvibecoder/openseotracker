import Breadcrumbs, { type Breadcrumb } from './Breadcrumbs';
import UserMenu from './UserMenu';

export interface HeaderProps {
  breadcrumbs: Breadcrumb[];
  user: { name: string; email: string };
}

export default function Header({ breadcrumbs, user }: HeaderProps) {
  return (
    <header className="flex h-16 items-center justify-between border-b border-neutral-200 bg-white px-4 md:px-6">
      <Breadcrumbs items={breadcrumbs} />
      <UserMenu name={user.name} email={user.email} />
    </header>
  );
}
