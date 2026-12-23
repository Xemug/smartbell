import datetime as dt
import uuid

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.domain.bands import KpiKey
from smartbell.domain.kpis import Period
from smartbell.enums import (
    AnimalKind,
    AnimalStatus,
    BullAvailability,
    EventType,
    LactationState,
    ReproState,
    Role,
)
from smartbell.models import (
    Alert,
    Animal,
    Event,
    Membership,
    MilkCowLog,
    MilkHerdLog,
    Ranch,
    RanchSettings,
    Task,
    User,
)
from smartbell.security import TokenClaims
from smartbell.seed.fixture_herd import OWNER_EMAIL, seed_fixture_herd
from smartbell.services import accounts, reports
from smartbell.services.animals import AnimalFilters, list_animals
from smartbell.services.ranches import create_ranch, list_ranches

TODAY = dt.date(2026, 10, 30)


async def other_user(session: AsyncSession) -> User:
    user = User(id=uuid.uuid4(), first_name="Técnico", email="tecnico@example.com")
    session.add(user)
    await session.flush()  # The models have no relationships, so parents go first.
    return user


async def _by_control_id(session: AsyncSession) -> dict[str, Animal]:
    return {animal.control_id: animal for animal in await session.scalars(select(Animal))}


async def test_seed_creates_ranch_owner_and_herd(session: AsyncSession) -> None:
    assert await seed_fixture_herd(session, TODAY) is True

    ranch = (await session.scalars(select(Ranch))).one()
    membership = (await session.scalars(select(Membership))).one()
    owner = await session.get(User, ranch.owner_user_id)
    assert owner is not None
    assert (membership.user_id, membership.role) == (owner.id, Role.DUENO)
    assert await session.get(RanchSettings, ranch.id) is not None
    animals = await _by_control_id(session)
    assert len(animals) >= 37
    assert {f"{number:05d}" for number in range(1, 8)} <= set(animals)


async def test_every_animal_has_its_alta_and_every_type_is_seeded(session: AsyncSession) -> None:
    await seed_fixture_herd(session, TODAY)

    events = (await session.scalars(select(Event))).all()
    altas = {event.animal_id for event in events if event.type is EventType.ALTA}

    assert altas == set(await session.scalars(select(Animal.id)))
    assert {event.type for event in events} == set(EventType)


async def test_nothing_happens_in_the_future(session: AsyncSession) -> None:
    await seed_fixture_herd(session, TODAY)

    newest = await session.scalar(select(func.max(Event.occurred_on)))
    assert newest is not None
    assert newest <= TODAY


async def test_prototype_cows_start_their_scenarios(session: AsyncSession) -> None:
    await seed_fixture_herd(session, TODAY)
    herd = await _by_control_id(session)
    settings = (await session.scalars(select(RanchSettings))).one()

    assert herd["00001"].is_sick is True
    assert herd["00001"].sick_since == dt.date(2026, 10, 25)
    assert herd["00002"].repro_state is ReproState.SECA
    assert herd["00002"].lactation_state is LactationState.SECA
    assert herd["00002"].expected_calving_date == TODAY - dt.timedelta(days=7)
    assert herd["00004"].repro_state is ReproState.ABIERTA
    assert herd["00005"].expected_calving_date == TODAY
    assert herd["00006"].repro_state is ReproState.SERVIDA
    assert herd["00007"].expected_calving_date == TODAY + dt.timedelta(days=10)

    heat_alert = (
        await session.scalars(select(Alert).where(Alert.animal_id == herd["00004"].id))
    ).one()
    assert heat_alert.window_start <= TODAY <= heat_alert.window_end
    assert (heat_alert.window_end - heat_alert.window_start).days + 1 == settings.heat_window_days


async def test_every_served_cow_points_at_a_real_bull(session: AsyncSession) -> None:
    await seed_fixture_herd(session, TODAY)
    herd = (await _by_control_id(session)).values()
    bulls = {animal.id for animal in herd if animal.kind is AnimalKind.TORO}

    served = [animal for animal in herd if animal.service_bull_id]

    assert served
    assert {animal.service_bull_id for animal in served} <= bulls


async def test_alerts_have_tasks_and_the_herd_has_milk(session: AsyncSession) -> None:
    await seed_fixture_herd(session, TODAY)

    alerts = set(await session.scalars(select(Alert.id)))
    assert alerts == set(await session.scalars(select(Task.alert_id)))
    assert await session.scalar(select(func.count()).select_from(MilkHerdLog)) == 14


async def test_seeding_twice_changes_nothing(session: AsyncSession) -> None:
    await seed_fixture_herd(session, TODAY)
    await session.flush()
    before = await session.scalar(select(func.count()).select_from(Animal))

    assert await seed_fixture_herd(session, TODAY) is False
    assert await session.scalar(select(func.count()).select_from(Animal)) == before


async def test_seeds_the_herd_for_an_owner_a_stale_session_already_created(
    session: AsyncSession,
) -> None:
    # After a database reset the browser still holds the owner's token, re-posts
    # /api/auth/session, and so makes the owner's row (with an empty "Mi rancho") before the seed.
    claims = TokenClaims("stale-uid", OWNER_EMAIL, True, "Dueño", None)
    stale, created = await accounts.open_session(session, claims, accounts.Profile())
    assert created is True

    assert await seed_fixture_herd(session, TODAY) is True

    owner = (await session.scalars(select(User).where(User.email == OWNER_EMAIL))).one()
    assert owner.id == stale.id
    assert owner.firebase_uid == "stale-uid"  # The open browser session keeps working.
    ranches = [ranch for ranch, _ in await list_ranches(session, owner)]
    # The empty sign-up ranch is gone, so the app lands on the herd.
    assert [ranch.name for ranch in ranches] == ["Rancho Fixture"]
    assert (await session.scalar(select(func.count()).select_from(Animal)) or 0) >= 37
    assert await seed_fixture_herd(session, TODAY) is False


