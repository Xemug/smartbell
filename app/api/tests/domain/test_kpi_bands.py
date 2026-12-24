"""Bands map values to Malo / Aceptable / Bueno / Excelente per alerts-dashboard-reports.md §3.4."""

import pytest

from smartbell.domain.bands import Band, KpiKey, band_for

M, A, B, E = Band.MALO, Band.ACEPTABLE, Band.BUENO, Band.EXCELENTE


@pytest.mark.parametrize(
    ("key", "value", "band"),
    [
        # "<45 Malo, 45-60 Aceptable, 60-75 Bueno, 75-95+ Excelente"
        (KpiKey.HEAT_DETECTION_EFFICIENCY, 44.9, M),
        (KpiKey.HEAT_DETECTION_EFFICIENCY, 45, A),
        (KpiKey.HEAT_DETECTION_EFFICIENCY, 59.9, A),
        (KpiKey.HEAT_DETECTION_EFFICIENCY, 60, B),
        (KpiKey.HEAT_DETECTION_EFFICIENCY, 74.9, B),
        (KpiKey.HEAT_DETECTION_EFFICIENCY, 75, E),
        (KpiKey.HEAT_DETECTION_EFFICIENCY, 120, E),
        # "<50 Malo, 50-55 Aceptable, 55-65 Bueno, 65-70+ Excelente"
        (KpiKey.FIRST_SERVICE_CONCEPTION_RATE, 49.9, M),
        (KpiKey.FIRST_SERVICE_CONCEPTION_RATE, 50, A),
        (KpiKey.FIRST_SERVICE_CONCEPTION_RATE, 55, B),
        (KpiKey.FIRST_SERVICE_CONCEPTION_RATE, 65, E),
        # Calving interval in days, lower is better: edges 420 / 435 / 450.
        (KpiKey.CALVING_INTERVAL, 395, E),
        (KpiKey.CALVING_INTERVAL, 420, E),
        (KpiKey.CALVING_INTERVAL, 420.1, B),
        (KpiKey.CALVING_INTERVAL, 435, B),
        (KpiKey.CALVING_INTERVAL, 450, A),
        (KpiKey.CALVING_INTERVAL, 450.1, M),
        # Age at first calving in months: 24 / 25 / 26.
        (KpiKey.AGE_AT_FIRST_CALVING, 24, E),
        (KpiKey.AGE_AT_FIRST_CALVING, 24.5, B),
        (KpiKey.AGE_AT_FIRST_CALVING, 25.5, A),
        (KpiKey.AGE_AT_FIRST_CALVING, 27, M),
        # Days calving to first service: 70 / 80 / 90.
        (KpiKey.DAYS_TO_FIRST_SERVICE, 65, E),
        (KpiKey.DAYS_TO_FIRST_SERVICE, 75, B),
        (KpiKey.DAYS_TO_FIRST_SERVICE, 90, A),
        (KpiKey.DAYS_TO_FIRST_SERVICE, 91, M),
        # Services per conception: 1.6 / 1.7 / 1.8 (the founder's 2019 screen, which draws 2 red).
        (KpiKey.SERVICES_PER_CONCEPTION, 1.6, E),
        (KpiKey.SERVICES_PER_CONCEPTION, 1.7, B),
        (KpiKey.SERVICES_PER_CONCEPTION, 1.8, A),
        (KpiKey.SERVICES_PER_CONCEPTION, 2, M),
    ],
)
def test_band_edges(key: KpiKey, value: float, band: Band) -> None:
    assert band_for(key, value) is band


def test_no_band_without_a_scale_or_a_value() -> None:
    assert band_for(KpiKey.HEATS, 4) is None
    assert band_for(KpiKey.HEAT_DETECTION_EFFICIENCY, None) is None
