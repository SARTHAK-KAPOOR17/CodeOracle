"""Risk score (docs/ARCHITECTURE.md section 8): formula, edge cases, file classes, git history."""

import asyncio
import itertools
import os
import shutil
import subprocess
from pathlib import Path

import pytest

from app.models import Finding
from app.risk.files import is_lockfile, is_source, is_test, subject
from app.risk.history import (
    FileHistory,
    collect_history,
    is_bugfix,
    parse_name_only_log,
    parse_numstat_log,
)
from app.risk.score import ChangedPath, compute_risk, history_paths, level

_ids = itertools.count()


def finding(severity: str) -> Finding:
    return Finding(
        source="semgrep",
        rule_id="r",
        file="src/a.js",
        line_start=1,
        line_end=1,
        severity=severity,
        category="bug",
        title="t",
        explanation="e",
        confidence=0.9,
        fingerprint=f"{next(_ids):040x}",
    )


def cp(path: str, added: int = 10, deleted: int = 0) -> ChangedPath:
    return ChangedPath(path, added, deleted)


def points(risk) -> dict[str, float]:
    return {f.name: f.points for f in risk.factors}


# ---------- formula: table-driven edge cases ----------

CASES = [
    pytest.param(
        [cp("README.md", 5)], [], {}, 0, {"size": 0.1}, "not_needed",
        id="docs only: no history needed, tiny size",
    ),
    pytest.param(
        [cp("src/a.js", 5)], [], {"src/a.js": FileHistory()}, 20, {"test_gap": 20.0},
        "ok", id="no history: only the test gap counts",
    ),
    pytest.param(
        [cp("test/a.test.js", 40), cp("src/__tests__/b.js", 40)], [], {}, 2,
        {"test_gap": 0.0, "size": 2.0}, "not_needed", id="only tests changed",
    ),
    pytest.param(
        [cp("src/a.js", 5000, 3000), cp("test/a.test.js", 10)], [],
        {"src/a.js": FileHistory()}, 10, {"size": 10.0, "test_gap": 0.0}, "ok",
        id="huge diff: size capped at its weight",
    ),
    pytest.param(
        [cp("src/a.js"), cp("src/b.js"), cp("test/a.test.js")], [],
        {"src/a.js": FileHistory(), "src/b.js": FileHistory()}, 11, {"test_gap": 10.0},
        "ok", id="partial tests: b.js has no matching test",
    ),
    pytest.param(
        [cp("src/pay.js", 0, 4)], [finding("critical")] * 3,
        {"src/pay.js": FileHistory(bugfix_commits=25, churn=5000)}, 90,
        {"hotspot": 30.0, "churn": 20.0, "static_severity": 20.0, "test_gap": 20.0},
        "ok", id="everything capped",
    ),
    pytest.param(
        [cp("src/a.js"), cp("src/b.js")], [finding("high"), finding("medium"), finding("low")],
        {"src/a.js": FileHistory(2, 300), "src/b.js": FileHistory(0, 100)}, 41,
        {"hotspot": 6.0, "churn": 8.0, "static_severity": 6.0, "test_gap": 20.0},
        "ok", id="average churn, max hotspot, low ignored, 40.5 rounds up",
    ),
    pytest.param(
        [cp("package-lock.json", 9000), cp("package.json", 1)], [], {}, 0, {"size": 0.0},
        "not_needed", id="lockfiles do not count as change size",
    ),
]  # fmt: skip


@pytest.mark.parametrize(("changed", "findings", "history", "score", "expect", "state"), CASES)
def test_score_table(changed, findings, history, score, expect, state) -> None:
    risk = compute_risk(changed, findings, history)
    assert risk.score == score
    got = points(risk)
    for name, value in expect.items():
        assert got[name] == value, name
    assert risk.history == state
    assert sum(f.weight for f in risk.factors) == 100


def test_history_unavailable_scores_without_hotspot_and_churn() -> None:
    risk = compute_risk([cp("src/a.js"), cp("test/a.test.js")], [finding("high")], None)
    assert risk.history == "unavailable"
    assert points(risk)["hotspot"] == points(risk)["churn"] == 0
    assert risk.score == 5  # one high (4) + 20 lines (0.5), rounded half up


def test_reasons_are_the_top_three_contributors_in_order() -> None:
    risk = compute_risk(
        [cp("src/payment.js", 300, 200)],
        [finding("critical")],
        {"src/payment.js": FileHistory(bugfix_commits=7, churn=200)},
    )
    # hotspot 21, test_gap 20, size 10, churn 8, static 8
    assert risk.score == 67 and risk.level == "medium"
    assert risk.reasons == [
        "`src/payment.js` had 7 bug-fix commits in the last year",
        "1 source file changed with no test changes",
        "Large change: 500 lines across 1 file",
    ]


def test_reason_wording() -> None:
    risk = compute_risk(
        [cp("src/a.js"), cp("src/b.js"), cp("src/c.js"), cp("test/c.test.js")],
        [finding("critical"), finding("high"), finding("high")],
        {"src/a.js": FileHistory(1, 50), "src/b.js": FileHistory(0, 150)},
    )
    assert "Tests changed, but none named after `src/a.js` and 1 more file" in risk.reasons
    assert "Analysis found 1 critical and 2 high issues in the changed lines" in risk.reasons


def test_paths_cannot_break_out_of_their_code_span() -> None:
    evil = "src/a`[click](https://evil.example)`\n# x.js"
    risk = compute_risk([cp(evil)], [], {evil: FileHistory(bugfix_commits=3)})
    hotspot = next(r for r in risk.reasons if "bug-fix" in r)
    assert hotspot.count("`") == 2 and hotspot.startswith("`src/a'[click]")
    assert "\n" not in hotspot


