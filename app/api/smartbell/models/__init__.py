"""Every ORM model. Importing this package registers all tables on `Base.metadata`."""

from smartbell.models.animals import Animal, Group, derive_kind
from smartbell.models.events import DeletedEvent, DeletionRequest, Event
from smartbell.models.herd import HerdDailyCount
from smartbell.models.legacy import LegacyImportMap
from smartbell.models.milk import MilkCowLog, MilkHerdLog, MilkLogId, MilkPrice
from smartbell.models.onesignal import OneSignalOutbox
from smartbell.models.support import FakeDoorTap, SupportSettings
from smartbell.models.tenancy import (
    Invitation,
    Membership,
    Notification,
    NotificationPreference,
    PushSubscription,
    Ranch,
    RanchSettings,
    User,
)
from smartbell.models.transfers import SiniigaTransferRequest
from smartbell.models.vaccination import PlanVaccine, VaccinationPlan
from smartbell.models.work import Alert, HistoryEntry, Task

__all__ = [
    "Alert",
    "Animal",
    "DeletedEvent",
    "DeletionRequest",
    "Event",
    "FakeDoorTap",
    "Group",
    "HerdDailyCount",
    "HistoryEntry",
    "Invitation",
    "LegacyImportMap",
    "Membership",
    "MilkCowLog",
    "MilkHerdLog",
    "MilkLogId",
    "MilkPrice",
    "Notification",
    "NotificationPreference",
    "OneSignalOutbox",
    "PlanVaccine",
    "PushSubscription",
    "Ranch",
    "RanchSettings",
    "SiniigaTransferRequest",
    "SupportSettings",
    "Task",
    "User",
    "VaccinationPlan",
    "derive_kind",
]
