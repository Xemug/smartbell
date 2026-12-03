"""Who may be in which kind of group. Animals never mix across kinds: a bull group holds bulls
on the ranch (EN_RANCHO or AMBOS) only, and a bull never goes into a cow potrero. A semen-only
bull is in no group at all."""

import uuid
from dataclasses import dataclass

from smartbell.enums import AnimalKind, BullAvailability, GroupSelection, GroupType


def on_the_ranch(kind: AnimalKind, availability: BullAvailability | None) -> bool:
    """A bull that is physically on the ranch, so he can be in a bull group."""
    return kind is AnimalKind.TORO and availability is not BullAvailability.SEMEN


def membership_refusal(
    group_type: GroupType, kind: AnimalKind, availability: BullAvailability | None
) -> str | None:
    """Why this animal can't go into a group of this type, as an error code; None if it can.
    Heifers and young males keep what they had before bull groups: only bulls are checked
    against cow potreros."""
    if group_type is GroupType.TORO:
        if kind is not AnimalKind.TORO:
            return "not_a_bull"
        if availability is BullAvailability.SEMEN:
            return "bull_semen_only"
        return None
    if kind is AnimalKind.TORO:
        return "not_a_cow"
    return None


REFUSAL_MESSAGES = {
    "not_a_bull": "En un grupo de toros solo van toros",
    "not_a_cow": "Un toro va en un grupo de toros, no en un potrero de vacas",
    "bull_semen_only": "Un toro solo semen no está en ningún grupo",
}


@dataclass(frozen=True)
class GroupFacts:
    """What the cure rule needs to know about the potrero she would go back to."""

    type: GroupType
    selection: GroupSelection


@dataclass(frozen=True)
class SickMove:
    """The move her illness (or accident) recorded."""

    from_group_id: uuid.UUID | None
    to_group_id: uuid.UUID | None


def group_after_cure(
    current: uuid.UUID | None,
    sick_move: SickMove | None,
    back: GroupFacts | None,
    kind: AnimalKind,
    availability: BullAvailability | None,
) -> tuple[bool, uuid.UUID | None]:
    """Where a cure (TREATMENT_FOLLOWUP SUCCESS) sends her: back to the potrero her illness moved
    her from (domain-model §5). Returns (moves, to); `to` None is General, no group.

    - No move recorded, or she was moved again since: she stays.
    - A semen-only bull is in no group and gets no new events: he stays.
    - The potrero she came from is gone, is AUTO (its rule picks its cows from General), or no
      longer takes her kind: she goes to General instead (`back` None means gone).
    """
    if sick_move is None or sick_move.to_group_id != current:
        return False, None
    if availability is BullAvailability.SEMEN:
        return False, None
    to = sick_move.from_group_id
    if to is not None and (
        back is None
        or back.selection is GroupSelection.AUTO
        or membership_refusal(back.type, kind, availability) is not None
    ):
        to = None
    if to is None and kind is AnimalKind.TORO:
        # A bull with no group is in no bull group, but a bull is never "General": keep him.
        return False, None
    return (to != current), to
