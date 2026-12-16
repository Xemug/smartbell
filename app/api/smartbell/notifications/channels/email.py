"""Email that leaves the machine: SMTP (Mailpit in dev, or a provider's relay) or Resend.

Nothing here creates an account or a key: both read their configuration from the settings, and
with EMAIL_PROVIDER unset there is no email channel at all (`email_channel` returns None). With
EMAIL_ALLOWLIST set, the channel only sends to the addresses it admits (`notifications.allowlist`).
"""

import asyncio
import math
import smtplib
import ssl
import time
from collections.abc import Awaitable, Callable
from typing import Any

import httpx

from smartbell.enums import NotificationChannel
from smartbell.notifications.allowlist import Allowlisted, EmailAllowlist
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
                # Verify the server: smtplib's default context checks no certificate.
                smtp.starttls(context=ssl.create_default_context())
            if self.username:
                smtp.login(self.username, self.password)
            smtp.send_message(mime(message, self.sender))

    async def send(self, message: Message) -> None:
        await asyncio.to_thread(self._send, message)


class ResendChannel:
    """Resend's `POST /emails` (https://resend.com/docs/api-reference/emails/send-email).

    Paced to Resend's default rate limit (2 requests a second), and a rate-limited (429), server
    (5xx) or network error is retried with backoff, so a burst of digests isn't lost to it. Each
    try carries the message's Idempotency-Key, so a retry never delivers twice.
    """

    kind = NotificationChannel.EMAIL
    MIN_INTERVAL = 0.5  # Seconds between calls.
    ATTEMPTS = 4
    MAX_WAIT = 30.0

    def __init__(
        self,
        api_key: str,
        sender: str,
        *,
        api_url: str,
        client: httpx.AsyncClient | None = None,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self.api_key = api_key
        self.sender = sender
        self.api_url = api_url.rstrip("/")
        self.client = client
        self.sleep = sleep
        self._last = -math.inf

    async def _post(self, body: dict[str, Any], idempotency_key: str | None) -> httpx.Response:
        wait = self._last + self.MIN_INTERVAL - time.monotonic()
        if wait > 0:
            await self.sleep(wait)
        self._last = time.monotonic()
        headers = {"Authorization": f"Bearer {self.api_key}"}
        if idempotency_key:
            # Resend drops a repeat within 24 hours, so a retry after a timeout can't send twice.
            headers["Idempotency-Key"] = idempotency_key
        url = f"{self.api_url}/emails"
        if self.client is not None:
            return await self.client.post(url, json=body, headers=headers)
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS) as client:
            return await client.post(url, json=body, headers=headers)

    def _backoff(self, attempt: int, response: httpx.Response | None) -> float:
        retry_after = response.headers.get("retry-after") if response is not None else None
        try:
            wait = float(retry_after) if retry_after else 2.0**attempt
        except ValueError:
            wait = 2.0**attempt
        return min(max(wait, 0.0), self.MAX_WAIT)

    async def send(self, message: Message) -> None:
        mime(message, self.sender)  # The same header checks as every other email channel.
        body: dict[str, Any] = {
            "from": self.sender,
            "to": [message.to],
            "subject": message.subject,
            "html": message.html,
            "text": message.text,
        }
        if message.headers:
            body["headers"] = dict(message.headers)
        for attempt in range(self.ATTEMPTS):
            last = attempt == self.ATTEMPTS - 1
            try:
                response = await self._post(body, message.idempotency_key)
            except httpx.TransportError:
                if last:
                    raise
                await self.sleep(self._backoff(attempt, None))
                continue
            if response.status_code == 429 or response.status_code >= 500:
                if not last:
                    await self.sleep(self._backoff(attempt, response))
                    continue
            response.raise_for_status()
            return


def email_channel(settings: Settings) -> Channel | None:
    """The email channel EMAIL_PROVIDER names, or None when email is off. Held to
    EMAIL_ALLOWLIST when that is set."""
    channel = _provider_channel(settings)
    if channel is None or settings.email_allowlist is None:
        return channel
    return Allowlisted(channel, EmailAllowlist.parse(settings.email_allowlist))


def _provider_channel(settings: Settings) -> Channel | None:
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
