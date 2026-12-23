import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useIsDesktop } from '../../app/useIsDesktop';
import { DataTable, type DataTableColumn, type DataTableSort } from '../../ui/DataTable';
import { DateRangeField, type IsoRange } from '../../ui/DateRangeField';
import { toDisplay } from '../../ui/dates';
import { Modal } from '../../ui/Modal';
import { AnimalLink } from './AnimalLink';
import type { Dashboard, Pregnancy } from './api';

interface PregnancyDialogProps {
  board: Dashboard;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** The confirmed pregnancies on their way to calving (M 2512:147176), soonest first. */
export function PregnancyDialog({ board, open, onOpenChange }: PregnancyDialogProps) {
  const { t } = useTranslation();
  const desktop = useIsDesktop();
  const [range, setRange] = useState<IsoRange | null>(null);
  const [sort, setSort] = useState<DataTableSort | null>({ column: 'date', direction: 'asc' });
  const context = board.category;
  const rows = useMemo(
    () =>
      board.pregnancies.filter(({ expected_calving_date: day }) =>
        range ? day !== null && day >= range.from && day <= range.to : true,
      ),
    [board.pregnancies, range],
  );
  const daysLeft = ({ days_to_calving: days }: Pregnancy) => {
    if (days === null) return t('animals.none');
    if (days === 0) return t('dashboard.pregnancy.today');
    return days > 0
      ? t('dashboard.pregnancy.left', { count: days })
      : t('dashboard.pregnancy.past', { count: -days });
  };
  const days = (row: Pregnancy) => (
    <span className="flex flex-col items-start">
      {daysLeft(row)}
      {row.due_now && <strong className="type-label-sm">{t('dashboard.pregnancy.dueNow')}</strong>}
    </span>
  );
  const date = (row: Pregnancy) =>
    row.expected_calving_date ? toDisplay(row.expected_calving_date) : t('animals.none');
  const columns: DataTableColumn<Pregnancy>[] = [
    {
      key: 'id',
      header: t(`animals.columns.id.${context === 'VAQUILLA' ? 'vaquillas' : 'vacas'}`),
      sortValue: (row) => row.control_id,
      cell: (row) => <AnimalLink animal={row} />,
    },
    {
      key: 'date',
      header: t('dashboard.pregnancy.expected'),
      sortValue: (row) => row.expected_calving_date,
      // A phone has no room for a third column, and the days left are what the list is for.
      cell: (row) =>
        desktop || row.days_to_calving === null ? (
          date(row)
        ) : (
          <span className="flex flex-col items-start py-1">
            {date(row)}
            {days(row)}
          </span>
        ),
    },
  ];
  if (desktop) {
    columns.splice(1, 0, {
      key: 'estado',
      header: t('animals.columns.estado'),
      sortValue: (row) => t(`animals.values.repro.${row.repro_state}`),
    });
    columns.push({
      key: 'days',
      header: t('dashboard.pregnancy.days'),
      sortValue: (row) => row.days_to_calving,
      cell: days,
    });
  }
  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        // Opened again, the list is as long as the tile's count.
        if (!next) setRange(null);
        onOpenChange(next);
      }}
      title={t('dashboard.pregnancy.title')}
      description={t('dashboard.pregnancy.count', { count: rows.length, context })}
      className="lg:!max-w-3xl"
    >
      <DateRangeField
        label={t('dashboard.pregnancy.between')}
        value={range}
        onChange={setRange}
        placeholder={t('dashboard.pregnancy.anyDate')}
        className="md:w-80"
      />
      <DataTable
        label={t('dashboard.pregnancy.title')}
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        getRowLabel={(row) => row.control_id}
        isHighlighted={(row) => row.due_now}
        sort={sort}
        onSortChange={setSort}
        empty={
          range ? undefined : (
            <p className="text-center text-secondary-text type-body-md">
              {t('dashboard.pregnancy.none', { context })}
            </p>
          )
        }
      />
    </Modal>
  );
}
