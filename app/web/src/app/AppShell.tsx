import { Outlet, ScrollRestoration } from 'react-router-dom';

import { ClaritySync } from '../analytics/ClaritySync';
import { EventLauncherProvider } from '../features/events/EventLauncher';
import { Tour } from '../features/onboarding/tour/Tour';
import { TermsGate } from '../features/legal/TermsGate';
import { OfflineRefresh } from '../offline/OfflineRefresh';
import { PushSync } from '../push/PushSync';
import { cx } from '../ui/cx';
import { ActiveRanchProvider } from './ActiveRanchProvider';
import { MobileHeader, MobileTabBar } from './MobileShell';
import { RanchSwitcher } from './RanchSwitcher';
import { useIsDesktop } from './useIsDesktop';
import { WebHeader } from './WebShell';

// Only the chrome swaps at the breakpoint. `<main>` stays put, so rotating a tablet keeps whatever
// the page holds: a half-filled form, its focus, its scroll.
export function AppShell() {
  const isDesktop = useIsDesktop();
  return (
    <ActiveRanchProvider>
      <TermsGate>
        <EventLauncherProvider>
          <ScrollRestoration />
          <OfflineRefresh />
          <PushSync />
          <ClaritySync />
          <div className="flex min-h-dvh flex-col bg-primary-background">
            {isDesktop ? <WebHeader /> : <MobileHeader />}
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
              <Tour />
            </main>
            {!isDesktop && <MobileTabBar />}
          </div>
        </EventLauncherProvider>
      </TermsGate>
    </ActiveRanchProvider>
  );
}
