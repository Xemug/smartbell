import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Select } from '../../../ui/Select';
import { TextField } from '../../../ui/TextField';
import { Wizard } from '../../../ui/Wizard';
import { today } from '../eventTypes';
import type { EventFlowProps } from '../flows';
import { newTreatment } from '../treatment/treatment';
import { TreatmentFields } from '../treatment/TreatmentFields';
import { ChangesFields } from './ChangesFields';
import {
  changesComplete,
  illnessBody,
  illnessStepDone,
  ILLNESSES,
  NO_CHANGES,
  type IllnessDraft,
} from './health';

/**
 * ID01 illness (event-flows 1.2, 1.3): the illness, its description and treatment, then the
 * optional diet and potrero changes. Picking an illness fills in its description (event-flows
 * 3.6) unless the user already wrote one.
 */
export function IllnessForm({ animal, record, recording, setDirty, cancel }: EventFlowProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState(0);
  const [draft, setDraftState] = useState<IllnessDraft>(() => ({
    illness: '',
    description: '',
    treatment: newTreatment(today()),
    changes: NO_CHANGES,
  }));
  // The description is ours until the user types in it.
  const [ownDescription, setOwnDescription] = useState(true);
  const setDraft = (patch: Partial<IllnessDraft>) => {
    setDraftState((current) => ({ ...current, ...patch }));
    setDirty(true);
  };
  const body = illnessBody(draft);

  return (
    <Wizard
      steps={[t('events.health.illness.step1'), t('events.health.illness.step2')]}
      step={step}
      onBack={step === 0 ? cancel : () => setStep(0)}
      onNext={() => {
        if (step === 0) setStep(1);
        else if (body) record(body);
      }}
      nextDisabled={step === 0 ? !illnessStepDone(draft) : !body || !changesComplete(draft.changes)}
      nextLoading={recording}
      finishLabel={t('events.health.illness.submit')}
    >
      {step === 0 ? (
        <div className="flex flex-col gap-4">
          <Select
            label={t('events.health.illness.illness')}
            required
            placeholder={t('events.health.illness.illness')}
            options={ILLNESSES.map((illness) => ({
              value: illness,
              label: t(`profile.illnesses.${illness}`),
            }))}
            value={draft.illness}
            onChange={(value) => {
              const illness = value as IllnessDraft['illness'];
              setDraft(
                ownDescription
                  ? { illness, description: t(`events.health.illness.descriptions.${illness}`) }
                  : { illness },
              );
            }}
          />
          <TextField
            label={t('events.health.description')}
            required
            placeholder={t('events.health.illness.descriptionPlaceholder')}
            maxLength={500}
            value={draft.description}
            onChange={(event) => {
              setOwnDescription(false);
              setDraft({ description: event.target.value });
            }}
          />
          <TreatmentFields
            value={draft.treatment}
            onChange={(treatment) => setDraft({ treatment })}
            dateLabel={t('events.health.illness.date')}
            minDate={animal.birth_date}
            showErrors
          />
        </div>
      ) : (
        <ChangesFields
          animal={animal}
          value={draft.changes}
          onChange={(changes) => setDraft({ changes })}
        />
      )}
    </Wizard>
  );
}
