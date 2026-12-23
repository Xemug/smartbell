import * as Menu from '@radix-ui/react-dropdown-menu';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import {
  iconGlobe,
  iconHelpCircle,
  iconHistory,
  iconLogOut,
  iconMessage,
  iconSettings,
  iconTrash,
  iconUser,
  iconUsers,
} from '../ui/icons/glyphs';
import type { Glyph } from '../ui/icons/glyphs';
import { Icon } from '../ui/icons/Icon';
import { Avatar } from './Avatar';
import { focusRingOnDark } from './shellStyles';
import { CountBadge } from './CountBadge';
import { menuContent, menuItem } from './menuStyles';
import { useActiveRanch } from './useActiveRanch';
import { ADMIN_SUPPORT_PATH, useIsAdmin } from '../features/admin/useIsAdmin';
import { HISTORY_PATH } from '../features/history/api';
import { useOptionalAuth } from '../features/auth/useAuth';
import { useGuardedSignOut } from '../offline/useGuardedSignOut';
import { setLanguage } from '../i18n';
import { useSupportLinks } from './support';
import { cx } from '../ui/cx';
import { DELETION_REQUESTS_PATH } from '../features/tasks/taskList';

const configItems: { key: string; path: string; icon: Glyph }[] = [
  { key: 'profile', path: '/config/perfil', icon: iconUser },
  { key: 'ranches', path: '/config/ranchos', icon: iconSettings },
  { key: 'messages', path: '/config/mensajes', icon: iconMessage },
  { key: 'users', path: '/config/usuarios', icon: iconUsers },
];

export function AvatarMenu({ showCount = false }: { showCount?: boolean }) {
  const { t, i18n } = useTranslation();
  // Named in its own language, so whoever needs it can read it.
  const other = i18n.language === 'en' ? 'es-MX' : 'en';
  const navigate = useNavigate();
  const auth = useOptionalAuth();
  const { unreadCount, can } = useActiveRanch();
  const links = useSupportLinks();
  const isAdmin = useIsAdmin();
  const count = showCount ? unreadCount : 0;
  const photoUrl = auth?.state.status === 'signedIn' ? auth.state.account.user.photo_url : null;
  const signOut = useGuardedSignOut(() => void auth?.signOut());
  return (
    <>
      <Menu.Root>
        <Menu.Trigger
          aria-label={count > 0 ? t('shell.accountMenuCount', { count }) : t('shell.accountMenu')}
          className={cx('relative size-10 shrink-0 rounded-full', focusRingOnDark)}
        >
          <Avatar photoUrl={photoUrl} className="size-10" />
          <CountBadge count={count} />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content align="end" sideOffset={8} className={menuContent}>
            {configItems.map((item) => (
              <Menu.Item key={item.key} className={menuItem} onSelect={() => navigate(item.path)}>
                <Icon icon={item.icon} size={20} />
                {t(`config.${item.key}`)}
              </Menu.Item>
            ))}
            {/* V4 has no Historial tab; the feed lives here (assumed, planner 2026-12-20). */}
            {can('USERS_VIEW') && (
              <Menu.Item className={menuItem} onSelect={() => navigate(HISTORY_PATH)}>
                <Icon icon={iconHistory} size={20} />
                {t('history.title')}
              </Menu.Item>
            )}
            {can('ANIMALS_DELETE') && (
              <Menu.Item className={menuItem} onSelect={() => navigate(DELETION_REQUESTS_PATH)}>
                <Icon icon={iconTrash} size={20} />
                {t('deletionRequests.title')}
              </Menu.Item>
            )}
            {isAdmin && (
              <Menu.Item className={menuItem} onSelect={() => navigate(ADMIN_SUPPORT_PATH)}>
                <Icon icon={iconHelpCircle} size={20} />
                {t('admin.title')}
              </Menu.Item>
            )}
            <Menu.Item className={menuItem} lang={other} onSelect={() => setLanguage(other)}>
              <Icon icon={iconGlobe} size={20} />
              {other === 'en' ? 'English' : 'Español'}
            </Menu.Item>
            <Menu.Item asChild className={menuItem}>
              <a href={links.support} target="_blank" rel="noopener noreferrer">
                <Icon icon={iconMessage} size={20} />
                {t('shell.support')}
              </a>
            </Menu.Item>
            <Menu.Item
              className={menuItem}
              // Signing out sends the guard back to the V4 Home. Unsent records: it asks first.
              onSelect={signOut.request}
            >
              <Icon icon={iconLogOut} size={20} />
              {t('shell.logout')}
            </Menu.Item>
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
      {signOut.dialog}
    </>
  );
}
