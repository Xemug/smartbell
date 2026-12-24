import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useIsDesktop } from '../../../app/useIsDesktop';
import { cx, focusRing } from '../../../ui/cx';
import { iconChevronDown, iconChevronRight } from '../../../ui/icons/glyphs';
import { Icon } from '../../../ui/icons/Icon';
import { KpiDetailDialog } from '../detail/KpiDetailDialog';
import type { BasicReport } from './api';
import { KpiCard } from './KpiCard';
import { KpiChange } from './KpiChange';
import { findKpi, KPI_NUMBER, padCount, type KpiGroup } from './kpis';

/** A category: its pair (done / expected), then its KPIs beside it on web. On a phone the card
 * opens to show them, as M 2334:5573 draws it. */
export function CategoryRow({ group, report }: { group: KpiGroup; report: BasicReport }) {
  const { t } = useTranslation();
  const desktop = useIsDesktop();
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState(false);
  const panel = useId();
  const context = report.category;
  const pair = findKpi(report, group.pair);
  const name = t(`reports.groups.${group.id}.name`, { context });

  // The pair's own detail. On a phone the card opens the category, so its panel holds the button.
  const seeMore = pair && (
    <button
      type="button"
      aria-label={`${t('ui.seeMore')}: ${t(`reports.kpis.${pair.key}`)}`}
      onClick={() => setDetail(true)}
      className={cx(
        'rounded-sm type-label-sm text-primary',
        desktop ? 'after:absolute after:inset-0' : 'min-h-9 px-1',
        focusRing,
      )}
    >
      {desktop ? t('ui.seeMore') : `${t('ui.seeMore')}: ${t(`reports.kpis.${pair.key}`)}`}
    </button>
  );
  const dialog = pair && (
    <KpiDetailDialog open={detail} onOpenChange={setDetail} report={report} kpi={pair} />
  );
  const header = (
    <>
      <span
        className={cx(
          'flex w-24 shrink-0 flex-col items-center justify-center gap-1 p-2 type-label-md',
          group.tone,
        )}
      >
        <Icon icon={group.icon} size={40} />
        {name}
      </span>
      <span className="flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 py-2">
        <span className="flex w-full divide-x text-center text-primary-dark">
          <span className="flex min-w-0 flex-1 flex-col px-1">
            <span className={KPI_NUMBER}>{padCount(pair?.value)}</span>
            <span className="type-body-sm">
              {t(`reports.groups.${group.id}.done`, { context })}
            </span>
          </span>
          <span className="flex min-w-0 flex-1 flex-col px-1">
            <span className={cx(KPI_NUMBER, '!font-normal')}>{padCount(pair?.expected)}</span>
            <span className="type-body-sm">{t(`reports.groups.${group.id}.expected`)}</span>
          </span>
        </span>
        {pair && <KpiChange kpi={pair} />}
        {desktop && seeMore}
      </span>
    </>
  );
  const cards = group.kpis.map((key) => {
    const kpi = findKpi(report, key);
    return kpi && <KpiCard key={key} kpi={kpi} stripe={group.stripe} report={report} />;
  });
  const box = 'flex overflow-hidden rounded-moon-i-sm bg-neutral-1 text-left shadow-moon-sm';

  if (desktop) {
    return (
      <section
        aria-label={name}
        className="grid grid-cols-[minmax(290px,1.3fr)_repeat(3,minmax(0,1fr))] gap-3"
      >
        <div className={cx(box, 'relative hover:shadow-moon-md')}>{header}</div>
        {cards}
        {dialog}
      </section>
    );
  }
  return (
    <section aria-label={name} className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
        className={cx(box, 'w-full', focusRing)}
      >
        {header}
        <Icon
          icon={open ? iconChevronDown : iconChevronRight}
          size={28}
          className="mr-2 shrink-0 self-center text-primary"
        />
      </button>
      <div id={panel} hidden={!open} className="space-y-2 pl-4">
        {seeMore}
        {cards}
        {dialog}
      </div>
    </section>
  );
}
