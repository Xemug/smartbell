import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Wizard } from '../../../ui/Wizard';
import { today } from '../eventTypes';
import type { EventFlowProps } from '../flows';
import { dietChangeBody, EMPTY, isDirty, stepOneErrors, type DietChangeValues } from './dietChange';
import { DietFields } from './DietFields';

/**
 * "Registro de cambio de dieta" (event-flows 1.7, mobile-core D5; M 2071-259586, W 2017-341853).
 * Step 1 is the drawn form: start date, reason and the new diet. Step 2 asks for the details the
 * diet history shows (v4 §1.11d): diet type, kg and cost per day, all optional.
 */
export function DietChangeForm({ animal, record, recording, setDirty, cancel }: EventFlowProps) {
  const { t } = useTranslation();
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
      <DietFields
        part={step === 0 ? 'change' : 'details'}
        values={values}
        onChange={set}
        errors={errors}
        minDate={animal.birth_date}
      />
    </Wizard>
  );
}
