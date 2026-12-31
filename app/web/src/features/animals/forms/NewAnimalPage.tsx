import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';

import { track } from '../../../analytics/mixpanel';
import { useActiveRanch } from '../../../app/useActiveRanch';
import { cx, focusRing } from '../../../ui/cx';
import { iconArrowLeft } from '../../../ui/icons/glyphs';
import { Icon } from '../../../ui/icons/Icon';
import { Banner } from '../../../ui/Banner';
import { Spinner } from '../../../ui/Spinner';
import { calfInitial } from '../../events/calving/calving';
import { onboardingKey, useOnboarding } from '../../onboarding/api';
import { CongratsModal } from '../../onboarding/CongratsModal';
import { OFFER_PATH } from '../../onboarding/paths';
import { ANIMALS_PATH } from '../list/AnimalListPage';
import { useAnimal, type AnimalDetail } from '../profile/api';
import type { AnimalCreated } from './api';
import { AnimalForm } from './AnimalForm';

/** Waits for the dam and her service bull, so the form opens already filled. */
function CalfForm({
  damId,
  calvedOn,
  onCreated,
}: {
  damId: string;
  calvedOn: string | null;
  onCreated: (c: AnimalCreated) => void;
}) {
  const { t } = useTranslation();
  const dam = useAnimal(damId);
  const birthDate = calvedOn ?? dam.data?.last_calving_date ?? '';
  // Her service bull sired her latest calf only; an older calf's sire is left to the user.
  const latest = !calvedOn || calvedOn === dam.data?.last_calving_date;
  const bullId = latest ? (dam.data?.projection.service_bull_id ?? undefined) : undefined;
  const sire = useAnimal(bullId);
  if (dam.isError) return <Banner tone="error">{t('profile.loadError')}</Banner>;
  if (!dam.data || (bullId && sire.isPending)) return <Spinner size={32} />;
  const mother: AnimalDetail = dam.data;
  return (
    <AnimalForm
      damStatus="VIVA"
      initial={calfInitial(mother, birthDate, bullId ? sire.data : null)}
      onCreated={onCreated}
    />
  );
}

/** The list that shows the new animal. Calves and steers have none yet: back where they came from. */
function listOf(created: AnimalCreated, back: string): string {
  if (created.kind === 'VACA') return ANIMALS_PATH;
  if (created.kind === 'VAQUILLA') return `${ANIMALS_PATH}?tipo=vaquillas`;
  if (created.kind === 'TORO') return `${ANIMALS_PATH}?tipo=toros`;
  return back;
}

/** /vacas/nueva: the list's "Agregar" button opens it; `?tipo=toros` starts on Macho, and
 * `?madre=<id>` registers a cow's pending calf (her profile's banner links here). A ranch's first
 * animal, left for later at onboarding, gets its Felicidades and offer here. */
export function NewAnimalPage() {
  const { t } = useTranslation();
  const { activeRanch, can } = useActiveRanch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const onboarding = useOnboarding();
  const step =
    onboarding.isFetchedAfterMount && onboarding.isSuccess ? onboarding.data.step : undefined;
  // Only the server's own answer makes it the first: a kept one may be from an empty ranch.
  const isFirst = step === 'RANCH' || step === 'FIRST_COW';
  const [first, setFirst] = useState<AnimalCreated | null>(null);
  const [params] = useSearchParams();
  const kind = params.get('tipo');
  const damId = params.get('madre');
  const calvedOn = params.get('parto');
  const back =
    kind === 'toros' || kind === 'vaquillas' ? `${ANIMALS_PATH}?tipo=${kind}` : ANIMALS_PATH;
  // From her profile's banner: back to her.
  const backTo = damId ? `${ANIMALS_PATH}/${damId}` : back;

  if (!can('ANIMALS_CREATE')) return <Navigate to={back} replace />;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4">
      <Link
        to={backTo}
        className={cx('inline-flex w-fit items-center gap-1 text-primary type-label-md', focusRing)}
      >
        <Icon icon={iconArrowLeft} size={16} />
        {t('animalForm.back')}
      </Link>
      <h1 className="ramp-page-title text-primary">{t('animalForm.title')}</h1>
      {damId ? (
        <CalfForm
          damId={damId}
          calvedOn={calvedOn && /^\d{4}-\d{2}-\d{2}$/.test(calvedOn) ? calvedOn : null}
          onCreated={() => navigate(`${ANIMALS_PATH}/${damId}`)}
        />
      ) : (
        <AnimalForm
          initialSex={kind === 'toros' ? 'MACHO' : 'HEMBRA'}
          announce={!isFirst}
          onCreated={(created) => {
            if (!isFirst) return navigate(listOf(created, back));
            void queryClient.invalidateQueries({ queryKey: onboardingKey(activeRanch.id) });
            setFirst(created);
            track('Create cow onboarding > end', { animal_kind: created.kind, when: 'later' });
          }}
        />
      )}
      <CongratsModal
        animal={first}
        onContinue={() =>
          // Only the owner is offered the plan (/oferta reads the step again); anyone else goes on
          // to the list, without waiting for it.
          navigate(
            first && (step === 'DONE' || activeRanch.role !== 'DUENO')
              ? listOf(first, back)
              : OFFER_PATH,
            { replace: true },
          )
        }
      />
    </div>
  );
}
