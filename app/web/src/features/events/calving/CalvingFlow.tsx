import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Banner } from '../../../ui/Banner';
import { Button } from '../../../ui/Button';
import { DateField } from '../../../ui/DateField';
import { Modal } from '../../../ui/Modal';
import { RadioGroup } from '../../../ui/RadioGroup';
import { Stepper } from '../../../ui/Stepper';
import { TextArea } from '../../../ui/TextArea';
import { TextField } from '../../../ui/TextField';
import { Wizard } from '../../../ui/Wizard';
import { AnimalForm } from '../../animals/forms/AnimalForm';
import { useAnimal } from '../../animals/profile/api';
import { AbortionFlow } from '../abortion/AbortionFlow';
import { today } from '../eventTypes';
import type { EventFlowProps } from '../flows';
import { calfInitial, previewTiming } from './calving';

type Step = 'confirm' | 'outcome' | 'details' | 'calf' | 'abortion';
const STEPS: Exclude<Step, 'abortion'>[] = ['confirm', 'outcome', 'details', 'calf'];
type Outcome = 'SUCCESS' | 'ABORTED';

/**
 * Registro de parto (event-flows 1.15, mobile-core D10): confirm, was it successful, the calving's
 * date and description, then the newborn heifer on the animal form, prefilled from her dam. The
 * timing (esperado / anticipado / retrasado) is the API's; the label here previews the same rule.
 * "Registrar después" saves the calving without a calf, which leaves the dam a
 * HEIFER_TO_REGISTER reminder until a calf is registered with her as dam. "No, abortó" goes on to
 * the abortion form (event-flows 1.15 D), which saves an ABORTION instead.
 */
export function CalvingFlow(props: EventFlowProps) {
  const { animal, record, recording, setDirty, cancel, setBusy } = props;
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>('confirm');
  const [reminding, setReminding] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | ''>('');
  const [date, setDate] = useState(today());
  const [dateError, setDateError] = useState<string | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  // Set once the calf is saved, so a failed calving save is retried without a second calf.
  const [calf, setCalf] = useState<{ id: string; controlId: string } | null>(null);
  const sire = useAnimal(animal.projection.service_bull_id ?? undefined);
  const markDirty = useCallback(() => setDirty(true), [setDirty]);

  const timing = previewTiming(animal.projection.calving, date);
  const noun = t(`profile.kinds.${animal.kind}`).toLowerCase();
  const descriptionText = description ?? t(`events.calving.descriptions.${timing}`);
  const go = (next: Step) => setStep(next);

  const save = (calfId: string | null) =>
    record({
      occurred_on: date,
      description: descriptionText.trim() || null,
      payload: { type: 'CALVING', calf_registered: calfId !== null, calf_animal_id: calfId },
    });

  if (step === 'abortion') {
    return (
      <AbortionFlow
        {...props}
        fromCalving={{
          steps: [t('events.calving.question'), t('events.calving.successQuestion')],
          onBack: () => go('outcome'),
        }}
      />
    );
  }

  if (step === 'calf') {
    return (
      <div className="flex flex-col gap-4">
        <header className="flex flex-col gap-2">
          <Stepper step={STEPS.length} total={STEPS.length} />
          <h2 className="ramp-section-title">{t('events.calving.calfTitle')}</h2>
        </header>
        {calf ? (
          <>
            <Banner tone="info">{t('events.calving.calfSaved', { id: calf.controlId })}</Banner>
            <Button loading={recording} onClick={() => save(calf.id)} className="self-end">
              {t('events.calving.saveCalving')}
            </Button>
          </>
        ) : (
          <AnimalForm
            stacked
            announce={false}
            damStatus="VIVA"
            onDirty={markDirty}
            onSavingChange={setBusy}
            initial={calfInitial(animal, date, sire.data)}
            submitLabel={t('events.calving.registerCalf')}
            secondaryAction={
              <>
                <Button variant="ghost" onClick={() => go('details')} disabled={recording}>
                  {t('ui.back')}
                </Button>
                <Button variant="outline" loading={recording} onClick={() => save(null)}>
                  {t('events.calving.later')}
                </Button>
              </>
            }
            onCreated={(created) => {
              setCalf({ id: created.id, controlId: created.control_id });
              save(created.id);
            }}
          />
        )}
      </div>
    );
  }

  const stepTitle: Record<Exclude<Step, 'calf' | 'abortion'>, string> = {
    confirm: t('events.calving.question'),
    outcome: t('events.calving.successQuestion'),
    details: t('events.calving.detailsTitle'),
  };

  return (
    <>
      <Wizard
        steps={STEPS.map((name) =>
          name === 'calf' ? t('events.calving.calfTitle') : stepTitle[name],
        )}
        step={STEPS.indexOf(step as (typeof STEPS)[number])}
        nextLabel={step === 'confirm' ? t('events.calving.yes') : t('ui.next')}
        nextDisabled={step === 'outcome' && !outcome}
        onBack={() => {
          if (step === 'confirm') setReminding(true);
          else go(step === 'details' ? 'outcome' : 'confirm');
        }}
        onNext={() => {
          if (step === 'confirm') go('outcome');
          else if (step === 'outcome') go(outcome === 'ABORTED' ? 'abortion' : 'details');
          else if (!date) setDateError(t('events.calving.dateRequired'));
          else go('calf');
        }}
      >
        {step === 'confirm' && (
          <p className="type-body-md">
            {t('events.calving.intro', { kind: noun, id: animal.control_id })}
          </p>
        )}
        {step === 'outcome' && (
          <RadioGroup
            label={t('events.calving.successQuestion')}
            value={outcome}
            onChange={(value) => {
              setOutcome(value as Outcome);
              markDirty();
            }}
            options={[
              { value: 'SUCCESS', label: t(`events.calving.success.${timing}`) },
              { value: 'ABORTED', label: t('events.calving.aborted') },
            ]}
          />
        )}
        {step === 'details' && (
          <div className="flex flex-col gap-3">
            <TextField
              label={t('events.calving.diagnosis')}
              value={t(`events.calving.diagnoses.${timing}`)}
              readOnly
            />
            <DateField
              label={t('events.calving.date')}
              required
              maxDate="today"
              value={date}
              error={dateError ?? undefined}
              onChange={(value) => {
                setDate(value);
                setDateError(null);
                markDirty();
              }}
            />
            <TextArea
              label={t('events.calving.description')}
              placeholder={t('events.calving.descriptionPlaceholder')}
              value={descriptionText}
              maxLength={500}
              onChange={(event) => {
                setDescription(event.target.value);
                markDirty();
              }}
            />
          </div>
        )}
      </Wizard>
      {/* Only "Entendido" (event-flows 1.15 A): a nudge, not a choice. */}
      <Modal
        alert
        open={reminding}
        onOpenChange={setReminding}
        title={t('events.titles.CALVING')}
        description={t('events.calving.reminder')}
        footer={
          <Button
            onClick={() => {
              setReminding(false);
              cancel();
            }}
          >
            {t('events.calving.understood')}
          </Button>
        }
      />
    </>
  );
}
