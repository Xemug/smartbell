import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { useActiveRanch } from '../../app/useActiveRanch';
import { useSnackbar } from '../../ui/useSnackbar';
import type { EventKind } from '../events/eventTypes';
import { useEventLauncher, type EventOutcome } from '../events/launcherContext';
import { heatRecorded } from '../onboarding/tour/tourState';
import { completeTask, fetchTask, taskKeys, type Task } from './api';
import { isHeatTask, RULE_KINDS } from './taskList';

/** Opens the event form an automatic task asks for, and sees that the task closes with it. */
export function useTaskEvent() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const snackbar = useSnackbar();
  const { openEvent } = useEventLauncher();
  const { activeRanch } = useActiveRanch();
  return async (task: Task, animalId: string, kind: EventKind): Promise<EventOutcome> => {
    const recorded = await openEvent(animalId, kind, task.id);
    if (recorded && activeRanch.is_demo && isHeatTask(task)) heatRecorded(activeRanch.id, recorded);
    // Queued offline: the queue's snackbar has said so, and the server closes the task when
    // the event syncs. Asking for the task now would only fail and say it is still open.
    if (!recorded || recorded === 'queued') return recorded;
    // The event usually closes the task through its alert. If it is still open (an event
    // the alert doesn't match), the user did the task: close it by hand.
    try {
      const fresh = await fetchTask(task.id);
      if (fresh.status === 'OPEN' && !RULE_KINDS.has(fresh.kind)) await completeTask(task.id);
    } catch {
      // The event is in; say so, or the user may record it twice.
      snackbar.show({ kind: 'error', message: t('tasks.stillOpen') });
    }
    await queryClient.invalidateQueries({ queryKey: taskKeys.all });
    return recorded;
  };
}
