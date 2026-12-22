import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { useActiveRanch } from '../../../app/useActiveRanch';
import { NotOnDevice } from '../../../offline/NotOnDevice';
import { useOnline } from '../../../offline/useOnline';
import { Banner } from '../../../ui/Banner';
import { Button } from '../../../ui/Button';
import { ConfirmDialog } from '../../../ui/ConfirmDialog';
import { cx, focusRing } from '../../../ui/cx';
import { DataTable } from '../../../ui/DataTable';
import { IconButton } from '../../../ui/IconButton';
import { iconTrash } from '../../../ui/icons/glyphs';
import { todayIso, toDisplay } from '../../../ui/dates';
import { Tabs } from '../../../ui/Tabs';
import { useSnackbar } from '../../../ui/useSnackbar';
import { CowProduction } from '../../milk/CowProduction';
import { ANIMALS_PATH } from '../list/AnimalListPage';
import {
  useDeleteEvent,
  type AnimalDetail,
  type AnimalEvent,
  type BullService,
  type CowMilk,
} from './api';
import { Bitacora } from './Bitacora';
import {
  dietHistory,
  weighings,
  type BitacoraFilter,
  type Diet,
  recordTabs,
  type RecordTab,
  type Weighing,
} from './profileFacts';

interface RecordsPanelProps {
  animal: AnimalDetail;
  events: AnimalEvent[];
  milk: CowMilk | undefined;
  /** A bull's services; undefined while loading or for a cow. */
  services: BullService[] | undefined;
  servicesFailed: boolean;
  /** No signal, and his services were never saved on the device. */
  servicesMissing?: boolean;
  /** False when the user may not see litres (no REPORTS_VIEW). */
  milkVisible: boolean;
  /** Her milk stats failed to load (not the same as none logged). */
  milkFailed?: boolean;
  /** No signal, and her milk stats were never saved on the device. */
  milkMissing?: boolean;
  tab: RecordTab;
  onTabChange: (tab: RecordTab) => void;
  filter: BitacoraFilter;
  onFilterChange: (filter: BitacoraFilter) => void;
  /** Opens the diet change form from the diet history (V 4027-10314); null when not allowed. */
  onRecordDiet?: (() => void) | null;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col rounded-moon-i-xs bg-neutral-1 p-3 shadow-moon-sm">
      <span className="text-secondary-text type-label-sm">{label}</span>
      <span className="type-title-sm">{value}</span>
    </div>
  );
}

function Production({
  animal,
  milk,
  visible,
  failed,
  missing,
}: {
  animal: AnimalDetail;
  milk: CowMilk | undefined;
  visible: boolean;
  failed: boolean;
  missing: boolean;
}) {
  const { t } = useTranslation();
  const { can } = useActiveRanch();
  if (!visible) return <Banner tone="info">{t('profile.production.noAccess')}</Banner>;
  const litres = (value: number | string) =>
    t('profile.production.litres', { liters: Math.round(Number(value) * 10) / 10 });
  return (
    <div className="flex flex-col gap-4">
      {missing ? null : failed && !milk ? (
        <Banner tone="error">{t('milk.errors.load')}</Banner>
      ) : !milk || milk.days_logged === 0 ? (
        <Banner tone="info">{t('profile.production.empty')}</Banner>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Stat
            label={t('profile.production.avg')}
            value={
              milk.avg_daily_liters == null ? t('animals.none') : litres(milk.avg_daily_liters)
            }
          />
          <Stat label={t('profile.production.total')} value={litres(milk.total_liters)} />
          <Stat label={t('profile.production.days')} value={String(milk.days_logged)} />
          <Stat
            label={t('profile.production.peak')}
            value={
              milk.peak
                ? t('profile.production.peakValue', {
                    liters: Math.round(Number(milk.peak.liters) * 10) / 10,
                    dim: milk.peak.dim ?? t('animals.none'),
                  })
                : t('animals.none')
            }
          />
        </div>
      )}
      {/* Keyed by cow: moving to another profile starts her form afresh (her own destination). A
          removed cow's litres are refused by the API, so her form is hidden. */}
      <CowProduction
        key={animal.id}
        cow={animal}
        today={todayIso()}
        writer={can('EVENTS_RECORD') && animal.status === 'ACTIVE'}
      />
    </div>
  );
}

