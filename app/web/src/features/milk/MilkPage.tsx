import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import { useIsDesktop } from '../../app/useIsDesktop';
import { todayIso } from '../../ui/dates';
import { iconCow, iconReport } from '../../ui/icons/glyphs';
import { Tabs } from '../../ui/Tabs';
import { CowsTab } from './CowsTab';
import { HerdTab } from './HerdTab';

export const MILK_PATH = '/reportes/leche';

type Tab = 'global' | 'individual';

/** Milk tracking (v4-reports 1.2–1.6, uikit S1–S2): the herd log with its history and chart, and
 * the per-cow log. One route for both layouts; the tab is kept in `?registro=`. */
export function MilkPage() {
  const { t } = useTranslation();
  const desktop = useIsDesktop();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('registro') === 'individual' ? 'individual' : 'global';
  const today = todayIso();

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4">
      <h1 className="sr-only text-center ramp-page-title text-primary lg:not-sr-only">
        {t('milk.title')}
      </h1>
      <Tabs
        label={t('milk.tabsLabel')}
        type="lined"
        size={desktop ? 'md' : 'sm'}
        value={tab}
        onChange={(value) => setParams(value === 'global' ? {} : { registro: value })}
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
