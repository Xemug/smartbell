import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useActiveRanch } from '../../../app/useActiveRanch';
import { SignalButton } from '../../../offline/SignalButton';
import { Banner } from '../../../ui/Banner';
import { iconTrash } from '../../../ui/icons/glyphs';
import { DeleteDemoDialog } from './DeleteDemoDialog';
import { useDemoRanch, useOpenDemo } from './useDemoRanch';

/** In Configuración, for anyone, cows or not: open the demo ranch, or delete it. */
export function DemoSection() {
  const { t } = useTranslation();
  const { activeRanch } = useActiveRanch();
  const { demo } = useDemoRanch();
  const open = useOpenDemo('settings');
  const [deleting, setDeleting] = useState(false);
  return (
    <section
      aria-labelledby="demo-section"
      className="flex flex-col items-start gap-2 border-t pt-4"
    >
      <h2 id="demo-section" className="text-primary type-label-lg">
        {t('demo.config.title')}
      </h2>
      <p className="text-secondary-text type-body-sm">{t('demo.config.body')}</p>
      {open.isError && <Banner tone="error">{t('demo.openError')}</Banner>}
      <div className="flex flex-wrap gap-2">
        {!activeRanch.is_demo && (
          <SignalButton variant="outline" loading={open.isPending} onClick={open.open}>
            {t('demo.open')}
          </SignalButton>
        )}
        {demo && (
          <SignalButton variant="ghost" leadingIcon={iconTrash} onClick={() => setDeleting(true)}>
            {t('demo.delete.action')}
          </SignalButton>
        )}
      </div>
      <DeleteDemoDialog open={deleting} onClose={() => setDeleting(false)} />
    </section>
  );
}
