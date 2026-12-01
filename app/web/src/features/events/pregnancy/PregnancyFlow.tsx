import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '../../../ui/Button';
import { Checkbox } from '../../../ui/Checkbox';
import { DateField } from '../../../ui/DateField';
import { iconChevronLeft } from '../../../ui/icons/glyphs';
import { NumberField } from '../../../ui/NumberField';
import { Select } from '../../../ui/Select';
import { Stepper } from '../../../ui/Stepper';
import { TextArea } from '../../../ui/TextArea';
import { TextField } from '../../../ui/TextField';
import { useGroupList } from '../../groups/api';
import { groupName, movableGroups } from '../../groups/labels';
import { MAX_TEXT, type DietChangeValues } from '../diet/dietChange';
import { today } from '../eventTypes';
import type { EventFlowProps } from '../flows';
import {
  blocker,
  NO_DIET,
  pregnancyBodies,
  type PregnancyForm,
  type PregnancyMethod,
  type PregnancyResult,
} from './pregnancyModel';

const STEPS = 3;
const DESCRIPTION_MAX = MAX_TEXT;

function BackButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <Button variant="ghost" leadingIcon={iconChevronLeft} onClick={onClick}>
      {t('ui.back')}
    </Button>
  );
}

/** The diet change form's fields (features/events/diet), minus the reason and start date. */
function DietSection({
  diet,
  setDiet,
  missing,
}: {
  diet: DietChangeValues;
  setDiet: (patch: Partial<DietChangeValues>) => void;
  missing: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextArea
        className="col-span-full"
        label={t('events.diet.description')}
        placeholder={t('events.diet.descriptionPlaceholder')}
        hint={missing ? undefined : t('events.diet.descriptionHint')}
        value={diet.diet}
        onChange={(e) => setDiet({ diet: e.target.value })}
        maxLength={MAX_TEXT}
        rows={2}
        required
        error={missing ? t('events.diet.required') : undefined}
      />
      <TextField
        className="col-span-full"
        label={t('events.diet.type')}
        placeholder={t('events.diet.typePlaceholder')}
        value={diet.dietType}
        onChange={(e) => setDiet({ dietType: e.target.value })}
        maxLength={MAX_TEXT}
      />
      <NumberField
        label={t('events.diet.dailyKg')}
        value={diet.dailyKg}
        onChange={(dailyKg) => setDiet({ dailyKg })}
        decimals={2}
        unit="kg"
      />
      <NumberField
        label={t('events.diet.dailyCost')}
        value={diet.dailyCost}
        onChange={(dailyCost) => setDiet({ dailyCost })}
        decimals={2}
        unit="$"
      />
    </div>
  );
}

/** "Cambios por preñez": a box per change; ticking it turns its fields on and makes them required. */
function PregnancyChanges({
  animalGroupId,
  form,
  update,
  dietMissing,
}: {
  animalGroupId: string | null;
  form: PregnancyForm;
  update: (patch: Partial<PregnancyForm>) => void;
  dietMissing: boolean;
}) {
  const { t } = useTranslation();
  const groups = useGroupList();
  const list = groups.data ?? [];
  // No group is General (domain-model §7): it is where she is, so it can't be picked.
  const current = animalGroupId ?? list.find((g) => g.preset === 'GENERAL')?.id;
  const options = movableGroups(list, false).map((g) => ({
    value: g.id,
    label:
      g.id === current ? t('profile.potrero.current', { name: groupName(g, t) }) : groupName(g, t),
    disabled: g.id === current,
  }));
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2 type-label-md">{t('events.pregnancy.changes')}</legend>
      <Checkbox
        label={t('events.pregnancy.diet')}
        value={form.dietOn}
        onChange={(dietOn) => update({ dietOn, ...(dietOn ? {} : { diet: NO_DIET }) })}
      />
      {form.dietOn && (
        <DietSection
          diet={form.diet}
          setDiet={(patch) => update({ diet: { ...form.diet, ...patch } })}
          missing={dietMissing}
        />
      )}
      <div className="grid grid-cols-[7rem_1fr] items-center gap-3">
        <Checkbox
          label={t('events.pregnancy.group')}
          value={form.groupOn}
          onChange={(groupOn) => update({ groupOn, ...(groupOn ? {} : { groupId: '' }) })}
        />
        <Select
          aria-label={t('events.pregnancy.groupValue')}
          placeholder={t('events.pregnancy.groupPlaceholder')}
          disabled={!form.groupOn}
          options={options}
          value={form.groupId || undefined}
          onChange={(groupId) => update({ groupId })}
        />
      </div>
    </fieldset>
  );
}

