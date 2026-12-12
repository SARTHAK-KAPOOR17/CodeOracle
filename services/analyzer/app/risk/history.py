"""Per-file git history signals for the risk score, read from the PR's base commit.

The PR's own commits are left out on purpose: the score asks how fragile the code being
changed has been, and the size factor already covers the change itself. Time windows are
anchored at the base commit's date, so re-running an analysis gives the same result.
"""

import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

from app.git_ops import _git, _unquote

# Bug-fix commit messages: fix/fixes/fixed, bug(s), hotfix, patch(ed), issue(s).
BUGFIX_RE = re.compile(r"(?i)\b(fix(es|ed)?|bugs?|hotfix(es)?|patch(es|ed)?|issues?)\b")
HOTSPOT_DAYS = 365
CHURN_DAYS = 90
MAX_HISTORY_FILES = 50  # the most-changed source files of the PR
MAX_LOG_COMMITS = 5000
HISTORY_TIMEOUT_SEC = 60.0
_COMMIT = "\x1e"  # record separator before each commit in our --format


@dataclass(frozen=True)
class FileHistory:
    bugfix_commits: int = 0  # in the last HOTSPOT_DAYS
    churn: int = 0  # lines added + deleted in the last CHURN_DAYS


def is_bugfix(message: str) -> bool:
    return bool(BUGFIX_RE.search(message))


def parse_name_only_log(out: str) -> list[tuple[str, list[str]]]:
    """`git log --format=%x1e%s --name-only` -> [(subject, [paths])]."""
    commits = []
    for record in out.split(_COMMIT)[1:]:
        lines = record.split("\n")
        commits.append((lines[0], [_unquote(p) for p in lines[1:] if p.strip()]))
    return commits


def parse_numstat_log(out: str) -> dict[str, int]:
    """`git log --numstat` -> {path: lines added + deleted}. Binary files ("-") are skipped."""
    churn: dict[str, int] = {}
    for line in out.split("\n"):
        parts = line.split("\t", 2)
        if len(parts) != 3 or not parts[0].isdigit() or not parts[1].isdigit():
            continue
        path = _unquote(parts[2])
        churn[path] = churn.get(path, 0) + int(parts[0]) + int(parts[1])
    return churn


def _since(anchor: datetime, days: int) -> str:
    return (anchor - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")


async def collect_history(
    repo: Path, token: str, base_sha: str, paths: list[str]
) -> dict[str, FileHistory]:
    """Bug-fix commit counts (12 months) and churn (90 days) for each path.

    The checkout is blobless: the hotspot log needs only commits and trees; the churn log's
    --numstat fetches the blobs it needs on demand, which is why it is limited to 90 days and
    to the changed files.
    """
    if not paths:
        return {}
    wanted = set(paths)

    async def log(*args: str) -> str:
        return await _git(
            [
                "--literal-pathspecs",
                "-c",
                "core.quotePath=false",
                "log",
                "--no-merges",
                "--no-renames",
                # The PR controls .gitattributes: never run external diff or textconv drivers.
                "--no-ext-diff",
                "--no-textconv",
                f"--max-count={MAX_LOG_COMMITS}",
                *args,
                base_sha,
                "--",
                *paths,
            ],
            cwd=str(repo),
            token=token,
            timeout_sec=HISTORY_TIMEOUT_SEC,
        )

    stamp = await _git(["show", "-s", "--format=%ct", base_sha], cwd=str(repo), token=token)
    anchor = datetime.fromtimestamp(int(stamp.strip()), tz=UTC)

    bugfixes = dict.fromkeys(paths, 0)
    names = await log(f"--since={_since(anchor, HOTSPOT_DAYS)}", "--format=%x1e%s", "--name-only")
    for message, files in parse_name_only_log(names):
        if is_bugfix(message):
            for f in set(files) & wanted:
                bugfixes[f] += 1

    stats = await log(f"--since={_since(anchor, CHURN_DAYS)}", "--format=%x1e", "--numstat")
    churn = parse_numstat_log(stats)

    return {p: FileHistory(bugfix_commits=bugfixes[p], churn=churn.get(p, 0)) for p in paths}
