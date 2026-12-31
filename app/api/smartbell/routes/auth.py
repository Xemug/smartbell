import datetime as dt
import uuid
from typing import Annotated

from fastapi import APIRouter, Body, Depends, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.models import User
from smartbell.routes.ranches import RanchOut, my_ranches
from smartbell.security import TokenClaims, get_current_user, get_token_claims, is_admin
from smartbell.security.rate_limit import limit_session
from smartbell.services import accounts, terms
from smartbell.services.onesignal import Outbox, get_outbox
from smartbell.services.plans import RanchCreation, ranch_creation

router = APIRouter(prefix="/auth", tags=["auth"])

_CONFLICT_STATUS = {
    "email_required": status.HTTP_403_FORBIDDEN,
    "email_in_use": status.HTTP_409_CONFLICT,
}


class SessionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    first_name: str | None = Field(default=None, min_length=1, max_length=100)
    phone: str | None = Field(default=None, pattern=r"^\+[1-9]\d{7,14}$")  # E.164


class TermsOut(BaseModel):
    status: terms.TermsStatus
    # When PENDING turns REQUIRED. None: not counting yet.
    due_at: dt.datetime | None


class UserOut(BaseModel):
    id: uuid.UUID
    first_name: str
    last_name: str | None
    email: str
    phone: str | None
    photo_url: str | None
    # Whether the app may record how they use it. False: once
    # their account is open, Clarity isn't loaded.
    usage_recording: bool
    terms: TermsOut

    @classmethod
    def of(cls, user: User) -> "UserOut":
        return cls(
            id=user.id,
            first_name=user.first_name,
            last_name=user.last_name,
            email=user.email,
            phone=user.phone,
            photo_url=user.photo_url,
            usage_recording=user.usage_recording,
            terms=TermsOut(status=terms.status(user), due_at=terms.due_at(user)),
        )


class AccountOut(BaseModel):
    user: UserOut
    ranches: list[RanchOut]
    # Whether "Agregar Rancho" creates one or shows the Pro upsell (plans-billing).
    ranch_creation: RanchCreation
    # Smartbell staff, who see the "Soporte y demanda" page. Never the admin list itself.
    is_admin: bool


class SessionOut(AccountOut):
    created: bool  # True only for the call that made the account, which sends it to the first cow.


async def _account(
    request: Request, session: AsyncSession, user: User, claims: TokenClaims
) -> AccountOut:
    return AccountOut(
        user=UserOut.of(user),
        ranches=await my_ranches(session, user),
        is_admin=is_admin(claims, request.app.state.settings),
        ranch_creation=await ranch_creation(session, user),
    )


@router.post("/session", operation_id="openSession", dependencies=[Depends(limit_session)])
async def open_session(
    request: Request,
    claims: Annotated[TokenClaims, Depends(get_token_claims)],
    session: Annotated[AsyncSession, Depends(get_session)],
    outbox: Annotated[Outbox, Depends(get_outbox)],
    body: Annotated[SessionRequest | None, Body()] = None,
) -> SessionOut:
    """Called after every Firebase sign-in. Identity comes from the token, never from the body."""
    body = body or SessionRequest()
    profile = accounts.Profile(first_name=body.first_name, phone=body.phone)
    try:
        user, created = await accounts.open_session(session, claims, profile, outbox)
    except accounts.AccountConflict as conflict:
        raise HTTPException(_CONFLICT_STATUS[conflict.code], detail=conflict.code) from conflict
    await outbox.send(session)
    account = await _account(request, session, user, claims)
    return SessionOut(**account.model_dump(), created=created)


@router.get("/me", operation_id="getMe")
async def me(
    request: Request,
    claims: Annotated[TokenClaims, Depends(get_token_claims)],
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> AccountOut:
    return await _account(request, session, user, claims)
