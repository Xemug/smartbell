"""Shared Spanish (es-MX) words of the downloaded report (docs/roadmap/report-export.md).

Each KPI's label is next to its value, in `services.report_export.sections`. KPI labels name no
animal kind, since the report can be about cows, heifers or bulls.
"""

from smartbell.domain.bands import Band, KpiKey
from smartbell.domain.kpis import Unit
from smartbell.enums import AnimalKind

TITLE = "Reporte general"
NO_VALUE = "-"
NO_DATA = "Sin datos"

CATEGORIES: dict[AnimalKind, str] = {
    AnimalKind.VACA: "Vacas",
    AnimalKind.VAQUILLA: "Vaquillas",
    AnimalKind.TORO: "Toros",
}
BANDS: dict[Band, str] = {
    Band.MALO: "Malo",
    Band.ACEPTABLE: "Aceptable",
    Band.BUENO: "Bueno",
    Band.EXCELENTE: "Excelente",
}
UNITS: dict[Unit, str] = {
    Unit.COUNT: "",
    Unit.PERCENT: "%",
    Unit.DAYS: "días",
    Unit.MONTHS: "meses",
    Unit.YEARS: "años",
    Unit.RATIO: "",
}

DISTRIBUTIONS: dict[KpiKey, str] = {
    KpiKey.DIM: "Animales por DEL (días en leche)",
    KpiKey.LACTATION_DISTRIBUTION: "Animales por número de partos",
    KpiKey.SERVICES_PER_CONCEPTION: "Concepciones por número de servicios",
    KpiKey.DAYS_TO_FIRST_SERVICE: "Animales por días a primer servicio",
}
