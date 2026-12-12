"""Risk score: the weighted formula from docs/ARCHITECTURE.md section 8.

| factor          | weight | signal (0-1)                                                  |
| hotspot         | 30     | max bug-fix commits (12 months) over changed files, cap 10     |
| churn           | 20     | average 90-day churn of changed files, cap 500 lines           |
| test_gap        | 20     | 1 source changed and no test, 0.5 some sources untested, else 0 |
| static_severity | 20     | min(1, (4 critical + 2 high + 1 medium) / 10)                  |
| size            | 10     | min(1, lines changed / 400)                                    |

score = sum(weight * signal) rounded half up (40.5 -> 41, as in JavaScript's Math.round).
Pure functions: no I/O.
"""

import math
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from app.models import Finding, Risk, RiskFactor, RiskFactorName
from app.risk.files import is_lockfile, is_source, is_test, subject
from app.risk.history import FileHistory

WEIGHTS: dict[RiskFactorName, int] = {
    "hotspot": 30,
    "churn": 20,
    "test_gap": 20,
    "static_severity": 20,
    "size": 10,
}
HOTSPOT_CAP = 10
CHURN_CAP = 500
SIZE_CAP = 400
MAX_REASONS = 3


@dataclass(frozen=True)
class ChangedPath:
    path: str
    lines_added: int
    lines_deleted: int

    @property
    def lines(self) -> int:
        return self.lines_added + self.lines_deleted


def level(score: int) -> str:
    if score >= 70:
        return "high"
    if score >= 40:
        return "medium"
    return "low"


def history_paths(changed: Sequence[ChangedPath], limit: int) -> list[str]:
    """Source files whose history is read: the most-changed ones first."""
    sources = [c for c in changed if is_source(c.path)]
    sources.sort(key=lambda c: (-c.lines, c.path))
    return [c.path for c in sources[:limit]]


def _code(path: str) -> str:
    """A repo path as a Markdown code span. Paths come from the PR, so a backtick or line
    break in a file name must not end the span and let the rest render as Markdown."""
    clean = path.replace("`", "'").replace("\r", " ").replace("\n", " ")
    return f"`{clean[:200]}`"


def _plural(n: int, word: str) -> str:
    return f"{n} {word}{'' if n == 1 else 's'}"


def _hotspot(history: dict[str, FileHistory]) -> tuple[float, str | None]:
    if not history:
        return 0.0, None
    path, h = max(history.items(), key=lambda kv: (kv[1].bugfix_commits, kv[0]))
    if not h.bugfix_commits:
        return 0.0, None
    reason = f"{_code(path)} had {_plural(h.bugfix_commits, 'bug-fix commit')} in the last year"
    return min(h.bugfix_commits, HOTSPOT_CAP) / HOTSPOT_CAP, reason


def _churn(history: dict[str, FileHistory]) -> tuple[float, str | None]:
    if not history:
        return 0.0, None
    avg = sum(h.churn for h in history.values()) / len(history)
    if not avg:
        return 0.0, None
    path, top = max(history.items(), key=lambda kv: (kv[1].churn, kv[0]))
    if len(history) == 1:
        reason = f"{_code(path)} changed {_plural(top.churn, 'line')} in the last 90 days"
    else:
        reason = (
            f"Changed files averaged {_plural(round(avg), 'changed line')} in the last 90 days "
            f"(most: {_code(path)}, {top.churn})"
        )
    return min(avg, CHURN_CAP) / CHURN_CAP, reason


def _test_gap(changed: Sequence[ChangedPath]) -> tuple[float, str | None]:
    sources = sorted(c.path for c in changed if is_source(c.path))
    tests = [c.path for c in changed if is_test(c.path)]
    if not sources:
        return 0.0, None
    if not tests:
        return 1.0, f"{_plural(len(sources), 'source file')} changed with no test changes"
    tested = {subject(t) for t in tests}
    untested = [s for s in sources if subject(s) not in tested]
    if not untested:
        return 0.0, None
    more = f" and {_plural(len(untested) - 1, 'more file')}" if len(untested) > 1 else ""
    return 0.5, f"Tests changed, but none named after {_code(untested[0])}{more}"


def _static_severity(findings: Iterable[Finding]) -> tuple[float, str | None]:
    counts = Counter(f.severity for f in findings)
    weighted = 4 * counts["critical"] + 2 * counts["high"] + counts["medium"]
    if not weighted:
        return 0.0, None
    parts = [f"{counts[s]} {s}" for s in ("critical", "high", "medium") if counts[s]]
    listed = ", ".join(parts[:-1]) + (" and " if len(parts) > 1 else "") + parts[-1]
    noun = "issue" if sum(counts[s] for s in ("critical", "high", "medium")) == 1 else "issues"
    return min(1.0, weighted / 10), f"Analysis found {listed} {noun} in the changed lines"


def _size(changed: Sequence[ChangedPath]) -> tuple[float, str | None]:
    counted = [c for c in changed if not is_lockfile(c.path)]
    lines = sum(c.lines for c in counted)
    if not lines:
        return 0.0, None
    signal = min(1.0, lines / SIZE_CAP)
    reason = f"Large change: {_plural(lines, 'line')} across {_plural(len(counted), 'file')}"
    return signal, reason if signal >= 0.5 else None


def compute_risk(
    changed: Sequence[ChangedPath],
    findings: Iterable[Finding],
    history: dict[str, FileHistory] | None,
) -> Risk:
    """history=None means it could not be read: hotspot and churn then count as 0."""
    known = history or {}
    signals = {
        "hotspot": _hotspot(known),
        "churn": _churn(known),
        "test_gap": _test_gap(changed),
        "static_severity": _static_severity(findings),
        "size": _size(changed),
    }
    factors = [
        RiskFactor(
            name=name,
            weight=WEIGHTS[name],
            signal=round(signal, 3),
            points=round(WEIGHTS[name] * signal, 1),
        )
        for name, (signal, _) in signals.items()
    ]
    total = sum(WEIGHTS[name] * signal for name, (signal, _) in signals.items())
    score = math.floor(total + 0.5)
    ranked = sorted(
        ((WEIGHTS[name] * signal, reason) for name, (signal, reason) in signals.items() if reason),
        key=lambda pr: -pr[0],
    )
    if history is None:
        state = "unavailable"
    elif not any(is_source(c.path) for c in changed):
        state = "not_needed"
    else:
        state = "ok"
    return Risk(
        score=max(0, min(100, score)),
        level=level(score),
        factors=factors,
        reasons=[reason for points, reason in ranked if points > 0][:MAX_REASONS],
        history=state,
    )
