"""Milk withdrawal (docs/domain-model.md §3.6, §3.14)."""

import datetime as dt
import re
from pathlib import Path

import pytest

from smartbell.domain.repro import EventFact, ReminderKind
from smartbell.domain.withdrawal import (
    HEAT_SYNC_WITHDRAWAL_DAYS,
    MAX_WITHDRAWAL_DAYS,
    WITHDRAWAL_DAYS_BY_KIND,
    WITHDRAWAL_DAYS_BY_TYPE,
    separates_milk,
    withdrawal_days,
    withdrawal_until,
)
from smartbell.enums import (
    DrugPresentation,
    EventType,
    HeatOutcome,
    MedicalTreatmentKind,
    TreatmentType,
)
from smartbell.schemas.events import Treatment
from tests.domain.factories import D0, calved, day, fact, followup, heat, illness, run, treatment

T = TreatmentType


def make(**fields: object) -> Treatment:
    return Treatment.model_validate(treatment(0, **fields))


@pytest.mark.parametrize(
    ("kind", "days"),
    [
        # Label values (docs/spikes/withdrawal-defaults.md, founder-approved 2026-12-09).
        (T.ANTIBIOTICO, 7),
        (T.ANTIBACTERIANO, 7),
        (T.ANTIMICROBIANO, 7),
        (T.CORTICOIDE, 4),
        (T.ANTIINFLAMATORIO, 3),
        (T.ANTIPARASITARIO, 42),
        (T.ANTISEPTICO, 3),
        (T.ANTIMICOTICO, 3),
    ],
)
def test_default_by_type(kind: TreatmentType, days: int) -> None:
    assert withdrawal_days(make(type=kind)) == days


def test_every_drug_but_surgery_has_its_own_default() -> None:
    assert set(WITHDRAWAL_DAYS_BY_TYPE) == set(T) - {T.QUIRURGICO}


def test_the_maximum_is_explicit_and_stays_42() -> None:
    # The safety net for "nothing known" is not derived from the table, so lowering a class can
    # never lower it.
    assert MAX_WITHDRAWAL_DAYS == 42


def test_surgery_with_no_drug_and_no_stated_value_gets_the_maximum() -> None:
    assert withdrawal_days(make(type=T.QUIRURGICO)) == MAX_WITHDRAWAL_DAYS


def test_surgery_takes_the_withdrawal_of_the_drug_given_with_it() -> None:
    assert withdrawal_days(make(type=T.QUIRURGICO, also_type=T.CORTICOIDE)) == 4
    assert withdrawal_days(make(type=T.QUIRURGICO, also_type=T.ANTIINFLAMATORIO)) == 3


def test_what_the_user_entered_wins() -> None:
    assert withdrawal_days(make(type=T.QUIRURGICO, withdrawal_days=7)) == 7
    assert withdrawal_days(make(type=T.CORTICOIDE, withdrawal_days=0)) == 0


def test_topical_has_no_restriction() -> None:
    assert withdrawal_days(make(presentation=DrugPresentation.TOPICO)) == 0


def test_heat_synchronisation_has_no_withdrawal() -> None:
    days = withdrawal_days(make(), MedicalTreatmentKind.SINCRONIZACION_CELO)

    assert days == 0


def test_a_stated_value_still_wins_over_heat_synchronisation() -> None:
    days = withdrawal_days(make(withdrawal_days=2), MedicalTreatmentKind.SINCRONIZACION_CELO)

    assert days == 2


def test_until_is_start_plus_duration_plus_withdrawal() -> None:
    assert withdrawal_until(make(duration_days=3, withdrawal_days=4)) == D0 + dt.timedelta(days=7)


def test_illness_always_separates_milk() -> None:
    assert separates_milk(EventType.ILLNESS, make(withdrawal_days=0)) is True


@pytest.mark.parametrize("event_type", [EventType.ACCIDENT, EventType.MEDICAL_TREATMENT])
def test_accident_and_treatment_separate_milk_only_if_affected(event_type: EventType) -> None:
    assert separates_milk(event_type, make(withdrawal_days=0)) is False
    assert separates_milk(event_type, make(withdrawal_days=1)) is True


def test_the_fold_applies_the_maximum_when_nothing_was_stated() -> None:
    projection = run(illness(10, type=T.QUIRURGICO), today=11)

    assert projection.milk_withdrawal_until == day(10 + 5 + 42)


def test_a_milder_later_drug_never_shortens_the_withdrawal() -> None:
    projection = run(illness(10, withdrawal_days=30), illness(12, withdrawal_days=1), today=13)

    assert projection.milk_withdrawal_until == day(45)


def test_a_changed_treatment_extends_the_withdrawal() -> None:
    projection = run(
        illness(10, withdrawal_days=2), followup(12, success=False, withdrawal_days=9), today=13
    )

    assert projection.milk_withdrawal_until == day(26)


def test_medical_treatment_uses_its_kind() -> None:
    event = fact(
        EventType.MEDICAL_TREATMENT,
        10,
        kind=MedicalTreatmentKind.SINCRONIZACION_CELO,
        treatment=treatment(10),
    )

    # A heat sync has no withdrawal on the label: the milk is never separated.
    assert run(event, today=11).milk_withdrawal_until is None


K = MedicalTreatmentKind


def by_kind(offset: int, kind: MedicalTreatmentKind, **fields: object) -> EventFact:
    """A medical treatment as the ID03 form sends it: no drug."""
    return fact(EventType.MEDICAL_TREATMENT, offset, kind=kind, start_date=day(offset), **fields)


