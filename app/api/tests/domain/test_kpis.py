"""The Básico KPIs on a small fixture herd, every expected value worked out by hand.

The report period P is March 2026; the previous period Q is the 31 days before it,
2026-01-29 to 2026-02-28. Each cow's comment says what she contributes.
"""

import datetime as dt
import uuid
from itertools import pairwise
from typing import Any

import pytest

from smartbell.domain.bands import Band, Better, KpiKey
from smartbell.domain.kpis import (
    AlertWindow,
    BasicReport,
    HerdAnimal,
    Period,
    Step,
    Unit,
    alt_edges,
    basic_report,
    basic_series,
    delta_pct,
)
from smartbell.domain.repro import AnimalFacts, EventFact
from smartbell.enums import (
    AlertKind,
    AnimalKind,
    DevelopmentStage,
    EventType,
    HeatOutcome,
    RemovalReason,
    ReproState,
    Sex,
)
from tests.domain.factories import SETTINGS, aborted, check, illness, served
from tests.domain.factories import calved as calved_at
from tests.domain.factories import followup as followup_at
from tests.domain.factories import heat as heat_at

D0 = dt.date(2026, 1, 1)  # The factories' day 0.
P = Period(dt.date(2026, 3, 1), dt.date(2026, 3, 31))
Q = Period(dt.date(2026, 1, 29), dt.date(2026, 2, 28))
ADULT = AnimalFacts(Sex.HEMBRA, dt.date(2021, 1, 1), DevelopmentStage.VACA_ADULTA)


def off(day: dt.date) -> int:
    return (day - D0).days


def d(text: str) -> dt.date:
    return dt.date.fromisoformat(text)


def serve(on: str) -> EventFact:
    return served(off(d(on)))


def heat(on: str) -> EventFact:
    return heat_at(off(d(on)), HeatOutcome.NOT_INSEMINATED)


def diagnosis(on: str, *, positive: bool) -> EventFact:
    return check(off(d(on)), positive=positive)


def calving(on: str) -> EventFact:
    return calved_at(off(d(on)))


def sick(on: str) -> EventFact:
    return illness(off(d(on)))


def cured(on: str) -> EventFact:
    return followup_at(off(d(on)))


def removal(on: str, reason: RemovalReason, **payload: Any) -> EventFact:
    return EventFact(EventType.REMOVAL, d(on), {"reason": reason, **payload})


def cow(
    name: str,
    registered: str,
    *events: EventFact,
    lactations: int | None = None,
    last_calving: str | None = None,
    facts: AnimalFacts = ADULT,
    kind: AnimalKind = AnimalKind.VACA,
) -> HerdAnimal:
    alta: dict[str, Any] = {"control_id": name, "sex": facts.sex, "birth_date": facts.birth_date}
    if lactations is not None:
        alta["lactation_number"] = lactations
    if last_calving is not None:
        alta["last_calving_date"] = last_calving
    return HerdAnimal(
        id=uuid.uuid5(uuid.NAMESPACE_OID, name),
        kind=kind,
        facts=facts,
        events=(EventFact(EventType.ALTA, d(registered), alta), *events),
        registered_on=d(registered),
    )


