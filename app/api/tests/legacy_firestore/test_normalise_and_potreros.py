"""The pure parts of the legacy import: value mapping and potrero naming (rules 1-5)."""

import datetime as dt

import pytest

from smartbell.enums import (
    Breed,
    CrossbreedLevel,
    DevelopmentStage,
    GroupPreset,
    RemovalReason,
    Role,
    Sex,
)
from smartbell.legacy_firestore import normalise as n
from smartbell.legacy_firestore.potreros import Existing, Legacy, place


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("Holstein ", Breed.HOLSTEIN),
        ("Brown Swiss", Breed.PARDO_SUIZO),
        ("Pardo Suizo ", Breed.PARDO_SUIZO),
        ("French Normande", Breed.NORMANDO),
        ("Mixta", Breed.OTRA),
        ("Simental ", Breed.SIMMENTAL),
        ("Cebú", None),
    ],
)
def test_breeds_map_from_english_or_spanish_text(raw: str, expected: Breed | None) -> None:
    assert n.map_breed(raw) == expected


def test_crossbreed_level_keeps_only_the_f_number() -> None:
    assert n.map_crossbreed_level("F4 (93.5% 15/16) ") is CrossbreedLevel.F4
    assert n.map_crossbreed_level("FB 100%") is CrossbreedLevel.FB
    assert n.map_crossbreed_level("medio") is None


def test_stages_depend_on_sex_and_blank_is_auto() -> None:
    assert n.map_stage(Sex.HEMBRA, "Veal (0-6 months) ") is DevelopmentStage.TERNERA
    assert n.map_stage(Sex.MACHO, "Veal") is DevelopmentStage.BECERRO
    assert n.map_stage(Sex.HEMBRA, "Preñada") is DevelopmentStage.CARGADA
    assert n.map_stage(Sex.HEMBRA, "Adult empty") is DevelopmentStage.VACA_ADULTA_VACIA
    assert n.map_stage(Sex.HEMBRA, "  ") is DevelopmentStage.AUTO
    assert n.map_stage(Sex.MACHO, "Pregnant") is None
    # Seen in the live data; the founder chose Novillo (2026-12-04).
    assert n.map_stage(Sex.MACHO, "Novillo/Ternero (9-24 meses) ") is DevelopmentStage.NOVILLO


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("Dueño", Role.DUENO),
        ("Admin ", Role.ADMINISTRADOR),
        ("Veterinary", Role.MEDICO),
        ("Veterinario", Role.MEDICO),
        ("Field technician", Role.TECNICO_CAMPO),
        ("Técnico de campo", Role.TECNICO_CAMPO),
        ("Foreman", Role.ADMINISTRADOR),
        ("Encargado ", Role.ADMINISTRADOR),
    ],
)
def test_roles(raw: str, expected: Role | None) -> None:
    assert n.map_role(raw) == expected


def test_removal_reasons() -> None:
    assert n.map_removal("Died", None, is_dead=True) is RemovalReason.MUERTE
    assert n.map_removal(None, None, is_dead=True) is RemovalReason.MUERTE
    assert n.map_removal("Sold", "Sold to slaughterhouse", is_dead=False) is (
        RemovalReason.VENTA_RASTRO
    )
    assert n.map_removal("Vendida", "Vendida a otro rancho", is_dead=False) is (
        RemovalReason.VENTA_OTRO_RANCHO
    )
    assert n.map_removal("Data error at log", None, is_dead=False) is RemovalReason.ERROR_REGISTRO
    assert n.map_removal("Sold", None, is_dead=False) is None


def test_siniiga_converts_484_to_mx_and_refuses_bad_numbers() -> None:
    assert n.parse_siniiga("484-00-14-1234-5678") == "MX-00-14-1234-5678"
    assert n.parse_siniiga("1412345678") == "MX-00-14-1234-5678"
    assert n.parse_siniiga("MX-00-14-1234-5678") == "MX-00-14-1234-5678"
    assert n.parse_siniiga("484-00-00-1234-5678") is None  # state 00
    assert n.parse_siniiga("1234") is None
    assert n.parse_siniiga("") is None


