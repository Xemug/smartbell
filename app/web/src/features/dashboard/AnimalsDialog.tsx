import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DataAsOf } from '../../offline/DataAsOf';
import { NotOnDevice } from '../../offline/NotOnDevice';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { DataTable, PAGE_SIZE, type DataTableColumn, type DataTableSort } from '../../ui/DataTable';
import { Modal } from '../../ui/Modal';
import { ageInMonths, daysInMilk } from '../animals/list/animalFacts';
import { useAnimalPage, type Animal } from '../animals/list/api';
import { LIST_KINDS, listQuery, type ListKind, type ListState } from '../animals/list/listState';
import { AnimalLink } from './AnimalLink';

/** Which animals a count is about, as the animal list's filter names them. */
export interface AnimalsShown {
  title: string;
  kind: ListKind;
  filter: ListState['filter'];
}

/** The animals behind a count of the board, over it: the reader never leaves Inicio. */
export function AnimalsDialog({
  shown,
  onClose,
}: {
  /** Null keeps the dialog closed. */
  shown: AnimalsShown | null;
  onClose: () => void;
}) {
  return shown && <OpenDialog {...shown} onClose={onClose} />;
}

function OpenDialog({ title, kind, filter, onClose }: AnimalsShown & { onClose: () => void }) {
  const { t } = useTranslation();
  const [today] = useState(() => new Date());
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [page, setPage] = useState(1);
  const animals = useAnimalPage(listQuery({ kind, q: '', filter, sort, page }, today, PAGE_SIZE));
  const total = animals.data?.total;
  const dash = t('animals.none');
  const age: DataTableColumn<Animal> = {
    key: 'edad',
    header: t('animals.columns.edad'),
    align: 'right',
    sortValue: (animal) => ageInMonths(animal, today),
    cell: (animal) => t('animals.months', { count: ageInMonths(animal, today) }),
  };
  const columns: DataTableColumn<Animal>[] = [
    {
      key: 'id',
      header: t(`animals.columns.id.${kind}`),
      sortValue: (animal) => animal.control_id,
      cell: (animal) => <AnimalLink animal={animal} />,
    },
  ];
  if (kind === 'toros') {
    columns.push(
      {
        key: 'disponibilidad',
        header: t('animals.columns.disponibilidad'),
        cell: ({ bull_availability: where }) =>
          where ? t(`animals.values.disponibilidad.${where}`) : dash,
      },
      // The phone's row has no room for it, as on the bulls' own list.
      { ...age, hideOnMobile: true },
    );
  } else {
    columns.push({
      key: 'estado',
      header: t('animals.columns.estado'),
      sortValue: (animal) => animal.repro_state,
      cell: ({ repro_state: repro, lactation_state: lactation }) =>
        repro
          ? t(`animals.values.repro.${repro}`)
          : lactation
            ? t(`animals.lactation.${lactation}`)
            : dash,
    });
    columns.push(
      kind === 'vacas'
        ? {
            key: 'dim',
            header: t('animals.columns.dim'),
            align: 'right',
            sortValue: (animal) => daysInMilk(animal, today),
            cell: (animal) => daysInMilk(animal, today) ?? dash,
          }
        : age,
    );
  }
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      description={
        total === undefined
          ? undefined
          : t('dashboard.list.count', { count: total, context: LIST_KINDS[kind] })
      }
      className="lg:!max-w-3xl"
    >
      {animals.notOnDevice ? (
        <NotOnDevice />
      ) : animals.isError ? (
        <Banner tone="error" title={t('animals.loadError')}>
          <Button size="sm" variant="outline" onClick={() => void animals.refetch()}>
            {t('animals.retry')}
          </Button>
        </Banner>
      ) : (
        <>
          <DataAsOf at={animals.asOf} failed={animals.unreachable && !animals.isPending} />
          {animals.partial && (
            <p className="text-secondary-text type-body-sm">{t('offline.partialHerd')}</p>
          )}
          <DataTable
            label={title}
            columns={columns}
            rows={animals.data?.items ?? []}
            getRowId={(animal) => animal.id}
            getRowLabel={(animal) => animal.control_id}
            total={total ?? 0}
            sort={sort}
            onSortChange={setSort}
            page={page}
            onPageChange={setPage}
            loading={animals.isFetching && !animals.data}
            empty={
              <p className="text-center text-secondary-text type-body-md">
                {t('dashboard.list.none')}
              </p>
            }
          />
        </>
      )}
    </Modal>
  );
}
