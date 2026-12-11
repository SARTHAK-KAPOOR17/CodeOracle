"""Helpers shared by every finding source: construction, fingerprint, filtering, dedupe."""

import hashlib
from collections.abc import Iterable
from pathlib import PurePosixPath

from app.git_ops import ChangedFile
from app.models import Category, Finding, Severity, Source

SEVERITY_RANK: dict[str, int] = {"critical": 0, "high": 1, "medium": 2, "low": 3}


def fingerprint(file: str, line_start: int, category: str, title: str) -> str:
    """sha1(file + line_start + category + title), as specified in ARCHITECTURE.md section 7."""
    key = f"{file}\x00{line_start}\x00{category}\x00{title}"
    return hashlib.sha1(key.encode("utf-8"), usedforsecurity=False).hexdigest()


def relative_path(path: str, root: str) -> str | None:
    """Tool paths may be absolute or relative to the checkout; return a clean relative path."""
    norm = path.replace("\\", "/")
    base = root.replace("\\", "/").rstrip("/") + "/"
    if norm.startswith(base):
        norm = norm[len(base) :]
    elif norm.startswith("/") or (len(norm) > 1 and norm[1] == ":"):
        return None  # absolute path outside the checkout
    norm = norm.removeprefix("./")
    parts = PurePosixPath(norm).parts
    if not norm or ".." in parts:
        return None
    return norm


def make_finding(
    *,
    source: Source,
    rule_id: str | None,
    file: str,
    line_start: int,
    line_end: int | None,
    severity: Severity,
    category: Category,
    title: str,
    explanation: str = "",
    suggestion: str | None = None,
    confidence: float,
) -> Finding:
    start = max(1, int(line_start))
    end = max(start, int(line_end or start))
    title = " ".join(title.split())[:300] or "Issue"
    return Finding(
        source=source,
        rule_id=rule_id[:200] if rule_id else None,
        file=file,
        line_start=start,
        line_end=end,
        severity=severity,
        category=category,
        title=title,
        explanation=explanation[:4000],
        suggestion=suggestion[:4000] if suggestion else None,
        confidence=confidence,
        fingerprint=fingerprint(file, start, category, title),
    )


def on_changed_lines(findings: Iterable[Finding], files: list[ChangedFile]) -> list[Finding]:
    by_path = {f.path: f for f in files}
    return [
        f
        for f in findings
        if (cf := by_path.get(f.file)) is not None and cf.touches(f.line_start, f.line_end)
    ]


def dedupe(findings: Iterable[Finding]) -> list[Finding]:
    """One finding per fingerprint (most severe wins), sorted by severity then location."""
    best: dict[str, Finding] = {}
    for f in findings:
        prev = best.get(f.fingerprint)
        if prev is None or SEVERITY_RANK[f.severity] < SEVERITY_RANK[prev.severity]:
            best[f.fingerprint] = f
    return sorted(
        best.values(), key=lambda f: (SEVERITY_RANK[f.severity], f.file, f.line_start, f.title)
    )
