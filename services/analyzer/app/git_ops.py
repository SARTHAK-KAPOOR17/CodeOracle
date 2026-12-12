"""Fetch a PR's base/head commits and compute changed files + changed line ranges.

The installation token is passed to git through GIT_CONFIG_* environment variables as an
HTTP header: it never appears in argv (visible in the process list), in .git/config, or in logs.
"""

import base64
import os
import re
import shutil
import tempfile
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath

from app.subprocess_utils import CommandTimeout, run_command, safe_env

GITHUB_URL = "https://github.com/{repo}.git"
GIT_TIMEOUT_SEC = 120.0
MAX_FILE_BYTES = 1024 * 1024
SKIP_PARTS = {"node_modules", "vendor", "dist", "build", ".git"}

_HUNK_RE = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@")


class GitError(Exception):
    """Git failed. The message is already redacted and safe to return to the caller."""


@dataclass(frozen=True)
class DiffLine:
    kind: str  # "+" added, "-" removed, " " context
    new_no: int | None  # line number in the head commit (None for removed lines)
    text: str


@dataclass
class Hunk:
    header: str
    lines: list[DiffLine] = field(default_factory=list)


@dataclass
class ChangedFile:
    path: str
    added: list[tuple[int, int]] = field(default_factory=list)  # inclusive line ranges (head)
    lines_added: int = 0
    lines_deleted: int = 0
    hunks: list[Hunk] = field(default_factory=list)

    def touches(self, start: int, end: int) -> bool:
        return any(start <= hi and end >= lo for lo, hi in self.added)

    def _add_line(self, n: int) -> None:
        if self.added and self.added[-1][1] == n - 1:
            self.added[-1] = (self.added[-1][0], n)
        else:
            self.added.append((n, n))


# ---------- diff parsing (pure) ----------


_ESCAPES = {"a": 7, "b": 8, "t": 9, "n": 10, "v": 11, "f": 12, "r": 13, '"': 34, "\\": 92}


def _unquote(path: str) -> str:
    """Undo git's C-style quoting ("a\\tb.js", "\\303\\251.js") used for unusual names."""
    if len(path) < 2 or path[0] != '"' or path[-1] != '"':
        return path
    out = bytearray()
    body, i = path[1:-1], 0
    while i < len(body):
        ch = body[i]
        if ch == "\\" and i + 1 < len(body):
            nxt, octal = body[i + 1], body[i + 1 : i + 4]
            if len(octal) == 3 and all(c in "01234567" for c in octal):
                out.append(int(octal, 8) & 0xFF)
                i += 4
                continue
            if nxt in _ESCAPES:
                out.append(_ESCAPES[nxt])
                i += 2
                continue
        out.extend(ch.encode("utf-8"))
        i += 1
    return out.decode("utf-8", "replace")


def _strip_prefix(path: str) -> str | None:
    path = _unquote(path.strip())
    if path == "/dev/null":
        return None
    return path[2:] if path[:2] in ("a/", "b/") else path


def parse_unified_diff(diff: str) -> list[ChangedFile]:
    """Parse `git diff` output (any context size) into files with added line ranges and hunks.

    Line numbers refer to the head commit. Deleted and binary files are dropped: there is
    nothing in the head commit to analyze.
    """
    files: list[ChangedFile] = []
    current: ChangedFile | None = None
    hunk: Hunk | None = None
    new_no = 0

    for line in diff.splitlines():
        if line.startswith("diff --git "):
            current, hunk = None, None
            continue
        if hunk is None and line.startswith("+++ "):
            path = _strip_prefix(line[4:])
            current = ChangedFile(path=path) if path else None
            if current:
                files.append(current)
            continue
        if hunk is None and line.startswith("--- "):
            continue
        match = _HUNK_RE.match(line)
        if match:
            new_no = int(match.group(1))
            hunk = Hunk(header=line[: line.index("@@", 2) + 2])
            if current is not None:
                current.hunks.append(hunk)
            continue
        if hunk is None or current is None or not line:
            continue
        kind, text = line[0], line[1:]
        if kind == "+":
            current._add_line(new_no)
            current.lines_added += 1
            hunk.lines.append(DiffLine("+", new_no, text))
            new_no += 1
        elif kind == "-":
            current.lines_deleted += 1
            hunk.lines.append(DiffLine("-", None, text))
        elif kind == " ":
            hunk.lines.append(DiffLine(" ", new_no, text))
            new_no += 1
        # "\ No newline at end of file" and anything else carry no line
    return [f for f in files if f.added]


def is_safe_relative_path(path: str) -> bool:
    p = PurePosixPath(path)
    return bool(path) and not p.is_absolute() and ".." not in p.parts and "\\" not in path


