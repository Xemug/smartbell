import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { SignalButton } from '../../../offline/SignalButton';
import { Banner } from '../../../ui/Banner';
import { Button } from '../../../ui/Button';
import { iconDownload } from '../../../ui/icons/glyphs';
import { Modal } from '../../../ui/Modal';
import { RadioGroup } from '../../../ui/RadioGroup';
import { useSnackbar } from '../../../ui/useSnackbar';
import { ApiError } from '../../animals/list/api';
import { useDownloadReport, type BasicReport, type ReportFormat } from './api';

/** "Descargar mi reporte" and its format modal (W 1166:32). `report` is the one on screen; without
 * it (still loading, or failed) there is nothing to download. */
export function DownloadReport({ report }: { report: BasicReport | undefined }) {
  const { t } = useTranslation();
  const snackbar = useSnackbar();
  const download = useDownloadReport();
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<ReportFormat>('xls');

  const code = download.error instanceof ApiError ? download.error.code : null;
  const message =
    code === 'permission_denied' ? 'denied' : code === 'too_many_requests' ? 'tooMany' : 'error';

  const openChange = (next: boolean) => {
    // A download under way ends in the modal, so its failure is seen.
    if (download.isPending) return;
    download.reset();
    setOpen(next);
  };
  const submit = () => {
    if (!report) return;
    download.mutate(
      { report, format },
      {
        onSuccess: () => {
          setOpen(false);
          snackbar.show({ kind: 'success', message: t('reports.download.done') });
        },
      },
    );
  };

  return (
    <>
      <SignalButton
        variant="success"
        leadingIcon={iconDownload}
        disabled={!report}
        onClick={() => openChange(true)}
        className="self-center"
      >
        {t('reports.download.action')}
      </SignalButton>
      <Modal
        open={open}
        onOpenChange={openChange}
        title={t('reports.download.title')}
        footer={
          <>
            <Button variant="ghost" disabled={download.isPending} onClick={() => openChange(false)}>
              {t('reports.download.back')}
            </Button>
            <SignalButton
              variant="success"
              loading={download.isPending}
              disabled={!report}
              onClick={submit}
            >
              {t('reports.download.submit')}
            </SignalButton>
          </>
        }
      >
        <RadioGroup
          variant="card"
          label={t('reports.download.format')}
          value={format}
          onChange={(value) => setFormat(value as ReportFormat)}
          disabled={download.isPending}
          options={(['xls', 'pdf'] as const).map((value) => ({
            value,
            label: t(`reports.download.formats.${value}.label`),
            description: t(`reports.download.formats.${value}.description`),
          }))}
        />
        {download.isError && <Banner tone="error">{t(`reports.download.${message}`)}</Banner>}
      </Modal>
    </>
  );
}
