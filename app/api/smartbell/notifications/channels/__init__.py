"""The channels a notification can leave by, all behind `Channel`.

A channel only delivers: it raises when delivery fails, and `service` records the outcome. The
email ones live in `channels.email` and web push in `channels.webpush`; SMS and WhatsApp come later
behind the same interface.
"""

import asyncio
import datetime as dt
import logging
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from email import policy as email_policy
from email.message import EmailMessage
from pathlib import Path
from typing import Protocol

from smartbell.enums import NotificationChannel

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class Message:
    """One rendered message for one recipient: an email address, or a user id for in-app and push.

    `headers` are extra email headers (List-Unsubscribe); `idempotency_key` lets a provider drop
    a repeat of the same send (a retry after a timeout whose first try did arrive); `link` is what
    tapping a push opens."""

    to: str
    subject: str
    html: str
    text: str
    headers: Mapping[str, str] = field(default_factory=dict)
    idempotency_key: str | None = None
    link: str | None = None


class Channel(Protocol):
    kind: NotificationChannel

    async def send(self, message: Message) -> None:
        """Deliver `message`, or raise."""


class InAppChannel:
    """The `Notification` row is the in-app message, so there is nothing more to deliver."""

    kind = NotificationChannel.IN_APP

    async def send(self, message: Message) -> None:
        return None


class ConsoleChannel:
    """Logs each email instead of sending it (EMAIL_PROVIDER=console)."""

    kind = NotificationChannel.EMAIL

    async def send(self, message: Message) -> None:
        log.info("email to %s: %s\n%s", message.to, message.subject, message.text)


def mime(message: Message, sender: str) -> EmailMessage:
    """The message as a multipart email: plain text, then the HTML alternative."""
    values = (message.to, message.subject, sender, *message.headers, *message.headers.values())
    for header in values:
        if "\r" in header or "\n" in header:
            raise ValueError("email headers can't contain line breaks")
    # Fold only past RFC 5322's 998-character limit: the default 78 makes Python encode a long
    # List-Unsubscribe URL as =?utf-8?q?…?=, which mail clients don't read as a link.
    email = EmailMessage(policy=email_policy.SMTP.clone(max_line_length=998))
    email["From"] = sender
    email["To"] = message.to
    email["Subject"] = message.subject
    for name, value in message.headers.items():
        email[name] = value
    email.set_content(message.text)
    email.add_alternative(message.html, subtype="html")
    return email


class FileChannel:
    """Writes each email to a folder as `.eml` and `.html` (EMAIL_PROVIDER=file)."""

    kind = NotificationChannel.EMAIL

    def __init__(self, folder: str | Path, sender: str) -> None:
        self.folder = Path(folder)
        self.sender = sender

    async def send(self, message: Message) -> None:
        path = await asyncio.to_thread(self._write, message)
        log.info("email to %s written to %s", message.to, path)

    def _write(self, message: Message) -> Path:
        self.folder.mkdir(parents=True, exist_ok=True)
        stamp = dt.datetime.now(dt.UTC).strftime("%Y%m%dT%H%M%S%f")
        name = f"{stamp}-{re.sub(r'[^A-Za-z0-9]+', '_', message.to)}"
        (self.folder / f"{name}.eml").write_bytes(bytes(mime(message, self.sender)))
        (self.folder / f"{name}.html").write_text(message.html, encoding="utf-8")
        return self.folder / f"{name}.eml"
