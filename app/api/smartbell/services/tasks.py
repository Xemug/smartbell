"""Tasks: the daily driver of the V4 home (docs/domain-model.md §7.2;
v4-onboarding-dashboard-tasks.md §3.1-3.4).

Three sources fill the list:

- **automatic** tasks surface the internal Alerts: `alert_sync.sync_alert_tasks` keeps exactly one
  open task per pending alert, and closing either one closes the other. The projection's
  reminders (milk withdrawal, calf to register) are automatic tasks with no alert;
- **system / promo** tasks come from the onboarding and promo rules below (`sync_ranch_rules`),
  re-checked whenever the list is read and by the daily job;
- **manual** tasks are what people create: once, or recurring daily, weekly or monthly. Completing
  a recurring one creates its next instance.

`list_tasks` sorts by due date, then by the display priority of §3.3, and pages with a keyset
cursor over that order.
"""

import calendar
import datetime as dt
import uuid
from collections.abc import Collection, Sequence
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import (
    AlertStatus,
    AnimalKind,
    AnimalStatus,
    EventType,
    TaskCategory,
    TaskFrequency,
    TaskKind,
    TaskSource,
    TaskStatus,
)
from smartbell.models import Alert, Animal, Event, Membership, Ranch, RanchSettings, Task
from smartbell.schemas.event_api import EventCreate
from smartbell.security.ranch import RanchContext
from smartbell.services import alerts, events, plans, ranches
from smartbell.services.animals import lacks_siniiga

# --- Display priority (§3.3) ---------------------------------------------------------------------
# Within a day: register animals > health > reproduction > user-created > recurring > marketing.

ONBOARDING, HEALTH, REPRODUCTION, USER, RECURRING, PROMO = range(6)

_BUCKET: dict[TaskKind, int] = {
    TaskKind.ONBOARDING_TUTORIAL: ONBOARDING,
    TaskKind.REGISTER_ANIMALS: ONBOARDING,
    TaskKind.FIRST_EVENT: ONBOARDING,
    TaskKind.HEALTH_FOLLOWUP: HEALTH,
    TaskKind.DIET_CHANGE: HEALTH,
    TaskKind.MILK_WITHDRAWAL: HEALTH,
    TaskKind.VACCINE_DUE: HEALTH,
    TaskKind.HEAT_OBSERVE: REPRODUCTION,
    TaskKind.INSEMINATE: REPRODUCTION,
    TaskKind.PREG_CONFIRM: REPRODUCTION,
    TaskKind.LAST_CALVING_CONFIRM: REPRODUCTION,
    TaskKind.DRY_OFF: REPRODUCTION,
    TaskKind.CLOSE_UP: REPRODUCTION,
    TaskKind.CALVING_OBSERVE: REPRODUCTION,
    TaskKind.HEIFER_TO_REGISTER: REPRODUCTION,
    TaskKind.DELETION_REVIEW: USER,
    TaskKind.MISSING_SINIIGA: USER,  # Paperwork: after the day's health and reproduction work.
    TaskKind.SINIIGA_TRANSFER: USER,
    TaskKind.SINIIGA_TRANSFER_UPDATE: USER,
    TaskKind.BUY_PLAN: PROMO,
}
# The order of kinds inside a bucket follows the §3.3 list: heat, pregnancy, dry-off, close-up,
# calving; treatments before diet changes.
_KIND_ORDER = {kind: index for index, kind in enumerate(TaskKind)} | {
    TaskKind.ONBOARDING_TUTORIAL: 0,
    TaskKind.REGISTER_ANIMALS: 1,
    TaskKind.FIRST_EVENT: 2,
    TaskKind.HEALTH_FOLLOWUP: 0,
    TaskKind.VACCINE_DUE: 1,
    TaskKind.MILK_WITHDRAWAL: 2,
    TaskKind.DIET_CHANGE: 3,
    TaskKind.HEAT_OBSERVE: 0,
    TaskKind.INSEMINATE: 1,
    TaskKind.PREG_CONFIRM: 2,
    TaskKind.LAST_CALVING_CONFIRM: 3,
    TaskKind.DRY_OFF: 4,
    TaskKind.CLOSE_UP: 5,
    TaskKind.CALVING_OBSERVE: 6,
    TaskKind.HEIFER_TO_REGISTER: 7,
}


