import { api } from '../../../api/client';
import type { components } from '../../../api/schema';
import { refusal } from '../api';

export type Channel = components['schemas']['NotificationChannel'];
export type Preferences = components['schemas']['PreferencesOut'];

export const preferencesKeys = {
  all: ['notification-preferences'] as const,
  of: (ranchId: string) => ['notification-preferences', ranchId] as const,
};

/** The caller's channels in one ranch, named here so that a late answer can't be another's. */
export async function getPreferences(ranchId: string): Promise<Preferences> {
  const { data, error, response } = await api.GET('/api/ranch/notification-preferences', {
    headers: { 'X-Ranch-Id': ranchId },
  });
  if (!data) throw refusal(error, response);
  return data;
}

export async function putPreferences(ranchId: string, channels: Channel[]): Promise<Preferences> {
  const { data, error, response } = await api.PUT('/api/ranch/notification-preferences', {
    headers: { 'X-Ranch-Id': ranchId },
    body: { channels },
  });
  if (!data) throw refusal(error, response);
  return data;
}

/** `channels` with one switched. The in-app list is always on: there is no switch for it. */
export function withChannel(
  channels: readonly Channel[],
  channel: Channel,
  on: boolean,
): Channel[] {
  const rest = channels.filter((one) => one !== channel && one !== 'IN_APP');
  return ['IN_APP', ...rest, ...(on ? [channel] : [])];
}
