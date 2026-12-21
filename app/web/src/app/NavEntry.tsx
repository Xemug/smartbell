import type { ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';

import type { NavId, NavItem } from './navigation';

interface NavEntryProps {
  item: NavItem;
  onFakeDoor: (id: NavId) => void;
  className: string;
  children: ReactNode;
}

// One tab: a link once the feature exists, a fake door before that. `aria-current` is the styling
// hook for the active tab.
export function NavEntry({ item, onFakeDoor, className, children }: NavEntryProps) {
  const { pathname } = useLocation();
  if (!item.built) {
    return (
      <button type="button" className={className} onClick={() => onFakeDoor(item.id)}>
        {children}
      </button>
    );
  }
  // A section reached from this tab (milk from Reportes) keeps the tab lit. NavLink only marks
  // its own path, so the section is marked here.
  const within = item.sections?.some(
    (section) => pathname === section || pathname.startsWith(`${section}/`),
  );
  if (within) {
    return (
      <Link to={item.path} className={className} aria-current="page">
        {children}
      </Link>
    );
  }
  return (
    <NavLink to={item.path} end={item.path === '/'} className={className}>
      {children}
    </NavLink>
  );
}
