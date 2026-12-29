import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useActiveRanch } from '../../app/useActiveRanch';
import { cx, focusRing } from '../../ui/cx';
import { iconCow, iconX } from '../../ui/icons/glyphs';
import { Icon } from '../../ui/icons/Icon';
import { ProgressBar } from '../../ui/ProgressBar';
import { useRanchDetail } from './api';
import { bannerValues } from './taskList';

/** Closing hides it for this session only: it is "persistente al momento de abrir sesión". */
const dismissedKey = (ranchId: string) => `smartbell.valueBanner.closed.${ranchId}`;

function readDismissed(ranchId: string): boolean {
  try {
    return window.sessionStorage.getItem(dismissedKey(ranchId)) === '1';
  } catch {
    return false;
  }
}

/**
 * The registration progress banner (v4 §1.9, 3049-9523): registered cows against the declared herd.
 * The frame's money is left out, since profit depends on each farmer's costs (founder, 2026-12-29).
 * Shown until the declared herd is registered; hidden when none was declared.
 */
export function ValueBanner() {
  const { t } = useTranslation();
  const { activeRanch } = useActiveRanch();
  const ranch = useRanchDetail();
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const values = ranch.data
    ? bannerValues(ranch.data.animal_count, ranch.data.target_cow_count ?? null)
    : null;
  if (!values || closedFor === activeRanch.id || readDismissed(activeRanch.id)) return null;

  const close = () => {
    try {
      window.sessionStorage.setItem(dismissedKey(activeRanch.id), '1');
    } catch {
      // Private mode: it still closes for now.
    }
    setClosedFor(activeRanch.id);
  };

  return (
    <section
      aria-labelledby="value-banner-title"
      className="relative flex flex-col gap-3 rounded-moon-i-sm bg-neutral-1 p-4 shadow-sm"
    >
      <button
        type="button"
        onClick={close}
        aria-label={t('tasks.banner.close')}
        className={cx(
          'absolute right-2 top-2 flex size-8 items-center justify-center rounded-full text-error',
          focusRing,
        )}
      >
        <Icon icon={iconX} size={18} />
      </button>
      <h2 id="value-banner-title" className="px-6 text-center type-title-sm text-primary">
        {t('tasks.banner.title')}
      </h2>
      <div className="flex w-fit items-stretch overflow-hidden rounded-moon-i-xs">
        <span className="flex items-center bg-secondary px-3 text-neutral-1">
          <Icon icon={iconCow} size={32} />
        </span>
        <span
          className="flex items-center bg-primary px-3 type-title-md font-bold text-button-text"
          aria-label={t('tasks.banner.registered')}
        >
          {String(values.registered).padStart(3, '0')}
        </span>
      </div>
      <ProgressBar
        label={t('tasks.banner.progress', { declared: values.declared })}
        value={values.registered}
        max={values.declared}
        size="md"
        pin
      />
      <p className="text-primary type-label-lg">
        {t('tasks.banner.count', { registered: values.registered, count: values.declared })}
      </p>
    </section>
  );
}
