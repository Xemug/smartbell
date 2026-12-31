import { RouterProvider, createBrowserRouter } from 'react-router-dom';

import { MixpanelPerson } from './analytics/MixpanelSync';
import { UsageRecordingSync } from './analytics/UsageRecordingSync';
import { appRoutes } from './app/appRoutes';
import { AuthProvider } from './features/auth/AuthProvider';
import { OfflineQueryProvider } from './offline/OfflineQueryProvider';
import { createQueryClient } from './offline/persist';
import { SnackbarProvider } from './ui/SnackbarProvider';

const router = createBrowserRouter(appRoutes);
const queryClient = createQueryClient();

export function App() {
  return (
    <OfflineQueryProvider client={queryClient}>
      <SnackbarProvider>
        <AuthProvider>
          {/* Before the screens, whose first events need both. */}
          <UsageRecordingSync />
          <MixpanelPerson />
          <RouterProvider router={router} />
        </AuthProvider>
      </SnackbarProvider>
    </OfflineQueryProvider>
  );
}