@pytest.mark.parametrize(
    ("score", "expected"),
    [(0, "low"), (39, "low"), (40, "medium"), (69, "medium"), (70, "high"), (100, "high")],
)
def test_level_thresholds(score: int, expected: str) -> None:
    assert level(score) == expected


def test_history_paths_are_the_most_changed_sources() -> None:
    changed = [cp("src/small.js", 1), cp("src/big.ts", 90), cp("test/x.test.js", 500),
               cp("docs/a.md", 999), cp("src/mid.py", 40)]  # fmt: skip
    assert history_paths(changed, 2) == ["src/big.ts", "src/mid.py"]


# ---------- file classes ----------


@pytest.mark.parametrize(
    ("path", "test", "source"),
    [
        ("src/orders.js", False, True),
        ("src/orders.test.js", True, False),
        ("src/orders.spec.tsx", True, False),
        ("src/__tests__/orders.js", True, False),
        ("test/helpers.js", True, False),
        ("tests/test_orders.py", True, False),
        ("pkg/orders_test.go", True, False),
        ("latest/notes.js", False, True),
        ("README.md", False, False),
        ("package.json", False, False),
    ],
)
def test_file_classes(path: str, test: bool, source: bool) -> None:
    assert (is_test(path), is_source(path)) == (test, source)


def test_subject_matches_tests_to_sources() -> None:
    assert subject("src/Orders.js") == subject("test/orders.test.js") == "orders"
    assert subject("app/orders.py") == subject("tests/test_orders.py") == "orders"
    assert is_lockfile("web/package-lock.json") and not is_lockfile("src/lock.js")


# ---------- git log parsing ----------


@pytest.mark.parametrize(
    ("message", "expected"),
    [
        ("fix(api): null check", True),
        ("Fixes #12", True),
        ("hotfix for login", True),
        ("bug: wrong total", True),
        ("Patched the parser", True),
        ("closes issue 4", True),
        ("add prefix option", False),
        ("debugger cleanup", False),
        ("feat: issuer field", False),
    ],
)
def test_bugfix_messages(message: str, expected: bool) -> None:
    assert is_bugfix(message) is expected


def test_parse_logs() -> None:
    names = '\x1efix: a\nsrc/a.js\nsrc/b.js\n\n\x1efeat: c\n"src/t\\tab.js"\n'
    assert parse_name_only_log(names) == [
        ("fix: a", ["src/a.js", "src/b.js"]),
        ("feat: c", ["src/t\tab.js"]),
    ]
    stats = "\x1e\n\n3\t1\tsrc/a.js\n-\t-\timg.png\n\x1e\n\n10\t0\tsrc/a.js\n2\t2\tsrc/b.js\n"
    assert parse_numstat_log(stats) == {"src/a.js": 14, "src/b.js": 4}


# ---------- collect_history against a real (local) git repository ----------


DAY = 86400
BASE_TIME = 1_750_000_000  # the base commit's date; windows are measured back from it


def _git(repo: Path, *args: str, when: int | None = None) -> str:
    cmd = ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *args]
    env = dict(os.environ)
    if when is not None:
        env["GIT_AUTHOR_DATE"] = env["GIT_COMMITTER_DATE"] = f"@{when} +0000"
    proc = subprocess.run(cmd, cwd=repo, check=True, capture_output=True, text=True, env=env)  # noqa: S603
    return proc.stdout.strip()


def _commit(repo: Path, message: str, files: dict[str, str], days_ago: int) -> str:
    for name, text in files.items():
        (repo / name).parent.mkdir(parents=True, exist_ok=True)
        (repo / name).write_text(text)
    when = BASE_TIME - days_ago * DAY
    _git(repo, "add", "-A")
    _git(repo, "commit", "-q", "-m", message, when=when)
    return _git(repo, "rev-parse", "HEAD")


@pytest.fixture
def history_repo(tmp_path: Path) -> tuple[Path, str]:
    repo = tmp_path / "repo"
    repo.mkdir()
    _git(repo, "init", "-q")
    _commit(repo, "fix: ancient bug", {"src/pay.js": "a\n"}, days_ago=500)  # outside 12 months
    _commit(repo, "feat: pay", {"src/pay.js": "a\nb\nc\n"}, days_ago=200)
    _commit(repo, "fix: rounding", {"src/pay.js": "a\nB\nc\n"}, days_ago=120)
    _commit(repo, "hotfix: crash", {"src/pay.js": "a\nB\nc\nd\n", "src/x.js": "1\n"}, days_ago=30)
    base = _commit(repo, "Fixes #3", {"src/x.js": "1\n2\n"}, days_ago=0)
    return repo, base


@pytest.mark.skipif(shutil.which("git") is None, reason="git not installed")
def test_collect_history_from_git(history_repo: tuple[Path, str]) -> None:
    repo, base = history_repo
    got = asyncio.run(
        collect_history(repo, "unused-token", base, ["src/pay.js", "src/x.js", "src/new.js"])
    )
    # pay.js: fixes at 120 and 30 days (500 is too old); churn in 90 days: +1 line
    assert got["src/pay.js"] == FileHistory(bugfix_commits=2, churn=1)
    # x.js: hotfix (30 days) + "Fixes #3" (base); churn +1 and +1
    assert got["src/x.js"] == FileHistory(bugfix_commits=2, churn=2)
    assert got["src/new.js"] == FileHistory()


def test_collect_history_with_no_paths_runs_no_git(tmp_path: Path) -> None:
    assert asyncio.run(collect_history(tmp_path, "t", "a" * 40, [])) == {}
