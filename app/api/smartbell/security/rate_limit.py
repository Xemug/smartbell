"""Rate limits: a sliding minute per caller, answered with a 429 past it.

Kept in memory, per app and so per instance. Cloud Run runs up to three, so a caller spread over
them gets up to three times the number here: this slows bots and runaway loops, it doesn't meter.

    @router.post("/x", dependencies=[Depends(limit_user(lambda limits: limits.x))])
"""

import ipaddress
import time
from collections import defaultdict, deque
from collections.abc import Awaitable, Callable, Hashable
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status

from smartbell.i18n.errors_es import TOO_MANY_REQUESTS
from smartbell.models import User
from smartbell.security import TokenClaims, get_current_user, get_token_claims

WINDOW = 60.0  # seconds


class Limiter:
    """At most `per_minute` calls per key in any minute."""

    def __init__(self, per_minute: int) -> None:
        self.per_minute = per_minute
        self._calls: defaultdict[Hashable, deque[float]] = defaultdict(deque)
        self._swept = time.monotonic()

    def allow(self, key: Hashable) -> bool:
        now = time.monotonic()
        self._forget_idle(now)
        if self.is_full(key):
            return False
        self._calls[key].append(now)
        return True

    def is_full(self, key: Hashable) -> bool:
        """Whether `allow` would refuse. Counts nothing and remembers no new key."""
        calls = self._calls.get(key)
        if calls is None:
            return False
        now = time.monotonic()
        while calls and now - calls[0] >= WINDOW:
            calls.popleft()
        return len(calls) >= self.per_minute

    def _forget_idle(self, now: float) -> None:
        """Once a minute, so the table holds a minute or two of callers and not everyone ever seen:
        some keys are addresses, which anyone can bring more of."""
        if now - self._swept < WINDOW:
            return
        self._swept = now
        for key in [
            key for key, calls in self._calls.items() if not calls or now - calls[-1] >= WINDOW
        ]:
            del self._calls[key]


class RateLimits:
    """Every limiter of one app (`app.state.rate_limits`)."""

    def __init__(self) -> None:
        # A ranch address takes a handful of lookups (the web app's `searchesFor`).
        self.geocode = Limiter(30)
        self.session = Limiter(30)
        self.report_export = Limiter(10)
        self.fake_door = Limiter(30)
        # Each may write a whole sample herd.
        self.demo = Limiter(5)
        # The invite link: its public preview by address (`limit_preview`), accepting by person,
        # so that no anonymous traffic can keep a signed-in invitee out.
        self.invitations = Limiter(10)
        self.invitations_per_hop = Limiter(1000)


def get_rate_limits(request: Request) -> RateLimits:
    limits: RateLimits = request.app.state.rate_limits
    return limits


Limits = Annotated[RateLimits, Depends(get_rate_limits)]


def _too_many() -> HTTPException:
    return HTTPException(
        status.HTTP_429_TOO_MANY_REQUESTS,
        detail={"code": "too_many_requests", "message": TOO_MANY_REQUESTS},
        headers={"Retry-After": str(int(WINDOW))},
    )


def check(limiter: Limiter, key: Hashable) -> None:
    if not limiter.allow(key):
        raise _too_many()


def limit_user(pick: Callable[[RateLimits], Limiter]) -> Callable[..., Awaitable[None]]:
    """A dependency that holds each signed-in user to the limiter `pick` returns."""

    async def limited(user: Annotated[User, Depends(get_current_user)], limits: Limits) -> None:
        check(pick(limits), user.id)

    return limited


async def limit_session(
    claims: Annotated[TokenClaims, Depends(get_token_claims)], limits: Limits
) -> None:
    """By Firebase uid: the first call comes before the account has a `users` row."""
    check(limits.session, claims.uid)


def _network(address: str | None) -> str | None:
    """The address as a key, or None when it isn't one. IPv6 by its /64, which is what one
    connection is given: a phone could otherwise use a new address for every call."""
    try:
        ip = ipaddress.ip_address((address or "").strip())
    except ValueError:
        return None
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped:
            return str(ip.ipv4_mapped)
        return str(ipaddress.ip_network((ip, 64), strict=False))
    return str(ip)


def last_hop(request: Request) -> str:
    """Who connected to Cloud Run. Google appends it to `X-Forwarded-For`, so the caller can't
    choose it, but behind Firebase Hosting it is Hosting's own server, which many people share."""
    forwarded = ",".join(request.headers.getlist("x-forwarded-for")).rsplit(",", 1)[-1]
    peer = request.client.host if request.client else None
    return _network(forwarded) or _network(peer) or "unknown"


def client_address(request: Request) -> str:
    """The person's address, as far as it can be told. Hosting's CDN names it in
    `Fastly-Client-IP`; otherwise it is the first `X-Forwarded-For` entry, which uvicorn puts in
    `request.client`. A caller can write both, so never rely on it alone."""
    peer = request.client.host if request.client else None
    return _network(request.headers.get("fastly-client-ip")) or _network(peer) or last_hop(request)


async def limit_preview(request: Request, limits: Limits) -> None:
    """The public side of the invite link, per address. Someone who forges a new address for each
    call still meets the wider limit on the hop they can't forge. Past it, everyone on that hop is
    refused, so it is set far above what people do."""
    hop = last_hop(request)
    # Asked first, so forged addresses past the wider limit aren't kept; counted last, so one
    # address over its own limit doesn't use up the hop it shares with others.
    if limits.invitations_per_hop.is_full(hop):
        raise _too_many()
    check(limits.invitations, client_address(request))
    check(limits.invitations_per_hop, hop)
