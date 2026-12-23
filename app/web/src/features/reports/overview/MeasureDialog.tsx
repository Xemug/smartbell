import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import type { components } from '../../../api/schema';
import { useIsDesktop } from '../../../app/useIsDesktop';
import { cx, focusRing } from '../../../ui/cx';
import { DataTable, type DataTableColumn, type DataTableSort } from '../../../ui/DataTable';
import { toDisplay } from '../../../ui/dates';
import { iconCow, iconHeifer } from '../../../ui/icons/glyphs';
import { Icon } from '../../../ui/icons/Icon';
import { Modal } from '../../../ui/Modal';
import { Select } from '../../../ui/Select';
import { ANIMALS_PATH } from '../../animals/list/AnimalListPage';
import { useGroups } from '../../animals/list/api';
import type { BasicReport, Kpi } from './api';
import { formatNumber, type MeasuredKpi } from './kpis';

type Band = components['schemas']['Band'];

interface Row {
  id: string;
  animal: BasicReport['animals'][number];
  value: number;
  on: string | null;
}

const bandStripes: Record<Band, string> = {
  EXCELENTE: 'bg-success',
  BUENO: 'bg-alternate',
  ACEPTABLE: 'bg-warning',
  MALO: 'bg-error',
};

/** The colour of each range. Days follow the card's own scale; services, the founder's table. */
const BANDS: Partial<Record<MeasuredKpi, Record<string, Band>>> = {
  days_to_first_service: {
    '<70': 'EXCELENTE',
    '70-75': 'BUENO',
    '75-80': 'BUENO',
    '80-90': 'ACEPTABLE',
    '>90': 'MALO',
  },
  services_per_conception: { '1': 'EXCELENTE', '2': 'BUENO', '3': 'ACEPTABLE', '4': 'ACEPTABLE' },
};

const PAGE_SIZES = [10, 25, 50, 100];
/** The dropdown's "every range": its options need a value, and null isn't one. */
const ALL = 'all';

const animalCount = (measures: { animal_id: string }[]) =>
  new Set(measures.map((measure) => measure.animal_id)).size;

interface MeasureDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  report: BasicReport;
  kpi: Kpi & { key: MeasuredKpi };
}

