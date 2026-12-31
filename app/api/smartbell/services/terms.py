"""Accepting the terms: without it, a new account has only the demo ranch.

Whoever had an account before this was asked can put it off for 30 days, counted from the first
time they do.
"""

import datetime as dt
from enum import StrEnum

from sqlalchemy import ColumnElement, or_

from smartbell.models import User

GRACE = dt.timedelta(days=30)


class TermsStatus(StrEnum):
    ACCEPTED = "ACCEPTED"
    PENDING = "PENDING"  # Asked, but nothing is closed to them yet.
    REQUIRED = "REQUIRED"  # Only the demo ranch until they accept.


def due_at(user: User) -> dt.datetime | None:
    due = user.terms_due_at
    # SQLite hands back naive datetimes.
    return due.replace(tzinfo=dt.UTC) if due is not None and due.tzinfo is None else due


def status(user: User) -> TermsStatus:
    if user.terms_accepted_at is not None:
        return TermsStatus.ACCEPTED
    due = due_at(user)
    if due is not None and due <= dt.datetime.now(dt.UTC):
        return TermsStatus.REQUIRED
    return TermsStatus.PENDING


def not_required() -> ColumnElement[bool]:
    """`status` as a query: the people a real ranch is open to."""
    return or_(
        User.terms_accepted_at.is_not(None),
        User.terms_due_at.is_(None),
        User.terms_due_at > dt.datetime.now(dt.UTC),
    )


def accept(user: User, version: str) -> None:
    """The first yes stands: a repeated request doesn't move its date."""
    if user.terms_accepted_at is None:
        user.terms_accepted_at = dt.datetime.now(dt.UTC)
        user.terms_version = version


def put_off(user: User) -> None:
    """Starts the 30 days, once."""
    if user.terms_due_at is None:
        user.terms_due_at = dt.datetime.now(dt.UTC) + GRACE
