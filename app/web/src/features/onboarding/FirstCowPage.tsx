import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router-dom';

import { track } from '../../analytics/mixpanel';
import { useTrackOpen } from '../../analytics/useTrackOpen';
import { HOME_PATH } from '../../app/navigation';
import { useActiveRanch } from '../../app/useActiveRanch';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { Checkbox } from '../../ui/Checkbox';
import { cx, focusRing } from '../../ui/cx';
import { Spinner } from '../../ui/Spinner';
import type { AnimalCreated } from '../animals/forms/api';
import { AnimalForm } from '../animals/forms/AnimalForm';
import { getRanch, ranchKey, updateRanch, type RanchDetail } from '../config/api';
import { onboardingKey, useOnboarding } from './api';
import { CongratsModal } from './CongratsModal';
import { SkipChoice } from './demo/SkipChoice';
import { OFFER_PATH } from './paths';

/**
 * /primera-vaca, after the questions about the ranch: the live app's SINIIGA question, the quick
 * animal form, then Felicidades, which goes on to the one-time offer. An account past its first
 * animal is sent to its next step.
 */
export function FirstCowPage() {
  const { activeRanch, can } = useActiveRanch();
  if (!can('ANIMALS_CREATE')) return <Navigate to={HOME_PATH} replace />;
  // Remount per ranch, so neither an answer nor a half-filled form carries over to another one.
  return <FirstCow key={activeRanch.id} ranchId={activeRanch.id} />;
}

function FirstCow({ ranchId }: { ranchId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const status = useOnboarding();
  const ranch = useQuery({
    queryKey: ranchKey(ranchId),
    queryFn: getRanch,
    enabled: Boolean(ranchId),
  });
  const [asked, setAsked] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [created, setCreated] = useState<AnimalCreated | null>(null);

  // Judged on arrival only: registering the first cow moves the step on, and Felicidades is next.
  const arrivedAt = !asked && status.isFetchedAfterMount && status.isSuccess && status.data.step;
  const next = arrivedAt === 'OFFER' ? OFFER_PATH : arrivedAt === 'DONE' ? HOME_PATH : null;
  // If the step can't be read, the page goes on without it.
  const waiting = !status.isFetchedAfterMount && !status.isPaused && status.failureCount === 0;
  useTrackOpen('Create cow onboarding > start', waiting || next ? null : {});
  if (next) return <Navigate to={next} replace />;

  const toForm = () => setAsked(true);
  let step;
  if (asked) {
    step = (
      <AnimalForm
        stacked
        announce={false}
        onCreated={(animal) => {
          void queryClient.invalidateQueries({ queryKey: onboardingKey(ranchId) });
          setCreated(animal);
          track('Create cow onboarding > end', { animal_kind: animal.kind, when: 'onboarding' });
        }}
      />
    );
  } else if (ranch.data && !waiting) {
    step = <SiniigaQuestion ranch={ranch.data} onDone={toForm} />;
  } else if (ranch.isError || ranch.isPaused) {
    // The saved answer is unknown: go on without saving, or a yes could turn into a no.
    step = (
      <>
        <Banner tone="error">
          {t('config.ranch.loadError')}{' '}
          <button type="button" className="underline" onClick={() => void ranch.refetch()}>
            {t('config.ranch.retry')}
          </button>
        </Banner>
        <Button size="lg" fullWidth onClick={toForm}>
          {t('siniiga.continue')}
        </Button>
      </>
    );
  } else {
    step = (
      <div className="flex justify-center p-8">
        <Spinner size={32} />
      </div>
    );
  }

  return (
    <>
      {/* Leaving the first cow for later: offered the demo ranch before an empty one. */}
      {skipping && <SkipChoice onRegister={() => setSkipping(false)} />}
      {/* Only hidden meanwhile: coming back finds what was typed, and a save still ends. */}
      <div hidden={skipping}>
        <div className="mx-auto flex w-full max-w-xl flex-col gap-6 p-4">
          <h1 className="text-center text-primary ramp-page-title">{t('auth.firstCow')}</h1>
          {step}
          <button
            type="button"
            onClick={() => setSkipping(true)}
            className={cx('mx-auto p-2 text-primary underline type-label-lg', focusRing)}
          >
            {t('onboarding.skip')}
          </button>
        </div>
      </div>
      <CongratsModal
        animal={created}
        // Notifications are offered later, by the card on Tareas (push/PushCards.tsx).
        onContinue={() => navigate(OFFER_PATH, { replace: true })}
      />
    </>
  );
}

function SiniigaQuestion({ ranch, onDone }: { ranch: RanchDetail; onDone: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  // Null until touched: the box shows the saved answer.
  const [choice, setChoice] = useState<boolean | null>(null);
  const hasNumbers = choice ?? ranch.has_siniiga_numbers ?? false;
  const save = useMutation({
    mutationFn: () => updateRanch({ has_siniiga_numbers: hasNumbers }),
    onSuccess: (saved) => {
      queryClient.setQueryData(ranchKey(saved.id), saved);
      onDone();
    },
  });
  // The question belongs to whoever may edit the ranch; anyone else goes on to the form. An answer
  // already saved and left alone isn't sent again.
  const saves = ranch.can_edit && (choice !== null || ranch.has_siniiga_numbers === null);

  return (
    <>
      {ranch.can_edit && (
        <div className="flex flex-col gap-2 rounded-moon-i-sm bg-neutral-1 p-4 shadow-moon-sm">
          <Checkbox
            label={t('siniiga.question')}
            value={hasNumbers}
            disabled={save.isPending}
            onChange={setChoice}
          />
          <p className="text-secondary-text type-body-sm">{t('siniiga.questionHint')}</p>
        </div>
      )}
      {save.isError && <Banner tone="error">{t('siniiga.saveError')}</Banner>}
      <Button
        size="lg"
        fullWidth
        loading={save.isPending}
        onClick={() => (saves ? save.mutate() : onDone())}
      >
        {t('siniiga.continue')}
      </Button>
    </>
  );
}
