import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Select } from '../../../ui/Select';
import { TextArea } from '../../../ui/TextArea';
import { Wizard } from '../../../ui/Wizard';
import { today } from '../eventTypes';
import type { EventFlowProps } from '../flows';
import { newTreatment, updateTreatment } from '../treatment/treatment';
import { TreatmentFields } from '../treatment/TreatmentFields';
import { MEDICAL_KINDS, medicalBody, type MedicalDraft } from './health';

/**
 * ID03 medical treatment (event-flows 1.8, M 2071:260359): what kind (no default), the
 * description and the treatment given. A heat synchronisation suggests 2 days out of production.
 */
export function MedicalTreatmentForm({
  animal,
  record,
  recording,
  setDirty,
  cancel,
}: EventFlowProps) {
  const { t } = useTranslation();
  const [draft, setDraftState] = useState<MedicalDraft>(() => ({
    kind: '',
    description: '',
    // No drug by default: a vaccine or hormones must not start on Antibiótico's 10 days.
    treatment: newTreatment(today(), { type: '' }),
  }));
  const setDraft = (patch: Partial<MedicalDraft>) => {
    setDraftState((current) => ({ ...current, ...patch }));
    setDirty(true);
  };
  const heatSync = draft.kind === 'SINCRONIZACION_CELO';
  const body = medicalBody(draft);

  return (
    <Wizard
      steps={[t('events.health.medical.step')]}
      step={0}
      onBack={cancel}
      onNext={() => body && record(body)}
      nextDisabled={!body}
      nextLoading={recording}
      finishLabel={t('events.registrar')}
    >
      <div className="flex flex-col gap-4">
        <Select
          label={t('events.health.medical.kind')}
          required
          placeholder={t('events.treatment.selectType')}
          options={MEDICAL_KINDS.map((kind) => ({
            value: kind,
            label: t(`events.health.medical.kinds.${kind}`),
          }))}
          value={draft.kind}
          onChange={(value) => {
            const kind = value as MedicalDraft['kind'];
            // Re-suggest the withdrawal for the new kind, unless the user typed one.
            const treatment = draft.treatment.withdrawalEdited
              ? draft.treatment
              : updateTreatment(
                  draft.treatment,
                  { presentation: draft.treatment.presentation },
                  { heatSync: kind === 'SINCRONIZACION_CELO' },
                );
            setDraft({ kind, treatment });
          }}
        />
        <TextArea
          label={t('events.health.medical.description')}
          placeholder={t('events.health.medical.placeholder')}
          maxLength={500}
          rows={3}
          value={draft.description}
          onChange={(event) => setDraft({ description: event.target.value })}
        />
        <TreatmentFields
          value={draft.treatment}
          onChange={(treatment) => setDraft({ treatment })}
          heatSync={heatSync}
          minDate={animal.birth_date}
          // A fresh form is not all red: Registrar stays off until the type is picked.
          showErrors={draft.treatment.type !== ''}
        />
      </div>
    </Wizard>
  );
}
