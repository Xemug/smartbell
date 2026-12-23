import { useTranslation } from 'react-i18next';

import { DataTable, type DataTableColumn } from '../../ui/DataTable';
import { toDisplay } from '../../ui/dates';
import { Modal } from '../../ui/Modal';
import { Tabs } from '../../ui/Tabs';
import { useGroupName } from '../animals/list/useGroupName';
import { padCount } from '../reports/overview/kpis';
import { AnimalLink } from './AnimalLink';
import type { Dashboard, HeatWatch } from './api';

/** Her first expected heat since calving, or a later one. */
export type HeatCycle = keyof Dashboard['heat'];

interface HeatDialogProps {
  board: Dashboard;
  /** The list to show; null keeps the dialog closed. */
  cycle: HeatCycle | null;
  onCycleChange: (cycle: HeatCycle) => void;
  onClose: () => void;
}

/** Who to watch for heat today (M 2512:147249): "A revisar hoy" and "Para seguimiento". */
export function HeatDialog({ board, cycle, onCycleChange, onClose }: HeatDialogProps) {
  const { t } = useTranslation();
  const groupName = useGroupName();
  const context = board.category;
  const columns: DataTableColumn<HeatWatch>[] = [
    {
      key: 'id',
      header: t(`animals.columns.id.${context === 'VAQUILLA' ? 'vaquillas' : 'vacas'}`),
      sortValue: (row) => row.control_id,
      cell: (row) => <AnimalLink animal={row} />,
    },
    {
      key: 'grupo',
      header: t('animals.columns.grupo'),
      sortValue: (row) => groupName(row.group_id),
    },
    {
      key: 'window',
      header: t('dashboard.heat.window'),
      hideOnMobile: true,
      sortValue: (row) => row.window.start,
      cell: (row) => `${toDisplay(row.window.start)} – ${toDisplay(row.window.end)}`,
    },
  ];
  return (
    <Modal
      open={cycle !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('dashboard.heat.title', { context })}
      className="lg:!max-w-3xl"
    >
      <Tabs
        label={t('dashboard.heat.which')}
        type="solid"
        size="sm"
        value={cycle ?? 'first'}
        onChange={(value) => onCycleChange(value as HeatCycle)}
        items={(['first', 'later'] as const).map((each) => ({
          value: each,
          label: `${t(`dashboard.heat.${each}`)} ${padCount(board.heat[each].length)}`,
          content: (
            <div className="flex flex-col gap-3">
              <p className="text-secondary-text type-body-sm">
                {t(`dashboard.heat.${each}Hint`, { context })}
              </p>
              <DataTable
                label={t(`dashboard.heat.${each}`)}
                columns={columns}
                rows={board.heat[each]}
                getRowId={(row) => row.id}
                getRowLabel={(row) => row.control_id}
                empty={
                  <p className="text-center text-secondary-text type-body-md">
                    {t('dashboard.heat.none', { context })}
                  </p>
                }
              />
            </div>
          ),
        }))}
      />
    </Modal>
  );
}
