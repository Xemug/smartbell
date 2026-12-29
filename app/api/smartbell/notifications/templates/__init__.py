"""Message templates: each renders a subject, HTML and plain text from JSON-able variables.

The variables are what `Notification.vars` stores, so any logged message can be rendered again.
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class Rendered:
    subject: str
    html: str
    text: str


Template = Callable[[dict[str, Any]], Rendered]


def render(template: str, variables: dict[str, Any]) -> Rendered:
    from smartbell.notifications.templates import daily_digest, daily_push, siniiga_escalated

    templates: dict[str, Template] = {
        daily_digest.NAME: daily_digest.render,
        daily_push.NAME: daily_push.render,
        siniiga_escalated.NAME: siniiga_escalated.render,
    }
    return templates[template](variables)
