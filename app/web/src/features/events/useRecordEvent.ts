import { useMutation, useQueryClient } from '@tanstack/react-query';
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
  /** After the error snackbar. Runs even if the form was closed meanwhile. */
  onFailed?: () => void;
}

/** How many of the bodies reached the server: all of them, or the save stopped at a failure. */
interface Outcome {
  saved: number;
  total: number;
  /** What the snackbar names: the first event's type (the calving flow can save an abortion)
   * and, for an abortion, the class the API recorded it as (domain-model §3.9). */
  recorded: EventKind;
  loss: components['schemas']['LossKind'] | null;
}

/**
 * Records one event for an animal, or one event and its follow-ups in order (`[event, ...changes]`,
 * e.g. a pregnancy check and the diet change it brings): the POSTs, then the confirmation snackbar
 * (event-flows 1.11, also on phones) and a refresh of everything that shows the animal.
 *
 * If the first POST fails nothing was recorded: the connection-error snackbar shows and the form
 * stays as it was, so the user can try again. If a follow-up fails, the event itself is recorded,
 * so the save counts as done (the form closes, a task closes itself) and the snackbar says which
 * changes did not go through. Retrying would risk recording the event twice.
 */
export function useRecordEvent(
  animal: AnimalDetail,
  kind: EventKind,
  { fromTask, onRecorded, onFailed }: Options = {},
) {
  const { t } = useTranslation();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: EventCreate | EventCreate[]): Promise<Outcome> => {
      const bodies = Array.isArray(input) ? input : [input];
      const first = bodies[0]?.payload.type;
      const recorded = first && first in EVENT_ICONS ? (first as EventKind) : kind;
      let saved = 0;
      let loss: Outcome['loss'] = null;
      for (const body of bodies) {
        const { data, error, response } = await api.POST('/api/animals/{animal_id}/events', {
          params: { path: { animal_id: animal.id } },
          body,
        });
        if (!data) {
          if (saved > 0) break;
          const detail = (error as { detail?: unknown } | undefined)?.detail;
          throw new ApiError(typeof detail === 'string' ? detail : `http_${response.status}`);
        }
        // Optional here: a follow-up's response, or a stubbed one, may not carry it.
        if (saved === 0) loss = (data as Partial<typeof data>).derived?.loss ?? null;
        saved += 1;
      }
      return { saved, total: bodies.length, recorded, loss };
    },
    onSuccess: async ({ saved, total, recorded, loss }) => {
      const what = t(
        loss && loss !== 'ABORTION'
          ? `events.recorded.loss.${loss}`
          : `events.recorded.${recordedKey(recorded)}`,
      );
      const message = fromTask
        ? t('events.recordedFor', {
            kind: t(`profile.kinds.${animal.kind}`),
            id: animal.control_id,
            what: what.toLowerCase(),
          })
        : what;
      snackbar.show(
        saved < total
          ? { kind: 'error', message: t('events.changesFailed', { what: message }) }
          : { kind: 'success', icon: EVENT_ICONS[recorded], message },
      );
      // Her profile and bitácora, the lists that show her state, and the potreros (a health
      // event can move her to Enfermas).
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: animalKeys.all }),
        queryClient.invalidateQueries({ queryKey: animalKeys.groups }),
      ]);
      onRecorded?.();
    },
    onError: () => {
      snackbar.show({ kind: 'error', message: t('events.connectionError') });
      onFailed?.();
    },
  });
}
