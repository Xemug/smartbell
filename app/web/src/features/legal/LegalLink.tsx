import type { ReactNode } from 'react';

import { cx, focusRing } from '../../ui/cx';
import { legalPaths, type LegalPageName } from './documents';

/** Opens in another tab, so what is being filled in here stays. */
export function LegalLink({ name, children }: { name: LegalPageName; children: ReactNode }) {
  return (
    <a
      href={legalPaths[name]}
      target="_blank"
      rel="noopener noreferrer"
      className={cx('text-primary underline', focusRing)}
    >
      {children}
    </a>
  );
}
