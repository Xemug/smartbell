"""The bitácora API: record, edit and delete an animal's events (docs/domain-model.md §1, §4).

Every write re-runs the repro fold, writes the projection onto the animal, syncs its alerts
(`alert_sync`) and records a history entry. The caller commits, so a request is one transaction.
"""

import datetime as dt
import uuid
from collections.abc import Collection, Mapping
from dataclasses import dataclass

from sqlalchemy import String, cast, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.domain.groups import (
    REFUSAL_MESSAGES,
    GroupFacts,
    SickMove,
    group_after_cure,
    membership_refusal,
)
from smartbell.domain.repro import PREGNANT_STATES, Projection, project
from smartbell.domain.withdrawal import kind_withdrawal_until, separates_milk, withdrawal_until
from smartbell.enums import (
    NON_DELETABLE_EVENT_TYPES,
    AlertStatus,
    AnimalKind,
    AnimalStatus,
    BullAvailability,
    CalvingTiming,
    DeletionRequestStatus,
    EventType,
    EventWarning,
    GroupPreset,
    GroupSelection,
    HeatOutcome,
    HistoryKey,
    LossKind,
    MedicalTreatmentKind,
    PregnancyCheckResult,
    Role,
    ServiceMethod,
    Sex,
    TaskCategory,
    TaskKind,
    TaskSource,
    TaskStatus,
    TreatmentFollowupOutcome,
)
from smartbell.models import (
    Alert,
    Animal,
    DeletedEvent,
    DeletionRequest,
    Event,
    Group,
    PlanVaccine,
    RanchSettings,
    Task,
    User,
    VaccinationPlan,
)
from smartbell.schemas.event_api import EventCreate, EventDerived, EventInput, EventUpdate
from smartbell.schemas.events import (
    AccidentPayload,
    CalvingPayload,
    EventPayload,
    GroupChangeDetails,
    GroupChangePayload,
    HeatPayload,
    IllnessPayload,
    MedicalTreatmentPayload,
    PregnancyCheckPayload,
    Treatment,
    TreatmentFollowupPayload,
    VaccinationPayload,
    validate_event_payload,
)
from smartbell.schemas.history import HistoryRefs
from smartbell.security.permissions import Permission
from smartbell.security.ranch import RanchContext
from smartbell.services import alert_sync, history
from smartbell.services.animals import (
    CALF_LINK_DAYS,
    AnimalNotFound,
    AnimalRemoved,
    FieldError,
    get_animal,
)
from smartbell.services.projection import (
    animal_facts,
    compute_projection,
    event_fact,
    repro_settings,
    reproject_animal,
)

# Recorded elsewhere, and with side effects of their own: never edited or deleted here.
OWN_FLOW_TYPES = frozenset({EventType.ALTA, EventType.REMOVAL})
# §6 Q4: repro events are never deleted, but an admin may correct one.
ADMIN_ROLES = frozenset({Role.DUENO, Role.ADMINISTRADOR})
# Only a female has these (the fold ignores them on a male).
REPRO_TYPES = frozenset(
    {EventType.HEAT, EventType.PREGNANCY_CHECK, EventType.CALVING, EventType.ABORTION}
)


class EventNotFound(Exception):
    pass


class EventLocked(Exception):
    """A 409: the event can't be edited or deleted, or none can be recorded (`bull_semen_only`).
    `code` says which."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class EventIdConflict(Exception):
    """A 409: the client id of a create names an event it can't be a replay of. `reason` is
    `deleted` (it was recorded, then deleted), `other_animal` (it belongs to another animal or
    ranch) or `other_type` (the same animal, but a different kind of event)."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


class AdminOnly(Exception):
    """A 403: only the Dueño or an Administrador may edit a repro event."""


@dataclass(frozen=True)
class Written:
    event: Event
    derived: EventDerived
    animal: Animal
    projection: Projection
    open_alerts: list[Alert]
    replayed: bool = False  # A create whose client id was already stored: nothing was written.


@dataclass(frozen=True)
class Deleted:
    animal: Animal
    projection: Projection
    open_alerts: list[Alert]


def _invalid(loc: tuple[str, ...], code: str, msg: str) -> FieldError:
    return FieldError(422, loc, code, msg)


# --- Read --------------------------------------------------------------------------------------


async def list_events(
    session: AsyncSession, ranch_id: uuid.UUID, animal_id: uuid.UUID
) -> list[Event]:
    """The bitácora, newest first."""
    await get_animal(session, ranch_id, animal_id)
    rows = await session.scalars(
        select(Event)
        .where(Event.animal_id == animal_id, Event.ranch_id == ranch_id)
        .order_by(Event.occurred_on.desc(), Event.created_at.desc(), Event.id.desc())
    )
    return list(rows)


@dataclass(frozen=True)
class LateCalfRegistration:
    """A calf from one of her earlier calvings, registered on a later day (Registrar vaquilla from
    her banner): her bitácora shows it as a derived row dated the calf's own ALTA. Nothing is
    stored for it; it is read from the calf's ALTA and the calving that names the calf."""

    alta: Event
    calved_on: dt.date


async def late_calf_registrations(
    session: AsyncSession, ranch_id: uuid.UUID, dam_id: uuid.UUID, events: Collection[Event]
) -> list[LateCalfRegistration]:
    """Each calf of hers (`dam_id`) that one of her CALVING `events` names, whose ALTA fell on
    another day than that calving: registered later than she calved."""
    calved_on: dict[uuid.UUID, dt.date] = {}
    for event in events:
        calf = event.payload.get("calf_animal_id") if event.type is EventType.CALVING else None
        if isinstance(calf, str):
            calved_on[uuid.UUID(calf)] = event.occurred_on
    if not calved_on:
        return []
    altas = await session.scalars(
        select(Event)
        .join(Animal, Animal.id == Event.animal_id)
        .where(
            Event.ranch_id == ranch_id,
            Event.type == EventType.ALTA,
            Animal.ranch_id == ranch_id,
            Animal.dam_id == dam_id,
            Animal.id.in_(calved_on),
        )
    )
    return [
        LateCalfRegistration(alta, calved_on[alta.animal_id])
        for alta in altas
        if alta.occurred_on != calved_on[alta.animal_id]
    ]


