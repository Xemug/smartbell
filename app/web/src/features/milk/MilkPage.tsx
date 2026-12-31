import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';

import { useTrackOpen } from '../../analytics/useTrackOpen';
import { useActiveRanch } from '../../app/useActiveRanch';
import { useBackTo } from '../../app/backTo';
import { useIsDesktop } from '../../app/useIsDesktop';
import { todayIso } from '../../ui/dates';
import { cx, focusRing } from '../../ui/cx';
import { iconArrowLeft, iconCow, iconDiscDim, iconReport } from '../../ui/icons/glyphs';
import { Icon } from '../../ui/icons/Icon';
import { Tabs } from '../../ui/Tabs';
import { CowsTab } from './CowsTab';
import { HerdTab } from './HerdTab';
import { REPORTS_PATH } from './paths';
import { PriceSummary } from './PriceSummary';

type Tab = 'global' | 'individual';

/** Milk, its own section (reached from the production KPI): the herd's daily log with its chart,
 * and the per-cow log beside it. One route for both layouts; the tab is kept in `?registro=`. */
export function MilkPage() {
  const { t } = useTranslation();
  const desktop = useIsDesktop();
  const { can } = useActiveRanch();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('registro') === 'individual' ? 'individual' : 'global';
  const today = todayIso();
  const opened = useBackTo();
  useTrackOpen('Viewed > Milk Logs', {});

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4">
      {/* Back to whichever KPI opened this section, Inicio's or Reportes'. */}
      <header className="flex items-center gap-3">
        <Link
          to={opened?.backTo ?? REPORTS_PATH}
          aria-label={t(opened ? 'ui.back' : 'milk.back')}
          className={cx('rounded-full p-1 text-primary', focusRing)}
        >
          <Icon icon={iconArrowLeft} size={28} />
        </Link>
        <h1 className="flex items-center gap-2 type-title-md">
          <Icon icon={iconDiscDim} size={32} className="text-primary" />
          {t('milk.title')}
        </h1>
      </header>
      {can('FINANCES') && <PriceSummary today={today} />}
      <Tabs
        label={t('milk.tabsLabel')}
        type="lined"
        size={desktop ? 'md' : 'sm'}
        value={tab}
        onChange={(value) =>
          setParams(value === 'global' ? {} : { registro: value }, { state: opened })
        }
        className="[&>[role=tablist]>*]:flex-1"
        items={[
          {
            value: 'global',
            icon: desktop ? iconReport : undefined,
            label: t('milk.tabs.global'),
            content: tab === 'global' ? <HerdTab today={today} /> : null,
          },
          {
            value: 'individual',
            icon: desktop ? iconCow : undefined,
            label: t('milk.tabs.individual'),
            content: tab === 'individual' ? <CowsTab today={today} /> : null,
          },
        ]}
      />
    </div>
  );
}
