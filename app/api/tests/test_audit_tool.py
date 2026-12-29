"""The CI dependency audit (`tools.audit`): what fails the build and what doesn't."""

from typing import Any

import pytest

from tools import audit

LEVELS = {"GHSA-low": "LOW", "GHSA-mod": "MODERATE", "GHSA-high": "HIGH", "GHSA-crit": "CRITICAL"}


def fetch(vuln_id: str) -> dict[str, Any]:
    level = LEVELS.get(vuln_id)
    return {"database_specific": {"severity": level}} if level else {}


def report(vuln_id: str, *aliases: str) -> dict[str, Any]:
    vuln = {"id": vuln_id, "aliases": list(aliases), "fix_versions": []}
    return {"dependencies": [{"name": "pkg", "version": "1.0", "vulns": [vuln]}]}


@pytest.mark.parametrize(
    ("ids", "fails"),
    [
        (["GHSA-low"], False),
        (["GHSA-mod"], False),
        (["GHSA-high"], True),
        (["GHSA-crit"], True),
        (["PYSEC-1", "GHSA-mod"], False),  # Judged by its GitHub alias.
        (["PYSEC-1", "GHSA-mod", "GHSA-high"], True),  # The worst one counts.
        (["PYSEC-1"], True),  # Nobody rated it: a person should look.
    ],
)
def test_only_high_critical_and_unrated_findings_fail(ids: list[str], fails: bool) -> None:
    lines, failed = audit.judge(report(*ids), fetch)

    assert len(lines) == 1
    assert failed is fails


def test_an_accepted_finding_is_listed_with_its_reason(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(audit.ACCEPTED, "GHSA-high", "not reachable")

    lines, failed = audit.judge(report("GHSA-high"), fetch)

    assert not failed
    assert "accepted: not reachable" in lines[0]