async def event_losses(
    session: AsyncSession, ranch_id: uuid.UUID, animal_id: uuid.UUID, today: dt.date
) -> Mapping[uuid.UUID, LossKind]:
    """Each ABORTION's §3.9 class as the fold reads it today (empty when she has none)."""
    animal = await get_animal(session, ranch_id, animal_id)
    has_loss = await session.scalar(
        select(Event.id)
        .where(Event.animal_id == animal_id, Event.type == EventType.ABORTION)
        .limit(1)
    )
    if has_loss is None:
        return {}
    settings = await session.get_one(RanchSettings, ranch_id)
    return (await compute_projection(session, animal, settings, today)).losses


@dataclass(frozen=True)
class BullService:
    """One cow this bull served: a HEAT event recorded as INSEMINATED with him."""

    event_id: uuid.UUID
    occurred_on: dt.date
    method: ServiceMethod
    cow_id: uuid.UUID
    cow_control_id: str


async def list_bull_services(
    session: AsyncSession, ranch_id: uuid.UUID, bull_id: uuid.UUID
) -> list[BullService]:
    """Every service this bull gave, newest first. The services live on the cows' bitácoras (the
    bull is named in the heat's payload), so a bull's own bitácora never shows them."""
    await get_animal(session, ranch_id, bull_id)
    rows = await session.execute(
        select(Event.id, Event.occurred_on, Event.payload, Animal.id, Animal.control_id)
        .join(Animal, Animal.id == Event.animal_id)
        .where(
            Event.ranch_id == ranch_id,
            Event.type == EventType.HEAT,
            Event.payload["bull_id"].as_string() == str(bull_id),
        )
        .order_by(Event.occurred_on.desc(), Event.created_at.desc(), Event.id.desc())
    )
    return [
        BullService(event_id, on, ServiceMethod(payload["method"]), cow_id, control_id)
        for event_id, on, payload, cow_id, control_id in rows
    ]


async def recorder_names(
    session: AsyncSession, user_ids: Collection[uuid.UUID]
) -> dict[uuid.UUID, str]:
    """The display name of each user who recorded one of these events."""
    if not user_ids:
        return {}
    rows = await session.execute(
        select(User.id, User.first_name, User.last_name).where(User.id.in_(user_ids))
    )
    names = {
        user_id: " ".join(p for p in (first, last) if p and p.strip())
        for user_id, first, last in rows
    }
    return {user_id: name for user_id, name in names.items() if name}


async def _get_event(
    session: AsyncSession, ranch_id: uuid.UUID, animal_id: uuid.UUID, event_id: uuid.UUID
) -> Event:
    event = await session.scalar(
        select(Event).where(
            Event.id == event_id, Event.animal_id == animal_id, Event.ranch_id == ranch_id
        )
    )
    if event is None:
        raise EventNotFound
    return event


# --- Checks ------------------------------------------------------------------------------------


def _check_date(on: dt.date, animal: Animal, today: dt.date) -> None:
    if on > today:
        raise _invalid(("occurred_on",), "date_in_future", "La fecha no puede ser futura")
    if on < animal.birth_date:
        raise _invalid(
            ("occurred_on",), "before_birth", "La fecha no puede ser anterior al nacimiento"
        )


def _check_female(animal: Animal, event_type: EventType) -> None:
    if event_type in REPRO_TYPES and animal.sex is not Sex.HEMBRA:
        raise _invalid(("payload", "type"), "not_female", "Este registro es solo para hembras")


async def _check_animal_ref(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    animal_id: uuid.UUID,
    loc: tuple[str, ...],
    sex: Sex | None = None,
) -> None:
    found = await session.scalar(
        select(Animal.sex).where(Animal.id == animal_id, Animal.ranch_id == ranch_id)
    )
    if found is None:
        raise _invalid(loc, "animal_not_found", "No encontramos ese animal")
    if sex is not None and found is not sex:
        raise _invalid(loc, "bull_not_male", "El toro debe ser macho")


async def _check_bull_on_ranch(session: AsyncSession, bull_id: uuid.UUID) -> None:
    """A natural service (MONTA) needs the bull itself: a semen-only bull can only serve by IA."""
    availability = await session.scalar(
        select(Animal.bull_availability).where(Animal.id == bull_id)
    )
    if availability is BullAvailability.SEMEN:
        raise _invalid(
            ("payload", "bull_id"),
            "bull_semen_only",
            "Este toro es solo semen: regístralo como inseminación (IA)",
        )


async def _check_group(
    session: AsyncSession, ranch_id: uuid.UUID, group_id: uuid.UUID | None, animal: Animal
) -> Group:
    if group_id is None:  # Leaving every group is the server's to record, never an input.
        raise _invalid(("payload", "to_group_id"), "required", "Elige un potrero")
    group = await session.scalar(
        select(Group).where(Group.id == group_id, Group.ranch_id == ranch_id)
    )
    if group is None:
        raise _invalid(("payload", "to_group_id"), "group_not_found", "El potrero no existe")
    if group.selection is GroupSelection.AUTO:  # Its rule picks its cows (groups card).
        raise _invalid(
            ("payload", "to_group_id"), "group_is_auto", "Ese potrero elige sus vacas solo"
        )
    refusal = membership_refusal(group.type, animal.kind, animal.bull_availability)
    if refusal is not None:
        raise _invalid(("payload", "to_group_id"), refusal, REFUSAL_MESSAGES[refusal])
    return group


