import { useTranslation } from 'react-i18next';

import { Banner } from '../../../ui/Banner';
import { DateField } from '../../../ui/DateField';
import { RadioGroup } from '../../../ui/RadioGroup';
import { Select } from '../../../ui/Select';
import { TextArea } from '../../../ui/TextArea';
import type { AnimalDetail } from '../../animals/profile/api';
import { ILLNESSES, type Illness } from '../health/health';
import {
  CAUSES,
  EARLY_LOSS_DAYS,
  LATE_LOSS_DAYS,
  previewLoss,
  withKind,
  type AbortionCause,
  type AbortionDraft,
  type AbortionKind,
} from './abortion';
import { useAbortionDescription } from './useAbortionDescription';

interface AbortionFieldsProps {
  animal: AnimalDetail;
  draft: AbortionDraft;
  onChange: (draft: AbortionDraft) => void;
}

/**
 * event-flows 1.15 D, the abortion form: its date, Natural or Inducido, the cause, the illness
 * when the cause is Enfermedad, and the description. Under the date it says what the API will
 * record the loss as (domain-model §3.9): before 42 days since her service an early embryonic
 * death, from 260 days a calving anticipado. Used by the launcher's Aborto and by the calving
 * flow's "No, abortó".
 */
export function AbortionFields({ animal, draft, onChange }: AbortionFieldsProps) {
  const { t } = useTranslation();
  const description = useAbortionDescription(draft);
  const noun = t(`profile.kinds.${animal.kind}`).toLowerCase();
  const preview = previewLoss(animal, draft.date);

  return (
    <div className="flex flex-col gap-4">
      <DateField
        label={t('events.abortion.date')}
        required
        maxDate="today"
        minDate={animal.birth_date}
        value={draft.date}
        error={draft.date ? undefined : t('events.abortion.dateRequired')}
        onChange={(date) => onChange({ ...draft, date })}
      />
      {preview && preview.loss !== 'ABORTION' && (
        <Banner
          tone="info"
          title={t(`events.abortion.loss.${preview.loss}.title`)}
          className="w-full"
        >
          {t(`events.abortion.loss.${preview.loss}.body`, {
            days: preview.days,
            kind: noun,
            min: EARLY_LOSS_DAYS,
            max: LATE_LOSS_DAYS,
          })}
        </Banner>
      )}
      <RadioGroup
        label={t('events.abortion.kind')}
        variant="card"
        orientation="horizontal"
        buttonPosition="right"
        value={draft.kind}
        onChange={(kind) => onChange(withKind(draft, kind as AbortionKind))}
        options={(['NATURAL', 'INDUCIDO'] as const).map((kind) => ({
          value: kind,
          label: t(`events.abortion.kinds.${kind}`),
        }))}
      />
      {draft.kind && (
        <Select
          label={t('events.abortion.cause')}
          placeholder={t('events.abortion.causePlaceholder')}
          value={draft.cause}
          onChange={(cause) => onChange({ ...draft, cause: cause as AbortionCause, illness: '' })}
          options={CAUSES[draft.kind].map((cause) => ({
            value: cause,
            label: t(`events.abortion.causes.${cause}`),
          }))}
        />
      )}
      {draft.cause === 'ENFERMEDAD' && (
        <Select
          label={t('events.abortion.illness')}
          required
          placeholder={t('events.abortion.illnessPlaceholder')}
          value={draft.illness}
          onChange={(illness) => onChange({ ...draft, illness: illness as Illness })}
          options={ILLNESSES.map((illness) => ({
            value: illness,
            label: t(`profile.illnesses.${illness}`),
          }))}
        />
      )}
      <TextArea
        label={t('events.abortion.description')}
        placeholder={t(
          draft.cause === 'ENFERMEDAD'
            ? 'events.abortion.illnessDescriptionPlaceholder'
            : 'events.abortion.descriptionPlaceholder',
        )}
        maxLength={500}
        rows={3}
        value={description}
        onChange={(event) => onChange({ ...draft, description: event.target.value })}
      />
    </div>
  );
}
