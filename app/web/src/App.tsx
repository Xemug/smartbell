import { RouterProvider, createBrowserRouter } from 'react-router-dom';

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
          <RouterProvider router={router} />
        </AuthProvider>
      </SnackbarProvider>
    </OfflineQueryProvider>
  );
}
