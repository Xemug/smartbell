import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useIsDesktop } from '../../../app/useIsDesktop';
import { DateField } from '../../../ui/DateField';
import { NumberField } from '../../../ui/NumberField';
import { Select } from '../../../ui/Select';
import { TextArea } from '../../../ui/TextArea';
import { TextField } from '../../../ui/TextField';
import { cx } from '../../../ui/cx';
import { Wizard } from '../../../ui/Wizard';
import { today } from '../eventTypes';
import type { EventFlowProps } from '../flows';
import {
  DIET_REASONS,
  dietChangeBody,
  EMPTY,
  isDirty,
  MAX_TEXT,
  stepOneErrors,
  type DietChangeReason,
  type DietChangeValues,
} from './dietChange';

/**
 * "Registro de cambio de dieta" (event-flows 1.7, mobile-core D5; M 2071-259586, W 2017-341853).
 * Step 1 is the drawn form: start date, reason and the new diet. Step 2 asks for the details the
 * diet history shows (v4 §1.11d): diet type, kg and cost per day, all optional.
 */
export function DietChangeForm({ animal, record, recording, setDirty, cancel }: EventFlowProps) {
  const { t } = useTranslation();
  // The web modal sets fields side by side (W 2017-341853); the phone stacks them.
  const grid = cx('grid gap-4', useIsDesktop() && 'grid-cols-2');
  const [step, setStep] = useState(0);
  const [values, setValues] = useState<DietChangeValues>(() => ({ ...EMPTY, since: today() }));
  const [showErrors, setShowErrors] = useState(false);

  const set = <K extends keyof DietChangeValues>(key: K, value: DietChangeValues[K]) => {
    const next = { ...values, [key]: value };
    setValues(next);
    // The start date comes filled in, so only what the user typed or picked counts.
    setDirty(isDirty(next));
  };

  const errors = showErrors ? stepOneErrors(values) : {};
  const required = t('events.diet.required');

  return (
    <Wizard
      steps={[t('events.diet.steps.change'), t('events.diet.steps.details')]}
      step={step}
      // The shell asks before throwing data away; going back to step 1 keeps it.
      onBack={step === 0 ? cancel : () => setStep(0)}
      onNext={() => {
        if (step === 0) {
          if (Object.keys(stepOneErrors(values)).length > 0) {
            setShowErrors(true);
            return;
          }
          setStep(1);
          return;
        }
        record(dietChangeBody(values));
      }}
      finishLabel={t('events.diet.submit')}
      nextLoading={recording}
    >
      {step === 0 ? (
        <div className={grid}>
          <DateField
            label={t('events.diet.since')}
            value={values.since}
            onChange={(value) => set('since', value)}
            maxDate="today"
            // The API rejects a date before she was born (before_birth).
            minDate={animal.birth_date}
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
            onChange={(value) => set('reason', value as DietChangeReason)}
            required
            error={errors.reason && required}
          />
          <TextArea
            className="col-span-full"
            label={t('events.diet.description')}
            placeholder={t('events.diet.descriptionPlaceholder')}
            hint={errors.diet ? undefined : t('events.diet.descriptionHint')}
            value={values.diet}
            onChange={(event) => set('diet', event.target.value)}
            maxLength={MAX_TEXT}
            rows={3}
            required
            error={errors.diet && required}
          />
        </div>
      ) : (
        <div className={grid}>
          <TextField
            className="col-span-full"
            label={t('events.diet.type')}
            placeholder={t('events.diet.typePlaceholder')}
            value={values.dietType}
            onChange={(event) => set('dietType', event.target.value)}
            maxLength={MAX_TEXT}
          />
          <NumberField
            label={t('events.diet.dailyKg')}
            value={values.dailyKg}
            onChange={(value) => set('dailyKg', value)}
            decimals={2}
            unit="kg"
          />
          <NumberField
            label={t('events.diet.dailyCost')}
            value={values.dailyCost}
            onChange={(value) => set('dailyCost', value)}
            decimals={2}
            unit="$"
          />
        </div>
      )}
    </Wizard>
  );
}
