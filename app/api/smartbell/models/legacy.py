"""Which Firestore document became which row (legacy-firestore-import).

Re-running the import looks a document up here first, so it never creates a row twice and never
renames a potrero it imported before.
"""

import datetime as dt
import uuid

from sqlalchemy import String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from smartbell.db import Base
from smartbell.models.columns import created_at


class LegacyImportMap(Base):
    __tablename__ = "legacy_import_map"

    # The Firestore collection path without document ids: "Cows", "Ranches/productionPerDays".
    collection: Mapped[str] = mapped_column(String(100), primary_key=True)
    doc_id: Mapped[str] = mapped_column(String(200), primary_key=True)
    # No foreign key: one map serves every table, and a row the owner deleted later stays
    # deleted (the import doesn't bring it back).
    target_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    imported_at: Mapped[dt.datetime] = created_at()
