import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { useActiveRanch } from '../app/useActiveRanch';
import { SignalButton } from '../offline/SignalButton';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { useSnackbar } from '../ui/useSnackbar';
import { useInstall } from './install';
import { IosSteps } from './IosSteps';
import { remember, remembered } from './remember';
import { usePush } from './usePush';

const askedKey = (userId: string) => `smartbell.push.asked.${userId}`;
const stepsKey = (userId: string) => `smartbell.push.iosSteps.${userId}`;
const INSTALL_KEY = 'smartbell.install.asked';

/**
 * At the top of Tareas, one at a time: turn on notifications (on an iPhone's browser, how to
 * install the app first), then install the app. Each goes for good after one answer, either way;
 * notifications stay in Configuración.
 */
export function PushCards() {
  const push = usePush();
  const install = useInstall();
  const { can } = useActiveRanch();
  // Answered now; `remembered` is what earlier visits answered.
  const [answered, setAnswered] = useState<string[]>([]);
  const pending = (key: string) => !answered.includes(key) && !remembered(key);
  const answer = (key: string) => {
    remember(key);
    setAnswered((keys) => [...keys, key]);
  };

  // The push is about the animals: without that permission none would ever come.
  if (push.offered && push.userId && can('ANIMALS_VIEW')) {
    const asked = askedKey(push.userId);
    const steps = stepsKey(push.userId);
    if (push.support === 'install' && pending(steps)) {
      return <StepsCard onClose={() => answer(steps)} />;
    }
    if (push.support === 'ready' && push.on === false && !push.blocked && pending(asked)) {
      return <ActivateCard activate={push.activate} onAnswer={() => answer(asked)} />;
    }
  }
  if (install && pending(INSTALL_KEY)) {
    return <InstallCard install={install} onAnswer={() => answer(INSTALL_KEY)} />;
  }
  return null;
}

function Offer({
  name,
  children,
  footer,
}: {
  name: string;
  children?: ReactNode;
  footer: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <section aria-label={t(`push.${name}.title`)}>
      <Card title={t(`push.${name}.title`)} footer={footer}>
        <p className="type-body-md">{t(`push.${name}.body`)}</p>
        {children}
      </Card>
    </section>
  );
}

function ActivateCard({
  activate,
  onAnswer,
}: {
  activate: ReturnType<typeof usePush>['activate'];
  onAnswer: () => void;
}) {
  const { t } = useTranslation();
  const snackbar = useSnackbar();
  const [busy, setBusy] = useState(false);

  const turnOn = async () => {
    setBusy(true);
    try {
      const result = await activate();
      if (result === 'on') snackbar.show({ kind: 'success', message: t('push.on') });
      if (result === 'denied') snackbar.show({ kind: 'error', message: t('push.blocked') });
      onAnswer();
    } catch {
      // Not an answer: the card stays, to try again.
      snackbar.show({ kind: 'error', message: t('push.error') });
      setBusy(false);
    }
  };

  return (
    <Offer
      name="activate"
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={onAnswer}>
            {t('push.notNow')}
          </Button>
          <SignalButton loading={busy} onClick={() => void turnOn()}>
            {t('push.activate.cta')}
          </SignalButton>
        </>
      }
    />
  );
}

function StepsCard({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Offer
      name="ios"
      footer={
        <Button variant="outline" onClick={onClose}>
          {t('push.gotIt')}
        </Button>
      }
    >
      <IosSteps />
    </Offer>
  );
}

function InstallCard({
  install,
  onAnswer,
}: {
  install: () => Promise<void>;
  onAnswer: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Offer
      name="install"
      footer={
        <>
          <Button variant="outline" onClick={onAnswer}>
            {t('push.notNow')}
          </Button>
          <Button
            onClick={() => {
              onAnswer();
              void install();
            }}
          >
            {t('push.install.cta')}
          </Button>
        </>
      }
    />
  );
}