function Weights({ animal, events }: { animal: AnimalDetail; events: AnimalEvent[] }) {
  const { t } = useTranslation();
  const kg = (value: number | null) =>
    value == null ? t('animals.none') : t('profile.tiles.kg', { kg: value });
  const rows = weighings(events);
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-2">
        <Stat label={t('profile.weight.atBirth')} value={kg(animal.weight_birth_kg)} />
        <Stat label={t('profile.weight.atWeaning')} value={kg(animal.weight_weaning_kg)} />
        <Stat label={t('profile.weight.atYear')} value={kg(animal.weight_one_year_kg)} />
      </div>
      <DataTable<Weighing>
        label={t('profile.records.peso')}
        rows={rows}
        getRowId={(row) => row.event?.id ?? row.on}
        columns={[
          { key: 'peso', header: t('profile.weight.columns.peso'), cell: (row) => kg(row.kg) },
          {
            key: 'fecha',
            header: t('profile.weight.columns.fecha'),
            cell: (row) => toDisplay(row.on),
          },
        ]}
        empty={<Banner tone="info">{t('profile.weight.empty')}</Banner>}
      />
    </div>
  );
}

function Diets({
  animal,
  events,
  onRecord,
}: {
  animal: AnimalDetail;
  events: AnimalEvent[];
  onRecord?: (() => void) | null;
}) {
  const { t } = useTranslation();
  const { can } = useActiveRanch();
  const { show } = useSnackbar();
  const remove = useDeleteEvent(animal.id);
  const [deleting, setDeleting] = useState<Diet | null>(null);
  // As in the event detail: whoever records events may delete these (or ask an admin to).
  const canDelete = can('EVENTS_RECORD') && animal.status === 'ACTIVE';
  const online = useOnline();
  const confirmDelete = () => {
    if (!deleting) return;
    remove.mutate(deleting.eventId, {
      onSuccess: (outcome) => {
        show(
          outcome === 'deleted'
            ? { kind: 'deleted', message: t('profile.deleteEvent.done') }
            : { kind: 'success', message: t('profile.deleteEvent.requested') },
        );
        setDeleting(null);
      },
      onError: () => {
        setDeleting(null);
        show({ kind: 'error', message: t('profile.deleteEvent.error') });
      },
    });
  };
  const rows = dietHistory(events);
  const dash = t('animals.none');
  const money = (value: number | null) => (value == null ? dash : `$${value.toFixed(2)}`);
  const kg = (value: number | null) => (value == null ? dash : `${value}kg`);
  const latest = rows[0];
  return (
    <div className="flex flex-col gap-3">
      {latest && (
        <section className="flex flex-col gap-2 rounded-moon-i-sm bg-neutral-1 p-4 shadow-moon-sm">
          <h3 className="text-primary type-title-sm">{t('profile.diet.latest')}</h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 type-body-md">
            <dt className="text-secondary-text">{t('profile.diet.tipo')}</dt>
            <dd>{latest.dietType ?? latest.diet}</dd>
            <dt className="text-secondary-text">{t('profile.diet.inicio')}</dt>
            <dd>{toDisplay(latest.since)}</dd>
            <dt className="text-secondary-text">{t('profile.diet.costo')}</dt>
            <dd>{money(latest.dailyCost)}</dd>
            <dt className="text-secondary-text">{t('profile.diet.cantidad')}</dt>
            <dd>{kg(latest.dailyKg)}</dd>
          </dl>
        </section>
      )}
      <DataTable<Diet>
        label={t('profile.diet.title')}
        rows={rows}
        getRowId={(row) => row.eventId}
        columns={[
          {
            key: 'tipo',
            header: t('profile.diet.columns.tipo'),
            cell: (row) => row.dietType ?? row.diet,
          },
          { key: 'kg', header: t('profile.diet.columns.kg'), cell: (row) => kg(row.dailyKg) },
          {
            key: 'costo',
            header: t('profile.diet.columns.costo'),
            cell: (row) => money(row.dailyCost),
          },
          {
            key: 'fecha',
            header: t('profile.diet.columns.fecha'),
            cell: (row) => toDisplay(row.since),
          },
          ...(canDelete
            ? [
                {
                  key: 'eliminar',
                  header: t('profile.detail.eliminar'),
                  align: 'right' as const,
                  cell: (row: Diet) =>
                    row.own ? (
                      <IconButton
                        icon={iconTrash}
                        disabled={!online}
                        title={online ? undefined : t('offline.needsSignal')}
                        label={t('profile.diet.deleteRow', { date: toDisplay(row.since) })}
                        onClick={() => setDeleting(row)}
                      />
                    ) : null,
                },
              ]
            : []),
        ]}
        empty={<Banner tone="info">{t('profile.diet.empty')}</Banner>}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open && !remove.isPending) setDeleting(null);
        }}
        title={t('profile.deleteEvent.title')}
        description={t('profile.deleteEvent.body')}
        confirmLabel={t('profile.deleteEvent.confirm')}
        onConfirm={confirmDelete}
        danger
        loading={remove.isPending}
      />
      {onRecord && (
        <Button className="self-start" onClick={onRecord}>
          {t('profile.diet.record')}
        </Button>
      )}
    </div>
  );
}