def test_location_and_names() -> None:
    assert n.parse_location("LatLng(lat: 19.43, lng: -99.13)") == (19.43, -99.13)
    assert n.parse_location("LatLng(lat: 0.0, lng: 0.0)") is None
    assert n.parse_location("somewhere") is None
    assert n.split_name(None, " Ana  María López ") == ("Ana", "María López")
    assert n.phone("+52 55 1234 5678") == "+525512345678"
    assert n.phone("5512345678") is None


def test_day_is_the_ranch_calendar_day() -> None:
    # 03:00 UTC is still the evening before in Mexico City.
    assert n.day(dt.datetime(2026, 3, 2, 3, 0, tzinfo=dt.UTC)) == dt.date(2026, 3, 1)


def _legacy(doc_id: str, name: str, day: int) -> Legacy:
    return Legacy(doc_id, name, dt.datetime(2025, 1, day, tzinfo=dt.UTC))


def test_rule_1_the_later_duplicate_gets_a_number() -> None:
    placed = place(
        "La Joya",
        [Existing("Lote (2)", None)],
        [_legacy("b", "Lote", 2), _legacy("a", "lote ", 1), _legacy("c", "LOTE", 3)],
    )
    assert [(p.doc_id, p.name) for p in placed] == [
        ("a", "lote"),
        ("b", "Lote (3)"),  # (2) is taken
        ("c", "LOTE (4)"),
    ]
    assert placed[1].line == (
        'Rancho La Joya: el potrero "Lote" se importó como "Lote (3)" porque ya había uno con ese'
        " nombre."
    )
    assert placed[0].line is None


def test_rule_2_general_merges() -> None:
    [placed] = place("La Joya", [], [_legacy("g", " GENERAL ", 1)])
    assert placed.merge_into is GroupPreset.GENERAL
    assert placed.line is not None and "se unió al potrero General" in placed.line


def test_rule_3_a_preset_name_becomes_the_preset_once() -> None:
    placed = place("La Joya", [], [_legacy("a", "Secas", 1), _legacy("b", "secas", 2)])
    assert (placed[0].name, placed[0].preset) == ("Secas", GroupPreset.SECAS_RETO)
    assert placed[0].merge_into is None
    assert placed[0].line is not None and "predefinido" in placed[0].line
    # The founder, 2026-12-04: a second "Secas" joins the first instead of being "secas (2)".
    assert placed[1].merge_into is GroupPreset.SECAS_RETO
    assert placed[1].line == (
        'Rancho La Joya: el potrero "secas" se unió al potrero "Secas" porque estaba repetido.'
    )


def test_rule_3_a_preset_the_ranch_has_already_takes_it_in() -> None:
    [placed] = place(
        "La Joya",
        [Existing("Secas o en reto", GroupPreset.SECAS_RETO)],
        [_legacy("a", "Secas", 1)],
    )
    assert placed.merge_into is GroupPreset.SECAS_RETO
    assert placed.line is not None and 'al potrero "Secas o en reto"' in placed.line


def test_rule_4_a_name_used_in_the_new_app_gets_a_number() -> None:
    [placed] = place("La Joya", [Existing("Lote 5", None)], [_legacy("a", "Lote 5", 1)])
    assert placed.name == "Lote 5 (2)"


def test_accents_count() -> None:
    [placed] = place("La Joya", [Existing("Loté", None)], [_legacy("a", "Lote", 1)])
    assert placed.name == "Lote"


def test_long_names_keep_the_suffix_within_60_characters() -> None:
    long = "x" * 60
    [placed] = place("R", [Existing(long, None)], [_legacy("a", long, 1)])
    assert len(placed.name) == 60 and placed.name.endswith(" (2)")


def test_rule_3_a_preset_that_picks_its_own_cows_takes_none_in() -> None:
    [placed] = place(
        "La Joya",
        [Existing("Secas", GroupPreset.SECAS_RETO, takes_cows=False)],
        [_legacy("a", "Secas", 1)],
    )
    assert (placed.merge_into, placed.name, placed.preset) == (None, "Secas (2)", None)


def test_rule_3_another_name_for_the_same_preset_says_so() -> None:
    placed = place("La Joya", [], [_legacy("a", "Secas", 1), _legacy("b", "Secas o en reto", 2)])
    assert placed[1].merge_into is GroupPreset.SECAS_RETO
    assert placed[1].line is not None and "es el mismo potrero predefinido" in placed[1].line
