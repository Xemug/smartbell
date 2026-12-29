import * as Menu from '@radix-ui/react-dropdown-menu';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { menuContent, menuItem } from '../../../app/menuStyles';
import { HOME_PATH } from '../../../app/navigation';
import { useActiveRanch } from '../../../app/useActiveRanch';
import { useOnline } from '../../../offline/useOnline';
import { cx, focusRing } from '../../../ui/cx';
import { iconDotsVertical, iconHelpCircle, iconTrash } from '../../../ui/icons/glyphs';
import { Icon } from '../../../ui/icons/Icon';
import { resumeTour, useTour } from '../tour/tourState';
import { DeleteDemoDialog } from './DeleteDemoDialog';
import { useDemoRanch } from './useDemoRanch';

/** Under the top bar on every screen of the demo ranch, so nobody takes its cows for their own. */
export function DemoBanner() {
  const { activeRanch } = useActiveRanch();
  return activeRanch.is_demo ? <Bar ranchId={activeRanch.id} /> : null;
}

function Bar({ ranchId }: { ranchId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const online = useOnline();
  const { setActiveRanch } = useActiveRanch();
  const { own } = useDemoRanch();
  const tour = useTour(ranchId);
  const [deleting, setDeleting] = useState(false);
  return (
    <aside
      aria-label={t('demo.banner.label')}
      // The tint is see-through, and the page scrolls under this: it needs a solid colour behind.
      className="bg-neutral-1"
    >
      <div className="flex items-center gap-1 border-b border-warning bg-warning-10 pl-4 pr-1 text-primary-text">
        <p className="min-w-0 flex-1 py-1 type-body-sm lg:text-center">
          {t('demo.banner.text')}
          {own && (
            <>
              {' · '}
              <button
                type="button"
                disabled={!online}
                title={online ? undefined : t('offline.needsSignal')}
                onClick={() => {
                  setActiveRanch(own.id);
                  navigate(HOME_PATH); // The screen may be one of a sample cow.
                }}
                className={cx(
                  'rounded-sm py-1 font-bold text-primary underline disabled:text-secondary-text',
                  focusRing,
                )}
              >
                {t('demo.banner.leave')}
              </button>
            </>
          )}
        </p>
        <Menu.Root>
          <Menu.Trigger
            aria-label={t('demo.banner.options')}
            className={cx(
              'flex size-11 shrink-0 items-center justify-center rounded-full',
              focusRing,
            )}
          >
            <Icon icon={iconDotsVertical} size={20} />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content align="end" sideOffset={4} className={menuContent}>
              <Menu.Item className={menuItem} onSelect={() => navigate(resumeTour(ranchId))}>
                <Icon icon={iconHelpCircle} size={20} />
                {t(tour.status === 'paused' ? 'demo.banner.resume' : 'demo.banner.tour')}
              </Menu.Item>
              <Menu.Item
                disabled={!online}
                className={cx(menuItem, 'data-[disabled]:opacity-50')}
                onSelect={() => setDeleting(true)}
              >
                <Icon icon={iconTrash} size={20} />
                {t('demo.delete.action')}
              </Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      </div>
      <DeleteDemoDialog open={deleting} onClose={() => setDeleting(false)} />
    </aside>
  );
}
