import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { useBackTo } from '../../app/backTo';
import { isRefused } from '../../offline/errors';
import { cx, focusRing } from '../../ui/cx';
import { toDisplay } from '../../ui/dates';
import { iconChevronRight } from '../../ui/icons/glyphs';
import { Icon } from '../../ui/icons/Icon';
import { formatPrice } from './format';
import { PRICES_PATH } from './paths';
import { priceOn, useMilkPrices } from './prices';

/** "Precio de la leche" on the milk section: today's price per litre, opening the price log.
 * Render it only for FINANCES. */
export function PriceSummary({ today }: { today: string }) {
  const { t } = useTranslation();
  const opened = useBackTo();
  const prices = useMilkPrices();
  // A refused read (a permission lost) hides what was read before.
  const data = isRefused(prices) ? undefined : prices.data;
  const current = data && priceOn(data, today);
  const detail = current
    ? t('milk.price.sinceDay', { date: toDisplay(current.effective_on) })
    : data
      ? t('milk.price.none')
      : prices.isError || prices.isPaused // Paused: no signal, and never read here.
        ? t('milk.price.errors.load')
        : '';

  return (
    <Link
      to={PRICES_PATH}
      state={opened}
      className={cx(
        'flex items-center gap-3 rounded-moon-i-sm bg-neutral-1 p-4 text-primary-text shadow-moon-sm',
        focusRing,
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="type-label-md">{t('milk.price.title')}</span>
        <span className="type-body-sm text-secondary-text">{detail}</span>
      </span>
      <span className="type-title-md text-primary">
        {current ? t('milk.price.perLiter', { price: formatPrice(current.price_per_liter) }) : '–'}
      </span>
      <Icon icon={iconChevronRight} size={24} className="shrink-0 text-primary" />
    </Link>
  );
}
