import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { track } from '../../../analytics/mixpanel';
import { api } from '../../../api/client';
import { HOME_PATH } from '../../../app/navigation';
import { useActiveRanch, type Ranch } from '../../../app/useActiveRanch';
import { recall, remember } from '../../../push/remember';
import { useSnackbar } from '../../../ui/useSnackbar';
import { useOptionalAuth } from '../../auth/useAuth';
import { refusal } from '../../config/api';
import { startTour } from '../tour/tourState';

const cameFromKey = (demoId: string) => `smartbell.demo.from.${demoId}`;

/**
 * The "Rancho de ejemplo" among the person's ranches, and the real one to go back to: where they
 * opened it from, else one of their own. Never just the first: that may be the ranch of whoever
 * they work for, and their first cow would be registered in it.
 */
export function useDemoRanch(): { demo: Ranch | undefined; own: Ranch | undefined } {
  const { ranches } = useActiveRanch();
  const demo = ranches.find((ranch) => ranch.is_demo);
  const real = ranches.filter((ranch) => !ranch.is_demo);
  const cameFrom = demo && recall(cameFromKey(demo.id));
  const own =
    real.find((ranch) => ranch.id === cameFrom) ?? real.find((ranch) => ranch.is_owner) ?? real[0];
  return { demo, own };
}

/**
 * Opens the demo ranch on Inicio with its tour, making it the first time. Asking for one that
 * exists returns it, so a try whose answer was lost can simply be repeated.
 */
export function useOpenDemo(from: 'onboarding' | 'settings') {
  const auth = useOptionalAuth();
  const navigate = useNavigate();
  const { ranches, activeRanch, setActiveRanch } = useActiveRanch();
  // Switched to once the account lists it.
  const [opening, setOpening] = useState<string | null>(null);
  const open = useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      const { data, error, response } = await api.POST('/api/ranches/demo');
      if (!data) throw refusal(error, response);
      await auth?.refreshAccount();
      return data.id;
    },
    onSuccess: setOpening,
  });
  useEffect(() => {
    if (!opening || !ranches.some((ranch) => ranch.id === opening)) return;
    if (activeRanch.id !== opening) {
      // Before the switch: these are steps of their own ranch, and the reports leave the demo out.
      if (from === 'onboarding') track('Create cow onboarding > skipped', { went_to: 'demo' });
      track('Demo ranch opened', { from });
      remember(cameFromKey(opening), activeRanch.id);
      setActiveRanch(opening);
      startTour(opening);
    }
    setOpening(null);
    navigate(HOME_PATH);
  }, [opening, ranches, activeRanch.id, setActiveRanch, navigate, from]);
  return {
    open: () => open.mutate(),
    isPending: open.isPending || opening !== null,
    isError: open.isError,
  };
}

/**
 * Deletes the demo ranch and its data. Done from inside it, the app goes on at the person's own
 * ranch, on Inicio: the screen may be one of a sample cow. All here, not in the caller, because the
 * switch takes the demo's banner away, and the dialog in it.
 */
export function useDeleteDemo() {
  const { t } = useTranslation();
  const auth = useOptionalAuth();
  const navigate = useNavigate();
  const snackbar = useSnackbar();
  const { activeRanch, setActiveRanch } = useActiveRanch();
  const { own } = useDemoRanch();
  return useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      const { error, response } = await api.DELETE('/api/ranches/demo');
      if (!response.ok) throw refusal(error, response);
    },
    onSuccess: () => {
      snackbar.show({ kind: 'deleted', message: t('demo.delete.done') });
      if (activeRanch.is_demo) {
        if (own) setActiveRanch(own.id);
        navigate(HOME_PATH);
      }
      // It is gone either way: a list that couldn't be read again is only out of date. Not awaited,
      // so a weak signal doesn't hold the dialog open.
      void auth?.refreshAccount().catch(() => undefined);
    },
    onError: () => snackbar.show({ kind: 'error', message: t('demo.delete.error') }),
  });
}