# A: declared calving 2025-02-15, calves again 2026-03-05 (interval 383 d). End of P: lact 3,
#    DIM 26, days open 26.
A = cow("A", "2025-03-01", calving("2026-03-05"), lactations=2, last_calving="2025-02-15")
# B: calved 2026-01-01. First heat at DIM 50 (Q); first service 2026-03-12 at 70 d (P), confirmed
#    pregnant 2026-03-30 (P). End of P: DIM 89, days open 70.
B = cow(
    "B",
    "2026-01-01",
    heat("2026-02-20"),
    serve("2026-03-12"),
    diagnosis("2026-03-30", positive=True),
    lactations=1,
    last_calving="2026-01-01",
)
# C: calved 2025-12-01. First service 2026-01-30 at 60 d (Q, and her first heat: DIM 60); returns
#    2026-02-20 (service 1 fails in Q, service 2); negative check 2026-03-27 (service 2 fails in
#    P); service 3 on 2026-03-28. End of P: DIM 120, days open 120.
C = cow(
    "C",
    "2025-12-01",
    serve("2026-01-30"),
    serve("2026-02-20"),
    diagnosis("2026-03-27", positive=False),
    serve("2026-03-28"),
    lactations=1,
    last_calving="2025-12-01",
)
# D: calved 2025-11-01. Services 2025-12-20 and 2026-01-10 (before Q); positive 2026-03-02: a
#    conception on her 2nd service, settled in P. End of P: DIM 150, days open 70.
D = cow(
    "D",
    "2025-11-01",
    serve("2025-12-20"),
    serve("2026-01-10"),
    diagnosis("2026-03-02", positive=True),
    lactations=1,
    last_calving="2025-11-01",
)
# E: calved 2025-10-01, lactation 3. Sick 2026-03-10 and still sick at the end of P. First service
#    2026-03-15 at 165 d. End of P: DIM 181, days open 181.
E = cow(
    "E",
    "2025-10-01",
    sick("2026-03-10"),
    serve("2026-03-15"),
    lactations=3,
    last_calving="2025-10-01",
)
# F: sick and cured in Q; culled to slaughter 2026-03-20 for reproductive problems (P).
F = cow(
    "F",
    "2025-09-01",
    sick("2026-02-10"),
    cured("2026-02-20"),
    removal("2026-03-20", RemovalReason.VENTA_RASTRO, repro_cull=True),
    lactations=2,
    last_calving="2025-09-01",
)
# G: died 2026-02-15 (Q), cause not asked: Q has no data for repro culls. Not in P.
G = cow("G", "2025-09-01", removal("2026-02-15", RemovalReason.MUERTE), lactations=1,
        last_calving="2025-09-01")  # fmt: skip
# I: heifer born 2023-06-01, served and confirmed in 2025, first calving 2026-03-03 at 1006 days
#    (33.0 months). End of P: lactation 1, DIM 28, days open 28.
I = cow(  # noqa: E741
    "I",
    "2023-06-01",
    serve("2025-05-25"),
    diagnosis("2025-07-05", positive=True),
    calving("2026-03-03"),
    facts=AnimalFacts(Sex.HEMBRA, d("2023-06-01")),
)
# J: calved 2025-12-15. First service 2026-02-10 at 57 d (Q; her first heat: DIM 57); negative
#    2026-03-18: her first service fails, settled in P. End of P: DIM 106, days open 106.
J = cow(
    "J",
    "2025-12-15",
    serve("2026-02-10"),
    diagnosis("2026-03-18", positive=False),
    lactations=1,
    last_calving="2025-12-15",
)
# H: a heifer served in P. Only in the VAQUILLA report.
H = cow(
    "H",
    "2024-03-01",
    serve("2026-03-10"),
    facts=AnimalFacts(Sex.HEMBRA, d("2024-03-01")),
    kind=AnimalKind.VAQUILLA,
)
# K: a bull, for the counters.
K = cow("K", "2024-01-01", facts=AnimalFacts(Sex.MACHO, d("2020-01-01")), kind=AnimalKind.TORO)
HERD = (A, B, C, D, E, F, G, I, J, H, K)


def window(animal: HerdAnimal, kind: AlertKind, start: str) -> AlertWindow:
    return AlertWindow(animal.id, kind, d(start))


WINDOWS = (
    # Heats expected in P: B (twice: a regenerated alert counts once), C, E, A, I = 5.
    window(B, AlertKind.HEAT, "2026-03-08"),
    window(B, AlertKind.HEAT, "2026-03-08"),
    window(C, AlertKind.HEAT, "2026-03-20"),
    window(E, AlertKind.HEAT, "2026-03-12"),
    window(A, AlertKind.HEAT, "2026-03-28"),
    window(I, AlertKind.HEAT, "2026-03-29"),
    window(H, AlertKind.HEAT, "2026-03-05"),  # A heifer's: not in the cows' report.
    # Heats expected in Q: D, C, J, B, E = 5.
    window(D, AlertKind.HEAT, "2026-02-05"),
    window(C, AlertKind.HEAT, "2026-02-18"),
    window(J, AlertKind.HEAT, "2026-02-08"),
    window(B, AlertKind.HEAT, "2026-02-19"),
    window(E, AlertKind.HEAT, "2026-02-26"),
    # Checks expected in P: D, C (B's falls in April).
    window(D, AlertKind.PREGNANCY_CHECK, "2026-03-01"),
    window(C, AlertKind.PREGNANCY_CHECK, "2026-03-25"),
    window(B, AlertKind.PREGNANCY_CHECK, "2026-04-15"),
    # Calvings expected in P: A, I.
    window(A, AlertKind.CALVING, "2026-03-02"),
    window(I, AlertKind.CALVING, "2026-03-01"),
)


