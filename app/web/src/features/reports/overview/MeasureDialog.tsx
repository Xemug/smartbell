import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { useBackHere } from '../../../app/backTo';
import { useIsDesktop } from '../../../app/useIsDesktop';
import { Button } from '../../../ui/Button';
import { cx, focusRing } from '../../../ui/cx';
import { DataTable, type DataTableColumn, type DataTableSort } from '../../../ui/DataTable';
import { toDisplay } from '../../../ui/dates';
import { iconCow, iconHeifer } from '../../../ui/icons/glyphs';
import { Icon } from '../../../ui/icons/Icon';
import { Modal } from '../../../ui/Modal';
import { Select } from '../../../ui/Select';
import { ANIMALS_PATH } from '../../animals/list/AnimalListPage';
import { useGroupName } from '../../animals/list/useGroupName';
import { KpiDetail } from '../detail/KpiDetail';
import type { BasicReport, Kpi } from './api';
import { formatNumber, rangeCounts, type MeasuredKpi } from './kpis';
import { RangeTable } from './RangeTable';

interface Row {
  id: string;
  animal: BasicReport['animals'][number];
  value: number;
  on: string | null;
}

const PAGE_SIZES = [10, 25, 50, 100];
/** The dropdown's "every range": its options need a value, and null isn't one. */
const ALL = 'all';

interface MeasureDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  report: BasicReport;
  kpi: Kpi & { key: MeasuredKpi };
  /** The range picked in the KPI's detail (null: every one). Left out where it opens by itself. */
  initialRange?: string | null;
}

