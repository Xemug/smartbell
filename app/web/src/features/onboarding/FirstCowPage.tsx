import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { useActiveRanch } from '../../app/useActiveRanch';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { Checkbox } from '../../ui/Checkbox';
import { Spinner } from '../../ui/Spinner';
import { NEW_ANIMAL_PATH } from '../animals/list/AnimalListPage';
import { getRanch, ranchKey, updateRanch, type RanchDetail } from '../config/api';

/**
 * /primera-vaca, where a new account lands: the live app's SINIIGA question
 * (`onboarding_step03_insight1`), then the registration form. `onboarding-hub` builds the rest of
 * the V4 flow around it.
 */
export function FirstCowPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { activeRanch } = useActiveRanch();
  const ranch = useQuery({
    queryKey: ranchKey(activeRanch.id),
    queryFn: getRanch,
    enabled: Boolean(activeRanch.id),
  });

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 p-4">
      <h1 className="ramp-page-title text-primary">{t('auth.firstCow')}</h1>
      {ranch.data ? (
        // Remount per ranch, so a tick never carries over to another one.
        <SiniigaQuestion key={ranch.data.id} ranch={ranch.data} />
      ) : ranch.isError || ranch.isPaused ? (
        // The saved answer is unknown: go on without saving, or a yes could turn into a no.
        <>
          <Banner tone="error">
            {t('config.ranch.loadError')}{' '}
            <button type="button" className="underline" onClick={() => void ranch.refetch()}>
              {t('config.ranch.retry')}
            </button>
          </Banner>
          <Button size="lg" fullWidth onClick={() => navigate(NEW_ANIMAL_PATH)}>
            {t('siniiga.continue')}
          </Button>
        </>
      ) : (
        <div className="flex justify-center p-8">
          <Spinner size={32} />
        </div>
      )}
    </div>
  );
}

function SiniigaQuestion({ ranch }: { ranch: RanchDetail }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // Null until touched: the box shows the saved answer.
  const [choice, setChoice] = useState<boolean | null>(null);
  const hasNumbers = choice ?? ranch.has_siniiga_numbers ?? false;
  const save = useMutation({
    mutationFn: () => updateRanch({ has_siniiga_numbers: hasNumbers }),
    onSuccess: (saved) => {
      queryClient.setQueryData(ranchKey(saved.id), saved);
      navigate(NEW_ANIMAL_PATH);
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
        onClick={() => (saves ? save.mutate() : navigate(NEW_ANIMAL_PATH))}
      >
        {t('siniiga.continue')}
      </Button>
    </>
  );
}
