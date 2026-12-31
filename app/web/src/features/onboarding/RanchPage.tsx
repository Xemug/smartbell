import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { z } from 'zod';

import { herdSize } from '../../analytics/events';
import { track } from '../../analytics/mixpanel';
import { useTrackOpen } from '../../analytics/useTrackOpen';
import { HOME_PATH } from '../../app/navigation';
import { useActiveRanch } from '../../app/useActiveRanch';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { cx, focusRing } from '../../ui/cx';
import { FormField } from '../../ui/FormField';
import { NumberField } from '../../ui/NumberField';
import { Spinner } from '../../ui/Spinner';
import { TextField } from '../../ui/TextField';
import { MAX_HERD_LITERS, MAX_PRICE } from '../milk/format';
import { useOnboarding, useSaveRanch, type OnboardingStatus } from './api';
import { FIRST_COW_PATH, OFFER_PATH } from './paths';
import { ranchResult, type RanchResult } from './ranchLevel';
import { RanchToday } from './RanchToday';

/** The API's ceiling (routes/onboarding.py). */
const MAX_COWS = 100_000;

/** The name sign-up gives every ranch (services/ranches.py): not one the farmer chose. */
const DEFAULT_NAME = 'Mi rancho';

/** Where each later step is. */
const NEXT: Partial<Record<OnboardingStatus['step'], string>> = {
  FIRST_COW: FIRST_COW_PATH,
  OFFER: OFFER_PATH,
  DONE: HOME_PATH,
};

const amount = (max: number) =>
  z
    .string()
    .min(1, 'validation.required')
    .refine((value) => Number(value) > 0, 'validation.positive')
    .refine((value) => Number(value) <= max, 'onboarding.ranch.tooMuch');

const schema = z.object({
  name: z.string().trim().min(1, 'validation.required').max(120),
  cows: amount(MAX_COWS).refine(
    (value) => Number.isInteger(Number(value)),
    'onboarding.ranch.wholeCows',
  ),
  liters: amount(MAX_HERD_LITERS),
  price: amount(MAX_PRICE),
});
type Values = z.infer<typeof schema>;

/**
 * /tu-rancho, where a new account lands: four questions, then what they say about the ranch, then
 * the first cow. Whoever already answered is sent to their next step.
 */
export function RanchPage() {
  const { activeRanch } = useActiveRanch();
  // Remount per ranch, so no answer carries over to another one.
  return <RanchQuestions key={activeRanch.id} currentName={activeRanch.name} />;
}

function RanchQuestions({ currentName }: { currentName: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const status = useOnboarding();
  const save = useSaveRanch();
  const [result, setResult] = useState<RanchResult | null>(null);
  // The step is judged once, on arrival: saving moves it on, even when the reply is lost, and a
  // later read must not take the farmer off the form or the result.
  const [arrived, setArrived] = useState(false);
  const { control, handleSubmit } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: currentName === DEFAULT_NAME ? '' : currentName,
      cows: '',
      liters: '',
      price: '',
    },
  });

  const next = !arrived && status.isFetchedAfterMount && status.isSuccess && NEXT[status.data.step];
  // If the step can't be read, the page goes on without it.
  const waiting = !status.isFetchedAfterMount && !status.isPaused && status.failureCount === 0;
  useTrackOpen('Welcome >  Herd size', waiting || next ? null : {});
  useTrackOpen('Insights > Insight 1 loaded', result && { numbers_look_right: result.likely });

  if (!arrived && status.isFetchedAfterMount) {
    if (next) return <Navigate to={next} replace />;
    setArrived(true);
  }
  if (waiting) {
    return (
      <div className="flex justify-center p-8">
        <Spinner size={32} />
      </div>
    );
  }

  if (result) {
    return (
      <RanchToday
        result={result}
        onContinue={() => {
          track('Insights > Insight 1 finished');
          navigate(FIRST_COW_PATH, { replace: true });
        }}
        onCorrect={() => setResult(null)}
      />
    );
  }

  const submit = handleSubmit((values) =>
    save.mutate(
      {
        name: values.name,
        cows: Number(values.cows),
        liters_per_day: Number(values.liters),
        price_per_liter: Number(values.price),
      },
      {
        onSuccess: () => {
          track('Welcome >  Herd size captured', { herd_size: herdSize(Number(values.cows)) });
          setResult(
            ranchResult({
              cows: Number(values.cows),
              litersPerDay: Number(values.liters),
              pricePerLiter: Number(values.price),
            }),
          );
        },
      },
    ),
  );

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 p-4">
      <div className="flex flex-col gap-2 text-center text-primary">
        <h1 className="ramp-page-title">{t('onboarding.ranch.title')}</h1>
        <p className="type-body-md">{t('onboarding.ranch.lead')}</p>
      </div>
      <form
        noValidate
        onSubmit={(event) => void submit(event)}
        className="flex flex-col gap-4 rounded-moon-i-sm bg-neutral-1 p-4 shadow-moon-sm"
      >
        <FormField
          control={control}
          name="name"
          render={(field) => (
            <TextField
              {...field}
              label={t('onboarding.ranch.name')}
              placeholder={t('onboarding.ranch.namePlaceholder')}
              maxLength={120}
              required
            />
          )}
        />
        <FormField
          control={control}
          name="cows"
          render={(field) => (
            <NumberField
              {...field}
              // Whole cows only, but a typed "80.5" has to get an error rather than turn into 805.
              decimals={2}
              label={t('onboarding.ranch.cows')}
              placeholder={t('onboarding.ranch.example', { value: '80' })}
              unit={t('onboarding.ranch.cowsUnit')}
              required
            />
          )}
        />
        <FormField
          control={control}
          name="liters"
          render={(field) => (
            <NumberField
              {...field}
              decimals={2}
              label={t('onboarding.ranch.liters')}
              hint={t('onboarding.ranch.litersHint')}
              placeholder={t('onboarding.ranch.example', { value: '1,440' })}
              unit={t('onboarding.ranch.litersUnit')}
              required
            />
          )}
        />
        <FormField
          control={control}
          name="price"
          render={(field) => (
            <NumberField
              {...field}
              decimals={2}
              label={t('onboarding.ranch.price')}
              placeholder={t('onboarding.ranch.example', { value: '10.50' })}
              unit={t('onboarding.ranch.priceUnit')}
              required
            />
          )}
        />
        {save.isError && <Banner tone="error">{t('onboarding.ranch.saveError')}</Banner>}
        <Button type="submit" size="lg" fullWidth loading={save.isPending}>
          {t('onboarding.ranch.submit')}
        </Button>
      </form>
      <Link
        to={FIRST_COW_PATH}
        onClick={() => track('Ranch questions skipped')}
        className={cx('mx-auto p-2 text-primary underline type-label-lg', focusRing)}
      >
        {t('onboarding.skip')}
      </Link>
    </div>
  );
}
