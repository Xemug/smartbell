import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '../../../api/client';
import type { components } from '../../../api/schema';
import { Button } from '../../../ui/Button';
import { DateField } from '../../../ui/DateField';
import { iconChevronLeft, iconPlusCircle } from '../../../ui/icons/glyphs';
import { Select } from '../../../ui/Select';
import { TextField } from '../../../ui/TextField';
import { CreateError, useCreateAnimal } from '../../animals/forms/api';
import type { Breed } from '../../animals/forms/formModel';
import { availabilityOptions, breedOptions } from '../../animals/forms/options';
import { animalKeys, ApiError } from '../../animals/list/api';

type Animal = components['schemas']['AnimalOut'];
export type BullAvailability = components['schemas']['BullAvailability'];

/** The bull picked for a service: what the heat payload and the IA / Monta choice need. */
export interface PickedBull {
  id: string;
  label: string;
  availability: BullAvailability | null;
}

const bullLabel = (bull: { control_id: string; name?: string | null }) =>
  bull.name ? `${bull.control_id} · ${bull.name}` : bull.control_id;

/** The ranch's bulls whose ID or name matches; all of them (up to 100) with no term. */
function useBulls(term: string) {
  const q = term.trim();
  return useQuery({
    queryKey: [...animalKeys.all, 'bullPicker', q] as const,
    queryFn: async (): Promise<Animal[]> => {
      const { data, error, response } = await api.GET('/api/animals', {
        params: { query: { kind: 'TORO', sort: 'control_id', page_size: 100, ...(q && { q }) } },
      });
      if (!data) {
        const detail = (error as { detail?: unknown } | undefined)?.detail;
        throw new ApiError(typeof detail === 'string' ? detail : `http_${response.status}`);
      }
      return data.items;
    },
  });
}

/**
 * "Toro utilizado para la inseminación o monta" (event-flows 1.13 D): a search over the ranch's
 * bulls, the dropdown of what it found, and Agregar Toro, which the caller turns into the inline
 * bull form.
 */
export function BullPicker({
  value,
  onChange,
  onAddBull,
  error,
}: {
  value: PickedBull | null;
  onChange: (bull: PickedBull) => void;
  onAddBull: () => void;
  error?: string;
}) {
  const { t } = useTranslation();
  const [term, setTerm] = useState('');
  const bulls = useBulls(term);
  const found = bulls.data ?? [];
  const options = found.map((bull) => ({
    value: bull.id,
    label:
      bull.bull_availability === 'SEMEN'
        ? `${bullLabel(bull)} (${t('animals.values.disponibilidad.SEMEN')})`
        : bullLabel(bull),
  }));
  // The picked bull stays in the list even when the search no longer finds him.
  if (value && !found.some((bull) => bull.id === value.id))
    options.unshift({ value: value.id, label: value.label });

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-primary type-label-md">{t('events.heat.bull.title')}</legend>
      <TextField
        type="search"
        label={t('events.heat.bull.search')}
        placeholder={t('events.heat.bull.searchPlaceholder')}
        value={term}
        maxLength={60}
        onChange={(event) => setTerm(event.target.value)}
      />
      <div className="flex flex-wrap items-end gap-2">
        <Select
          required
          label={t('events.heat.bull.label')}
          placeholder={t('events.heat.bull.placeholder')}
          options={options}
          value={value?.id}
          error={
            error ??
            (bulls.isError
              ? t('events.heat.bull.loadError')
              : bulls.isSuccess && options.length === 0
                ? t(term.trim() ? 'events.heat.bull.notFound' : 'events.heat.bull.none')
                : undefined)
          }
          onChange={(id) => {
            const bull = found.find((b) => b.id === id);
            if (bull)
              onChange({ id, label: bullLabel(bull), availability: bull.bull_availability });
          }}
          // Its own row on a phone, so a bull's name has room; beside Agregar toro on the web.
          className="min-w-[14rem] flex-1"
        />
        <Button variant="ghost" trailingIcon={iconPlusCircle} onClick={onAddBull}>
          {t('events.heat.bull.add')}
        </Button>
      </div>
    </fieldset>
  );
}

