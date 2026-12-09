"""Turn the live app's values into ours. Pure functions: no I/O.

The live app saved dropdowns as their translated display text, in English or Spanish depending on
the phone, often with a trailing space ('Holstein ', 'F4 (93.5% 15/16) '). Each `map_*` returns
the enum, or None when the text doesn't map; the importer then picks the safe default and lists
the value in the report.
"""

import datetime as dt
import math
import re
import unicodedata
from enum import StrEnum
from typing import Any

from smartbell.enums import (
    Breed,
    CrossbreedLevel,
    DevelopmentStage,
    RemovalReason,
    Role,
    Sex,
    TaskCategory,
)
from smartbell.schemas.animals import normalize_siniiga
from smartbell.services.animals import RANCH_TIMEZONE

_SPACES = re.compile(r"\s+")
_BRACKETS = re.compile(r"\([^)]*\)")


def clean(value: Any) -> str | None:
    """Trimmed text with inner runs of spaces collapsed, or None for blanks and non-strings."""
    if not isinstance(value, str):
        return None
    text = _SPACES.sub(" ", value).strip()
    return text or None


def key(value: Any) -> str:
    """How two names compare: trimmed and ignoring case. Accents count ("Lote" != "Loté")."""
    return (clean(value) or "").casefold()


def _plain(value: Any) -> str:
    """Lookup form for dropdown text: lower case, no accents, no bracketed hints."""
    text = _BRACKETS.sub(" ", clean(value) or "")
    text = unicodedata.normalize("NFKD", text)
    text = "".join(char for char in text if not unicodedata.combining(char))
    return _SPACES.sub(" ", text).strip().casefold()


def _lookup[E: StrEnum](table: dict[str, E], value: Any) -> E | None:
    return table.get(_plain(value))


_BREEDS = {
    "holstein": Breed.HOLSTEIN,
    "holstein friesian": Breed.HOLSTEIN,
    "holando": Breed.HOLSTEIN,
    "frisona": Breed.HOLSTEIN,
    "jersey": Breed.JERSEY,
    "simmental": Breed.SIMMENTAL,
    "simmenthal": Breed.SIMMENTAL,
    "simental": Breed.SIMMENTAL,  # Spanish spelling, seen in the live data
    "brown swiss": Breed.PARDO_SUIZO,
    "pardo suizo": Breed.PARDO_SUIZO,
    "suizo": Breed.PARDO_SUIZO,
    "suiza": Breed.PARDO_SUIZO,
    "guernsey": Breed.GUERNSEY,
    "ayrshire": Breed.AYRSHIRE,
    "shorthorn": Breed.SHORTHORN,
    "french normande": Breed.NORMANDO,
    "normande": Breed.NORMANDO,
    "normando": Breed.NORMANDO,
    "normanda": Breed.NORMANDO,
    "other": Breed.OTRA,
    "otra": Breed.OTRA,
    "otro": Breed.OTRA,
    # The domain dropped MIXTA (§7.1): a mixed animal is a crossbreed of some other breed.
    "mixed": Breed.OTRA,
    "mixta": Breed.OTRA,
}


def map_breed(value: Any) -> Breed | None:
    return _lookup(_BREEDS, value)


_LEVEL = re.compile(r"^(fb|f1|f2|f3|f4)\b")
_PUREBRED = {"purebred", "pure", "pura", "puro", "pura raza", "100%"}


def map_crossbreed_level(value: Any) -> CrossbreedLevel | None:
    """'F4 (93.5% 15/16) ' -> F4. The live label's percentage is wrong (reconciliation §4.9), so
    only the F-number counts."""
    plain = _plain(value)
    found = _LEVEL.match(plain)
    if found:
        return CrossbreedLevel(found.group(1).upper())
    return CrossbreedLevel.FB if plain in _PUREBRED else None