def ids(*animals: HerdAnimal) -> set[uuid.UUID]:
    return {animal.id for animal in animals}


@pytest.fixture(scope="module")
def report() -> BasicReport:
    return basic_report(HERD, WINDOWS, SETTINGS, P)


def test_period_and_counters(report: BasicReport) -> None:
    assert report.previous_period == Q
    assert report.category is AnimalKind.VACA
    # End of P: A B C D E I J are cows (F and G are gone); H is a heifer; K a bull.
    counts = {AnimalKind.VACA: 7, AnimalKind.VAQUILLA: 1, AnimalKind.TORO: 1}
    assert report.category_counts == counts
    kpi = report[KpiKey.ANIMALS_IN_SYSTEM]
    assert (kpi.current.value, kpi.previous.value) == (7, 8)  # F was still there in Q.
    assert kpi.delta_pct == -12.5


def test_heats(report: BasicReport) -> None:
    heats = report[KpiKey.HEATS]
    # Observed heats in P: B, C and E's services. In Q: B's heat, C twice, J.
    assert (heats.current.value, heats.current.expected) == (3, 5)
    assert (heats.previous.value, heats.previous.expected) == (4, 5)
    assert set(heats.current.animal_ids) == ids(B, C, E)

    efficiency = report[KpiKey.HEAT_DETECTION_EFFICIENCY]
    assert efficiency.current.unit is Unit.PERCENT
    assert (efficiency.current.value, efficiency.previous.value) == (60.0, 80.0)
    assert efficiency.band is Band.BUENO  # 60 starts Bueno.
    assert efficiency.delta_pct == -25.0
    assert efficiency.better is Better.HIGHER

    early = report[KpiKey.HEATS_45_60_DIM]
    # No first heat in P falls at DIM 45-60 (E's is at 165); in Q B (50), C (60) and J (57).
    assert (early.current.value, early.previous.value) == (0, 3)
    assert early.delta_pct == -100.0


def test_pregnancy_row(report: BasicReport) -> None:
    checks = report[KpiKey.PREGNANCY_CHECKS]
    assert (checks.current.value, checks.current.expected) == (4, 2)
    assert set(checks.current.animal_ids) == ids(B, C, D, J)

    services = report[KpiKey.SERVICES_PERFORMED]
    # "services / confirmed heats": B, C (her 3rd), E in P.
    assert (services.current.value, services.current.expected) == (3, 3)
    assert services.previous.value == 3  # C twice and J.

    first = report[KpiKey.FIRST_SERVICE_CONCEPTION_RATE]
    # First services settled in P: B conceived, J didn't. In Q: C's failed.
    assert (first.current.value, first.previous.value) == (50.0, 0.0)
    assert first.band is Band.ACEPTABLE
    assert first.delta_pct is None  # No change can be computed from 0.
    assert set(first.current.animal_ids) == ids(B, J)

    per = report[KpiKey.SERVICES_PER_CONCEPTION]
    # Conceptions settled in P: B on her 1st service, D on her 2nd.
    assert (per.current.value, per.previous.value) == (1.5, None)
    assert per.band is Band.EXCELENTE
    counts = {b.label: (b.count, set(b.animal_ids)) for b in per.current.distribution}
    assert counts["1"] == (1, ids(B))
    assert counts["2"] == (1, ids(D))
    assert [b.label for b in per.current.distribution][-1] == ">8"


def test_calving_row(report: BasicReport) -> None:
    calvings = report[KpiKey.CALVINGS]
    assert (calvings.current.value, calvings.current.expected) == (2, 2)
    assert set(calvings.current.animal_ids) == ids(A, I)

    interval = report[KpiKey.CALVING_INTERVAL]
    assert (interval.current.value, interval.current.unit) == (383.0, Unit.DAYS)
    assert (interval.current.alt_value, interval.current.alt_unit) == (12.6, Unit.MONTHS)
    assert interval.band is Band.EXCELENTE
    assert interval.current.animal_ids == (A.id,)

    age = report[KpiKey.AGE_AT_FIRST_CALVING]
    assert (age.current.value, age.current.unit) == (33.0, Unit.MONTHS)
    assert (age.current.alt_value, age.current.alt_unit) == (2.8, Unit.YEARS)
    assert age.band is Band.MALO
    assert age.current.animal_ids == (I.id,)

    first = report[KpiKey.DAYS_TO_FIRST_SERVICE]
    # B at 70 d and E at 165 d in P; C at 60 and J at 57 in Q.
    assert (first.current.value, first.previous.value) == (117.5, 58.5)
    assert first.band is Band.MALO
    assert first.delta_pct == 100.9
    assert first.better is Better.LOWER
    bins = {b.label: set(b.animal_ids) for b in first.current.distribution}
    assert bins == {"<70": set(), "70-75": ids(B), "75-80": set(), "80-90": set(), ">90": ids(E)}


