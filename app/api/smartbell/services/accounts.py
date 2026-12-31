"""Turns a verified Firebase identity into our user row and, on first sight, their first ranch."""

import datetime as dt
import uuid
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.models import User
from smartbell.security import TokenClaims
from smartbell.services import ranches
from smartbell.services.onesignal import Outbox

MAX_PHOTO_URL = 2048


class AccountConflict(Exception):
    """The token's email can't be tied to a user row. `code` is the API's error detail."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class Profile:
    """What sign-up collects that the token can't carry. Only read when the row is created."""

    first_name: str | None = None
    phone: str | None = None


async def _link_or_create(
    session: AsyncSession, claims: TokenClaims, email: str, profile: Profile
) -> tuple[User, bool]:
    # Imported rows may keep the legacy app's capitals; Firebase hands us the address lowercased.
    existing = await session.scalar(select(User).where(func.lower(User.email) == email))
    if existing is not None:
        if existing.firebase_uid == claims.uid:
            # A second session for this uid committed the account after our uid lookup missed.
            return existing, False
        # Firebase lets anyone register an unconfirmed address, so an imported row is only claimed
        # with a verified one. Otherwise that sign-up would take over someone else's herd.
        if existing.firebase_uid is not None or not claims.email_verified:
            raise AccountConflict("email_in_use")
        existing.firebase_uid = claims.uid
        return existing, False

    picture = claims.picture if claims.picture and len(claims.picture) <= MAX_PHOTO_URL else None
    # Explicit ids because the models have no relationships. The caller handles a lost race.
    user = User(
        id=uuid.uuid4(),
        firebase_uid=claims.uid,
        first_name=(profile.first_name or claims.name or email.split("@")[0])[:100],
        phone=profile.phone,
        email=email,
        photo_url=picture,
        terms_due_at=dt.datetime.now(dt.UTC),  # A new account accepts before its first ranch.
    )
    session.add(user)
    await session.flush()
    await ranches.create_ranch(session, user, ranches.FIRST_RANCH_NAME)
    return user, True


async def open_session(
    session: AsyncSession, claims: TokenClaims, profile: Profile, outbox: Outbox | None = None
) -> tuple[User, bool]:
    """Returns the user and whether this call created them. Safe to call twice at once. Queues
    `account_created` in `outbox`; the caller sends it."""
    if not claims.email:
        raise AccountConflict("email_required")
    email = claims.email.lower()
    created = False
    try:
        user = await session.scalar(select(User).where(User.firebase_uid == claims.uid))
        if user is None:
            user, created = await _link_or_create(session, claims, email, profile)
        user.last_active_at = dt.datetime.now(dt.UTC)
        # The address is the token's (Firebase keeps it in step with the account), and only a
        # confirmed one may get email (`notifications.digest`).
        if claims.email_verified and user.email_verified_at is None and user.email.lower() == email:
            user.email_verified_at = user.last_active_at
            if outbox is not None:
                await outbox.account_created(session, user)
        await session.commit()
    except IntegrityError:
        # A tab, or React's strict mode, got there first. Its transaction made the whole account,
        # and the rollback drops this one's ranch with it.
        await session.rollback()
        user = await session.scalar(select(User).where(User.firebase_uid == claims.uid))
        if user is None:
            raise AccountConflict("email_in_use") from None
        return user, False
    return user, created
