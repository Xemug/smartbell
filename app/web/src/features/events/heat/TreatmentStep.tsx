import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '../../../ui/Button';
import { iconChevronLeft } from '../../../ui/icons/glyphs';
import { TreatmentFields } from '../treatment/TreatmentFields';
import { toTreatment, type TreatmentDraft } from '../treatment/treatment';

/**
 * Outcome ④'s treatment (M 2149:342): the shared TreatmentFields (owned by health-flows), then
 * Continuar to the "Celo sucio con medicación" form. The draft is kept by the flow, so Regresar
 * from the form comes back to what was typed.
 */
export function TreatmentStep({
  draft,
  onDraft,
  minDate,
  locked = false,
  onBack,
  onNext,
}: {
  draft: TreatmentDraft;
  onDraft: (draft: TreatmentDraft) => void;
  minDate?: string;
  /** The step just appeared: Continuar waits (no double-tap through it). */
  locked?: boolean;
  onBack: () => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const [tried, setTried] = useState(false);
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (locked) return;
        if (toTreatment(draft)) onNext();
      }}
    >
      <h3 className="text-primary type-label-lg">{t('events.heat.treatmentTitle')}</h3>
      <TreatmentFields value={draft} onChange={onDraft} showErrors={tried} minDate={minDate} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" leadingIcon={iconChevronLeft} onClick={onBack}>
          {t('ui.back')}
        </Button>
        <Button type="submit" disabled={locked}>
          {t('ui.next')}
        </Button>
      </div>
    </form>
  );
}
