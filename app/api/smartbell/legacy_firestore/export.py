"""The export on disk: one JSON Lines file per collection, written by `reader.py`.

Each line is `{"id", "path", "create_time", "data"}`. Firestore types that JSON lacks are tagged:
`{"$ts": iso}` for a timestamp, `{"$ref": "Cows/abc"}` for a document reference and
`{"$geo": [lat, lng]}` for a geopoint. A subcollection's file is named with `__` for each `/`
between collection names: `Ranches__productionPerDays.jsonl`.
"""

import datetime as dt
import json
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

# What the import reads, in the order it reads them. Everything else is counted and left behind.
COLLECTIONS = (
    "Users",
    "Ranches",
    "Groups",
    "Cows",
    "Bulls",
    "CowWeightHeight",
    "BullWeightHeight",
    "CowsDietChanges",
    "BullDietChanges",
    "Group_cow_changes",
    "Ranches/productionPerDays",
    "cowProductionPerDay",
    "MilkPrices",
    "Tasks",
)
# Read too, so the report can say how much was left behind (audit §8 "Drop").
LEFT_BEHIND = (
    "Cows_In_Production_change",
    "CowReproductionState",
    "cowHealth",
    "Groups_Bulls",
    "Group_bull_changes",
)


@dataclass(frozen=True)
class Ref:
    """A Firestore document reference, kept as its path."""

    path: str

    @property
    def id(self) -> str:
        return self.path.rstrip("/").rsplit("/", 1)[-1]

    @property
    def collection(self) -> str:
        parts = self.path.strip("/").split("/")
        return "/".join(parts[0:-1:2])


@dataclass(frozen=True)
class Doc:
    collection: str  # "Cows", "Ranches/productionPerDays"
    id: str
    path: str
    create_time: dt.datetime | None
    data: dict[str, Any]

    @property
    def parent_id(self) -> str | None:
        """The id of the document a subcollection document sits under."""
        parts = self.path.strip("/").split("/")
        return parts[-3] if len(parts) >= 4 else None


def file_name(collection: str) -> str:
    return collection.replace("/", "__") + ".jsonl"


def decode(value: Any) -> Any:
    if isinstance(value, dict):
        if set(value) == {"$ts"}:
            return _parse_time(value["$ts"])
        if set(value) == {"$ref"}:
            return Ref(str(value["$ref"]))
        if set(value) == {"$geo"}:
            lat, lng = value["$geo"]
            return (float(lat), float(lng))
        return {key: decode(item) for key, item in value.items()}
    if isinstance(value, list):
        return [decode(item) for item in value]
    return value


def _parse_time(value: Any) -> dt.datetime | None:
    if not isinstance(value, str):
        return None
    try:
        parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=dt.UTC)


def read_collection(root: Path, collection: str) -> Iterator[Doc]:
    path = root / file_name(collection)
    if not path.exists():
        return
    with path.open(encoding="utf-8") as lines:
        for line in lines:
            if not line.strip():
                continue
            raw = json.loads(line)
            yield Doc(
                collection=collection,
                id=str(raw["id"]),
                path=str(raw.get("path") or f"{collection}/{raw['id']}"),
                create_time=_parse_time(raw.get("create_time")),
                data=decode(raw.get("data") or {}),
            )


class Export:
    """Every collection the import needs, read once."""

    def __init__(self, root: Path):
        if not root.is_dir():
            raise FileNotFoundError(f"No export folder at {root}")
        self.root = root
        self.docs = {name: list(read_collection(root, name)) for name in COLLECTIONS}
        self.left_behind = {
            name: sum(1 for _ in read_collection(root, name)) for name in LEFT_BEHIND
        }

    def __getitem__(self, collection: str) -> list[Doc]:
        return self.docs[collection]
