"""Tasks as the V4 home lists them (docs/roadmap/tasks-engine.md)."""

import datetime as dt
import uuid
from typing import Annotated, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from smartbell.enums import TaskCategory, TaskFrequency, TaskKind, TaskSource, TaskStatus
from smartbell.schemas.event_api import EventCreate, EventWritten

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Notes = Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=1000)]


class TaskOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    source: TaskSource
    kind: TaskKind
    title: str
    due_date: dt.date
    frequency: TaskFrequency
    category: TaskCategory | None
    animal_id: uuid.UUID | None
    animal_control_id: str | None = None
    assignee_user_id: uuid.UUID | None
    notes: str | None
    status: TaskStatus
    completed_by: uuid.UUID | None
    completed_at: dt.datetime | None
    linked_event_id: uuid.UUID | None
    alert_id: uuid.UUID | None
    completion_rule: str | None
    # The §3.3 bucket, 0 first: onboarding, health, reproduction, user, recurring, promo.
    priority: int
    promo: bool  # Drawn with the red Smartbell border, no icon.


class TaskList(BaseModel):
    """A page of `GET /tasks`. `next_cursor` is opaque: pass it back as `cursor` (with the same
    filters) for the next page; null when this page is the last."""

    items: list[TaskOut]
    next_cursor: str | None


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TaskCreate(_Body):
    title: Title
    due_date: dt.date
    frequency: TaskFrequency = TaskFrequency.ONCE
    category: TaskCategory = TaskCategory.OTRA
    animal_id: uuid.UUID | None = None
    assignee_user_id: uuid.UUID | None = None
    notes: Notes = None


class TaskUpdate(_Body):
    """Only the fields sent change; `animal_id`, `assignee_user_id` and `notes` may be cleared."""

    title: Title | None = None
    due_date: dt.date | None = None
    frequency: TaskFrequency | None = None
    category: TaskCategory | None = None
    animal_id: uuid.UUID | None = None
    assignee_user_id: uuid.UUID | None = None
    notes: Notes = None

    @model_validator(mode="after")
    def _required_stay_set(self) -> Self:
        for name in ("title", "due_date", "frequency", "category"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} can't be cleared")
        return self


class TaskComplete(_Body):
    """`negated`: "No entró", closing the task's alert as NEGATED with no event. `event`: the event
    the task asks for (a heat, a pregnancy check…), recorded on the task's animal."""

    negated: bool = False
    event: EventCreate | None = None

    @model_validator(mode="after")
    def _one_outcome(self) -> Self:
        if self.negated and self.event is not None:
            raise ValueError("send either negated or event, not both")
        return self


class TaskCompleted(BaseModel):
    task: TaskOut
    next_task: TaskOut | None = Field(default=None, description="A recurring task's next instance")
    event: EventWritten | None = None