def priority(task: Task) -> int:
    """The §3.3 bucket, 0 (first) to 5. Manual tasks go by frequency: one-off, then recurring."""
    if task.source is TaskSource.MANUAL:
        return USER if task.frequency is TaskFrequency.ONCE else RECURRING
    return _BUCKET.get(task.kind, USER)


def sort_key(task: Task) -> tuple[dt.date, int, int, str, str]:
    return (
        task.due_date,
        priority(task),
        _KIND_ORDER.get(task.kind, 0),
        task.title.casefold(),
        str(task.id),
    )


# --- Onboarding and promo rules (§3.4-3.5, §7.5) -------------------------------------------------

TUTORIAL_TITLE = "Da click para terminar tu primera tarea"
REGISTER_TITLE = "Registrar mis vacas"
BUY_PLAN_TITLE = "Contratar mi plan"
FIRST_EVENT_TITLE = "Registrar primer evento de mi primer vaca - {id}"

# Why a rule task closed, kept in `completion_rule`: these close on a condition, not a click.
RULE_REGISTERED = "registered_ge_declared_or_plan"
RULE_PLAN = "has_plan"
RULE_FIRST_EVENT = "ranch_has_event"
RULE_SINIIGA = "no_missing_siniiga"
# Registering, removing or moving an animal writes these on its own: they aren't the first event
# FIRST_EVENT asks for.
BOOKKEEPING_EVENTS = (EventType.ALTA, EventType.REMOVAL, EventType.GROUP_CHANGE)
RULE_KINDS = frozenset(
    {
        TaskKind.REGISTER_ANIMALS,
        TaskKind.BUY_PLAN,
        TaskKind.FIRST_EVENT,
        TaskKind.MISSING_SINIIGA,
    }
)


# These close when the request behind them is answered.
REVIEW_KINDS = frozenset({TaskKind.DELETION_REVIEW, TaskKind.SINIIGA_TRANSFER})


def siniiga_title(missing: int) -> str:
    noun = "animal" if missing == 1 else "animales"
    return f"Agregar el SINIIGA de {missing} {noun}"


async def _rule_tasks(session: AsyncSession, ranch_id: uuid.UUID) -> dict[TaskKind, list[Task]]:
    rows = await session.scalars(
        select(Task)
        .where(Task.ranch_id == ranch_id, Task.source.in_([TaskSource.SYSTEM, TaskSource.PROMO]))
        .order_by(Task.created_at)
    )
    found: dict[TaskKind, list[Task]] = {}
    for row in rows:
        found.setdefault(row.kind, []).append(row)
    return found


def _open(rows: Sequence[Task]) -> Task | None:
    return next((row for row in rows if row.status is TaskStatus.OPEN), None)


def _close_by_rule(task: Task, rule: str, event_id: uuid.UUID | None = None) -> None:
    task.status = TaskStatus.DONE
    task.completed_at = dt.datetime.now(dt.UTC)
    task.completion_rule = rule
    if event_id is not None:
        task.linked_event_id = event_id


