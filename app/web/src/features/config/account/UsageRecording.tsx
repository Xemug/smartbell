import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { allowClarity, clarityLoaded } from '../../../analytics/clarity';
import { allowMixpanel, mixpanelLoaded } from '../../../analytics/mixpanel';
import { reloadPage } from '../../../analytics/reloadPage';
import { keepOnDevice } from '../../../analytics/usageRecording';
import { REQUEST_TIMEOUT } from '../../../offline/errors';
import { pendingWrites } from '../../../offline/persist';
import { useOnline } from '../../../offline/useOnline';
import { Toggle } from '../../../ui/Toggle';
import { useSnackbar } from '../../../ui/useSnackbar';
import { fetchAccount } from '../../auth/session';
import { useAuth } from '../../auth/useAuth';
import { updateProfile, type User } from '../api';

/** Saves the answer and returns the profile that holds it. A save whose reply was lost still counts. */
async function save(on: boolean): Promise<User> {
  try {
    return await updateProfile({ usage_recording: on }, AbortSignal.timeout(REQUEST_TIMEOUT));
  } catch (failure) {
    const { user } = await fetchAccount();
    if (user.usage_recording !== on) throw failure;
    return user;
  }
}

/** "Ayúdanos a mejorar": off, the app doesn't record how this person uses it, on any device.
 * `busy`: something on the page would be lost by reloading it, which switching off does. */
export function UsageRecording({ user, busy }: { user: User; busy: boolean }) {
  const { t } = useTranslation();
  const { setUser } = useAuth();
  const queryClient = useQueryClient();
  const snackbar = useSnackbar();
  const online = useOnline();
  // While it saves, the switch shows the new answer; a failure puts the old one back.
  const [saving, setSaving] = useState<boolean | null>(null);

  const change = async (on: boolean) => {
    setSaving(on);
    // Before saving, which can take a while: the switch already says off. If saving fails, this
    // page stays unrecorded and the next one follows the account.
    if (!on) {
      allowClarity(false);
      allowMixpanel(false);
    }
    try {
      setUser(await save(on));
      if (!on) {
        keepOnDevice(false);
        // A page without the scripts at all. Records not sent yet are worth more than that, and
        // both are stopped anyway.
        const loaded = clarityLoaded() || mixpanelLoaded();
        if (loaded && pendingWrites(queryClient).length === 0) reloadPage();
      }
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
        disabled={!online || busy || saving !== null}
        onChange={(on) => void change(on)}
      />
      <p className="text-secondary-text type-body-sm">{t('config.account.usage.hint')}</p>
      {!online && <p className="text-secondary-text type-body-sm">{t('offline.needsSignal')}</p>}
    </div>
  );
}