/** The animals behind an average, best first: how many are in each range, and which ones. */
export function MeasureDialog({ open, onOpenChange, report, kpi }: MeasureDialogProps) {
  const { t } = useTranslation();
  const [range, setRange] = useState<string | null>(null);
  const [sort, setSort] = useState<DataTableSort | null>({ column: 'value', direction: 'asc' });
  const list = useRef<HTMLDivElement>(null);
  const groups = useGroups();
  const desktop = useIsDesktop();

  const heifers = report.category === 'VAQUILLA';
  const dim = kpi.key === 'dim';
  // On a phone the ranges' own table takes most of the window, so the two scroll as one.
  const fill = dim || desktop;
  const everyone = kpi.distribution.flatMap((bucket) => bucket.measures);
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
  const groupOf = ({ animal }: Row) => {
    if (animal.removed) return dash;
    // No group is the General potrero (domain-model §7).
    if (!animal.group_id) return t('animals.values.grupo.GENERAL');
    const group = groups.data?.find((g) => g.id === animal.group_id);
    if (!group) return dash;
    return group.preset ? t(`animals.values.grupo.${group.preset}`) : group.name;
  };

  const columns: DataTableColumn<Row>[] = [
    {
      key: 'id',
      header: t(`animals.columns.id.${heifers ? 'vaquillas' : 'vacas'}`),
      width: dim ? 'w-[35%] md:w-[20%]' : 'w-[15%]',
      sortValue: (row) => row.animal.control_id,
      cell: (row) => (
        <Link
          to={`${ANIMALS_PATH}/${row.animal.id}`}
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
      width: dim ? 'w-[20%]' : 'w-[15%]',
      sortValue: (row) => t(`animals.values.raza.${row.animal.breed}`),
    },
    {
      key: 'estado',
      header: t('animals.columns.estado'),
      // A phone has room for three columns: DEL needs the state, the others the service's date.
      hideOnMobile: !dim,
      width: dim ? 'w-[37%] md:w-[22%]' : 'w-[17%]',
      sortValue: stateOf,
    },
    {
      key: 'value',
      header: t(`reports.measures.${kpi.key}.value`),
      align: 'right',
      width: dim ? 'w-[28%] md:w-[13%]' : 'w-[17%]',
      sortValue: (row) => row.value,
      cell: (row) => formatNumber(row.value, 0),
    },
    ...(dim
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

  const pick = (next: string | null) => {
    setRange(next);
    // On a phone the list is under the ranges, off the screen.
    list.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  };
  const options: { label: string | null; count: number }[] = kpi.distribution.map((bucket) => ({
    label: bucket.label,
    count: animalCount(bucket.measures),
  }));
  const everyoneOption = { label: null, count: animalCount(everyone) };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={t(`reports.measures.${kpi.key}.title`)}
      description={
        dim
          ? t('reports.herd', { day: toDisplay(report.period.end) })
          : `${toDisplay(report.period.start)} – ${toDisplay(report.period.end)}`
      }
      // One size whatever the range, so picking another one moves nothing.
      className="h-[min(52rem,calc(100dvh-2rem))] lg:!max-w-6xl"
    >
      <div
        className={cx(
          'flex min-h-0 flex-1 flex-col gap-4',
          !dim && 'overflow-y-auto lg:flex-row lg:overflow-visible',
        )}
      >
        {dim ? (
          <Select
            label={t('reports.measures.dim.range')}
            className="shrink-0 md:w-80"
            value={range ?? ALL}
            onChange={(value) => pick(value === ALL ? null : value)}
            options={[
              { value: ALL, label: t('reports.measures.dim.all', { count: everyoneOption.count }) },
              ...options.map(({ label, count }) => ({
                value: label ?? ALL,
                label: t('reports.measures.dim.option', { range: label, count }),
                disabled: count === 0,
              })),
            ]}
          />
        ) : (
          <table
            aria-label={t('reports.measures.ranges')}
            className="w-full shrink-0 self-start bg-neutral-1 text-center lg:w-72"
          >
            <thead className="bg-primary-text text-button-text">
              <tr>
                <th scope="col" className="h-10 px-2 type-label-md">
                  {t('reports.measures.count', { context: report.category })}
                </th>
                <th scope="col" className="h-10 px-2 type-label-md">
                  {t(`reports.measures.${kpi.key}.value`)}
                </th>
              </tr>
            </thead>
            <tbody>
              {[...options, everyoneOption].map(({ label, count }) => {
                const band = label === null ? undefined : (BANDS[kpi.key]?.[label] ?? 'MALO');
                return (
                  <tr
                    key={label}
                    className={cx('h-10 border-b type-body-md', range === label && 'bg-primary-10')}
                  >
                    <td className="relative">
                      {/* Not a border: a table draws half of it outside, past the header. */}
                      {band && (
                        <span
                          aria-hidden
                          className={cx('absolute inset-y-0 left-0 w-2', bandStripes[band])}
                        />
                      )}
                      {count || '–'}
                    </td>
                    <td>
                      {count > 0 ? (
                        <button
                          type="button"
                          aria-pressed={range === label}
                          onClick={() => pick(label)}
                          className={cx(
                            'min-h-9 min-w-16 rounded-sm text-primary underline underline-offset-2',
                            focusRing,
                          )}
                        >
                          {label ?? t('reports.measures.all')}
                        </button>
                      ) : (
                        (label ?? t('reports.measures.all'))
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div ref={list} className={cx('flex min-w-0 flex-col', fill && 'min-h-0 flex-1')}>
          <DataTable
            label={t(`reports.measures.${kpi.key}.title`)}
            columns={columns}
            rows={rows}
            getRowId={(row) => row.id}
            getRowLabel={(row) => row.animal.control_id}
            fill={fill}
            pageSizes={PAGE_SIZES}
            sort={sort}
            onSortChange={setSort}
            empty={
              <p className="text-center type-body-md text-secondary-text">{t('reports.noData')}</p>
            }
          />
        </div>
      </div>
    </Modal>
  );
}
