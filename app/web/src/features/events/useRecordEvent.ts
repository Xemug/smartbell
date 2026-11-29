import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { useSnackbar } from '../../ui/useSnackbar';
import { animalKeys, ApiError } from '../animals/list/api';
import type { AnimalDetail } from '../animals/profile/api';
import { EVENT_ICONS, recordedKey, type EventKind } from './eventTypes';

export type EventCreate = components['schemas']['EventCreate'];

interface Options {
  /** Opened from a task or alert: the snackbar names the animal, as there is no profile behind. */
  fromTask?: boolean;
  /** After the snackbar and the refresh. Runs even if the form was closed meanwhile. */
  onRecorded?: () => void;
  /** After the error snackbar, saying whether the first event was recorded before the failure.
   * Runs even if the form was closed meanwhile. */
  onFailed?: (partly: boolean) => void;
}

/**
 * Records one event for an animal, or several in order (`[event, ...follow-ups]`): the POSTs, then the confirmation snackbar (event-flows 1.11,
 * also on phones) and a refresh of everything that shows the animal. A failure shows the
 * connection-error snackbar and leaves the form as it was, so the user can try again.
 */
export function useRecordEvent(
  animal: AnimalDetail,
  kind: EventKind,
  { fromTask, onRecorded, onFailed }: Options = {},
) {
  const { t } = useTranslation();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();
  // How many of the bodies of the current save are already on the server. A flow may record
  // several events at once (a pregnancy check and the diet change it brings); if a later one fails,
  // trying again sends only the rest, so the first is never recorded twice.
  const saved = useRef(0);
  const refresh = () =>
    // Her profile and bitácora, the lists that show her state, and the potreros (a health
    // event can move her to Enfermas).
    Promise.all([
      queryClient.invalidateQueries({ queryKey: animalKeys.all }),
      queryClient.invalidateQueries({ queryKey: animalKeys.groups }),
    ]);
  return useMutation({
    mutationFn: async (input: EventCreate | EventCreate[]) => {
      const bodies = Array.isArray(input) ? input : [input];
      for (const body of bodies.slice(saved.current)) {
        const { data, error, response } = await api.POST('/api/animals/{animal_id}/events', {
          params: { path: { animal_id: animal.id } },
          body,
        });
        if (!data) {
          const detail = (error as { detail?: unknown } | undefined)?.detail;
          throw new ApiError(typeof detail === 'string' ? detail : `http_${response.status}`);
        }
        saved.current += 1;
      }
    },
    onSuccess: async () => {
      saved.current = 0;
      const what = t(`events.recorded.${recordedKey(kind)}`);
      snackbar.show({
        kind: 'success',
        icon: EVENT_ICONS[kind],
        message: fromTask
          ? t('events.recordedFor', {
              kind: t(`profile.kinds.${animal.kind}`),
              id: animal.control_id,
              what: what.toLowerCase(),
            })
          : what,
      });
      await refresh();
      onRecorded?.();
    },
    onError: () => {
      // Part of it may be recorded already: show it.
      if (saved.current > 0) void refresh();
      snackbar.show({ kind: 'error', message: t('events.connectionError') });
      onFailed?.(saved.current > 0);
    },
  });
}
