import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';

import { FakeDoorModal } from '../../app/FakeDoorModal';
import { recordFakeDoorTap } from '../../app/support';
import { useIsDesktop } from '../../app/useIsDesktop';
import { DataAsOf } from '../../offline/DataAsOf';
import { isRefused } from '../../offline/errors';
import { NotOnDevice } from '../../offline/NotOnDevice';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { cx, focusRing } from '../../ui/cx';
import { todayIso } from '../../ui/dates';
import {
  iconBull,
  iconCow,
  iconDiscDim,
  iconDiscHeat,
  iconDiscPregnant,
  iconDiscSick,
  iconHeifer,
  iconMilk,
} from '../../ui/icons/glyphs';
import { Icon } from '../../ui/icons/Icon';
import { KpiTile } from '../../ui/KpiTile';
import { SplitIndicator } from '../../ui/SplitIndicator';
import { ApiError } from '../animals/list/api';
import { LIST_KINDS, listPath, type ListKind } from '../animals/list/listState';
import { MILK_PATH } from '../milk/paths';
import { useReportFilters, type Category } from '../reports/overview/filters';
import { padCount } from '../reports/overview/kpis';
import { useDashboard } from './api';
import { AverageTile } from './AverageTile';
import { BoardCard, BoardRow, BoardRowButton } from './BoardRow';
import { HeatDialog, type HeatCycle } from './HeatDialog';
import { HerdDonut } from './HerdDonut';
import { PregnancyDialog } from './PregnancyDialog';
import { useMilkPerCow } from './useMilkPerCow';

const LISTS: Record<Category, ListKind> = { VACA: 'vacas', VAQUILLA: 'vaquillas' };
const CYCLES: HeatCycle[] = ['first', 'later'];

