"""Event payloads: one Pydantic model per event type (docs/domain-model.md §1, §7.4).

`validate_event_payload` is the single entry point. `smartbell.models.Event` runs it whenever the
ORM unit of work writes a payload. Bulk `insert()`/`update()` statements skip those hooks, so
write events with `session.add`, or call this first.
"""

from collections.abc import Mapping
from datetime import date
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter, model_validator

from smartbell.enums import (
    NATURAL_ABORTION_CAUSES,
    AbortionCause,
    AbortionKind,
    AnimalStatus,
    Breed,
    CalvingTiming,
    CorticoidSubtype,
    DevelopmentStage,
    DietChangeReason,
    DrugPresentation,
    EventType,
    HeatOutcome,
    Illness,
    MedicalTreatmentKind,
    PregnancyCheckMethod,
    PregnancyCheckResult,
    RemovalReason,
    ReproState,
    ServiceMethod,
    Sex,
    TreatmentFollowupOutcome,
    TreatmentType,
)

NonBlank = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
# Free text inside a payload: the same cap as `Event.description`, so a payload stays small.
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Treatment(_Strict):
    type: TreatmentType
    # Surgery is given with a drug (event-flows 1.2): that drug. Only with QUIRURGICO. Optional so
    # surgeries stored before it was asked for still parse; the forms require it.
    also_type: TreatmentType | None = None
    corticoid_subtype: CorticoidSubtype | None = None
    presentation: DrugPresentation
    start_date: date
    duration_days: int = Field(default=5, ge=0)
    # None: nobody said. The engine then uses the default for the treatment, or the maximum (§3.6).
    withdrawal_days: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def _subtype_only_for_corticoids(self) -> Self:
        if self.corticoid_subtype and self.type is not TreatmentType.CORTICOIDE:
            raise ValueError("corticoid_subtype applies only to CORTICOIDE treatments")
        if self.also_type and self.type is not TreatmentType.QUIRURGICO:
            raise ValueError("also_type applies only to QUIRURGICO treatments")
        if self.also_type is TreatmentType.QUIRURGICO:
            raise ValueError("also_type must be the drug given with the surgery")
        return self


class DietChangeDetails(_Strict):
    reason: DietChangeReason
    diet: ShortText
    diet_type: ShortText | None = None
    daily_kg: float | None = Field(default=None, ge=0)
    daily_cost: float | None = Field(default=None, ge=0)


class GroupChangeDetails(_Strict):
    from_group_id: UUID | None = None  # None: the animal had no group yet.
    # None: he left every group (a bull gone semen-only, or his bull group deleted). Only the
    # server writes that; a recorded move always names a potrero.
    to_group_id: UUID | None = None
    # Set by the server only, when that potrero is deleted, so the move still names it.
    from_group_name: ShortText | None = None
    to_group_name: ShortText | None = None

    @model_validator(mode="after")
    def _groups_differ(self) -> Self:
        if self.from_group_id == self.to_group_id:
            raise ValueError("to_group_id must differ from from_group_id")
        return self


class AltaPayload(_Strict):
    """The animal as registered: the initial snapshot, including the declared repro inputs."""

    type: Literal[EventType.ALTA] = EventType.ALTA
    control_id: NonBlank
    sex: Sex
    birth_date: date
    breed: Breed = Breed.HOLSTEIN
    status: AnimalStatus = AnimalStatus.ACTIVE
    development_stage: DevelopmentStage = DevelopmentStage.AUTO
    repro_stage: ReproState | None = None
    repro_stage_date: date | None = None
    lactation_number: int | None = Field(default=None, ge=0)
    last_calving_date: date | None = None
    last_service_date: date | None = None
    group_id: UUID | None = None


class HeatPayload(_Strict):
    type: Literal[EventType.HEAT] = EventType.HEAT
    outcome: HeatOutcome
    clean: bool | None = None  # None only for NOT_OBSERVED: there was no heat to judge.
    bull_id: UUID | None = None
    method: ServiceMethod | None = None
    treatment: Treatment | None = None

    @model_validator(mode="after")
    def _fields_match_outcome(self) -> Self:
        inseminated = self.outcome is HeatOutcome.INSEMINATED
        if inseminated != (self.bull_id is not None) or inseminated != (self.method is not None):
            raise ValueError("bull_id and method are required for INSEMINATED, and only for it")
        medicated = self.outcome is HeatOutcome.DIRTY_MEDICATED
        if medicated != (self.treatment is not None):
            raise ValueError("treatment is required for DIRTY_MEDICATED, and only for it")
        expected_clean = {
            HeatOutcome.NOT_OBSERVED: None,
            HeatOutcome.DIRTY_MEDICATED: False,
            HeatOutcome.DIRTY_NOT_MEDICATED: False,
        }.get(self.outcome, True)
        if self.clean is not expected_clean:
            raise ValueError(f"clean must be {expected_clean} for {self.outcome}")
        return self


class PregnancyCheckPayload(_Strict):
    type: Literal[EventType.PREGNANCY_CHECK] = EventType.PREGNANCY_CHECK
    method: PregnancyCheckMethod
    result: PregnancyCheckResult
    description: ShortText | None = None

    @model_validator(mode="after")
    def _negative_needs_description(self) -> Self:
        if self.result is PregnancyCheckResult.NEGATIVE and self.description is None:
            raise ValueError("description is required when the result is NEGATIVE")
        return self


