"""Every query across ranches either leaves the demo ranches out or says why it needn't.

A demo ranch (`Ranch.is_demo`) holds made-up cows, so counting it as a rancher's would inflate every
total. Most queries are about one ranch: their function is handed it (`ranch_id`, `ctx`) or
something that belongs to one (`animal`). This file finds the rest by reading the source. Each must
be in `LEAVES_DEMOS_OUT`, and then its code must name `is_demo`, or in `DEMOS_ARE_FINE`, with the
reason. A new report, count or job that forgets the flag fails here.

Its blind spots, listed in `test_what_this_file_cannot_see`: a function that is handed a ranch and
reads others too (`plans.has_pro`), a model without a `ranch_id` column (`support.fake_door_report`)
and raw SQL. Those need their own test, as test_demo_ranch.py has for the ones there are.
"""

import ast
from collections.abc import Iterator
from pathlib import Path

from smartbell.db import Base

ROOT = Path(__file__).resolve().parents[1] / "smartbell"
# seed: the fixture refuses production, and sample_herd fills the one ranch it is given.
# legacy_firestore: the import, tested with a demo in tests/legacy_firestore.
# models: no queries across ranches.
SKIPPED = ("seed", "legacy_firestore", "models")

Function = ast.FunctionDef | ast.AsyncFunctionDef

# A required parameter with one of these names ties the whole function to one ranch.
ONE_RANCH = {
    "ranch_id",
    "ctx",
    "ranch",
    "animal",
    "animal_id",
    "dam",
    "bull_id",
    "event_id",
    "alerts",
    "tasks",
    "request",
    "request_id",
}

LEAVES_DEMOS_OUT = {
    "notifications/digest.py:ranches_wanting",  # Who gets the daily email and push.
    "services/onesignal.py:_animals_of",  # First animal, and how many they registered.
    "services/plans.py:ranch_creation",  # The free plan's one ranch, and the cap.
    "services/plans.py:set_owner_pro",  # Paying ranches.
}

DEMOS_ARE_FINE = {
    "jobs/daily.py:run_all": "keeps each ranch's tasks and projections current, demos too",
    "jobs/backfill_herd_counts.py:run": "rebuilds each ranch's own rows; adds nothing up",
    "notifications/digest.py:pending": "its ranches come from ranches_wanting",
    "notifications/siniiga_escalation.py:notify_support": "a demo can't ask for or hold a SINIIGA",
    "services/siniiga_transfers.py:run_daily": "a demo can't ask for or hold a SINIIGA",
    "services/animals.py:siniiga_holders": "a demo can't hold a SINIIGA",
    "notifications/subscriptions.py:turn_on": "one person's channels; nothing is sent for a demo",
    "notifications/unsubscribe.py:unsubscribe": "one person's channels, all turned off",
    "services/invitations.py:_by_token": "one invitation; a demo has none",
    "services/onesignal.py:_person": "counts through _animals_of, which leaves demos out",
    "services/plans.py:owns_pro_ranch": "a demo never carries a plan",
    "services/ranches.py:list_ranches": "the person's own list, which shows their demo",
    "services/ranches.py:create_owned_ranch": "locks the owner; the count is ranch_creation's",
    "services/demo.py:_find": "looks for the demo",
    "services/demo.py:open_demo": "makes the demo",
}


def _ranch_models() -> set[str]:
    """The models with rows that belong to a ranch, and the ranch itself."""
    return {
        mapper.class_.__name__
        for mapper in Base.registry.mappers
        if mapper.class_.__name__ == "Ranch" or "ranch_id" in mapper.columns
    }


def _functions(tree: ast.Module) -> Iterator[Function]:
    for node in tree.body:
        for inner in node.body if isinstance(node, ast.ClassDef) else [node]:
            if isinstance(inner, Function):
                yield inner


def _required(function: Function) -> set[str]:
    """Its parameters without a default: an optional `ranch_id` means "or every ranch". A route's
    `request: Request` is the web request, not a transfer request."""
    args = function.args
    positional = args.args[: len(args.args) - len(args.defaults)]
    keyword = [a for a, d in zip(args.kwonlyargs, args.kw_defaults, strict=True) if d is None]
    return {
        arg.arg
        for arg in [*positional, *keyword]
        if not (isinstance(arg.annotation, ast.Name) and arg.annotation.id == "Request")
    }


def across_ranches(source: str) -> dict[str, bool]:
    """The functions that query ranches' data without being handed a ranch, and whether each one
    names `is_demo`."""
    models = _ranch_models()
    found = {}
    for function in _functions(ast.parse(source)):
        nodes = list(ast.walk(function))
        names = {node.id for node in nodes if isinstance(node, ast.Name)}
        if not names & {"select", "update", "delete"} or not names & models:
            continue
        if _required(function) & ONE_RANCH:
            continue
        found[function.name] = any(
            isinstance(node, ast.Attribute) and node.attr == "is_demo" for node in nodes
        )
    return found


def _app() -> dict[str, bool]:
    return {
        f"{path.relative_to(ROOT).as_posix()}:{name}": filtered
        for path in sorted(ROOT.rglob("*.py"))
        if path.relative_to(ROOT).parts[0] not in SKIPPED
        for name, filtered in across_ranches(path.read_text()).items()
    }


def test_every_query_across_ranches_is_classified() -> None:
    found = _app()
    new = found.keys() - LEAVES_DEMOS_OUT - DEMOS_ARE_FINE.keys()
    assert not new, (
        f"{sorted(new)} read several ranches. Leave the demo ranches out "
        "(`Ranch.is_demo.is_(False)`) and list them in LEAVES_DEMOS_OUT, or say in DEMOS_ARE_FINE "
        "why a demo ranch does no harm there."
    )


def test_the_list_names_only_what_exists() -> None:
    assert not DEMOS_ARE_FINE.keys() - _app().keys()


def test_those_that_leave_demos_out_still_do() -> None:
    found = _app()
    assert not {name for name in LEAVES_DEMOS_OUT if not found.get(name)}


def test_a_new_count_that_forgets_the_flag_is_caught() -> None:
    forgetful = """
async def total_cows(session):
    return await session.scalar(select(func.count()).select_from(Animal))
"""
    optional = """
async def cows(session, ranch_id=None):
    return await session.scalars(select(Animal))
"""
    careful = """
async def total_ranches(session):
    return await session.scalar(select(func.count(Ranch.id)).where(Ranch.is_demo.is_(False)))
"""
    route = """
async def admin_stats(request: Request, session: SessionDep):
    return await session.scalar(select(func.count(Animal.id)))
"""
    one = """
async def cows_of(session, ranch_id):
    return await session.scalars(select(Animal).where(Animal.ranch_id == ranch_id))
"""

    assert across_ranches(forgetful) == {"total_cows": False}
    assert across_ranches(optional) == {"cows": False}
    assert across_ranches(careful) == {"total_ranches": True}
    assert across_ranches(route) == {"admin_stats": False}
    assert across_ranches(one) == {}


def test_what_this_file_cannot_see() -> None:
    """Not a promise, a warning: whoever writes one of these must test it with a demo ranch."""
    handed_a_ranch = """
async def benchmark(session, ctx):
    return await session.scalar(select(func.avg(MilkHerdLog.liters)))
"""
    no_ranch_column = """
async def taps(session):
    return await session.scalar(select(func.count(FakeDoorTap.id)))
"""
    raw = """
async def total(session):
    return await session.scalar(text("SELECT count(*) FROM animals"))
"""

    assert [across_ranches(source) for source in (handed_a_ranch, no_ranch_column, raw)] == [{}] * 3
