import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RadioGroup } from '../../../ui/RadioGroup';
import { Wizard } from '../../../ui/Wizard';
import { useAnimalEvents } from '../../animals/profile/api';
import { today } from '../eventTypes';
import type { EventFlowProps } from '../flows';
import { newTreatment } from '../treatment/treatment';
import { TreatmentFields } from '../treatment/TreatmentFields';
import { followupBody, type FollowupOutcome } from './health';

/**
 * ID01 treatment follow-up (event-flows 1.4, 1.5; M 2021:202307): Tratamiento exitoso cures her
 * (the HEALTH alert closes and the API sends her back to her potrero), Cambio de tratamiento asks
 * for the new treatment and she stays sick. Opened from the illness or accident in the bitácora.
 */
export function FollowUp({ animal, record, recording, setDirty, cancel }: EventFlowProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState(0);
  const [outcome, setOutcome] = useState<FollowupOutcome | ''>('');
  const [treatment, setTreatment] = useState(() => newTreatment(today()));
  const events = useAnimalEvents(animal.id);
  // The header names what is being treated (event-flows 1.5: "Mastitis").
  const latest = events.data?.find(
    (event) => event.type === 'ILLNESS' || event.type === 'ACCIDENT',
  );
  const what =
    latest?.type === 'ILLNESS' && typeof latest.payload.illness === 'string'
      ? t(`profile.illnesses.${latest.payload.illness}`)
      : latest?.type === 'ACCIDENT'
        ? t('events.kinds.ACCIDENT')
        : null;
  const body = followupBody(outcome, treatment, today());
  const changing = outcome === 'CHANGE';

  return (
    <Wizard
      // A cure is saved from the first step; only a change of treatment has a second.
      steps={[
        t('events.health.followup.step1'),
        ...(changing
          ? [
              what
                ? t('events.health.followup.step2Named', { what })
                : t('events.health.followup.step2'),
            ]
          : []),
      ]}
      step={step}
      onBack={step === 0 ? cancel : () => setStep(0)}
      onNext={() => {
        if (step === 0 && changing) setStep(1);
        else if (body) record(body);
      }}
      nextDisabled={step === 0 ? outcome === '' : !body}
      nextLoading={recording}
      nextLabel={changing ? undefined : t('events.registrar')}
      finishLabel={t('events.registrar')}
    >
      {step === 0 ? (
        <RadioGroup
          label={t('events.health.followup.question')}
          variant="card"
          buttonPosition="right"
          options={(['SUCCESS', 'CHANGE'] as const).map((value) => ({
            value,
            label: t(`events.health.followup.${value}`),
          }))}
          value={outcome}
          onChange={(value) => {
            setOutcome(value as FollowupOutcome);
            setDirty(true);
          }}
        />
      ) : (
        <TreatmentFields
          value={treatment}
          onChange={(next) => {
            setTreatment(next);
            setDirty(true);
          }}
          // Not before what it follows: the engine judges a follow-up by the illness before it.
          minDate={latest?.occurred_on ?? animal.birth_date}
          showErrors
        />
      )}
    </Wizard>
  );
}
