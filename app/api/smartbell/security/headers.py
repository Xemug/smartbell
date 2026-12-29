"""Browser security headers on every API response. The web app's own are in app/firebase.json."""

from fastapi import FastAPI, Request, Response
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
}
HSTS = "max-age=31536000"


def add_security_headers(app: FastAPI, *, hsts: bool) -> None:
    """`hsts` is off in dev, which is plain http. Call it after adding any other middleware, so it
    wraps their answers too."""
    headers = HEADERS | ({"Strict-Transport-Security": HSTS} if hsts else {})
    app.add_middleware(SecurityHeadersMiddleware, headers=headers)

    # Starlette answers an unhandled error outside every middleware, so that answer needs its own.
    # The error is still raised afterwards, and so still logged.
    async def server_error(request: Request, error: Exception) -> Response:
        return Response("Internal Server Error", 500, headers, media_type="text/plain")

    app.add_exception_handler(Exception, server_error)


class SecurityHeadersMiddleware:
    """Adds the headers a route didn't set itself."""

    def __init__(self, app: ASGIApp, *, headers: dict[str, str]) -> None:
        self.app = app
        self.headers = headers

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                for name, value in self.headers.items():
                    headers.setdefault(name, value)
            await send(message)

        await self.app(scope, receive, send_with_headers)
