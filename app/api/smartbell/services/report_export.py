"""The Básico report as a file: PDF with charts (reportlab) and XLSX (openpyxl).

Pure rendering of a `BasicReport`. Both formats draw the same rows (`sections`), in the order of
spec 1091:41924. The ranch's name is the only text a user typed: it is escaped where reportlab
reads markup (an <img> would be fetched) and written as text, never as a formula, in the XLSX.
"""

import datetime as dt
import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass
from enum import StrEnum
from io import BytesIO
from typing import Any
from xml.sax.saxutils import escape

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.worksheet.worksheet import Worksheet
from reportlab.graphics.charts.barcharts import VerticalBarChart
from reportlab.graphics.charts.legends import Legend
from reportlab.graphics.shapes import Drawing
from reportlab.lib.colors import HexColor, white
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import cm
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import (
    BaseDocTemplate,
    Flowable,
    KeepTogether,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from smartbell.domain.bands import Band, KpiKey
from smartbell.domain.kpis import BasicReport, Bucket, Kpi, Unit, delta_pct
from smartbell.i18n.reports_es import (
    BANDS,
    CATEGORIES,
    DISTRIBUTIONS,
    NO_DATA,
    NO_VALUE,
    TITLE,
    UNITS,
)


class ReportFormat(StrEnum):
    PDF = "pdf"
    XLS = "xls"

    @property
    def extension(self) -> str:
        return "pdf" if self is ReportFormat.PDF else "xlsx"

    @property
    def media_type(self) -> str:
        if self is ReportFormat.PDF:
            return "application/pdf"
        return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


# --- What both formats show ----------------------------------------------------------------------


@dataclass(frozen=True)
class Line:
    label: str
    value: float | None
    unit: Unit
    previous: float | None
    delta: float | None
    band: Band | None = None
    alt_value: float | None = None
    alt_unit: Unit | None = None
    reason: str | None = None


@dataclass(frozen=True)
class Section:
    title: str
    lines: tuple[Line, ...]


def sections(report: BasicReport) -> list[Section]:
    """Every Básico KPI: the spec's two sections, then the KPIs those leave out."""
    K = KpiKey

    def value(key: KpiKey, label: str) -> Line:
        kpi = report[key]
        now = kpi.current
        return Line(
            label, now.value, now.unit, kpi.previous.value, kpi.delta_pct, kpi.band,
            now.alt_value, now.alt_unit, now.reason,
        )  # fmt: skip

    def expected(key: KpiKey, label: str) -> Line:
        now, before = report[key].current.expected, report[key].previous.expected
        return Line(label, now, Unit.COUNT, before, delta_pct(now, before))

    def repro_share() -> Line:
        """The spec shows the reproductive culls as a % of all culls."""
        repro, total = report[K.CULLED_REPRO], report[K.CULLED_TOTAL]
        now = _share(repro.current, total.current)
        before = _share(repro.previous, total.previous)
        label = "Desechos por problemas reproductivos, % del total"
        return Line(
            label, now, Unit.PERCENT, before, delta_pct(now, before), reason=repro.current.reason
        )

    return [
        Section(
            "Actividad del periodo",
            (
                expected(K.HEATS, "Celos estimados"),
                value(K.HEATS, "Celos confirmados"),
                value(K.SERVICES_PERFORMED, "Inseminaciones realizadas"),
                expected(K.PREGNANCY_CHECKS, "Diagnósticos de gestación estimados"),
                value(K.PREGNANCY_CHECKS, "Diagnósticos de gestación realizados"),
                expected(K.CALVINGS, "Partos estimados"),
                value(K.CALVINGS, "Partos confirmados"),
            ),
        ),
        Section(
            "Indicadores de reproducción",
            (
                value(K.CALVING_INTERVAL, "Intervalo entre partos"),
                value(K.AGE_AT_FIRST_CALVING, "Edad al primer parto"),
                value(K.DAYS_TO_FIRST_SERVICE, "Días entre parto y primer servicio"),
                value(K.FIRST_SERVICE_CONCEPTION_RATE, "Tasa de concepción a primer servicio"),
                value(K.SERVICES_PER_CONCEPTION, "Servicios por concepción (promedio)"),
                value(K.HEAT_DETECTION_EFFICIENCY, "Eficiencia de detección de celos"),
                value(K.HEATS_45_60_DIM, "Celos entre 45 y 60 días postparto"),
                value(K.CULLED_REPRO, "Desechos por problemas reproductivos"),
                repro_share(),
            ),
        ),
        Section(
            "Salud y hato",
            (
                value(K.ANIMALS_IN_SYSTEM, "Animales en sistema"),
                value(K.DIM, "DEL promedio (días en leche)"),
                value(K.DAYS_OPEN, "Días abiertos"),
                value(K.LACTATION_DISTRIBUTION, "Animales con partos registrados"),
                value(K.SICK, "Animales enfermos tratados"),
                expected(K.SICK, "Animales enfermos en espera"),
                value(K.CULLED_TOTAL, "Desechos totales"),
            ),
        ),
    ]


def _share(part: Kpi, whole: Kpi) -> float | None:
    if part.value is None or not whole.value:
        return None
    return round(100 * part.value / whole.value, 1)


def period_text(report: BasicReport) -> str:
    return f"{_date(report.period.start)} a {_date(report.period.end)}"


def filename(ranch: str, report: BasicReport, fmt: ReportFormat) -> str:
    """ASCII only, so it needs no encoding in the Content-Disposition header."""
    plain = unicodedata.normalize("NFKD", ranch).encode("ascii", "ignore").decode().lower()
    slug = re.sub(r"[^a-z0-9]+", "-", plain).strip("-") or "rancho"
    return f"reporte-{slug}-{report.period.start}-a-{report.period.end}.{fmt.extension}"


def render(ranch: str, report: BasicReport, fmt: ReportFormat, today: dt.date) -> bytes:
    draw = pdf if fmt is ReportFormat.PDF else xlsx
    return draw(ranch, report, today)


# --- es-MX formats: 1,234.5 and dd/mm/aaaa -------------------------------------------------------


def _date(day: dt.date) -> str:
    return day.strftime("%d/%m/%Y")


def _number(value: float, unit: Unit) -> str:
    text = f"{value:,.0f}" if unit is Unit.COUNT else f"{value:,.1f}"
    return f"{text} {UNITS[unit]}".rstrip()


def _value(line: Line) -> str:
    if line.value is None:
        return NO_DATA if line.reason else NO_VALUE
    text = _number(line.value, line.unit)
    if line.alt_value is not None and line.alt_unit is not None:
        text += f" ({_number(line.alt_value, line.alt_unit)})"
    return text


# --- PDF -----------------------------------------------------------------------------------------

# Design tokens (app/web/src/styles/tokens.json).
PRIMARY = HexColor("#1460AA")
SECONDARY = HexColor("#57A7F5")
TEXT = HexColor("#333333")
MUTED = HexColor("#666666")
RULE = HexColor("#E2E2E2")
BAND_COLORS = {
    Band.MALO: HexColor("#EB004E"),
    Band.ACEPTABLE: HexColor("#FF7B01"),
    Band.BUENO: HexColor("#369A73"),
    Band.EXCELENTE: HexColor("#369A73"),
}

_BODY = ParagraphStyle("body", fontName="Helvetica", fontSize=9, leading=12, textColor=TEXT)
_TITLE = ParagraphStyle(
    "title", _BODY, fontName="Helvetica-Bold", fontSize=18, leading=23, textColor=PRIMARY
)
_HEADING = ParagraphStyle(
    "heading", _BODY, fontName="Helvetica-Bold", fontSize=12, leading=16, textColor=PRIMARY,
    spaceBefore=12, spaceAfter=4,
)  # fmt: skip
_COLUMNS = (7.4 * cm, 4.2 * cm, 3 * cm, 1.9 * cm, 2 * cm)
_WIDTH = sum(_COLUMNS)
_CHART_HEIGHT = 3.7 * cm  # All five charts fit on one page.


def pdf(ranch: str, report: BasicReport, today: dt.date) -> bytes:
    out = BytesIO()
    doc = SimpleDocTemplate(
        out, pagesize=letter, title=f"{TITLE} {period_text(report)}", author="Smartbell",
        leftMargin=1.5 * cm, rightMargin=1.5 * cm, topMargin=1.5 * cm, bottomMargin=1.8 * cm,
    )  # fmt: skip
    # Only Windows-1252, which Helvetica has: most others (emoji, CJK) print as a black box.
    name = "".join(c for c in ranch if c.isprintable()).encode("cp1252", "ignore").decode("cp1252")
    story: list[Flowable] = [
        Paragraph(TITLE, _TITLE),
        Paragraph(f"<b>{escape(name)}</b>", _BODY),
        Paragraph(f"Periodo: {period_text(report)}", _BODY),
        Paragraph(f"Categoría: {CATEGORIES[report.category]}", _BODY),
        Paragraph(f"Generado el {_date(today)}", _BODY),
        Spacer(1, 10),
        _summary(report),
    ]
    for section in sections(report):
        story.append(KeepTogether([Paragraph(section.title, _HEADING), _lines_table(section)]))
    story.append(KeepTogether([Paragraph("Estimados y confirmados", _HEADING), _pairs(report)]))
    for key, title in DISTRIBUTIONS.items():
        buckets = report[key].current.distribution
        chart = _bars(buckets) if any(b.count for b in buckets) else Paragraph(NO_DATA, _BODY)
        story.append(KeepTogether([Paragraph(title, _HEADING), chart]))
    doc.build(story, onFirstPage=_footer, onLaterPages=_footer)
    return out.getvalue()


def _footer(canvas: Canvas, doc: BaseDocTemplate) -> None:
    canvas.saveState()
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(MUTED)
    canvas.drawString(1.5 * cm, 1 * cm, "Smartbell")
    canvas.drawRightString(letter[0] - 1.5 * cm, 1 * cm, f"Página {doc.page}")
    canvas.restoreState()


def _header_figures(report: BasicReport) -> list[tuple[str, float | None, Unit]]:
    """The spec's header, plus Toros: the herd's animals by kind, and the category's DEL."""
    counts = report.category_counts
    dim = report[KpiKey.DIM].current
    return [
        *((label, counts[kind], Unit.COUNT) for kind, label in CATEGORIES.items()),
        ("DEL promedio", dim.value, dim.unit),
    ]


def _summary(report: BasicReport) -> Table:
    figures = _header_figures(report)
    values = [NO_VALUE if v is None else _number(v, unit) for _, v, unit in figures]
    table = Table([values, [label for label, _, _ in figures]], colWidths=[_WIDTH / 4] * 4)
    table.setStyle(
        TableStyle(
            [
                ("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 14),
                ("FONT", (0, 1), (-1, 1), "Helvetica", 9),
                ("TEXTCOLOR", (0, 0), (-1, 0), PRIMARY),
                ("TEXTCOLOR", (0, 1), (-1, 1), MUTED),
                ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                ("BOTTOMPADDING", (0, 0), (-1, 0), 8),
                ("BOX", (0, 0), (-1, -1), 0.5, RULE),
            ]
        )
    )
    return table


def _lines_table(section: Section) -> Table:
    rows = [["Indicador", "Valor", "Periodo anterior", "Cambio", "Nivel"]]
    style: list[Any] = [
        ("FONT", (0, 0), (-1, -1), "Helvetica", 9),
        ("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 9),
        ("BACKGROUND", (0, 0), (-1, 0), PRIMARY),
        ("TEXTCOLOR", (0, 0), (-1, 0), white),
        ("TEXTCOLOR", (0, 1), (-1, -1), TEXT),
        ("LINEBELOW", (0, 1), (-1, -1), 0.5, RULE),
    ]
    for n, line in enumerate(section.lines, start=1):
        rows.append(
            [
                line.label,
                _value(line),
                NO_VALUE if line.previous is None else _number(line.previous, line.unit),
                NO_VALUE if line.delta is None else f"{line.delta:+,.1f} %",
                BANDS[line.band] if line.band else "",
            ]
        )
        if line.band:
            style.append(("TEXTCOLOR", (4, n), (4, n), BAND_COLORS[line.band]))
    table = Table(rows, colWidths=_COLUMNS)
    table.setStyle(TableStyle(style))
    return table


def _chart(names: Sequence[str], series: Sequence[Sequence[float]]) -> Drawing:
    drawing = Drawing(_WIDTH, _CHART_HEIGHT)
    chart = VerticalBarChart()
    chart.x, chart.y = 25, 20
    chart.width, chart.height = int(_WIDTH) - 40, int(_CHART_HEIGHT) - 45
    chart.data = [list(row) for row in series]
    chart.categoryAxis.categoryNames = list(names)
    chart.categoryAxis.labels.fontSize = 8
    top = max(max(row) for row in series)
    step = max(1, -(-int(top) // 5))  # Whole animals: at most five or so gridlines.
    chart.valueAxis.valueMin = 0
    chart.valueAxis.valueStep = step
    chart.valueAxis.valueMax = max(step, -(-int(top) // step) * step)
    chart.valueAxis.labels.fontSize = 8
    chart.valueAxis.labelTextFormat = "%d"
    chart.barLabelFormat = "%d"
    chart.barLabels.fontSize = 8
    chart.barLabels.nudge = 7
    for n, color in enumerate((PRIMARY, SECONDARY)[: len(series)]):
        chart.bars[n].fillColor = color
        chart.bars[n].strokeColor = None
    drawing.add(chart)
    return drawing


def _bars(buckets: Sequence[Bucket]) -> Drawing:
    return _chart([b.label for b in buckets], [[b.count for b in buckets]])


def _pairs(report: BasicReport) -> Drawing:
    kpis = [report[k].current for k in (KpiKey.HEATS, KpiKey.PREGNANCY_CHECKS, KpiKey.CALVINGS)]
    drawing = _chart(
        ["Celos", "Diagnósticos de gestación", "Partos"],
        [[k.expected or 0 for k in kpis], [k.value or 0 for k in kpis]],
    )
    legend = Legend()
    legend.x, legend.y = 25, int(_CHART_HEIGHT) - 4
    legend.alignment = "right"
    legend.columnMaximum = 1
    legend.deltax = 80
    legend.fontSize = 8
    legend.colorNamePairs = [(PRIMARY, "Estimados"), (SECONDARY, "Confirmados")]
    drawing.add(legend)
    return drawing


# --- XLSX ----------------------------------------------------------------------------------------

_BOLD = Font(bold=True)
_HEADER_FONT = Font(bold=True, color="FFFFFF")
_HEADER_FILL = PatternFill("solid", fgColor="1460AA")
_DATE_FORMAT = "dd/mm/yyyy"


def xlsx(ranch: str, report: BasicReport, today: dt.date) -> bytes:
    book = Workbook()
    sheet = book.worksheets[0]
    sheet.title = "Reporte"
    sheet.append([TITLE])
    sheet["A1"].font = Font(bold=True, size=16, color="1460AA")
    name = "".join(c for c in ranch if c.isprintable())  # Control characters break the file.
    sheet.append(["Rancho", name])
    sheet.cell(sheet.max_row, 2).data_type = "s"  # "=..." is a name here, never a formula.
    for label, day in (
        ("Periodo: inicio", report.period.start),
        ("Periodo: fin", report.period.end),
        ("Generado el", today),
    ):
        sheet.append([label, day])
        sheet.cell(sheet.max_row, 2).number_format = _DATE_FORMAT
    sheet.append(["Categoría", CATEGORIES[report.category]])
    for label, value, unit in _header_figures(report):
        sheet.append([label, NO_VALUE if value is None else value, UNITS[unit]])
        _format(sheet, sheet.max_row, 2, unit)
    for section in sections(report):
        sheet.append([])
        _header(
            sheet,
            [section.title, "Valor", "Unidad", "Equivalente", "Unidad equivalente",
             "Periodo anterior", "Cambio %", "Nivel"],
        )  # fmt: skip
        for line in section.lines:
            missing = NO_DATA if line.reason else NO_VALUE
            sheet.append(
                [
                    line.label,
                    missing if line.value is None else line.value,
                    UNITS[line.unit],
                    line.alt_value,
                    UNITS[line.alt_unit] if line.alt_unit else None,
                    NO_VALUE if line.previous is None else line.previous,
                    NO_VALUE if line.delta is None else line.delta,
                    BANDS[line.band] if line.band else None,
                ]
            )
            row = sheet.max_row
            for column in (2, 6):
                _format(sheet, row, column, line.unit)
            for column in (4, 7):
                _format(sheet, row, column, Unit.RATIO)
    _widths(sheet, (50, 24, 10, 13, 20, 18, 12, 12))

    detail = book.create_sheet("Distribuciones")
    for key, title in DISTRIBUTIONS.items():
        _header(detail, [title, "Cantidad"])
        for bucket in report[key].current.distribution:
            detail.append([bucket.label, bucket.count])
        detail.append([])
    _widths(detail, (40, 12))
    out = BytesIO()
    book.save(out)
    return out.getvalue()


def _header(sheet: Worksheet, titles: Sequence[str]) -> None:
    sheet.append(list(titles))
    for cell in sheet[sheet.max_row]:
        cell.font = _HEADER_FONT
        cell.fill = _HEADER_FILL


def _format(sheet: Worksheet, row: int, column: int, unit: Unit) -> None:
    sheet.cell(row, column).number_format = "#,##0" if unit is Unit.COUNT else "#,##0.0"


def _widths(sheet: Worksheet, widths: Sequence[int]) -> None:
    for letter_, width in zip("ABCDEFGH", widths, strict=False):
        sheet.column_dimensions[letter_].width = width