async def _check_refs(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    animal: Animal,
    payload: EventInput,
    old: EventPayload | None = None,
) -> None:
    """Every id in the payload must name something of the active ranch. `old` is the payload an
    edit replaces: a MONTA service it already recorded with this bull stays editable after the bull
    became semen-only (sold, its semen kept)."""
    match payload:
        case HeatPayload(bull_id=uuid.UUID() as bull, method=method):
            await _check_animal_ref(session, ranch_id, bull, ("payload", "bull_id"), Sex.MACHO)
            kept = isinstance(old, HeatPayload) and (old.bull_id, old.method) == (bull, method)
            if method is ServiceMethod.MONTA and not kept:
                await _check_bull_on_ranch(session, bull)
        case CalvingPayload(calf_animal_id=uuid.UUID() as calf):
            if calf == animal.id:
                raise _invalid(("payload", "calf_animal_id"), "calf_is_dam", "Elige la cría")
            await _check_animal_ref(session, ranch_id, calf, ("payload", "calf_animal_id"))
        case VaccinationPayload(vaccine_id=vaccine):
            found = await session.scalar(
                select(PlanVaccine.id)
                .join(VaccinationPlan, VaccinationPlan.id == PlanVaccine.plan_id)
                .where(PlanVaccine.id == vaccine, VaccinationPlan.ranch_id == ranch_id)
            )
            if found is None:
                raise _invalid(
                    ("payload", "vaccine_id"), "vaccine_not_found", "La vacuna no existe"
                )
        case _:
            pass


# --- Derived fields ----------------------------------------------------------------------------


async def _prior_projection(
    session: AsyncSession,
    animal: Animal,
    settings: RanchSettings,
    on: dt.date,
    exclude: uuid.UUID | None,
) -> Projection:
    """The animal as of `on`, without the event being written."""
    query = select(Event).where(Event.animal_id == animal.id)
    if exclude is not None:
        query = query.where(Event.id != exclude)
    events = await session.scalars(query)
    return project(animal_facts(animal), map(event_fact, events), repro_settings(settings), on)


def _calving_timing(prior: Projection, on: dt.date) -> CalvingTiming | None:
    window = prior.calving
    if window is None:
        return None
    if on < window.start:
        return CalvingTiming.ANTICIPADO
    return CalvingTiming.RETRASADO if on > window.end else CalvingTiming.ESPERADO


def _treatment(payload: EventPayload) -> Treatment | None:
    match payload:
        case IllnessPayload() | AccidentPayload() | MedicalTreatmentPayload():
            return payload.treatment
        case HeatPayload():
            return payload.treatment
        case TreatmentFollowupPayload():
            return payload.new_treatment
        case _:
            return None


TREATING_TYPES = (EventType.ILLNESS, EventType.ACCIDENT, EventType.MEDICAL_TREATMENT)


async def _withdrawal(
    session: AsyncSession,
    animal: Animal,
    payload: EventInput | EventPayload,
    on: dt.date,
    exclude: uuid.UUID | None,
) -> dt.date | None:
    """The event's own withdrawal end. A follow-up's new treatment is judged as what it follows
    (§3.14), as the fold does: the latest illness, accident or medical treatment before it."""
    if isinstance(payload, MedicalTreatmentPayload) and payload.treatment is None:
        return kind_withdrawal_until(payload)
    treatment = _treatment(payload)
    if treatment is None:
        return None
    event_type: EventType = payload.type
    kind = payload.kind if isinstance(payload, MedicalTreatmentPayload) else None
    if isinstance(payload, TreatmentFollowupPayload):
        event_type, kind = EventType.ILLNESS, None  # The fold's default, with nothing before.
        query = (
            select(Event)
            .where(
                Event.animal_id == animal.id,
                Event.type.in_(TREATING_TYPES),
                Event.occurred_on <= on,
            )
            .order_by(Event.occurred_on.desc(), Event.created_at.desc(), Event.id.desc())
        )
        if exclude is not None:
            query = query.where(Event.id != exclude)
        for row in await session.scalars(query):
            try:
                parsed = validate_event_payload(row.type, row.payload)
            except ValueError:
                continue  # The fold skips it too.
            if isinstance(parsed, MedicalTreatmentPayload) and parsed.treatment is None:
                continue  # No drug to follow up: the fold skips it too.
            event_type = row.type
            if isinstance(parsed, MedicalTreatmentPayload):
                kind = parsed.kind
            break
    if not separates_milk(event_type, treatment, kind):
        return None
    return withdrawal_until(treatment, kind)


async def _derive(
    session: AsyncSession,
    animal: Animal,
    settings: RanchSettings,
    payload: EventInput | EventPayload,
    on: dt.date,
    exclude: uuid.UUID | None,
) -> EventDerived:
    """Fills CALVING timing on `payload` and works out the rest for the response. An
    ABORTION's loss class comes from the projection once it is written (`_written`)."""
    derived = EventDerived(
        withdrawal_until=await _withdrawal(session, animal, payload, on, exclude)
    )
    if isinstance(payload, CalvingPayload):
        prior = await _prior_projection(session, animal, settings, on, exclude)
        payload.timing = _calving_timing(prior, on) or payload.timing or CalvingTiming.ESPERADO
        derived.calving_timing = payload.timing
    if isinstance(payload, MedicalTreatmentPayload):
        warned = False
        if payload.kind is MedicalTreatmentKind.SINCRONIZACION_CELO:
            prior = await _prior_projection(session, animal, settings, on, exclude)
            warned = prior.repro_state in PREGNANT_STATES
        if warned:
            derived.warnings.append(EventWarning.HEAT_SYNC_PREGNANT)
            payload.pregnancy_warning_acknowledged = bool(payload.pregnancy_warning_acknowledged)
        else:
            payload.pregnancy_warning_acknowledged = None
    return derived