interface BullValues {
  name: string;
  breed: string;
  controlId: string;
  birthDate: string;
  siniiga: string;
  availability: string;
}

const EMPTY: BullValues = {
  name: '',
  breed: 'HOLSTEIN',
  controlId: '',
  birthDate: '',
  siniiga: '',
  availability: 'EN_RANCHO',
};

const FIELD_OF: Record<string, keyof BullValues> = {
  name: 'name',
  control_id: 'controlId',
  birth_date: 'birthDate',
  siniiga: 'siniiga',
  bull_availability: 'availability',
  breed: 'breed',
};

/**
 * Agregar Toro, inline (W 2017:407602): registers a bull without leaving the heat form, then
 * hands him back picked. The design's photo is left to the animal's profile.
 */
export function AddBullForm({
  onAdded,
  onBack,
}: {
  onAdded: (bull: PickedBull) => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const create = useCreateAnimal();
  const [values, setValues] = useState<BullValues>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof BullValues, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const set = (key: keyof BullValues) => (value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const missing: Partial<Record<keyof BullValues, string>> = {};
    if (!values.controlId.trim()) missing.controlId = t('validation.required');
    if (!values.birthDate) missing.birthDate = t('validation.required');
    setErrors(missing);
    setFormError(null);
    if (Object.keys(missing).length > 0) return;
    create.mutate(
      {
        sex: 'MACHO',
        development_stage: 'TORO',
        control_id: values.controlId.trim(),
        birth_date: values.birthDate,
        name: values.name.trim() || null,
        siniiga: values.siniiga.trim() || null,
        breed: values.breed as Breed,
        crossbreed_level: 'FB',
        bull_availability: values.availability as BullAvailability,
      },
      {
        onSuccess: (bull) =>
          onAdded({
            id: bull.id,
            label: bullLabel(bull),
            availability: values.availability as BullAvailability,
          }),
        onError: (error) => {
          const fields: Partial<Record<keyof BullValues, string>> = {};
          if (error instanceof CreateError)
            for (const refusal of error.fields) {
              const key = FIELD_OF[String(refusal.loc[refusal.loc.length - 1])];
              if (key) fields[key] = refusal.msg;
            }
          if (Object.keys(fields).length > 0) setErrors(fields);
          else setFormError(t('events.heat.bull.addError'));
        },
      },
    );
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <h3 className="text-primary type-label-lg">{t('events.heat.bull.addTitle')}</h3>
      {formError && <p className="text-error type-body-sm">{formError}</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField
          label={t('events.heat.bull.name')}
          placeholder={t('events.heat.bull.name')}
          value={values.name}
          maxLength={60}
          error={errors.name}
          onChange={(event) => set('name')(event.target.value)}
        />
        <Select
          label={t('animalForm.fields.breed')}
          options={breedOptions(t)}
          value={values.breed}
          error={errors.breed}
          onChange={set('breed')}
        />
        <TextField
          required
          autoComplete="off"
          label={t('events.heat.bull.controlId')}
          placeholder="0000-0000-0000"
          value={values.controlId}
          maxLength={60}
          error={errors.controlId}
          onChange={(event) => set('controlId')(event.target.value)}
        />
        <DateField
          required
          label={t('events.heat.bull.birthDate')}
          maxDate="today"
          value={values.birthDate}
          error={errors.birthDate}
          onChange={set('birthDate')}
        />
        <TextField
          label={t('events.heat.bull.siniiga')}
          placeholder="MX-00-AGS(01)-0000-0000"
          value={values.siniiga}
          maxLength={40}
          error={errors.siniiga}
          onChange={(event) => set('siniiga')(event.target.value)}
        />
        <Select
          required
          label={t('animalForm.fields.bullAvailability')}
          options={availabilityOptions(t)}
          value={values.availability}
          error={errors.availability}
          onChange={set('availability')}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" leadingIcon={iconChevronLeft} onClick={onBack}>
          {t('ui.back')}
        </Button>
        <Button type="submit" loading={create.isPending}>
          {t('events.heat.bull.register')}
        </Button>
      </div>
    </form>
  );
}
