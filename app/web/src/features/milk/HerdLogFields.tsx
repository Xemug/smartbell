import { useTranslation } from 'react-i18next';

import { NumberField } from '../../ui/NumberField';
import { DESTINATIONS } from './api';
import { formatLiters, MAX_HERD_LITERS, overMax } from './format';
import { draftTotalTooMuch, type HerdDraft } from './herdDraft';

/** The herd's litres by destination, as the shipped app asks for them: Tanque (milk for sale),
 * Vaquillas (fed to young stock) and Antibióticos (from cows under treatment). */
export function HerdLogFields({
  draft,
  onChange,
}: {
  draft: HerdDraft;
  onChange: (draft: HerdDraft) => void;
}) {
  const { t } = useTranslation();
  const perField = DESTINATIONS.some((destination) => overMax(draft[destination], MAX_HERD_LITERS));
  return (
    <div className="grid grid-cols-3 gap-2">
      {!perField && draftTotalTooMuch(draft) && (
        <p role="alert" className="col-span-3 order-last type-body-sm text-error">
          {t('milk.errors.maxTotal', { max: formatLiters(MAX_HERD_LITERS) })}
        </p>
      )}
      {DESTINATIONS.map((destination) => (
        <NumberField
          key={destination}
          label={t(`milk.destination.${destination}`)}
          error={
            overMax(draft[destination], MAX_HERD_LITERS)
              ? t('milk.errors.max', { max: formatLiters(MAX_HERD_LITERS) })
              : undefined
          }
          placeholder="0"
          decimals={2}
          unit="lts"
          value={draft[destination]}
          onChange={(value) => onChange({ ...draft, [destination]: value })}
        />
      ))}
    </div>
  );
}
