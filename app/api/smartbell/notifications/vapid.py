"""The key pair web push is signed with (VAPID, RFC 8292), base64url without padding.

Make one per environment, once: devices are tied to the public key they subscribed with, so a new
pair silently unsubscribes everyone until they open the app again.

    python -m smartbell.notifications.vapid FOLDER

writes `vapid-public-key` and `vapid-private-key` there, and prints only the public one.
"""

import argparse
import base64
import binascii
import os
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat


def _encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def decode(text: str) -> bytes:
    """Base64url with or without padding; ValueError if it is anything else."""
    try:
        return base64.b64decode(text + "=" * (-len(text) % 4), altchars=b"-_", validate=True)
    except (binascii.Error, UnicodeEncodeError) as error:
        raise ValueError("not base64url") from error


def _public(key: ec.EllipticCurvePrivateKey) -> str:
    point = key.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
    return _encode(point)


def public_key_of(private_key: str) -> str:
    """The public key of a private one (its 32 raw bytes); ValueError if it is not a key."""
    raw = decode(private_key)
    if len(raw) != 32:
        raise ValueError("a VAPID private key is 32 bytes")
    return _public(ec.derive_private_key(int.from_bytes(raw, "big"), ec.SECP256R1()))


def generate() -> tuple[str, str]:
    """A new pair: (public, private)."""
    key = ec.generate_private_key(ec.SECP256R1())
    return _public(key), _encode(key.private_numbers().private_value.to_bytes(32, "big"))


def _main(folder: Path) -> None:
    public, private = generate()
    folder.mkdir(parents=True, exist_ok=True)
    for name, value in (("vapid-public-key", public), ("vapid-private-key", private)):
        # Refuses to replace a pair, and only its owner may read it.
        file = os.open(folder / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(file, "w") as out:
            out.write(value)
    print(f"public key: {public}\nBoth keys are in {folder}. Delete it once they are stored.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("folder", type=Path)
    _main(parser.parse_args().folder)
