import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import type { components } from '../../../api/schema';
import { Chip } from '../../../ui/Chip';
import { cx, focusRing } from '../../../ui/cx';
import { DataTable, type DataTableColumn, type DataTableSort } from '../../../ui/DataTable';
import { toDisplay } from '../../../ui/dates';
import { iconCow, iconHeifer } from '../../../ui/icons/glyphs';
import { Icon } from '../../../ui/icons/Icon';
import { Modal } from '../../../ui/Modal';
import { ANIMALS_PATH } from '../../animals/list/AnimalListPage';
import { useGroups } from '../../animals/list/api';
import type { BasicReport, Kpi } from './api';
import { formatNumber, padCount, type MeasuredKpi } from './kpis';

type Band = components['schemas']['Band'];

interface Row {
  id: string;
  animal: BasicReport['animals'][number];
  value: number;
  on: string | null;
}

const bandStripes: Record<Band, string> = {
  EXCELENTE: 'border-l-success',
  BUENO: 'border-l-alternate',
  ACEPTABLE: 'border-l-warning',
  MALO: 'border-l-error',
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

  const heifers = report.category === 'VAQUILLA';
  const dim = kpi.key === 'dim';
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
      sortValue: (row) => t(`animals.values.raza.${row.animal.breed}`),
    },
    {
      key: 'estado',
      header: t('animals.columns.estado'),
      // A phone has room for three columns: DEL needs the state, the others the service's date.
      hideOnMobile: !dim,
      sortValue: stateOf,
    },
    {
      key: 'value',
      header: t(`reports.measures.${kpi.key}.value`),
      align: 'right',
      sortValue: (row) => row.value,
      cell: (row) => formatNumber(row.value, 0),
    },
    ...(dim
      ? []
      : [
          {
            key: 'on',
            header: t('reports.measures.on'),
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
      className="lg:!max-w-5xl"
    >
      <div className={cx('flex flex-col gap-4', !dim && 'lg:flex-row lg:items-start')}>
        {dim ? (
          <div
            role="group"
            aria-label={t('reports.measures.ranges')}
            className="flex flex-wrap gap-2"
          >
            {[everyoneOption, ...options].map(({ label, count }) => (
              <Chip
                key={label}
                selected={range === label}
                onClick={() => pick(label)}
                className="!border-neutral-2 aria-pressed:!border-primary"
              >
                {label ?? t('reports.measures.all')}
                <span>{padCount(count)}</span>
              </Chip>
            ))}
          </div>
        ) : (
          <table
            aria-label={t('reports.measures.ranges')}
            className="w-full shrink-0 bg-neutral-1 text-center lg:w-72"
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
                    className={cx(
                      'h-10 border-b border-l-8 type-body-md',
                      band ? bandStripes[band] : 'border-l-transparent',
                      range === label && 'bg-primary-10',
                    )}
                  >
                    <td>{count || '–'}</td>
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
        <div ref={list} className="min-w-0 flex-1">
          <DataTable
            label={t(`reports.measures.${kpi.key}.title`)}
            columns={columns}
            rows={rows}
            getRowId={(row) => row.id}
            getRowLabel={(row) => row.animal.control_id}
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
