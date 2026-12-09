"""The daily alert email (alerts-dashboard-reports.md 1.6; Figma W 816-1866, W 1045-32).

One email per person across all their ranches. Variables:

    user_name   "Ana"
    date        "2026-11-03", the ranch day it covers
    app_url     the web app's home, for the button
    unsubscribe_url  the signed one-click link that turns these emails off
    sections    [{"key": "ENFERMOS", "rows": [{"label", "ranch", "link"}]}], in SECTIONS order,
                empty ones left out; `label` is the animal ("vaquilla 0150") or, under OTRAS, the
                task title; optional `more`, how many rows were left out

Copy follows the design, except that animals are named by kind (the row says "vaquilla 0150"),
not always "vaca".
"""

from html import escape
from typing import Any

from smartbell.notifications.templates import Rendered

NAME = "daily_digest"
SUBJECT = "Uno de tus ranchos necesita tu atención…"

# key: (title, description in HTML with <b>, first column)
SECTIONS: dict[str, tuple[str, str, str]] = {
    "ENFERMOS": (
        "Enfermos o fuera de producción",
        "Según los registros que tenemos, los siguientes animales siguen enfermos, o están en "
        "periodo fuera de producción, <b>recuerda separarlos y evitar ordeñarlos.</b>",
        "Animal",
    ),
    "EN_CELO": (
        "En celo",
        "Según nuestros cálculos, los siguientes animales están en <b>días de celo.</b>",
        "Animal",
    ),
    "CONFIRMAR_PRENEZ": (
        "Por confirmar preñez",
        "Según nuestros cálculos, los siguientes animales están <b>probablemente preñados</b>; "
        "confírmalo con un diagnóstico.",
        "Animal",
    ),
    "POR_PARIR": (
        "Por parir",
        "Según nuestros cálculos, los siguientes animales están <b>próximos a parir.</b>",
        "Animal",
    ),
    "OTRAS": (
        "Otras tareas de hoy",
        "Además, tienes estas tareas automáticas pendientes:",
        "Tarea",
    ),
}

GREEN = "#1b5e20"
INK = "#1f2933"
MUTED = "#5f6b76"
LINE = "#e3e7eb"


def _strip_tags(text: str) -> str:
    return text.replace("<b>", "").replace("</b>", "")


def _more(count: int) -> str:
    return f"y {count} más en Smartbell" if count else ""


def _table(key: str, rows: list[dict[str, Any]], more: int) -> str:
    title, description, column = SECTIONS[key]
    cell = f"padding:8px 12px;border-bottom:1px solid {LINE};font-size:14px;color:{INK}"
    head = f"padding:8px 12px;text-align:left;font-size:12px;color:{MUTED};font-weight:600"
    body = "".join(
        f'<tr><td style="{cell}"><a href="{escape(row["link"])}" style="color:{GREEN};'
        f'text-decoration:none;font-weight:600">{escape(row["label"])}</a></td>'
        f'<td style="{cell}">{escape(row["ranch"])}</td></tr>'
        for row in rows
    )
    return (
        f'<h2 style="margin:28px 0 4px;font-size:18px;color:{INK}">{escape(title)}</h2>'
        f'<p style="margin:0 0 12px;font-size:14px;line-height:20px;color:{MUTED}">'
        f"{description}</p>"
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="border-collapse:collapse;border:1px solid {LINE};border-radius:8px">'
        f'<tr style="background:#f5f7f8"><th style="{head}">{column}</th>'
        f'<th style="{head}">Rancho</th></tr>{body}</table>'
        + (
            f'<p style="margin:8px 0 0;font-size:13px;color:{MUTED}">{_more(more)}</p>'
            if more
            else ""
        )
    )


def render(variables: dict[str, Any]) -> Rendered:
    name = str(variables["user_name"])
    sections: list[dict[str, Any]] = variables["sections"]
    app_url = str(variables["app_url"])
    unsubscribe_url = str(variables["unsubscribe_url"])
    greeting = f"Qué tal {name}, iniciemos juntos un buen día."
    intro = (
        "Al ir a revisar tu rancho, encontramos información que es importante que confirmes, "
        "así que dirígete cuanto antes a Smartbell y confirma si nuestras sospechas son ciertas."
    )
    closing = (
        "Recuerda que es importante que nos confirmes estos eventos, así podremos seguir "
        "cuidando a tus animales contigo."
    )
    footer = (
        "Recibes este resumen diario porque eres parte de un rancho en Smartbell. "
        "Si no quieres recibirlo más, da click aquí:"
    )
    tables = "".join(
        _table(section["key"], section["rows"], int(section.get("more", 0))) for section in sections
    )
    html = f"""<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(SUBJECT)}</title></head>
<body style="margin:0;padding:0;background:#eef1f3;font-family:Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f3">
<tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"
 style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:{GREEN};padding:20px 24px;color:#ffffff;font-size:20px;font-weight:700">
Smartbell</td></tr>
<tr><td style="padding:28px 24px 8px">
<h1 style="margin:0 0 16px;font-size:24px;line-height:30px;color:{INK}">
Te invito a revisar tus ranchos</h1>
<p style="margin:0 0 12px;font-size:16px;color:{INK}">{escape(greeting)}</p>
<p style="margin:0;font-size:14px;line-height:20px;color:{MUTED}">{escape(intro)}</p>
{tables}
<p style="margin:28px 0 20px;font-size:14px;line-height:20px;color:{MUTED}">{escape(closing)}</p>
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="background:{GREEN};border-radius:8px">
<a href="{escape(app_url)}" style="display:inline-block;padding:12px 28px;color:#ffffff;
font-size:16px;font-weight:600;text-decoration:none">Ir a Smartbell</a></td></tr></table>
</td></tr>
<tr><td style="padding:24px;font-size:12px;line-height:18px;color:{MUTED};
border-top:1px solid {LINE}">{escape(footer)}
<a href="{escape(unsubscribe_url)}" style="color:{MUTED}">
Dejar de recibir estos correos</a></td></tr>
</table></td></tr></table></body></html>
"""
    lines = ["Te invito a revisar tus ranchos", "", greeting, "", intro]
    for section in sections:
        title, description, _ = SECTIONS[section["key"]]
        lines += ["", title.upper(), _strip_tags(description)]
        lines += [f"- {row['label']} ({row['ranch']}): {row['link']}" for row in section["rows"]]
        if section.get("more"):
            lines.append(_more(int(section["more"])))
    lines += ["", closing, "", f"Ir a Smartbell: {app_url}", "", footer, unsubscribe_url]
    return Rendered(subject=SUBJECT, html=html, text="\n".join(lines) + "\n")
