import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { cx, focusRing } from '../ui/cx';
import { iconAlertTriangle, iconClock, type Glyph } from '../ui/icons/glyphs';
import { Icon } from '../ui/icons/Icon';
import { Modal } from '../ui/Modal';
import { refusalReason } from './queue';
import { WriteRefused } from './errors';
import { refusedWrites, useRefusedWrites } from './refused';
import { useDeviceStorageFailing } from './storage';
import { discardPendingWrite, usePendingWrites } from './usePendingWrites';

function Count({ icon, count }: { icon: Glyph; count: number }) {
  return (
    <span className="inline-flex items-center gap-1">
      <Icon icon={icon} size={16} />
      {count}
    </span>
  );
}

/**
 * The header's "N pendientes" chip, shown while the queue holds writes or the server refused
 * some (docs/spikes/offline.md §3.4–3.5), with both counts if there are both. It opens the list:
 * pending writes go out on their own; refused ones say why. Either can be discarded, once confirmed.
 * Under 480 px both counts show as icons and numbers only; the label keeps the words.
 */
export function PendingWritesChip() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const pending = usePendingWrites();
  const refused = useRefusedWrites();
  const storageFailing = useDeviceStorageFailing();
  const [open, setOpen] = useState(false);
  const [discarding, setDiscarding] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const afterDiscard = useRef<HTMLElement | null>(null);
  if (!pending.length && !refused.length) return null;
  // Pending writes only in memory outrank refusals: closing the app would lose them.
  const unstored = storageFailing && pending.length > 0;
  const warn = unstored || refused.length > 0;
  const both = !unstored && pending.length > 0 && refused.length > 0;
  const words = unstored
    ? t('offline.chipUnstored', { count: pending.length })
    : [
        pending.length > 0 && t('offline.chipPending', { count: pending.length }),
        refused.length > 0 && t('offline.chipRefused', { count: refused.length }),
      ]
        .filter(Boolean)
        .join(' · ');
  // Gone from the lists if it was sent while the user was being asked.
  const asked = [...pending, ...refused].find((item) => item.id === discarding);
  const ask = (id: string) => {
    afterDiscard.current = null;
    setDiscarding(id);
  };
  const discard = (id: string) => {
    // Its button goes with it.
    afterDiscard.current = panel.current;
    if (pending.length + refused.length === 1) setOpen(false);
    setDiscarding(null);
    // Both: it may have been refused while the user was being asked.
    discardPendingWrite(client, id);
    refusedWrites.discard(id);
  };
  const discardButton = (item: { id: string; label: string }) => (
    <Button
      variant="ghost"
      size="sm"
      aria-label={t('offline.discardLabel', { what: item.label })}
      onClick={() => ask(item.id)}
    >
      {t('offline.discard')}
    </Button>
  );
  return (
    <>
      <button
        type="button"
        aria-label={words}
        onClick={() => setOpen(true)}
        className={cx(
          'inline-flex h-8 shrink-0 items-center gap-1 rounded-moon-i-sm px-2 type-label-sm',
          warn ? 'bg-error text-button-text' : 'bg-neutral-1 text-primary-text',
          focusRing,
        )}
      >
        {/* On a phone both in words would leave no room for the ranch's name. */}
        <span className={cx('inline-flex items-center gap-1', both && 'max-[479px]:hidden')}>
          <Icon icon={warn ? iconAlertTriangle : iconClock} size={16} />
          {words}
        </span>
        {both && (
          <span className="inline-flex items-center gap-2 min-[480px]:hidden">
            <Count icon={iconClock} count={pending.length} />
            <Count icon={iconAlertTriangle} count={refused.length} />
          </span>
        )}
      </button>
      <Modal open={open} onOpenChange={setOpen} title={t('offline.panelTitle')} closeButton>
        <div ref={panel} tabIndex={-1} className="flex flex-col gap-6 outline-none">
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
                    <span className="min-w-0 flex-1">{item.label}</span>
                    {discardButton(item)}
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
                    {discardButton(item)}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!pending.length && !refused.length && <p>{t('offline.empty')}</p>}
        </div>
        {asked && (
          <ConfirmDialog
            open
            danger
            onOpenChange={() => setDiscarding(null)}
            returnFocus={afterDiscard}
            title={t('offline.discardLabel', { what: asked.label })}
            description={t('offline.discardBody')}
            confirmLabel={t('offline.discard')}
            onConfirm={() => discard(asked.id)}
          />
        )}
      </Modal>
    </>
  );
}
