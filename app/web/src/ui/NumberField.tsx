import { forwardRef, useLayoutEffect, useState, type ChangeEvent } from 'react';

import { groupThousands, sanitizeNumber } from './sanitize';
import { TextField, type TextFieldProps } from './TextField';

type NumberFieldProps = Omit<TextFieldProps, 'type' | 'value' | 'onChange' | 'inputMode'> & {
  /**
   * The plain number, without the thousands commas the field shows ("1440.5" reads "1,440.5").
   * Kept as typed, so "12." survives while the user is still entering decimals.
   */
  value?: string;
  onChange?: (value: string) => void;
  /** Digits allowed after the point; 0 means whole numbers only. */
  decimals?: number;
  /** Counts the plain number; the commas are free. */
  maxLength?: number;
  unit?: string;
};

// Where the caret goes in `shown` so that `count` characters other than commas stay before it.
function caretAfter(shown: string, count: number): number {
  let position = 0;
  for (let seen = 0; seen < count && position < shown.length; position++) {
    if (shown[position] !== ',') seen++;
  }
  return position;
}

export const NumberField = forwardRef<HTMLInputElement, NumberFieldProps>(function NumberField(
  { value, onChange, decimals = 0, maxLength, unit, ...props },
  ref,
) {
  const [caret, setCaret] = useState<{ input: HTMLInputElement; position: number }>();
  // Regrouping rewrites the text, which would send the caret to the end after an edit in the middle.
  useLayoutEffect(() => {
    caret?.input.setSelectionRange(caret.position, caret.position);
  }, [caret]);

  const change = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const typed = sanitizeNumber(input.value, decimals);
    const fits = maxLength === undefined || typed.length <= maxLength;
    const next = fits ? typed : (value ?? '');
    const before = input.value.slice(0, input.selectionStart ?? input.value.length);
    const shown = groupThousands(next);
    let position = caretAfter(shown, sanitizeNumber(before, decimals).length - (fits ? 0 : 1));
    // Delete on a comma removes nothing, so step over it or the key would stay stuck there.
    const { inputType } = event.nativeEvent as InputEvent;
    if (inputType === 'deleteContentForward' && next === value && shown[position] === ',') {
      position++;
    }
    setCaret({ input, position });
    if (next !== value) onChange?.(next);
  };
  return (
    <TextField
      ref={ref}
      {...props}
      suffix={unit}
      value={value === undefined ? undefined : groupThousands(value)}
      onChange={change}
      inputMode={decimals > 0 ? 'decimal' : 'numeric'}
    />
  );
});
