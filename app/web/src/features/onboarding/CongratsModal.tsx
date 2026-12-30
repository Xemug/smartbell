import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useActiveRanch } from '../../app/useActiveRanch';
import { Button } from '../../ui/Button';
import { Illustration } from '../../ui/icons/Illustration';
import { Modal } from '../../ui/Modal';
import { ProgressBar } from '../../ui/ProgressBar';
import type { AnimalCreated } from '../animals/forms/api';
import { useOnboarding } from './api';
import { DeleteDemoDialog } from './demo/DeleteDemoDialog';
import { useDemoRanch } from './demo/useDemoRanch';

/**
 * Felicidades (V 2901-5972), once the first animal is in. Closing it any way goes on; whoever has
 * the demo ranch is asked first whether it can go, now that theirs isn't empty.
 */
export function CongratsModal({
  animal,
  onContinue,
}: {
  animal: AnimalCreated | null;
  onContinue: () => void;
}) {
  const { t } = useTranslation();
  const { userName } = useActiveRanch();
  const status = useOnboarding();
  const { demo } = useDemoRanch();
  const [asking, setAsking] = useState(false);
  // Only cows count towards the herd: nothing is shown for a first heifer or bull.
  const registered = status.data?.registered_cows ?? 0;
  const declared = status.data?.declared_cows ?? 0;
  const progress = t('onboarding.congrats.progress', { registered, count: declared });
  if (!animal) return null;
  if (asking) return <DeleteDemoDialog open afterFirstAnimal onClose={onContinue} />;
  const leave = () => (demo ? setAsking(true) : onContinue());
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) leave();
      }}
      title={t('onboarding.congrats.title')}
      closeButton={false}
      className="text-center [&_h2]:w-full"
      description={t('onboarding.congrats.body', {
        name: userName,
        animal: t(`onboarding.congrats.animal.${animal.kind}`),
      })}
    >
      <Illustration name="cow-dancing" alt="" className="order-first mx-auto h-40 w-auto" />
      {registered > 0 && declared >= registered && (
        <div className="flex flex-col gap-3 rounded-moon-i-sm bg-primary-10 p-3 text-center text-primary">
          <p className="type-label-lg">{progress}</p>
          <ProgressBar label={progress} value={registered} max={declared} size="sm" />
        </div>
      )}
      <Button variant="success" size="lg" fullWidth onClick={leave}>
        {t('onboarding.congrats.continue')}
      </Button>
    </Modal>
  );
}
