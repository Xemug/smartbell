"""GET /api/reports/basic/export: the Básico report as PDF and XLSX."""

import datetime as dt
import uuid
from io import BytesIO
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import AsyncClient, Response
from openpyxl import load_workbook
from pypdf import PdfReader
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.domain.bands import BETTER, KpiKey, band_for
from smartbell.domain.kpis import BasicReport, Bucket, Kpi, KpiReport, Period, Unit, delta_pct
from smartbell.enums import AnimalKind, Role
from smartbell.i18n.reports_es import DISTRIBUTIONS
from smartbell.models import Ranch
from smartbell.routes.animals import get_today
from smartbell.services import report_export
from smartbell.services.report_export import ReportFormat, filename, pdf, sections, xlsx
from tests.conftest import Account, RanchPair, add_member, sign_up

TODAY = dt.date(2026, 3, 31)
URL = "/api/reports/basic/export"


def make_report(**changes: Kpi) -> BasicReport:
    """Every KPI with its own value (1001, 1002, … in the enum's order), so none can hide."""
    kpis = []
    for n, key in enumerate(KpiKey):
        # Its own bars too: "dim-a" 1117, "dim-b" 2117, …
        buckets = (
            (Bucket(f"{key}-a", 1101 + n, ()), Bucket(f"{key}-b", 2101 + n, ()))
            if key in DISTRIBUTIONS
            else ()
        )
        now = changes.get(
            key.name, Kpi(1001 + n, Unit.COUNT, expected=2001 + n, distribution=buckets)
        )
        before = Kpi(1000, Unit.COUNT, expected=2000)
        kpis.append(
            KpiReport(
                key, now, before, band_for(key, now.value), delta_pct(now.value, 1000),
                BETTER.get(key),
            )
        )  # fmt: skip
    period = Period(dt.date(2026, 3, 1), TODAY)
    counts = {AnimalKind.VACA: 1234, AnimalKind.VAQUILLA: 56, AnimalKind.TORO: 7}
    return BasicReport(period, period.previous(), AnimalKind.VACA, counts, tuple(kpis))


def pdf_text(content: bytes) -> str:
    return "\n".join(page.extract_text() for page in PdfReader(BytesIO(content)).pages)


def rows(content: bytes, sheet: str = "Reporte") -> dict[Any, tuple[Any, ...]]:
    return {
        row[0]: row[1:]
        for row in load_workbook(BytesIO(content))[sheet].iter_rows(values_only=True)
    }


def test_both_files_contain_every_kpi() -> None:
    report = make_report()
    text = pdf_text(pdf("El Roble", report, TODAY))
    values = [row[0] for row in rows(xlsx("El Roble", report, TODAY)).values()]
    for kpi in report.kpis:
        assert kpi.current.value is not None
        assert f"{kpi.current.value:,.0f}" in text, kpi.key
        assert kpi.current.value in values, kpi.key
    for key in (KpiKey.HEATS, KpiKey.PREGNANCY_CHECKS, KpiKey.CALVINGS, KpiKey.SICK):
        expected = report[key].current.expected
        assert expected is not None
        assert f"{expected:,.0f}" in text, key
        assert expected in values, key


def test_each_label_shows_its_own_kpi() -> None:
    lines = [(line.label, line.value) for s in sections(make_report()) for line in s.lines]
    assert lines == [
        ("Celos estimados", 2002),
        ("Celos confirmados", 1002),
        ("Inseminaciones realizadas", 1006),
        ("Diagnósticos de gestación estimados", 2005),
        ("Diagnósticos de gestación realizados", 1005),
        ("Partos estimados", 2009),
        ("Partos confirmados", 1009),
        ("Intervalo entre partos", 1010),
        ("Edad al primer parto", 1011),
        ("Días entre parto y primer servicio", 1012),
        ("Tasa de concepción a primer servicio", 1007),
        ("Servicios por concepción (promedio)", 1008),
        ("Eficiencia de detección de celos", 1003),
        ("Celos entre 45 y 60 días postparto", 1004),
        ("Desechos por problemas reproductivos", 1015),
        ("Desechos por problemas reproductivos, % del total", 100.1),
        ("Animales en sistema", 1001),
        ("DEL promedio (días en leche)", 1017),
        ("Días abiertos", 1018),
        ("Animales con partos registrados", 1016),
        ("Animales enfermos tratados", 1013),
        ("Animales enfermos en espera", 2013),
        ("Desechos totales", 1014),
    ]


