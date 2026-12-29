"""The daily push notification (alerts-dashboard-reports.md 1.6; Figma W 1068-139).

One per person and day, for the same tasks as the email digest. Variables:

    date    "2026-11-03", the ranch day it covers
    count   how many are pending, at least 1
    key     the digest section they all belong to, or OTRAS when they are mixed or have none
    noun    how the animals are named, ["vaca", "vacas"]; only read with a section
    ranches [{"name", "count"}], the ones with something pending, most first

The title says what is pending; the body, where. The design keeps messages under 260 characters.
"""

from typing import Any

from smartbell.notifications.templates import Rendered

NAME = "daily_push"

# After "Tienes 1 vaca" / "Tienes 3 vaquillas": worded to fit any animal and number.
WHAT = {
    "ENFERMOS": "por revisar de salud",
    "EN_CELO": "en celo",
    "CONFIRMAR_PRENEZ": "por confirmar preñez",
    "POR_PARIR": "por parir",
}
HEAT_TIP = "Cada celo perdido son 21 días de espera."
MAX_RANCHES = 3
MAX_NAME = 40


def _short(name: str) -> str:
    return name if len(name) <= MAX_NAME else f"{name[: MAX_NAME - 1].rstrip()}…"


def title(variables: dict[str, Any]) -> str:
    count = variables["count"]
    what = WHAT.get(variables["key"])
    if what is None:
        # Not "hoy": past-due tasks count too, and Tareas lists those apart, under Vencidas.
        return f"Tienes {count} {'tarea pendiente' if count == 1 else 'tareas pendientes'}"
    singular, plural = variables["noun"]
    return f"Tienes {count} {singular if count == 1 else plural} {what}"


def body(variables: dict[str, Any]) -> str:
    ranches = variables["ranches"]
    if len(ranches) == 1:
        where = f"En {_short(ranches[0]['name'])}."
    else:
        shown = [f"{_short(r['name'])} ({r['count']})" for r in ranches[:MAX_RANCHES]]
        more = len(ranches) - len(shown)
        where = f"En {len(ranches)} ranchos: {', '.join(shown)}{f' y {more} más' if more else ''}."
    return f"{where} {HEAT_TIP}" if variables["key"] == "EN_CELO" else where


def render(variables: dict[str, Any]) -> Rendered:
    return Rendered(subject=title(variables), html="", text=body(variables))