# --- Groups ------------------------------------------------------------------------------------


def _group_change(payload: EventPayload | EventInput) -> GroupChangeDetails | None:
    if isinstance(payload, GroupChangePayload):
        return payload
    if isinstance(payload, IllnessPayload | AccidentPayload | TreatmentFollowupPayload):
        return payload.group_change
    return None


async def _sick_move(session: AsyncSession, animal: Animal, on: dt.date) -> SickMove | None:
    """The latest move an illness or accident on or before `on` recorded. Episodes that moved
    nobody (a second illness while she is already in Enfermas, an accident with no potrero) are
    passed over, so they don't hide the one that sent her there. None when none moved her."""
    rows = await session.scalars(
        select(Event)
        .where(
            Event.animal_id == animal.id,
            Event.type.in_((EventType.ILLNESS, EventType.ACCIDENT)),
            Event.occurred_on <= on,
        )
        .order_by(Event.occurred_on.desc(), Event.created_at.desc(), Event.id.desc())
    )
    for row in rows:
        try:
            change = _group_change(validate_event_payload(row.type, row.payload))
        except ValueError:
            continue
        if change is not None:
            return SickMove(change.from_group_id, change.to_group_id)
    return None


async def _cure_move(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    animal: Animal,
    payload: TreatmentFollowupPayload,
    on: dt.date,
) -> None:
    """A cure sends her back to where her illness moved her from (domain-model §5), as the
    domain rule decides. Records the move on the follow-up so deleting it undoes it."""
    payload.group_change = None  # Only the server writes it.
    if payload.outcome is not TreatmentFollowupOutcome.SUCCESS:
        return
    sick_move = await _sick_move(session, animal, on)
    back = None
    if sick_move is not None and sick_move.from_group_id is not None:
        group = await session.get(Group, sick_move.from_group_id)
        if group is not None and group.ranch_id == ranch_id:
            back = GroupFacts(group.type, group.selection)
    moves, to = group_after_cure(
        animal.group_id, sick_move, back, animal.kind, animal.bull_availability
    )
    if moves:
        payload.group_change = GroupChangeDetails(from_group_id=animal.group_id, to_group_id=to)
        animal.group_id = to


async def _apply_group_change(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    animal: Animal,
    payload: EventInput | EventPayload,
    *,
    auto: bool = True,
    on: dt.date | None = None,
) -> None:
    """Moves the animal. An ILLNESS with no move sends her to ENFERMAS, if the ranch has it; a
    cure (`on` given) sends her back."""
    if isinstance(payload, TreatmentFollowupPayload):
        if auto and on is not None:
            await _cure_move(session, ranch_id, animal, payload, on)
        else:
            payload.group_change = None
        return
    change = _group_change(payload)
    # A sick bull stays with the bulls: ENFERMAS is a cow potrero.
    sick_cow = animal.kind is not AnimalKind.TORO
    if change is None and auto and sick_cow and isinstance(payload, IllnessPayload):
        sick = await session.scalar(
            select(Group.id).where(
                Group.ranch_id == ranch_id,
                Group.preset == GroupPreset.ENFERMAS,
                Group.selection == GroupSelection.MANUAL,
            )
        )
        if sick is not None and sick != animal.group_id:
            payload.group_change = GroupChangeDetails(
                from_group_id=animal.group_id, to_group_id=sick
            )
            animal.group_id = sick
        return
    if change is None:
        return
    await _check_group(session, ranch_id, change.to_group_id, animal)
    if change.to_group_id == animal.group_id:
        raise _invalid(("payload", "to_group_id"), "same_group", "La vaca ya está en ese potrero")
    change.from_group_id = animal.group_id
    change.from_group_name = change.to_group_name = None  # Both potreros exist: no names kept.
    animal.group_id = change.to_group_id


async def _move_again(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    animal: Animal,
    old: EventPayload | None,
    new: EventInput | EventPayload,
    on: dt.date,
) -> None:
    """An edit corrects the recorded move; the animal moves only if she is still where the old
    move put her. A health payload sent without a move keeps the stored one (undoing a move is a
    GROUP_CHANGE of its own). No automatic move to ENFERMAS here."""
    if isinstance(new, TreatmentFollowupPayload):
        # The cure's move stays while it is still a cure; turned into a change of treatment, the
        # move is undone. No new move on an edit.
        was_cure = (
            isinstance(old, TreatmentFollowupPayload)
            and old.outcome is TreatmentFollowupOutcome.SUCCESS
        )
        if was_cure and new.outcome is TreatmentFollowupOutcome.SUCCESS:
            new.group_change = _group_change(old) if old is not None else None
            return
        new.group_change = None
        if old is not None:
            await _revert_group_change(session, animal, old)
        # Now a cure: it sends her back, as recording it would have.
        await _cure_move(session, ranch_id, animal, new, on)
        return
    before, after = (_group_change(old) if old else None), _group_change(new)
    if before is not None and after is None and isinstance(new, IllnessPayload | AccidentPayload):
        new.group_change = before
        return
    if before is not None and after is not None:
        after.from_group_id = before.from_group_id
        after.from_group_name = before.from_group_name
        after.to_group_name = (
            before.to_group_name if before.to_group_id == after.to_group_id else None
        )
        if before.to_group_id == after.to_group_id:
            return
        if animal.group_id != before.to_group_id:  # Moved on since: only the record changes.
            await _check_group(session, ranch_id, after.to_group_id, animal)
            if after.to_group_id == after.from_group_id:
                raise _invalid(
                    ("payload", "to_group_id"), "same_group", "La vaca ya está en ese potrero"
                )
            return
    if old is not None:
        await _revert_group_change(session, animal, old)
    if after is not None:
        await _apply_group_change(session, ranch_id, animal, new, auto=False)


