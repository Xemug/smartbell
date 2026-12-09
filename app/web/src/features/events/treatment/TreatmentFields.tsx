import { useTranslation } from 'react-i18next';

import { cx } from '../../../ui/cx';
import { DateField } from '../../../ui/DateField';
import { NumberField } from '../../../ui/NumberField';
import { Select } from '../../../ui/Select';
import {
  CORTICOID_SUBTYPES,
  PRESENTATIONS,
  suggestedWithdrawal,
  TREATMENT_TYPES,
  treatmentErrors,
  updateTreatment,
  type TreatmentDraft,
} from './treatment';

interface TreatmentFieldsProps {
  value: TreatmentDraft;
  onChange: (value: TreatmentDraft) => void;
  /** The date's label: "Fecha diagnóstico" on an illness, "Fecha inicio de tratamiento" else. */
  dateLabel?: string;
  /** Show what is missing: after a first try to save, so a fresh form is not all red. */
  showErrors?: boolean;
  /** A heat synchronisation: no days out of production by default (§3.6). */
  heatSync?: boolean;
  /** Earliest date allowed, e.g. the animal's birth. */
  minDate?: string;
  className?: string;
}

/**
 * Tipo de tratamiento, the date, Presentación, Duración and Tiempo fuera de producción
 * (event-flows 1.2): one column on phones, two on the web (W 2018:566994). Changing the drug
 * suggests its withdrawal from the §3.6 table until the user types one. Quirúrgico asks for the
 * drug given with it.
 */
export function TreatmentFields({
  value,
  onChange,
  dateLabel,
  showErrors = false,
  heatSync = false,
  minDate,
  className,
}: TreatmentFieldsProps) {
  const { t } = useTranslation();
  const errors = showErrors ? treatmentErrors(value) : {};
  const error = (field: keyof typeof errors) => {
    const key = errors[field];
    return key
      ? t(`events.treatment.errors.${key}`, { defaultValue: ERROR_DEFAULTS[key] })
      : undefined;
  };
  const set = (patch: Partial<TreatmentDraft>) =>
    onChange(updateTreatment(value, patch, { heatSync }));
  const typeLabel = (type: string) => t(`profile.treatment.types.${type}`);
  const suggested = suggestedWithdrawal(value, { heatSync });
  const days = t('events.treatment.daysUnit', { defaultValue: 'días' });

  return (
    <div className={cx('grid grid-cols-1 gap-4 lg:grid-cols-2', className)}>
      <Select
        label={t('profile.treatment.tipo')}
        required
        placeholder={t('events.treatment.selectType', { defaultValue: 'Selecciona un tipo' })}
        options={TREATMENT_TYPES.map((type) => ({ value: type, label: typeLabel(type) }))}
        value={value.type}
        onChange={(type) => set({ type: type as TreatmentDraft['type'] })}
        error={error('type')}
      />
      <DateField
        label={
          dateLabel ??
          t('events.treatment.startDate', { defaultValue: 'Fecha inicio de tratamiento' })
        }
        required
        maxDate="today"
        minDate={minDate}
        value={value.startDate}
        onChange={(startDate) => set({ startDate })}
        error={error('startDate')}
      />
      {value.type === 'QUIRURGICO' && (
        <Select
          label={t('events.treatment.alsoType', {
            defaultValue: 'Tratamiento que acompaña la cirugía',
          })}
          required
          placeholder={t('events.treatment.selectType', { defaultValue: 'Selecciona un tipo' })}
          options={TREATMENT_TYPES.filter((type) => type !== 'QUIRURGICO').map((type) => ({
            value: type,
            label: typeLabel(type),
          }))}
          value={value.alsoType}
          onChange={(alsoType) => set({ alsoType: alsoType as TreatmentDraft['alsoType'] })}
          error={error('alsoType')}
        />
      )}
      {value.type === 'CORTICOIDE' && (
        <Select
          label={t('events.treatment.corticoid', { defaultValue: 'Corticoide (opcional)' })}
          placeholder={t('events.treatment.selectCorticoid', { defaultValue: 'Selecciona cuál' })}
          options={CORTICOID_SUBTYPES.map((subtype) => ({
            value: subtype,
            label: t(`profile.treatment.corticoids.${subtype}`),
          }))}
          value={value.corticoidSubtype}
          onChange={(subtype) =>
            set({ corticoidSubtype: subtype as TreatmentDraft['corticoidSubtype'] })
          }
        />
      )}
      <Select
        label={t('profile.treatment.presentacion')}
        required
        placeholder={t('events.treatment.select', { defaultValue: 'Selecciona' })}
        options={PRESENTATIONS.map((presentation) => ({
          value: presentation,
          label: t(`profile.treatment.presentations.${presentation}`),
        }))}
        value={value.presentation}
        onChange={(presentation) =>
          set({ presentation: presentation as TreatmentDraft['presentation'] })
        }
        error={error('presentation')}
      />
      <NumberField
        label={t('profile.treatment.duracion')}
        required
        unit={days}
        value={value.durationDays}
        onChange={(durationDays) => set({ durationDays })}
        error={error('durationDays')}
      />
      <NumberField
        label={t('profile.treatment.fuera')}
        required
        unit={days}
        value={value.withdrawalDays}
        onChange={(withdrawalDays) => set({ withdrawalDays })}
        hint={[
          suggested === null
            ? null
            : t('events.treatment.suggested', {
                count: suggested,
                defaultValue: 'Sugerido: {{count}} días',
              }) + '.',
          t('events.treatment.withdrawalHelp', { defaultValue: WITHDRAWAL_HELP }),
        ]
          .filter(Boolean)
          .join(' ')}
        error={error('withdrawalDays')}
      />
    </div>
  );
}

// The defaults are a safety net: the label, or the vet for an extra-label use, decides.
const WITHDRAWAL_HELP =
  'Usa el retiro que indica la etiqueta o tu veterinario. Si el producto no está aprobado para vacas en lactancia, pide el dato a tu veterinario.';

const ERROR_DEFAULTS: Record<string, string> = {
  type: 'Elige el tipo de tratamiento',
  alsoType: 'La cirugía necesita otro tratamiento: elige cuál',
  presentation: 'Elige la presentación',
  startDate: 'Elige la fecha',
  days: 'Escribe los días',
};
