import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { track } from '../../analytics/mixpanel';
import { useActiveRanch } from '../../app/useActiveRanch';
import { NeedsSignal } from '../../offline/NeedsSignal';
import { SignalButton } from '../../offline/SignalButton';
import { Banner } from '../../ui/Banner';
import { DateField } from '../../ui/DateField';
import { iconCalendarCheck } from '../../ui/icons/glyphs';
import { Select } from '../../ui/Select';
import { TextArea } from '../../ui/TextArea';
import { TextField } from '../../ui/TextField';
import { todayIso } from '../../ui/dates';
import { useSnackbar } from '../../ui/useSnackbar';
import { useMembers } from '../config/users/api';
import { useCreateTask, type TaskCategory, type TaskFrequency } from './api';
import { AnimalPickerField, type PickedAnimal } from './AnimalPickerField';
import { TaskScreen } from './TaskScreen';
import { TASKS_PATH } from './taskList';

// The shipped create-task limits (uikit-product S3): the API allows more.
export const NAME_MAX = 60;
export const NOTES_MAX = 150;
const FREQUENCIES: TaskFrequency[] = ['ONCE', 'DAILY', 'WEEKLY', 'MONTHLY'];
const CATEGORIES: TaskCategory[] = ['OTRA', 'REPRODUCCION', 'SALUD', 'DIETA', 'CAMBIO_POTRERO'];
const NOBODY = 'none';

/** "Nueva tarea" (v4 §1.10, 3023-8355): name and date are required, the rest optional. */
export function NewTaskPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const snackbar = useSnackbar();
  const { can } = useActiveRanch();
  const create = useCreateTask();
  // The members list takes USERS_VIEW; without it there is no one to pick.
  const canAssign = can('USERS_VIEW');
  const members = useMembers({ enabled: canAssign });

  const [name, setName] = useState('');
  const [date, setDate] = useState(todayIso());
  const [frequency, setFrequency] = useState<TaskFrequency>('ONCE');
  const [category, setCategory] = useState<TaskCategory>('OTRA');
  const [animal, setAnimal] = useState<PickedAnimal | null>(null);
  const [assignee, setAssignee] = useState(NOBODY);
  const [notes, setNotes] = useState('');
  const [touched, setTouched] = useState(false);
  const [failed, setFailed] = useState(false);

  const nameError = touched && !name.trim() ? t('validation.required') : undefined;
  const dateError = touched && !date ? t('validation.required') : undefined;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!name.trim() || !date) return;
    setFailed(false);
    create.mutate(
      {
        title: name.trim(),
        due_date: date,
        frequency,
        category,
        animal_id: animal?.id ?? null,
        assignee_user_id: assignee === NOBODY ? null : assignee,
        notes: notes.trim() || null,
      },
      {
        onSuccess: () => {
          track('Action > Task creation end', { category, frequency });
          snackbar.show({ kind: 'success', message: t('tasks.form.saved') });
          navigate(TASKS_PATH);
        },
        onError: () => setFailed(true),
      },
    );
  };

  return (
    <TaskScreen title={t('tasks.form.title')}>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {failed && (
          <Banner tone="error" onClose={() => setFailed(false)}>
            {t('tasks.form.error')}
          </Banner>
        )}
        <TextField
          label={t('tasks.form.name')}
          placeholder={t('tasks.form.name')}
          value={name}
          maxLength={NAME_MAX}
          onChange={(e) => setName(e.target.value)}
          error={nameError}
          required
        />
        <DateField
          label={t('tasks.form.date')}
          value={date}
          onChange={setDate}
          error={dateError}
          required
        />
        <Select
          label={t('tasks.form.frequency')}
          value={frequency}
          onChange={(value) => setFrequency(value as TaskFrequency)}
          options={FREQUENCIES.map((value) => ({ value, label: t(`tasks.frequency.${value}`) }))}
        />
        <Select
          label={t('tasks.form.category')}
          value={category}
          onChange={(value) => setCategory(value as TaskCategory)}
          options={CATEGORIES.map((value) => ({ value, label: t(`tasks.category.${value}`) }))}
        />
        <AnimalPickerField label={t('tasks.form.animal')} value={animal} onChange={setAnimal} />
        {canAssign && (
          <Select
            label={t('tasks.form.assignee')}
            placeholder={t('tasks.form.assigneePlaceholder')}
            value={assignee}
            onChange={setAssignee}
            options={[
              { value: NOBODY, label: t('tasks.form.assigneeNone') },
              ...(members.data ?? []).map((member) => ({
                value: member.user_id,
                label: [member.first_name, member.last_name].filter(Boolean).join(' '),
              })),
            ]}
          />
        )}
        <TextArea
          label={t('tasks.form.notes')}
          placeholder={t('tasks.form.notesPlaceholder')}
          value={notes}
          maxLength={NOTES_MAX}
          hint={`${notes.length}/${NOTES_MAX}`}
          onChange={(e) => setNotes(e.target.value)}
        />
        <NeedsSignal />
        <div className="flex justify-end">
          <SignalButton
            type="submit"
            variant="danger"
            size="lg"
            leadingIcon={iconCalendarCheck}
            loading={create.isPending}
          >
            {t('tasks.form.save')}
          </SignalButton>
        </div>
      </form>
    </TaskScreen>
  );
}
