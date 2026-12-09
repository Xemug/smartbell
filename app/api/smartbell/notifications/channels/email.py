"""Email that leaves the machine: SMTP (Mailpit in dev, or a provider's relay) or Resend.

Nothing here creates an account or a key: both read their configuration from the settings, and
with EMAIL_PROVIDER unset there is no email channel at all (`email_channel` returns None).
"""

import asyncio
import smtplib

import httpx

from smartbell.enums import NotificationChannel
from smartbell.notifications.channels import Channel, ConsoleChannel, FileChannel, Message, mime
from smartbell.settings import Settings

TIMEOUT_SECONDS = 30


class SmtpChannel:
    kind = NotificationChannel.EMAIL

    def __init__(
        self,
        host: str,
        port: int,
        sender: str,
        *,
        username: str = "",
        password: str = "",
        starttls: bool = True,
    ) -> None:
        self.host = host
        self.port = port
        self.sender = sender
        self.username = username
        self.password = password
        self.starttls = starttls

    def _send(self, message: Message) -> None:
        with smtplib.SMTP(self.host, self.port, timeout=TIMEOUT_SECONDS) as smtp:
            if self.starttls:
                smtp.starttls()
            if self.username:
                smtp.login(self.username, self.password)
            smtp.send_message(mime(message, self.sender))

    async def send(self, message: Message) -> None:
        await asyncio.to_thread(self._send, message)


class ResendChannel:
    """Resend's `POST /emails` (https://resend.com/docs/api-reference/emails/send-email)."""

    kind = NotificationChannel.EMAIL

    def __init__(
        self, api_key: str, sender: str, *, api_url: str, client: httpx.AsyncClient | None = None
    ) -> None:
        self.api_key = api_key
        self.sender = sender
        self.api_url = api_url.rstrip("/")
        self.client = client

    async def send(self, message: Message) -> None:
        mime(message, self.sender)  # The same header checks as every other email channel.
        body = {
            "from": self.sender,
            "to": [message.to],
            "subject": message.subject,
            "html": message.html,
            "text": message.text,
        }
        headers = {"Authorization": f"Bearer {self.api_key}"}
        if self.client is not None:
            response = await self.client.post(f"{self.api_url}/emails", json=body, headers=headers)
        else:
            async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS) as client:
                response = await client.post(f"{self.api_url}/emails", json=body, headers=headers)
        response.raise_for_status()


def email_channel(settings: Settings) -> Channel | None:
    """The email channel EMAIL_PROVIDER names, or None when email is off."""
    match settings.email_provider:
        case "console":
            return ConsoleChannel()
        case "file":
            return FileChannel(settings.email_outbox_dir, settings.email_from)
        case "smtp":
            return SmtpChannel(
                settings.smtp_host,
                settings.smtp_port,
                settings.email_from,
                username=settings.smtp_username,
                password=settings.smtp_password,
                starttls=settings.smtp_starttls,
            )
        case "resend":
            return ResendChannel(
                settings.resend_api_key, settings.email_from, api_url=settings.resend_api_url
            )
        case _:
            return None
