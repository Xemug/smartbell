import type { ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';

import { HOME_PATH, type NavItem } from './navigation';

interface NavEntryProps {
  item: NavItem;
  className: string;
  children: ReactNode;
}

// One tab. `aria-current` is the styling hook for the active one.
export function NavEntry({ item, className, children }: NavEntryProps) {
  const { pathname } = useLocation();
  // A section that belongs to this tab (milk, to Reportes) keeps the tab lit. NavLink only marks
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
    <NavLink to={item.path} end={item.path === HOME_PATH} className={className}>
      {children}
    </NavLink>
  );
}
