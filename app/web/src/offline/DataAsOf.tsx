import { format, isSameDay } from 'date-fns';
import { es } from 'date-fns/locale';
import { useTranslation } from 'react-i18next';

import { iconClock } from '../ui/icons/glyphs';
import { Icon } from '../ui/icons/Icon';
import { useOnline } from './useOnline';

interface DataAsOfProps {
  /** When what the screen shows was read from the server (a query's `dataUpdatedAt`). */
  at: number | undefined;
  /** The last refresh got no answer, so the data is old even though the phone says it has signal. */
  failed?: boolean;
  /** What on this screen needs the signal, said once instead of beside each disabled button. */
  needsSignal?: string;
}

/** "Datos de las 14:05": how old the saved data on screen is. Nothing while it is fresh. */
export function DataAsOf({ at, failed = false, needsSignal }: DataAsOfProps) {
  const { t, i18n } = useTranslation();
  const online = useOnline();
  if (online && !failed) return null;
  const time = at ? new Date(at) : null;
  const locale = i18n.language.startsWith('es') ? es : undefined;
  return (
    <div className="flex items-start gap-2 text-secondary-text type-body-sm">
      <Icon icon={iconClock} size={16} className="mt-0.5 shrink-0" />
      <p className="min-w-0">
        {time && (
          <strong className="font-semibold">
            {isSameDay(time, new Date())
              ? t('offline.asOfToday', { time: format(time, 'HH:mm') })
              : t('offline.asOfDay', {
                  day: format(time, 'd MMM', { locale }),
                  time: format(time, 'HH:mm'),
                })}
          </strong>
        )}
        {time && !online && needsSignal && ' '}
        {!online && needsSignal}
      </p>
    </div>
  );
}
