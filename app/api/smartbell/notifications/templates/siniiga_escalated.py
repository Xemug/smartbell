"""To Smartbell staff: a SINIIGA transfer request nobody answered in 14 days.

Names both ranches and how to reach their owners, which neither ranch is ever told about the other.
Variables: siniiga, sale_date, asked_on, note, buyer and seller ({"ranch", "owner", "email",
"phone"}; any may be null).
"""

from html import escape
from typing import Any

from smartbell.notifications.templates import Rendered

NAME = "siniiga_escalated"


def _party(who: dict[str, Any]) -> str:
    return " · ".join(str(who[key]) for key in ("ranch", "owner", "email", "phone") if who.get(key))


def render(variables: dict[str, Any]) -> Rendered:
    siniiga = str(variables["siniiga"])
    facts = [
        ("SINIIGA", siniiga),
        ("Compró", _party(variables["buyer"])),
        ("Lo tiene activo", _party(variables["seller"])),
        ("Fecha de venta según el comprador", str(variables["sale_date"])),
        ("Solicitado el", str(variables["asked_on"])),
        ("Nota", str(variables["note"] or "Sin nota")),
    ]
    intro = (
        "Pasaron 14 días sin respuesta a esta solicitud. Contacta al rancho que lo tiene activo: "
        "todavía puede confirmar o rechazar la venta desde su tarea. "
        "No le des a ninguno los datos del otro."
    )
    rows = "".join(
        f"<p><b>{escape(label)}:</b> {escape(value) or '-'}</p>" for label, value in facts
    )
    html = (
        '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"></head>'
        f'<body style="font-family:Roboto,Helvetica,Arial,sans-serif"><p>{escape(intro)}</p>'
        f"{rows}</body></html>"
    )
    text = "\n".join([intro, "", *(f"{label}: {value or '-'}" for label, value in facts)]) + "\n"
    return Rendered(subject=f"SINIIGA sin liberar: {siniiga}", html=html, text=text)
