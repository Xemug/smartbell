"""Copy the live Firestore into an export folder. It only reads: no write call exists here.

Run it with a credential that can only read (a service account with `roles/datastore.viewer`, or
`gcloud auth application-default login` as a person with read-only access). Never use a key that
can write: this module would not use it to write, but the key would still be one more that could.
Nothing is created in the cloud to run it.

The folder holds personal data (emails, phones). Keep it on an encrypted disk and delete it after
the import.
"""

import datetime as dt
import json
from collections.abc import Iterable
from pathlib import Path
from typing import Any, Protocol

from smartbell.legacy_firestore.export import COLLECTIONS, LEFT_BEHIND, file_name


class Snapshot(Protocol):
    id: str
    create_time: Any

    @property
    def reference(self) -> Any: ...

    def to_dict(self) -> dict[str, Any] | None: ...


class ReadOnlyClient(Protocol):
    """The two reads this module makes. Any Firestore client has them."""

    def collection(self, path: str) -> Any: ...

    def collection_group(self, collection_id: str) -> Any: ...


def encode(value: Any) -> Any:
    """Firestore values to JSON, tagged as `export.decode` reads them back."""
    if isinstance(value, dt.datetime):
        aware = value if value.tzinfo else value.replace(tzinfo=dt.UTC)
        return {"$ts": aware.isoformat()}
    if hasattr(value, "latitude") and hasattr(value, "longitude"):
        return {"$geo": [value.latitude, value.longitude]}
    if hasattr(value, "path") and hasattr(value, "id") and not isinstance(value, str):
        return {"$ref": value.path}
    if isinstance(value, dict):
        return {str(key): encode(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [encode(item) for item in value]
    if isinstance(value, bytes):
        return None
    return value


def _stream(client: ReadOnlyClient, collection: str) -> Iterable[Snapshot]:
    if "/" in collection:  # A subcollection: every parent's, in one query.
        stream: Iterable[Snapshot] = client.collection_group(collection.rsplit("/", 1)[-1]).stream()
        return stream
    documents: Iterable[Snapshot] = client.collection(collection).stream()
    return documents


def _iso(moment: Any) -> str | None:
    """A snapshot's create time. A plain query gives a datetime; a collection-group query gives a
    protobuf Timestamp, which has no isoformat()."""
    if moment is None:
        return None
    if isinstance(moment, dt.datetime):
        aware = moment if moment.tzinfo else moment.replace(tzinfo=dt.UTC)
        return aware.isoformat()
    if hasattr(moment, "ToDatetime"):
        converted: dt.datetime = moment.ToDatetime(tzinfo=dt.UTC)
        return converted.isoformat()
    # Better to stop than to export every date as missing: dates order duplicates and moves.
    raise TypeError(f"unexpected create_time type: {type(moment).__name__}")


def read(client: ReadOnlyClient, out: Path) -> dict[str, int]:
    """Writes one file per collection under `out`; returns how many documents each had."""
    out.mkdir(parents=True, exist_ok=True)
    counts = {}
    for collection in (*COLLECTIONS, *LEFT_BEHIND):
        n = 0
        with (out / file_name(collection)).open("w", encoding="utf-8") as lines:
            for snapshot in _stream(client, collection):
                line = {
                    "id": snapshot.id,
                    "path": snapshot.reference.path,
                    "create_time": _iso(snapshot.create_time),
                    "data": encode(snapshot.to_dict() or {}),
                }
                lines.write(json.dumps(line, ensure_ascii=False) + "\n")
                n += 1
        counts[collection] = n
    return counts


def firestore_client(project: str) -> ReadOnlyClient:  # pragma: no cover - needs the live project
    """Application default credentials: whatever read-only identity the person signed in with."""
    import firebase_admin  # type: ignore[import-untyped]
    from firebase_admin import credentials, firestore

    app = firebase_admin.initialize_app(
        credentials.ApplicationDefault(), {"projectId": project}, name="legacy-read"
    )
    client: ReadOnlyClient = firestore.client(app)
    return client