_FEMALE_STAGES = {
    "veal": DevelopmentStage.TERNERA,
    "calf": DevelopmentStage.TERNERA,
    "ternera": DevelopmentStage.TERNERA,
    "becerra": DevelopmentStage.TERNERA,
    "weaned": DevelopmentStage.DESTETADA,
    "destetada": DevelopmentStage.DESTETADA,
    "heifer": DevelopmentStage.NOVILLA,
    "novilla": DevelopmentStage.NOVILLA,
    "vaquilla": DevelopmentStage.NOVILLA,
    "vaquillona": DevelopmentStage.NOVILLA,
    "cow": DevelopmentStage.VACA_ADULTA,
    "adult": DevelopmentStage.VACA_ADULTA,
    "vaca": DevelopmentStage.VACA_ADULTA,
    "vaca adulta": DevelopmentStage.VACA_ADULTA,
    "adulta": DevelopmentStage.VACA_ADULTA,
    "pregnant": DevelopmentStage.CARGADA,
    "cargada": DevelopmentStage.CARGADA,
    "prenada": DevelopmentStage.CARGADA,
    "gestante": DevelopmentStage.CARGADA,
    "adult empty": DevelopmentStage.VACA_ADULTA_VACIA,
    "empty adult": DevelopmentStage.VACA_ADULTA_VACIA,
    "empty": DevelopmentStage.VACA_ADULTA_VACIA,
    "vacia": DevelopmentStage.VACA_ADULTA_VACIA,
    "vaca vacia": DevelopmentStage.VACA_ADULTA_VACIA,
    "adulta vacia": DevelopmentStage.VACA_ADULTA_VACIA,
    "vaca adulta vacia": DevelopmentStage.VACA_ADULTA_VACIA,
}
_MALE_STAGES = {
    "veal": DevelopmentStage.BECERRO,
    "calf": DevelopmentStage.BECERRO,
    "becerro": DevelopmentStage.BECERRO,
    "ternero": DevelopmentStage.BECERRO,
    "weaned": DevelopmentStage.DESTETADO,
    "destetado": DevelopmentStage.DESTETADO,
    "steer": DevelopmentStage.NOVILLO,
    "novillo": DevelopmentStage.NOVILLO,
    "torete": DevelopmentStage.NOVILLO,
    # "Novillo/Ternero (9-24 meses)": 9 to 24 months is a novillo (founder, 2026-12-04).
    "novillo/ternero": DevelopmentStage.NOVILLO,
    "bull": DevelopmentStage.TORO,
    "adult": DevelopmentStage.TORO,
    "toro": DevelopmentStage.TORO,
    "semental": DevelopmentStage.TORO,
}


def map_stage(sex: Sex, value: Any) -> DevelopmentStage | None:
    """AgeClass_Cow / AgeClass_Bull. A blank one is AUTO, which the engine derives from age."""
    if clean(value) is None:
        return DevelopmentStage.AUTO
    return _lookup(_FEMALE_STAGES if sex is Sex.HEMBRA else _MALE_STAGES, value)


_ROLES = {
    "dueno": Role.DUENO,
    "duena": Role.DUENO,
    "owner": Role.DUENO,
    "propietario": Role.DUENO,
    "admin": Role.ADMINISTRADOR,
    "administrador": Role.ADMINISTRADOR,
    "administradora": Role.ADMINISTRADOR,
    "administrator": Role.ADMINISTRADOR,
    # No foreman role exists (§7.8); the founder chose Admin for it (2026-12-04).
    "encargado": Role.ADMINISTRADOR,
    "encargada": Role.ADMINISTRADOR,
    "foreman": Role.ADMINISTRADOR,
    "veterinario": Role.MEDICO,
    "veterinaria": Role.MEDICO,
    "veterinary": Role.MEDICO,
    "veterinarian": Role.MEDICO,
    "vet": Role.MEDICO,
    "medico": Role.MEDICO,
    "medico veterinario": Role.MEDICO,
    "nutriologo": Role.NUTRIOLOGO,
    "nutriologa": Role.NUTRIOLOGO,
    "nutritionist": Role.NUTRIOLOGO,
    "field technician": Role.TECNICO_CAMPO,
    "technician": Role.TECNICO_CAMPO,
    "tecnico": Role.TECNICO_CAMPO,
    "tecnico de campo": Role.TECNICO_CAMPO,
    "tecnico campo": Role.TECNICO_CAMPO,
}


def map_role(value: Any) -> Role | None:
    """`workesList.rol`. Foreman/Encargado has no role of its own (§7.8): it is Admin."""
    return _lookup(_ROLES, value)


_ERROR = {"data error at log", "error de registro", "error al registrar", "error"}
_DIED = {"died", "dead", "death", "murio", "muerte", "muerta", "muerto"}
_TO_RANCH = ("other ranch", "otro rancho")
_TO_SLAUGHTER = ("slaughter", "rastro", "matadero")


