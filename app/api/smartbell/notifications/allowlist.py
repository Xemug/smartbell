"""EMAIL_ALLOWLIST: the only addresses email may go to, so staging never emails real customers.

Unset (production) means no limit. Set, it holds addresses (`ana@smartbell.farm`) and domains
(`smartbell.farm`, or `@smartbell.farm`): an address is allowed when it is listed, or its domain
is (exactly: a listed domain does not admit its subdomains). Case is ignored.

`email_channel` wraps the provider's channel in `Allowlisted` whenever the list is set, so every
email the app sends is held to it. `deliver` asks the channel first and skips a blocked address
without sending or logging a row; `Allowlisted.send` refuses one too, in case anything calls it
directly.
"""

from dataclasses import dataclass

from smartbell.notifications.channels import Channel, Message

# Separators and display-name syntax, so `allows` never passes a string naming several people.
_NOT_IN_AN_ADDRESS = frozenset(',;:<>()[]"\\')


class NotAllowlisted(Exception):
    """An email to an address that EMAIL_ALLOWLIST does not admit."""


@dataclass(frozen=True)
class EmailAllowlist:
    addresses: frozenset[str]
    domains: frozenset[str]

    @classmethod
    def parse(cls, entries: list[str]) -> "EmailAllowlist":
        """Entries as `Settings.email_allowlist` holds them; raises ValueError on a bad one."""
        addresses: set[str] = set()
        domains: set[str] = set()
        for raw in entries:
            entry = raw.strip().lower()
            local, _, domain = entry.rpartition("@")
            if not domain or "@" in local or any(char.isspace() for char in entry):
                raise ValueError(f"EMAIL_ALLOWLIST entry {raw!r} is not an address or a domain")
            if local:
                addresses.add(entry)
            else:
                domains.add(domain)
        return cls(frozenset(addresses), frozenset(domains))

    def allows(self, address: str) -> bool:
        """Only a single plain address can be allowed: a string holding several (an unchecked
        legacy email like "a@gmail.com, b@smartbell.farm") would reach all of them."""
        address = address.strip().lower()
        local, _, domain = address.rpartition("@")
        if (
            not local
            or "@" in local
            or not domain
            or any(c in _NOT_IN_AN_ADDRESS or c.isspace() for c in address)
        ):
            return False
        return address in self.addresses or domain in self.domains


class Allowlisted:
    """An email channel that only sends to addresses `allowlist` admits."""

    def __init__(self, channel: Channel, allowlist: EmailAllowlist) -> None:
        self.channel = channel
        self.kind = channel.kind
        self.allowlist = allowlist

    def allows(self, address: str) -> bool:
        return self.allowlist.allows(address)

    async def send(self, message: Message) -> None:
        if not self.allows(message.to):
            raise NotAllowlisted("the address is not on EMAIL_ALLOWLIST")
        await self.channel.send(message)
