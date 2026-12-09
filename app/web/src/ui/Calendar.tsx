import {
  addMonths,
  addYears,
  endOfYear,
  format,
  getYear,
  setYear,
  startOfMonth,
  startOfYear,
} from 'date-fns';
import { useLayoutEffect, useRef, useState } from 'react';
import { DayPicker, type DateRange, type DayPickerProps } from 'react-day-picker';
import { enUS, es } from 'react-day-picker/locale';
import { useTranslation } from 'react-i18next';

import { cx, focusRing } from './cx';
import { fromIso } from './dates';
import { iconChevronDown, iconChevronLeft, iconChevronRight, iconChevronUp } from './icons/glyphs';
import { Icon } from './icons/Icon';

export type { DateRange };

type CalendarProps = DayPickerProps & {
  /** ISO days; dates outside them cannot be picked or navigated to. */
  minIso?: string;
  maxIso?: string;
};

// With no limit given, the year list spans this far back and ahead of today.
export const YEARS_BACK = 30;
export const YEARS_AHEAD = 10;

const iconButton = cx(
  'flex size-10 items-center justify-center rounded-full text-primary hover:bg-primary-10 disabled:cursor-not-allowed disabled:text-neutral-2 disabled:hover:bg-transparent',
  focusRing,
);

const classNames = {
  root: 'w-fit',
  months: 'flex',
  month_caption: 'hidden',
  weekday: 'size-11 type-label-sm font-semibold text-secondary-text',
  day: 'size-11 p-0.5 text-center type-body-md',
  day_button: cx(
    'size-10 rounded-full hover:bg-primary-10 disabled:cursor-not-allowed disabled:hover:bg-transparent',
    focusRing,
  ),
  selected: '[&>button]:bg-primary [&>button]:text-button-text [&>button]:hover:bg-primary',
  range_start: '',
  range_end: '',
  range_middle:
    'bg-primary-10 [&>button]:!bg-transparent [&>button]:!text-primary-text [&>button]:hover:!bg-primary-10',
  // Material marks today with an outline and the picked day with a fill.
  today: 'text-primary [&>button]:ring-1 [&>button]:ring-inset [&>button]:ring-primary',
  outside: 'text-secondary-text',
  disabled: 'text-neutral-3',
  hidden: 'invisible',
};

const min = (dates: (Date | undefined)[]) =>
  dates.filter((d): d is Date => d !== undefined).reduce((a, b) => (b < a ? b : a));
const max = (dates: (Date | undefined)[]) =>
  dates.filter((d): d is Date => d !== undefined).reduce((a, b) => (b > a ? b : a));

// The Material (M2) mobile calendar: "month year ▾" on the left opens a grid of years, arrows on
// the right step months, and the days always take six rows, so the popover keeps one size in both
// views and every month. Monday first, as the kit draws it; react-day-picker owns the day grid.
export function Calendar({ minIso, maxIso, ...props }: CalendarProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language.startsWith('es') ? es : enUS;
  const minDate = minIso ? fromIso(minIso) : undefined;
  const maxDate = maxIso ? fromIso(maxIso) : undefined;
  const disabled = [
    ...(minDate ? [{ before: minDate }] : []),
    ...(maxDate ? [{ after: maxDate }] : []),
  ];
  // Default bounds stretch to cover the month on show and any one-sided limit, so an old typed
  // date stays reachable and a lone limit never leaves the range inverted.
  const today = new Date();
  const anchor = props.defaultMonth ?? props.month;
  const first = startOfMonth(
    minDate ?? startOfYear(min([addYears(today, -YEARS_BACK), anchor, maxDate])),
  );
  const last = startOfMonth(
    maxDate ?? endOfYear(max([addYears(today, YEARS_AHEAD), anchor, minDate])),
  );
  const clamp = (date: Date) => {
    const month = startOfMonth(date);
    return month < first ? first : month > last ? last : month;
  };

  const [month, setMonth] = useState(() => clamp(anchor ?? today));
  const [view, setView] = useState<'days' | 'years'>('days');
  const years = view === 'years';

  const pickYear = (year: number) => {
    setMonth(clamp(setYear(month, year)));
    setView('days');
  };

  return (
    <div className="w-fit p-3 pt-1">
      <div className="flex h-12 items-center justify-between">
        <button
          type="button"
          aria-expanded={years}
          aria-label={`${format(month, 'LLLL yyyy', { locale })}, ${t('ui.chooseYear')}`}
          onClick={() => setView(years ? 'days' : 'years')}
          className={cx(
            'flex h-10 items-center gap-1 rounded-moon-i-xs pl-2 pr-1 type-label-lg capitalize text-primary-text hover:bg-primary-10',
            focusRing,
          )}
        >
          <span aria-live="polite">{format(month, 'LLLL yyyy', { locale })}</span>
          <Icon icon={years ? iconChevronUp : iconChevronDown} size={20} />
        </button>
        {!years && (
          <div className="flex">
            <button
              type="button"
              aria-label={t('ui.previousMonth')}
              disabled={month <= first}
              onClick={() => setMonth(clamp(addMonths(month, -1)))}
              className={iconButton}
            >
              <Icon icon={iconChevronLeft} size={20} />
            </button>
            <button
              type="button"
              aria-label={t('ui.nextMonth')}
              disabled={month >= last}
              onClick={() => setMonth(clamp(addMonths(month, 1)))}
              className={iconButton}
            >
              <Icon icon={iconChevronRight} size={20} />
            </button>
          </div>
        )}
      </div>
      {years ? (
        <YearGrid
          from={getYear(first)}
          to={getYear(last)}
          selected={getYear(month)}
          current={getYear(today)}
          label={t('ui.chooseYear')}
          onPick={pickYear}
        />
      ) : (
        <DayPicker
          {...props}
          locale={locale}
          weekStartsOn={1}
          showOutsideDays
          fixedWeeks
          hideNavigation
          month={month}
          onMonthChange={(next) => setMonth(clamp(next))}
          disabled={disabled}
          startMonth={first}
          endMonth={last}
          formatters={{
            formatWeekdayName: (day) => format(day, 'EEEEE', { locale }).toUpperCase(),
          }}
          classNames={classNames}
        />
      )}
    </div>
  );
}

// Same footprint as the six-row day grid. Opens scrolled to the shown year, with focus on it.
function YearGrid({
  from,
  to,
  selected,
  current,
  label,
  onPick,
}: {
  from: number;
  to: number;
  selected: number;
  current: number;
  label: string;
  onPick: (year: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const chosen = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const el = chosen.current;
    if (!box.current || !el) return;
    box.current.scrollTop = el.offsetTop - box.current.clientHeight / 2 + el.offsetHeight / 2;
    el.focus({ preventScroll: true });
  }, []);
  const years = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  return (
    <div
      ref={box}
      role="group"
      aria-label={label}
      className="relative grid h-[308px] w-[308px] grid-cols-3 content-start gap-y-2 overflow-y-auto py-1"
    >
      {years.map((year) => (
        <button
          key={year}
          ref={year === selected ? chosen : undefined}
          type="button"
          aria-pressed={year === selected}
          onClick={() => onPick(year)}
          className={cx(
            'mx-auto h-9 w-[72px] rounded-full type-body-md',
            year === selected
              ? 'bg-primary text-button-text'
              : cx('hover:bg-primary-10', year === current && 'text-primary font-semibold'),
            focusRing,
          )}
        >
          {year}
        </button>
      ))}
    </div>
  );
}
