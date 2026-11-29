import { useEffect, useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '../../../ui/Button';
import { DateField } from '../../../ui/DateField';
import { iconChevronLeft } from '../../../ui/icons/glyphs';
import { RadioGroup } from '../../../ui/RadioGroup';
import { Stepper } from '../../../ui/Stepper';
import { TextArea } from '../../../ui/TextArea';
import { windowText } from '../../animals/profile/profileFacts';
import { today } from '../eventTypes';
import type { EventFlowProps } from '../flows';
import { AddBullForm, BullPicker, type PickedBull } from './BullPicker';
import {
  AFTER_TREATMENT,
  AFTER_WARNING,
  ANSWERS,
  START,
  heatPayload,
  methodsFor,
  stepTotal,
  type HeatNode,
  type HeatOutcome,
  type Question,
  type ServiceMethod,
} from './heatTree';
import { newTreatment, toTreatment, type TreatmentDraft } from '../treatment/treatment';
import { TreatmentStep } from './TreatmentStep';

/** How long a new step's actions wait, so a double tap answers one question only. */
export const SETTLE_MS = 300;

/** The diagnosis form's state. It lives here so Agregar Toro and Regresar keep what was typed. */
interface FormState {
  date: string;
  /** Per outcome: each form starts from its own prefilled description (event-flows 1.13). */
  descriptions: Partial<Record<HeatOutcome, string>>;
  bull: PickedBull | null;
  method: ServiceMethod;
  treatment: TreatmentDraft;
}

function Footer({ onBack, children }: { onBack: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button variant="ghost" leadingIcon={iconChevronLeft} onClick={onBack}>
        {t('ui.back')}
      </Button>
      <div className="flex flex-wrap justify-end gap-2">{children}</div>
    </div>
  );
}

/**
 * The heat flow (event-flows 1.13, mobile-core D8): one question per step down the decision tree
 * in heatTree.ts, then the diagnosis form of the outcome it reached. The shell (EventWizard) owns
 * the surface, the discard guard, the snackbar and the refresh.
 */
export function HeatFlow({ animal, record, recording, setDirty, cancel }: EventFlowProps) {
  const { t } = useTranslation();
  const [path, setPath] = useState<HeatNode[]>([START]);
  const [addingBull, setAddingBull] = useState(false);
  const [state, setState] = useState<FormState>({
    date: today(),
    descriptions: {},
    bull: null,
    method: 'IA',
    treatment: newTreatment(today()),
  });
  const [bullError, setBullError] = useState<string | undefined>();
  const node = path.at(-1) ?? START;
  const noun = t(`profile.kinds.${animal.kind}`).toLowerCase();
  const who = { noun, id: animal.control_id };

  // A new step draws its buttons where the last step's were: a double tap must not answer it
  // too. Each step's actions wait a moment after it appears.
  const [settling, setSettling] = useState(false);
  useEffect(() => {
    if (!settling) return;
    const timer = setTimeout(() => setSettling(false), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [settling]);

  const go = (next: HeatNode) => {
    if (settling) return;
    setSettling(true);
    setPath((current) => [...current, next]);
    // Every answer is data: leaving from here on asks first.
    setDirty(true);
  };
  const back = () => {
    if (path.length <= 1) return cancel();
    // Regresar is never locked (it sits apart from the answers), but the step it lands on is.
    setSettling(true);
    setPath((current) => current.slice(0, -1));
  };
  const update = (patch: Partial<FormState>) => setState((current) => ({ ...current, ...patch }));

  const stepper = <Stepper step={path.length} total={stepTotal(path)} />;

  if (addingBull)
    return (
      <div className="flex flex-col gap-4">
        {stepper}
        <AddBullForm
          onBack={() => setAddingBull(false)}
          onAdded={(bull) => {
            setAddingBull(false);
            setBullError(undefined);
            update({
              bull,
              method: methodsFor(bull.availability).includes(state.method) ? state.method : 'IA',
            });
          }}
        />
      </div>
    );

  if (node.kind === 'question') {
    const { yes, no } = ANSWERS[node.question];
    return (
      <div className="flex flex-col gap-4">
        {stepper}
        <QuestionText question={node.question} who={who} window={animal.projection.next_heat} />
        <Footer onBack={back}>
          <Button variant="danger" disabled={settling} onClick={() => go(no)}>
            {t(`events.heat.questions.${node.question}.no`)}
          </Button>
          <Button disabled={settling} onClick={() => go(yes)}>
            {t(`events.heat.questions.${node.question}.yes`)}
          </Button>
        </Footer>
      </div>
    );
  }

  if (node.kind === 'missedHeat')
    return (
      <div className="flex flex-col gap-4">
        {stepper}
        <div role="alert" className="flex flex-col gap-3 rounded-moon-i-sm border border-error p-4">
          <p className="text-center text-error type-label-lg">
            <Trans i18nKey="events.heat.missed.title" components={{ b: <b /> }} />
          </p>
          <p className="type-body-md">
            <Trans i18nKey="events.heat.missed.body" values={who} components={{ b: <b /> }} />
          </p>
          <p className="type-body-md">{t('events.heat.missed.losses')}</p>
        </div>
        <Footer onBack={back}>
          <Button variant="danger" disabled={settling} onClick={() => go(AFTER_WARNING)}>
            {t('events.heat.missed.ok')}
          </Button>
        </Footer>
      </div>
    );

  if (node.kind === 'treatment')
    return (
      <div className="flex flex-col gap-4">
        {stepper}
        <TreatmentStep
          draft={state.treatment}
          onDraft={(treatment) => update({ treatment })}
          minDate={animal.birth_date}
          onBack={back}
          locked={settling}
          onNext={() => go(AFTER_TREATMENT)}
        />
      </div>
    );

  // A diagnosis form: one per outcome.
  const outcome = node.outcome;
  const key = `events.heat.outcomes.${outcome}`;
  const description = state.descriptions[outcome] ?? t(`${key}.description`, { defaultValue: '' });
  const methods = methodsFor(state.bull?.availability);

  const submit = () => {
    if (settling) return;
    if (outcome === 'INSEMINATED' && !state.bull) {
      setBullError(t('events.heat.bull.required'));
      return;
    }
    const text = description.trim();
    record({
      occurred_on: state.date,
      ...(text && { description: text }),
      payload: heatPayload(outcome, {
        bullId: state.bull?.id,
        method: state.method,
        treatment: toTreatment(state.treatment) ?? undefined,
      }),
    });
  };

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {stepper}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <span className="text-primary type-label-md">{t('events.heat.form.diagnosis')}</span>
          <p className="type-body-md" data-testid="heat-diagnosis">
            {t(`${key}.diagnosis`)}
          </p>
        </div>
        <DateField
          required
          label={t('events.heat.form.date')}
          maxDate="today"
          minDate={animal.birth_date}
          value={state.date}
          onChange={(date) => update({ date })}
        />
      </div>
      <TextArea
        label={t('events.heat.form.description')}
        placeholder={t(`${key}.placeholder`)}
        value={description}
        maxLength={500}
        rows={3}
        onChange={(event) =>
          update({ descriptions: { ...state.descriptions, [outcome]: event.target.value } })
        }
      />
      {outcome === 'INSEMINATED' && (
        <>
          <BullPicker
            value={state.bull}
            error={bullError}
            onAddBull={() => setAddingBull(true)}
            onChange={(bull) => {
              setBullError(undefined);
              update({
                bull,
                method: methodsFor(bull.availability).includes(state.method) ? state.method : 'IA',
              });
            }}
          />
          <RadioGroup
            label={t('events.heat.method.label')}
            orientation="horizontal"
            value={state.method}
            onChange={(method) => update({ method: method as ServiceMethod })}
            hint={methods.includes('MONTA') ? undefined : t('events.heat.method.semenOnly')}
            options={(['IA', 'MONTA'] as const).map((method) => ({
              value: method,
              label: t(`events.heat.method.${method}`),
              disabled: !methods.includes(method),
            }))}
          />
        </>
      )}
      <Footer onBack={back}>
        <Button type="submit" loading={recording} disabled={settling || !state.date}>
          {t('events.heat.form.register')}
        </Button>
      </Footer>
    </form>
  );
}

function QuestionText({
  question,
  who,
  window,
}: {
  question: Question;
  who: { noun: string; id: string };
  window: { start: string; end: string } | null | undefined;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3 text-center">
      <p className="type-body-md">
        <Trans
          i18nKey={`events.heat.questions.${question}.context`}
          values={who}
          components={{ b: <b /> }}
        />
      </p>
      <h3 className="text-primary type-label-lg">{t(`events.heat.questions.${question}.ask`)}</h3>
      {question === 'prompt' && (
        // The window rules, said where the decision is made: why Celo is open now, and that the
        // record moves her next window.
        <p className="text-secondary-text type-body-sm">
          {window
            ? t('events.heat.window.inside', { window: windowText(window.start, window.end) })
            : t('events.heat.window.none')}{' '}
          {t('events.heat.window.moves')}
        </p>
      )}
    </div>
  );
}
