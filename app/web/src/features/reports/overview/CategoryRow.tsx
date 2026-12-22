import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useIsDesktop } from '../../../app/useIsDesktop';
import { cx, focusRing } from '../../../ui/cx';
import { iconChevronDown, iconChevronRight } from '../../../ui/icons/glyphs';
import { Icon } from '../../../ui/icons/Icon';
import type { BasicReport } from './api';
import { KpiCard, KpiChange } from './KpiCard';
import { findKpi, KPI_NUMBER, padCount, type KpiGroup } from './kpis';

/** A category: its pair (done / expected), then its KPIs beside it on web. On a phone the card
 * opens to show them, as M 2334:5573 draws it. */
export function CategoryRow({ group, report }: { group: KpiGroup; report: BasicReport }) {
  const { t } = useTranslation();
  const desktop = useIsDesktop();
  const [open, setOpen] = useState(false);
  const panel = useId();
  const context = report.category;
  const pair = findKpi(report, group.pair);
  const name = t(`reports.groups.${group.id}.name`, { context });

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
      </span>
    </>
  );
  const cards = group.kpis.map((key) => {
    const kpi = findKpi(report, key);
    return kpi && <KpiCard key={key} kpi={kpi} stripe={group.stripe} category={context} />;
  });
  const box = 'flex overflow-hidden rounded-moon-i-sm bg-neutral-1 text-left shadow-moon-sm';

  if (desktop) {
    return (
      <section
        aria-label={name}
        className="grid grid-cols-[minmax(290px,1.3fr)_repeat(3,minmax(0,1fr))] gap-3"
      >
        <div className={box}>{header}</div>
        {cards}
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
        {cards}
      </div>
    </section>
  );
}
