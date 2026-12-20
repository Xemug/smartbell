import { useMutationState } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { cx, focusRing } from '../ui/cx';
import { iconAlertTriangle, iconClock } from '../ui/icons/glyphs';
import { Icon } from '../ui/icons/Icon';
import { Modal } from '../ui/Modal';
import type { QueuedVariables } from './queue';
import { refusalReason } from './queue';
import { WriteRefused } from './errors';
import { refusedWrites, useRefusedWrites } from './refused';
import { useDeviceStorageFailing } from './storage';
import { kindFor } from './writes';

/** The writes still waiting to be sent, each named in words. */
function usePendingWrites(): { id: string; label: string }[] {
  return useMutationState({
    filters: {
      status: 'pending',
      predicate: (mutation) => !!kindFor(mutation.options.mutationKey),
    },
    select: (mutation) => {
      const vars = mutation.state.variables as QueuedVariables;
      return { id: vars.id, label: kindFor(mutation.options.mutationKey)?.describe(vars) ?? '' };
    },
  });
}

/**
 * The header's "N pendientes" chip, shown while the queue holds writes or the server refused
 * some (docs/spikes/offline.md §3.4–3.5). It opens the list: pending writes go out on their own;
 * refused ones say why and can be discarded.
 */
export function PendingWritesChip() {
  const { t } = useTranslation();
  const pending = usePendingWrites();
  const refused = useRefusedWrites();
  const storageFailing = useDeviceStorageFailing();
  const [open, setOpen] = useState(false);
  if (!pending.length && !refused.length) return null;
  // Pending writes only in memory outrank refusals: closing the app would lose them.
  const unstored = storageFailing && pending.length > 0;
  const warn = unstored || refused.length > 0;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cx(
          'inline-flex h-8 shrink-0 items-center gap-1 rounded-moon-i-sm px-2 type-label-sm',
          warn ? 'bg-error text-button-text' : 'bg-neutral-1 text-primary-text',
          focusRing,
        )}
      >
        <Icon icon={warn ? iconAlertTriangle : iconClock} size={16} />
        {unstored
          ? t('offline.chipUnstored', { count: pending.length })
          : warn
            ? t('offline.chipRefused', { count: refused.length })
            : t('offline.chipPending', { count: pending.length })}
      </button>
      <Modal open={open} onOpenChange={setOpen} title={t('offline.panelTitle')} closeButton>
        <div className="flex flex-col gap-6">
          {unstored && <Banner tone="error">{t('offline.storageBanner')}</Banner>}
          {pending.length > 0 && (
            <section aria-labelledby="offline-pending" className="flex flex-col gap-2">
              <h3 id="offline-pending" className="type-title-sm text-primary-text">
                {t('offline.pendingTitle')}
              </h3>
              <p className="type-body-sm text-secondary-text">{t('offline.pendingHint')}</p>
              <ul className="flex flex-col gap-1">
                {pending.map((item) => (
                  <li key={item.id} className="flex items-center gap-2 type-body-md">
                    <Icon icon={iconClock} size={16} className="shrink-0 text-secondary-text" />
                    {item.label}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {refused.length > 0 && (
            <section aria-labelledby="offline-refused" className="flex flex-col gap-2">
              <h3 id="offline-refused" className="type-title-sm text-primary-text">
                {t('offline.refusedTitle')}
              </h3>
              <p className="type-body-sm text-secondary-text">{t('offline.refusedHint')}</p>
              <ul className="flex flex-col gap-3">
                {refused.map((item) => (
                  <li key={item.id} className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="type-body-md text-primary-text">{item.label}</p>
                      <p className="type-body-sm text-error">
                        {refusalReason(new WriteRefused(0, item.code, item.detail))}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t('offline.discardLabel', { what: item.label })}
                      onClick={() => refusedWrites.discard(item.id)}
                    >
                      {t('offline.discard')}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!pending.length && !refused.length && <p>{t('offline.empty')}</p>}
        </div>
      </Modal>
    </>
  );
}