def select_analyzable(files: list[ChangedFile], root: Path, max_files: int) -> list[ChangedFile]:
    """Drop unsafe paths, symlinks (could point outside the checkout), vendored and huge files."""
    selected: list[ChangedFile] = []
    for f in files:
        if not is_safe_relative_path(f.path) or SKIP_PARTS & set(PurePosixPath(f.path).parts):
            continue
        if f.path.endswith(".min.js"):
            continue
        full = root / f.path
        try:
            st = full.lstat()
        except OSError:
            continue
        if full.is_symlink() or not full.is_file() or st.st_size > MAX_FILE_BYTES:
            continue
        if not full.resolve().is_relative_to(root.resolve()):
            continue
        selected.append(f)
        if len(selected) >= max_files:
            break
    return selected


# ---------- git (I/O) ----------


def auth_env(token: str) -> dict[str, str]:
    """Git env carrying the token as an HTTP header via GIT_CONFIG_* (git >= 2.31)."""
    basic = base64.b64encode(f"x-access-token:{token}".encode()).decode()
    return safe_env(
        {
            "GIT_TERMINAL_PROMPT": "0",
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_CONFIG_COUNT": "4",
            "GIT_CONFIG_KEY_0": "http.https://github.com/.extraheader",
            "GIT_CONFIG_VALUE_0": f"AUTHORIZATION: basic {basic}",
            "GIT_CONFIG_KEY_1": "protocol.allow",
            "GIT_CONFIG_VALUE_1": "never",
            "GIT_CONFIG_KEY_2": "protocol.https.allow",
            "GIT_CONFIG_VALUE_2": "always",
            "GIT_CONFIG_KEY_3": "core.hooksPath",
            "GIT_CONFIG_VALUE_3": os.devnull,
        }
    )


def redact(text: str, token: str) -> str:
    if token:
        text = text.replace(token, "***")
        basic = base64.b64encode(f"x-access-token:{token}".encode()).decode()
        text = text.replace(basic, "***")
    return text


async def _git(
    args: list[str], *, cwd: str, token: str, timeout_sec: float = GIT_TIMEOUT_SEC
) -> str:
    try:
        res = await run_command(
            ["git", *args], cwd=cwd, env=auth_env(token), timeout_sec=timeout_sec
        )
    except CommandTimeout as err:
        raise GitError(f"git {args[0]} timed out") from err
    if res.returncode != 0:
        stderr = redact(res.stderr.decode("utf-8", "replace"), token).strip()[-500:]
        raise GitError(f"git {args[0]} failed: {stderr}")
    return res.stdout.decode("utf-8", "replace")


@asynccontextmanager
async def checkout(
    repo_full_name: str, token: str, base_sha: str, head_sha: str
) -> AsyncIterator[Path]:
    """Blobless fetch of base and head, checkout head. The temp dir is always removed."""
    workdir = tempfile.mkdtemp(prefix="faultline-")
    try:
        repo = os.path.join(workdir, "repo")
        os.mkdir(repo)
        await _git(["init", "--quiet"], cwd=repo, token=token)
        await _git(
            ["remote", "add", "origin", GITHUB_URL.format(repo=repo_full_name)],
            cwd=repo,
            token=token,
        )
        await _git(
            ["fetch", "--quiet", "--no-tags", "--filter=blob:none", "origin", base_sha, head_sha],
            cwd=repo,
            token=token,
        )
        await _git(["checkout", "--quiet", "--detach", head_sha], cwd=repo, token=token)
        yield Path(repo)
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


@asynccontextmanager
async def checkout_commit(repo_full_name: str, token: str, sha: str) -> AsyncIterator[Path]:
    """Shallow (depth 1) checkout of one commit, for indexing. The temp dir is always removed."""
    workdir = tempfile.mkdtemp(prefix="faultline-index-")
    try:
        repo = os.path.join(workdir, "repo")
        os.mkdir(repo)
        await _git(["init", "--quiet"], cwd=repo, token=token)
        await _git(
            ["remote", "add", "origin", GITHUB_URL.format(repo=repo_full_name)],
            cwd=repo,
            token=token,
        )
        await _git(
            ["fetch", "--quiet", "--no-tags", "--depth=1", "origin", sha], cwd=repo, token=token
        )
        await _git(["checkout", "--quiet", "--detach", sha], cwd=repo, token=token)
        yield Path(repo)
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


async def tracked_files(repo: Path, token: str) -> list[str]:
    """Paths tracked at HEAD (NUL-separated, so any file name is handled)."""
    out = await _git(["ls-files", "-z"], cwd=str(repo), token=token)
    return [p for p in out.split("\0") if p]


async def changed_files(repo: Path, token: str, base_sha: str, head_sha: str) -> list[ChangedFile]:
    """Files changed by the PR (three-dot: relative to the merge base, like GitHub shows).

    Three lines of context are kept so the LLM review sees the code around each change.
    """
    diff = await _git(
        [
            "-c",
            "core.quotePath=false",
            "diff",
            "--unified=3",
            "--no-color",
            "--no-ext-diff",
            "--no-renames",
            "--diff-filter=d",
            f"{base_sha}...{head_sha}",
        ],
        cwd=str(repo),
        token=token,
    )
    return parse_unified_diff(diff)
