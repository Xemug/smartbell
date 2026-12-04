import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Wizard } from '../../../ui/Wizard';
import { today } from '../eventTypes';
import type { EventFlowProps } from '../flows';
import { abortionBody, newAbortionDraft, type AbortionDraft } from './abortion';
import { AbortionFields } from './AbortionFields';
import { useAbortionDescription } from './useAbortionDescription';

interface AbortionFlowProps extends EventFlowProps {
  /** From the calving flow: back to "¿El parto fue exitoso?", with its steps counted in. */
  fromCalving?: { steps: string[]; onBack: () => void };
}

/**
 * Registro de aborto (event-flows 1.15 D). Opened from the Reproducción card's Aborto, or as the
 * last step of the calving flow after "No, abortó". The event is always an ABORTION; the API
 * works out whether it reads as an early embryonic death, an abortion or a calving anticipado.
 */
export function AbortionFlow({
  animal,
  record,
  recording,
  setDirty,
  cancel,
  fromCalving,
}: AbortionFlowProps) {
  const { t } = useTranslation();
  const [draft, setDraftState] = useState<AbortionDraft>(() => newAbortionDraft(today()));
  const [touched, setTouched] = useState(false);
  const description = useAbortionDescription(draft);
  const body = abortionBody(draft, description);
  const noun = t(`profile.kinds.${animal.kind}`).toLowerCase();
  const params = { kind: noun, id: animal.control_id };
  const steps = [...(fromCalving?.steps ?? []), t('events.abortion.question')];

  return (
    <Wizard
      steps={steps}
      step={steps.length - 1}
      onBack={fromCalving?.onBack ?? cancel}
      // Back to the calving question drops this form, so the Wizard asks first. On its own, the
      // shell's cancel already asks.
      dirty={Boolean(fromCalving) && touched}
      onNext={() => body && record(body)}
      nextDisabled={!body}
      nextLoading={recording}
      finishLabel={t('events.abortion.submit')}
    >
      <div className="flex flex-col gap-4">
        <p className="type-body-md">
          {t(fromCalving ? 'events.abortion.introCalving' : 'events.abortion.intro', params)}
        </p>
        <AbortionFields
          animal={animal}
          draft={draft}
          onChange={(next) => {
            setDraftState(next);
            setTouched(true);
            setDirty(true);
          }}
        />
      </div>
    </Wizard>
  );
}
