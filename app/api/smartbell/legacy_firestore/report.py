"""What a run did, printed for whoever runs it and for support.

It holds counts, dropdown values and document ids only. People are named by an anonymous tag,
never by email, phone or name (the orchestrator's rule 4). Ranch names appear in the potrero lines
because support needs them to reach the owner.
"""

import hashlib
from collections import Counter, defaultdict
from dataclasses import dataclass, field


def anon(uid: str) -> str:
    """A stable tag for a person: the same uid always gives the same tag, and it can't be undone."""
    return "user-" + hashlib.sha256(uid.encode()).hexdigest()[:8]


@dataclass
class Tally:
    read: int = 0
    created: int = 0
    already: int = 0  # imported by an earlier run
    skipped: int = 0


@dataclass
class Report:
    dry_run: bool
    tallies: dict[str, Tally] = field(default_factory=lambda: defaultdict(Tally))
    # field -> raw value -> how many times it didn't map
    unmapped: dict[str, Counter[str]] = field(default_factory=lambda: defaultdict(Counter))
    anomalies: list[str] = field(default_factory=list)
    # What the founder decided to do with a known case (2026-12-04): counted, not an anomaly.
    decisions: Counter[str] = field(default_factory=Counter)
    # Animals that import without their SINIIGA because another animal keeps it.
    siniiga_to_fix: list[str] = field(default_factory=list)
    potreros: list[str] = field(default_factory=list)
    left_behind: dict[str, int] = field(default_factory=dict)
    free_multi_ranch_owners: int | None = None  # None: Pro not checked
    multi_ranch_owners: int = 0

    def tally(self, collection: str) -> Tally:
        return self.tallies[collection]

    def not_mapped(self, name: str, value: object) -> None:
        self.unmapped[name][repr(value)] += 1

    def anomaly(self, text: str) -> None:
        self.anomalies.append(text)

    def decided(self, text: str) -> None:
        self.decisions[text] += 1

    def render(self) -> str:
        out = [
            "SIMULACRO (dry run): nada se guardó." if self.dry_run else "IMPORTACIÓN: guardada.",
            "",
            "Counts per collection (read / created / already imported / skipped):",
        ]
        for name, tally in self.tallies.items():
            out.append(
                f"  {name:28} {tally.read:6} / {tally.created:6} / {tally.already:6}"
                f" / {tally.skipped:6}"
            )
        if self.left_behind:
            out.append("Left behind (not imported by design):")
            out += [f"  {name:28} {count:6}" for name, count in self.left_behind.items()]
        out += ["", "Values that don't map (imported with a safe default):"]
        if not self.unmapped:
            out.append("  none")
        for name, values in sorted(self.unmapped.items()):
            listed = ", ".join(f"{value} x{count}" for value, count in values.most_common())
            out.append(f"  {name}: {listed}")
        out += ["", "Decided by the founder (counted, not anomalies):"]
        out += [f"  {text}: {count}" for text, count in sorted(self.decisions.items())] or [
            "  none"
        ]
        out += ["", f"SINIIGA para corregir en la app ({len(self.siniiga_to_fix)}):"]
        out += [f"  {line}" for line in self.siniiga_to_fix] or ["  ninguno"]
        out += ["", f"Anomalies ({len(self.anomalies)}):"]
        out += [f"  {line}" for line in self.anomalies] or ["  none"]
        out += ["", f"Potreros renombrados o unidos ({len(self.potreros)}):"]
        out += [f"  {line}" for line in self.potreros] or ["  ninguno"]
        out += ["", f"Owners of more than one ranch: {self.multi_ranch_owners}"]
        if self.free_multi_ranch_owners is None:
            out.append(
                "  of them without an active Pro: not checked (run with --revenuecat to ask"
                " RevenueCat)"
            )
        else:
            out.append(f"  of them without an active Pro: {self.free_multi_ranch_owners}")
        return "\n".join(out)
