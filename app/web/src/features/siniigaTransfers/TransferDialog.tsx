import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useActiveRanch } from '../../app/useActiveRanch';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { DateField } from '../../ui/DateField';
import { Modal } from '../../ui/Modal';
import { TextArea } from '../../ui/TextArea';
import { TextField } from '../../ui/TextField';
import { CreateError } from '../animals/forms/api';
import type { Sale } from './api';

/** The name every ranch starts with (`FIRST_RANCH_NAME` in the API). */
const FIRST_RANCH_NAME = 'mi rancho';

/** "Compré este animal": the sale date and a note for whoever still has the number. It never names
 * the seller; it says the buyer's ranch name will be shared, and asks for one if the ranch was
 * never named. Only who may edit the ranch is asked: the seller of anyone else sees no name. */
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
  const [ranchName, setRanchName] = useState('');
  const [missing, setMissing] = useState(false);
  const { activeRanch } = useActiveRanch();
  const unnamed =
    (activeRanch.role === 'DUENO' || activeRanch.role === 'ADMINISTRADOR') &&
    activeRanch.name.trim().toLowerCase() === FIRST_RANCH_NAME;
  useEffect(() => {
    if (open) {
      setSaleDate('');
      setNote('');
      setRanchName('');
      setMissing(false);
    }
  }, [open]);

  const refusals = error instanceof CreateError ? error.fields : [];
  const onDate = refusals.find((refusal) => refusal.loc[1] === 'sale_date');
  const onName = unnamed ? refusals.find((refusal) => refusal.loc[1] === 'ranch_name') : undefined;
  const other = refusals.find((refusal) => refusal !== onDate && refusal !== onName);
  const general = error && !onDate && !onName ? (other?.msg ?? t('siniiga.transfer.error')) : null;

  const submit = () => {
    const name = ranchName.trim();
    if (!saleDate || (unnamed && !name)) setMissing(true);
    else onSubmit({ saleDate, note: note.trim(), ranchName: unnamed ? name : null });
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
      {unnamed && (
        <TextField
          required
          label={t('siniiga.transfer.ranchName')}
          hint={t('siniiga.transfer.ranchNameHint')}
          maxLength={120}
          value={ranchName}
          error={missing && !ranchName.trim() ? t('validation.required') : onName?.msg}
          onChange={(event) => setRanchName(event.target.value)}
        />
      )}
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
