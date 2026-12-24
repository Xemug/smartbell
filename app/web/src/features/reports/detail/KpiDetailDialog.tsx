import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cx } from '../../../ui/cx';
import { toDisplay } from '../../../ui/dates';
import { Modal } from '../../../ui/Modal';
import type { BasicReport, Kpi, KpiKey } from '../overview/api';
import { GROUPS, isMeasured, rangeCounts } from '../overview/kpis';
import { MeasureDialog } from '../overview/MeasureDialog';
import { RangeTable } from '../overview/RangeTable';
import { KpiDetail } from './KpiDetail';

/** The category's colour, along the top (the frames' title bar). */
const TOPS = {
  heat: 'border-t-heat',
  pregnancy: 'border-t-primary',
  calving: 'border-t-primary-dark',
  sick: 'border-t-alternate',
};
const topOf = (key: KpiKey) => {
  const group = GROUPS.find(({ pair, kpis }) => pair === key || kpis.includes(key));
  return group ? TOPS[group.id] : 'border-t-tertiary';
};

interface KpiDetailDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  report: BasicReport;
  kpi: Kpi;
  alternate?: boolean;
  onAlternateChange?: (alternate: boolean) => void;
}

/** A KPI's detail (W 1129:42798, 1138:43008, 1148:43596, 1148:42886). With a distribution, each
 * range opens the list of its animals over it, and closing the list comes back here. */
export function KpiDetailDialog({
  open,
  onOpenChange,
  report,
  kpi,
  ...unit
}: KpiDetailDialogProps) {
  const { t } = useTranslation();
  const [list, setList] = useState<{ open: boolean; range: string | null; opened: number }>({
    open: false,
    range: null,
    opened: 0,
  });
  // With nobody behind the number there is no list to open. An average of zero still has its animals.
  const measured = isMeasured(kpi) && rangeCounts(kpi).everyone > 0 ? kpi : null;
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={t(`reports.kpis.${kpi.key}`, { context: report.category })}
      description={`${toDisplay(report.period.start)} – ${toDisplay(report.period.end)}`}
      className={cx('border-t-8', topOf(kpi.key), measured ? 'lg:!max-w-6xl' : 'lg:!max-w-4xl')}
    >
      <div className="flex flex-col gap-4 lg:flex-row">
        <div className="min-w-0 flex-1">
          <KpiDetail report={report} kpi={kpi} {...unit} />
        </div>
        {measured && (
          <RangeTable
            report={report}
            kpi={measured}
            onPick={(range) => setList({ open: true, range, opened: list.opened + 1 })}
            className="shrink-0 self-start lg:w-64"
          />
        )}
      </div>
      {measured && (
        <MeasureDialog
          // A new list each time, on the range tapped: inside, another may have been picked.
          key={list.opened}
          open={list.open}
          onOpenChange={(next) => setList({ ...list, open: next })}
          report={report}
          kpi={measured}
          initialRange={list.range}
        />
      )}
    </Modal>
  );
}
