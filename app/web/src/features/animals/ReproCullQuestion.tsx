import { useTranslation } from 'react-i18next';

import { RadioGroup } from '../../ui/RadioGroup';
import type { ReproCullAnswer } from './reproCull';

const ANSWERS = ['SI', 'NO', 'NO_SE'] as const;

interface ReproCullQuestionProps {
  value: ReproCullAnswer;
  onChange: (value: ReproCullAnswer) => void;
}

/** Asked below the reasons of a cull (`asksReproCull`), in the single and the bulk Baja. */
export function ReproCullQuestion({ value, onChange }: ReproCullQuestionProps) {
  const { t } = useTranslation();
  return (
    <RadioGroup
      label={t('animals.remove.reproCull.ask')}
      options={ANSWERS.map((answer) => ({
        value: answer,
        label: t(`animals.remove.reproCull.answers.${answer}`),
      }))}
      value={value}
      onChange={(next) => onChange(next as ReproCullAnswer)}
    />
  );
}
