"""Benchmark bands of the Básico report KPIs (alerts-dashboard-reports.md §3.4).

Only the KPIs §3.4 draws a gauge for have a scale. Where §3.4 gives tick marks instead of ranges,
the three ticks nearest the good end are the band edges (docs/roadmap/kpi-engine.md, Approach).
Services per conception reads its ticks from the founder's 2019 screen (W 1148:42886), since §3.4
shows the first-service gauge pasted in by mistake (§5 question 5).
"""

from dataclasses import dataclass
from enum import StrEnum


class Band(StrEnum):
    MALO = "MALO"
    ACEPTABLE = "ACEPTABLE"
    BUENO = "BUENO"
    EXCELENTE = "EXCELENTE"


class Better(StrEnum):
    """Which way a KPI improves, so a client can colour "Mejora en el periodo" ▲/▼."""

    HIGHER = "HIGHER"
    LOWER = "LOWER"


class KpiKey(StrEnum):
    """The Básico KPIs, in the order the report draws them. Stable: clients key on these."""

    ANIMALS_IN_SYSTEM = "animals_in_system"
    HEATS = "heats"
    HEAT_DETECTION_EFFICIENCY = "heat_detection_efficiency"
    HEATS_45_60_DIM = "heats_45_60_dim"
    PREGNANCY_CHECKS = "pregnancy_checks"
    SERVICES_PERFORMED = "services_performed"
    FIRST_SERVICE_CONCEPTION_RATE = "first_service_conception_rate"
    SERVICES_PER_CONCEPTION = "services_per_conception"
    CALVINGS = "calvings"
    CALVING_INTERVAL = "calving_interval"
    AGE_AT_FIRST_CALVING = "age_at_first_calving"
    DAYS_TO_FIRST_SERVICE = "days_to_first_service"
    SICK = "sick"
    CULLED_TOTAL = "culled_total"
    CULLED_REPRO = "culled_repro"
    LACTATION_DISTRIBUTION = "lactation_distribution"
    DIM = "dim"
    DAYS_OPEN = "days_open"


@dataclass(frozen=True)
class Scale:
    """Three edges between the four bands, listed from the bad end to the good end.

    Higher is better: below edges[0] is MALO, below edges[1] ACEPTABLE, below edges[2] BUENO,
    else EXCELENTE (§3.4 writes "45-60 Aceptable, 60-75 Bueno": an edge starts the better band).
    Lower is better: above edges[0] is MALO, above edges[1] ACEPTABLE, above edges[2] BUENO,
    else EXCELENTE (an edge itself is in the better band).
    """

    better: Better
    edges: tuple[float, float, float]

    def band(self, value: float) -> Band:
        malo, aceptable, bueno = self.edges
        if self.better is Better.HIGHER:
            if value < malo:
                return Band.MALO
            if value < aceptable:
                return Band.ACEPTABLE
            return Band.BUENO if value < bueno else Band.EXCELENTE
        if value > malo:
            return Band.MALO
        if value > aceptable:
            return Band.ACEPTABLE
        return Band.BUENO if value > bueno else Band.EXCELENTE


SCALES: dict[KpiKey, Scale] = {
    # "<45 Malo, 45-60 Aceptable, 60-75 Bueno, 75-95+ Excelente"
    KpiKey.HEAT_DETECTION_EFFICIENCY: Scale(Better.HIGHER, (45, 60, 75)),
    # "<50 Malo, 50-55 Aceptable, 55-65 Bueno, 65-70+ Excelente"
    KpiKey.FIRST_SERVICE_CONCEPTION_RATE: Scale(Better.HIGHER, (50, 55, 65)),
    # Days axis 395-480, ticks 420/435/450/465, lower is better. Judged in days in either view.
    KpiKey.CALVING_INTERVAL: Scale(Better.LOWER, (450, 435, 420)),
    # Months, ticks 27/26/25/24, lower is better. Judged in months in either view.
    KpiKey.AGE_AT_FIRST_CALVING: Scale(Better.LOWER, (26, 25, 24)),
    # Ticks 90/80/70, lower is better.
    KpiKey.DAYS_TO_FIRST_SERVICE: Scale(Better.LOWER, (90, 80, 70)),
    # Services, ticks 2/1.8/1.7/1.6, lower is better: that screen draws 2.0 as Malo.
    KpiKey.SERVICES_PER_CONCEPTION: Scale(Better.LOWER, (1.8, 1.7, 1.6)),
}

# Direction of improvement, for the delta's arrow. A plain count with no good direction (heats
# confirmed, calvings, animals in the system) has none.
BETTER: dict[KpiKey, Better] = {
    **{key: scale.better for key, scale in SCALES.items()},
    KpiKey.CULLED_TOTAL: Better.LOWER,
    KpiKey.CULLED_REPRO: Better.LOWER,
    KpiKey.DAYS_OPEN: Better.LOWER,
}


def band_for(key: KpiKey, value: float | None) -> Band | None:
    scale = SCALES.get(key)
    if scale is None or value is None:
        return None
    return scale.band(value)
