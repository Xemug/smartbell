import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { DateField } from '../../ui/DateField';
import { Modal } from '../../ui/Modal';
import { TextArea } from '../../ui/TextArea';
import { CreateError } from '../animals/forms/api';
import type { Sale } from './api';

/** "Compré este animal": the sale date and a note for whoever still has the number. It never names
 * the seller; it says the buyer's ranch name will be shared. */
export function TransferDialog({
  open,
  siniiga,
  saving,
  error,
  onClose,
  onSubmit,
}: {
  open: boolean;
  siniiga: string;
  saving: boolean;
  /** The last refusal, if any. */
  error: unknown;
  onClose: () => void;
  onSubmit: (sale: Sale) => void;
}) {
  const { t } = useTranslation();
  const [saleDate, setSaleDate] = useState('');
  const [note, setNote] = useState('');
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (open) {
      setSaleDate('');
      setNote('');
      setMissing(false);
    }
  }, [open]);

  const refusals = error instanceof CreateError ? error.fields : [];
  const onDate = refusals.find((refusal) => refusal.loc[1] === 'sale_date');
  const other = refusals.find((refusal) => refusal !== onDate);
  const general = error && !onDate ? (other?.msg ?? t('siniiga.transfer.error')) : null;

  const submit = () => {
    if (saleDate) onSubmit({ saleDate, note: note.trim() });
    else setMissing(true);
  };

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next && !saving) onClose();
      }}
      title={t('siniiga.transfer.title')}
      description={t('siniiga.transfer.body', { siniiga })}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            {t('ui.cancel')}
          </Button>
          <Button type="button" loading={saving} onClick={submit}>
            {t('siniiga.transfer.send')}
          </Button>
        </>
      }
    >
      {general && <Banner tone="error">{general}</Banner>}
      <DateField
        required
        maxDate="today"
        label={t('siniiga.transfer.saleDate')}
        value={saleDate}
        error={missing && !saleDate ? t('validation.required') : onDate?.msg}
        onChange={setSaleDate}
      />
      <TextArea
        label={t('siniiga.transfer.note')}
        maxLength={300}
        rows={3}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <p className="text-secondary-text type-body-sm">{t('siniiga.transfer.shared')}</p>
    </Modal>
  );
}
