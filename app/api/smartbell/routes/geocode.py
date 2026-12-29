"""`GET /api/geocode/*`: address lookup for Datos Rancho, through the API so the key stays here.

Signed-in users only, and each user is held to a small rate, so the paid lookup can't be run up
by a script.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel

from smartbell.models import User
from smartbell.security import get_current_user
from smartbell.security.rate_limit import Limiter as Limiter
from smartbell.security.rate_limit import Limits, check
from smartbell.services import geocoding

router = APIRouter(prefix="/geocode", tags=["geocode"])


def get_geocoder(request: Request) -> geocoding.Geocoder:
    return geocoding.geocoder_for(request.app.state.settings.google_maps_api_key)


def get_limiter(limits: Limits) -> Limiter:
    return limits.geocode


class PointOut(BaseModel):
    latitude: float
    longitude: float


class Found(BaseModel):
    """`pin` is null when nothing matches."""

    pin: PointOut | None


class AddressOut(BaseModel):
    """`address` is null where there is no street nearby: the coordinates are the address."""

    address: str | None


async def _limited(
    user: Annotated[User, Depends(get_current_user)],
    limiter: Annotated[Limiter, Depends(get_limiter)],
) -> None:
    check(limiter, user.id)


@router.get("/search", operation_id="geocodeSearch", dependencies=[Depends(_limited)])
async def search(
    q: Annotated[str, Query(min_length=1, max_length=300)],
    geocoder: Annotated[geocoding.Geocoder, Depends(get_geocoder)],
) -> Found:
    if not q.strip():
        return Found(pin=None)
    try:
        point = await geocoder.search(q.strip())
    except geocoding.GeocoderUnavailable as err:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, detail="geocoder_unavailable") from err
    return Found(
        pin=PointOut(latitude=point.latitude, longitude=point.longitude) if point else None
    )


@router.get("/reverse", operation_id="geocodeReverse", dependencies=[Depends(_limited)])
async def reverse(
    latitude: Annotated[float, Query(ge=-90, le=90)],
    longitude: Annotated[float, Query(ge=-180, le=180)],
    geocoder: Annotated[geocoding.Geocoder, Depends(get_geocoder)],
) -> AddressOut:
    try:
        address = await geocoder.reverse(geocoding.Point(latitude, longitude))
    except geocoding.GeocoderUnavailable as err:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, detail="geocoder_unavailable") from err
    return AddressOut(address=address)