async def test_a_renamed_fixture_ranch_still_counts_as_seeded(session: AsyncSession) -> None:
    await seed_fixture_herd(session, TODAY)
    ranch = (await session.scalars(select(Ranch))).one()
    ranch.name = "Rancho de prueba"
    await session.flush()

    assert await seed_fixture_herd(session, TODAY) is False
    assert await session.scalar(select(func.count()).select_from(Ranch)) == 1


async def test_adopting_the_owner_keeps_its_ranches_that_hold_anything(
    session: AsyncSession,
) -> None:
    claims = TokenClaims("stale-uid", OWNER_EMAIL, True, "Dueño", None)
    owner, _ = await accounts.open_session(session, claims, accounts.Profile())
    used = (await session.scalars(select(Ranch))).one()
    session.add(
        MilkHerdLog(
            ranch_id=used.id,
            date=TODAY,
            total_liters=10,
            tanque_liters=10,
            becerras_liters=0,
            antibioticos_liters=0,
            entered_by=owner.id,
        )
    )
    shared = await create_ranch(session, owner, "Compartido")
    member = await other_user(session)
    session.add(Membership(user_id=member.id, ranch_id=shared.id, role=Role.TECNICO_CAMPO))
    await session.flush()

    assert await seed_fixture_herd(session, TODAY) is True

    names = {ranch.name for ranch, _ in await list_ranches(session, owner)}
    assert names == {used.name, "Compartido", "Rancho Fixture"}


async def test_calves_match_their_dams_calvings(session: AsyncSession) -> None:
    await seed_fixture_herd(session, TODAY)
    herd = await _by_control_id(session)
    calvings = {
        event.payload["calf_animal_id"]: event
        for event in await session.scalars(select(Event).where(Event.type == EventType.CALVING))
        if event.payload["calf_registered"]
    }
    calves = [animal for animal in herd.values() if animal.dam_id]

    assert len(calves) == len(calvings) == 4
    for calf in calves:
        calving = calvings[str(calf.id)]
        assert calving.animal_id == calf.dam_id
        assert calving.occurred_on == calf.birth_date


async def test_the_report_has_a_calving_interval_and_a_first_calving_age(
    session: AsyncSession,
) -> None:
    await seed_fixture_herd(session, TODAY)
    ranch_id = (await session.scalars(select(Ranch.id))).one()
    period = Period(TODAY - dt.timedelta(days=365 * 5), TODAY)

    report = await reports.basic(session, ranch_id, period, AnimalKind.VACA)

    kpis = {kpi.key: kpi.current for kpi in report.kpis}
    # Nine cows calved twice: 390, 385, 372, 401, 436, 395, 418, 452 and 380 days apart.
    assert kpis[KpiKey.CALVING_INTERVAL].value == pytest.approx(403.2, abs=0.1)
    assert len(kpis[KpiKey.CALVING_INTERVAL].animal_ids) == 9
    assert kpis[KpiKey.AGE_AT_FIRST_CALVING].value is not None


async def test_abortions_follow_a_positive_check(session: AsyncSession) -> None:
    await seed_fixture_herd(session, TODAY)
    events = (await session.scalars(select(Event))).all()

    abortion = next(event for event in events if event.type is EventType.ABORTION)

    assert any(
        event.animal_id == abortion.animal_id
        and event.type is EventType.PREGNANCY_CHECK
        and event.payload["result"] == "POSITIVE"
        and event.occurred_on < abortion.occurred_on
        for event in events
    )


async def test_no_cow_gives_milk_before_she_calves(session: AsyncSession) -> None:
    await seed_fixture_herd(session, TODAY)
    herd = {animal.id: animal for animal in (await _by_control_id(session)).values()}

    logs = (await session.scalars(select(MilkCowLog))).all()

    assert logs
    for log in logs:
        last_calving = herd[log.animal_id].last_calving_date
        assert last_calving is not None
        assert log.date >= last_calving


async def test_the_missing_siniiga_filter_and_count_match_the_herd(session: AsyncSession) -> None:
    await seed_fixture_herd(session, TODAY)
    ranch_id = (await session.scalars(select(Ranch.id))).one()
    herd = (await session.scalars(select(Animal))).all()

    for kind in (AnimalKind.VACA, AnimalKind.VAQUILLA, AnimalKind.TORO):
        expected = {
            animal.control_id
            for animal in herd
            if animal.kind is kind
            and animal.status is AnimalStatus.ACTIVE
            and animal.siniiga is None
            and animal.bull_availability is not BullAvailability.SEMEN
        }
        assert expected
        _, total, count = await list_animals(session, ranch_id, AnimalFilters(kind=kind))
        rows, filtered, _ = await list_animals(
            session, ranch_id, AnimalFilters(kind=kind, missing_siniiga=True, page_size=100)
        )
        assert {animal.control_id for animal in rows} == expected
        assert filtered == count == len(expected) < total
