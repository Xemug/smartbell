import { addYears, endOfYear, startOfYear } from 'date-fns';
import { DayPicker, type DateRange, type DayPickerProps } from 'react-day-picker';
import { enUS, es } from 'react-day-picker/locale';
import { useTranslation } from 'react-i18next';

import { cx, focusRing } from './cx';
import { fromIso } from './dates';

export type { DateRange };

type CalendarProps = DayPickerProps & {
  /** ISO days; dates outside them cannot be picked or navigated to. */
  minIso?: string;
  maxIso?: string;
};

// With no limit given, the year list spans this far back and ahead of today.
export const YEARS_BACK = 30;
export const YEARS_AHEAD = 10;

const navButton = cx(
  'absolute top-0 z-10 flex size-10 items-center justify-center rounded-full text-primary hover:bg-primary-10 aria-disabled:cursor-not-allowed aria-disabled:text-neutral-2 aria-disabled:hover:bg-transparent',
  focusRing,
);

const classNames = {
  root: 'relative w-fit p-3',
  months: 'flex',
  month: 'relative',
  button_previous: cx(navButton, 'left-0'),
  button_next: cx(navButton, 'right-0'),
  chevron: 'size-5 fill-current',
  month_caption: 'mx-10 flex h-10 items-center justify-center',
  // Native selects, invisible over their labels: phones get the system wheel.
  dropdowns: 'flex items-center gap-1',
  dropdown_root:
    'relative inline-flex h-9 items-center rounded-moon-i-xs px-2 hover:bg-primary-10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary',
  dropdown: 'absolute inset-0 z-10 w-full cursor-pointer appearance-none opacity-0',
  caption_label: 'ramp-card-title inline-flex items-center gap-1 whitespace-nowrap capitalize',
  weekday: 'size-11 type-label-sm font-normal capitalize text-secondary-text',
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
  today: 'font-semibold text-primary',
  outside: 'text-secondary-text',
  disabled: 'text-neutral-3',
  hidden: 'invisible',
};

// Monday first, as the kit draws it. react-day-picker owns the grid keyboard model.
// Always six week rows, so the popover keeps its size from month to month, and month and year
// selectors in the header, so a birth date years back is two picks away rather than many taps.
export function Calendar({ minIso, maxIso, ...props }: CalendarProps) {
  const { i18n } = useTranslation();
  const min = minIso ? fromIso(minIso) : undefined;
  const max = maxIso ? fromIso(maxIso) : undefined;
  const disabled = [...(min ? [{ before: min }] : []), ...(max ? [{ after: max }] : [])];
  // Default bounds stretch to cover the month on show and any one-sided limit, so an old typed
  // date stays reachable and a lone limit never leaves the range inverted.
  const today = new Date();
  const anchor = props.defaultMonth ?? props.month;
  const startMonth =
    min ??
    startOfYear(
      [addYears(today, -YEARS_BACK), anchor, max]
        .filter((d): d is Date => d !== undefined)
        .reduce((a, b) => (b < a ? b : a)),
    );
  const endMonth =
    max ??
    endOfYear(
      [addYears(today, YEARS_AHEAD), anchor, min]
        .filter((d): d is Date => d !== undefined)
        .reduce((a, b) => (b > a ? b : a)),
    );
  return (
    <DayPicker
      {...props}
      locale={i18n.language.startsWith('es') ? es : enUS}
      weekStartsOn={1}
      showOutsideDays
      fixedWeeks
      captionLayout="dropdown"
      navLayout="around"
      reverseYears
      disabled={disabled}
      startMonth={startMonth}
      endMonth={endMonth}
      classNames={classNames}
    />
  );
}
