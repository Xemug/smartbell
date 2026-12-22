import { forwardRef, useId, type ComponentPropsWithoutRef } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '../ui/Button';
import { useOnline } from './useOnline';

/** A button for what only the server can do: without signal it is disabled and says why. The
 * reason is for a pointer and a screen reader; the screen also shows it (`DataAsOf`,
 * `NeedsSignal`). Never use it for what the offline queue sends (src/offline/README.md). */
export const SignalButton = forwardRef<HTMLButtonElement, ComponentPropsWithoutRef<typeof Button>>(
  function SignalButton({ disabled, title, ...props }, ref) {
    const { t } = useTranslation();
    const online = useOnline();
    const reasonId = useId();
    if (online) return <Button ref={ref} disabled={disabled} title={title} {...props} />;
    return (
      <>
        <Button
          ref={ref}
          {...props}
          disabled
          title={t('offline.needsSignal')}
          aria-describedby={reasonId}
        />
        <span id={reasonId} className="sr-only">
          {t('offline.needsSignal')}
        </span>
      </>
    );
  },
);
