"""The caller's ranches, and the members of the active ranch (`X-Ranch-Id`).

Editing and deleting the active ranch belong to `profile-ranch-config`; invitations are in
`invitations.py`.
"""

import datetime as dt
import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.enums import Role
from smartbell.models import Membership, Ranch, RanchSettings, User
from smartbell.routes.animals import Today
from smartbell.security import get_current_user
from smartbell.security.permissions import Permission, effective
from smartbell.security.ranch import RanchContext, get_ranch_context, require
from smartbell.security.rate_limit import limit_user
from smartbell.services import demo, ranches, terms
from smartbell.services.ranches import MAX_DECLARED_COWS, MembershipRefused

router = APIRouter(tags=["ranches"])


class RanchOut(BaseModel):
    id: uuid.UUID
    name: str
    address: str | None
    latitude: float | None
    longitude: float | None
    role: Role
    permissions: list[Permission]  # What the caller may do there; the UI hides the rest.
    is_owner: bool  # Only the owner may delete it.
    can_edit: bool  # Dueño and Administrador may edit its name, address and pin.
    is_demo: bool  # "Rancho de ejemplo": every screen says so (`services.demo`).


class RanchDetail(RanchOut):
    animal_count: int  # "Vacas en Sistema": its active cows (no heifers or males).
    # The herd declared at onboarding: the home's value banner reads registered vs declared (§7.5).
    target_cow_count: int | None
    # "Tengo los números SINIIGA de mis vacas" (§7.7). Null: not asked yet.
    has_siniiga_numbers: bool | None


def ranch_out(ranch: Ranch, membership: Membership) -> RanchOut:
    codes = effective(membership.role, membership.permissions)
    return RanchOut(
        id=ranch.id,
        name=ranch.name,
        address=ranch.address,
        latitude=ranch.latitude,
        longitude=ranch.longitude,
        role=membership.role,
        permissions=[code for code in Permission if code in codes],
        is_owner=ranch.owner_user_id == membership.user_id,
        can_edit=membership.role in ranches.RANCH_EDITORS,
        is_demo=ranch.is_demo,
    )


async def my_ranches(session: AsyncSession, user: User) -> list[RanchOut]:
    return [ranch_out(r, m) for r, m in await ranches.list_ranches(session, user)]


class RanchCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=120)


