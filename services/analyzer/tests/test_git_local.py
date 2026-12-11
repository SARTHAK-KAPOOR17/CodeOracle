"""Runs the real `git diff` invocation against a throwaway local repo (no network)."""

import asyncio
import shutil
import subprocess
from pathlib import Path

import pytest

from app.git_ops import changed_files

pytestmark = pytest.mark.skipif(shutil.which("git") is None, reason="git not installed")


def _git(repo: Path, *args: str) -> str:
    cmd = ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *args]
    return subprocess.run(cmd, cwd=repo, check=True, capture_output=True, text=True).stdout.strip()  # noqa: S603


def test_changed_files_uses_merge_base(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    repo.mkdir()
    _git(repo, "init", "-q", "-b", "main")
    (repo / "a.js").write_text("one\ntwo\nthree\n")
    (repo / "old.js").write_text("bye\n")
    _git(repo, "add", ".")
    _git(repo, "commit", "-q", "-m", "base")

    _git(repo, "checkout", "-q", "-b", "feature")
    (repo / "a.js").write_text("one\nTWO\nthree\nfour\n")
    (repo / "new.js").write_text("const k = 1;\n")
    (repo / "old.js").unlink()
    _git(repo, "add", "-A")
    _git(repo, "commit", "-q", "-m", "head")
    head = _git(repo, "rev-parse", "HEAD")

    # A later commit on main must not show up in the PR diff (three-dot diff).
    _git(repo, "checkout", "-q", "main")
    (repo / "main_only.js").write_text("x\n")
    _git(repo, "add", ".")
    _git(repo, "commit", "-q", "-m", "main moves on")
    base = _git(repo, "rev-parse", "HEAD")

    files = asyncio.run(changed_files(repo, "unused-token", base, head))
    by_path = {f.path: f.added for f in files}
    assert by_path == {"a.js": [(2, 2), (4, 4)], "new.js": [(1, 1)]}
