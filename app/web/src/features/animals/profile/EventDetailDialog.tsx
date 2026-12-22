import { useContext, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { useActiveRanch } from '../../../app/useActiveRanch';
import { NeedsSignal } from '../../../offline/NeedsSignal';
import { SignalButton } from '../../../offline/SignalButton';
import { Banner } from '../../../ui/Banner';
import { Button } from '../../../ui/Button';
import { ConfirmDialog } from '../../../ui/ConfirmDialog';
import { cx, focusRing } from '../../../ui/cx';
import { toDisplay } from '../../../ui/dates';
import { iconDiscSick, iconPencil, iconTrash } from '../../../ui/icons/glyphs';
import { Modal } from '../../../ui/Modal';
import { TextArea } from '../../../ui/TextArea';
import { useSnackbar } from '../../../ui/useSnackbar';
import { EventLauncherContext } from '../../events/launcherContext';
import { useGroupList } from '../../groups/api';
import { groupName } from '../../groups/labels';
import { ANIMALS_PATH } from '../list/AnimalListPage';
import {
  useAnimalName,
  useDeleteEvent,
  useEditEvent,
  type AnimalDetail,
  type AnimalEvent,
} from './api';
import {
  dietChangePayload,
  dietValuesOf,
  stepOneErrors,
  type DietChangeValues,
} from '../../events/diet/dietChange';
import { DietFields } from '../../events/diet/DietFields';
import { useEventText } from './eventText';
import { WITHDRAWAL_BY_KIND, type MedicalKind } from '../../events/health/health';
import { MAX_WITHDRAWAL_DAYS } from '../../events/treatment/treatment';
import {
  categoryOf,
  dietOf,
  kindTreatmentOf,
  treatmentOf,
  type KindTreatment,
  type Treatment,
} from './profileFacts';

const COMMENT_MAX = 160;

/** The expandable "Tratamiento médico" block of a medicated event (event-flows 1.9). */
function TreatmentBlock({ treatment }: { treatment: Treatment }) {
  const { t } = useTranslation();
  const days = (count: number) => t('profile.treatment.days', { count });
  const type = treatment.alsoType
    ? `${t(`profile.treatment.types.${treatment.type}`)} + ${t(`profile.treatment.types.${treatment.alsoType}`)}`
    : t(`profile.treatment.types.${treatment.type}`);
  const rows: [string, string][] = [
    [
      t('profile.treatment.tipo'),
      treatment.corticoidSubtype
        ? `${type} (${t(`profile.treatment.corticoids.${treatment.corticoidSubtype}`)})`
        : type,
    ],
    [
      t('profile.treatment.presentacion'),
      treatment.presentation ? t(`profile.treatment.presentations.${treatment.presentation}`) : '',
    ],
    [t('profile.treatment.inicio'), toDisplay(treatment.startDate)],
    [t('profile.treatment.duracion'), days(treatment.durationDays)],
    [
      t('profile.treatment.fuera'),
      treatment.withdrawalDays == null
        ? t('profile.treatment.defaultWithdrawal')
        : days(treatment.withdrawalDays),
    ],
  ];
  return <TreatmentRows rows={rows} />;
}

/** A medical treatment with no drug (event-flows 1.8): its kind, start and days out of
 * production. Days nobody stated show what the API applied: the kind's default, else the max. */
function KindTreatmentBlock({ treatment }: { treatment: KindTreatment }) {
  const { t } = useTranslation();
  const withdrawal =
    treatment.withdrawalDays ??
    WITHDRAWAL_BY_KIND[treatment.kind as MedicalKind] ??
    MAX_WITHDRAWAL_DAYS;
  return (
    <TreatmentRows
      rows={[
        [t('events.health.medical.kind'), t(`events.health.medical.kinds.${treatment.kind}`)],
        [t('profile.treatment.inicio'), toDisplay(treatment.startDate)],
        [t('profile.treatment.fuera'), t('profile.treatment.days', { count: withdrawal })],
      ]}
    />
  );
}

function TreatmentRows({ rows }: { rows: [string, string][] }) {
  const { t } = useTranslation();
  return (
    <details className="mt-3 rounded-moon-i-xs border p-3" open>
      <summary className="cursor-pointer text-primary type-label-md">
        {t('profile.treatment.title')}
      </summary>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 type-body-md">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-secondary-text type-label-md">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

interface EventDetailDialogProps {
  animal: AnimalDetail;
  /** The event shown; null keeps the dialog closed. */
  event: AnimalEvent | null;
  onClose: () => void;
}

/**
 * Event detail (mobile-core B5, event-flows 1.9). Repro, alta and baja events are locked: they
 * show no Eliminar. Without ANIMALS_DELETE, Eliminar files a request an admin approves (202).
 */
export function EventDetailDialog({ animal, event, onClose }: EventDetailDialogProps) {
  const { t } = useTranslation();
  const { can } = useActiveRanch();
  const text = useEventText();
  const { show } = useSnackbar();
  const remove = useDeleteEvent(animal.id);
  const edit = useEditEvent(animal.id);
  const [editing, setEditing] = useState(false);
  const [comments, setComments] = useState('');
  const [confirming, setConfirming] = useState(false);
  // A diet change is edited whole (date and diet), as in the FlutterFlow app; others, comment only.
  const [diet, setDiet] = useState<DietChangeValues | null>(null);
  const [dietErrorsShown, setDietErrorsShown] = useState(false);
  // A service names the bull (IA or monta): show who, linked to his profile.
  const service =
    event?.type === 'HEAT' && typeof event.payload.bull_id === 'string'
      ? { bullId: event.payload.bull_id, method: String(event.payload.method ?? '') }
      : null;
  const bull = useAnimalName(service?.bullId);
  // A calving names the calf registered from it: linked to her profile (her genealogy starts here).
  // A late calf registration row is that calf's own ALTA.
  const calfId = event?.late_calf
    ? event.animal_id
    : event?.type === 'CALVING' && typeof event.payload.calf_animal_id === 'string'
      ? event.payload.calf_animal_id
      : undefined;
  const calf = useAnimalName(calfId);
  // A potrero change names where she came from and where she went.
  const move = event?.type === 'GROUP_CHANGE' ? event.payload : null;
  const groups = useGroupList();
  const launcher = useContext(EventLauncherContext);

  useEffect(() => {
    setEditing(false);
    setConfirming(false);
    setDiet(null);
    setDietErrorsShown(false);
    setComments(event?.comments ?? '');
  }, [event]);

  if (!event) return null;
  /** No group yet is General, or for a bull no group at all (he left his bull group, say on
   * going semen-only). A potrero deleted since shows the name the API kept for it. */
  const potrero = (id: unknown, kept: unknown) => {
    const list = groups.data ?? [];
    if (typeof id !== 'string' && animal.kind === 'TORO') return t('groups.bulls.noGroup');
    const group =
      typeof id === 'string'
        ? list.find((g) => g.id === id)
        : list.find((g) => g.preset === 'GENERAL');
    if (group) return groupName(group, t);
    if (groups.isPending) return '…';
    return typeof kept === 'string'
      ? t('profile.detail.deletedPotreroNamed', { name: kept })
      : t('profile.detail.deletedPotrero');
  };
  const treatment = treatmentOf(event);
  const kindTreatment = kindTreatmentOf(event);
  const recorder = can('EVENTS_RECORD') && animal.status === 'ACTIVE';
  // Only events the API lets anyone edit: the deletable kinds (repro edits are admins' only).
  const editable = recorder && event.deletable;
  const deletable = recorder && event.deletable;
  // event-flows 1.4: tapping the illness (or accident) of a sick animal follows up its treatment.
  const followable =
    recorder &&
    launcher !== null &&
    animal.is_sick &&
    (event.type === 'ILLNESS' || event.type === 'ACCIDENT');
  const followUp = () => {
    onClose();
    void launcher?.openEvent(animal.id, 'TREATMENT_FOLLOWUP');
  };

  const startEditing = () => {
    if (event.type === 'DIET_CHANGE') setDiet(dietValuesOf(event.occurred_on, event.payload));
    setEditing(true);
  };

  const save = () => {
    if (diet && Object.keys(stepOneErrors(diet)).length > 0) {
      setDietErrorsShown(true);
      return;
    }
    const body = diet
      ? {
          occurred_on: diet.since,
          payload: dietChangePayload(diet),
          comments: comments.trim() || null,
        }
      : { comments: comments.trim() || null };
    edit.mutate(
      { eventId: event.id, body },
      {
        onSuccess: () => {
          show({
            kind: 'success',
            message: t(diet ? 'profile.detail.dietSaved' : 'profile.detail.saved'),
          });
          onClose();
        },
        onError: () =>
          show({
            kind: 'error',
            message: t(diet ? 'profile.detail.dietSaveError' : 'profile.detail.saveError'),
          }),
      },
    );
  };

  const dash = t('animals.none');
  const dietShown = dietOf(event);
  const reason = typeof event.payload.reason === 'string' ? event.payload.reason : null;
  const kg = (value: number | null) => (value == null ? dash : String(value) + 'kg');
  const money = (value: number | null) => (value == null ? dash : '$' + value.toFixed(2));

  const confirmDelete = () =>
    remove.mutate(event.id, {
      onSuccess: (outcome) => {
        show(
          outcome === 'deleted'
            ? { kind: 'deleted', message: t('profile.deleteEvent.done') }
            : { kind: 'success', message: t('profile.deleteEvent.requested') },
        );
        setConfirming(false);
        onClose();
      },
      onError: () => {
        setConfirming(false);
        show({ kind: 'error', message: t('profile.deleteEvent.error') });
      },
    });

  const rows: [string, ReactNode][] = [
    [t('profile.detail.tipoRegistro'), t(`profile.categories.${categoryOf(event)}`)],
    [t('profile.detail.fecha'), toDisplay(event.occurred_on)],
    [t('profile.detail.tipoEvento'), text(event)],
    ...(service
      ? ([
          [
            t('profile.detail.toro'),
            <Link
              key="toro"
              to={`${ANIMALS_PATH}/${service.bullId}`}
              className={cx('text-primary underline', focusRing)}
            >
              {bull
                ? [bull.control_id, bull.name].filter(Boolean).join(' · ')
                : t('profile.cards.noRecord')}
            </Link>,
          ],
          [t('profile.detail.metodo'), t(`profile.services.methods.${service.method}`)],
        ] as [string, ReactNode][])
      : []),
    ...(calfId
      ? ([
          [
            t('profile.detail.cria'),
            <Link
              key="cria"
              to={`${ANIMALS_PATH}/${calfId}`}
              className={cx('text-primary underline', focusRing)}
            >
              {calf
                ? [calf.control_id, calf.name].filter(Boolean).join(' · ')
                : t('profile.cards.noRecord')}
            </Link>,
          ],
        ] as [string, ReactNode][])
      : []),
    ...(move
      ? ([
          [t('profile.detail.dePotrero'), potrero(move.from_group_id, move.from_group_name)],
          [t('profile.detail.aPotrero'), potrero(move.to_group_id, move.to_group_name)],
        ] as [string, ReactNode][])
      : []),
    ...(dietShown
      ? ([
          ...(event.type === 'DIET_CHANGE' && reason
            ? [[t('events.diet.reason'), t('events.diet.reasons.' + reason)]]
            : []),
          [t('profile.diet.tipo'), dietShown.dietType ?? dash],
          [t('profile.diet.cantidad'), kg(dietShown.dailyKg)],
          [t('profile.diet.costo'), money(dietShown.dailyCost)],
        ] as [string, ReactNode][])
      : []),
    [t('profile.detail.realizo'), event.recorded_by_name || t('profile.detail.unknownUser')],
  ];

  return (
    <>
      <Modal
        open={!confirming}
        onOpenChange={(open) => {
          if (!open && !edit.isPending) onClose();
        }}
        title={t('profile.detail.title')}
        footer={
          editing ? (
            <SignalButton
              // A comment is the only thing to save on other events; a diet edit may clear it.
              disabled={!diet && comments.trim() === ''}
              loading={edit.isPending}
              onClick={save}
            >
              {t('profile.detail.guardar')}
            </SignalButton>
          ) : (
            <>
              {followable && (
                <Button variant="outline" leadingIcon={iconDiscSick} onClick={followUp}>
                  {t('events.health.followup.open')}
                </Button>
              )}
              {deletable && (
                <SignalButton
                  variant="danger"
                  leadingIcon={iconTrash}
                  onClick={() => setConfirming(true)}
                >
                  {t('profile.detail.eliminar')}
                </SignalButton>
              )}
              {editable && (
                <SignalButton variant="outline" leadingIcon={iconPencil} onClick={startEditing}>
                  {t('profile.detail.editar')}
                </SignalButton>
              )}
            </>
          )
        }
      >
        {diet && (
          <div className="mb-4">
            <DietFields
              part="all"
              stacked
              values={diet}
              onChange={(key, value) => setDiet({ ...diet, [key]: value })}
              errors={dietErrorsShown ? stepOneErrors(diet) : {}}
              minDate={animal.birth_date}
            />
          </div>
        )}
        <dl
          hidden={Boolean(diet)}
          className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 type-body-md"
        >
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-secondary-text type-label-md">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
          {/* What the flow recorded (its prefilled text or what the user typed there); the
              comments below are added afterwards, here. */}
          {event.description && (
            <div className="contents">
              <dt className="text-secondary-text type-label-md">
                {t('profile.detail.descripcion')}
              </dt>
              <dd className="whitespace-pre-wrap">{event.description}</dd>
            </div>
          )}
          {!editing && (
            <div className="contents">
              <dt className="text-secondary-text type-label-md">
                {t('profile.detail.comentarios')}
              </dt>
              <dd className="whitespace-pre-wrap">
                {event.comments || t('profile.detail.sinComentarios')}
              </dd>
            </div>
          )}
        </dl>
        {treatment && <TreatmentBlock treatment={treatment} />}
        {kindTreatment && <KindTreatmentBlock treatment={kindTreatment} />}
        {editing && (
          <TextArea
            label={t('profile.detail.comentarios')}
            hint={`${comments.length}/${COMMENT_MAX}`}
            placeholder={t('profile.detail.placeholder')}
            value={comments}
            maxLength={COMMENT_MAX}
            onChange={(e) => setComments(e.target.value)}
          />
        )}
        {editing && <NeedsSignal className="mt-3" />}
        {!event.deletable && (
          <Banner tone="info" className="mt-3">
            {t('profile.detail.locked')}
          </Banner>
        )}
      </Modal>
      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!open && !remove.isPending) setConfirming(false);
        }}
        title={t('profile.deleteEvent.title')}
        description={t('profile.deleteEvent.body')}
        confirmLabel={t('profile.deleteEvent.confirm')}
        onConfirm={confirmDelete}
        danger
        loading={remove.isPending}
      />
    </>
  );
}
