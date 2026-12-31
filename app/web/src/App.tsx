import { RouterProvider, createBrowserRouter } from 'react-router-dom';

import { UsageRecordingSync } from './analytics/UsageRecordingSync';
import { appRoutes } from './app/appRoutes';
import { AuthProvider } from './features/auth/AuthProvider';
import { legalPageAt } from './features/legal/documents';
import { LegalPage } from './features/legal/LegalPage';
import { OfflineQueryProvider } from './offline/OfflineQueryProvider';
import { createQueryClient } from './offline/persist';
import { SnackbarProvider } from './ui/SnackbarProvider';

const router = createBrowserRouter(appRoutes);
const queryClient = createQueryClient();

export function App() {
  // Reached by a page load, never from inside the app (LegalLink).
  const legal = legalPageAt(window.location.pathname);
  if (legal) return <LegalPage name={legal} />;
  return (
    <OfflineQueryProvider client={queryClient}>
      <SnackbarProvider>
        <AuthProvider>
          <UsageRecordingSync />
          <RouterProvider router={router} />
        </AuthProvider>
      </SnackbarProvider>
    </OfflineQueryProvider>
  );
}