async def sync_ranch_rules(session: AsyncSession, ranch_id: uuid.UUID, today: dt.date) -> None:
    """Open and close the ranch's onboarding and promo tasks. Idempotent; the caller commits.

    - ONBOARDING_TUTORIAL: once per ranch, closed by its checkbox.
    - REGISTER_ANIMALS: open while registered cows < the declared herd and the ranch has no plan.
      With no declared herd (the mobile V4 hides the question) it stays open until the first
      cow. Once closed it stays closed.
    - BUY_PLAN (promo): open whenever the ranch has no plan; it comes back if the plan lapses.
    - FIRST_EVENT: once the ranch has a cow and no event yet, on its first registered cow; it
      closes when the ranch's first event is recorded (not counting the ALTA, removal and group
      moves that registering and managing animals write on their own).
    - MISSING_SINIIGA: while a ranch that said it has its SINIIGA numbers has animals without one,
      with the current count in the title. It closes when none are missing and comes back if one
      is registered without a number; changing the answer to no drops it.

    A demo ranch gets none: they are about the farmer's own herd and plan.

    An open rule task is carried to `today`, so it stays on top of the list instead of sinking
    into the past. The ranch row is locked first, so two reads never add the same task twice.
    """
    # FOR NO KEY UPDATE: it doesn't wait on, nor block, the KEY SHARE locks that inserting rows
    # that point at the ranch takes (events, alerts, tasks), so it can't deadlock the daily job.
    await session.execute(
        select(Ranch.id).where(Ranch.id == ranch_id).with_for_update(key_share=True)
    )
    if await ranches.is_demo(session, ranch_id):
        return
    existing = await _rule_tasks(session, ranch_id)
    declared = await session.scalar(
        select(RanchSettings.target_cow_count).where(RanchSettings.ranch_id == ranch_id)
    )
    cows = (
        await session.scalars(
            select(Animal)
            .where(
                Animal.ranch_id == ranch_id,
                Animal.status == AnimalStatus.ACTIVE,
                Animal.kind == AnimalKind.VACA,
            )
            .order_by(Animal.created_at, Animal.id)
        )
    ).all()
    has_plan = await plans.has_pro(session, ranch_id)
    first_event = await session.scalar(
        select(Event.id)
        .where(Event.ranch_id == ranch_id, Event.type.not_in(BOOKKEEPING_EVENTS))
        .order_by(Event.created_at)
        .limit(1)
    )

    has_numbers = await session.scalar(
        select(Ranch.has_siniiga_numbers).where(Ranch.id == ranch_id)
    )
    missing_siniiga = 0
    if has_numbers:
        missing_siniiga = (
            await session.scalar(
                select(func.count())
                .select_from(Animal)
                .where(Animal.ranch_id == ranch_id, lacks_siniiga())
            )
            or 0
        )

    def add(kind: TaskKind, source: TaskSource, title: str, **fields: object) -> None:
        task = Task(
            ranch_id=ranch_id,
            source=source,
            kind=kind,
            category=TaskCategory.OTRA,
            title=title,
            due_date=today,
            status=TaskStatus.OPEN,
            **fields,
        )
        session.add(task)
        existing.setdefault(kind, []).append(task)

    if TaskKind.ONBOARDING_TUTORIAL not in existing:
        add(TaskKind.ONBOARDING_TUTORIAL, TaskSource.SYSTEM, TUTORIAL_TITLE)

    registered_enough = len(cows) >= declared if declared is not None else bool(cows)
    register = _open(existing.get(TaskKind.REGISTER_ANIMALS, []))
    if register is not None and (registered_enough or has_plan):
        _close_by_rule(register, RULE_REGISTERED)
    elif TaskKind.REGISTER_ANIMALS not in existing and not registered_enough and not has_plan:
        add(TaskKind.REGISTER_ANIMALS, TaskSource.SYSTEM, REGISTER_TITLE)

    buy = _open(existing.get(TaskKind.BUY_PLAN, []))
    if buy is not None and has_plan:
        _close_by_rule(buy, RULE_PLAN)
    elif buy is None and not has_plan:
        add(TaskKind.BUY_PLAN, TaskSource.PROMO, BUY_PLAN_TITLE)

    first_rows = existing.get(TaskKind.FIRST_EVENT, [])
    first = _open(first_rows)
    if first is not None and first_event is not None:
        _close_by_rule(first, RULE_FIRST_EVENT, first_event)
    elif first is not None and first.animal_id in {cow.id for cow in cows}:
        own = next(cow for cow in cows if cow.id == first.animal_id)
        first.title = FIRST_EVENT_TITLE.format(id=own.control_id)  # An edited id shows.
    elif first is not None:
        # Its cow left the ranch: point it at the first cow still there, or drop it until the
        # next one is registered.
        if cows:
            first.animal_id = cows[0].id
            first.title = FIRST_EVENT_TITLE.format(id=cows[0].control_id)
        else:
            first.status = TaskStatus.DELETED
    elif (
        not any(row.status is not TaskStatus.DELETED for row in first_rows)
        and cows
        and first_event is None
    ):
        add(
            TaskKind.FIRST_EVENT,
            TaskSource.SYSTEM,
            FIRST_EVENT_TITLE.format(id=cows[0].control_id),
            animal_id=cows[0].id,
        )

    siniiga = _open(existing.get(TaskKind.MISSING_SINIIGA, []))
    if siniiga is not None and not has_numbers:
        siniiga.status = TaskStatus.DELETED
    elif siniiga is not None and missing_siniiga == 0:
        _close_by_rule(siniiga, RULE_SINIIGA)
    elif siniiga is not None:
        siniiga.title = siniiga_title(missing_siniiga)
    elif missing_siniiga:
        add(TaskKind.MISSING_SINIIGA, TaskSource.SYSTEM, siniiga_title(missing_siniiga))

    for rows in existing.values():
        for row in rows:
            if row.status is TaskStatus.OPEN and row.due_date < today:
                row.due_date = today
    await session.flush()