def map_removal(reason: Any, sold_type: Any, *, is_dead: bool) -> RemovalReason | None:
    """`delete_Reason` + `sold_type` (audit §2.2). None: removed, but for a reason that doesn't
    map. A sale whose sub-option names the buyer counts even without the reason."""
    plain, sold = _plain(reason), _plain(sold_type)
    if plain in _ERROR:
        return RemovalReason.ERROR_REGISTRO
    for text in (sold, plain):
        if any(word in text for word in _TO_SLAUGHTER):
            return RemovalReason.VENTA_RASTRO
        if any(word in text for word in _TO_RANCH):
            return RemovalReason.VENTA_OTRO_RANCHO
    if plain in _DIED or (is_dead and not plain):
        return RemovalReason.MUERTE
    return None  # A sale with no buyer named, or a reason we don't know.


_TASK_CATEGORIES = {
    "change of paddock": TaskCategory.CAMBIO_POTRERO,
    "paddock": TaskCategory.CAMBIO_POTRERO,
    "cambio de potrero": TaskCategory.CAMBIO_POTRERO,
    "potrero": TaskCategory.CAMBIO_POTRERO,
    "diet": TaskCategory.DIETA,
    "dieta": TaskCategory.DIETA,
    "reproduction": TaskCategory.REPRODUCCION,
    "reproduccion": TaskCategory.REPRODUCCION,
    "health": TaskCategory.SALUD,
    "salud": TaskCategory.SALUD,
    "other": TaskCategory.OTRA,
    "otra": TaskCategory.OTRA,
    "otro": TaskCategory.OTRA,
}


def map_task_category(value: Any) -> TaskCategory | None:
    return _lookup(_TASK_CATEGORIES, value)


_SINIIGA_NOISE = re.compile(r"[\s\-.]")


def parse_siniiga(value: Any) -> str | None:
    """§7.7: the live app's `484-00-EE-NNNN-NNNN`, our `MX-00-…`, or the 10 digits typed. None
    when it doesn't parse."""
    text = clean(value)
    if text is None:
        return None
    compact = _SINIIGA_NOISE.sub("", text).upper()
    if compact.startswith("48400") and len(compact) == 15:
        compact = compact[5:]
    try:
        return normalize_siniiga(compact)
    except ValueError:
        return None


_LATLNG = re.compile(r"(-?\d+(?:\.\d+)?)\s*,\s*(?:lng:\s*)?(-?\d+(?:\.\d+)?)")


def parse_location(value: Any) -> tuple[float, float] | None:
    """`Ranches.location`: a stringified `LatLng(lat: 19.4, lng: -99.1)`, or a geopoint."""
    if isinstance(value, tuple) and len(value) == 2:
        lat, lng = value
    else:
        found = _LATLNG.search(clean(value) or "")
        if not found:
            return None
        lat, lng = float(found.group(1)), float(found.group(2))
    if not (-90 <= lat <= 90 and -180 <= lng <= 180) or (lat, lng) == (0, 0):
        return None
    return lat, lng


def split_name(*candidates: Any) -> tuple[str | None, str | None]:
    """First name and the rest, from the first non-blank candidate (display_name, userName)."""
    for candidate in candidates:
        text = clean(candidate)
        if text:
            first, _, rest = text.partition(" ")
            return first[:100], (rest[:100] or None)
    return None, None


_E164 = re.compile(r"\+[1-9]\d{7,14}")


def phone(value: Any) -> str | None:
    text = _SPACES.sub("", clean(value) or "")
    return text if _E164.fullmatch(text) else None


def day(value: Any) -> dt.date | None:
    """A Firestore timestamp's calendar day on the ranch (every ranch is in Mexico for now)."""
    if not isinstance(value, dt.datetime):
        return None
    return value.astimezone(RANCH_TIMEZONE).date()


def number(value: Any) -> float | None:
    """A non-negative number. The live app sometimes stored them as text."""
    if isinstance(value, bool):
        return None
    if isinstance(value, str):
        try:
            value = float(value.strip().replace(",", "."))
        except ValueError:
            return None
    if isinstance(value, int | float) and value >= 0 and math.isfinite(value):
        return float(value)
    return None
