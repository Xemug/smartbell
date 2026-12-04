"""Where each old potrero goes, within one ranch (spec rules 1-5). Pure: no I/O.

The database refuses two potreros with the same name in a ranch (trimmed, ignoring case; accents
count), presets included. So:

1. Duplicates: the later one by creation date becomes "Lote (2)", then "(3)", skipping any taken.
2. "General" (any case) merges into the new app's General: no second potrero.
3. A name like a preset ("Secas", "Alta producción", "Recién paridas", "Enfermas") becomes that
   preset. If the ranch has that preset already, it merges into it (founder, 2026-12-04: the old
   app made "Secas" twice by mistake), the way rule 2 merges "General". A preset that picks its own
   cows can't take them, so then the old one is an ordinary name (rule 1 or 4).
4. A name the rancher has since used in the new app: "Lote 5 (2)", as in rule 1. Potreros imported
   before are not in `legacy` here (the importer skips them), so they are never renamed again.
5. Every rename, merge and preset gets one line of plain Spanish for support.
"""

import datetime as dt
from dataclasses import dataclass

from smartbell.enums import GroupPreset
from smartbell.legacy_firestore.normalise import clean, key

GENERAL = "general"
PRESET_KEYS = {
    "secas": GroupPreset.SECAS_RETO,
    "secas o en reto": GroupPreset.SECAS_RETO,
    "alta producción": GroupPreset.ALTA_PRODUCCION,
    "recién paridas": GroupPreset.RECIEN_PARIDAS,
    "enfermas": GroupPreset.ENFERMAS,
}
NAME_MAX = 60  # groups.name
UNNAMED = "Potrero sin nombre"


@dataclass(frozen=True)
class Existing:
    """A potrero already in the ranch, made in the new app or by an earlier import."""

    name: str
    preset: GroupPreset | None
    takes_cows: bool = True  # False: it picks its own cows (AUTO), so none can be moved in.


@dataclass(frozen=True)
class Legacy:
    doc_id: str
    name: str | None
    created: dt.datetime | None


@dataclass(frozen=True)
class Placement:
    doc_id: str
    merge_into: GroupPreset | None  # Joins the ranch's potrero with this preset; none is made.
    name: str  # The name to create it with; for a merge, the old name.
    preset: GroupPreset | None
    line: str | None  # The report line, when the farmer will notice something changed.


def _with_suffix(base: str, taken: set[str]) -> str:
    n = 2
    while True:
        suffix = f" ({n})"
        name = base[: NAME_MAX - len(suffix)].rstrip() + suffix
        if key(name) not in taken:
            return name
        n += 1


def _order(group: Legacy) -> tuple[dt.datetime, str]:
    # Undated ones go last, in document-id order, so a re-read of the same export decides alike.
    return (group.created or dt.datetime.max.replace(tzinfo=dt.UTC), group.doc_id)


def place(ranch_name: str, existing: list[Existing], legacy: list[Legacy]) -> list[Placement]:
    taken = {key(group.name) for group in existing}
    presets = {
        group.preset: group.name
        for group in existing
        if group.preset is not None and group.takes_cows
    }
    automatic = {group.preset for group in existing if not group.takes_cows}
    placements = []
    for group in sorted(legacy, key=_order):
        old = (clean(group.name) or UNNAMED)[:NAME_MAX]
        k = key(old)
        if k == GENERAL:
            line = f'Rancho {ranch_name}: el potrero "{old}" se unió al potrero General.'
            placements.append(Placement(group.doc_id, GroupPreset.GENERAL, old, None, line))
            continue
        preset = PRESET_KEYS.get(k)
        if preset is not None and preset in presets:
            why = (
                "porque estaba repetido"
                if key(presets[preset]) == k
                else "porque es el mismo potrero predefinido"
            )
            line = (
                f'Rancho {ranch_name}: el potrero "{old}" se unió al potrero'
                f' "{presets[preset]}" {why}.'
            )
            placements.append(Placement(group.doc_id, preset, old, None, line))
            continue
        if preset in automatic:
            preset = None  # The ranch's one picks its own cows: this is an ordinary name now.
        name = old if k not in taken else _with_suffix(old, taken)
        if name != old:
            line = (
                f'Rancho {ranch_name}: el potrero "{old}" se importó como "{name}" '
                "porque ya había uno con ese nombre."
            )
        elif preset is not None:
            line = (
                f'Rancho {ranch_name}: el potrero "{old}" se importó como el potrero '
                "predefinido de la app, con su comportamiento."
            )
        elif clean(group.name) is None:
            line = f'Rancho {ranch_name}: un potrero sin nombre se importó como "{name}".'
        else:
            line = ""
        taken.add(key(name))
        if preset is not None:
            presets[preset] = name
        placements.append(Placement(group.doc_id, None, name, preset, line or None))
    return placements
