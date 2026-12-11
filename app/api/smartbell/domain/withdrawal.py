"""Milk withdrawal (docs/domain-model.md §3.6 and §3.14). Pure: no I/O, no clock."""

import datetime as dt

from smartbell.enums import DrugPresentation, EventType, MedicalTreatmentKind, TreatmentType
from smartbell.schemas.events import Treatment

# §3.6. Each value is the longest common label value for the class, in days after the last dose
# (docs/spikes/withdrawal-defaults.md, founder-approved 2026-12-09). The label or the vet's number
# always wins: these only apply when nobody says. They are drug facts, not ranch preferences, so
# they don't live in RanchSettings. QUIRURGICO has no value: the drug given with it decides.
WITHDRAWAL_DAYS_BY_TYPE = {
    TreatmentType.ANTIBIOTICO: 7,
    TreatmentType.ANTIBACTERIANO: 7,
    TreatmentType.ANTIMICROBIANO: 7,
    TreatmentType.CORTICOIDE: 4,
    TreatmentType.ANTIINFLAMATORIO: 3,
    TreatmentType.ANTIPARASITARIO: 42,
    TreatmentType.ANTISEPTICO: 3,
    TreatmentType.ANTIMICOTICO: 3,
}
# Heat-sync drugs (dinoprost, cloprostenol, GnRH, CIDR) carry no milk withdrawal on the label.
HEAT_SYNC_WITHDRAWAL_DAYS = 0
TOPICAL_WITHDRAWAL_DAYS = 0
# What applies when nothing is known (founder decision 2026-10-31). Explicit, not the table's max:
# lowering a class must never quietly lower the safety net.
MAX_WITHDRAWAL_DAYS = 42


def withdrawal_days(treatment: Treatment, medical_kind: MedicalTreatmentKind | None = None) -> int:
    """What the user entered, else the default for the treatment, else the maximum."""
    if treatment.withdrawal_days is not None:
        return treatment.withdrawal_days
    if medical_kind is MedicalTreatmentKind.SINCRONIZACION_CELO:
        return HEAT_SYNC_WITHDRAWAL_DAYS
    if treatment.presentation is DrugPresentation.TOPICO:
        return TOPICAL_WITHDRAWAL_DAYS
    # Surgery has no value of its own: the drug given with it decides.
    drug = treatment.also_type if treatment.type is TreatmentType.QUIRURGICO else None
    return WITHDRAWAL_DAYS_BY_TYPE.get(drug or treatment.type, MAX_WITHDRAWAL_DAYS)


def withdrawal_until(
    treatment: Treatment, medical_kind: MedicalTreatmentKind | None = None
) -> dt.date:
    """§3.6: treatment start + duration + withdrawal."""
    days = treatment.duration_days + withdrawal_days(treatment, medical_kind)
    return treatment.start_date + dt.timedelta(days=days)


def separates_milk(
    event_type: EventType,
    treatment: Treatment,
    medical_kind: MedicalTreatmentKind | None = None,
) -> bool:
    """§3.14: every illness; accidents and medical treatments only if the milk is affected."""
    return event_type is EventType.ILLNESS or withdrawal_days(treatment, medical_kind) > 0