/** The animals behind an average, best first: how many are in each range, and which ones. */
export function MeasureDialog({
  open,
  onOpenChange,
  report,
  kpi,
  initialRange,
}: MeasureDialogProps) {
  const { t } = useTranslation();
  const [range, setRange] = useState<string | null>(initialRange ?? null);
  const [trend, setTrend] = useState(false);
  const [sort, setSort] = useState<DataTableSort | null>({ column: 'value', direction: 'asc' });
  const groupName = useGroupName();
  const desktop = useIsDesktop();
  const backHere = useBackHere();

  const heifers = report.category === 'VAQUILLA';
  // Days counted to the period's end, by range; the others count services, each with its date.
  const dayRanges = kpi.key === 'dim' || kpi.key === 'days_open';
  // Opened from its detail, the trend is one tap back.
  const offersTrend = dayRanges && initialRange === undefined;
  const rows = useMemo(() => {
    const animals = new Map(report.animals.map((animal) => [animal.id, animal]));
    return kpi.distribution
      .filter((bucket) => range === null || bucket.label === range)
      .flatMap((bucket) => bucket.measures)
      .flatMap((measure): Row[] => {
        const animal = animals.get(measure.animal_id);
        // A cow can have several services in the period, so her id alone doesn't name a row.
        return animal
          ? [{ id: `${animal.id} ${measure.on}`, animal, value: measure.value, on: measure.on }]
          : [];
      });
  }, [report.animals, kpi.distribution, range]);

  const dash = t('animals.none');
  const stateOf = ({ animal }: Row) =>
    animal.removed
      ? t('reports.measures.removed')
      : animal.repro_state
        ? t(`animals.values.repro.${animal.repro_state}`)
        : animal.lactation_state
          ? t(`animals.lactation.${animal.lactation_state}`)
          : dash;
  const groupOf = ({ animal }: Row) => (animal.removed ? dash : groupName(animal.group_id));

  const columns: DataTableColumn<Row>[] = [
    {
      key: 'id',
      header: t(`animals.columns.id.${heifers ? 'vaquillas' : 'vacas'}`),
      width: dayRanges ? 'w-[35%] md:w-[20%]' : 'w-[15%]',
      sortValue: (row) => row.animal.control_id,
      cell: (row) => (
        <Link
          to={`${ANIMALS_PATH}/${row.animal.id}`}
          state={backHere}
          className={cx(
            'inline-flex items-center gap-2 rounded-sm align-middle underline underline-offset-2',
            focusRing,
          )}
        >
          <Icon
            icon={heifers ? iconHeifer : iconCow}
            size={28}
            className="hidden text-secondary-text md:block"
          />
          {row.animal.control_id}
        </Link>
      ),
    },
    {
      key: 'raza',
      header: t('animals.columns.raza'),
      hideOnMobile: true,
      width: dayRanges ? 'w-[20%]' : 'w-[15%]',
      sortValue: (row) => t(`animals.values.raza.${row.animal.breed}`),
    },
    {
      key: 'estado',
      header: t('animals.columns.estado'),
      // A phone has room for three columns: DEL needs the state, the others the service's date.
      hideOnMobile: !dayRanges,
      width: dayRanges ? 'w-[37%] md:w-[22%]' : 'w-[17%]',
      sortValue: stateOf,
    },
    {
      key: 'value',
      header: t(`reports.measures.${kpi.key}.value`),
      align: 'right',
      width: dayRanges ? 'w-[28%] md:w-[13%]' : 'w-[17%]',
      sortValue: (row) => row.value,
      cell: (row) => formatNumber(row.value, 0),
    },
    // Only a service has a date.
    ...(dayRanges || kpi.key === 'lactation_distribution'
      ? []
      : [
          {
            key: 'on',
            header: t('reports.measures.on'),
            width: 'w-[16%]',
            sortValue: (row: Row) => row.on,
            cell: (row: Row) => (row.on ? toDisplay(row.on) : dash),
          },
        ]),
    {
      key: 'grupo',
      header: t('animals.columns.grupo'),
      hideOnMobile: true,
      sortValue: groupOf,
    },
  ];

  const period = `${toDisplay(report.period.start)} – ${toDisplay(report.period.end)}`;
  const { ranges, everyone } = rangeCounts(kpi);

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={t(`reports.measures.${kpi.key}.title`)}
      description={
        dayRanges
          ? t('reports.herd', { day: toDisplay(report.period.end) })
          : `${range === null ? '' : `${t(`reports.measures.${kpi.key}.value`)}: ${range} · `}${period}`
      }
      // One size whatever the range, so picking another one moves nothing.
      className="h-[min(52rem,calc(100dvh-2rem))] lg:!max-w-6xl"
    >
      <div className={cx('flex min-h-0 flex-1 flex-col gap-4', !dayRanges && 'lg:flex-row')}>
        {dayRanges ? (
          <div className="flex shrink-0 flex-wrap items-end justify-between gap-2">
            <Select
              label={t(`reports.measures.${kpi.key}.range`)}
              className="min-w-0 flex-1 basis-60 md:max-w-80"
              value={range ?? ALL}
              onChange={(value) => setRange(value === ALL ? null : value)}
              options={[
                {
                  value: ALL,
                  label: t('reports.measures.allRanges', {
                    count: everyone,
                    context: report.category,
                  }),
                },
                ...ranges.map(({ label, count }) => ({
                  value: label,
                  label: t('reports.measures.range', {
                    range: label,
                    count,
                    context: report.category,
                  }),
                  disabled: count === 0,
                })),
              ]}
            />
            {offersTrend && (
              <Button variant="outline" onClick={() => setTrend(true)}>
                {t('reports.detail.seeTrend')}
              </Button>
            )}
          </div>
        ) : (
          // A phone has just left these ranges in the detail, a tap back: the room is for the list.
          desktop && (
            <RangeTable
              report={report}
              kpi={kpi}
              selected={range}
              onPick={setRange}
              className="w-72 shrink-0 self-start"
            />
          )
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <DataTable
            label={t(`reports.measures.${kpi.key}.title`)}
            columns={columns}
            rows={rows}
            getRowId={(row) => row.id}
            getRowLabel={(row) => row.animal.control_id}
            fill
            pageSizes={PAGE_SIZES}
            sort={sort}
            onSortChange={setSort}
            empty={
              <p className="text-center type-body-md text-secondary-text">{t('reports.noData')}</p>
            }
          />
        </div>
      </div>
      {offersTrend && (
        <Modal
          open={trend}
          onOpenChange={setTrend}
          title={t(`reports.kpis.${kpi.key}`, { context: report.category })}
          description={period}
          className="lg:!max-w-3xl"
        >
          <KpiDetail report={report} kpi={kpi} />
        </Modal>
      )}
    </Modal>
  );
}
