import { useTranslation } from 'react-i18next';

import { Checkbox } from '../../../ui/Checkbox';
import { Select } from '../../../ui/Select';
import { TextField } from '../../../ui/TextField';
import type { AnimalDetail } from '../../animals/profile/api';
import { useGroupList } from '../../groups/api';
import { groupName, movableGroups } from '../../groups/labels';
import type { Changes } from './health';

/**
 * "Cambios por enfermedad / accidente" (event-flows 1.3, 1.6): Dieta and Potrero, each a box with
 * its own field, off by default. A checked box needs its value. With no potrero chosen, an illness
 * still moves a cow to Enfermas (the API does it).
 */
export function ChangesFields({
  animal,
  value,
  onChange,
}: {
  animal: AnimalDetail;
  value: Changes;
  onChange: (value: Changes) => void;
}) {
  const { t } = useTranslation();
  const groups = useGroupList();
  const options = movableGroups(groups.data ?? [], animal.kind === 'TORO')
    .filter((group) => group.id !== animal.group_id)
    .map((group) => ({ value: group.id, label: groupName(group, t) }));
  return (
    <div className="flex flex-col gap-4">
      <Checkbox
        label={t('events.health.changes.diet')}
        value={value.diet}
        onChange={(diet) => onChange({ ...value, diet })}
      />
      <TextField
        label={t('events.health.changes.dietText')}
        placeholder={t('events.health.changes.dietPlaceholder')}
        disabled={!value.diet}
        required={value.diet}
        maxLength={500}
        value={value.dietText}
        onChange={(event) => onChange({ ...value, dietText: event.target.value })}
      />
      <Checkbox
        label={t('events.health.changes.potrero')}
        value={value.potrero}
        onChange={(potrero) => onChange({ ...value, potrero })}
      />
      <Select
        label={t('events.health.changes.potreroSelect')}
        placeholder={t('events.treatment.select')}
        disabled={!value.potrero}
        required={value.potrero}
        options={options}
        value={value.groupId}
        onChange={(groupId) => onChange({ ...value, groupId })}
      />
    </div>
  );
}
