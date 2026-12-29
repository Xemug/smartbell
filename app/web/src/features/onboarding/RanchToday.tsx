import { useTranslation } from 'react-i18next';

import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { cx } from '../../ui/cx';
import { formatLiters } from '../milk/format';
import { formatMxn } from '../tasks/taskList';
import { REFERENCES, type RanchResult } from './ranchLevel';

/** "Así se ve tu rancho hoy": its litres a cow beside the references, and what the next level up is
 * worth. The money is milk that could be sold, never a loss: it leaves out what feeding costs. */
export function RanchToday({
  result: { litersPerCow, likely, next },
  onContinue,
  onCorrect,
}: {
  result: RanchResult;
  onContinue: () => void;
  onCorrect: () => void;
}) {
  const { t } = useTranslation();
  const liters = formatLiters(litersPerCow);
  const scale = Math.max(litersPerCow, ...REFERENCES.map(({ to }) => to));

  const row = (label: string, amount: string, value: number, mine = false) => (
    <li key={label} className="flex flex-col gap-1">
      <div className={cx('flex justify-between gap-3', mine ? 'type-label-lg' : 'type-body-sm')}>
        <span>{label}</span>
        <span className="shrink-0">{amount}</span>
      </div>
      <div aria-hidden className="h-2 rounded-full bg-neutral-2">
        <div
          style={{ width: `${(value / scale) * 100}%` }}
          className={cx('h-full rounded-full', mine ? 'bg-primary' : 'bg-secondary')}
        />
      </div>
    </li>
  );

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4">
      <h1 className="text-center text-primary ramp-page-title">{t('onboarding.today.title')}</h1>
      {likely ? (
        <>
          <Card>
            <p className="text-center text-primary">
              <strong className="block type-display-sm">
                {t('onboarding.today.liters', { liters })}
              </strong>
              <span className="type-body-md">{t('onboarding.today.perCow')}</span>
            </p>
            <ul className="flex flex-col gap-3">
              {row(
                t('onboarding.today.yours'),
                t('onboarding.today.liters', { liters }),
                litersPerCow,
                true,
              )}
              {REFERENCES.map(({ level, from, to }) =>
                row(
                  t(`onboarding.today.levels.${level}`),
                  t('onboarding.today.range', { from, to }),
                  to,
                ),
              )}
            </ul>
          </Card>
          <Card className="text-center">
            {next ? (
              <>
                <p className="type-body-md">
                  {t(`onboarding.today.next.${next.level}`, { liters: next.liters })}
                </p>
                <p className="text-primary">
                  <strong className="block type-display-sm">{formatMxn(next.monthlyMxn)}</strong>
                  <span className="type-label-lg">{t('onboarding.today.monthly')}</span>
                </p>
                <p className="text-secondary-text type-body-sm">{t('onboarding.today.estimate')}</p>
              </>
            ) : (
              <>
                <h2 className="text-primary ramp-card-title">{t('onboarding.today.highTitle')}</h2>
                <p className="type-body-md">{t('onboarding.today.high')}</p>
              </>
            )}
          </Card>
        </>
      ) : (
        <Banner tone="warning">{t('onboarding.today.unlikely', { liters })}</Banner>
      )}
      <Button size="lg" fullWidth onClick={likely ? onContinue : onCorrect}>
        {t(likely ? 'onboarding.today.continue' : 'onboarding.today.correct')}
      </Button>
      <Button variant="ghost" fullWidth onClick={likely ? onCorrect : onContinue}>
        {t(likely ? 'onboarding.today.correct' : 'onboarding.today.continueAnyway')}
      </Button>
    </div>
  );
}
