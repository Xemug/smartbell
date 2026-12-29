import { useTranslation } from 'react-i18next';

import { Checkbox } from '../../ui/Checkbox';
import { cx, focusRing } from '../../ui/cx';
import { iconCow, iconUser } from '../../ui/icons/glyphs';
import { Icon } from '../../ui/icons/Icon';
import type { Task } from './api';

interface TaskRowProps {
  task: Task;
  onOpen: (task: Task) => void;
  /** The tutorial task's checkbox ("Desaparece al momento de dar click en el check box"). */
  onCheck?: (task: Task) => void;
  busy?: boolean;
  /** The stop of the demo ranch's tour that outlines it. */
  tour?: string;
}

/**
 * One task (component "Cows in Heat", v4 §1.9, §3.2): a cow icon when it is about an animal, a
 * user icon when it is assigned, and the red Smartbell border, with no icon, for promo tasks.
 */
export function TaskRow({ task, onOpen, onCheck, busy = false, tour }: TaskRowProps) {
  const { t } = useTranslation();
  return (
    <li
      className={cx(
        'flex min-h-12 items-center gap-2 rounded-moon-i-sm border bg-neutral-1 pr-2',
        task.promo ? 'border-error' : 'border-secondary',
      )}
      data-testid="task-row"
      data-tour={tour}
    >
      <button
        type="button"
        onClick={() => onOpen(task)}
        className={cx(
          'flex min-h-12 flex-1 items-center gap-2 rounded-moon-i-sm py-2 pl-2 text-left type-body-lg text-primary-text',
          focusRing,
        )}
      >
        <span className="flex-1">{task.title}</span>
        {!task.promo && task.animal_id && (
          <Icon icon={iconCow} size={28} title={t('tasks.animalLinked')} className="text-primary" />
        )}
        {!task.promo && task.assignee_user_id && (
          <Icon icon={iconUser} size={24} title={t('tasks.assigned')} className="text-primary" />
        )}
      </button>
      {onCheck && (
        <Checkbox
          variant="outline"
          value={false}
          disabled={busy}
          onChange={() => onCheck(task)}
          aria-label={t('tasks.markDone', { title: task.title })}
        />
      )}
    </li>
  );
}
