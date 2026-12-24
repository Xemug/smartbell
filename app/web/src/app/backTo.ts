import { useLocation } from 'react-router-dom';

/**
 * Link state that says where the next screen's back arrow returns to. Screens reached from more
 * than one place (an animal's profile, milk) read it, so Back undoes the tap that led there.
 */
export interface BackTo {
  backTo: string;
}

/** The state for a link out of this page: Back returns to it as it is, open dialog included. */
export function useBackHere(): BackTo {
  const { pathname, search } = useLocation();
  return { backTo: pathname + search };
}

/** Where this screen was opened from; null when it was not said (typed address, tab, old link). */
export function useBackTo(): BackTo | null {
  const { state } = useLocation() as { state: Partial<BackTo> | null };
  const to = state?.backTo;
  return typeof to === 'string' && to.startsWith('/') && !to.startsWith('//')
    ? { backTo: to }
    : null;
}
