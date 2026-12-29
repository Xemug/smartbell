import { Navigate, type RouteObject } from 'react-router-dom';

import { RequireAdmin } from '../features/admin/RequireAdmin';
import { SupportAdminPage } from '../features/admin/SupportAdminPage';
import { ADMIN_SUPPORT_PATH } from '../features/admin/useIsAdmin';
import { NewAnimalPage } from '../features/animals/forms/NewAnimalPage';
import {
  ANIMALS_PATH,
  AnimalListPage,
  NEW_ANIMAL_PATH,
} from '../features/animals/list/AnimalListPage';
import {
  AnimalProfilePage,
  PROFILE_ROUTE,
  RECORDS_ROUTE,
} from '../features/animals/profile/AnimalProfilePage';
import { HomePage } from '../features/dashboard/HomePage';
import { MilkPage } from '../features/milk/MilkPage';
import { MILK_PATH, PRICES_PATH, TANK_LOG_PATH } from '../features/milk/paths';
import { PricesPage } from '../features/milk/PricesPage';
import { TankLogPage } from '../features/milk/TankLogPage';
import { ReportsPage } from '../features/reports/ReportsPage';
import { GroupDetailPage } from '../features/groups/GroupDetailPage';
import { GroupsPage } from '../features/groups/GroupsPage';
import { HeiferGroupPage } from '../features/groups/HeiferGroupPage';
import {
  GROUPS_PATH,
  HEIFER_GROUPS_PATH,
  NEW_BULL_GROUP_PATH,
  NEW_GROUP_PATH,
} from '../features/groups/labels';
import { NewBullGroupPage } from '../features/groups/NewBullGroupPage';
import { NewGroupPage } from '../features/groups/NewGroupPage';
import { AccountPage } from '../features/config/account/AccountPage';
import { NotificationsPage } from '../features/config/notifications/NotificationsPage';
import { RanchPage } from '../features/config/ranch/RanchPage';
import { EditUserPage, NewUserPage } from '../features/config/users/UserFormPage';
import { UsersPage } from '../features/config/users/UsersPage';
import { DeletionRequestsPage } from '../features/deletionRequests/DeletionRequestsPage';
import { HISTORY_PATH } from '../features/history/api';
import { HistoryPage } from '../features/history/HistoryPage';
import { FirstCowPage } from '../features/onboarding/FirstCowPage';
import { MembershipPage } from '../features/onboarding/MembershipPage';
import { OfferPage } from '../features/onboarding/OfferPage';
import {
  FIRST_COW_PATH,
  MEMBERSHIP_PATH,
  OFFER_PATH,
  RANCH_PATH,
} from '../features/onboarding/paths';
import { RanchPage as OnboardingRanchPage } from '../features/onboarding/RanchPage';
import { SiniigaTransfersPage } from '../features/siniigaTransfers/SiniigaTransfersPage';
import { NewTaskPage } from '../features/tasks/NewTaskPage';
import { TaskDetailPage } from '../features/tasks/TaskDetailPage';
import {
  DELETION_REQUESTS_PATH,
  NEW_TASK_PATH,
  SINIIGA_TRANSFERS_PATH,
  TASK_ROUTE,
  TASKS_PATH,
} from '../features/tasks/taskList';
import { TasksHomePage } from '../features/tasks/TasksHomePage';
import { AppShell } from './AppShell';
import { HOME_PATH } from './navigation';
import { PlaceholderPage } from './PlaceholderPage';

export const shellRoute: RouteObject = {
  element: <AppShell />,
  children: [
    { path: HOME_PATH, element: <HomePage /> },
    { path: TASKS_PATH, element: <TasksHomePage /> },
    { path: NEW_TASK_PATH, element: <NewTaskPage /> },
    { path: TASK_ROUTE, element: <TaskDetailPage /> },
    { path: DELETION_REQUESTS_PATH, element: <DeletionRequestsPage /> },
    { path: RANCH_PATH, element: <OnboardingRanchPage /> },
    { path: SINIIGA_TRANSFERS_PATH, element: <SiniigaTransfersPage /> },
    { path: FIRST_COW_PATH, element: <FirstCowPage /> },
    { path: OFFER_PATH, element: <OfferPage /> },
    { path: MEMBERSHIP_PATH, element: <MembershipPage /> },
    { path: ANIMALS_PATH, element: <AnimalListPage /> },
    { path: NEW_ANIMAL_PATH, element: <NewAnimalPage /> },
    { path: PROFILE_ROUTE, element: <AnimalProfilePage /> },
    { path: RECORDS_ROUTE, element: <AnimalProfilePage records /> },
    { path: GROUPS_PATH, element: <GroupsPage /> },
    { path: NEW_GROUP_PATH, element: <NewGroupPage /> },
    { path: NEW_BULL_GROUP_PATH, element: <NewBullGroupPage /> },
    { path: `${HEIFER_GROUPS_PATH}/:key`, element: <HeiferGroupPage /> },
    { path: `${GROUPS_PATH}/:id`, element: <GroupDetailPage /> },
    { path: HISTORY_PATH, element: <HistoryPage /> },
    // The milk KPI, which opens the milk section, and the herd's report.
    { path: '/reportes', element: <ReportsPage /> },
    { path: MILK_PATH, element: <MilkPage /> },
    { path: TANK_LOG_PATH, element: <TankLogPage /> },
    { path: PRICES_PATH, element: <PricesPage /> },
    // Tabs until 2026-12-23; both live in the avatar menu.
    { path: '/ranchos', element: <Navigate to="/config/ranchos" replace /> },
    { path: '/usuarios', element: <Navigate to="/config/usuarios" replace /> },
    { path: '/config/perfil', element: <AccountPage /> },
    { path: '/config/ranchos', element: <RanchPage /> },
    { path: '/config/notificaciones', element: <NotificationsPage /> },
    { path: '/config/mensajes', element: <PlaceholderPage titleKey="config.messages" /> },
    { path: '/config/usuarios', element: <UsersPage /> },
    { path: '/config/usuarios/nuevo', element: <NewUserPage /> },
    { path: '/config/usuarios/:userId', element: <EditUserPage /> },
    { path: '/config/*', element: <PlaceholderPage titleKey="config.title" /> },
    // Smartbell staff only; a rancher who types the address is sent home.
    {
      path: ADMIN_SUPPORT_PATH,
      element: (
        <RequireAdmin>
          <SupportAdminPage />
        </RequireAdmin>
      ),
    },
    { path: '*', element: <Navigate to={HOME_PATH} replace /> },
  ],
};
