import { useTranslation } from 'react-i18next';

import { useIsDesktop } from '../../../app/useIsDesktop';
import { cx } from '../../../ui/cx';
import { DateField } from '../../../ui/DateField';
import { NumberField } from '../../../ui/NumberField';
import { Select } from '../../../ui/Select';
import { TextArea } from '../../../ui/TextArea';
import { TextField } from '../../../ui/TextField';
import {
  DIET_REASONS,
  MAX_TEXT,
  type DietChangeReason,
  type DietChangeValues,
  type StepOneErrors,
} from './dietChange';

interface DietFieldsProps {
  values: DietChangeValues;
  onChange: <K extends keyof DietChangeValues>(key: K, value: DietChangeValues[K]) => void;
  /** Shown once the user tried to go on. */
  errors?: StepOneErrors;
  /** The animal's birth date: the API rejects an earlier start (before_birth). */
  minDate: string;
  /** Step 1 (the drawn form), step 2 (the V4 details), or both, as when editing. */
  part: 'change' | 'details' | 'all';
  /** Lay out for a narrow box (the event detail dialog) whatever the screen. */
  stacked?: boolean;
}

/**
 * The diet change's fields (event-flows 1.7 and v4 §1.11d), shared by the new-event form and the
 * edit mode of the event detail. The web modal sets them side by side (W 2017-341853).
 */
export function DietFields({
  values,
  onChange,
  errors = {},
  minDate,
  part,
  stacked,
}: DietFieldsProps) {
  const { t } = useTranslation();
  const desktop = useIsDesktop();
  const grid = cx('grid gap-4', desktop && !stacked && 'grid-cols-2');
  const required = t('events.diet.required');
  return (
    <div className={grid}>
      {part !== 'details' && (
        <>
          <DateField
            label={t('events.diet.since')}
            value={values.since}
            onChange={(value) => onChange('since', value)}
            maxDate="today"
            minDate={minDate}
            required
            error={errors.since && required}
          />
          <Select
            label={t('events.diet.reason')}
            placeholder={t('events.diet.reasonPlaceholder')}
            options={DIET_REASONS.map((value) => ({
              value,
              label: t(`events.diet.reasons.${value}`),
            }))}
            value={values.reason}
            onChange={(value) => onChange('reason', value as DietChangeReason)}
            required
            error={errors.reason && required}
          />
          <TextArea
            className="col-span-full"
            label={t('events.diet.description')}
            placeholder={t('events.diet.descriptionPlaceholder')}
            hint={errors.diet ? undefined : t('events.diet.descriptionHint')}
            value={values.diet}
            onChange={(event) => onChange('diet', event.target.value)}
            maxLength={MAX_TEXT}
            rows={3}
            required
            error={errors.diet && required}
          />
        </>
      )}
      {part !== 'change' && (
        <>
          <TextField
            className="col-span-full"
            label={t('events.diet.type')}
            placeholder={t('events.diet.typePlaceholder')}
            value={values.dietType}
            onChange={(event) => onChange('dietType', event.target.value)}
            maxLength={MAX_TEXT}
          />
          <NumberField
            label={t('events.diet.dailyKg')}
            value={values.dailyKg}
            onChange={(value) => onChange('dailyKg', value)}
            decimals={2}
            unit="kg"
          />
          <NumberField
            label={t('events.diet.dailyCost')}
            value={values.dailyCost}
            onChange={(value) => onChange('dailyCost', value)}
            decimals={2}
            unit="$"
          />
        </>
      )}
    </div>
  );
}