async def move_to_group(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    user_id: uuid.UUID | None,
    animal: Animal,
    to_group_id: uuid.UUID | None,
    today: dt.date,
) -> bool:
    """The groups card's moves: one GROUP_CHANGE on the animal's bitácora, no history entry
    (the caller writes one for the whole batch). The caller holds the animal's row lock and has
    checked the group is the ranch's. A move changes no projection or alert, so none re-runs.
    `to_group_id` None takes a bull out of his bull group. Returns False when she is already
    there."""
    if animal.group_id == to_group_id:
        return False
    if animal.bull_availability is BullAvailability.SEMEN:  # Frozen records: no new event.
        animal.group_id = to_group_id
        return True
    payload = GroupChangePayload(from_group_id=animal.group_id, to_group_id=to_group_id)
    session.add(
        Event(
            id=uuid.uuid4(),
            ranch_id=ranch_id,
            animal_id=animal.id,
            type=EventType.GROUP_CHANGE,
            occurred_on=today,
            recorded_by=user_id,
            payload=payload.model_dump(mode="json", exclude_none=True),
        )
    )
    animal.group_id = to_group_id
    return True


async def _revert_group_change(
    session: AsyncSession, animal: Animal, payload: EventPayload
) -> None:
    """Undoes a move, unless the animal has been moved again since. A group deleted since sent
    its animals on (to General by default), so she goes to General: no group."""
    change = _group_change(payload)
    if change is not None and animal.group_id == change.to_group_id:
        back = change.from_group_id
        group = await session.get(Group, back) if back is not None else None
        # Gone since, or no longer his kind of group (a bull gone semen-only): no group.
        if group is None or membership_refusal(group.type, animal.kind, animal.bull_availability):
            back = None
        animal.group_id = back


# --- History -----------------------------------------------------------------------------------


def _history_key(payload: EventPayload) -> HistoryKey:
    match payload:
        case HeatPayload(outcome=HeatOutcome.NOT_OBSERVED):
            return HistoryKey.HEAT_NOT_OBSERVED
        case HeatPayload():
            return HistoryKey.HEAT_IDENTIFIED
        case PregnancyCheckPayload(result=PregnancyCheckResult.NEGATIVE):
            return HistoryKey.PREGNANCY_NEGATIVE
        case PregnancyCheckPayload():
            return HistoryKey.PREGNANCY_DIAGNOSED
        case TreatmentFollowupPayload(outcome=TreatmentFollowupOutcome.SUCCESS):
            return HistoryKey.ANIMALS_CURED
        case TreatmentFollowupPayload():
            return HistoryKey.TREATMENT_CHANGED
        case _:
            return {
                EventType.CALVING: HistoryKey.CALVED,
                EventType.ABORTION: HistoryKey.ABORTED,
                EventType.ILLNESS: HistoryKey.ANIMALS_ILL,
                EventType.ACCIDENT: HistoryKey.ANIMALS_INJURED,
                EventType.MEDICAL_TREATMENT: HistoryKey.TREATMENT_APPLIED,
                EventType.DIET_CHANGE: HistoryKey.DIET_CHANGED,
                EventType.VACCINATION: HistoryKey.VACCINATED,
                EventType.WEIGHT: HistoryKey.WEIGHED,
            }[payload.type]


async def _record_history(
    session: AsyncSession, ctx: RanchContext, animal: Animal, payload: EventPayload
) -> None:
    refs = HistoryRefs(animal_ids=[animal.id])
    if isinstance(payload, GroupChangePayload):
        if payload.to_group_id is not None:  # Recorded moves always name one (_check_group).
            to = await session.get_one(Group, payload.to_group_id)
            refs = HistoryRefs(animal_ids=[animal.id], group_id=to.id, to_group=to.name)
        bull = animal.kind is AnimalKind.TORO
        key = HistoryKey.GROUP_BULLS_SENT if bull else HistoryKey.GROUP_ANIMALS_SENT
    else:
        key = _history_key(payload)
    await history.record(session, ctx.ranch_id, ctx.user.id, key, refs)


# --- Writes ------------------------------------------------------------------------------------


