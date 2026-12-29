import { useTranslation } from 'react-i18next';

import { useOnline } from '../../../offline/useOnline';
import { ConfirmDialog } from '../../../ui/ConfirmDialog';
import { useSnackbar } from '../../../ui/useSnackbar';
import { useDeleteDemo } from './useDemoRanch';

/** "¿Borrar el rancho de ejemplo?". No name to type, unlike a real ranch: nothing in it is real. */
export function DeleteDemoDialog({
  open,
  onClose,
  afterFirstAnimal = false,
}: {
  open: boolean;
  /** Kept or deleted, the question is over. */
  onClose: () => void;
  /** Asked by the app itself, once the farmer has an animal of their own. */
  afterFirstAnimal?: boolean;
}) {
  const { t } = useTranslation();
  const snackbar = useSnackbar();
  const online = useOnline();
  const remove = useDeleteDemo();
  const confirm = () => {
    if (!online) return snackbar.show({ kind: 'error', message: t('offline.needsSignal') });
    remove.mutate(undefined, { onSuccess: onClose });
  };
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('demo.delete.title')}
      description={t(afterFirstAnimal ? 'demo.delete.bodyFirst' : 'demo.delete.body')}
      confirmLabel={t('demo.delete.confirm')}
      cancelLabel={t('demo.delete.keep')}
      danger
      loading={remove.isPending}
      onConfirm={confirm}
    />
  );
}
