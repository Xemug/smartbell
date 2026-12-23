import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet, ScrollRestoration } from 'react-router-dom';

import { EventLauncherProvider } from '../features/events/EventLauncher';
import { OfflineRefresh } from '../offline/OfflineRefresh';
import { cx } from '../ui/cx';
import { ActiveRanchProvider } from './ActiveRanchProvider';
import { FakeDoorModal } from './FakeDoorModal';
import { MobileHeader, MobileTabBar } from './MobileShell';
import type { NavId } from './navigation';
import { RanchSwitcher } from './RanchSwitcher';
import { recordFakeDoorTap } from './support';
import { useIsDesktop } from './useIsDesktop';
import { WebHeader } from './WebShell';

// Only the chrome swaps at the breakpoint. `<main>` stays put, so rotating a tablet keeps whatever
// the page holds: a half-filled form, its focus, its scroll.
export function AppShell() {
  const { t } = useTranslation();
  const isDesktop = useIsDesktop();
  const [fakeDoor, setFakeDoor] = useState<NavId | null>(null);
  // Counted on the tap itself, not on render, so strict mode and re-renders don't inflate it.
  const openFakeDoor = (id: NavId) => {
    setFakeDoor(id);
    void recordFakeDoorTap(id);
  };
  return (
    <ActiveRanchProvider>
      <EventLauncherProvider>
        <ScrollRestoration />
        <OfflineRefresh />
        <div className="flex min-h-dvh flex-col bg-primary-background">
          {isDesktop ? <WebHeader onFakeDoor={openFakeDoor} /> : <MobileHeader />}
          <main
            className={cx(
              'flex-1',
              isDesktop
                ? 'mx-auto w-full max-w-6xl'
                : // Clears the fixed tab bar.
                  'pb-[calc(5rem+env(safe-area-inset-bottom))]',
            )}
          >
            {isDesktop && (
              <div className="flex justify-center px-6 pt-4">
                <RanchSwitcher />
              </div>
            )}
            <Outlet />
          </main>
          {!isDesktop && <MobileTabBar onFakeDoor={openFakeDoor} />}
        </div>
        <FakeDoorModal
          feature={fakeDoor && t(`nav.${fakeDoor}`)}
          onClose={() => setFakeDoor(null)}
        />
      </EventLauncherProvider>
    </ActiveRanchProvider>
  );
}