/** Reportes, "General" (V 3259:9504; W 1091:41524 for the web layout): what needs attention today. */
export function Dashboard() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const desktop = useIsDesktop();
  const { filters, setCategory } = useReportFilters();
  const { category } = filters;
  const today = todayIso();
  const query = useDashboard(category, today);
  // The placeholder is the other category's board: good for the counters only.
  const board = query.isPlaceholderData || isRefused(query) ? undefined : query.data;
  const counts = isRefused(query) ? undefined : query.data?.counts;
  const denied = query.error instanceof ApiError && query.error.code === 'permission_denied';
  const list = LISTS[category];

  const [cycle, setCycle] = useState<HeatCycle | null>(null);
  const [pregnancies, setPregnancies] = useState(false);
  const milk = useMilkPerCow(today);

  const openSick = board && (() => navigate(listPath(list, 'salud', 'ENFERMA')));
  const openPregnancies = board && (() => setPregnancies(true));
  const openMilk = () => navigate(MILK_PATH);
  const heatTitle = t('dashboard.heat.title', { context: category });
  const sickLabel = t('dashboard.sick', { context: category });
  const pregnancyLabel = t('dashboard.pregnancy.title');
  const averages = (
    <>
      <AverageTile
        stacked={desktop}
        kpiKey="days_open"
        category={category}
        icon={iconDiscPregnant}
        tone="error"
      />
      <AverageTile stacked={desktop} kpiKey="dim" category={category} icon={iconDiscDim} />
    </>
  );

  return (
    <section aria-label={t('dashboard.views.general')} className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:gap-4">
        <div role="group" aria-label={t('dashboard.counters')} className="grid grid-cols-3 gap-2">
          <SplitIndicator
            label={t('animals.kinds.vacas')}
            icon={iconCow}
            count={counts?.[LIST_KINDS.vacas]}
            active={category === 'VACA'}
            onClick={() => setCategory('VACA')}
          />
          <SplitIndicator
            label={t('animals.kinds.vaquillas')}
            icon={iconHeifer}
            count={counts?.[LIST_KINDS.vaquillas]}
            active={category === 'VAQUILLA'}
            onClick={() => setCategory('VAQUILLA')}
          />
          {/* Bulls have no heats or pregnancies, so no board: straight to their list. */}
          <SplitIndicator
            label={t('animals.kinds.toros')}
            icon={iconBull}
            count={counts?.[LIST_KINDS.toros]}
            active={false}
            to={listPath('toros')}
          />
        </div>
        <Link
          to={listPath(list)}
          className={cx(
            'self-start rounded-sm py-1 text-primary underline underline-offset-2 type-label-md lg:self-auto',
            focusRing,
          )}
        >
          {t('dashboard.seeList', { context: category })}
        </Link>
      </div>

      {board ? (
        <DataAsOf at={query.dataUpdatedAt} failed={query.isError} />
      ) : query.fetchStatus === 'paused' ? (
        <NotOnDevice />
      ) : denied ? (
        <Banner tone="error">{t('reports.errors.permission_denied')}</Banner>
      ) : (
        query.isError && (
          <Banner tone="error" title={t('dashboard.loadError')}>
            <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
              {t('dashboard.retry')}
            </Button>
          </Banner>
        )
      )}

      {desktop ? (
        <div className="grid grid-cols-3 gap-4">
          <div className="flex flex-col gap-4">
            <BoardCard label={heatTitle} icon={iconDiscHeat}>
              {CYCLES.map((each) => (
                <button
                  key={each}
                  type="button"
                  disabled={!board}
                  onClick={() => setCycle(each)}
                  className={cx(
                    'flex flex-1 flex-col items-center justify-center border-t p-3 enabled:hover:bg-secondary-background',
                    focusRing,
                    'focus-visible:ring-inset focus-visible:ring-offset-0',
                  )}
                >
                  <span className="ramp-kpi">{padCount(board?.heat[each].length)}</span>
                  <span className="type-body-md">{t(`dashboard.heat.${each}`)}</span>
                </button>
              ))}
            </BoardCard>
            <KpiTile
              label={t('reports.milk')}
              icon={iconMilk}
              tone="info"
              onClick={openMilk}
              seeMore
              rows={[{ value: milk.value, label: milk.label }]}
            />
          </div>
          <div className="col-span-2 flex flex-col gap-4">
            <div className="grid grid-cols-4 gap-4">
              {averages}
              <KpiTile
                label={sickLabel}
                icon={iconDiscSick}
                stacked
                value={padCount(board?.sick)}
                onClick={openSick}
              />
              <KpiTile
                label={pregnancyLabel}
                icon={iconDiscPregnant}
                stacked
                value={padCount(board?.pregnancies.length)}
                onClick={openPregnancies}
              />
            </div>
            <HerdDonut board={board} list={list} />
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">{averages}</div>
          <BoardRow label={heatTitle} icon={<Icon icon={iconDiscHeat} size={36} />} tone="alert">
            <p aria-hidden className="px-3 pt-2 text-secondary-text type-label-sm">
              {heatTitle}
            </p>
            {CYCLES.map((each) => (
              <BoardRowButton
                key={each}
                value={padCount(board?.heat[each].length)}
                onClick={board && (() => setCycle(each))}
              >
                {t(`dashboard.heat.${each}`)}
              </BoardRowButton>
            ))}
          </BoardRow>
          <BoardRow label={sickLabel} icon={<Icon icon={iconDiscSick} size={36} />} tone="alert">
            <BoardRowButton value={padCount(board?.sick)} onClick={openSick}>
              {sickLabel}
            </BoardRowButton>
          </BoardRow>
          <BoardRow
            label={pregnancyLabel}
            icon={<Icon icon={iconDiscPregnant} size={36} />}
            tone="dark"
          >
            <BoardRowButton value={padCount(board?.pregnancies.length)} onClick={openPregnancies}>
              {pregnancyLabel}
            </BoardRowButton>
          </BoardRow>
          <BoardRow
            label={t('reports.milk')}
            icon={<Icon icon={iconMilk} size={30} className="text-button-text" />}
            tone="milk"
          >
            <BoardRowButton value={milk.value} onClick={openMilk}>
              {/* The unit names the row; without a number, the row must name itself. */}
              <span className={cx(milk.known ? 'sr-only' : 'block')}>
                {t('reports.milk')}
                <span className="sr-only">: </span>
              </span>
              {milk.known ? milk.label : <span className="type-body-sm">{milk.label}</span>}
            </BoardRowButton>
          </BoardRow>
        </>
      )}

      <ViewSwitcher />

      {board && (
        <>
          <HeatDialog
            board={board}
            cycle={cycle}
            onCycleChange={setCycle}
            onClose={() => setCycle(null)}
          />
          <PregnancyDialog board={board} open={pregnancies} onOpenChange={setPregnancies} />
        </>
      )}
    </section>
  );
}

const UNBUILT = ['expanded', 'advanced'] as const;

/** General / Expandido / Avanzado. Only General exists: the others ask on WhatsApp. */
function ViewSwitcher() {
  const { t } = useTranslation();
  const [asked, setAsked] = useState<string | null>(null);
  return (
    <div
      role="group"
      aria-label={t('dashboard.views.label')}
      className="grid grid-cols-3 gap-3 lg:max-w-md"
    >
      <Button variant="secondary" aria-pressed className="!px-2">
        {t('dashboard.views.general')}
      </Button>
      {UNBUILT.map((view) => {
        const name = t(`dashboard.views.${view}`);
        return (
          <Button
            key={view}
            variant="outline"
            aria-pressed={false}
            className="!px-2"
            onClick={() => {
              setAsked(t('dashboard.views.feature', { name }));
              void recordFakeDoorTap('reportes');
            }}
          >
            {name}
          </Button>
        );
      })}
      <FakeDoorModal feature={asked} onClose={() => setAsked(null)} />
    </div>
  );
}
