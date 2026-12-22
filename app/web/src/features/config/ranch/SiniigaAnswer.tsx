import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { useOnline } from '../../../offline/useOnline';
import { Checkbox } from '../../../ui/Checkbox';
import { useSnackbar } from '../../../ui/useSnackbar';
import { ranchKey, updateRanch, type RanchDetail } from '../api';

/** The onboarding SINIIGA question in Datos Rancho. It saves on its own: the form around the name
 * and address asks for an address, which many ranches don't have yet. */
export function SiniigaAnswer({ ranch }: { ranch: RanchDetail }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const snackbar = useSnackbar();
  const online = useOnline();
  const save = useMutation({
    mutationFn: (hasNumbers: boolean) => updateRanch({ has_siniiga_numbers: hasNumbers }),
    onSuccess: (saved) => {
      queryClient.setQueryData(ranchKey(saved.id), saved);
      snackbar.show({ kind: 'success', message: t('siniiga.saved') });
    },
    onError: () => snackbar.show({ kind: 'error', message: t('siniiga.saveError') }),
  });
  // While it saves, the box shows the new answer; a failure puts the old one back.
  const value = save.isPending ? save.variables : (ranch.has_siniiga_numbers ?? false);

  return (
    <div className="flex flex-col gap-1 border-t pt-4">
      <Checkbox
        label={t('siniiga.question')}
        value={value}
        disabled={!ranch.can_edit || !online || save.isPending}
        onChange={(checked) => save.mutate(checked)}
      />
      <p className="text-secondary-text type-body-sm">{t('siniiga.questionHint')}</p>
      {!online && <p className="text-secondary-text type-body-sm">{t('offline.needsSignal')}</p>}
    </div>
  );
}
