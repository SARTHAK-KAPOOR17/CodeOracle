import json
from pathlib import Path

from app.findings import dedupe, fingerprint, make_finding, on_changed_lines, relative_path
from app.git_ops import ChangedFile
from app.tools import eslint, gitleaks, semgrep

FIXTURES = Path(__file__).parent / "fixtures"


def _load(name: str):
    return json.loads((FIXTURES / name).read_text("utf-8"))


def test_gitleaks_is_critical_relative_and_never_contains_the_secret() -> None:
    findings = gitleaks.normalize(_load("gitleaks.json"), "/tmp/faultline-gitleaks-x/src")
    assert len(findings) == 2  # the /etc/passwd entry is outside the scan root
    first = findings[0]
    assert (first.file, first.line_start, first.severity, first.category) == (
        "src/user.js",
        4,
        "critical",
        "secret",
    )
    dumped = json.dumps([f.model_dump() for f in findings])
    assert "AKIAIOSFODNN7EXAMPLE" not in dumped
    assert "zzzzzzzz" not in dumped


def test_eslint_maps_severity_and_category() -> None:
    findings = {
        (f.file, f.line_start): f for f in eslint.normalize(_load("eslint.json"), "/work/repo")
    }
    undef = findings[("src/new.js", 2)]
    assert (undef.severity, undef.category, undef.rule_id) == ("high", "bug", "no-undef")
    assert findings[("src/user.js", 5)].severity == "medium"
    assert findings[("src/user.js", 30)].severity == "low"
    parse = findings[("src/broken.js", 3)]
    assert parse.severity == "high"
    assert parse.title.startswith("Syntax error")


def test_semgrep_maps_secrets_security_and_drops_source_lines() -> None:
    findings = semgrep.normalize(_load("semgrep.json"), "/work/repo")
    by_line = {(f.file, f.line_start): f for f in findings}
    secret = by_line[("src/user.js", 4)]
    assert (secret.severity, secret.category) == ("critical", "secret")
    sec = by_line[("src/user.js", 12)]
    assert (sec.severity, sec.category, sec.confidence) == ("high", "security", 0.7)
    useless = by_line[("src/new.js", 1)]
    assert (useless.severity, useless.category) == ("medium", "bug")
    assert useless.suggestion == "Suggested replacement: const y = 2;"
    dumped = json.dumps([f.model_dump() for f in findings])
    assert "AKIAIOSFODNN7EXAMPLE" not in dumped
    assert "eval(req.query.code)" not in dumped


def test_only_findings_on_changed_lines_are_kept() -> None:
    files = [ChangedFile("src/user.js", [(4, 5), (12, 12)]), ChangedFile("src/new.js", [(1, 3)])]
    all_findings = (
        gitleaks.normalize(_load("gitleaks.json"), "/tmp/faultline-gitleaks-x/src")
        + eslint.normalize(_load("eslint.json"), "/work/repo")
        + semgrep.normalize(_load("semgrep.json"), "/work/repo")
    )
    kept = {(f.source, f.file, f.line_start) for f in on_changed_lines(all_findings, files)}
    assert ("gitleaks", "src/user.js", 40) not in kept  # unchanged line
    assert ("eslint", "src/user.js", 30) not in kept
    assert ("eslint", "src/broken.js", 3) not in kept  # file not in the diff
    assert {
        ("gitleaks", "src/user.js", 4),
        ("semgrep", "src/user.js", 4),
        ("eslint", "src/new.js", 2),
        ("eslint", "src/user.js", 5),
        ("semgrep", "src/user.js", 12),
        ("semgrep", "src/new.js", 1),
    } <= kept


def test_fingerprint_is_stable_and_dedupe_keeps_most_severe() -> None:
    assert fingerprint("a.js", 1, "bug", "t") == fingerprint("a.js", 1, "bug", "t")
    assert fingerprint("a.js", 1, "bug", "t") != fingerprint("a.js", 2, "bug", "t")
    base = dict(
        source="semgrep",
        rule_id="r",
        file="a.js",
        line_start=3,
        line_end=3,
        category="bug",
        title="Same",
        confidence=0.8,
    )
    low = make_finding(severity="low", **base)
    high = make_finding(severity="high", **base)
    other = make_finding(severity="critical", **{**base, "line_start": 1, "line_end": 1})
    result = dedupe([low, high, other])
    assert [f.severity for f in result] == ["critical", "high"]


def test_relative_path_rejects_escapes() -> None:
    assert relative_path("/r/src/a.js", "/r") == "src/a.js"
    assert relative_path("src/a.js", "/r") == "src/a.js"
    assert relative_path("./src/a.js", "/r") == "src/a.js"
    assert relative_path("C:\\r\\src\\a.js", "C:\\r") == "src/a.js"
    assert relative_path("/etc/passwd", "/r") is None
    assert relative_path("../x.js", "/r") is None