def test_sick_and_culled(report: BasicReport) -> None:
    sick = report[KpiKey.SICK]
    assert (sick.current.value, sick.current.expected) == (1, 1)  # E treated, E still waiting.
    assert (sick.previous.value, sick.previous.expected) == (1, 0)  # F treated and cured.

    culled = report[KpiKey.CULLED_TOTAL]
    assert (culled.current.value, culled.previous.value) == (1, 1)
    assert culled.current.animal_ids == (F.id,)
    assert culled.delta_pct == 0.0

    repro = report[KpiKey.CULLED_REPRO]
    assert repro.current.value == 1
    assert repro.current.animal_ids == (F.id,)
    assert repro.previous.value is None  # G's cause was never asked.
    assert repro.previous.reason == "sin_datos"


def test_herd_at_the_end_of_the_period(report: BasicReport) -> None:
    lactations = report[KpiKey.LACTATION_DISTRIBUTION]
    assert lactations.current.value == 7
    bins = {b.label: set(b.animal_ids) for b in lactations.current.distribution if b.count}
    assert bins == {"1": ids(B, C, D, I, J), "3": ids(A, E)}

    dim = report[KpiKey.DIM]
    # (26 + 89 + 120 + 150 + 181 + 28 + 106) / 7
    assert dim.current.value == 100.0
    ranges = {b.label: set(b.animal_ids) for b in dim.current.distribution}
    assert ranges == {
        "0-45": ids(A, I),
        "45-60": set(),
        "60-90": ids(B),
        "90-120": ids(J),
        "120-150": ids(C),
        "150+": ids(D, E),
    }

    days_open = report[KpiKey.DAYS_OPEN]
    # (26 + 70 + 120 + 70 + 181 + 28 + 106) / 7
    assert days_open.current.value == 85.9
    assert sum(b.count for b in days_open.current.distribution) == 7
    assert days_open.current.distribution[2].count == 2  # The two at 70: "60-90".


def test_changing_the_period_moves_values_and_deltas() -> None:
    february = basic_report(HERD, WINDOWS, SETTINGS, Q)
    march = basic_report(HERD, WINDOWS, SETTINGS, P)
    for key in KpiKey:
        assert february[key].current == march[key].previous, key
    assert february[KpiKey.HEATS].current.value == 4
    assert february[KpiKey.DAYS_TO_FIRST_SERVICE].current.value == 58.5
    # Only one period with every cow quiet: nothing to measure, so no band and no delta.
    quiet = basic_report(HERD, WINDOWS, SETTINGS, Period(d("2026-04-01"), d("2026-04-10")))
    assert quiet[KpiKey.HEAT_DETECTION_EFFICIENCY].current.value is None
    assert quiet[KpiKey.HEAT_DETECTION_EFFICIENCY].band is None
    assert quiet[KpiKey.HEATS].delta_pct == -100.0


def test_categories_filter_the_herd() -> None:
    heifers = basic_report(HERD, WINDOWS, SETTINGS, P, AnimalKind.VAQUILLA)
    assert heifers[KpiKey.SERVICES_PERFORMED].current.value == 1
    assert heifers[KpiKey.HEATS].current.expected == 1
    assert heifers[KpiKey.ANIMALS_IN_SYSTEM].current.value == 1
    bulls = basic_report(HERD, WINDOWS, SETTINGS, P, AnimalKind.TORO)
    assert bulls[KpiKey.ANIMALS_IN_SYSTEM].current.value == 1
    assert bulls[KpiKey.HEATS].current.value == 0


