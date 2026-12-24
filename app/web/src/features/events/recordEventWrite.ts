import { api } from '../../api/client';
import type { components } from '../../api/schema';
import i18n from '../../i18n';
import { notify } from '../../ui/useSnackbar';
import { animalKeys } from '../animals/list/api';
import { reportKeys } from '../reports/overview/api';
import type { AnimalDetail } from '../animals/profile/api';
import { attempt, failure, newId, WriteRefused } from '../../offline/errors';
import { defineWrite } from '../../offline/queue';
import { refusedWrites } from '../../offline/refused';
import { EVENT_ICONS, recordedKey, type EventKind } from './eventTypes';

export type EventCreate = components['schemas']['EventCreate'];

export interface RecordEventInput {
  animal: Pick<AnimalDetail, 'id' | 'kind' | 'control_id'>;
  /** The form's kind: what the snackbar names if the first body's type isn't an event kind. */
  kind: EventKind;
  fromTask: boolean;
  /** One event, or an event and its follow-ups in order (`[event, ...changes]`). */
  bodies: EventCreate | EventCreate[];
}

export interface RecordEventVars {
  id: string;
  ranchId: string | null;
  userId: string | null;
  animalId: string;
  /** For the snackbar and the lists, which name the animal. */
  animal: { kind: AnimalDetail['kind']; control_id: string };
  recorded: EventKind;
  fromTask: boolean;
  /** Every body carries its client id, so a replay answers what is stored instead of a copy. */
  bodies: EventCreate[];
}

/** How many of the bodies reached the server: all of them, or the save stopped at a refusal. */
export interface RecordEventOutcome {
  saved: number;
  total: number;
  /** For an abortion, the class the API recorded it as (domain-model §3.9). */
  loss: components['schemas']['LossKind'] | null;
  /** Why the first follow-up not saved was refused. */
  refusal: { code: string; detail: string | null } | null;
}

/**
 * Records one event for an animal, or one event and its follow-ups (a pregnancy check and the diet
 * change it brings), as one queued write: the POSTs go in order, and a send cut off midway is sent
 * again whole. The bodies already stored answer 200 with what is stored, so nothing is recorded
 * twice (idempotent-event-create-with-client-ids).
 *
 * The first body refused ends the write. A follow-up refused leaves the event recorded: the write
 * counts as done and the snackbar says which changes did not go through.
 */
export const recordEventWrite = defineWrite<RecordEventInput, RecordEventVars, RecordEventOutcome>({
  key: 'recordEvent',
  prepare({ animal, kind, fromTask, bodies }, { id, ranchId }) {
    const list = (Array.isArray(bodies) ? bodies : [bodies]).map((body) => ({
      ...body,
      id: body.id ?? newId(),
    }));
    const first = list[0]?.payload.type;
    return {
      id,
      ranchId,
      animalId: animal.id,
      animal: { kind: animal.kind, control_id: animal.control_id },
      recorded: first && first in EVENT_ICONS ? (first as EventKind) : kind,
      fromTask,
      bodies: list,
    };
  },
  // Each event is checked against what she already has, so hers go in the order they were made.
  scope: ({ animalId }) => animalId,
  async send({ animalId, ranchId, bodies }) {
    let saved = 0;
    let loss: RecordEventOutcome['loss'] = null;
    let refusal: RecordEventOutcome['refusal'] = null;
    for (const body of bodies) {
      const { data, error, response } = await attempt((signal) =>
        api.POST('/api/animals/{animal_id}/events', {
          signal,
          params: { path: { animal_id: animalId } },
          body,
          headers: ranchId ? { 'X-Ranch-Id': ranchId } : undefined,
        }),
      );
      if (!data) {
        const failed = failure(response.status, error);
        if (saved > 0 && failed instanceof WriteRefused) {
          refusal = { code: failed.code, detail: failed.detail };
          break;
        }
        throw failed;
      }
      // Optional here: a follow-up's response, or a stubbed one, may not carry it.
      if (saved === 0) loss = (data as Partial<typeof data>).derived?.loss ?? null;
      saved += 1;
    }
    return { saved, total: bodies.length, loss, refusal };
  },
  describe({ recorded, animal }) {
    return i18n.t('offline.eventLabel', {
      what: i18n.t(`events.kinds.${recorded}`),
      kind: i18n.t(`profile.kinds.${animal.kind}`),
      id: animal.control_id,
    });
  },
  async onSent({ client, vars, result, queued }) {
    const t = i18n.t.bind(i18n);
    const { recorded, animal, fromTask } = vars;
    const what = t(
      result.loss && result.loss !== 'ABORTION'
        ? `events.recorded.loss.${result.loss}`
        : `events.recorded.${recordedKey(recorded)}`,
    );
    // Opened from a task, or sent after the user left the form: no profile behind, so it names her.
    const message =
      fromTask || queued
        ? t('events.recordedFor', {
            kind: t(`profile.kinds.${animal.kind}`),
            id: animal.control_id,
            what: what.toLowerCase(),
          })
        : what;
    // Sent after the user left: the changes not saved go on the list, so they aren't forgotten.
    if (queued && result.saved < result.total)
      refusedWrites.add({
        id: `${vars.id}:changes`,
        userId: vars.userId,
        kind: recordEventWrite.key,
        label: t('offline.changesLabel', { what: recordEventWrite.describe(vars) }),
        code: result.refusal?.code ?? 'unknown',
        detail: result.refusal?.detail ?? null,
        at: new Date().toISOString(),
      });
    notify(
      result.saved < result.total
        ? { kind: 'error', message: t('events.changesFailed', { what: message }) }
        : { kind: 'success', icon: EVENT_ICONS[recorded], message },
    );
    // Her profile and bitácora, the lists that show her state, and the potreros (a health
    // event can move her to Enfermas). The report too: it counts events, and may be the open screen.
    await Promise.all([
      client.invalidateQueries({ queryKey: animalKeys.all }),
      client.invalidateQueries({ queryKey: animalKeys.groups }),
      client.invalidateQueries({ queryKey: reportKeys.all }),
    ]);
  },
});
