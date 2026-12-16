"""The command line; see the package docstring."""

import argparse
import asyncio
import datetime as dt
import sys
from pathlib import Path
from urllib.parse import urlparse

from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import make_engine
from smartbell.legacy_firestore.export import Export
from smartbell.legacy_firestore.importer import run_import
from smartbell.legacy_firestore.report import Report
from smartbell.services import revenuecat
from smartbell.services.animals import ranch_today
from smartbell.settings import get_settings

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
# Each step's transaction is short. If the database is busy (a deploy's migration waiting for a
# table, or the app), the import gives up after these instead of making everyone wait behind it:
# the step rolls back and a re-run resumes there.
TIMEOUTS = {"lock_timeout": "5s", "statement_timeout": "2min"}


def _target_allowed(
    database_url: str, env: str, *, remote_host: str | None, production_ok: bool
) -> str | None:
    """Local or staging only (the orchestrator's rule 2). Returns why not, or None.

    - ENV=prod always needs --production-approved, which only the founder's OK justifies. A
      production database reached through a proxy on 127.0.0.1 still says ENV=prod.
    - Any host but localhost (a socket path, a proxy, staging) must be named with --remote-host,
      so nobody imports into a remote database by leaving an environment variable behind.
    """
    if env == "prod" and not production_ok:
        return (
            "ENV is prod. Run against a local or staging database, or pass"
            " --production-approved once the founder has said yes."
        )
    host = urlparse(database_url.replace("+asyncpg", "")).hostname or ""
    if host not in LOCAL_HOSTS and host != (remote_host or None):
        return (
            f"The database is not on this machine (host {host or 'a socket'!r}). If it is"
            " staging, pass --remote-host with that host."
        )
    return None


async def _import(args: argparse.Namespace) -> int:
    settings = get_settings()
    refusal = _target_allowed(
        settings.database_url,
        settings.env,
        remote_host=args.remote_host,
        production_ok=args.production_approved,
    )
    if args.dry_run and args.revenuecat:
        refusal = "--revenuecat can't be used with --dry-run: RevenueCat creates customers on read."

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
    postgres = settings.database_url.startswith("postgresql")
    engine = make_engine(settings.database_url, server_settings=TIMEOUTS if postgres else None)
    report = Report(dry_run=args.dry_run)
    try:
        # One connection for the whole run: each step commits on it, with no pool check between.
        async with (
            engine.connect() as connection,
            AsyncSession(bind=connection, expire_on_commit=False) as session,
        ):
            report = await run_import(
                session,
                export,
                dry_run=args.dry_run,
                today=args.today or ranch_today(),
                fetch_subscriber=fetch,
                progress=lambda line: print(line, file=sys.stderr, flush=True),
                report=report,
            )
    except BaseException:
        # The steps saved before the error stay saved, and a re-run won't list what they found.
        if not args.dry_run:
            print(
                "STOPPED PART WAY: only the steps marked saved above are saved. The report below"
                " also counts the step that failed, which was rolled back.",
                file=sys.stderr,
            )
            print(report.render())
        raise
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
    imp.add_argument("--remote-host", help="the staging database host, said out loud")
    args = parser.parse_args(argv)
    if args.command == "read":
        return _read(args)
    return asyncio.run(_import(args))


if __name__ == "__main__":
    sys.exit(main())