def test_a_cow_registered_later_is_not_in_earlier_periods() -> None:
    late = cow("L", "2026-03-15", lactations=1, last_calving="2026-01-01")
    report = basic_report((late,), (), SETTINGS, P)
    assert report[KpiKey.ANIMALS_IN_SYSTEM].current.value == 1
    assert report[KpiKey.ANIMALS_IN_SYSTEM].previous.value == 0


def test_period_previous_and_delta() -> None:
    assert Period(d("2026-03-01"), d("2026-03-01")).previous() == Period(
        d("2026-02-28"), d("2026-02-28")
    )
    with pytest.raises(ValueError):
        Period(d("2026-03-02"), d("2026-03-01"))
    assert delta_pct(5, 4) == 25.0
    assert delta_pct(None, 4) is None
    assert delta_pct(5, 0) is None


def test_windows_after_an_animal_left_are_not_expected() -> None:
    gone = cow("M", "2025-01-01", removal("2026-03-05", RemovalReason.VENTA_RASTRO), lactations=1)
    windows = (
        window(gone, AlertKind.HEAT, "2026-03-02"),  # Before she left: expected.
        window(gone, AlertKind.HEAT, "2026-03-18"),
        window(gone, AlertKind.CALVING, "2026-03-25"),
    )
    report = basic_report((gone,), windows, SETTINGS, P)
    assert report[KpiKey.HEATS].current.expected == 1
    assert report[KpiKey.CALVINGS].current.expected == 0


def test_a_logged_service_replaces_the_estimated_one_of_a_cow_registered_pregnant() -> None:
    facts = AnimalFacts(
        Sex.HEMBRA,
        d("2021-01-01"),
        DevelopmentStage.VACA_ADULTA,
        repro_stage=ReproState.GESTANTE,
        repro_stage_date=d("2026-03-20"),  # The diagnosis; no service date declared.
    )
    pregnant = cow(
        "N", "2026-03-20", serve("2026-02-01"), lactations=1, last_calving="2025-12-01",
        facts=facts,
    )  # fmt: skip
    march = basic_report((pregnant,), (), SETTINGS, P)
    assert march[KpiKey.FIRST_SERVICE_CONCEPTION_RATE].current.value == 100.0
    assert march[KpiKey.SERVICES_PER_CONCEPTION].current.value == 1.0
    february = basic_report((pregnant,), (), SETTINGS, Q)
    assert february[KpiKey.SERVICES_PERFORMED].current.value == 1
    assert february[KpiKey.DAYS_TO_FIRST_SERVICE].current.value == 62.0


def test_the_declared_calving_logged_again_is_not_a_zero_day_interval() -> None:
    again = cow("O", "2026-03-10", calving("2026-03-03"), lactations=2, last_calving="2026-03-03")
    report = basic_report((again,), (), SETTINGS, P)
    assert report[KpiKey.CALVING_INTERVAL].current.value is None
    assert report[KpiKey.CALVINGS].current.value == 0


def loss(on: str) -> EventFact:
    return aborted(off(d(on)))


def test_an_early_embryonic_death_is_a_failed_service_not_a_conception() -> None:
    # Served 2026-03-01, lost 24 days later: read as a negative check (§3.9).
    early = cow("R", "2025-12-01", serve("2026-03-01"), loss("2026-03-25"), lactations=1,
                last_calving="2025-12-01")  # fmt: skip
    report = basic_report((early,), (), SETTINGS, P)
    assert report[KpiKey.FIRST_SERVICE_CONCEPTION_RATE].current.value == 0.0
    assert report[KpiKey.SERVICES_PER_CONCEPTION].current.value is None
    assert report[KpiKey.CALVINGS].current.value == 0


def test_an_abortion_settles_its_service_as_conceived() -> None:
    # Served 2026-02-01, lost 52 days later, never checked: an abortion, so she had conceived.
    lost = cow("S", "2025-12-01", serve("2026-02-01"), loss("2026-03-25"), lactations=1,
               last_calving="2025-12-01")  # fmt: skip
    report = basic_report((lost,), (), SETTINGS, P)
    assert report[KpiKey.FIRST_SERVICE_CONCEPTION_RATE].current.value == 100.0
    assert report[KpiKey.CALVINGS].current.value == 0


