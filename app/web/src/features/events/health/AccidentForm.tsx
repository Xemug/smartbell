import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { TextArea } from '../../../ui/TextArea';
import { Wizard } from '../../../ui/Wizard';
import { today } from '../eventTypes';
import type { EventFlowProps } from '../flows';
import { newTreatment } from '../treatment/treatment';
import { TreatmentFields } from '../treatment/TreatmentFields';
import { ChangesFields } from './ChangesFields';
import { accidentBody, NO_CHANGES, type AccidentDraft } from './health';

/** ID03 accident (event-flows 1.6, M 2076:196092): what happened (optional), the treatment and
 * the optional diet and potrero changes, on one page. */
export function AccidentForm({ animal, record, recording, setDirty, cancel }: EventFlowProps) {
  const { t } = useTranslation();
  const [draft, setDraftState] = useState<AccidentDraft>(() => ({
    description: '',
    treatment: newTreatment(today()),
    changes: NO_CHANGES,
  }));
  const setDraft = (patch: Partial<AccidentDraft>) => {
    setDraftState((current) => ({ ...current, ...patch }));
    setDirty(true);
  };
  const body = accidentBody(draft);

  return (
    <Wizard
      steps={[t('events.health.accident.step')]}
      step={0}
      onBack={cancel}
      onNext={() => body && record(body)}
      nextDisabled={!body}
      nextLoading={recording}
      finishLabel={t('events.registrar')}
    >
      <div className="flex flex-col gap-4">
        <TextArea
          label={t('events.health.accident.description')}
          placeholder={t('events.health.accident.placeholder')}
          maxLength={500}
          rows={3}
          value={draft.description}
          onChange={(event) => setDraft({ description: event.target.value })}
        />
        <TreatmentFields
          value={draft.treatment}
          onChange={(treatment) => setDraft({ treatment })}
          minDate={animal.birth_date}
          showErrors
        />
        <h3 className="type-label-lg">{t('events.health.accident.changes')}</h3>
        <ChangesFields
          animal={animal}
          value={draft.changes}
          onChange={(changes) => setDraft({ changes })}
        />
      </div>
    </Wizard>
  );
}
