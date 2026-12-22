import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { NotOnDevice } from '../../offline/NotOnDevice';
import { cx, focusRing } from '../../ui/cx';
import { Field } from '../../ui/Field';
import { iconChevronDown, iconSearch } from '../../ui/icons/glyphs';
import { Icon } from '../../ui/icons/Icon';
import { fieldBox, inputSizes } from '../../ui/inputStyles';
import { Modal } from '../../ui/Modal';
import { Spinner } from '../../ui/Spinner';
import { TextField } from '../../ui/TextField';
import { useAnimalPage, type Animal } from '../animals/list/api';

const SEARCH_DELAY_MS = 300;

export interface PickedAnimal {
  id: string;
  controlId: string;
}

interface AnimalPickerFieldProps {
  label: string;
  value: PickedAnimal | null;
  onChange: (animal: PickedAnimal | null) => void;
}

/**
 * "Animal relacionado a la tarea" (v4 §1.10): optional. Opens a searchable list of the ranch's
 * active animals, searched on the server by ID; "Sin animal" clears it.
 */
export function AnimalPickerField({ label, value, onChange }: AnimalPickerFieldProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Field label={label}>
        {(slot) => (
          <button
            type="button"
            {...slot}
            onClick={() => setOpen(true)}
            className={cx(
              fieldBox(false, false),
              inputSizes.md,
              'flex w-full items-center justify-between text-left',
              focusRing,
            )}
          >
            <span className={value ? 'text-primary-text' : 'text-secondary-text'}>
              {value ? value.controlId : t('tasks.form.animalPlaceholder')}
            </span>
            <Icon icon={iconChevronDown} size={20} className="text-primary" />
          </button>
        )}
      </Field>
      <Modal open={open} onOpenChange={setOpen} title={label}>
        {open && (
          <AnimalSearch
            onPick={(animal) => {
              onChange(animal);
              setOpen(false);
            }}
          />
        )}
      </Modal>
    </>
  );
}

function AnimalSearch({ onPick }: { onPick: (animal: PickedAnimal | null) => void }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search]);
  const page = useAnimalPage({ page: 1, page_size: 20, ...(q ? { q } : {}) });
  const rows: Animal[] = page.data?.items ?? [];
  const option = cx(
    'w-full rounded-moon-i-xs px-3 py-3 text-left type-body-md hover:bg-primary-10',
    focusRing,
  );
  return (
    <div className="flex flex-col gap-3">
      <TextField
        type="search"
        label={t('tasks.form.animalSearch')}
        leadingIcon={iconSearch}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        autoFocus
      />
      <ul className="flex max-h-80 flex-col overflow-y-auto">
        <li>
          <button
            type="button"
            className={cx(option, 'text-secondary-text')}
            onClick={() => onPick(null)}
          >
            {t('tasks.form.animalNone')}
          </button>
        </li>
        {rows.map((animal) => (
          <li key={animal.id}>
            <button
              type="button"
              className={option}
              onClick={() => onPick({ id: animal.id, controlId: animal.control_id })}
            >
              {animal.control_id}
            </button>
          </li>
        ))}
      </ul>
      {page.isFetching && (
        <div className="flex justify-center">
          <Spinner size={24} />
        </div>
      )}
      {page.isError && !page.isFetching && (
        <p role="alert" className="flex items-center justify-center gap-2 type-body-md text-error">
          {t('tasks.form.searchError')}
          <button type="button" className="underline" onClick={() => void page.refetch()}>
            {t('tasks.retry')}
          </button>
        </p>
      )}
      {page.notOnDevice && <NotOnDevice />}
      {!page.isFetching && !page.isError && !page.notOnDevice && rows.length === 0 && (
        <p className="text-center type-body-md text-secondary-text">{t('tasks.form.noResults')}</p>
      )}
    </div>
  );
}