# --- Reads ---------------------------------------------------------------------------------------


SortKey = tuple[int, int, int, str, str]


def position(task: Task, *, newest_first: bool = False) -> SortKey:
    """Where a task sits in the list: `sort_key` with the day as an ordinal, negated when the
    newest day comes first (the overdue view). Within a day the §3.3 order always holds. The id
    breaks every tie, so the order is total and a page cursor names one exact place."""
    day, bucket, kind, title, task_id = sort_key(task)
    ordinal = day.toordinal()
    return (-ordinal if newest_first else ordinal, bucket, kind, title, task_id)


@dataclass(frozen=True)
class TaskPage:
    rows: list[Task]
    more: bool  # True when tasks remain after the last row


async def list_tasks(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    start: dt.date | None = None,
    end: dt.date | None = None,
    status: TaskStatus | None = TaskStatus.OPEN,
    *,
    newest_first: bool = False,
    after: SortKey | None = None,
    limit: int | None = None,
    hidden_kinds: Collection[TaskKind] = (),
) -> TaskPage:
    """The ranch's tasks due within [start, end], by date and then the §3.3 priority; the newest
    day first when `newest_first`. With `after` (a `position`), only the tasks past it, and with
    `limit`, at most that many. Keyset paging: a task added or closed before the cursor never
    shifts the next page. The key is the display order, so editing a task's title or frequency
    between pages may move it across the cursor (shown twice, or not at all until a reload).
    Tasks of `hidden_kinds` are left out (those the reader can't act on)."""
    query = select(Task).where(Task.ranch_id == ranch_id)
    if hidden_kinds:
        query = query.where(Task.kind.not_in(hidden_kinds))
    if start is not None:
        query = query.where(Task.due_date >= start)
    if end is not None:
        query = query.where(Task.due_date <= end)
    if status is not None:
        query = query.where(Task.status == status)
    day: dt.date | None = None
    if after is not None:
        # The cursor's day narrows the read in SQL; the rest of the key (priority, kind, title) is
        # only known in Python.
        day = dt.date.fromordinal(-after[0] if newest_first else after[0])
        query = query.where(Task.due_date <= day if newest_first else Task.due_date >= day)
    if limit is not None:
        # Read whole days only up to the one holding the (limit + 1)th task past the cursor's day:
        # those days alone fill the page and tell whether more follow, so a page costs about its
        # own size (plus its edge days), never the whole history.
        later = query if day is None else query.where(Task.due_date != day)
        edge = await session.scalar(
            later.with_only_columns(Task.due_date)
            .order_by(Task.due_date.desc() if newest_first else Task.due_date)
            .offset(limit)
            .limit(1)
        )
        if edge is not None:
            query = query.where(Task.due_date >= edge if newest_first else Task.due_date <= edge)
    rows = sorted(
        await session.scalars(query), key=lambda task: position(task, newest_first=newest_first)
    )
    if after is not None:
        rows = [row for row in rows if position(row, newest_first=newest_first) > after]
    if limit is None or len(rows) <= limit:
        return TaskPage(rows, more=False)
    return TaskPage(rows[:limit], more=True)


async def control_ids(session: AsyncSession, tasks: Sequence[Task]) -> dict[uuid.UUID, str]:
    """The current control id of every animal the tasks name. Open automatic titles follow the
    animal on each sync; closed and manual titles keep what they were written with."""
    ids = {task.animal_id for task in tasks if task.animal_id is not None}
    if not ids:
        return {}
    rows = await session.execute(select(Animal.id, Animal.control_id).where(Animal.id.in_(ids)))
    return {animal_id: control_id for animal_id, control_id in rows}


class TaskNotFound(Exception):
    pass


async def get_task(session: AsyncSession, ranch_id: uuid.UUID, task_id: uuid.UUID) -> Task:
    task = await session.scalar(select(Task).where(Task.id == task_id, Task.ranch_id == ranch_id))
    if task is None:
        raise TaskNotFound
    return task


# --- Manual tasks --------------------------------------------------------------------------------


