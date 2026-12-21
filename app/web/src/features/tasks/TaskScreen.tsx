import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { cx, focusRing } from '../../ui/cx';
import { iconX } from '../../ui/icons/glyphs';
import { Icon } from '../../ui/icons/Icon';
import { TASKS_PATH } from './taskList';

/**
 * The "× Nueva tarea" / "× Observar parto vaca 3455" screen (v4 §1.10–1.11): full width on phones,
 * a centred card on the web. × goes back to the home.
 */
export function TaskScreen({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col lg:p-4">
      <div className="flex flex-col overflow-hidden bg-neutral-1 lg:rounded-moon-i-sm lg:shadow-sm">
        <header className="flex items-center gap-2 bg-primary-dark px-4 py-4 text-button-text">
          <button
            type="button"
            onClick={() => navigate(TASKS_PATH)}
            aria-label={t('tasks.form.close')}
            className={cx('flex size-8 items-center justify-center rounded-full', focusRing)}
          >
            <Icon icon={iconX} size={20} />
          </button>
          <h1 className="type-title-md font-bold">{title}</h1>
        </header>
        <div className="flex flex-col gap-4 p-4">{children}</div>
      </div>
    </div>
  );
}
