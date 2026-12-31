import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { setLanguage } from '../../i18n';
import { Button } from '../../ui/Button';
import { cx, focusRing } from '../../ui/cx';
import { Illustration } from '../../ui/icons/Illustration';
import { legalPaths, type LegalPageName } from './documents';
import { LegalText } from './LegalText';

/** A public legal page. App shows it on its own, without the app around it: it opens in a second
 * tab, where the app would say it is open elsewhere. So nothing records it either. */
export function LegalPage({ name }: { name: LegalPageName }) {
  const { t, i18n } = useTranslation();
  const other = i18n.language === 'en' ? 'es-MX' : 'en';
  const otherPage = name === 'privacy' ? 'terms' : 'privacy';
  const title = t(`legal.${name}`);
  useEffect(() => {
    const before = document.title;
    document.title = `${title} · Smartbell`;
    return () => {
      document.title = before;
    };
  }, [title]);
  return (
    <div className="min-h-dvh bg-neutral-1">
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8">
        <div className="flex items-center justify-between gap-4">
          <a href="/" aria-label={t('legal.home')} className={focusRing}>
            <Illustration name="logo" alt="" className="h-12" />
          </a>
          <Button variant="ghost" lang={other} onClick={() => setLanguage(other)}>
            {other === 'en' ? 'English' : 'Español'}
          </Button>
        </div>
        <LegalText name={name} className="type-body-md" />
        <a href={legalPaths[otherPage]} className={cx('text-primary underline', focusRing)}>
          {t(`legal.${otherPage}`)}
        </a>
      </main>
    </div>
  );
}
