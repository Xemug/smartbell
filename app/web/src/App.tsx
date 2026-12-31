import { RouterProvider, createBrowserRouter } from 'react-router-dom';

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
          <UsageRecordingSync />
          <RouterProvider router={router} />
        </AuthProvider>
      </SnackbarProvider>
    </OfflineQueryProvider>
  );
}
