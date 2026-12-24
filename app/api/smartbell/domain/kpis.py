"""The Básico report: every KPI of alerts-dashboard-reports.md §3.4 for a ranch, a period and an
animal category, with the previous period's value, the change and the band.

Pure, like the repro engine: the service loads the herd's events and alert windows, and this
module folds them. Every KPI is computed from events dated up to the period's end, so a past
period reads the same whatever was recorded later in time. Definitions agreed for each KPI are in
docs/roadmap/kpi-engine.md (Approach); the comments here only say how they are counted.
"""

import datetime as dt
import uuid
from collections import defaultdict
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field, replace
from enum import StrEnum
from typing import TypedDict

from smartbell.domain.bands import BETTER, SCALES, Band, Better, KpiKey, band_for
from smartbell.domain.repro import AnimalFacts, EventFact, ReproSettings, project
from smartbell.enums import (
    AlertKind,
    AnimalKind,
    EventType,
    HeatOutcome,
    LactationState,
    LossKind,
    PregnancyCheckResult,
    RemovalReason,
    ReproState,
)

DAYS_PER_MONTH = 30.44  # 365.25 / 12: the calving interval's and first calving's months view.
CULLING_REASONS = frozenset({RemovalReason.VENTA_RASTRO, RemovalReason.MUERTE})
NO_DATA = "sin_datos"

# Distribution buckets: (label, lowest value in it). Each bucket runs up to the next one's low.
DIM_RANGES = (
    ("0-45", 0),
    ("45-60", 45),
    ("60-90", 60),
    ("90-120", 90),
    ("120-150", 120),
    ("150+", 150),
)
FIRST_SERVICE_BINS = (("<70", 0), ("70-75", 70), ("75-80", 75), ("80-90", 80), (">90", 91))
SERVICE_COUNT_BINS = (*((str(n), n) for n in range(1, 9)), (">8", 9))
LACTATION_BINS = (*((str(n), n) for n in range(1, 9)), ("9+", 9))


class Unit(StrEnum):
    COUNT = "COUNT"
    PERCENT = "PERCENT"
    DAYS = "DAYS"
    MONTHS = "MONTHS"
    YEARS = "YEARS"
    RATIO = "RATIO"


# The toggles' second unit (Días → Meses, Meses → Años): how many of the first make one.
ALT_UNITS: dict[KpiKey, tuple[Unit, float]] = {
    KpiKey.CALVING_INTERVAL: (Unit.MONTHS, DAYS_PER_MONTH),
    KpiKey.AGE_AT_FIRST_CALVING: (Unit.YEARS, 12),
}


class Step(StrEnum):
    """How long each point of a trend is."""

    DAY = "DAY"
    WEEK = "WEEK"
    MONTH = "MONTH"
    QUARTER = "QUARTER"


@dataclass(frozen=True)
class Period:
    """Both ends included."""

    start: dt.date
    end: dt.date

    def __post_init__(self) -> None:
        if self.start > self.end:
            raise ValueError("a period starts on or before its end")

    def __contains__(self, day: object) -> bool:
        return isinstance(day, dt.date) and self.start <= day <= self.end

    @property
    def days(self) -> int:
        return (self.end - self.start).days + 1

    def previous(self) -> "Period":
        """The same number of days, ending the day before this one starts."""
        end = self.start - dt.timedelta(days=1)
        return Period(end - dt.timedelta(days=self.days - 1), end)

    def steps(self) -> tuple[Step, tuple["Period", ...]]:
        """The period cut into a trend's points, at most 30 whatever its length. Weeks count from
        its first day; months and quarters are the calendar's. The first and last can be short."""
        if self.days <= 14:
            step = Step.DAY
        elif self.days <= 7 * 14:
            step = Step.WEEK
        elif self.days <= 366 * 2:
            step = Step.MONTH
        else:
            step = Step.QUARTER
        parts = []
        start = self.start
        while start <= self.end:
            following = _next_step(start, step)
            parts.append(Period(start, min(following - dt.timedelta(days=1), self.end)))
            start = following
        return step, tuple(parts)