async def _writable_animal(
    session: AsyncSession, ranch_id: uuid.UUID, animal_id: uuid.UUID
) -> Animal:
    """The animal, locked until the commit: two writes to one animal run one after the other, so
    neither inserts an alert or a deletion request the other just did."""
    animal = await session.scalar(
        select(Animal)
        .where(Animal.id == animal_id, Animal.ranch_id == ranch_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if animal is None:
        raise AnimalNotFound
    if animal.status is AnimalStatus.REMOVED:
        raise AnimalRemoved
    return animal


writable_animal = _writable_animal  # For the deletion requests, which delete through this module.


async def _after_write(
    session: AsyncSession,
    animal: Animal,
    settings: RanchSettings,
    today: dt.date,
    event: Event | None,
    payload: EventPayload | None = None,
    reopen: Collection[uuid.UUID] = (),
) -> tuple[Projection, list[Alert]]:
    projection = await reproject_animal(session, animal, settings, today)
    not_observed = isinstance(payload, HeatPayload) and payload.outcome is HeatOutcome.NOT_OBSERVED
    alerts = await alert_sync.sync_animal(
        session,
        animal,
        projection,
        today,
        event_id=event.id if event else None,
        event_type=event.type if event else None,
        negative=not_observed,
        reopen=reopen,
    )
    return projection, alerts


async def _unlinked_calf(session: AsyncSession, dam: Animal, on: dt.date) -> uuid.UUID | None:
    """A calf already registered with this dam, born within CALF_LINK_DAYS of `on` and named by
    none of her calvings. The calving flow saves the calf first: if the calving save then failed
    and was given up on, recording the calving again answers it instead of leaving a reminder."""
    named = {
        str(event.payload.get("calf_animal_id"))
        for event in await session.scalars(
            select(Event).where(Event.animal_id == dam.id, Event.type == EventType.CALVING)
        )
    }
    span = dt.timedelta(days=CALF_LINK_DAYS)
    calves = await session.scalars(
        select(Animal)
        .where(
            Animal.dam_id == dam.id,
            Animal.ranch_id == dam.ranch_id,
            Animal.birth_date.between(on - span, on + span),
        )
        .order_by(Animal.created_at.desc(), Animal.id.desc())
    )
    return next((calf.id for calf in calves if str(calf.id) not in named), None)


async def _replay(
    session: AsyncSession,
    ctx: RanchContext,
    animal_id: uuid.UUID,
    body: EventCreate,
    today: dt.date,
) -> Written | None:
    """The stored event when `body` is a replay of a create (its client id is already taken),
    as the create answered it, with the animal and alerts as they are now. None for a new id.

    Only the type is compared: the date, payload and notes may have been edited since, and the
    server fills some payload fields itself (CALVING timing, a found calf, a move's from-group).
    """
    if body.id is None:
        return None
    event = await session.get(Event, body.id, populate_existing=True)
    if event is None:
        gone = await session.get(DeletedEvent, body.id)
        if gone is None:
            return None
        same = gone.ranch_id == ctx.ranch_id and gone.animal_id == animal_id
        raise EventIdConflict("deleted" if same else "other_animal")
    if event.ranch_id != ctx.ranch_id or event.animal_id != animal_id:
        raise EventIdConflict("other_animal")
    if event.type is not body.payload.type:
        raise EventIdConflict("other_type")
    animal = await get_animal(session, ctx.ranch_id, animal_id)
    settings = await session.get_one(RanchSettings, ctx.ranch_id)
    projection = await compute_projection(session, animal, settings, today)
    derived = EventDerived()
    try:
        stored: EventPayload | None = validate_event_payload(event.type, event.payload)
    except ValueError:
        stored = None
    if stored is not None:
        derived.withdrawal_until = await _withdrawal(
            session, animal, stored, event.occurred_on, event.id
        )
        if isinstance(stored, CalvingPayload):
            derived.calving_timing = stored.timing
        # The create kept the flag only when it warned (`_derive`), so a replay warns the same.
        if (
            isinstance(stored, MedicalTreatmentPayload)
            and stored.pregnancy_warning_acknowledged is not None
        ):
            derived.warnings.append(EventWarning.HEAT_SYNC_PREGNANT)
    derived.loss = projection.losses.get(event.id)
    alerts = await session.scalars(
        select(Alert).where(Alert.animal_id == animal.id, Alert.status == AlertStatus.PENDING)
    )
    open_alerts = sorted(alerts, key=lambda row: (row.window_start, row.kind))
    return Written(event, derived, animal, projection, open_alerts, replayed=True)


async def _rederive_later_calvings(
    session: AsyncSession,
    animal: Animal,
    settings: RanchSettings,
    after: dt.date,
    exclude: uuid.UUID | None = None,
) -> None:
    """A write dated `after` changes what any later CALVING's timing should be: an event that
    arrives late (an offline queue draining), or one edited or deleted. Re-derive each as an edit
    of its date would, so the timing depends on the events, not on the order they were written.
    The caller has flushed the write."""
    query = select(Event).where(
        Event.animal_id == animal.id,
        Event.type == EventType.CALVING,
        Event.occurred_on > after,
    )
    if exclude is not None:
        query = query.where(Event.id != exclude)
    later = await session.scalars(query)
    for calving in later:
        try:
            payload = validate_event_payload(calving.type, calving.payload)
        except ValueError:
            continue  # Stored under an older schema: left as it is.
        if not isinstance(payload, CalvingPayload):
            continue
        prior = await _prior_projection(session, animal, settings, calving.occurred_on, calving.id)
        timing = _calving_timing(prior, calving.occurred_on) or payload.timing
        if timing is not payload.timing:
            payload.timing = timing
            calving.payload = payload.model_dump(mode="json", exclude_none=True)


async def record_event(
    session: AsyncSession,
    ctx: RanchContext,
    animal_id: uuid.UUID,
    body: EventCreate,
    today: dt.date,
) -> Written:
    """Records the event. With a client id already stored for this animal, answers the stored
    event instead (`replayed`), even if the animal can't take new events any more."""
    if (replay := await _replay(session, ctx, animal_id, body, today)) is not None:
        return replay
    animal = await _writable_animal(session, ctx.ranch_id, animal_id)
    # Again under the animal's lock: a replay racing the first send on the same animal waited for
    # it here, and now sees what it stored.
    if (replay := await _replay(session, ctx, animal_id, body, today)) is not None:
        return replay
    # A bull kept only as semen has his records frozen: nothing new is logged on him. His past
    # records stay, he can still sire by IA (that event is the cow's), and switching him back to
    # En rancho or Ambos thaws them.
    if animal.bull_availability is BullAvailability.SEMEN:
        raise EventLocked("bull_semen_only")
    settings = await session.get_one(RanchSettings, ctx.ranch_id)
    payload = body.payload
    _check_female(animal, payload.type)
    _check_date(body.occurred_on, animal, today)
    await _check_refs(session, ctx.ranch_id, animal, payload)
    if isinstance(payload, CalvingPayload) and not payload.calf_registered:
        calf = await _unlinked_calf(session, animal, body.occurred_on)
        if calf is not None:
            payload.calf_registered, payload.calf_animal_id = True, calf
    derived = await _derive(session, animal, settings, payload, body.occurred_on, None)
    try:
        # A savepoint: if the client id was taken meanwhile (the same id sent for another animal
        # at the same moment), the group move rolls back with the insert.
        async with session.begin_nested():
            await _apply_group_change(session, ctx.ranch_id, animal, payload, on=body.occurred_on)
            stored = validate_event_payload(payload.type, payload.model_dump(mode="json"))
            event = Event(
                id=body.id or uuid.uuid4(),
                ranch_id=ctx.ranch_id,
                animal_id=animal.id,
                type=payload.type,
                occurred_on=body.occurred_on,
                recorded_by=ctx.user.id,
                description=body.description,
                comments=body.comments,
                payload=stored.model_dump(mode="json", exclude_none=True),
            )
            session.add(event)
            await session.flush()
    except IntegrityError:
        if body.id is None:
            raise
        if (replay := await _replay(session, ctx, animal_id, body, today)) is not None:
            return replay
        raise
    await session.refresh(event)
    await _rederive_later_calvings(session, animal, settings, event.occurred_on, event.id)
    projection, alerts = await _after_write(session, animal, settings, today, event, stored)
    await _record_history(session, ctx, animal, stored)
    derived.loss = projection.losses.get(event.id)
    return Written(event, derived, animal, projection, alerts)


async def edit_event(
    session: AsyncSession,
    ctx: RanchContext,
    animal_id: uuid.UUID,
    event_id: uuid.UUID,
    body: EventUpdate,
    today: dt.date,
) -> Written:
    animal = await _writable_animal(session, ctx.ranch_id, animal_id)
    event = await _get_event(session, ctx.ranch_id, animal_id, event_id)
    if event.type in OWN_FLOW_TYPES:
        raise EventLocked("event_not_editable")
    if event.type in NON_DELETABLE_EVENT_TYPES and ctx.role not in ADMIN_ROLES:
        raise AdminOnly
    settings = await session.get_one(RanchSettings, ctx.ranch_id)
    changes = body.model_dump(exclude_unset=True)
    on = body.occurred_on if body.occurred_on is not None else event.occurred_on
    if "occurred_on" in changes:
        if body.occurred_on is None:
            raise _invalid(("occurred_on",), "required", "La fecha es obligatoria")
        _check_date(on, animal, today)
    try:
        old: EventPayload | None = validate_event_payload(event.type, event.payload)
    except ValueError:
        old = None  # Stored under an older schema: only a full payload can replace it.
    stored = old
    derived = EventDerived()
    # A payload is re-derived when sent, or when the date moves (CALVING timing depends on it).
    if body.payload is not None or "occurred_on" in changes:
        if body.payload is not None:
            payload: EventInput | EventPayload = body.payload
            if payload.type is not event.type:
                raise _invalid(("payload", "type"), "type_changed", "No se puede cambiar el tipo")
            await _check_refs(session, ctx.ranch_id, animal, body.payload, old)
            # An edit form that doesn't know the heat-sync warning doesn't undo a confirmation.
            if (
                isinstance(payload, MedicalTreatmentPayload)
                and isinstance(old, MedicalTreatmentPayload)
                and payload.pregnancy_warning_acknowledged is None
            ):
                payload.pregnancy_warning_acknowledged = old.pregnancy_warning_acknowledged
        elif old is not None:
            payload = old
        else:
            raise _invalid(("payload",), "required", "Envía el registro completo")
        derived = await _derive(session, animal, settings, payload, on, event.id)
        await _move_again(session, ctx.ranch_id, animal, old, payload, on)
        stored = validate_event_payload(payload.type, payload.model_dump(mode="json"))
        event.payload = stored.model_dump(mode="json", exclude_none=True)
    elif old is not None:
        until = await _withdrawal(session, animal, old, event.occurred_on, event.id)
        derived = EventDerived(withdrawal_until=until)
    was_on = event.occurred_on
    if "occurred_on" in changes:
        event.occurred_on = on
    if "description" in changes:
        event.description = body.description
    if "comments" in changes:
        event.comments = body.comments
    reopen = await alert_sync.linked_to(session, event.id)
    await session.flush()
    if body.payload is not None or "occurred_on" in changes:
        await _rederive_later_calvings(session, animal, settings, min(was_on, on), event.id)
    projection, alerts = await _after_write(session, animal, settings, today, event, stored, reopen)
    await history.record(
        session,
        ctx.ranch_id,
        ctx.user.id,
        HistoryKey.ANIMALS_EDITED,
        HistoryRefs(animal_ids=[animal.id]),
    )
    derived.loss = projection.losses.get(event.id)
    return Written(event, derived, animal, projection, alerts)


async def delete_event(
    session: AsyncSession,
    ctx: RanchContext,
    animal_id: uuid.UUID,
    event_id: uuid.UUID,
    today: dt.date,
) -> Deleted | DeletionRequest:
    """Deletes the event, or, for a member without ANIMALS_DELETE, asks an admin to (§1)."""
    animal = await _writable_animal(session, ctx.ranch_id, animal_id)
    event = await _get_event(session, ctx.ranch_id, animal_id, event_id)
    if event.type in NON_DELETABLE_EVENT_TYPES or event.type in OWN_FLOW_TYPES:
        raise EventLocked("event_not_deletable")
    if Permission.ANIMALS_DELETE not in ctx.permissions:
        return await _request_deletion(session, ctx, animal, event, today)
    return await delete_locked_event(session, ctx, animal, event, today)


# What a deletion review task says: the approver opens the request from it.
DELETION_REVIEW_TITLE = "Revisar solicitud para eliminar un registro de {animal}"
# Why a review task closed, kept in `completion_rule`.
RULE_DELETION_APPROVED = "deletion_approved"
RULE_DELETION_REJECTED = "deletion_rejected"


async def _request_deletion(
    session: AsyncSession, ctx: RanchContext, animal: Animal, event: Event, today: dt.date
) -> DeletionRequest:
    """The pending request for this event, filed now (with its review task) if there is none.
    The caller holds the animal's lock, so two requests can't both file one."""
    pending = await session.scalar(
        select(DeletionRequest).where(
            DeletionRequest.event_id == event.id,
            DeletionRequest.status == DeletionRequestStatus.PENDING,
        )
    )
    if pending is not None:
        return pending
    request = DeletionRequest(ranch_id=ctx.ranch_id, event_id=event.id, requested_by=ctx.user.id)
    session.add(request)
    session.add(
        Task(
            ranch_id=ctx.ranch_id,
            source=TaskSource.SYSTEM,
            kind=TaskKind.DELETION_REVIEW,
            category=TaskCategory.OTRA,
            title=DELETION_REVIEW_TITLE.format(animal=alert_sync.animal_label(animal)),
            due_date=today,
            animal_id=animal.id,
            linked_event_id=event.id,
            status=TaskStatus.OPEN,
        )
    )
    await session.flush()
    await session.refresh(request)
    return request


async def close_deletion_request(
    session: AsyncSession,
    request: DeletionRequest,
    outcome: DeletionRequestStatus,
    reviewer_id: uuid.UUID,
) -> None:
    """Marks a pending request APPROVED or REJECTED by `reviewer_id`, and closes its review task.
    Run before the event is deleted: the task finds the request's event by `linked_event_id`."""
    now = dt.datetime.now(dt.UTC)
    request.status = outcome
    request.reviewed_by = reviewer_id
    request.reviewed_at = now
    if request.event_id is None:
        return
    rule = (
        RULE_DELETION_APPROVED
        if outcome is DeletionRequestStatus.APPROVED
        else RULE_DELETION_REJECTED
    )
    review_tasks = await session.scalars(
        select(Task).where(
            Task.ranch_id == request.ranch_id,
            Task.kind == TaskKind.DELETION_REVIEW,
            Task.linked_event_id == request.event_id,
            Task.status == TaskStatus.OPEN,
        )
    )
    for task in review_tasks:
        task.status = TaskStatus.DONE
        task.completed_by = reviewer_id
        task.completed_at = now
        task.completion_rule = rule


async def delete_locked_event(
    session: AsyncSession, ctx: RanchContext, animal: Animal, event: Event, today: dt.date
) -> Deleted:
    """Deletes an event of `animal`, whose row the caller has locked (`_writable_animal`), and
    re-projects her. A pending deletion request for it is approved by this deletion."""
    pending = await session.scalar(
        select(DeletionRequest).where(
            DeletionRequest.event_id == event.id,
            DeletionRequest.status == DeletionRequestStatus.PENDING,
        )
    )
    if pending is not None:
        await close_deletion_request(session, pending, DeletionRequestStatus.APPROVED, ctx.user.id)
    # The decisions on it stay, pointing at nothing (the FK's SET NULL, done here as well so it
    # doesn't hang on the database enforcing it).
    await session.execute(
        update(DeletionRequest).where(DeletionRequest.event_id == event.id).values(event_id=None)
    )
    settings = await session.get_one(RanchSettings, ctx.ranch_id)
    try:
        stored = validate_event_payload(event.type, event.payload)
    except ValueError:
        stored = None  # A payload that no longer parses moved nobody we can tell.
    if stored is not None:
        await _revert_group_change(session, animal, stored)
    reopen = await alert_sync.linked_to(session, event.id)
    await alert_sync.detach_event(session, event.id)
    session.add(DeletedEvent(id=event.id, ranch_id=event.ranch_id, animal_id=event.animal_id))
    deleted_on = event.occurred_on
    await session.delete(event)
    await session.flush()
    await _rederive_later_calvings(session, animal, settings, deleted_on)
    projection, alerts = await _after_write(session, animal, settings, today, None, reopen=reopen)
    await history.record(
        session,
        ctx.ranch_id,
        ctx.user.id,
        HistoryKey.ANIMALS_EDITED,
        HistoryRefs(animal_ids=[animal.id]),
    )
    return Deleted(animal, projection, alerts)


async def pending_deletions(
    session: AsyncSession, ranch_id: uuid.UUID, event_ids: Collection[uuid.UUID]
) -> set[uuid.UUID]:
    """Which of these events have a pending deletion request (the bitácora marks them)."""
    if not event_ids:
        return set()
    rows = await session.scalars(
        select(DeletionRequest.event_id).where(
            DeletionRequest.ranch_id == ranch_id,
            DeletionRequest.status == DeletionRequestStatus.PENDING,
            DeletionRequest.event_id.in_(event_ids),
        )
    )
    return {event_id for event_id in rows if event_id is not None}


async def name_moves_of_deleted_group(
    session: AsyncSession, ranch_id: uuid.UUID, group_id: uuid.UUID, name: str
) -> None:
    """Before a potrero is deleted, its name goes into every move that points at it, so the
    bitácora can still say where the animal came from or went to."""
    gid = str(group_id)
    rows = await session.scalars(
        select(Event).where(
            Event.ranch_id == ranch_id,
            Event.type.in_(
                (
                    EventType.GROUP_CHANGE,
                    EventType.ILLNESS,
                    EventType.ACCIDENT,
                    EventType.TREATMENT_FOLLOWUP,
                )
            ),
            cast(Event.payload, String).contains(gid),
        )
    )
    for row in rows:
        payload = dict(row.payload)
        nested = row.type is not EventType.GROUP_CHANGE
        move = payload.get("group_change") if nested else payload
        if not isinstance(move, dict):
            continue
        named = dict(move)
        if move.get("from_group_id") == gid:
            named["from_group_name"] = name
        if move.get("to_group_id") == gid:
            named["to_group_name"] = name
        if named != move:
            row.payload = {**payload, "group_change": named} if nested else named
