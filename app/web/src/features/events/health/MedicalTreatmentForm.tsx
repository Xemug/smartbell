import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ConfirmDialog } from '../../../ui/ConfirmDialog';
import { DateField } from '../../../ui/DateField';
import { NumberField } from '../../../ui/NumberField';
import { Select } from '../../../ui/Select';
import { TextArea } from '../../../ui/TextArea';
import { Wizard } from '../../../ui/Wizard';
import { today } from '../eventTypes';
import type { EventFlowProps } from '../flows';
import {
  heatSyncNeedsWarning,
  MEDICAL_KINDS,
  medicalBody,
  medicalErrors,
  newMedicalDraft,
  suggestedKindWithdrawal,
  updateMedical,
  type MedicalDraft,
} from './health';

/**
 * ID03 medical treatment (event-flows 1.8, M 2071:260359): what kind (no default), when it starts
 * and the description, as in the frame, plus the days out of production it lacks. The kind
 * suggests them (domain-model §3.6) until the user types a number; Otros and Reducción de
 * producción de leche suggest none, so the user enters it. No drug list: a heat sync, a vaccine or
 * bST is no antibiotic.
 */
export function MedicalTreatmentForm({
  animal,
  record,
  recording,
  setDirty,
  cancel,
}: EventFlowProps) {
  const { t } = useTranslation();
  const [draft, setDraftState] = useState<MedicalDraft>(() => newMedicalDraft(today()));
  const setDraft = (patch: Partial<MedicalDraft>) => {
    setDraftState((current) => updateMedical(current, patch));
    setDirty(true);
  };
  const [warning, setWarning] = useState(false);
  const body = medicalBody(draft);
  const needsWarning = heatSyncNeedsWarning(draft.kind, animal.repro_state);
  const kindLabel = t(`profile.kinds.${animal.kind}`).toLowerCase();
  // A fresh form is not all red: Registrar stays off until the kind is picked.
  const errors = draft.kind ? medicalErrors(draft) : {};
  const error = (key: string | undefined) =>
    key ? t(`events.treatment.errors.${key}`) : undefined;
  const suggested = suggestedKindWithdrawal(draft.kind);
  const days = t('events.treatment.daysUnit', { defaultValue: 'días' });

  return (
    <Wizard
      steps={[t('events.health.medical.step')]}
      step={0}
      onBack={cancel}
      onNext={() => {
        if (!body) return;
        if (needsWarning) setWarning(true);
        else record(body);
      }}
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
          onChange={(kind) => setDraft({ kind: kind as MedicalDraft['kind'] })}
        />
        <DateField
          label={t('events.treatment.startDate')}
          required
          maxDate="today"
          minDate={animal.birth_date}
          value={draft.startDate}
          onChange={(startDate) => setDraft({ startDate })}
          error={error(errors.startDate)}
        />
        <TextArea
          label={t('events.health.medical.description')}
          placeholder={t('events.health.medical.placeholder')}
          maxLength={500}
          rows={3}
          value={draft.description}
          onChange={(event) => setDraft({ description: event.target.value })}
        />
        <NumberField
          label={t('profile.treatment.fuera')}
          required
          unit={days}
          value={draft.withdrawalDays}
          onChange={(withdrawalDays) => setDraft({ withdrawalDays })}
          hint={[
            suggested === null ? null : t('events.treatment.suggested', { count: suggested }) + '.',
            t('events.treatment.withdrawalHelp'),
          ]
            .filter(Boolean)
            .join(' ')}
          error={error(errors.withdrawalDays)}
        />
      </div>
      <ConfirmDialog
        danger
        open={warning}
        onOpenChange={setWarning}
        loading={recording}
        title={t('events.health.medical.pregnantWarning.title', { kind: kindLabel })}
        description={t('events.health.medical.pregnantWarning.body', {
          kind: t(`profile.kinds.${animal.kind}`),
          id: animal.control_id,
        })}
        confirmLabel={t('events.health.medical.pregnantWarning.confirm')}
        onConfirm={() => {
          const acknowledged = medicalBody(draft, true);
          if (acknowledged) record(acknowledged);
        }}
      />
    </Wizard>
  );
}
