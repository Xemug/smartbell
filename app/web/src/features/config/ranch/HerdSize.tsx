import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useOnline } from '../../../offline/useOnline';
import { Button } from '../../../ui/Button';
import { NumberField } from '../../../ui/NumberField';
import { useSnackbar } from '../../../ui/useSnackbar';
import { ranchKey, updateRanch, type RanchDetail } from '../api';

/** The API's ceiling (services/ranches.py). */
const MAX_COWS = 100_000;

/** The herd declared at onboarding, which the progress banner counts towards. It saves on its own,
 * as the SINIIGA answer does: the form above asks for an address, which many ranches don't have. */
export function HerdSize({ ranch }: { ranch: RanchDetail }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const snackbar = useSnackbar();
  const online = useOnline();
  const saved = String(ranch.target_cow_count ?? '');
  // Null until touched: the field shows the saved herd.
  const [typed, setTyped] = useState<string | null>(null);
  const value = typed ?? saved;
  const cows = Number(value);
  const save = useMutation({
    mutationFn: () => updateRanch({ target_cow_count: cows }),
    onSuccess: (result) => {
      queryClient.setQueryData(ranchKey(result.id), result);
      // The banner in Tareas and Felicidades read it from their own queries.
      void queryClient.invalidateQueries();
      setTyped(null);
      snackbar.show({ kind: 'success', message: t('config.ranch.saved') });
    },
    onError: () => snackbar.show({ kind: 'error', message: t('config.ranch.saveError') }),
  });
  const tooMany = cows > MAX_COWS;

  return (
    <form
      noValidate
      className="flex flex-col gap-2 border-t pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <NumberField
        label={t('onboarding.ranch.cows')}
        hint={t('config.ranch.herdHint')}
        error={tooMany ? t('onboarding.ranch.tooMuch') : undefined}
        unit={t('onboarding.ranch.cowsUnit')}
        value={value}
        onChange={setTyped}
        disabled={!ranch.can_edit || !online || save.isPending}
      />
      {ranch.can_edit && value !== saved && (
        <Button
          type="submit"
          className="self-end"
          disabled={cows < 1 || tooMany || !online}
          loading={save.isPending}
        >
          {t('config.ranch.save')}
        </Button>
      )}
    </form>
  );
}
