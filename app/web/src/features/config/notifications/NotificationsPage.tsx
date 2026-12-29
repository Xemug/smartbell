import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useActiveRanch } from '../../../app/useActiveRanch';
import { SignalButton } from '../../../offline/SignalButton';
import { useOnline } from '../../../offline/useOnline';
import { IosSteps } from '../../../push/IosSteps';
import { usePush, type Push } from '../../../push/usePush';
import { Banner } from '../../../ui/Banner';
import { Spinner } from '../../../ui/Spinner';
import { Toggle } from '../../../ui/Toggle';
import { useSnackbar } from '../../../ui/useSnackbar';
import { ConfigLayout } from '../ConfigLayout';
import {
  getPreferences,
  preferencesKeys,
  putPreferences,
  withChannel,
  type Channel,
  type Preferences,
} from './api';

/** Notificaciones: the email digest and the daily push, on or off for the active ranch, and this
 * device's own switch. No frame of its own; it follows the other tabs. */
export function NotificationsPage() {
  const { t } = useTranslation();
  const { activeRanch } = useActiveRanch();
  const preferences = useQuery({
    queryKey: preferencesKeys.of(activeRanch.id),
    queryFn: () => getPreferences(activeRanch.id),
    enabled: activeRanch.id !== '',
  });

  return (
    <ConfigLayout intro={t('config.notifications.intro')}>
      <h2 className="ramp-card-title text-primary">
        {t('config.notifications.ranch', { name: activeRanch.name })}
      </h2>
      {preferences.data ? (
        <Channels key={activeRanch.id} ranchId={activeRanch.id} preferences={preferences.data} />
      ) : preferences.isError ? (
        <Banner tone="error">
          {t('config.notifications.loadError')}{' '}
          <button type="button" className="underline" onClick={() => void preferences.refetch()}>
            {t('config.notifications.retry')}
          </button>
        </Banner>
      ) : (
        <div className="flex justify-center p-8">
          <Spinner size={32} />
        </div>
      )}
    </ConfigLayout>
  );
}

function Channels({ ranchId, preferences }: { ranchId: string; preferences: Preferences }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const snackbar = useSnackbar();
  const online = useOnline();
  const push = usePush();
  const save = useMutation({
    mutationFn: ({ channel, on }: { channel: Channel; on: boolean }) =>
      putPreferences(ranchId, withChannel(preferences.channels, channel, on)),
    onSuccess: (saved) => queryClient.setQueryData(preferencesKeys.of(ranchId), saved),
    onError: () => snackbar.show({ kind: 'error', message: t('config.notifications.saveError') }),
  });
  // While it saves, the switch shows the new answer; a failure puts the old one back.
  const isOn = (channel: Channel) =>
    save.isPending && save.variables.channel === channel
      ? save.variables.on
      : preferences.channels.includes(channel);

  const activated = async () => {
    // Turning it on covers every ranch the first time. On a later device it leaves the ranches
    // as they were, but whoever taps it here means this one.
    const fresh = await getPreferences(ranchId);
    const saved = fresh.channels.includes('WEB_PUSH')
      ? fresh
      : await putPreferences(ranchId, withChannel(fresh.channels, 'WEB_PUSH', true));
    await queryClient.cancelQueries({ queryKey: preferencesKeys.of(ranchId) });
    queryClient.setQueryData(preferencesKeys.of(ranchId), saved);
  };

  const row = (channel: 'EMAIL' | 'WEB_PUSH') => (
    <div className="flex flex-col gap-1">
      <Toggle
        label={t(`config.notifications.${channel}.label`)}
        value={isOn(channel)}
        disabled={!online || save.isPending}
        onChange={(on) => save.mutate({ channel, on })}
      />
      <p className="text-secondary-text type-body-sm">
        {t(`config.notifications.${channel}.hint`)}
      </p>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {row('EMAIL')}
      {push.offered && (
        <div className="flex flex-col gap-4 border-t pt-4">
          {/* Also from a device without push: it may be on in another one. */}
          {(push.on || preferences.channels.includes('WEB_PUSH')) && row('WEB_PUSH')}
          <ThisDevice push={push} onActivated={activated} />
        </div>
      )}
      {!online && <p className="text-secondary-text type-body-sm">{t('offline.needsSignal')}</p>}
    </div>
  );
}

/** Whether this phone or computer gets the push, and what to do when it doesn't. */
function ThisDevice({ push, onActivated }: { push: Push; onActivated: () => Promise<void> }) {
  const { t } = useTranslation();
  const snackbar = useSnackbar();
  const [busy, setBusy] = useState(false);

  if (push.support === 'install') {
    return (
      <div className="flex flex-col gap-3">
        <p className="type-body-md">{t('push.ios.body')}</p>
        <IosSteps />
      </div>
    );
  }
  if (push.support === 'unsupported' || push.blocked) {
    return (
      <p className="type-body-md">
        {t(push.support === 'unsupported' ? 'push.unsupported' : 'push.blocked')}
      </p>
    );
  }
  if (push.on === null) return null;
  if (push.on) {
    return <p className="text-secondary-text type-body-sm">{t('push.onHere')}</p>;
  }

  const turnOn = async () => {
    setBusy(true);
    let on = false;
    try {
      on = (await push.activate()) === 'on';
      if (on) {
        await onActivated();
        snackbar.show({ kind: 'success', message: t('push.on') });
      }
    } catch {
      // Once the device is on, what failed is this ranch's switch.
      const message = t(on ? 'config.notifications.saveError' : 'push.error');
      snackbar.show({ kind: 'error', message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="type-body-md">{t('push.offHere')}</p>
      <SignalButton loading={busy} onClick={() => void turnOn()}>
        {t('push.activate.cta')}
      </SignalButton>
    </div>
  );
}