def _next_step(day: dt.date, step: Step) -> dt.date:
    if step in (Step.DAY, Step.WEEK):
        return day + dt.timedelta(days=1 if step is Step.DAY else 7)
    months = 1 if step is Step.MONTH else 3
    # The first month after `day`'s own month or quarter, counted from January of its year.
    month = ((day.month - 1) // months + 1) * months
    return dt.date(day.year + month // 12, month % 12 + 1, 1)


@dataclass(frozen=True)
class HerdAnimal:
    id: uuid.UUID
    kind: AnimalKind  # Today's. A heifer that calves is reported as a cow from then on.
    facts: AnimalFacts
    events: tuple[EventFact, ...]  # Every event of the animal, ALTA included, any order.
    registered_on: dt.date

    @property
    def in_herd_from(self) -> dt.date:
        """Registration, or the earliest event if one was logged with an earlier date."""
        return min([self.registered_on, *(event.occurred_on for event in self.events)])


@dataclass(frozen=True)
class AlertWindow:
    """An alert the engine opened: what the herd was "expected" to do (Esperados)."""

    animal_id: uuid.UUID
    kind: AlertKind
    window_start: dt.date


@dataclass(frozen=True)
class Measure:
    """One animal's own number behind an average, for the table that lists who it is made of."""

    animal_id: uuid.UUID
    value: float
    on: dt.date | None = None  # The service it counts, when it is one: a cow can have several.


@dataclass(frozen=True)
class Bucket:
    label: str
    count: int
    animal_ids: tuple[uuid.UUID, ...]
    measures: tuple[Measure, ...] = ()


@dataclass(frozen=True)
class Kpi:
    """One period's value. `expected` is the second number of a pair ("004 / 005"); `alt_value`
    the same value in the other unit of a toggle (Meses / Días)."""

    value: float | None
    unit: Unit
    animal_ids: tuple[uuid.UUID, ...] = ()
    expected: float | None = None
    alt_value: float | None = None
    alt_unit: Unit | None = None
    distribution: tuple[Bucket, ...] = ()
    reason: str | None = None  # Why `value` is None, when it isn't "nothing to measure".


@dataclass(frozen=True)
class KpiReport:
    key: KpiKey
    current: Kpi
    previous: Kpi
    band: Band | None
    delta_pct: float | None
    better: Better | None


@dataclass(frozen=True)
class BasicReport:
    period: Period
    previous_period: Period
    category: AnimalKind
    category_counts: dict[AnimalKind, int]
    kpis: tuple[KpiReport, ...]

    def __getitem__(self, key: KpiKey) -> KpiReport:
        return next(kpi for kpi in self.kpis if kpi.key is key)


# --- One animal's reproductive history -----------------------------------------------------------


@dataclass(frozen=True)
class _Service:
    on: dt.date
    number: int  # In the lactation (a heifer's: ever).
    days_from_calving: int | None
    seeded: bool = False  # Declared at registration, not logged: kept out of the service KPIs.


@dataclass(frozen=True)
class _Outcome:
    service: _Service
    conceived: bool
    settled_on: dt.date


@dataclass
class _History:
    """What the KPIs read from one animal's events, each with its date."""

    observed_heats: list[dt.date] = field(default_factory=list)
    first_heats_after_calving: list[tuple[dt.date, int]] = field(default_factory=list)
    services: list[_Service] = field(default_factory=list)
    outcomes: list[_Outcome] = field(default_factory=list)
    diagnoses: list[dt.date] = field(default_factory=list)  # Checks of a service, not re-checks.
    calvings: list[dt.date] = field(default_factory=list)
    calving_intervals: list[tuple[dt.date, int]] = field(default_factory=list)
    first_calving_age: tuple[dt.date, int] | None = None
    sick: list[dt.date] = field(default_factory=list)
    removed_on: dt.date | None = None
    culled_on: dt.date | None = None
    repro_cull: bool | None = None


def _ordered(events: Iterable[EventFact]) -> list[EventFact]:
    """The repro engine's order: ALTA first, then by date, then as recorded."""
    return sorted(
        events,
        key=lambda e: (e.type is not EventType.ALTA, e.occurred_on, e.created_at, e.id),
    )


def _history(animal: HerdAnimal, settings: ReproSettings) -> _History:
    events = _ordered(animal.events)
    alta = [e for e in events if e.type is EventType.ALTA]
    # The registration alone, folded: what was declared (lactations, last calving, a service).
    seed = project(animal.facts, alta, settings, animal.registered_on)
    # §3.9, each abortion's class as the repro engine reads it, from the service in force then.
    last_day = max((e.occurred_on for e in events), default=animal.registered_on)
    lost = any(e.type is EventType.ABORTION for e in events)
    losses = project(animal.facts, events, settings, last_day).losses if lost else {}
    out = _History()
    last_calving = seed.last_calving_date
    calved_before = seed.has_calved
    service_number = seed.service_number_in_lactation or 0
    heat_seen_since_calving = last_calving is None
    pending: _Service | None = None
    pregnant = seed.repro_state in (ReproState.GESTANTE, ReproState.SECA)
    # Registered pregnant with no service date: the engine estimates one, and a service logged by
    # the declared date replaces it (repro `estimated_until`). It conceived, settled that day.
    alta_payload = alta[0].payload if alta else {}
    declared_on = animal.facts.repro_stage_date
    estimated_until = (
        declared_on if pregnant and not alta_payload.get("last_service_date") else None
    )
    if seed.repro_state is ReproState.SERVIDA and seed.last_service_date is not None:
        pending = _Service(seed.last_service_date, service_number, None, seeded=True)

    def settle(on: dt.date, *, conceived: bool) -> None:
        nonlocal pending, pregnant
        if pending is not None:
            out.outcomes.append(_Outcome(pending, conceived, on))
            pending = None
        pregnant = conceived

    for event in events:
        on, payload = event.occurred_on, event.payload
        if event.type is EventType.HEAT:
            outcome = payload.get("outcome")
            if outcome == HeatOutcome.NOT_OBSERVED:
                continue
            out.observed_heats.append(on)
            if not heat_seen_since_calving and last_calving is not None:
                out.first_heats_after_calving.append((on, (on - last_calving).days))
                heat_seen_since_calving = True
            if pending is not None:
                settle(on, conceived=False)  # A return to heat: the service failed (§7.6).
            elif pregnant:
                inseminated = outcome == HeatOutcome.INSEMINATED
                if inseminated and estimated_until is not None and on <= estimated_until:
                    days = None if last_calving is None else (on - last_calving).days
                    service = _Service(on, 1, days)
                    out.services.append(service)
                    out.outcomes.append(_Outcome(service, True, estimated_until))
                    estimated_until = None
                continue  # Otherwise the engine flags it and keeps the pregnancy.
            if outcome == HeatOutcome.INSEMINATED:
                service_number += 1
                days = None if last_calving is None else (on - last_calving).days
                pending = _Service(on, service_number, days)
                out.services.append(pending)
        elif event.type is EventType.PREGNANCY_CHECK:
            positive = payload.get("result") == PregnancyCheckResult.POSITIVE
            if pending is not None:
                out.diagnoses.append(on)
                settle(on, conceived=positive)
            elif pregnant:
                pregnant = positive  # A re-check: not a diagnosis of a service.
            else:
                out.diagnoses.append(on)  # Unexpected (no service known), still a diagnosis.
        elif event.type is EventType.CALVING or losses.get(event.id) is LossKind.CALVING:
            # A loss at abortion_max_days or more is a calving anticipado (§3.9): it counts for
            # calvings, the calving interval, the first calving and the DIM that follow.
            if on == last_calving:
                continue  # The calving declared at registration, logged again.
            settle(on, conceived=True)
            out.calvings.append(on)
            if last_calving is not None:
                out.calving_intervals.append((on, (on - last_calving).days))
            elif not calved_before:
                out.first_calving_age = (on, (on - animal.facts.birth_date).days)
            last_calving, calved_before = on, True
            service_number, pregnant, heat_seen_since_calving = 0, False, False
        elif event.type is EventType.ABORTION:
            if losses.get(event.id) is LossKind.EARLY_EMBRYONIC_DEATH:
                # Read as a negative check (§3.9): the service did not conceive. Not a
                # diagnosis, since nobody checked her.
                settle(on, conceived=False)
            else:
                settle(on, conceived=True)  # She had conceived; the loss is counted elsewhere.
            pregnant = False
        elif event.type in (EventType.ILLNESS, EventType.ACCIDENT):
            out.sick.append(on)
        elif event.type is EventType.REMOVAL:
            out.removed_on = on
            if payload.get("reason") in CULLING_REASONS:
                out.culled_on = on
                cull = payload.get("repro_cull")
                out.repro_cull = cull if isinstance(cull, bool) else None
            break
    return out


# --- One period ----------------------------------------------------------------------------------


def _ids(items: Iterable[uuid.UUID]) -> tuple[uuid.UUID, ...]:
    return tuple(dict.fromkeys(items))


def _avg(values: Sequence[float]) -> float | None:
    return round(sum(values) / len(values), 1) if values else None


def _pct(part: int, whole: int) -> float | None:
    return round(100 * part / whole, 1) if whole else None


def _buckets(measures: Iterable[Measure], bins: Sequence[tuple[str, int]]) -> tuple[Bucket, ...]:
    grouped: dict[str, list[Measure]] = {label: [] for label, _ in bins}
    for measure in measures:
        label = next((label for label, low in reversed(bins) if measure.value >= low), None)
        if label is not None:
            grouped[label].append(measure)
    return tuple(
        Bucket(label, len(group), tuple(m.animal_id for m in group), tuple(group))
        for label, group in grouped.items()
    )


def _to(days: float | None, per: float) -> float | None:
    return None if days is None else round(days / per, 1)


class _Alternate(TypedDict):
    alt_value: float | None
    alt_unit: Unit


def _alternate(key: KpiKey, value: float | None) -> _Alternate:
    unit, per = ALT_UNITS[key]
    return {"alt_value": _to(value, per), "alt_unit": unit}


def alt_edges(key: KpiKey) -> tuple[float, float, float] | None:
    """The gauge's edges in the toggle's second unit."""
    if key not in ALT_UNITS or key not in SCALES:
        return None
    per = ALT_UNITS[key][1]
    malo, aceptable, bueno = SCALES[key].edges
    return round(malo / per, 1), round(aceptable / per, 1), round(bueno / per, 1)


class _PeriodView:
    def __init__(
        self,
        herd: Sequence[tuple[HerdAnimal, _History]],
        windows: Sequence[AlertWindow],
        settings: ReproSettings,
        period: Period,
    ) -> None:
        self.period = period
        self.settings = settings
        # In the herd at some point of the period: registered by its end, not gone before it.
        self.herd = [
            (animal, history)
            for animal, history in herd
            if animal.in_herd_from <= period.end
            and (history.removed_on is None or history.removed_on >= period.start)
        ]
        # An animal's windows count while she is in the herd: none after she left it.
        self.until = {animal.id: history.removed_on for animal, history in self.herd}
        self.windows = windows

    def _in(self, day: dt.date) -> bool:
        return day in self.period

    def _expected(self, kind: AlertKind) -> int:
        # One per animal and window, however often its alert was reopened or regenerated.
        keys = {
            (w.animal_id, w.window_start)
            for w in self.windows
            if w.kind is kind
            and w.animal_id in self.until
            and self._in(w.window_start)
            and not ((gone := self.until[w.animal_id]) is not None and w.window_start > gone)
        }
        return len(keys)

    def _dated(self, pick: Callable[[_History], Iterable[dt.date]]) -> list[uuid.UUID]:
        """One animal id per dated item of `pick` in the period (so duplicates mean "twice")."""
        return [a.id for a, h in self.herd for day in pick(h) if self._in(day)]

    def at_end(self) -> list[tuple[HerdAnimal, "_EndState"]]:
        """The animals still in the herd on the period's last day, folded as of that day."""
        rows = []
        for animal, history in self.herd:
            if history.removed_on is not None and history.removed_on <= self.period.end:
                continue
            end = self.period.end
            p = project(animal.facts, animal.events, self.settings, end)
            rows.append(
                (
                    animal,
                    _EndState(p.lactation_state, p.lactation_number, p.dim, p.days_open, p.is_sick),
                )
            )
        return rows

    def compute(self) -> dict[KpiKey, Kpi]:
        k: dict[KpiKey, Kpi] = {}
        end_rows = self.at_end()
        k[KpiKey.ANIMALS_IN_SYSTEM] = Kpi(
            len(end_rows), Unit.COUNT, tuple(a.id for a, _ in end_rows)
        )

        # Celo
        heats = self._dated(lambda h: h.observed_heats)
        expected_heats = self._expected(AlertKind.HEAT)
        k[KpiKey.HEATS] = Kpi(len(heats), Unit.COUNT, _ids(heats), expected=expected_heats)
        k[KpiKey.HEAT_DETECTION_EFFICIENCY] = Kpi(
            _pct(len(heats), expected_heats), Unit.PERCENT, _ids(heats)
        )
        early = [
            a.id
            for a, h in self.herd
            for day, dim in h.first_heats_after_calving
            if self._in(day) and 45 <= dim <= 60
        ]
        k[KpiKey.HEATS_45_60_DIM] = Kpi(len(early), Unit.COUNT, _ids(early))

        # Preñez
        checks = self._dated(lambda h: h.diagnoses)
        k[KpiKey.PREGNANCY_CHECKS] = Kpi(
            len(checks),
            Unit.COUNT,
            _ids(checks),
            expected=self._expected(AlertKind.PREGNANCY_CHECK),
        )
        services = self._dated(lambda h: (s.on for s in h.services))
        k[KpiKey.SERVICES_PERFORMED] = Kpi(
            len(services), Unit.COUNT, _ids(services), expected=len(heats)
        )
        settled = [
            (a.id, o)
            for a, h in self.herd
            for o in h.outcomes
            if self._in(o.settled_on) and not o.service.seeded
        ]
        firsts = [(i, o) for i, o in settled if o.service.number == 1]
        k[KpiKey.FIRST_SERVICE_CONCEPTION_RATE] = Kpi(
            _pct(sum(o.conceived for _, o in firsts), len(firsts)),
            Unit.PERCENT,
            _ids(i for i, _ in firsts),
        )
        conceptions = [
            Measure(i, o.service.number, o.service.on) for i, o in settled if o.conceived
        ]
        k[KpiKey.SERVICES_PER_CONCEPTION] = Kpi(
            _avg([m.value for m in conceptions]),
            Unit.RATIO,
            _ids(m.animal_id for m in conceptions),
            distribution=_buckets(conceptions, SERVICE_COUNT_BINS),
        )

        # Partos
        calvings = self._dated(lambda h: h.calvings)
        k[KpiKey.CALVINGS] = Kpi(
            len(calvings),
            Unit.COUNT,
            _ids(calvings),
            expected=self._expected(AlertKind.CALVING),
        )
        intervals = [
            (a.id, days) for a, h in self.herd for on, days in h.calving_intervals if self._in(on)
        ]
        interval = _avg([d for _, d in intervals])
        k[KpiKey.CALVING_INTERVAL] = Kpi(
            interval,
            Unit.DAYS,
            _ids(i for i, _ in intervals),
            **_alternate(KpiKey.CALVING_INTERVAL, interval),
        )
        ages = [
            (a.id, h.first_calving_age[1] / DAYS_PER_MONTH)
            for a, h in self.herd
            if h.first_calving_age is not None and self._in(h.first_calving_age[0])
        ]
        age = _avg([m for _, m in ages])
        k[KpiKey.AGE_AT_FIRST_CALVING] = Kpi(
            age,
            Unit.MONTHS,
            _ids(i for i, _ in ages),
            **_alternate(KpiKey.AGE_AT_FIRST_CALVING, age),
        )
        to_first = [
            Measure(a.id, s.days_from_calving, s.on)
            for a, h in self.herd
            for s in h.services
            if s.number == 1 and s.days_from_calving is not None and self._in(s.on)
        ]
        k[KpiKey.DAYS_TO_FIRST_SERVICE] = Kpi(
            _avg([m.value for m in to_first]),
            Unit.DAYS,
            _ids(m.animal_id for m in to_first),
            distribution=_buckets(to_first, FIRST_SERVICE_BINS),
        )

        # Enfermas
        treated = _ids(self._dated(lambda h: h.sick))
        waiting = tuple(a.id for a, end in end_rows if end.is_sick)
        k[KpiKey.SICK] = Kpi(len(treated), Unit.COUNT, treated, expected=len(waiting))
        culled = [
            (a.id, h.repro_cull)
            for a, h in self.herd
            if h.culled_on is not None and self._in(h.culled_on)
        ]
        k[KpiKey.CULLED_TOTAL] = Kpi(len(culled), Unit.COUNT, tuple(i for i, _ in culled))
        repro = tuple(i for i, cull in culled if cull)
        if culled and all(cull is None for _, cull in culled):
            k[KpiKey.CULLED_REPRO] = Kpi(None, Unit.COUNT, reason=NO_DATA)
        else:
            k[KpiKey.CULLED_REPRO] = Kpi(len(repro), Unit.COUNT, repro)

        # The herd on the last day
        lactations = [Measure(a.id, e.lactation_number) for a, e in end_rows if e.lactation_number]
        k[KpiKey.LACTATION_DISTRIBUTION] = Kpi(
            len(lactations),
            Unit.COUNT,
            tuple(m.animal_id for m in lactations),
            distribution=_buckets(lactations, LACTATION_BINS),
        )
        milking = [
            Measure(a.id, e.dim)
            for a, e in end_rows
            if e.lactation_state is LactationState.LACTANDO and e.dim is not None
        ]
        k[KpiKey.DIM] = Kpi(
            _avg([m.value for m in milking]),
            Unit.DAYS,
            tuple(m.animal_id for m in milking),
            distribution=_buckets(milking, DIM_RANGES),
        )
        open_days = [Measure(a.id, e.days_open) for a, e in end_rows if e.days_open is not None]
        k[KpiKey.DAYS_OPEN] = Kpi(
            _avg([m.value for m in open_days]),
            Unit.DAYS,
            tuple(m.animal_id for m in open_days),
            distribution=_buckets(open_days, DIM_RANGES),
        )
        return k


@dataclass(frozen=True)
class _EndState:
    lactation_state: LactationState | None
    lactation_number: int | None
    dim: int | None
    days_open: int | None
    is_sick: bool


# --- The report ----------------------------------------------------------------------------------


def delta_pct(current: float | None, previous: float | None) -> float | None:
    """(this period - previous) ÷ previous, in %. None when either is missing or previous is 0."""
    if current is None or not previous:
        return None
    return round(100 * (current - previous) / previous, 1)


def basic_report(
    animals: Iterable[HerdAnimal],
    windows: Iterable[AlertWindow],
    settings: ReproSettings,
    period: Period,
    category: AnimalKind = AnimalKind.VACA,
) -> BasicReport:
    """Every Básico KPI for `category` in `period`, against the period just before it."""
    animals = list(animals)
    histories = [(animal, _history(animal, settings)) for animal in animals]
    windows = list(windows)

    counts: dict[AnimalKind, int] = defaultdict(int)
    for animal, history in histories:
        gone = history.removed_on is not None and history.removed_on <= period.end
        if animal.in_herd_from <= period.end and not gone:
            counts[animal.kind] += 1

    herd = [(a, h) for a, h in histories if a.kind is category]
    previous_period = period.previous()
    current = _PeriodView(herd, windows, settings, period).compute()
    previous = _PeriodView(herd, windows, settings, previous_period).compute()
    kpis = tuple(
        KpiReport(
            key=key,
            current=current[key],
            previous=previous[key],
            band=band_for(key, current[key].value),
            delta_pct=delta_pct(current[key].value, previous[key].value),
            better=BETTER.get(key),
        )
        for key in KpiKey
    )
    return BasicReport(
        period=period,
        previous_period=previous_period,
        category=category,
        category_counts={
            kind: counts[kind] for kind in (AnimalKind.VACA, AnimalKind.VAQUILLA, AnimalKind.TORO)
        },
        kpis=kpis,
    )


@dataclass(frozen=True)
class BasicSeries:
    """The report's KPIs over time: `kpis[n]` holds each KPI's value in `points[n]` alone."""

    period: Period
    category: AnimalKind
    step: Step
    points: tuple[Period, ...]
    kpis: tuple[dict[KpiKey, Kpi], ...]


def basic_series(
    animals: Iterable[HerdAnimal],
    windows: Iterable[AlertWindow],
    settings: ReproSettings,
    period: Period,
    category: AnimalKind = AnimalKind.VACA,
) -> BasicSeries:
    """Every Básico KPI for `category` along `period`, each point counted as its own period. A point
    before the first animal was in the herd has no values: nobody was counting, which isn't zero."""
    herd = [(a, _history(a, settings)) for a in animals if a.kind is category]
    windows = list(windows)
    step, points = period.steps()
    since = min((animal.in_herd_from for animal, _ in herd), default=None)

    def values(point: Period) -> dict[KpiKey, Kpi]:
        kpis = _PeriodView(herd, windows, settings, point).compute()
        if since is not None and since <= point.end:
            return kpis
        return {key: replace(kpi, value=None, expected=None) for key, kpi in kpis.items()}

    return BasicSeries(
        period=period,
        category=category,
        step=step,
        points=points,
        kpis=tuple(values(point) for point in points),
    )
