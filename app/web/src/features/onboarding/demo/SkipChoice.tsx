import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { track } from '../../../analytics/mixpanel';
import { HOME_PATH } from '../../../app/navigation';
import { SignalButton } from '../../../offline/SignalButton';
import { Banner } from '../../../ui/Banner';
import { Button } from '../../../ui/Button';
import { cx, focusRing } from '../../../ui/cx';
import { Illustration } from '../../../ui/icons/Illustration';
import { useOpenDemo } from './useDemoRanch';

/** For whoever leaves the first cow for later: an empty ranch shows nothing, the demo one does. */
export function SkipChoice({ onRegister }: { onRegister: () => void }) {
  const { t } = useTranslation();
  const demo = useOpenDemo('onboarding');
  // It takes the place of the button that was pressed: a screen reader goes on from the title.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4">
      <h1
        ref={heading}
        tabIndex={-1}
        className="text-center text-primary outline-none ramp-page-title"
      >
        {t('demo.choice.title')}
      </h1>
      <Illustration name="cow-sitted" alt="" className="mx-auto h-40 w-auto" />
      <p className="text-center type-body-lg">{t('demo.choice.body')}</p>
      {demo.isError && <Banner tone="error">{t('demo.openError')}</Banner>}
      <SignalButton size="lg" fullWidth loading={demo.isPending} onClick={demo.open}>
        {t('demo.open')}
      </SignalButton>
      <Button variant="outline" size="lg" fullWidth disabled={demo.isPending} onClick={onRegister}>
        {t('demo.choice.register')}
      </Button>
      <Link
        to={HOME_PATH}
        onClick={() => track('Create cow onboarding > skipped', { went_to: 'home' })}
        className={cx('mx-auto p-2 text-primary underline type-label-lg', focusRing)}
      >
        {t('demo.choice.home')}
      </Link>
    </div>
  );
}
