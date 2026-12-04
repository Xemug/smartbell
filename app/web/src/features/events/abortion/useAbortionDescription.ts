import { useTranslation } from 'react-i18next';

import type { AbortionDraft } from './abortion';

/** The description the form starts with, from the kind and cause ("Se diagnosticó un aborto
 * inducido por accidente", event-flows 1.15 D). */
export function useAbortionDescription(draft: AbortionDraft): string {
  const { t } = useTranslation();
  if (draft.description !== null) return draft.description;
  return draft.cause ? t(`events.abortion.descriptions.${draft.cause}`) : '';
}
