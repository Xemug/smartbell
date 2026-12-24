import { useTranslation } from 'react-i18next';

import { useGroups } from './api';

/** Names an animal's potrero from its id. */
export function useGroupName(): (groupId: string | null) => string {
  const { t } = useTranslation();
  const groups = useGroups();
  return (groupId) => {
    // No group is the General potrero (domain-model §7).
    if (!groupId) return t('animals.values.grupo.GENERAL');
    const group = groups.data?.find((g) => g.id === groupId);
    if (!group) return t('animals.none');
    return group.preset ? t(`animals.values.grupo.${group.preset}`) : group.name;
  };
}
