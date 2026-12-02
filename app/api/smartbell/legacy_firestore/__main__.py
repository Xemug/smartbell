"""The command line; see the package docstring."""

import argparse
import asyncio
import datetime as dt
import sys
from pathlib import Path
from urllib.parse import urlparse

from smartbell.db import make_engine, make_sessionmaker
from smartbell.legacy_firestore.export import Export
from smartbell.legacy_firestore.importer import run_import
from smartbell.services import revenuecat
from smartbell.services.animals import ranch_today
from smartbell.settings import get_settings

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", ""}


def _target_allowed(database_url: str, env: str, production_ok: bool) -> str | None:
    """Local or staging only. Production needs the founder's OK, passed as a flag."""
    host = urlparse(database_url.replace("+asyncpg", "")).hostname or ""
    if host in LOCAL_HOSTS or production_ok:
        return None
    if env == "prod":
        return (
            "This database is production. Run against a local or staging database, or pass"
            " --production-approved once the founder has said yes."
        )
    return None


async def _import(args: argparse.Namespace) -> int:
    settings = get_settings()
    refusal = _target_allowed(settings.database_url, settings.env, args.production_approved)
    if refusal:
        print(refusal, file=sys.stderr)
        return 2
    fetch = None
    if args.revenuecat:
        if not settings.revenuecat_secret_key:
            print("--revenuecat needs REVENUECAT_SECRET_KEY.", file=sys.stderr)
            return 2
        fetch = revenuecat.http_subscriber_fetcher(
            settings.revenuecat_api_url, settings.revenuecat_secret_key
        )
    export = Export(Path(args.export))
    engine = make_engine(settings.database_url)
    try:
        async with make_sessionmaker(engine)() as session:
            report = await run_import(
                session,
                export,
                dry_run=args.dry_run,
                today=args.today or ranch_today(),
                fetch_subscriber=fetch,
            )
    finally:
        await engine.dispose()
    print(report.render())
    return 0


def _read(args: argparse.Namespace) -> int:  # pragma: no cover - needs the live project
    from smartbell.legacy_firestore.reader import firestore_client, read

    counts = read(firestore_client(args.project), Path(args.out))
    for collection, count in counts.items():
        print(f"{collection:28} {count:6}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m smartbell.legacy_firestore")
    commands = parser.add_subparsers(dest="command", required=True)
    read = commands.add_parser("read", help="copy Firestore into an export folder (read-only)")
    read.add_argument("--project", default="smartbell-app-2025")
    read.add_argument("--out", required=True)
    imp = commands.add_parser("import", help="import an export folder into DATABASE_URL")
    imp.add_argument("export")
    imp.add_argument("--dry-run", action="store_true", help="do it all, print, roll back")
    imp.add_argument("--today", type=dt.date.fromisoformat)
    imp.add_argument(
        "--revenuecat",
        action="store_true",
        help="set Pro from RevenueCat (reads each owner; RevenueCat may create a customer record)",
    )
    imp.add_argument("--production-approved", action="store_true")
    args = parser.parse_args(argv)
    if args.command == "read":
        return _read(args)
    return asyncio.run(_import(args))


if __name__ == "__main__":
    sys.exit(main())