class RanchUpdate(BaseModel):
    """Only the fields sent change. The pin moves as a pair: both coordinates, or both null."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=1, max_length=120)
    address: str | None = Field(default=None, max_length=300)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    has_siniiga_numbers: bool | None = None
    # Declared at onboarding (routes/onboarding.py), corrected here.
    target_cow_count: int | None = Field(default=None, ge=1, le=MAX_DECLARED_COWS)

    @model_validator(mode="after")
    def _pin_is_a_pair(self) -> "RanchUpdate":
        sent = self.model_fields_set
        if ("latitude" in sent) != ("longitude" in sent) or (
            (self.latitude is None) != (self.longitude is None)
        ):
            raise ValueError("latitude and longitude go together")
        if "name" in sent and self.name is None:
            raise ValueError("name can't be null")
        if "has_siniiga_numbers" in sent and self.has_siniiga_numbers is None:
            raise ValueError("has_siniiga_numbers can't be null")
        if "target_cow_count" in sent and self.target_cow_count is None:
            raise ValueError("target_cow_count can't be null")
        return self


class RanchDelete(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confirm_name: str = Field(min_length=1, max_length=120)  # Typed by the owner to confirm.


class MemberOut(BaseModel):
    user_id: uuid.UUID
    first_name: str
    last_name: str | None
    email: str
    photo_url: str | None
    last_active_at: dt.datetime | None  # "Última actividad" on the users list.
    role: Role
    permissions: list[Permission]
    is_owner: bool


# Dueño is the owner's alone: it can't be handed out here.
MemberRole = Literal[Role.ADMINISTRADOR, Role.MEDICO, Role.NUTRIOLOGO, Role.TECNICO_CAMPO]


class MemberUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: MemberRole | None = None
    permissions: list[Permission] | None = Field(default=None, max_length=len(Permission))


def member_out(row: ranches.MemberRow) -> MemberOut:
    return MemberOut(
        user_id=row.user.id,
        first_name=row.user.first_name,
        last_name=row.user.last_name,
        email=row.user.email,
        photo_url=row.user.photo_url,
        last_active_at=row.user.last_active_at,
        role=row.role,
        permissions=[code for code in Permission if code in row.permissions],
        is_owner=row.is_owner,
    )


def _refused(error: MembershipRefused) -> HTTPException:
    return HTTPException(error.status, detail=error.code)


@router.get("/ranches", operation_id="listRanches")
async def list_ranches(
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> list[RanchOut]:
    return await my_ranches(session, user)


@router.post("/ranches", operation_id="createRanch", status_code=status.HTTP_201_CREATED)
async def create_ranch(
    body: RanchCreate,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> RanchOut:
    """Agregar Rancho: the caller becomes its Dueño."""
    if terms.status(user) is terms.TermsStatus.REQUIRED:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="terms_required")
    try:
        ranch = await ranches.create_owned_ranch(session, user, body.name)
    except MembershipRefused as error:
        raise _refused(error) from error
    membership = await session.get(Membership, (user.id, ranch.id))
    assert membership is not None  # noqa: S101 - create_ranch just added it.
    return ranch_out(ranch, membership)


@router.post(
    "/ranches/demo",
    operation_id="openDemoRanch",
    dependencies=[Depends(limit_user(lambda limits: limits.demo))],
    responses={201: {"model": RanchOut, "description": "Made now, with its herd"}},
)
async def open_demo_ranch(
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_session)],
    today: Today,
    response: Response,
) -> RanchOut:
    """The caller's "Rancho de ejemplo", filled with a sample herd. One per person: asking again
    returns the one they have."""
    opened = await demo.open_demo(session, user, today)
    if opened.created:
        response.status_code = status.HTTP_201_CREATED
    membership = await session.get(Membership, (user.id, opened.ranch.id))
    assert membership is not None  # noqa: S101 - create_ranch adds it and nothing removes it.
    return ranch_out(opened.ranch, membership)


@router.delete(
    "/ranches/demo", operation_id="deleteDemoRanch", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_demo_ranch(
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> Response:
    """The caller's own demo ranch and everything in it. It names no ranch, so it can reach no
    real one."""
    await demo.delete_demo(session, user)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


async def _membership(session: AsyncSession, ctx: RanchContext) -> Membership:
    membership = await session.get(Membership, (ctx.user.id, ctx.ranch_id))
    assert membership is not None  # noqa: S101 - get_ranch_context just found it.
    return membership


async def _detail(session: AsyncSession, ctx: RanchContext, ranch: Ranch) -> RanchDetail:
    out = ranch_out(ranch, await _membership(session, ctx))
    return RanchDetail(
        **out.model_dump(),
        animal_count=await ranches.count_animals(session, ranch.id),
        target_cow_count=await session.scalar(
            select(RanchSettings.target_cow_count).where(RanchSettings.ranch_id == ranch.id)
        ),
        has_siniiga_numbers=ranch.has_siniiga_numbers,
    )


@router.get("/ranch", operation_id="getRanch")
async def get_ranch(
    ctx: Annotated[RanchContext, Depends(get_ranch_context)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> RanchDetail:
    """The active ranch (Datos Rancho). Every member may read it."""
    ranch = await session.get(Ranch, ctx.ranch_id)
    assert ranch is not None  # noqa: S101 - the membership's foreign key holds it.
    return await _detail(session, ctx, ranch)


@router.patch("/ranch", operation_id="updateRanch")
async def update_ranch(
    body: RanchUpdate,
    ctx: Annotated[RanchContext, Depends(get_ranch_context)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> RanchDetail:
    changes = body.model_dump(include=body.model_fields_set)
    if not changes:
        raise HTTPException(422, detail="nothing_to_change")
    if "address" in changes and not changes["address"]:
        changes["address"] = None  # A blank address is no address.
    try:
        ranch = await ranches.update_ranch(session, ctx, changes)
    except MembershipRefused as error:
        raise _refused(error) from error
    return await _detail(session, ctx, ranch)


@router.delete("/ranch", operation_id="deleteRanch", status_code=status.HTTP_204_NO_CONTENT)
async def delete_ranch(
    body: RanchDelete,
    ctx: Annotated[RanchContext, Depends(get_ranch_context)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> Response:
    """Owner only, irreversible: its cows, events and members go with it."""
    try:
        await ranches.delete_ranch(session, ctx, body.confirm_name)
    except MembershipRefused as error:
        raise _refused(error) from error
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/ranch/members", operation_id="listMembers")
async def list_members(
    ctx: Annotated[RanchContext, Depends(require(Permission.USERS_VIEW))],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> list[MemberOut]:
    rows = await ranches.list_members(session, ctx.ranch_id)
    return [member_out(row) for row in rows]


@router.patch("/ranch/members/{user_id}", operation_id="updateMember")
async def update_member(
    user_id: uuid.UUID,
    body: MemberUpdate,
    ctx: Annotated[RanchContext, Depends(require(Permission.USERS_EDIT))],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> MemberOut:
    if body.role is None and body.permissions is None:
        raise HTTPException(422, detail="nothing_to_change")
    try:
        membership = await ranches.update_member(session, ctx, user_id, body.role, body.permissions)
    except MembershipRefused as error:
        raise _refused(error) from error
    user = await session.get(User, user_id)
    assert user is not None  # noqa: S101 - the membership's foreign key holds it.
    row = ranches.MemberRow(
        user=user,
        role=membership.role,
        permissions=effective(membership.role, membership.permissions),
        is_owner=False,  # The owner can't be edited.
    )
    return member_out(row)


@router.delete(
    "/ranch/members/{user_id}",
    operation_id="removeMember",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def remove_member(
    user_id: uuid.UUID,
    ctx: Annotated[RanchContext, Depends(require(Permission.USERS_DELETE))],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> Response:
    try:
        await ranches.remove_member(session, ctx, user_id)
    except MembershipRefused as error:
        raise _refused(error) from error
    return Response(status_code=status.HTTP_204_NO_CONTENT)
