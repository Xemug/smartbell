"""The import itself: export files in, rows out (audit §2.2 and §8).

Stages run parents first, because the models have no relationships: users, ranches and members,
potreros, animals and their events, parents, then the logs that hang off animals and ranches.
Each source document is looked up in `LegacyImportMap` first. One imported before is counted as
"already" and left as it is now, edits in the new app included. One whose row the owner has since
deleted stays deleted, and so does everything that hung off it.

A real run commits in steps, so a dropped connection loses one step and a re-run picks up there
(the map makes every step idempotent): first the people, ranches, members and potreros, then each
ranch's animals and records, then Pro. A dry run does it all in one transaction and rolls it back.
The database is read up front in a few queries and written in bulk, never row by row: the import
runs over a slow link to the hosted database (about 200 ms a round trip from the founder's Mac).

Nothing here stops on a bad value: it imports the safe default and lists the value in the report.
"""

import asyncio
import datetime as dt
import re
import uuid
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import (
    AnimalStatus,
    Breed,
    CalvingTiming,
    CrossbreedLevel,
    DevelopmentStage,
    DietChangeReason,
    EventType,
    GroupPreset,
    GroupSelection,
    GroupType,
    MilkDestination,
    RemovalReason,
    Role,
    Sex,
    TaskCategory,
    TaskKind,
    TaskSource,
    TaskStatus,
)
from smartbell.legacy_firestore import potreros
from smartbell.legacy_firestore.export import Doc, Export, Ref
from smartbell.legacy_firestore.normalise import (
    clean,
    day,
    key,
    map_breed,
    map_crossbreed_level,
    map_removal,
    map_role,
    map_stage,
    map_task_category,
    number,
    parse_location,
    parse_siniiga,
    phone,
    split_name,
)
from smartbell.legacy_firestore.report import Report, anon
from smartbell.models import (
    Animal,
    Event,
    Group,
    LegacyImportMap,
    Membership,
    MilkCowLog,
    MilkHerdLog,
    MilkPrice,
    Ranch,
    RanchSettings,
    Task,
    User,
    derive_kind,
)
from smartbell.schemas.events import AltaPayload
from smartbell.security.permissions import preset
from smartbell.services import milk, revenuecat
from smartbell.services.groups import GENERAL_DESCRIPTION, PRESET_NAMES
from smartbell.services.plans import PRO_ENTITLEMENT
from smartbell.services.projection import reproject_ranch

FIRST_RANCH_NAME = "Mi rancho"
MEMBERS = "Ranches/workesList"
HERD_MILK = "Ranches/productionPerDays"
COW_MILK_DESTINATIONS = {
    "milk": MilkDestination.TANQUE,
    "milkHeifers": MilkDestination.BECERRAS,
    "milkAntibiotics": MilkDestination.ANTIBIOTICOS,
}
# The removal reason for one that doesn't map: a sale to another ranch keeps the SINIIGA free
# for the buyer, where death or slaughter would retire it for good (§7.7).
UNMAPPED_REMOVAL = RemovalReason.VENTA_OTRO_RANCHO
# The founder's decisions (2026-12-04), as the report counts them.
OWNER_DELETED = "under a ranch whose owner deleted their account: skipped"
# The founder's decision (2026-12-19): the team's throwaway logins (test02@smartbell.com ...) and
# the ranches only they own stay behind, so they never reach the new app nor get its email.
TEST_ACCOUNT = re.compile(r"test\d+@smartbell\.com")
TEST_USERS = "Users that are Smartbell test accounts (testNN@smartbell.com): left out"
TEST_OWNED = "under a ranch owned by a Smartbell test account: skipped"
SAME_EMAIL = (
    "Users with no ranch sharing an email with an old account that has one: left out (that one"
    " is imported)"
)
NO_LOCATION = "Ranches with an unreadable location: imported with no location"
MOVE_TO_GONE_POTRERO = (
    "Group_cow_changes into a potrero that no longer exists: skipped (the cow's current potrero"
    " is imported)"
)
# What counts as an animal's history when two share a SINIIGA: the one with more keeps it.
HISTORY = (
    ("CowWeightHeight", "Cows", "cow_id"),
    ("BullWeightHeight", "Bulls", "bull_id"),
    ("CowsDietChanges", "Cows", "cow_id"),
    ("BullDietChanges", "Bulls", "bull_id"),
    ("cowProductionPerDay", "Cows", "cow_id"),
    ("Group_cow_changes", "Cows", "cow_id"),
)
# An animal that lost its SINIIGA: its ranch, control ID, old document and who kept the number.
type _SiniigaLoser = tuple[uuid.UUID, str, str, str, tuple[str, str] | None]
# The map's target for a document seen but with no row of its own: a price another price of the
# same day replaced, or a move into the potrero the cow was already in.
SUPERSEDED = uuid.UUID(int=0)
# The largest value each column holds (Numeric precision), after rounding.
MAX_HERD_LITERS = Decimal("99999999.99")
MAX_COW_LITERS = Decimal("99999.99")
MAX_PRICE = Decimal("999999.99")
MAX_KG = 99999.9
MAX_COUNT = 1_000_000
# Records that belong to an animal: they go with the animal's ranch.
ANIMAL_RECORDS = (
    ("CowWeightHeight", "Cows", "cow_id"),
    ("BullWeightHeight", "Bulls", "bull_id"),
    ("CowsDietChanges", "Cows", "cow_id"),
    ("BullDietChanges", "Bulls", "bull_id"),
    ("Group_cow_changes", "Cows", "cow_id"),
    ("cowProductionPerDay", "Cows", "cow_id"),
)
# RevenueCat reads at once, for Pro (one HTTP call per owner, no database).
REVENUECAT_CONCURRENCY = 8


def ref_id(value: Any) -> str | None:
    """A reference's document id. `productionPerDays.user_id` is a plain uid string."""
    if isinstance(value, Ref):
        return value.id
    text = clean(value)
    return text.rstrip("/").rsplit("/", 1)[-1] if text else None


def liters(value: float) -> Decimal:
    return Decimal(str(round(value, 2)))


def _months(born: dt.date, on: dt.date) -> int:
    return (on.year - born.year) * 12 + on.month - born.month - (on.day < born.day)


def _male_stage_by_age(born: dt.date, today: dt.date) -> DevelopmentStage:
    """§7.6 AUTO bands, only to give a new row a `kind`; the repro engine has the last word."""
    months = _months(born, today)
    if months < 3:
        return DevelopmentStage.BECERRO
    if months < 9:
        return DevelopmentStage.DESTETADO
    return DevelopmentStage.NOVILLO if months < 24 else DevelopmentStage.TORO


class Part:
    """One ranch's share of the export: what a per-ranch step reads in place of the whole."""

    def __init__(self) -> None:
        self.docs: dict[str, list[Doc]] = defaultdict(list)

    def __getitem__(self, collection: str) -> list[Doc]:
        return self.docs.get(collection, [])


def split_by_ranch(export: Export) -> list[tuple[str | None, Part]]:
    """Animals, their records, herd milk, prices and tasks, by the old ranch they belong to.

    A record goes with its animal's ranch. Ranches come in the export's order, then ranch ids the
    export has no ranch for, then None (no ranch at all): those import nothing, only count.
    """
    animal_ranch = {
        (collection, doc.id): ref_id(doc.data.get("ranch_id"))
        for collection in ("Cows", "Bulls")
        for doc in export[collection]
    }
    parts: dict[str | None, Part] = defaultdict(Part)
    for collection in ("Cows", "Bulls", "MilkPrices", "Tasks"):
        for doc in export[collection]:
            parts[ref_id(doc.data.get("ranch_id"))].docs[collection].append(doc)
    for doc in export[HERD_MILK]:
        parts[doc.parent_id or ref_id(doc.data.get("ranch_id"))].docs[HERD_MILK].append(doc)
    for collection, animals, field in ANIMAL_RECORDS:
        for doc in export[collection]:
            animal = ref_id(doc.data.get(field))
            parts[animal_ranch.get((animals, animal or ""))].docs[collection].append(doc)
    order = {doc.id: n for n, doc in enumerate(export["Ranches"])}
    return sorted(
        parts.items(),
        key=lambda item: (item[0] is None, order.get(item[0] or "", len(order)), item[0] or ""),
    )