def test_the_pdf_draws_every_chart() -> None:
    text = pdf_text(pdf("R", make_report(), TODAY))
    assert "Estimados y confirmados" in text
    # Bar labels have no thousands comma, so these are the bars and not the tables.
    for bar in ("2002", "2005", "2009", "1002", "1005", "1009"):
        assert bar in text, bar
    for key, title in DISTRIBUTIONS.items():
        assert title in text
        for bucket in make_report()[key].current.distribution:
            assert bucket.label in text
            assert str(bucket.count) in text


def test_es_mx_formats_and_labels() -> None:
    report = make_report(
        CALVING_INTERVAL=Kpi(1467.25, Unit.DAYS, alt_value=48.2, alt_unit=Unit.MONTHS),
        CULLED_TOTAL=Kpi(4, Unit.COUNT),
        CULLED_REPRO=Kpi(1, Unit.COUNT),
        AGE_AT_FIRST_CALVING=Kpi(None, Unit.MONTHS),
    )
    content = pdf("Rancho Ñandú", report, TODAY)
    text = pdf_text(content)
    assert "Rancho Ñandú" in text
    assert "Periodo: 01/03/2026 a 31/03/2026" in text
    assert "1,234" in text  # Vacas.
    assert "1,467.2 días (48.2 meses)" in text
    assert "Malo" in text
    lines = {line.label: line for section in sections(report) for line in section.lines}
    assert lines["Desechos por problemas reproductivos, % del total"].value == 25.0

    sheet = load_workbook(BytesIO(xlsx("Rancho Ñandú", report, TODAY)))["Reporte"]
    assert sheet["B3"].value == dt.datetime(2026, 3, 1)
    assert sheet["B3"].number_format == "dd/mm/yyyy"
    by_label = rows(xlsx("Rancho Ñandú", report, TODAY))
    interval = by_label["Intervalo entre partos"]
    assert interval[:5] == (1467.25, "días", 48.2, "meses", 1000)
    assert interval[6] == "Malo"
    assert by_label["Edad al primer parto"][0] == "-"


def test_no_data_is_said_not_shown_as_zero() -> None:
    report = make_report(CULLED_REPRO=Kpi(None, Unit.COUNT, reason="sin_datos"))
    by_label = rows(xlsx("R", report, TODAY))
    assert by_label["Desechos por problemas reproductivos"][0] == "Sin datos"
    assert by_label["Desechos por problemas reproductivos, % del total"][0] == "Sin datos"
    assert "Sin datos" in pdf_text(pdf("R", report, TODAY))


def test_distributions() -> None:
    detail = load_workbook(BytesIO(xlsx("R", make_report(), TODAY)))["Distribuciones"]
    values = [row for row in detail.iter_rows(values_only=True)]
    assert [row for row in values if row[0]] == [
        ("Animales por DEL (días en leche)", "Cantidad"),
        ("dim-a", 1117),
        ("dim-b", 2117),
        ("Animales por número de partos", "Cantidad"),
        ("lactation_distribution-a", 1116),
        ("lactation_distribution-b", 2116),
        ("Concepciones por número de servicios", "Cantidad"),
        ("services_per_conception-a", 1108),
        ("services_per_conception-b", 2108),
        ("Animales por días a primer servicio", "Cantidad"),
        ("days_to_first_service-a", 1112),
        ("days_to_first_service-b", 2112),
    ]


@pytest.mark.parametrize(
    "name",
    [
        '=HYPERLINK("http://evil.test","x")',
        '<img src="http://evil.test/x.png"/> & </b><b>',
        "La \x07Vaca 🐄 牛",
        "W" * 120,
    ],
)
def test_a_hostile_ranch_name_is_only_text(name: str) -> None:
    printable = "".join(c for c in name if c.isprintable())
    cell = load_workbook(BytesIO(xlsx(name, make_report(), TODAY)))["Reporte"]["B2"]
    assert (cell.value, cell.data_type) == (printable, "s")
    text = pdf_text(pdf(name, make_report(), TODAY))
    if printable.isascii():
        assert printable.replace(" ", "") in "".join(text.split())


@pytest.mark.parametrize(
    ("ranch", "slug"), [("Rancho Ñandú / Núm. 2", "rancho-nandu-num-2"), ('"\r\n🐄', "rancho")]
)
def test_filename_is_safe_in_a_header(ranch: str, slug: str) -> None:
    name = filename(ranch, make_report(), ReportFormat.XLS)
    assert name == f"reporte-{slug}-2026-03-01-a-2026-03-31.xlsx"


