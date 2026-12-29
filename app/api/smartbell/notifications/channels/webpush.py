"""Web push: one message to every device a person turned notifications on in.

`pywebpush` encrypts the message for the device (RFC 8291) and signs the request with our VAPID
key (RFC 8292), then posts it to the browser maker's push service. Nothing here needs an account
with them. The payload is what `app/web/public/push-sw.js` reads: title, body, url and tag.
"""

import asyncio
import datetime as dt
import json
import logging
import re
import uuid
from collections.abc import Callable

import requests
from py_vapid import Vapid
from pywebpush import WebPushException, webpush
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from smartbell.enums import NotificationChannel
from smartbell.models import PushSubscription
from smartbell.notifications.channels import Channel, Message
from smartbell.notifications.vapid import public_key_of
from smartbell.settings import Settings

log = logging.getLogger(__name__)

TIMEOUT_SECONDS = 10
# A phone that is off at 06:00 still gets it that day, never the next.
TTL_SECONDS = 12 * 60 * 60
# The push service says the device is gone: uninstalled, or its permission taken back.
GONE = (404, 410)

# Browsers' push services: Chrome, Edge and Samsung (FCM); Firefox; Edge on Windows; Safari. The
# address comes from the client and this server posts to it, so nothing else is ever accepted. The
# whole address is matched, plain characters only: parsers disagree on where the host ends in
# "https://evil.test\.push.apple.com/", and a strict pattern leaves them nothing to argue over.
_LABELS = r"(?:[a-z0-9-]+\.)+"
_PUSH_SERVICE = re.compile(
    r"https://(?:fcm\.googleapis\.com"
    rf"|{_LABELS}push\.services\.mozilla\.com"
    rf"|{_LABELS}notify\.windows\.com"
    rf"|{_LABELS}push\.apple\.com)"
    r"/[A-Za-z0-9._~:/?&=%+,;!$*@-]*"
)


def is_push_service(endpoint: str) -> bool:
    return _PUSH_SERVICE.fullmatch(endpoint) is not None


class PushRefused(Exception):
    """The push service answered with an error `status`."""

    def __init__(self, status: int) -> None:
        super().__init__(f"the push service answered {status}")
        self.status = status


class PushFailed(Exception):
    """No device of the person took the message."""


# Posts `payload` to one device, or raises. Tests pass their own.
Post = Callable[[PushSubscription, str], None]


def vapid_post(private_key: str, subject: str) -> Post:
    key = Vapid.from_string(private_key)

    def post(device: PushSubscription, payload: str) -> None:
        with requests.Session() as http:
            http.max_redirects = 0  # Only ever the push service itself.
            try:
                webpush(
                    {
                        "endpoint": device.endpoint,
                        "keys": {"p256dh": device.p256dh, "auth": device.auth},
                    },
                    data=payload,
                    vapid_private_key=key,
                    vapid_claims={"sub": subject},  # A new dict each time: it writes to it.
                    ttl=TTL_SECONDS,
                    timeout=TIMEOUT_SECONDS,
                    requests_session=http,
                )
            except WebPushException as error:
                if error.response is None:
                    raise
                raise PushRefused(error.response.status_code) from None

    return post


class WebPushChannel:
    """Sends to each of the person's devices; `Message.to` is their user id. Delivered if at least
    one device took it. A device its service calls gone is deleted; any other error leaves it."""

    kind = NotificationChannel.WEB_PUSH

    def __init__(self, sessionmaker: async_sessionmaker[AsyncSession], post: Post) -> None:
        self.sessionmaker = sessionmaker
        self.post = post

    async def send(self, message: Message) -> None:
        user_id = uuid.UUID(message.to)
        async with self.sessionmaker() as session:
            devices = list(
                await session.scalars(
                    select(PushSubscription)
                    .where(PushSubscription.user_id == user_id)
                    .order_by(PushSubscription.created_at, PushSubscription.id)
                )
            )
        payload = json.dumps(
            {
                "title": message.subject,
                "body": message.text,
                "url": message.link,
                "tag": message.idempotency_key,
            }
        )
        results = await asyncio.gather(*(self._send_one(device, payload) for device in devices))
        ok = [device.id for device, result in zip(devices, results, strict=True) if result == "ok"]
        gone = [d.id for d, result in zip(devices, results, strict=True) if result == "gone"]
        async with self.sessionmaker() as session:
            if ok:
                await session.execute(
                    update(PushSubscription)
                    .where(PushSubscription.id.in_(ok))
                    .values(last_ok_at=dt.datetime.now(dt.UTC))
                )
            if gone:
                await session.execute(delete(PushSubscription).where(PushSubscription.id.in_(gone)))
                log.info("web push: %d expired devices of user %s deleted", len(gone), user_id)
            await session.commit()
        if not ok:
            raise PushFailed(f"0 of {len(devices)} devices took it ({len(gone)} expired)")

    async def _send_one(self, device: PushSubscription, payload: str) -> str:
        try:
            await asyncio.to_thread(self.post, device, payload)
        except PushRefused as error:
            if error.status in GONE:
                return "gone"
            log.error("web push to device %s refused: %s", device.id, error)
            return "failed"
        except Exception as error:
            # The type only: a network error's text carries the endpoint, which is a secret.
            log.error("web push to device %s failed: %s", device.id, type(error).__name__)
            return "failed"
        return "ok"


def web_push_channel(
    settings: Settings, sessionmaker: async_sessionmaker[AsyncSession]
) -> Channel | None:
    """The push channel, or None when push is off. Bad settings are logged and also turn it off:
    every push would be refused, and the email sent by the same job must still go out."""
    if not settings.vapid_private_key:
        return None
    try:
        matches = public_key_of(settings.vapid_private_key) == settings.vapid_public_key
    except ValueError:
        matches = False
    if not matches:
        log.error("web push is off: VAPID_PRIVATE_KEY is not valid or not VAPID_PUBLIC_KEY's pair")
        return None
    if not settings.vapid_subject.startswith(("mailto:", "https://")):
        log.error("web push is off: VAPID_SUBJECT must start with mailto: or https://")
        return None
    return WebPushChannel(
        sessionmaker, vapid_post(settings.vapid_private_key, settings.vapid_subject)
    )
