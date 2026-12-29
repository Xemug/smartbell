"""Web push devices of the caller (`notifications.subscriptions`).

Per person, not per ranch: no `X-Ranch-Id`. The user is always the token's, never the body's.
"""

from typing import Annotated

from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.models import User
from smartbell.notifications import subscriptions
from smartbell.notifications.channels.webpush import is_push_service
from smartbell.notifications.vapid import decode
from smartbell.security import get_current_user

router = APIRouter(prefix="/push", tags=["push"])


class PushKeyOut(BaseModel):
    # None while the server has no VAPID keys: the app then doesn't offer push.
    public_key: str | None


class PushKeys(BaseModel):
    model_config = ConfigDict(extra="forbid")

    p256dh: str = Field(max_length=100)
    auth: str = Field(max_length=32)

    @field_validator("p256dh")
    @classmethod
    def _a_point(cls, value: str) -> str:
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), decode(value))
        return value

    @field_validator("auth")
    @classmethod
    def _sixteen_bytes(cls, value: str) -> str:
        if len(decode(value)) != 16:
            raise ValueError("auth must be 16 bytes")
        return value


class PushSubscriptionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    endpoint: str = Field(max_length=1024)
    keys: PushKeys
    # True when the person just tapped "Activar notificaciones": also turns the channel on in
    # their ranches. False when the app renews a device by itself, which changes no preference.
    activate: bool

    @field_validator("endpoint")
    @classmethod
    def _known_service(cls, value: str) -> str:
        if not is_push_service(value):
            raise ValueError("not a known push service")
        return value


class PushSubscriptionRef(BaseModel):
    model_config = ConfigDict(extra="forbid")

    endpoint: str = Field(max_length=1024)


@router.get("/key", operation_id="getPushKey")
async def get_key(request: Request, user: Annotated[User, Depends(get_current_user)]) -> PushKeyOut:
    return PushKeyOut(public_key=request.app.state.settings.vapid_public_key or None)


@router.post("/subscriptions", operation_id="subscribePush", status_code=status.HTTP_204_NO_CONTENT)
async def subscribe(
    body: PushSubscriptionIn,
    request: Request,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_session)],
    user_agent: Annotated[str | None, Header()] = None,
) -> None:
    if not request.app.state.settings.vapid_public_key:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="push_off")
    device = subscriptions.Device(
        body.endpoint, body.keys.p256dh, body.keys.auth, (user_agent or "")[:300] or None
    )
    # Read now: a rollback expires `user`, and reloading it can't happen here.
    user_id = user.id

    async def save() -> None:
        await subscriptions.subscribe(session, user_id, device)
        if body.activate:
            await subscriptions.turn_on(session, user_id)
        await session.commit()

    try:
        await save()
    except IntegrityError:  # The same device's other request created the row first.
        await session.rollback()
        await save()


@router.delete(
    "/subscriptions", operation_id="unsubscribePush", status_code=status.HTTP_204_NO_CONTENT
)
async def unsubscribe(
    body: PushSubscriptionRef,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> None:
    """Always 204, known device or not, so it says nothing about anyone else's."""
    await subscriptions.unsubscribe(session, user.id, body.endpoint)
    await session.commit()
