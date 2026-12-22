import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { NotOnDevice } from '../../offline/NotOnDevice';
import { Banner } from '../../ui/Banner';
import { cx, focusRing } from '../../ui/cx';
import { Spinner } from '../../ui/Spinner';
import { useAnimalPage } from '../animals/list/api';
import { ANIMALS_PATH } from '../animals/list/AnimalListPage';

const QUERY = { missing_siniiga: true, page_size: 100 };

/** The animals behind a MISSING_SINIIGA task, each opening the profile where its number is added.
 * All kinds together: calves and steers count too, and have no list of their own. Without signal it
 * reads the herd saved on the device, like the lists. */
export function MissingSiniigaList() {
  const { t } = useTranslation();
  const missing = useAnimalPage(QUERY);
  if (missing.notOnDevice) return <NotOnDevice />;
  if (missing.isPending) {
    return (
      <div className="flex justify-center p-8">
        <Spinner size={32} />
      </div>
    );
  }
  if (!missing.data) {
    return (
      <Banner tone="error">
        {t('animals.loadError')}{' '}
        <button type="button" className="underline" onClick={() => void missing.refetch()}>
          {t('tasks.retry')}
        </button>
      </Banner>
    );
  }
  const { items, total } = missing.data;
  if (total === 0) return <Banner tone="success">{t('siniiga.task.none')}</Banner>;
  return (
    <section aria-label={t('siniiga.task.list')} className="flex flex-col gap-2">
      <p className="type-body-md text-secondary-text">{t('siniiga.task.help')}</p>
      <ul className="flex flex-col divide-y divide-secondary-background rounded-moon-i-sm bg-neutral-1 shadow-moon-sm">
        {items.map((animal) => (
          <li key={animal.id}>
            <Link
              to={`${ANIMALS_PATH}/${animal.id}`}
              className={cx('flex min-h-12 items-center justify-between gap-3 px-3', focusRing)}
            >
              <span className="min-w-0 truncate text-primary underline type-body-lg">
                {animal.control_id}
              </span>
              <span className="shrink-0 text-secondary-text type-body-sm">
                {t(`profile.kinds.${animal.kind}`)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {total > items.length && (
        <p className="text-secondary-text type-body-sm">
          {t('siniiga.task.more', { count: total - items.length })}
        </p>
      )}
    </section>
  );
}
