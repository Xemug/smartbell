"""Import the live FlutterFlow app's Firestore data into Postgres (legacy-firestore-import).

    uv run python -m smartbell.legacy_firestore read --out EXPORT_DIR      # Firestore -> files
    uv run python -m smartbell.legacy_firestore import EXPORT_DIR --dry-run # counts and anomalies
    uv run python -m smartbell.legacy_firestore import EXPORT_DIR           # the real import

`read` is the only step that talks to Firebase, and it only reads (`reader.py`). The import works
from the files it wrote, so it can run as often as needed without touching the live project. It is
idempotent by Firestore document id (`models.LegacyImportMap`). A dry run does the whole import in
one transaction and rolls it back, so its counts and potrero renames are the real run's.
"""