class Importer:
    def __init__(
        self,
        session: AsyncSession,
        export: Export,
        report: Report,
        today: dt.date,
        fetch_subscriber: revenuecat.FetchSubscriber | None = None,
        *,
        dry_run: bool = True,
        progress: Callable[[str], None] | None = None,
    ):
        self.session = session
        self.export: Export | Part = export
        self.full = export
        self.report = report
        self.today = today
        self.fetch_subscriber = fetch_subscriber
        self.dry_run = dry_run
        self.progress = progress or (lambda _line: None)
        self.map: dict[tuple[str, str], uuid.UUID] = {}
        self.gone: set[tuple[str, str]] = set()
        self.users: dict[str, uuid.UUID] = {}  # uid -> users.id
        self.ranches: dict[str, uuid.UUID] = {}  # Ranches doc id -> ranches.id
        self.ranch_names: dict[uuid.UUID, str] = {}
        self.groups: dict[str, uuid.UUID] = {}
        # (ranch, the old potrero name as `key` reads it) -> potrero; None when two share it.
        self.group_names: dict[tuple[uuid.UUID, str], uuid.UUID | None] = {}
        self.name_ids: dict[tuple[uuid.UUID, str], set[uuid.UUID]] = defaultdict(set)
        # Ranches skipped with all they hold (old doc id -> why, as the report says it), and the
        # animals in them: their owner deleted their account, or is a test account.
        self.dropped_ranches: dict[str, str] = {}
        self.test_uids: set[str] = set()
        self.dropped_animals: set[tuple[str, str]] = set()
        # Shared SINIIGAs: each holder's (minus its history, registered), and who lost the number.
        # Plain values, not rows: a failed flush expires every row, and the lines are still
        # written then (see `run`).
        self.siniiga_rank: dict[tuple[str, str], tuple[int, dt.datetime]] = {}
        self.siniiga_losers: list[_SiniigaLoser] = []
        self.animals: dict[tuple[str, str], tuple[uuid.UUID, uuid.UUID]] = {}  # -> (id, ranch)
        self.births: dict[uuid.UUID, dt.date] = {}
        self.touched: set[uuid.UUID] = set()  # ranches whose animals need re-projecting
        # LastCalving and LactatingCycle of new animals, for their events after the flush.
        self.calvings: dict[uuid.UUID, tuple[dt.date | None, int]] = {}
        # What the database already holds, read once up front (see the module docstring).
        self.users_by_uid: dict[str, User] = {}
        self.taken_emails: set[str] = set()
        self.memberships: set[tuple[uuid.UUID, uuid.UUID]] = set()
        self.ranch_groups: dict[uuid.UUID, list[Group]] = defaultdict(list)
        self.group_rows: dict[uuid.UUID, Group] = {}
        self.animal_rows: dict[uuid.UUID, Animal] = {}  # held, so lookups never hit the database
        self.control_ids: dict[uuid.UUID, set[str]] = defaultdict(set)
        self.herd_days: set[tuple[uuid.UUID, dt.date]] = set()
        self.cow_days: set[tuple[uuid.UUID, dt.date, MilkDestination]] = set()
        self.price_days: set[tuple[uuid.UUID, dt.date]] = set()
        self.built: dict[tuple[str, str], str] = {}  # new animals' control IDs, for SINIIGA lines
        self.new_ranches: set[uuid.UUID] = set()
        self.saved_losers = 0  # How many of `siniiga_losers` a committed step holds.
        # Each old animal's old ranch, for parents in a ranch whose step hasn't run yet.
        self.animal_ranch: dict[tuple[str, str], str | None] = {
            (collection, doc.id): ref_id(doc.data.get("ranch_id"))
            for collection in ("Cows", "Bulls")
            for doc in export[collection]
        }
        self.several_herd_logs = 0

    # --- The map ----------------------------------------------------------------------------

    async def _load_map(self) -> None:
        for row in await self.session.scalars(select(LegacyImportMap)):
            self.map[(row.collection, row.doc_id)] = row.target_id
        targets: dict[str, type[User] | type[Ranch] | type[Group] | type[Animal]] = {
            "Users": User,
            "Ranches": Ranch,
            "Groups": Group,
            "Cows": Animal,
            "Bulls": Animal,
        }
        for collection, model in targets.items():
            ids = [target for (name, _), target in self.map.items() if name == collection]
            if not ids:
                continue
            alive = set(await self.session.scalars(select(model.id).where(model.id.in_(ids))))
            self.gone |= {
                (name, doc)
                for (name, doc), target in self.map.items()
                if name == collection and target not in alive
            }

    def _seen(self, collection: str, doc_id: str) -> uuid.UUID | None:
        """The row an earlier run made, counted as "already" (or "skipped" if it was deleted)."""
        target = self.map.get((collection, doc_id))
        if target is not None:
            tally = self.report.tally(collection)
            if (collection, doc_id) in self.gone:
                tally.skipped += 1
                return None
            tally.already += 1
        return target

    def _remember(
        self, collection: str, doc_id: str, target: uuid.UUID, *, created: bool = True
    ) -> None:
        self.session.add(LegacyImportMap(collection=collection, doc_id=doc_id, target_id=target))
        self.map[(collection, doc_id)] = target
        tally = self.report.tally(collection)
        if created:
            tally.created += 1
        else:
            tally.skipped += 1

    def _docs(self, collection: str) -> list[Doc]:
        docs = self.export[collection]
        self.report.tally(collection).read += len(docs)
        return docs

    def _skip(self, collection: str, why: str | None = None) -> None:
        self.report.tally(collection).skipped += 1
        if why:
            self.report.anomaly(why)

    def _dropped(self, collection: str, ranch_ref: Any) -> bool:
        """Skips a document of a ranch left behind with all it holds (founder's decisions)."""
        why = self.dropped_ranches.get(ref_id(ranch_ref) or "")
        if why is None:
            return False
        self.report.tally(collection).skipped += 1
        self.report.decided(f"{collection} {why}")
        return True

    # --- Run --------------------------------------------------------------------------------

    async def run(self) -> Report:
        self.report.left_behind = dict(self.full.left_behind)
        await self._load_map()
        # Step 1: people, ranches, members and every ranch's potreros.
        await self._load_people()
        await self._users()
        await self._ranches()
        await self._load_memberships()
        await self._members()
        await self._load_groups()
        await self._groups()
        await self._checkpoint("users, ranches, members and potreros")
        # Step 2: each ranch's animals and records, one ranch at a time.
        await self._seen_animals()
        await self._load_records()
        keepers = await self._siniiga_keepers()
        units = split_by_ranch(self.full)
        try:
            for n, (ranch_ref, part) in enumerate(units, 1):
                self.export = part
                await self._ranch_unit(keepers)
                await self._checkpoint(f"ranch {n}/{len(units)} ({ranch_ref or 'no ranch'})")
        except BaseException:
            # The saved ranches' lines, or nobody sees them: a re-run counts those as "already".
            self._siniiga_lines(self.siniiga_losers[: self.saved_losers])
            raise
        self.export = self.full
        self._siniiga_lines(self.siniiga_losers)
        if self.several_herd_logs:
            self.report.anomaly(
                f"{HERD_MILK}: {self.several_herd_logs} days had several logs; their litres were"
                " added up."
            )
        # Step 3: Pro, committed by the caller.
        await self._pro()
        await self.session.flush()
        return self.report

    async def _ranch_unit(self, keepers: dict[str, tuple[str, str] | None]) -> None:
        await self._animals(keepers)
        await self._weights()
        await self._diets()
        await self._group_changes()
        await self._herd_milk()
        await self._cow_milk()
        await self._prices()
        await self._tasks()
        await self.session.flush()
        for ranch_id in self.touched:
            await reproject_ranch(self.session, ranch_id, self.today)
        self.touched.clear()

    async def _checkpoint(self, step: str) -> None:
        """Ends a step: committed on a real run, so a re-run resumes after it."""
        if self.dry_run:
            await self.session.flush()
            self.progress(f"{step}: done (dry run, nothing saved)")
            return
        if self.session.in_transaction():
            await self.session.commit()
        self.saved_losers = len(self.siniiga_losers)
        self.progress(f"{step}: saved")

    # --- What the database holds, read once -----------------------------------------------------

    async def _load_people(self) -> None:
        uids = {doc.id for doc in self.export["Users"]} | {
            uid for doc in self.export["Ranches"] if (uid := ref_id(doc.data.get("user_id")))
        }
        emails = {
            email
            for doc in self.export["Users"]
            if (email := (clean(doc.data.get("email")) or "").lower())
        }
        if uids:
            for user in await self.session.scalars(select(User).where(User.firebase_uid.in_(uids))):
                self.users_by_uid[user.firebase_uid or ""] = user
        if emails:
            self.taken_emails = {
                email
                for email in await self.session.scalars(
                    select(func.lower(User.email)).where(func.lower(User.email).in_(emails))
                )
                if email
            }

    async def _load_memberships(self) -> None:
        if ranch_ids := [r for r in self.ranch_names if r not in self.new_ranches]:
            self.memberships |= {
                (user_id, ranch_id)
                for user_id, ranch_id in await self.session.execute(
                    select(Membership.user_id, Membership.ranch_id).where(
                        Membership.ranch_id.in_(ranch_ids)
                    )
                )
            }

    async def _load_groups(self) -> None:
        ranch_ids = list(self.ranch_names)
        if not ranch_ids:
            return
        for group in await self.session.scalars(select(Group).where(Group.ranch_id.in_(ranch_ids))):
            self.ranch_groups[group.ranch_id].append(group)
            self.group_rows[group.id] = group

    async def _load_records(self) -> None:
        """Internal IDs, and the days that already have milk or a price: never written twice."""
        ranch_ids = list(self.ranch_names)
        if not ranch_ids:
            return
        for ranch_id, control_id in await self.session.execute(
            select(Animal.ranch_id, Animal.control_id).where(Animal.ranch_id.in_(ranch_ids))
        ):
            self.control_ids[ranch_id].add(control_id)
        self.herd_days = set(
            (ranch_id, on)
            for ranch_id, on in await self.session.execute(
                select(MilkHerdLog.ranch_id, MilkHerdLog.date).where(
                    MilkHerdLog.ranch_id.in_(ranch_ids)
                )
            )
        )
        self.price_days = set(
            (ranch_id, on)
            for ranch_id, on in await self.session.execute(
                select(MilkPrice.ranch_id, MilkPrice.effective_on).where(
                    MilkPrice.ranch_id.in_(ranch_ids)
                )
            )
        )
        if self.animal_rows:  # Only animals in the database can have logs already.
            self.cow_days = set(
                (animal_id, on, dest)
                for animal_id, on, dest in await self.session.execute(
                    select(MilkCowLog.animal_id, MilkCowLog.date, MilkCowLog.destination).where(
                        MilkCowLog.animal_id.in_(list(self.animal_rows))
                    )
                )
            )

    def _general(self, ranch_id: uuid.UUID) -> Group:
        """The ranch's General potrero, made the first time it's needed (as the app does)."""
        for group in self.ranch_groups[ranch_id]:
            if group.preset is GroupPreset.GENERAL:
                return group
        general = Group(
            id=uuid.uuid4(),
            ranch_id=ranch_id,
            name=PRESET_NAMES[GroupPreset.GENERAL],
            description=GENERAL_DESCRIPTION,
            type=GroupType.PRESET,
            preset=GroupPreset.GENERAL,
        )
        self.session.add(general)
        self.ranch_groups[ranch_id].append(general)
        self.group_rows[general.id] = general
        return general

    # --- People and ranches -------------------------------------------------------------------

    def _empty_twins(self) -> set[str]:
        """Old accounts to leave out because another old account with their email has the data.

        The founder's decision (2026-12-04): two old accounts with one email are one person, and
        their ranch must not be lost. The account that owns or works a ranch is imported, so the
        login the person actually uses keeps working; the empty one is left out. When more than
        one has data, nothing is decided here: the later one stays an anomaly for support, so an
        unverified email can never hand one person's ranch to another account.
        """
        with_data: set[str] = set()
        for ranch in self.export["Ranches"]:
            with_data.add(ref_id(ranch.data.get("user_id")) or "")
            workers = ranch.data.get("workesList")
            for worker in workers if isinstance(workers, list) else []:
                if isinstance(worker, dict):
                    with_data.add(ref_id(worker.get("user")) or "")
        by_email: dict[str, list[str]] = defaultdict(list)
        for doc in self.export["Users"]:
            if email := (clean(doc.data.get("email")) or "").lower():
                by_email[email].append(doc.id)
        empty: set[str] = set()
        for uids in by_email.values():
            keep = [uid for uid in uids if uid in with_data]
            if len(uids) > 1 and len(keep) == 1:
                empty |= set(uids) - set(keep)
        return empty

    async def _users(self) -> None:
        empty_twins = self._empty_twins()
        for doc in self._docs("Users"):
            uid = doc.id
            if (target := self._seen("Users", uid)) is not None:
                self.users[uid] = target
                continue
            if ("Users", uid) in self.map:
                continue
            if uid in empty_twins:
                self.report.tally("Users").skipped += 1
                self.report.decided(SAME_EMAIL)
                continue
            if TEST_ACCOUNT.fullmatch((clean(doc.data.get("email")) or "").lower()):
                self.test_uids.add(uid)
                self.report.tally("Users").skipped += 1
                self.report.decided(TEST_USERS)
                continue
            found = self.users_by_uid.get(uid)
            if found is not None:  # Signed in to the new app before the import ran.
                self.users[uid] = found.id
                self._remember("Users", uid, found.id)
                continue
            email = (clean(doc.data.get("email")) or "").lower()
            if not email:
                self._skip("Users", f"Users {anon(uid)}: no email, so not imported.")
                continue
            if email[:320] in self.taken_emails or email in self.taken_emails:
                self._skip(
                    "Users",
                    f"Users {anon(uid)}: the email is already on another account (in the new"
                    " app, or an old account earlier in this export); not imported.",
                )
                continue
            first, last = split_name(doc.data.get("display_name"), doc.data.get("userName"))
            photo = clean(doc.data.get("photo_url"))
            user = User(
                id=uuid.uuid4(),
                firebase_uid=uid,
                first_name=first or "Usuario",
                last_name=last,
                phone=phone(doc.data.get("phone_number")),
                email=email[:320],
                photo_url=photo
                if photo and photo.startswith("http") and len(photo) <= 2048
                else None,
            )
            if isinstance(created := doc.data.get("created_time"), dt.datetime):
                user.created_at = created
            self.session.add(user)
            self.taken_emails.add(user.email)
            self.users_by_uid[uid] = user
            self.users[uid] = user.id
            self._remember("Users", uid, user.id)
        await self.session.flush()

    async def _ranches(self) -> None:
        uids = {doc.id for doc in self.export["Users"]}
        member_uids = set(self.users)
        children: list[RanchSettings | Membership] = []
        for doc in self._docs("Ranches"):
            name = (clean(doc.data.get("ranch_name")) or FIRST_RANCH_NAME)[:120]
            if (target := self._seen("Ranches", doc.id)) is not None:
                self.ranches[doc.id] = target
                self.ranch_names[target] = name
                continue
            if ("Ranches", doc.id) in self.map:
                continue
            owner_uid = ref_id(doc.data.get("user_id"))
            owner = self.users.get(owner_uid or "")
            tested = owner_uid in self.test_uids
            if owner is None and owner_uid and (tested or self._owner_deleted(owner_uid, uids)):
                whose = "is a test account" if tested else "deleted their account"
                workers = doc.data.get("workesList")
                if isinstance(workers, list) and any(
                    isinstance(w, dict) and ref_id(w.get("user")) in member_uids for w in workers
                ):
                    # Someone else still works it: not the case the founder decided. Support looks.
                    self._skip(
                        "Ranches",
                        f"Ranches {doc.id}: its owner {whose}, but it has members; skipped.",
                    )
                    continue
                # The founder's decisions: it stays behind with all of it.
                self.dropped_ranches[doc.id] = TEST_OWNED if tested else OWNER_DELETED
                self.report.tally("Ranches").skipped += 1
                self.report.decided(
                    "Ranches owned by a Smartbell test account: skipped"
                    if tested
                    else "Ranches whose owner deleted their account: skipped"
                )
                continue
            if owner is None:
                self._skip("Ranches", f"Ranches {doc.id}: its owner wasn't imported; skipped.")
                continue
            location = parse_location(doc.data.get("location"))
            if location is None and clean(doc.data.get("location")):
                self.report.decided(NO_LOCATION)
            ranch = Ranch(
                id=uuid.uuid4(),
                name=name,
                latitude=location[0] if location else None,
                longitude=location[1] if location else None,
                owner_user_id=owner,
                # Missing means no, so nobody is asked again (§7.7, siniiga-compliance).
                has_siniiga_numbers=doc.data.get("siniigaNumbers") is True,
            )
            if isinstance(created := doc.data.get("created_time"), dt.datetime):
                ranch.created_at = created
            self.session.add(ranch)
            declared = number(doc.data.get("total_cows"))
            children += [
                RanchSettings(
                    ranch_id=ranch.id,
                    target_cow_count=int(declared) if declared and declared <= MAX_COUNT else None,
                ),
                Membership(
                    user_id=owner,
                    ranch_id=ranch.id,
                    role=Role.DUENO,
                    permissions=preset(Role.DUENO),
                ),
            ]
            self.memberships.add((owner, ranch.id))
            self.new_ranches.add(ranch.id)
            self.ranches[doc.id] = ranch.id
            self.ranch_names[ranch.id] = name
            self._remember("Ranches", doc.id, ranch.id)
        await self.session.flush()  # The ranches first: their settings and members point at them.
        self.session.add_all(children)
        await self.session.flush()

    def _owner_deleted(self, uid: str, uids: set[str]) -> bool:
        """The owner deleted their account: not in a Users export that has users, nor in the app."""
        if not uids or uid in uids:
            return False  # No Users file read: can't tell, so it stays an anomaly.
        return uid not in self.users_by_uid

    async def _members(self) -> None:
        for doc in self.export["Ranches"]:
            ranch_id = self.ranches.get(doc.id)
            owner_uid = ref_id(doc.data.get("user_id"))
            workers = doc.data.get("workesList")
            if ranch_id is None or not isinstance(workers, list):
                continue
            for worker in workers:
                if not isinstance(worker, dict):
                    continue
                uid = ref_id(worker.get("user"))
                if not uid or uid == owner_uid:
                    continue
                self.report.tally(MEMBERS).read += 1
                key = f"{doc.id}:{uid}"
                if self._seen(MEMBERS, key) is not None or (MEMBERS, key) in self.map:
                    continue
                user_id = self.users.get(uid)
                if user_id is None and uid in self.test_uids:
                    self.report.tally(MEMBERS).skipped += 1
                    self.report.decided(f"{MEMBERS}: a Smartbell test account, left out")
                    continue
                if user_id is None:
                    self._skip(MEMBERS, f"Ranches {doc.id}: member {anon(uid)} wasn't imported.")
                    continue
                if (user_id, ranch_id) in self.memberships:
                    self.report.tally(MEMBERS).already += 1  # Invited again in the new app.
                    continue
                raw = worker.get("rol")
                role = map_role(raw)
                if role is None:
                    # The least access (§7.8): the owner can raise it.
                    self.report.not_mapped("workesList.rol", raw)
                    role = Role.NUTRIOLOGO
                elif role is Role.DUENO:
                    # A ranch has one owner; a second "Dueño" gets everything an Admin has.
                    self.report.anomaly(
                        f"Ranches {doc.id}: member {anon(uid)} said Dueño; imported as Admin."
                    )
                    role = Role.ADMINISTRADOR
                self.session.add(
                    Membership(
                        user_id=user_id, ranch_id=ranch_id, role=role, permissions=preset(role)
                    )
                )
                self.memberships.add((user_id, ranch_id))
                self._remember(MEMBERS, key, user_id)
        await self.session.flush()

    # --- Potreros -----------------------------------------------------------------------------

    async def _groups(self) -> None:
        by_ranch: dict[uuid.UUID, list[Doc]] = defaultdict(list)
        new: list[Group] = []
        for doc in self._docs("Groups"):
            ranch_id = self.ranches.get(ref_id(doc.data.get("ranch_id")) or "")
            if (target := self._seen("Groups", doc.id)) is not None:
                self.groups[doc.id] = target
                if ranch_id is not None:
                    self._name_group(ranch_id, doc.data.get("name"), target)
                continue
            if ("Groups", doc.id) in self.map:  # Deleted in the new app since the last run.
                if ranch_id is not None:
                    self._name_group(ranch_id, doc.data.get("name"), None)
                continue
            if ranch_id is None:
                if not self._dropped("Groups", doc.data.get("ranch_id")):
                    self._skip("Groups", f"Groups {doc.id}: its ranch wasn't imported.")
                continue
            by_ranch[ranch_id].append(doc)
        for ranch_id, docs in by_ranch.items():
            existing = list(self.ranch_groups[ranch_id])
            by_preset = {
                group.preset: group.id
                for group in existing
                if group.preset is not None and group.selection is GroupSelection.MANUAL
            }
            legacy = [
                potreros.Legacy(
                    doc.id,
                    doc.data.get("name") if isinstance(doc.data.get("name"), str) else None,
                    doc.create_time,
                )
                for doc in docs
            ]
            descriptions = {doc.id: clean(doc.data.get("description")) for doc in docs}
            old_names = {doc.id: doc.data.get("name") for doc in docs}
            placements = potreros.place(
                self.ranch_names[ranch_id],
                [
                    potreros.Existing(
                        group.name, group.preset, group.selection is GroupSelection.MANUAL
                    )
                    for group in existing
                ],
                legacy,
            )
            for placement in placements:
                if placement.merge_into is not None:
                    if placement.merge_into is GroupPreset.GENERAL:
                        merged = self._general(ranch_id)
                    else:  # A preset the ranch has: one potrero.
                        merged = self.group_rows[by_preset[placement.merge_into]]
                    if merged.description is None and descriptions[placement.doc_id]:
                        merged.description = (descriptions[placement.doc_id] or "")[:120]
                    group_id = merged.id
                else:
                    description = descriptions[placement.doc_id]
                    group = Group(
                        id=uuid.uuid4(),
                        ranch_id=ranch_id,
                        name=placement.name,
                        description=description[:120] if description else None,
                        type=GroupType.PRESET if placement.preset else GroupType.CUSTOM,
                        preset=placement.preset,
                        selection=GroupSelection.MANUAL,
                    )
                    new.append(group)
                    self.ranch_groups[ranch_id].append(group)
                    self.group_rows[group.id] = group
                    group_id = group.id
                    if placement.preset is not None:
                        by_preset[placement.preset] = group_id
                if placement.line:
                    self.report.potreros.append(placement.line)
                self.groups[placement.doc_id] = group_id
                self._name_group(ranch_id, old_names[placement.doc_id], group_id)
                self._remember("Groups", placement.doc_id, group_id)
        # Rows with the same empty columns go in one statement: SQLAlchemy batches only those.
        new.sort(key=lambda group: (group.description is None, group.preset is None))
        self.session.add_all(new)
        await self.session.flush()

    def _name_group(self, ranch_id: uuid.UUID, name: Any, group_id: uuid.UUID | None) -> None:
        """Remembers a potrero by its old name: the live app's moves name it, they don't link it.

        None is a potrero that is no longer there: a move with its name can't be placed, and the
        name must not fall to another potrero that shares it.
        """
        if not isinstance(name, str) or (cleaned := clean(name)) is None:
            return
        name_key = (ranch_id, key(cleaned))
        if group_id is not None:
            self.name_ids[name_key].add(group_id)
        if group_id is None or (
            name_key in self.group_names and self.group_names[name_key] != group_id
        ):
            self.group_names[name_key] = None  # Two old potreros had this name: can't tell which.
        else:
            self.group_names[name_key] = group_id

    async def _move_target(
        self, doc: Doc, ranch_id: uuid.UUID
    ) -> tuple[uuid.UUID | None, str | None]:
        """Where a move went: by reference if it has one, else by name in the cow's ranch.

        Returns the potrero, or None with why it can't be placed. None with no reason is a potrero
        that no longer exists: the founder decided to skip those moves. A name is the potrero's
        name today: one renamed in the old app since can't be traced.
        """
        if doc.data.get("groups_id") is not None:
            found = self.groups.get(ref_id(doc.data.get("groups_id")) or "")
            return found, None if found else "its potrero wasn't imported"
        if doc.data.get("ranch_id") is not None and ranch_id != self.ranches.get(
            ref_id(doc.data.get("ranch_id")) or ""
        ):
            # Made in a ranch the cow has since left: its potreros aren't hers now.
            return None, "made in another ranch"
        name = doc.data.get("group_name")
        if not isinstance(name, str) or (cleaned := clean(name)) is None:
            return None, "no potrero named"
        name_key = (ranch_id, key(cleaned))
        if name_key in self.group_names:
            found = self.group_names[name_key]
            if found is None and self.name_ids[name_key]:
                return None, "more than one potrero had that name"
            return found, None
        if name_key[1] == potreros.GENERAL:  # Rule 2: "General" is the new app's General.
            general = self._general(ranch_id).id
            self.group_names[name_key] = general
            return general, None
        return None, None

    # --- Animals ------------------------------------------------------------------------------

    def _animal_ref(self, collection: str, value: Any) -> tuple[uuid.UUID, uuid.UUID] | None:
        doc_id = ref_id(value)
        return self.animals.get((collection, doc_id)) if doc_id else None

    def _history(self) -> Counter[tuple[str, str]]:
        """How many records each animal has: events (moves, a last calving), weights, milk logs
        and diet changes."""
        counts: Counter[tuple[str, str]] = Counter()
        for collection, animals, field in HISTORY:
            for doc in self.export[collection]:
                if (animal := ref_id(doc.data.get(field))) is not None:
                    counts[(animals, animal)] += 1
        for doc in self.export["Cows"]:
            if day(doc.data.get("LastCalving")) is not None:
                counts[("Cows", doc.id)] += 1
        return counts

    async def _siniiga_keepers(self) -> dict[str, tuple[str, str] | None]:
        """For each number two would-be-active animals share, the one that keeps it.

        The founder's rule (2026-12-04): the one with more history, then the one registered first,
        then the lower document id. It is (collection, doc id), or None when an active animal
        already in the database holds the number: that one keeps it.
        """
        holders: dict[str, list[tuple[str, Doc]]] = defaultdict(list)
        for collection in ("Cows", "Bulls"):
            for doc in self.export[collection]:
                if (
                    (collection, doc.id) in self.map
                    or ref_id(doc.data.get("ranch_id")) not in self.ranches
                    or self._removal(doc, collection, quiet=True)
                ):
                    continue
                number_ = parse_siniiga(doc.data.get("SINIIGA"))
                if number_:
                    holders[number_].append((collection, doc))
        history = self._history()
        never = dt.datetime.max.replace(tzinfo=dt.UTC)
        keepers: dict[str, tuple[str, str] | None] = {}
        for number_, docs in holders.items():
            if len(docs) < 2:
                continue
            for collection, doc in docs:
                created = doc.data.get("created_time")
                registered = created if isinstance(created, dt.datetime) else doc.create_time
                self.siniiga_rank[(collection, doc.id)] = (
                    -history[(collection, doc.id)],
                    registered or never,
                )
            collection, doc = min(docs, key=lambda d: (self.siniiga_rank[(d[0], d[1].id)], d[1].id))
            keepers[number_] = (collection, doc.id)
        if holders:
            held = await self.session.scalars(
                select(Animal.siniiga).where(
                    Animal.siniiga.in_(list(holders)), Animal.status == AnimalStatus.ACTIVE
                )
            )
            keepers |= {number_: None for number_ in held if number_}
        return keepers

    def _siniiga_lines(self, losers: list[_SiniigaLoser]) -> None:
        """One line per animal that lost its SINIIGA, naming the one that kept it and why."""
        for ranch_id, control_id, collection, doc_id, keeper in losers:
            if keeper is None:
                where = "otro animal activo que ya está en la app"
            elif keeper not in self.built:  # In a ranch the stopped run didn't get to.
                where = f"el animal {keeper[0]} {keeper[1]}, que aún no se importa"
            else:
                other = self.built[keeper]
                ours, theirs = self.siniiga_rank[(collection, doc_id)], self.siniiga_rank[keeper]
                why = (
                    ", que tiene más historial"
                    if theirs[0] != ours[0]
                    else ", que se registró antes"
                    if theirs[1] != ours[1]
                    else ""
                )
                where = f"el animal {other} ({keeper[0]} {keeper[1]}){why}"
            self.report.siniiga_to_fix.append(
                f"Rancho {self.ranch_names[ranch_id]}: el animal {control_id}"
                f" ({collection} {doc_id}) se importó sin su SINIIGA porque lo conserva {where}."
            )

    def _removal(self, doc: Doc, collection: str, *, quiet: bool = False) -> RemovalReason | None:
        data = doc.data
        reason, sold = data.get("delete_Reason"), data.get("sold_type")
        is_dead = data.get("isDead") is True
        if not (
            is_dead or clean(reason) or clean(sold) or isinstance(data.get("DeleteAt"), dt.datetime)
        ):
            return None
        mapped = map_removal(reason, sold, is_dead=is_dead)
        if mapped is None:
            if quiet:
                return UNMAPPED_REMOVAL
            self.report.not_mapped(f"{collection}.delete_Reason/sold_type", f"{reason!r}/{sold!r}")
            return UNMAPPED_REMOVAL
        return mapped

    async def _seen_animals(self) -> None:
        """Animals an earlier run imported, from every ranch, read in one query."""
        targets: dict[tuple[str, str], uuid.UUID] = {}
        for collection in ("Cows", "Bulls"):
            for doc in self._docs(collection):
                if (target := self._seen(collection, doc.id)) is not None:
                    targets[(collection, doc.id)] = target
        if not targets:
            return
        for animal in await self.session.scalars(
            select(Animal).where(Animal.id.in_(list(targets.values())))
        ):
            self.animal_rows[animal.id] = animal
        for source, target in targets.items():
            animal = self.animal_rows[target]
            self.animals[source] = (target, animal.ranch_id)
            self.births[target] = animal.birth_date

    async def _animals(self, keepers: dict[str, tuple[str, str] | None]) -> None:
        new: list[tuple[Animal, Doc, str]] = []
        for collection, sex in (("Cows", Sex.HEMBRA), ("Bulls", Sex.MACHO)):
            for doc in self.export[collection]:
                if (collection, doc.id) in self.map:
                    continue
                ranch_id = self.ranches.get(ref_id(doc.data.get("ranch_id")) or "")
                if ranch_id is None:
                    if self._dropped(collection, doc.data.get("ranch_id")):
                        self.dropped_animals.add((collection, doc.id))
                    else:
                        self._skip(collection, f"{collection} {doc.id}: its ranch wasn't imported.")
                    continue
                built = self._build_animal(
                    doc, collection, sex, ranch_id, self.control_ids, keepers
                )
                if built is None:
                    continue
                animal = built
                self.session.add(animal)
                self.animal_rows[animal.id] = animal
                self.built[(collection, doc.id)] = animal.control_id
                self.animals[(collection, doc.id)] = (animal.id, ranch_id)
                self.births[animal.id] = animal.birth_date
                self.touched.add(ranch_id)
                self._remember(collection, doc.id, animal.id)
                new.append((animal, doc, collection))
        if not new:
            return
        await self.session.flush()  # The animals first: their events and parents point at them.
        for animal, doc, collection in new:
            self._events_of_new_animal(animal, doc, collection)
            self._parents(animal, doc, collection)

    def _build_animal(
        self,
        doc: Doc,
        collection: str,
        sex: Sex,
        ranch_id: uuid.UUID,
        control_ids: dict[uuid.UUID, set[str]],
        keepers: dict[str, tuple[str, str] | None],
    ) -> Animal | None:
        data = doc.data
        removal = self._removal(doc, collection)
        if removal is RemovalReason.ERROR_REGISTRO:
            # The live app deleted these outright (audit §2.2); a leftover stays deleted.
            self._skip(collection, f"{collection} {doc.id}: removed as a data error; skipped.")
            return None

        id_field = "Cow_Internall_ID" if sex is Sex.HEMBRA else "Bull_Internal_ID"
        control_id = (clean(data.get(id_field)) or "")[:60]
        if not control_id:
            control_id = f"SIN-ID-{doc.id[:8]}"
            self.report.anomaly(f"{collection} {doc.id}: no internal ID; imported as {control_id}.")
        taken = control_ids[ranch_id]
        if control_id in taken:
            base, n = control_id, 2
            while f"{base[:54]} ({n})" in taken:
                n += 1
            control_id = f"{base[:54]} ({n})"
            self.report.anomaly(
                f"{collection} {doc.id}: internal ID used twice in its ranch; imported as"
                f" {control_id}."
            )
        taken.add(control_id)

        birth = day(data.get("Birthday"))
        if birth is None or birth > self.today:
            birth = day(data.get("created_time")) or day(doc.create_time) or self.today
            birth = min(birth, self.today)
            self.report.anomaly(f"{collection} {doc.id}: no usable birthday; used {birth}.")

        breed = Breed.HOLSTEIN
        if clean(data.get("Breed")):
            breed = map_breed(data.get("Breed")) or Breed.OTRA
            if map_breed(data.get("Breed")) is None:
                self.report.not_mapped(f"{collection}.Breed", data.get("Breed"))
        level = CrossbreedLevel.FB
        if clean(data.get("CrossBreed_Level")):
            mapped_level = map_crossbreed_level(data.get("CrossBreed_Level"))
            if mapped_level is None:
                self.report.not_mapped(
                    f"{collection}.CrossBreed_Level", data.get("CrossBreed_Level")
                )
            level = mapped_level or CrossbreedLevel.FB
        contributing = None
        if level is not CrossbreedLevel.FB:
            contributing = map_breed(data.get("CrossBreed"))
            if contributing is None:
                self.report.not_mapped(f"{collection}.CrossBreed", data.get("CrossBreed"))
                contributing = Breed.OTRA

        age_field = "AgeClass_Cow" if sex is Sex.HEMBRA else "AgeClass_Bull"
        stage = map_stage(sex, data.get(age_field))
        if stage is None:
            self.report.not_mapped(f"{collection}.{age_field}", data.get(age_field))
            stage = DevelopmentStage.AUTO

        raw_siniiga = clean(data.get("SINIIGA"))
        siniiga = parse_siniiga(raw_siniiga)
        legacy_siniiga = None
        siniiga_keeper: tuple[str, str] | None = (collection, doc.id)
        if raw_siniiga and siniiga is None:
            legacy_siniiga = raw_siniiga[:60]
            self.report.anomaly(f"{collection} {doc.id}: SINIIGA doesn't parse; kept aside.")
        elif siniiga in keepers and removal is None:
            siniiga_keeper = keepers[siniiga]
            if siniiga_keeper != (collection, doc.id):
                # The founder's rule: imported without it, kept aside, for the rancher to fix.
                legacy_siniiga, siniiga = (raw_siniiga or "")[:60] or None, None

        lactations = (
            int(min(number(data.get("LactatingCycle")) or 0, 30)) if sex is Sex.HEMBRA else 0
        )
        last_calving = day(data.get("LastCalving")) if sex is Sex.HEMBRA else None
        if last_calving is not None and not birth < last_calving <= self.today:
            last_calving = None
        has_calved = lactations > 0 or last_calving is not None
        kind_stage = stage
        if sex is Sex.MACHO and stage is DevelopmentStage.AUTO:
            kind_stage = _male_stage_by_age(birth, self.today)
        kind = derive_kind(sex, kind_stage, has_calved=has_calved)

        group_id = self.groups.get(ref_id(data.get("groups")) or "") if sex is Sex.HEMBRA else None
        photo = clean(data.get("image") or data.get("imgage"))
        removed_at = data.get("DeleteAt") if isinstance(data.get("DeleteAt"), dt.datetime) else None
        if removal and removed_at is None:
            # The last date the live app knew of it, not the import's: old removals stay old.
            removed_at = next(
                (
                    value
                    for value in (
                        data.get("updated_time"),
                        data.get("created_time"),
                        doc.create_time,
                    )
                    if isinstance(value, dt.datetime)
                ),
                None,
            )
            self.report.anomaly(
                f"{collection} {doc.id}: removed with no date; dated {day(removed_at) or 'today'}."
            )
        animal = Animal(
            id=uuid.uuid4(),
            ranch_id=ranch_id,
            sex=sex,
            kind=kind,
            control_id=control_id,
            siniiga=siniiga,
            legacy_siniiga=legacy_siniiga,
            birth_date=birth,
            breed=breed,
            crossbreed_level=level,
            contributing_breed=contributing,
            development_stage=stage,
            photo_url=photo if photo and photo.startswith("http") and len(photo) <= 2048 else None,
            group_id=group_id,
            status=AnimalStatus.REMOVED if removal else AnimalStatus.ACTIVE,
            removed_reason=removal,
            removed_at=(removed_at or dt.datetime.now(dt.UTC)) if removal else None,
            lactation_number=lactations if sex is Sex.HEMBRA and has_calved else None,
        )
        if isinstance(created := data.get("created_time"), dt.datetime):
            animal.created_at = created
        # Kept for the events, which are written after the flush.
        self.calvings[animal.id] = (last_calving, lactations)
        if siniiga_keeper != (collection, doc.id):
            self.siniiga_losers.append((ranch_id, control_id, collection, doc.id, siniiga_keeper))
        return animal

    def _event(
        self,
        animal_id: uuid.UUID,
        ranch_id: uuid.UUID,
        on: dt.date,
        payload: dict[str, Any],
        recorded_by: uuid.UUID | None = None,
    ) -> Event:
        event = Event(
            id=uuid.uuid4(),
            ranch_id=ranch_id,
            animal_id=animal_id,
            type=EventType(payload["type"]),
            occurred_on=on,
            recorded_by=recorded_by,
            payload=payload,
        )
        self.session.add(event)
        return event

    def _creator(self, doc: Doc) -> uuid.UUID | None:
        for field in ("created_by", "user_id"):
            found = self.users.get(ref_id(doc.data.get(field)) or "")
            if found:
                return found
        return None

    def _events_of_new_animal(self, animal: Animal, doc: Doc, collection: str) -> None:
        """ALTA, then a CALVING on `LastCalving` so the engine can project the lactation, then the
        REMOVAL. The ALTA declares the calvings before the last one (fixture-herd does the same)."""
        last_calving, lactations = self.calvings.pop(animal.id, (None, 0))
        declared = max(lactations - 1, 0) if last_calving else lactations
        alta = AltaPayload(
            control_id=animal.control_id,
            sex=animal.sex,
            birth_date=animal.birth_date,
            breed=animal.breed,
            development_stage=animal.development_stage,
            lactation_number=declared if animal.sex is Sex.HEMBRA and declared else None,
            group_id=animal.group_id,
        ).model_dump(mode="json", exclude_none=True)
        creator = self._creator(doc)
        self._event(animal.id, animal.ranch_id, animal.birth_date, alta, creator)
        if last_calving is not None:
            payload = {
                "type": "CALVING",
                "timing": CalvingTiming.ESPERADO,
                "calf_registered": False,
            }
            self._event(animal.id, animal.ranch_id, last_calving, payload, creator)
        if animal.removed_reason is not None:
            on = day(animal.removed_at) or self.today
            on = min(max(on, animal.birth_date), self.today)
            payload = {"type": "REMOVAL", "reason": animal.removed_reason}
            self._event(animal.id, animal.ranch_id, on, payload, creator)

    def _parents(self, animal: Animal, doc: Doc, collection: str) -> None:
        for field, parent_collection, attr in (
            ("Mother", "Cows", "dam_id"),
            ("Father", "Bulls", "sire_id"),
        ):
            if doc.data.get(field) is None:
                continue
            parent = self._animal_ref(parent_collection, doc.data.get(field))
            # Ranches import one at a time, so a parent in a ranch not done yet isn't known by
            # its row: its old ranch says it's in another one either way.
            elsewhere = self.animal_ranch.get(
                (parent_collection, ref_id(doc.data.get(field)) or "")
            ) not in (None, ref_id(doc.data.get("ranch_id")))
            if parent is None and not elsewhere:
                self.report.anomaly(f"{collection} {doc.id}: {field} wasn't imported; left empty.")
            elif parent is None or parent[1] != animal.ranch_id:
                self.report.anomaly(
                    f"{collection} {doc.id}: {field} is in another ranch; left empty."
                )
            elif parent[0] != animal.id:
                setattr(animal, attr, parent[0])

    # --- Animal records -----------------------------------------------------------------------

    def _record_docs(
        self, collection: str, animal_collection: str, field: str
    ) -> Iterable[tuple[Doc, uuid.UUID, uuid.UUID]]:
        """Documents not imported before, with their animal (id, ranch) if it was imported."""
        for doc in self._docs(collection):
            if self._seen(collection, doc.id) is not None or (collection, doc.id) in self.map:
                continue
            animal = self._animal_ref(animal_collection, doc.data.get(field))
            if animal is None:
                if (animal_collection, ref_id(doc.data.get(field))) in self.dropped_animals:
                    self.report.tally(collection).skipped += 1
                    self.report.decided(f"{collection} {OWNER_DELETED}")
                else:
                    self._skip(collection)
                continue
            yield doc, animal[0], animal[1]

    def _on(self, doc: Doc, field: str, animal_id: uuid.UUID) -> dt.date | None:
        """The record's day, if it falls between the animal's birth and today."""
        on = day(doc.data.get(field)) or day(doc.create_time)
        if on is None or not self.births[animal_id] <= on <= self.today:
            return None
        return on

    async def _weights(self) -> None:
        birth_fields = {
            "weight_birth_kg": ("weight_atBirth", "weight_atBirthday"),
            "weight_weaning_kg": ("weight_atWean",),
            "weight_one_year_kg": ("weight_atYear",),
        }
        for collection, animals, field in (
            ("CowWeightHeight", "Cows", "cow_id"),
            ("BullWeightHeight", "Bulls", "bull_id"),
        ):
            for doc, animal_id, ranch_id in list(self._record_docs(collection, animals, field)):
                animal = self.animal_rows[animal_id]
                for column, sources in birth_fields.items():
                    value = next(
                        (number(doc.data.get(s)) for s in sources if number(doc.data.get(s))), None
                    )
                    if value and getattr(animal, column) is None and round(value, 1) <= MAX_KG:
                        setattr(animal, column, Decimal(str(round(value, 1))))
                kg = number(doc.data.get("weight"))
                on = self._on(doc, "dateTime", animal_id)
                target = animal_id
                if kg and kg > MAX_KG:
                    self.report.anomaly(f"{collection} {doc.id}: weight out of range; dropped.")
                elif kg and on is not None:
                    event = self._event(
                        animal_id, ranch_id, on, {"type": "WEIGHT", "kg": kg}, self._creator(doc)
                    )
                    target = event.id
                elif kg:
                    self.report.anomaly(
                        f"{collection} {doc.id}: weight with no usable date; dropped."
                    )
                self._remember(collection, doc.id, target)

    async def _diets(self) -> None:
        for collection, animals, field in (
            ("CowsDietChanges", "Cows", "cow_id"),
            ("BullDietChanges", "Bulls", "bull_id"),
        ):
            for doc, animal_id, ranch_id in list(self._record_docs(collection, animals, field)):
                on = self._on(doc, "feed_change_date", animal_id)
                if on is None:
                    self._skip(collection, f"{collection} {doc.id}: no usable date; skipped.")
                    continue
                feed = (clean(doc.data.get("feed_type")) or "Sin especificar")[:500]
                payload: dict[str, Any] = {
                    "type": "DIET_CHANGE",
                    "reason": DietChangeReason.OTRA,
                    "diet": feed,
                    "diet_type": feed,
                }
                for name, source in (("daily_kg", "feed_amount"), ("daily_cost", "feed_cost")):
                    if (value := number(doc.data.get(source))) is not None:
                        payload[name] = value
                event = self._event(animal_id, ranch_id, on, payload, self._creator(doc))
                self._remember(collection, doc.id, event.id)

    async def _group_changes(self) -> None:
        collection = "Group_cow_changes"
        changes = list(self._record_docs(collection, "Cows", "cow_id"))

        def when(doc: Doc) -> dt.date:  # The same day `_on` dates the event with.
            return day(doc.data.get("group_change_date")) or day(doc.create_time) or dt.date.min

        # The live app stored only the destination; the source is the move before it, starting
        # from where an earlier run left the cow.
        changes.sort(key=lambda c: (str(c[1]), when(c[0]), c[0].id))
        last: dict[uuid.UUID, uuid.UUID | None] = {}
        animal_ids = list({animal_id for _, animal_id, _ in changes})
        if animal_ids:
            earlier = await self.session.scalars(
                select(Event)
                .where(Event.animal_id.in_(animal_ids), Event.type == EventType.GROUP_CHANGE)
                .order_by(Event.occurred_on, Event.created_at)
            )
            for event in earlier:
                to_group = event.payload.get("to_group_id")
                last[event.animal_id] = uuid.UUID(to_group) if to_group else None
        for doc, animal_id, ranch_id in changes:
            to_group, why = await self._move_target(doc, ranch_id)
            on = self._on(doc, "group_change_date", animal_id)
            if to_group is None or on is None:
                # Where she went is unknown, so the next move can't say where she came from.
                last[animal_id] = None
                if to_group is None and why is None:
                    self.report.tally(collection).skipped += 1
                    self.report.decided(MOVE_TO_GONE_POTRERO)
                else:
                    why = why or "no usable date"
                    self._skip(collection, f"{collection} {doc.id}: {why}; skipped.")
                continue
            from_group = last.get(animal_id)
            last[animal_id] = to_group
            if from_group == to_group:  # A move into the potrero she was in: nothing to record.
                self._remember(collection, doc.id, SUPERSEDED, created=False)
                continue
            payload = {"type": "GROUP_CHANGE", "to_group_id": str(to_group)}
            if from_group is not None:
                payload["from_group_id"] = str(from_group)
            event = self._event(animal_id, ranch_id, on, payload, self._creator(doc))
            self._remember(collection, doc.id, event.id)

    # --- Milk, prices, tasks ------------------------------------------------------------------

    async def _herd_milk(self) -> None:
        days: dict[tuple[uuid.UUID, dt.date], list[Doc]] = defaultdict(list)
        for doc in self._docs(HERD_MILK):
            if self._seen(HERD_MILK, doc.id) is not None or (HERD_MILK, doc.id) in self.map:
                continue
            ranch_ref = doc.parent_id or ref_id(doc.data.get("ranch_id"))
            ranch_id = self.ranches.get(ranch_ref or "")
            on = day(doc.data.get("dateTime")) or day(doc.create_time)
            if ranch_id is None and self._dropped(HERD_MILK, ranch_ref):
                continue
            if ranch_id is None or on is None or on > self.today:
                self._skip(
                    HERD_MILK,
                    None if ranch_id is None else f"{HERD_MILK} {doc.id}: no usable date.",
                )
                continue
            days[(ranch_id, on)].append(doc)
        several = 0
        for (ranch_id, on), docs in sorted(
            days.items(), key=lambda item: (str(item[0][0]), item[0][1])
        ):
            # The legacy app logged the herd by destination too; kept as it was split.
            by_destination = {
                dest: liters(sum(number(doc.data.get(f)) or 0 for doc in docs))
                for f, dest in COW_MILK_DESTINATIONS.items()
            }
            total = sum(by_destination.values(), Decimal(0))
            several += len(docs) > 1
            name = self.ranch_names[ranch_id]
            if total > MAX_HERD_LITERS:
                for _ in docs:
                    self._skip(HERD_MILK)
                self.report.anomaly(
                    f"{HERD_MILK}: {name} {on} has {total} L; out of range, skipped."
                )
                continue
            if (ranch_id, on) in self.herd_days:  # Logged in the app or an earlier run: kept.
                for _ in docs:
                    self._skip(HERD_MILK)
                self.report.anomaly(
                    f"{HERD_MILK}: {name} {on} already has a log in the new app; kept that one."
                )
                continue
            log = MilkHerdLog(
                id=uuid.uuid4(),
                ranch_id=ranch_id,
                date=on,
                entered_by=self.users.get(ref_id(docs[-1].data.get("user_id")) or ""),
                **milk.herd_values(by_destination),
            )
            self.session.add(log)
            self.herd_days.add((ranch_id, on))
            for doc in docs:
                self._remember(HERD_MILK, doc.id, log.id)
        self.several_herd_logs += several

    async def _cow_milk(self) -> None:
        collection = "cowProductionPerDay"
        rows: dict[tuple[uuid.UUID, dt.date, MilkDestination], list[tuple[Doc, float]]] = (
            defaultdict(list)
        )
        ranch_of: dict[uuid.UUID, uuid.UUID] = {}
        skipped: set[str] = set()
        for doc, animal_id, ranch_id in list(self._record_docs(collection, "Cows", "cow_id")):
            on = self._on(doc, "dateTime", animal_id)
            if on is None:
                self._skip(collection, f"{collection} {doc.id}: no usable date; skipped.")
                continue
            ranch_of[animal_id] = ranch_id
            amounts = [
                (dest, number(doc.data.get(f)) or 0) for f, dest in COW_MILK_DESTINATIONS.items()
            ]
            amounts = [(dest, value) for dest, value in amounts if value > 0] or [
                (MilkDestination.TANQUE, 0.0)
            ]
            for dest, value in amounts:
                rows[(animal_id, on, dest)].append((doc, value))
        for (animal_id, on, dest), parts in rows.items():
            total = liters(sum(value for _, value in parts))
            logged = (animal_id, on, dest) in self.cow_days
            if logged or total > MAX_COW_LITERS:
                why = "already has a log in the new app" if logged else f"{total} L is out of range"
                self.report.anomaly(f"{collection}: a cow's {on} {dest} {why}; skipped.")
                for doc, _ in parts:
                    if doc.id not in skipped:
                        skipped.add(doc.id)
                        self._skip(collection)
                continue
            log = MilkCowLog(
                id=uuid.uuid4(),
                ranch_id=ranch_of[animal_id],
                animal_id=animal_id,
                date=on,
                liters=total,
                destination=dest,
            )
            self.session.add(log)
            self.cow_days.add((animal_id, on, dest))
            for doc, _ in parts:
                if (collection, doc.id) not in self.map:
                    self._remember(collection, doc.id, log.id)

    async def _prices(self) -> None:
        collection = "MilkPrices"
        latest: dict[tuple[uuid.UUID, dt.date], tuple[dt.datetime, Doc, Decimal]] = {}
        for doc in self._docs(collection):
            if self._seen(collection, doc.id) is not None or (collection, doc.id) in self.map:
                continue
            ranch_id = self.ranches.get(ref_id(doc.data.get("ranch_id")) or "")
            if ranch_id is None and self._dropped(collection, doc.data.get("ranch_id")):
                continue
            when = doc.data.get("milkPriceDate")
            when = when if isinstance(when, dt.datetime) else doc.create_time
            price = number(doc.data.get("milkPrice"))
            on = day(when)
            if (
                ranch_id is None
                or when is None
                or on is None
                or price is None
                or liters(price) > MAX_PRICE
            ):
                self._skip(
                    collection,
                    None if ranch_id is None else f"{collection} {doc.id}: unusable; skipped.",
                )
                continue
            current = latest.get((ranch_id, on))
            if current is None or when >= current[0]:
                if current is not None:
                    self._remember(collection, current[1].id, SUPERSEDED, created=False)
                latest[(ranch_id, on)] = (when, doc, liters(price))
            else:
                self._remember(collection, doc.id, SUPERSEDED, created=False)
        for (ranch_id, on), (_, doc, per_liter) in latest.items():
            if (ranch_id, on) in self.price_days:  # Set in the app or an earlier run: kept.
                self._skip(
                    collection,
                    f"{collection}: {self.ranch_names[ranch_id]} {on} already has a price"
                    " in the new app; kept that one.",
                )
                continue
            price_row = MilkPrice(
                id=uuid.uuid4(), ranch_id=ranch_id, effective_on=on, price_per_liter=per_liter
            )
            self.session.add(price_row)
            self.price_days.add((ranch_id, on))
            self._remember(collection, doc.id, price_row.id)

    async def _tasks(self) -> None:
        collection = "Tasks"
        for doc in self._docs(collection):
            if self._seen(collection, doc.id) is not None or (collection, doc.id) in self.map:
                continue
            ranch_id = self.ranches.get(ref_id(doc.data.get("ranch_id")) or "")
            if ranch_id is None:
                if not self._dropped(collection, doc.data.get("ranch_id")):
                    self._skip(collection)
                continue
            category: TaskCategory | None = None
            if clean(doc.data.get("task_category")):
                category = map_task_category(doc.data.get("task_category"))
                if category is None:
                    self.report.not_mapped("Tasks.task_category", doc.data.get("task_category"))
                    category = TaskCategory.OTRA
            due = day(doc.data.get("task_due_date")) or day(doc.data.get("task_creation_date"))
            notes = clean(doc.data.get("task_description"))
            task = Task(
                id=uuid.uuid4(),
                ranch_id=ranch_id,
                source=TaskSource.MANUAL,
                kind=TaskKind.MANUAL,
                title=(clean(doc.data.get("task_name")) or "Tarea")[:200],
                due_date=due or self.today,
                category=category,
                notes=notes[:1000] if notes else None,
                status=TaskStatus.OPEN,  # Done tasks were deleted in the live app (audit §2.2).
            )
            self.session.add(task)
            self._remember(collection, doc.id, task.id)

    # --- Pro ------------------------------------------------------------------------------------

    async def _pro(self) -> None:
        """How many owners of several ranches have no active Pro (plans-billing keeps them all).

        With a RevenueCat reader, also sets Pro on every imported owner's ranches from
        RevenueCat's live state, never from the legacy `premium` field. RevenueCat is read for
        every owner at once; the database is only written for an owner whose ranches change.
        """
        # By account, not by old uid: two old accounts with one email are one owner now.
        owned: Counter[uuid.UUID] = Counter(
            await self.session.scalars(
                select(Ranch.owner_user_id).where(Ranch.id.in_(list(self.ranches.values())))
            )
        )
        self.report.multi_ranch_owners = sum(1 for count in owned.values() if count > 1)
        if self.fetch_subscriber is None or not owned:
            return
        uids = {
            user_id: uid
            for user_id, uid in await self.session.execute(
                select(User.id, User.firebase_uid).where(User.id.in_(list(owned)))
            )
            if uid is not None
        }
        plans_now: dict[uuid.UUID, set[str | None]] = defaultdict(set)
        for owner_id, plan in await self.session.execute(
            select(Ranch.owner_user_id, Ranch.plan_id).where(
                Ranch.owner_user_id.in_(list(uids)), Ranch.is_demo.is_(False)
            )
        ):
            plans_now[owner_id].add(plan or None)
        fetch = self.fetch_subscriber
        gate = asyncio.Semaphore(REVENUECAT_CONCURRENCY)

        async def read(uid: str) -> revenuecat.Subscriber | revenuecat.RevenueCatUnavailable | None:
            async with gate:
                try:
                    return await fetch(uid)
                except revenuecat.RevenueCatUnavailable as down:
                    return down

        answers = dict(
            zip(uids, await asyncio.gather(*(read(uid) for uid in uids.values())), strict=True)
        )
        now = dt.datetime.now(dt.UTC)
        free_multi = 0
        for owner_id, count in owned.items():
            if owner_id not in uids:
                continue
            uid, answer = uids[owner_id], answers[owner_id]
            if isinstance(answer, revenuecat.RevenueCatUnavailable):
                # Their ranches stay free until RevenueCat's next webhook or a re-run.
                self.report.anomaly(f"Pro not checked for {anon(uid)}: RevenueCat didn't answer.")
                continue
            pro: bool | None = revenuecat.has_active_pro(answer, now)
            if plans_now[owner_id] != {PRO_ENTITLEMENT if pro else None}:
                # Read again under the owner's lock, as the webhook does: a webhook that landed
                # since the read above wrote a newer state, which a stale answer must not undo.
                try:
                    pro = await revenuecat.import_pro_entitlement(self.session, uid, fetch, now=now)
                except revenuecat.RevenueCatUnavailable:
                    self.report.anomaly(
                        f"Pro not checked for {anon(uid)}: RevenueCat didn't answer."
                    )
                    continue
            if count > 1 and not pro:
                free_multi += 1
        self.report.free_multi_ranch_owners = free_multi


async def run_import(
    session: AsyncSession,
    export: Export,
    *,
    dry_run: bool,
    today: dt.date,
    fetch_subscriber: revenuecat.FetchSubscriber | None = None,
    progress: Callable[[str], None] | None = None,
    report: Report | None = None,
) -> Report:
    """A real run commits step by step and then Pro; a dry run rolls the one transaction back.

    On an error the step under way is rolled back and the steps before it stay saved: a re-run
    skips them (see the module docstring). `progress` gets one line per step. Pass `report` to
    keep what the saved steps found when a run stops: a re-run counts those rows as "already" and
    doesn't list their anomalies again.
    """
    if dry_run and fetch_subscriber is not None:
        # RevenueCat's v1 GET creates a customer for an unknown id: a dry run must change nothing.
        raise ValueError("A dry run can't ask RevenueCat.")
    report = report or Report(dry_run=dry_run)
    try:
        await Importer(
            session, export, report, today, fetch_subscriber, dry_run=dry_run, progress=progress
        ).run()
    except BaseException:
        await session.rollback()
        raise
    if dry_run:
        await session.rollback()
    else:
        await session.commit()
    return report