function Services({
  services,
  failed,
  missing,
}: {
  services: BullService[] | undefined;
  failed: boolean;
  missing: boolean;
}) {
  const { t } = useTranslation();
  if (missing) return <NotOnDevice />;
  if (failed) return <Banner tone="error">{t('profile.services.loadError')}</Banner>;
  return (
    <DataTable<BullService>
      label={t('profile.services.title')}
      rows={services ?? []}
      getRowId={(row) => row.event_id}
      columns={[
        {
          key: 'vaca',
          header: t('profile.services.columns.vaca'),
          cell: (row) => (
            <Link
              to={`${ANIMALS_PATH}/${row.cow_id}`}
              className={cx('text-primary underline', focusRing)}
            >
              {row.cow_control_id}
            </Link>
          ),
        },
        {
          key: 'metodo',
          header: t('profile.services.columns.metodo'),
          cell: (row) => t(`profile.services.methods.${row.method}`),
        },
        {
          key: 'fecha',
          header: t('profile.services.columns.fecha'),
          cell: (row) => toDisplay(row.occurred_on),
        },
      ]}
      empty={<Banner tone="info">{t('profile.services.empty')}</Banner>}
    />
  );
}

/** Registros (V 3850-10981 / 3850-10850, diet history V 4027-10314) plus the bitácora. */
export function RecordsPanel({
  animal,
  events,
  milk,
  services,
  servicesFailed,
  servicesMissing = false,
  milkVisible,
  milkFailed,
  milkMissing = false,
  tab,
  onTabChange,
  filter,
  onFilterChange,
  onRecordDiet,
}: RecordsPanelProps) {
  const { t } = useTranslation();
  const contents: Record<RecordTab, { label: string; content: ReactNode }> = {
    bitacora: {
      label: t('profile.records.bitacora'),
      content: (
        <Bitacora animal={animal} events={events} filter={filter} onFilterChange={onFilterChange} />
      ),
    },
    produccion: {
      label: t('profile.records.produccion'),
      content: (
        <Production
          animal={animal}
          milk={milk}
          visible={milkVisible}
          failed={milkFailed ?? false}
          missing={milkMissing}
        />
      ),
    },
    servicios: {
      label: t('profile.records.servicios'),
      content: <Services services={services} failed={servicesFailed} missing={servicesMissing} />,
    },
    peso: {
      label: t('profile.records.peso'),
      content: <Weights animal={animal} events={events} />,
    },
    dieta: {
      label: t('profile.cards.dieta'),
      content: <Diets animal={animal} events={events} onRecord={onRecordDiet} />,
    },
  };
  return (
    <Tabs
      label={t('profile.records.tabs')}
      value={tab}
      onChange={(value) => onTabChange(value as RecordTab)}
      items={recordTabs(animal).map((value) => ({ value, ...contents[value] }))}
    />
  );
}