@pytest.mark.parametrize(
    ("kind", "days"),
    [
        (K.SINCRONIZACION_CELO, 0),
        (K.HORMONAS_CRECIMIENTO, 0),
        (K.VACUNAS, 0),
        # No default: the product decides, so the form requires it; the API falls back to 42.
        (K.REDUCCION_LECHE, MAX_WITHDRAWAL_DAYS),
        (K.OTROS, MAX_WITHDRAWAL_DAYS),
    ],
)
def test_a_drugless_medical_treatment_defaults_by_kind(
    kind: MedicalTreatmentKind, days: int
) -> None:
    projection = run(calved(0), by_kind(50, kind), today=51)

    assert projection.milk_withdrawal_until == (day(50 + days) if days else None)


def test_a_drugless_medical_treatment_uses_the_days_entered() -> None:
    projection = run(calved(0), by_kind(50, K.VACUNAS, withdrawal_days=3), today=51)

    # Start + withdrawal: the form asks for no duration.
    assert projection.milk_withdrawal_until == day(53)


def test_zero_days_raise_no_milk_withdrawal_reminder() -> None:
    # §3.14: a medical treatment separates the milk only when the milk is affected.
    projection = run(calved(0), by_kind(50, K.OTROS, withdrawal_days=0), today=51)

    assert projection.milk_withdrawal_until is None
    assert all(r.kind is not ReminderKind.MILK_WITHDRAWAL for r in projection.reminders)


def test_a_drugless_treatment_never_shortens_an_earlier_withdrawal() -> None:
    projection = run(
        calved(0),
        illness(50, withdrawal_days=10),
        by_kind(52, K.OTROS, withdrawal_days=1),
        today=53,
    )

    assert projection.milk_withdrawal_until == day(65)


def test_a_change_of_treatment_still_follows_the_illness_after_a_vaccine() -> None:
    # A drugless treatment has nothing to change: the follow-up is still judged as the illness,
    # which always separates the milk (§3.14), even at 0 days.
    projection = run(
        calved(0),
        illness(50, withdrawal_days=0),
        by_kind(51, K.VACUNAS),
        followup(52, success=False, withdrawal_days=0, duration_days=3),
        today=53,
    )

    assert projection.milk_withdrawal_until == day(55)


def test_a_new_drug_after_a_drugless_treatment_separates_the_milk() -> None:
    projection = run(
        calved(0), by_kind(50, K.VACUNAS), followup(52, success=False, withdrawal_days=5), today=53
    )

    assert projection.milk_withdrawal_until == day(52 + 5 + 5)


def test_only_the_kinds_with_a_label_value_have_a_default() -> None:
    assert set(WITHDRAWAL_DAYS_BY_KIND) == set(K) - {K.REDUCCION_LECHE, K.OTROS}
    assert WITHDRAWAL_DAYS_BY_KIND[K.SINCRONIZACION_CELO] == HEAT_SYNC_WITHDRAWAL_DAYS


def test_an_empty_withdrawal_projects_from_the_new_defaults() -> None:
    # Events saved with no withdrawal_days re-project under the recalibrated table.
    projection = run(illness(10, type=T.ANTIBIOTICO), today=11)

    assert projection.milk_withdrawal_until == day(10 + 5 + 7)


def test_a_stored_withdrawal_is_kept_whatever_the_table_says() -> None:
    projection = run(illness(10, type=T.ANTIBIOTICO, withdrawal_days=10), today=11)

    assert projection.milk_withdrawal_until == day(10 + 5 + 10)


def test_heat_treatment_counts_for_the_milk() -> None:
    projection = run(calved(0), heat(50, HeatOutcome.DIRTY_MEDICATED), today=51)

    assert projection.milk_withdrawal_until == day(58)


def test_the_web_form_suggests_the_same_table() -> None:
    # The web mirrors §3.6 to pre-fill the form (treatment.ts). A drift would suggest one number
    # and project another when the value is left empty.
    source = (
        Path(__file__).resolve().parents[3] / "web/src/features/events/treatment/treatment.ts"
    ).read_text()
    table = re.search(r"WITHDRAWAL_BY_TYPE[^{]*\{(.*?)\};", source, re.S)
    assert table is not None
    web = {
        TreatmentType(name): int(days) for name, days in re.findall(r"(\w+): (\d+)", table.group(1))
    }
    assert web == WITHDRAWAL_DAYS_BY_TYPE

    def constant(name: str) -> int:
        found = re.search(rf"export const {name} = (\d+);", source)
        assert found is not None
        return int(found.group(1))

    assert constant("MAX_WITHDRAWAL_DAYS") == MAX_WITHDRAWAL_DAYS
    assert constant("HEAT_SYNC_WITHDRAWAL_DAYS") == HEAT_SYNC_WITHDRAWAL_DAYS


def test_the_web_form_suggests_the_same_kind_defaults() -> None:
    # The web mirrors the per-kind defaults (health.ts) and sends what it suggests: a drift would
    # store a number the engine would never default to.
    source = (
        Path(__file__).resolve().parents[3] / "web/src/features/events/health/health.ts"
    ).read_text()
    table = re.search(r"WITHDRAWAL_BY_KIND[^{]*\{(.*?)\};", source, re.S)
    assert table is not None
    named = {"HEAT_SYNC_WITHDRAWAL_DAYS": HEAT_SYNC_WITHDRAWAL_DAYS}
    web = {
        MedicalTreatmentKind(name): named[days] if days in named else int(days)
        for name, days in re.findall(r"(\w+): (\w+)", table.group(1))
    }
    assert web == WITHDRAWAL_DAYS_BY_KIND
