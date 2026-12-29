import { useTranslation } from 'react-i18next';

import { useActiveRanch } from '../../app/useActiveRanch';
import { Button } from '../../ui/Button';
import { Illustration } from '../../ui/icons/Illustration';
import { Modal } from '../../ui/Modal';
import type { AnimalCreated } from '../animals/forms/api';
import { formatMxn } from '../tasks/taskList';
import { useOnboarding } from './api';

/** Felicidades (V 2901-5972), once the first animal is in. Closing it any way goes on. */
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
  // Only cows count for the estimate: none is shown for a first heifer or bull.
  const value = status.data?.estimated_value_mxn ?? 0;
  if (!animal) return null;
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onContinue();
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
      {value > 0 && (
        <p className="rounded-moon-i-sm bg-primary-10 p-3 text-center text-primary type-label-lg">
          {t('onboarding.congrats.value', { value: formatMxn(value) })}
        </p>
      )}
      <Button variant="success" size="lg" fullWidth onClick={onContinue}>
        {t('onboarding.congrats.continue')}
      </Button>
    </Modal>
  );
}