/**
 * Registro de preñez (event-flows 1.14, mobile-core D9): ¿está preñada? → ¿qué método? → the
 * diagnosis form. A positive result can also change her diet and potrero; a negative one needs a
 * description. The banner ("Parto estimado…" / "Próximo celo…") and the alerts follow from the
 * server's projection once the shell refreshes her.
 */
export function PregnancyFlow({ animal, record, recording, setDirty, cancel }: EventFlowProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<PregnancyForm>({
    result: 'POSITIVE',
    method: 'TACTO',
    date: today(),
    description: '',
    dietOn: false,
    diet: NO_DIET,
    groupOn: false,
    groupId: '',
  });
  // Until the user types in it, the description follows the answers (event-flows 1.14 step C).
  const [descriptionEdited, setDescriptionEdited] = useState(false);
  const update = (patch: Partial<PregnancyForm>) => setForm((f) => ({ ...f, ...patch }));
  const who = { kind: t(`profile.kinds.${animal.kind}`).toLowerCase(), id: animal.control_id };

  const answer = (result: PregnancyResult) => {
    setDirty(true);
    // A text written for the other result no longer describes this one.
    if (result !== form.result) setDescriptionEdited(false);
    update({ result });
    setStep(1);
  };
  const pickMethod = (method: PregnancyMethod) => {
    update({
      method,
      ...(descriptionEdited
        ? {}
        : {
            description: t(`events.pregnancy.description.${form.result}`, {
              method: t(`events.pregnancy.methods.${method}`).toLowerCase(),
            }),
          }),
    });
    setStep(2);
  };

  const stepper = <Stepper step={step + 1} total={STEPS} />;

  if (step === 0)
    return (
      <div className="flex flex-col gap-4">
        {stepper}
        <p className="type-body-md">
          <Trans i18nKey="events.pregnancy.intro" values={who} components={{ b: <strong /> }} />
        </p>
        <h3 className="ramp-section-title">{t('events.pregnancy.question')}</h3>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <BackButton onClick={cancel} />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => answer('NEGATIVE')}>
              {t('events.pregnancy.no')}
            </Button>
            <Button onClick={() => answer('POSITIVE')}>{t('events.pregnancy.yes')}</Button>
          </div>
        </div>
      </div>
    );

  if (step === 1)
    return (
      <div className="flex flex-col gap-4">
        {stepper}
        <p className="type-body-md">
          <Trans
            i18nKey={`events.pregnancy.confirming.${form.result}`}
            values={who}
            components={{ b: <strong /> }}
          />
        </p>
        <h3 className="ramp-section-title">{t('events.pregnancy.methodQuestion')}</h3>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <BackButton onClick={() => setStep(0)} />
          <div className="flex flex-wrap gap-2">
            {(['ULTRASONIDO', 'TACTO'] as const).map((method) => (
              <Button key={method} onClick={() => pickMethod(method)}>
                {t(`events.pregnancy.methods.${method}`)}
              </Button>
            ))}
          </div>
        </div>
      </div>
    );

  const blocked = blocker(form);
  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!blocked) record(pregnancyBodies(form));
      }}
    >
      {stepper}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <span className="type-label-md">{t('events.pregnancy.diagnosis')}</span>
          <span className="type-body-md" data-testid="pregnancy-diagnosis">
            {t(`events.pregnancy.diagnoses.${form.result}`)}
          </span>
        </div>
        <DateField
          label={t('events.pregnancy.date')}
          required
          maxDate="today"
          value={form.date}
          onChange={(date) => update({ date })}
          error={blocked === 'date' ? t('events.pregnancy.dateMissing') : undefined}
        />
      </div>
      <TextArea
        label={t('events.pregnancy.descriptionLabel')}
        required={form.result === 'NEGATIVE'}
        placeholder={t(`events.pregnancy.placeholder.${form.result}`)}
        maxLength={DESCRIPTION_MAX}
        value={form.description}
        onChange={(e) => {
          setDescriptionEdited(true);
          update({ description: e.target.value });
        }}
        error={blocked === 'description' ? t('events.pregnancy.descriptionMissing') : undefined}
      />
      {form.result === 'POSITIVE' && (
        <PregnancyChanges
          animalGroupId={animal.group_id}
          form={form}
          update={update}
          dietMissing={blocked === 'diet'}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <BackButton onClick={() => setStep(1)} />
        <Button type="submit" disabled={blocked !== null} loading={recording}>
          {t('events.pregnancy.submit')}
        </Button>
      </div>
    </form>
  );
}
