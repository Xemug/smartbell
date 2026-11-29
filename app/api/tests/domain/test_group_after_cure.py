"""A cure sends her back to the potrero her illness moved her from (domain-model §5)."""

import uuid

from smartbell.domain.groups import GroupFacts, SickMove, group_after_cure
from smartbell.enums import AnimalKind, BullAvailability, GroupSelection, GroupType

HIGH, SICK, OTHER = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
MANUAL = GroupFacts(GroupType.PRESET, GroupSelection.MANUAL)
VACA = AnimalKind.VACA


def test_back_to_where_she_came_from() -> None:
    assert group_after_cure(SICK, SickMove(HIGH, SICK), MANUAL, VACA, None) == (True, HIGH)


def test_from_general_back_to_general() -> None:
    assert group_after_cure(SICK, SickMove(None, SICK), None, VACA, None) == (True, None)


def test_no_move_recorded_or_moved_since_stays() -> None:
    assert group_after_cure(SICK, None, None, VACA, None) == (False, None)
    assert group_after_cure(OTHER, SickMove(HIGH, SICK), MANUAL, VACA, None) == (False, None)


def test_an_auto_potrero_or_a_deleted_one_sends_her_to_general() -> None:
    auto = GroupFacts(GroupType.CUSTOM, GroupSelection.AUTO)
    assert group_after_cure(SICK, SickMove(HIGH, SICK), auto, VACA, None) == (True, None)
    assert group_after_cure(SICK, SickMove(HIGH, SICK), None, VACA, None) == (True, None)


def test_a_semen_only_bull_stays() -> None:
    bulls = GroupFacts(GroupType.TORO, GroupSelection.MANUAL)
    move = SickMove(HIGH, SICK)
    assert group_after_cure(SICK, move, bulls, AnimalKind.TORO, BullAvailability.SEMEN) == (
        False,
        None,
    )
    assert group_after_cure(SICK, move, bulls, AnimalKind.TORO, BullAvailability.AMBOS) == (
        True,
        HIGH,
    )


def test_a_bull_never_lands_in_a_cow_potrero_or_in_no_group() -> None:
    assert group_after_cure(SICK, SickMove(HIGH, SICK), MANUAL, AnimalKind.TORO, None) == (
        False,
        None,
    )
