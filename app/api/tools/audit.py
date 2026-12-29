"""Fails when a locked package has a known HIGH or CRITICAL vulnerability.

    uv run python -m tools.audit

pip-audit finds the vulnerabilities but doesn't say how bad they are, so each one's severity is
read from OSV, the database it uses. One with no severity counts as high: a person should look.
"""

import json
import subprocess
import sys
from collections.abc import Callable
from typing import Any

import httpx

PIP_AUDIT = "pip-audit==2.10.1"
OSV = "https://api.osv.dev/v1/vulns/"
BLOCKING = ("HIGH", "CRITICAL", "UNKNOWN")
# Vulnerability id -> why it is accepted for now. Delete the line once a fix is out.
ACCEPTED: dict[str, str] = {}

Fetch = Callable[[str], dict[str, Any]]


def fetch(vuln_id: str) -> dict[str, Any]:
    response = httpx.get(OSV + vuln_id, timeout=30)
    if response.status_code == 404:
        return {}
    response.raise_for_status()
    body: dict[str, Any] = response.json()
    return body


def severity(ids: list[str], fetch: Fetch = fetch) -> str:
    """The worst severity any of a vulnerability's ids has. Only GitHub's (GHSA) records say, and
    one of those that doesn't counts as the worst."""
    order = ("LOW", "MODERATE", "HIGH", "CRITICAL", "UNKNOWN")
    found = [
        str(fetch(vuln_id).get("database_specific", {}).get("severity"))
        for vuln_id in ids
        if vuln_id.startswith("GHSA-")
    ]
    return max((f if f in order else "UNKNOWN" for f in found), key=order.index, default="UNKNOWN")


def judge(report: dict[str, Any], fetch: Fetch = fetch) -> tuple[list[str], bool]:
    """One line per finding, and whether any of them should fail the build."""
    lines, failed = [], False
    for package in report["dependencies"]:
        for vuln in package.get("vulns", []):
            ids = [vuln["id"], *vuln["aliases"]]
            level = severity(ids, fetch)
            reason = next((ACCEPTED[i] for i in ids if i in ACCEPTED), None)
            blocks = level in BLOCKING and reason is None
            failed = failed or blocks
            fixed = ", ".join(vuln["fix_versions"]) or "no fix yet"
            lines.append(
                f"{'FAIL' if blocks else 'ok  '} {level} {package['name']} {package['version']} "
                f"{vuln['id']} (fixed in: {fixed}){f' accepted: {reason}' if reason else ''}"
            )
    return lines, failed


def main() -> int:
    export = ["uv", "export", "--locked", "--no-emit-project", "--format", "requirements-txt"]
    locked = subprocess.run(export, check=True, stdout=subprocess.PIPE, text=True).stdout  # noqa: S603
    audit = ["uvx", PIP_AUDIT, "-r", "/dev/stdin", "--disable-pip", "-s", "osv", "-f", "json"]
    # Exit code 1 means it found something; with no report, it failed to run.
    done = subprocess.run(audit, input=locked, capture_output=True, text=True)  # noqa: S603
    if done.returncode not in (0, 1) or not done.stdout.strip():
        print(done.stderr, file=sys.stderr)
        return 2
    report = json.loads(done.stdout)
    skipped = [p["name"] for p in report["dependencies"] if "skip_reason" in p]
    lines, failed = judge(report)
    print(f"{len(report['dependencies'])} packages, {len(lines)} known vulnerabilities")
    print("\n".join(lines))
    if skipped:
        print(f"FAIL not audited: {', '.join(skipped)}")
    return 1 if failed or skipped else 0


if __name__ == "__main__":
    sys.exit(main())