class CalvingPayload(_Strict):
    type: Literal[EventType.CALVING] = EventType.CALVING
    timing: CalvingTiming
    calf_registered: bool
    calf_animal_id: UUID | None = None

    @model_validator(mode="after")
    def _calf_matches_flag(self) -> Self:
        if self.calf_registered != (self.calf_animal_id is not None):
            raise ValueError("calf_animal_id is required when calf_registered, and only then")
        return self


class AbortionPayload(_Strict):
    type: Literal[EventType.ABORTION] = EventType.ABORTION
    kind: AbortionKind
    cause: AbortionCause
    illness: Illness | None = None

    @model_validator(mode="after")
    def _cause_matches_kind(self) -> Self:
        if (self.kind is AbortionKind.NATURAL) != (self.cause in NATURAL_ABORTION_CAUSES):
            raise ValueError(f"{self.cause} is not a {self.kind} abortion cause")
        if (self.cause is AbortionCause.ENFERMEDAD) != (self.illness is not None):
            raise ValueError("illness is required when the cause is ENFERMEDAD, and only then")
        return self


class IllnessPayload(_Strict):
    type: Literal[EventType.ILLNESS] = EventType.ILLNESS
    illness: Illness
    treatment: Treatment
    diet_change: DietChangeDetails | None = None
    group_change: GroupChangeDetails | None = None


class AccidentPayload(_Strict):
    type: Literal[EventType.ACCIDENT] = EventType.ACCIDENT
    description: Annotated[str, StringConstraints(max_length=500)] | None = None
    treatment: Treatment
    diet_change: DietChangeDetails | None = None
    group_change: GroupChangeDetails | None = None


class MedicalTreatmentPayload(_Strict):
    """ID03 (event-flows 1.8, M 2071:260359): the kind, when it starts and the days out of
    production. A heat sync, a vaccine or bST is no illness drug, so the form asks for none.
    Events stored before carry a `treatment` instead: they parse and project as they did."""

    type: Literal[EventType.MEDICAL_TREATMENT] = EventType.MEDICAL_TREATMENT
    kind: MedicalTreatmentKind
    treatment: Treatment | None = None
    # Without a `treatment`: the start is required, and the withdrawal counts from it (§3.6).
    start_date: date | None = None
    # None: nobody said. The engine then uses the kind's default, or the maximum (§3.6).
    withdrawal_days: int | None = Field(default=None, ge=0)
    # A heat sync on a cow pregnant on its date (EventWarning.HEAT_SYNC_PREGNANT): whether the user
    # confirmed the warning before saving. The server keeps it only when the warning applies
    # (False if it applies and nobody confirmed, e.g. an older client); None otherwise.
    pregnancy_warning_acknowledged: bool | None = None

    @model_validator(mode="after")
    def _one_shape(self) -> Self:
        if self.treatment is None and self.start_date is None:
            raise ValueError("start_date is required without a treatment")
        if self.treatment is not None and (
            self.start_date is not None or self.withdrawal_days is not None
        ):
            raise ValueError("start_date and withdrawal_days go in the treatment when there is one")
        return self


class TreatmentFollowupPayload(_Strict):
    type: Literal[EventType.TREATMENT_FOLLOWUP] = EventType.TREATMENT_FOLLOWUP
    outcome: TreatmentFollowupOutcome
    new_treatment: Treatment | None = None
    # Set by the server only: a cure sends her back to the potrero her illness moved her from
    # (domain-model §5). Whatever a client sends here is replaced.
    group_change: GroupChangeDetails | None = None

    @model_validator(mode="after")
    def _change_needs_treatment(self) -> Self:
        changed = self.outcome is TreatmentFollowupOutcome.CHANGE
        if changed != (self.new_treatment is not None):
            raise ValueError("new_treatment is required when the outcome is CHANGE, and only then")
        return self


class DietChangePayload(DietChangeDetails):
    type: Literal[EventType.DIET_CHANGE] = EventType.DIET_CHANGE


class GroupChangePayload(GroupChangeDetails):
    type: Literal[EventType.GROUP_CHANGE] = EventType.GROUP_CHANGE


class VaccinationPayload(_Strict):
    type: Literal[EventType.VACCINATION] = EventType.VACCINATION
    vaccine_id: UUID
    dose_ml: float = Field(gt=0)


class WeightPayload(_Strict):
    type: Literal[EventType.WEIGHT] = EventType.WEIGHT
    kg: float = Field(gt=0)


class RemovalPayload(_Strict):
    type: Literal[EventType.REMOVAL] = EventType.REMOVAL
    reason: RemovalReason
    # Culled for reproductive problems ("Desechadas por problemas reproductivos"). None: nobody
    # said, which the KPI reports as no data rather than as "no".
    repro_cull: bool | None = None


EventPayload = Annotated[
    AltaPayload
    | HeatPayload
    | PregnancyCheckPayload
    | CalvingPayload
    | AbortionPayload
    | IllnessPayload
    | AccidentPayload
    | MedicalTreatmentPayload
    | TreatmentFollowupPayload
    | DietChangePayload
    | GroupChangePayload
    | VaccinationPayload
    | WeightPayload
    | RemovalPayload,
    Field(discriminator="type"),
]

_adapter: TypeAdapter[EventPayload] = TypeAdapter(EventPayload)


def validate_event_payload(event_type: EventType, payload: Mapping[str, Any]) -> EventPayload:
    """Parse `payload` as `event_type`'s model. Raises ValueError (ValidationError is one)."""
    tag = payload.get("type", event_type)
    if tag != event_type:
        raise ValueError(f"payload is tagged {tag}, not {event_type}")
    return _adapter.validate_python({**payload, "type": event_type})
