import type { ReactNode } from 'react';

import { cx, focusRing } from '../../ui/cx';
import type { Glyph } from '../../ui/icons/glyphs';
import { Icon } from '../../ui/icons/Icon';

const tones = {
  alert: 'border-r border-error bg-neutral-1',
  dark: 'bg-primary-dark',
  milk: 'bg-secondary',
} as const;

interface BoardRowProps {
  /** Names the row for screen readers. */
  label: string;
  icon: ReactNode;
  tone: keyof typeof tones;
  /** The stop of the demo ranch's tour that outlines it. */
  tour?: string;
  /** One `BoardRowButton` per count. */
  children: ReactNode;
}

/** The phone board's count row: the icon's block, then what is counted. */
export function BoardRow({ label, icon, tone, tour, children }: BoardRowProps) {
  return (
    <div
      role="group"
      aria-label={label}
      data-tour={tour}
      className="flex overflow-hidden rounded-moon-i-xs bg-neutral-1 text-primary-dark shadow-moon-sm"
    >
      <span className={cx('flex w-16 shrink-0 items-center justify-center', tones[tone])}>
        {icon}
      </span>
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
}

interface BoardRowButtonProps {
  value: string;
  /** Without it the count isn't known yet, so there is nothing to open. */
  onClick: (() => void) | undefined;
  children: ReactNode;
}

export function BoardRowButton({ value, onClick, children }: BoardRowButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={cx(
        'flex min-h-11 items-center gap-2 px-3 py-1 text-left enabled:hover:bg-secondary-background',
        focusRing,
        'focus-visible:ring-inset focus-visible:ring-offset-0',
      )}
    >
      <span className="min-w-12 shrink-0 tabular-nums type-headline-sm">{value}</span>{' '}
      <span className="min-w-0 type-body-md">{children}</span>
    </button>
  );
}

/** The web board's tall card: a pink caption and the disc, over its own counts. */
export function BoardCard({
  label,
  icon,
  tour,
  children,
}: {
  label: string;
  icon: Glyph;
  tour?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      data-tour={tour}
      className="flex flex-1 flex-col overflow-hidden rounded-moon-i-sm bg-neutral-1 text-primary-text shadow-moon-sm"
    >
      <span className="bg-heat px-3 py-2 text-center text-button-text type-label-md">{label}</span>
      <span className="flex justify-center p-3">
        <Icon icon={icon} size={56} />
      </span>
      {children}
    </div>
  );
}