class InvalidReference(Exception):
    """A body field names something that isn't on the ranch."""

    def __init__(self, field: str):
        super().__init__(field)
        self.field = field


class TaskLocked(Exception):
    """The task can't take this action; `code` says why."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class ManualFields:
    title: str
    due_date: dt.date
    frequency: TaskFrequency
    category: TaskCategory
    animal_id: uuid.UUID | None
    assignee_user_id: uuid.UUID | None
    notes: str | None


async def _check_refs(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    animal_id: uuid.UUID | None,
    assignee_user_id: uuid.UUID | None,
) -> None:
    if animal_id is not None:
        found = await session.scalar(
            select(Animal.id).where(
                Animal.id == animal_id,
                Animal.ranch_id == ranch_id,
                Animal.status == AnimalStatus.ACTIVE,
            )
        )
        if found is None:
            raise InvalidReference("animal_id")
    if assignee_user_id is not None:
        found = await session.scalar(
            select(Membership.user_id).where(
                Membership.user_id == assignee_user_id, Membership.ranch_id == ranch_id
            )
        )
        if found is None:
            raise InvalidReference("assignee_user_id")


async def create_task(session: AsyncSession, ranch_id: uuid.UUID, fields: ManualFields) -> Task:
    await _check_refs(session, ranch_id, fields.animal_id, fields.assignee_user_id)
    task = Task(
        ranch_id=ranch_id,
        source=TaskSource.MANUAL,
        kind=TaskKind.MANUAL,
        title=fields.title,
        due_date=fields.due_date,
        frequency=fields.frequency,
        category=fields.category,
        animal_id=fields.animal_id,
        assignee_user_id=fields.assignee_user_id,
        notes=fields.notes,
        recurrence_day=_recurrence_day(fields.due_date, fields.frequency),
        status=TaskStatus.OPEN,
    )
    session.add(task)
    await session.flush()
    return task


def _editable(task: Task) -> None:
    if task.source is not TaskSource.MANUAL:
        raise TaskLocked("not_manual")
    if task.status is not TaskStatus.OPEN:
        raise TaskLocked("closed")


async def update_task(
    session: AsyncSession, ranch_id: uuid.UUID, task_id: uuid.UUID, changes: dict[str, object]
) -> Task:
    """Edit an open manual task: only the fields in `changes`."""
    task = await get_task(session, ranch_id, task_id)
    _editable(task)
    # Only what the edit names is checked: a task whose cow was since sold, or whose assignee
    # left, can still be renamed.
    await _check_refs(
        session,
        ranch_id,
        changes.get("animal_id"),  # type: ignore[arg-type]
        changes.get("assignee_user_id"),  # type: ignore[arg-type]
    )
    for name, value in changes.items():
        setattr(task, name, value)
    if "due_date" in changes or "frequency" in changes:
        task.recurrence_day = _recurrence_day(task.due_date, task.frequency)
    await session.flush()
    return task


async def delete_task(session: AsyncSession, ranch_id: uuid.UUID, task_id: uuid.UUID) -> Task:
    """ "Eliminar": only manual tasks. Automatic ones close with their alert or rule; deleting a
    recurring task ends the series, since its next instance is made only on completion."""
    task = await get_task(session, ranch_id, task_id)
    _editable(task)
    task.status = TaskStatus.DELETED
    await session.flush()
    return task


# --- Completion ----------------------------------------------------------------------------------


def _recurrence_day(due: dt.date, frequency: TaskFrequency) -> int | None:
    return due.day if frequency is TaskFrequency.MONTHLY else None


def _month_on(year: int, month: int, day: int) -> dt.date:
    return dt.date(year, month, min(day, calendar.monthrange(year, month)[1]))


def next_due(
    due: dt.date, frequency: TaskFrequency, today: dt.date, day: int | None = None
) -> dt.date | None:
    """The next instance's date: the first step after `due` that is also after today, so
    completing an overdue task doesn't leave a pile of past ones. A monthly series keeps its day
    of the month (`day`, else `due`'s), clamped to short months. None past the calendar's end."""
    if frequency is TaskFrequency.ONCE:
        return None
    try:
        if frequency is TaskFrequency.MONTHLY:
            anchor = day or due.day
            months = due.year * 12 + due.month  # year * 12 + (month - 1) of the month after `due`
            if today >= due:
                months = max(months, today.year * 12 + today.month - 1)
            while True:
                following = _month_on(months // 12, months % 12 + 1, anchor)
                if following > due and following > today:
                    return following
                months += 1
        step = 1 if frequency is TaskFrequency.DAILY else 7
        behind = max((today - due).days, 0)
        return due + dt.timedelta(days=(behind // step + 1) * step)
    except (OverflowError, ValueError):
        return None


@dataclass(frozen=True)
class Completed:
    task: Task
    next_task: Task | None
    event: events.Written | None


async def complete_task(
    session: AsyncSession,
    ctx: RanchContext,
    task_id: uuid.UUID,
    today: dt.date,
    *,
    negated: bool = False,
    event: EventCreate | None = None,
) -> Completed:
    """Complete an open task ("Completada"). The caller commits.

    - With `event`, the event is recorded on the task's animal first (the heat form a heat task
      opens) and linked to the task; an alert the event answers closes through the usual sync,
      and one it doesn't is confirmed with it.
    - `negated` ("No entró") closes the task's alert as NEGATED, with no event.
    - Otherwise the task's alert, if any, is confirmed by hand.

    Rule tasks (register animals, buy a plan, first event, missing SINIIGA) close on their
    condition, not a click, and a review task (a deletion, a SINIIGA transfer) on its answer;
    the first-event task closes when the event sent with it is recorded. A recurring manual task
    creates its next instance.
    """
    task = await get_task(session, ctx.ranch_id, task_id)
    # The animal's row lock first, as the events API and the daily job take it, then the task's:
    # two completions of one task run one after the other, and the second finds it closed.
    if task.animal_id is not None:
        await session.execute(
            select(Animal.id).where(Animal.id == task.animal_id).with_for_update()
        )
    task = await session.get_one(Task, task.id, with_for_update=True, populate_existing=True)
    if task.status is not TaskStatus.OPEN:
        raise TaskLocked("closed")
    if negated and task.alert_id is None:
        raise TaskLocked("no_alert")
    if event is not None and task.animal_id is None:
        raise TaskLocked("no_animal")
    if task.kind in RULE_KINDS and event is None:
        raise TaskLocked("closes_on_rule")
    if task.kind in REVIEW_KINDS:
        raise TaskLocked("closes_on_review")  # Answering the request closes it.
    if task.kind is TaskKind.FIRST_EVENT and event is not None:
        if event.payload.type in BOOKKEEPING_EVENTS:
            raise TaskLocked("not_a_first_event")

    written: events.Written | None = None
    if event is not None and task.animal_id is not None:
        written = await events.record_event(session, ctx, task.animal_id, event, today)
        # The sync may have closed the task with its alert: read its status again.
        await session.refresh(task)
    alert = await session.get(Alert, task.alert_id) if task.alert_id is not None else None
    if alert is not None and alert.status is AlertStatus.PENDING:
        await alerts.resolve(
            session,
            ctx.ranch_id,
            alert.id,
            ctx.user.id,
            AlertStatus.NEGATED if negated else AlertStatus.CONFIRMED,
            written.event.id if written is not None else None,
        )
        await session.refresh(task)
    # DONE even when the sync deleted it (an event that superseded its alert): the user did it.
    # mypy still holds the OPEN it narrowed to above; the refreshes may have changed it.
    if task.status is not TaskStatus.DONE:  # type: ignore[comparison-overlap]
        task.status = TaskStatus.DONE
        task.completed_at = dt.datetime.now(dt.UTC)
    task.completed_by = ctx.user.id
    if written is not None:
        task.linked_event_id = written.event.id

    next_task: Task | None = None
    following = next_due(task.due_date, task.frequency, today, task.recurrence_day)
    if task.source is TaskSource.MANUAL and following is not None:
        next_task = Task(
            ranch_id=task.ranch_id,
            source=TaskSource.MANUAL,
            kind=task.kind,
            title=task.title,
            due_date=following,
            frequency=task.frequency,
            category=task.category,
            animal_id=task.animal_id,
            assignee_user_id=task.assignee_user_id,
            notes=task.notes,
            recurrence_day=task.recurrence_day,
            status=TaskStatus.OPEN,
        )
        session.add(next_task)
    await session.flush()
    if task.kind is TaskKind.FIRST_EVENT:
        task.completion_rule = RULE_FIRST_EVENT
    return Completed(task, next_task, written)
