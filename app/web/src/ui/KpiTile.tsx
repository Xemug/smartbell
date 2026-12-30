import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { cx, focusRing } from './cx';
import type { Glyph } from './icons/glyphs';
import { Icon } from './icons/Icon';

type KpiTone = 'primary' | 'error' | 'success' | 'info';

interface KpiTileProps {
  label: string;
  /** A disc icon. */
  icon: Glyph;
  tone?: KpiTone;
  /** The stat tile's one number, as text so padding such as `003` survives. */
  value?: string;
  /** The split tile's "NN label" rows, drawn beside the coloured caption. */
  rows?: { value: string; label: string }[];
  /** Says "Ver más" under the rows; the stat tile always does when it opens something. */
  seeMore?: boolean;
  /** A line under the stat tile's number: its date, or why there is none. */
  note?: string;
  /** Puts the stat tile's disc over its number, where the tile is too narrow for both. */
  stacked?: boolean;
  /** Opens the drill-down; the whole tile becomes the button. */
  onClick?: () => void;
  /** The stop of the demo ranch's tour that outlines it. */
  tour?: string;
  className?: string;
}

const tones: Record<KpiTone, string> = {
  primary: 'bg-primary text-button-text',
  error: 'bg-error text-button-text',
  // Figma's white on these two is under AA.
  success: 'bg-alternate text-primary-text',
  info: 'bg-tertiary text-primary-dark',
};

function Frame({
  onClick,
  tour,
  className,
  children,
}: Pick<KpiTileProps, 'onClick' | 'tour' | 'className'> & { children: ReactNode }) {
  const box = cx(
    'flex overflow-hidden rounded-moon-i-sm bg-neutral-1 text-left text-primary-text shadow-moon-sm',
    className,
  );
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      data-tour={tour}
      className={cx(box, focusRing, 'hover:shadow-moon-md')}
    >
      {children}
    </button>
  ) : (
    <div data-tour={tour} className={box}>
      {children}
    </div>
  );
}

// Generic-card: KpiStatCard with `value` (header strip, disc, count), KpiSplitCard with `rows`.
export function KpiTile({
  label,
  icon,
  tone = 'primary',
  value,
  rows,
  seeMore = false,
  stacked = false,
  note,
  onClick,
  tour,
  className,
}: KpiTileProps) {
  const { t } = useTranslation();

  if (rows) {
    return (
      <Frame onClick={onClick} tour={tour} className={className}>
        <span
          className={cx(
            'flex w-28 shrink-0 flex-col items-center justify-center gap-1 p-3 text-center type-label-sm',
            tones[tone],
          )}
        >
          <Icon icon={icon} size={48} />
          {label}
        </span>
        <span className="flex min-w-0 flex-1 flex-col justify-center gap-2 p-3">
          {rows.map((row) => (
            <span key={row.label} className="flex items-baseline gap-2">
              <span className="ramp-kpi">{row.value}</span>
              <span className="type-body-sm text-secondary-text">{row.label}</span>
            </span>
          ))}
          {seeMore && onClick && (
            <span className="type-label-sm text-primary">{t('ui.seeMore')}</span>
          )}
        </span>
      </Frame>
    );
  }

  return (
    <Frame onClick={onClick} tour={tour} className={cx('flex-col', className)}>
      <span className={cx('px-3 py-2 text-center type-label-md', tones[tone])}>{label}</span>
      <span
        className={cx('flex items-center justify-center p-3', stacked ? 'flex-col gap-1' : 'gap-3')}
      >
        <Icon icon={icon} size={48} className="shrink-0" />
        <span className="ramp-kpi">{value}</span>
      </span>
      {note && (
        <span className="px-3 pb-2 text-center text-secondary-text type-body-sm">{note}</span>
      )}
      {onClick && (
        <span className="pb-2 text-center type-label-sm text-primary">{t('ui.seeMore')}</span>
      )}
    </Frame>
  );
}