# --- The endpoint ---------------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def pinned_today(tenant_app: FastAPI) -> None:
    tenant_app.dependency_overrides[get_today] = lambda: TODAY


@pytest.fixture
async def owner(tenant_api: AsyncClient) -> Account:
    return await sign_up(tenant_api, "owner")


async def download(
    api: AsyncClient, account: Account, ranch: uuid.UUID | None = None, **params: str
) -> Response:
    return await api.get(URL, headers=account.headers(ranch), params=params)


async def feed(api: AsyncClient, account: Account) -> list[dict[str, Any]]:
    response = await api.get(
        "/api/history", headers=account.headers(), params={"category": "REPORTES"}
    )
    assert response.status_code == 200, response.text
    items: list[dict[str, Any]] = response.json()["items"]
    return items


async def test_download_and_history(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    ranch = await tenant_db.get_one(Ranch, owner.ranch_id)
    ranch.name = "El Roble"
    await tenant_db.commit()
    cow = {"control_id": "0001", "birth_date": "2021-01-01", "lactation_number": 1,
           "last_calving_date": "2026-01-01"}  # fmt: skip
    added = await tenant_api.post("/api/animals", headers=owner.headers(), json=cow)
    assert added.status_code == 201, added.text

    response = await download(tenant_api, owner, format="pdf")
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["content-disposition"] == (
        'attachment; filename="reporte-el-roble-2026-03-01-a-2026-03-31.pdf"'
    )
    text = pdf_text(response.content)
    assert "El Roble" in text
    assert "89.0 días" in text  # Her DEL on March 31.

    response = await download(tenant_api, owner, format="xls", start="2026-02-01", end="2026-02-28")
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == ReportFormat.XLS.media_type
    assert response.headers["content-disposition"].endswith('2026-02-01-a-2026-02-28.xlsx"')
    assert rows(response.content)["Vacas"][0] == 0  # Registered on March 31.

    items = await feed(tenant_api, owner)
    assert [item["text"] for item in items] == [
        "Descargó el reporte general del periodo 01/02/2026 a 28/02/2026",
        "Descargó el reporte general del periodo 01/03/2026 a 31/03/2026",
    ]
    assert items[0]["event_key"] == "REPORT_DOWNLOADED"
    assert items[0]["user"]["id"] == str(owner.user_id)


@pytest.mark.parametrize("category", ["VACA", "VAQUILLA", "TORO"])
@pytest.mark.parametrize("fmt", ["pdf", "xls"])
async def test_an_empty_herd_still_downloads(
    tenant_api: AsyncClient, owner: Account, fmt: str, category: str
) -> None:
    response = await download(tenant_api, owner, format=fmt, category=category)
    assert response.status_code == 200, response.text


@pytest.mark.parametrize(
    ("params", "field"),
    [
        ({}, "format"),
        ({"format": "docx"}, "format"),
        ({"format": "pdf", "end": "2026-04-01"}, "end"),
        ({"format": "pdf", "category": "NOVILLO"}, "category"),
    ],
)
async def test_a_refused_download_writes_no_history(
    tenant_api: AsyncClient, owner: Account, params: dict[str, str], field: str
) -> None:
    response = await tenant_api.get(URL, headers=owner.headers(), params=params)
    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["query", field]
    assert await feed(tenant_api, owner) == []


async def test_a_file_that_fails_to_draw_writes_no_history(
    tenant_api: AsyncClient, owner: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(*_: object) -> bytes:
        raise RuntimeError("no file")

    monkeypatch.setattr(report_export, "render", broken)
    with pytest.raises(RuntimeError, match="no file"):
        await download(tenant_api, owner, format="pdf")
    assert await feed(tenant_api, owner) == []


async def test_who_may_download(
    tenant_api: AsyncClient, tenant_db: AsyncSession, ranch_pair: RanchPair
) -> None:
    ranch = ranch_pair.ranch_a
    tecnico = await sign_up(tenant_api, "tecnico")
    await add_member(tenant_db, tecnico, ranch, Role.TECNICO_CAMPO)
    assert (await download(tenant_api, ranch_pair.member_a, ranch, format="xls")).status_code == 200
    # §7.8: a Técnico de campo sees reports but can't download them.
    viewed = await tenant_api.get("/api/reports/basic", headers=tecnico.headers(ranch))
    assert viewed.status_code == 200
    assert (await download(tenant_api, tecnico, ranch, format="xls")).status_code == 403
    assert (await download(tenant_api, ranch_pair.member_b, ranch, format="xls")).status_code == 403