def test_a_loss_at_260_days_or_more_counts_as_a_calving() -> None:
    # Served 2025-06-01 and confirmed; lost 2026-03-01, 273 days on: a calving anticipado.
    late = cow(
        "T", "2025-04-01", serve("2025-06-01"), diagnosis("2025-07-10", positive=True),
        loss("2026-03-01"), lactations=1, last_calving="2025-04-01",
    )  # fmt: skip
    report = basic_report((late,), (), SETTINGS, P)
    assert report[KpiKey.CALVINGS].current.value == 1
    assert report[KpiKey.CALVING_INTERVAL].current.value == 334.0
    assert report[KpiKey.DIM].current.value == 30.0


@pytest.mark.parametrize(
    ("start", "end", "step", "points", "second"),
    [
        ("2026-03-01", "2026-03-01", Step.DAY, 1, None),
        ("2026-03-01", "2026-03-14", Step.DAY, 14, "2026-03-02"),
        ("2026-03-01", "2026-03-15", Step.WEEK, 3, "2026-03-08"),
        ("2026-01-01", "2026-04-08", Step.WEEK, 14, "2026-01-08"),
        ("2026-01-01", "2026-04-09", Step.MONTH, 4, "2026-02-01"),
        ("2024-01-01", "2026-01-01", Step.MONTH, 25, "2024-02-01"),
        ("2025-11-20", "2026-03-31", Step.MONTH, 5, "2025-12-01"),
        ("2024-01-01", "2026-01-02", Step.QUARTER, 9, "2024-04-01"),
        # Seven years, starting inside a quarter: the most points a trend has.
        ("2018-12-31", "2026-01-04", Step.QUARTER, 30, "2019-01-01"),
    ],
)
def test_a_trend_cuts_the_period_whole(
    start: str, end: str, step: Step, points: int, second: str | None
) -> None:
    period = Period(d(start), d(end))
    found, parts = period.steps()
    assert (found, len(parts)) == (step, points)
    assert (parts[0].start, parts[-1].end) == (period.start, period.end)
    for before, after in pairwise(parts):
        assert after.start == before.end + dt.timedelta(days=1)
    if second:
        assert parts[1].start == d(second)


def test_a_trends_points_are_their_own_periods(report: BasicReport) -> None:
    series = basic_series(HERD, WINDOWS, SETTINGS, P)
    assert series.step is Step.WEEK
    assert [point.start.day for point in series.points] == [1, 8, 15, 22, 29]
    # Services: B on March 12, E on the 15th, C on the 28th.
    services = [kpis[KpiKey.SERVICES_PERFORMED].value for kpis in series.kpis]
    assert services == [0, 1, 1, 1, 0]
    assert sum(n or 0 for n in services) == report[KpiKey.SERVICES_PERFORMED].current.value
    # A calved on the 5th; no other calving in March had one before it.
    interval = [kpis[KpiKey.CALVING_INTERVAL].value for kpis in series.kpis]
    assert interval == [383.0, None, None, None, None]
    # The herd on each point's last day: F leaves on the 20th.
    herd = [kpis[KpiKey.ANIMALS_IN_SYSTEM].value for kpis in series.kpis]
    assert herd == [8, 8, 7, 7, 7]
    # The last point ends with the period, so it shows the herd the report shows.
    assert series.kpis[-1][KpiKey.DIM] == report[KpiKey.DIM].current
    for point, kpis in zip(series.points, series.kpis, strict=True):
        alone = basic_report(HERD, WINDOWS, SETTINGS, point)
        assert kpis == {kpi.key: kpi.current for kpi in alone.kpis}


def test_gauge_edges_in_the_toggles_second_unit() -> None:
    assert alt_edges(KpiKey.CALVING_INTERVAL) == (14.8, 14.3, 13.8)
    assert alt_edges(KpiKey.AGE_AT_FIRST_CALVING) == (2.2, 2.1, 2.0)
    assert alt_edges(KpiKey.DAYS_TO_FIRST_SERVICE) is None
    assert alt_edges(KpiKey.HEATS) is None


def test_a_trend_is_empty_until_there_is_a_herd() -> None:
    late = cow("L", "2026-03-15", lactations=1, last_calving="2026-01-01")
    series = basic_series((late,), WINDOWS, SETTINGS, P)
    herd = [kpis[KpiKey.ANIMALS_IN_SYSTEM].value for kpis in series.kpis]
    assert herd == [None, None, 1, 1, 1]
    heats = [(kpis[KpiKey.HEATS].value, kpis[KpiKey.HEATS].expected) for kpis in series.kpis]
    assert heats == [(None, None)] * 2 + [(0, 0)] * 3
