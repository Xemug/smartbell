import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useOnline } from '../../../offline/useOnline';
import { Toggle } from '../../../ui/Toggle';
import { useSnackbar } from '../../../ui/useSnackbar';
import { useAuth } from '../../auth/useAuth';
import { updateProfile, type User } from '../api';

/** "Ayúdanos a mejorar": off, the app records nothing of how this person uses it, on any device.
 * UsageRecordingSync acts on the saved answer. */
export function UsageRecording({ user }: { user: User }) {
  const { t } = useTranslation();
  const { setUser } = useAuth();
  const snackbar = useSnackbar();
  const online = useOnline();
  // While it saves, the switch shows the new answer; a failure puts the old one back.
  const [saving, setSaving] = useState<boolean | null>(null);

  const change = async (on: boolean) => {
    setSaving(on);
    try {
      setUser(await updateProfile({ usage_recording: on }));
    } catch {
      snackbar.show({ kind: 'error', message: t('config.account.usage.saveError') });
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="flex flex-col gap-1 border-t pt-4">
      <Toggle
        label={t('config.account.usage.label')}
        value={saving ?? user.usage_recording}
        disabled={!online || saving !== null}
        onChange={(on) => void change(on)}
      />
      <p className="text-secondary-text type-body-sm">{t('config.account.usage.hint')}</p>
      {!online && <p className="text-secondary-text type-body-sm">{t('offline.needsSignal')}</p>}
    </div>
  );
}
