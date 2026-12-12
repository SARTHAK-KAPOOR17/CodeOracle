"""Historical evaluation (PRD F4.1): would Faultline have flagged real bugs before they were fixed?

For a public JavaScript/TypeScript repository:

1. Find bug-fix commits (commit message matches FIX_RE, not docs/tests/chores) that change
   source lines.
2. For each fix F, take the lines F removed or changed in its parent and `git blame` them there:
   the commit that wrote most of them is the commit that *introduced* the bug (I).
3. Run the analyzer pipeline on I exactly like a pull request (base I^, head I).
4. The bug counts as *flagged* if any finding overlaps the buggy lines as they were in I.

Outputs eval/results/<owner>__<repo>.json and .md.

Run it where the analyzer's tools are installed, i.e. in the analyzer image:

    docker run --rm -v "$PWD/eval:/eval" faultline-analyzer \
        python /eval/historical_eval.py --repo expressjs/express --max-fixes 25

With GEMINI_API_KEY (and LLM_MODEL) set the LLM review runs too; without it the result is for
the static tools only (gitleaks, ESLint, Semgrep). The repository is cloned anonymously over
HTTPS; no GitHub token is needed or used.

Caveats: the blame heuristic is a proxy. A fix can touch lines that were fine, and a bug can be
introduced by a commit that only *removed* code. "Precision proxy" is the share of findings on
introducing commits that hit the buggy lines; the other findings are not necessarily wrong.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
from collections import Counter
from collections.abc import AsyncIterator, Iterable
from contextlib import asynccontextmanager
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path

FIX_RE = re.compile(
    r"\b(fix(e[sd])?|bug(fix)?|hotfix|regression|crash(es|ed)?|broken|incorrect|wrong)\b", re.I
)
# Commits that say "fix" but are not code bug fixes.
NOT_A_BUG_RE = re.compile(
    r"\b(typos?|docs?|readme|changelog|lint(ing)?|format(ting)?|tests?|ci|chore|bump|deps?|"
    r"dependenc(y|ies)|release|version|style|comment|spelling|merge)\b",
    re.I,
)
SOURCE_RE = re.compile(r"\.(m?js|cjs|jsx|ts|tsx)$")
TEST_RE = re.compile(
    r"(^|/)(tests?|__tests__|spec|e2e|examples?|benchmarks?|docs?)/|\.(test|spec)\."
)
HUNK_RE = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@")
SHA_RE = re.compile(r"^[0-9a-f]{40}$")
GIT = shutil.which("git") or "git"


# --- pure helpers (unit-tested in eval/tests) ------------------------------------------------


def is_fix_message(subject: str) -> bool:
    return bool(FIX_RE.search(subject)) and not NOT_A_BUG_RE.search(subject)


def is_source_file(path: str) -> bool:
    return bool(SOURCE_RE.search(path)) and not TEST_RE.search(path) and ".min." not in path


def removed_line_ranges(diff: str) -> dict[str, list[tuple[int, int]]]:
    """Old-side line ranges (start, count) per file from a `git diff -U0` (count > 0 only)."""
    ranges: dict[str, list[tuple[int, int]]] = {}
    current: str | None = None
    for line in diff.splitlines():
        if line.startswith("--- "):
            path = line[4:].strip()
            current = path[2:] if path.startswith("a/") else None
        elif line.startswith("@@") and current:
            m = HUNK_RE.match(line)
            if m:
                start, count = int(m.group(1)), int(m.group(2) or "1")
                if count > 0:
                    ranges.setdefault(current, []).append((start, count))
    return ranges


@dataclass(frozen=True)
class BlamedLine:
    commit: str
    orig_line: int
    orig_file: str


def parse_blame_porcelain(text: str) -> list[BlamedLine]:
    """`git blame --porcelain` -> one entry per line: commit, line and file in that commit."""
    out: list[BlamedLine] = []
    files: dict[str, str] = {}
    pending: tuple[str, int] | None = None
    for line in text.splitlines():
        if line.startswith("\t"):
            if pending:
                sha, orig = pending
                out.append(BlamedLine(sha, orig, files.get(sha, "")))
                pending = None
            continue
        parts = line.split(" ")
        if len(parts) >= 3 and SHA_RE.match(parts[0]):
            pending = (parts[0], int(parts[1]))
        elif parts[0] == "filename" and pending:
            files[pending[0]] = line[len("filename ") :]
    return out


def pick_introducing(blamed: Iterable[BlamedLine]) -> tuple[str, str, list[int]] | None:
    """The commit that wrote most of the blamed lines, with that file and its line numbers."""
    blamed = [b for b in blamed if not b.commit.startswith("0000000")]  # uncommitted
    if not blamed:
        return None
    (commit, file), _ = Counter((b.commit, b.orig_file) for b in blamed).most_common(1)[0]
    lines = sorted({b.orig_line for b in blamed if b.commit == commit and b.orig_file == file})
    return commit, file, lines


def overlapping(
    findings: Iterable[dict], file: str, lines: list[int], window: int = 0
) -> list[dict]:
    """Findings in `file` whose [line_start, line_end] is within `window` lines of a buggy line."""
    hits = []
    for f in findings:
        if f["file"] != file:
            continue
        lo, hi = f["line_start"] - window, f["line_end"] + window
        if any(lo <= n <= hi for n in lines):
            hits.append(f)
    return hits


@dataclass
class Case:
    fix_sha: str
    fix_subject: str
    introducing_sha: str
    file: str
    bug_lines: list[int]
    findings: int = 0
    hits: list[dict] = field(default_factory=list)
    duration_ms: int = 0
    tools: dict[str, str] = field(default_factory=dict)
    error: str | None = None

    @property
    def flagged(self) -> bool:
        return bool(self.hits)


def summarize(cases: list[Case], skipped: Counter) -> dict:
    done = [c for c in cases if c.error is None]
    flagged = [c for c in done if c.flagged]
    findings = sum(c.findings for c in done)
    hits = sum(len(c.hits) for c in done)
    durations = [c.duration_ms for c in done]
    by_source = Counter(h["source"] for c in done for h in c.hits)
    return {
        "commits_evaluated": len(done),
        "bugs_flagged": len(flagged),
        "flag_rate": round(len(flagged) / len(done), 3) if done else None,
        "findings_total": findings,
        "findings_on_bug_lines": hits,
        "precision_proxy": round(hits / findings, 3) if findings else None,
        "avg_analysis_ms": round(statistics.mean(durations)) if durations else None,
        "p95_analysis_ms": (
            round(sorted(durations)[max(0, round(0.95 * len(durations)) - 1)])
            if durations
            else None
        ),
        "hits_by_source": dict(by_source),
        "errors": sum(1 for c in cases if c.error is not None),
        "skipped": dict(skipped),
    }


def pct(value: float | None) -> str:
    return "—" if value is None else f"{value * 100:.0f}%"


def render_markdown(repo: str, summary: dict, cases: list[Case], meta: dict) -> str:
    s = summary
    lines = [
        f"# Historical eval: `{repo}`",
        "",
        f"Run {meta['finished_at']} · analyzer mode: **{meta['mode']}** · "
        f"{meta['fix_commits_scanned']} commits scanned",
        "",
        "| Commits evaluated | Bugs flagged | Flag rate | Precision proxy | Avg time | p95 time |",
        "|---|---|---|---|---|---|",
        f"| {s['commits_evaluated']} | {s['bugs_flagged']} | {pct(s['flag_rate'])} | "
        f"{pct(s['precision_proxy'])} ({s['findings_on_bug_lines']}/{s['findings_total']}) | "
        f"{(s['avg_analysis_ms'] or 0) / 1000:.1f} s | "
        f"{(s['p95_analysis_ms'] or 0) / 1000:.1f} s |",
        "",
        "Flag rate: bug-introducing commits where a finding overlapped the lines the later fix "
        "changed. Precision proxy: findings on those lines / all findings on the introducing "
        "commits.",
        "",
    ]
    if s["skipped"]:
        skipped = ", ".join(f"{k}: {v}" for k, v in sorted(s["skipped"].items()))
        lines += [f"Skipped fix commits: {skipped}.", ""]
    lines += [
        "| Fix commit | Introduced by | File | Flagged | Findings | Time |",
        "|---|---|---|---|---|---|",
    ]
    for c in cases:
        subject = c.fix_subject.replace("|", "\\|")[:70]
        if c.error:
            flagged = f"error: {c.error[:40]}"
        elif c.flagged:
            flagged = "✅ " + ", ".join(sorted({h["rule_id"] or h["source"] for h in c.hits}))[:60]
        else:
            flagged = "—"
        lines.append(
            f"| `{c.fix_sha[:7]}` {subject} | `{c.introducing_sha[:7]}` | `{c.file}` | {flagged} | "
            f"{c.findings} | {c.duration_ms / 1000:.1f} s |"
        )
    return "\n".join(lines) + "\n"


# --- git ------------------------------------------------------------------------------------


def git(repo: Path, *args: str, timeout: int = 300) -> str:
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GIT_CONFIG_NOSYSTEM": "1"}
    res = subprocess.run(  # noqa: S603 - fixed argv, no shell
        [GIT, *args], cwd=repo, env=env, capture_output=True, timeout=timeout, check=False
    )
    if res.returncode != 0:
        raise RuntimeError(f"git {args[0]} failed: {res.stderr.decode('utf-8', 'replace')[-300:]}")
    return res.stdout.decode("utf-8", "replace")


def clone(repo_full_name: str, cache: Path) -> Path:
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo_full_name):
        raise SystemExit("--repo must look like owner/name")
    path = cache / repo_full_name.replace("/", "__")
    if (path / ".git").exists():
        git(path, "fetch", "--quiet", "--no-tags", "origin")
        git(path, "reset", "--quiet", "--hard", "origin/HEAD")
    else:
        cache.mkdir(parents=True, exist_ok=True)
        subprocess.run(  # noqa: S603
            [
                GIT,
                "clone",
                "--quiet",
                "--no-tags",
                f"https://github.com/{repo_full_name}.git",
                str(path),
            ],
            check=True,
            timeout=900,
            env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
        )
    return path


def fix_commits(repo: Path, scan: int) -> list[tuple[str, str]]:
    out = git(repo, "log", "--no-merges", f"-{scan}", "--format=%H%x00%P%x00%s")
    commits = []
    for line in out.splitlines():
        sha, parents, subject = line.split("\0", 2)
        if parents and " " not in parents and is_fix_message(subject):
            commits.append((sha, subject))
    return commits


def find_case(repo: Path, fix_sha: str, subject: str, skipped: Counter) -> Case | None:
    diff = git(repo, "diff", "-U0", "--no-renames", "--no-color", f"{fix_sha}^", fix_sha)
    ranges = {f: r for f, r in removed_line_ranges(diff).items() if is_source_file(f)}
    if not ranges:
        skipped["no source lines changed"] += 1
        return None
    blamed: list[BlamedLine] = []
    for file, spans in ranges.items():
        args = ["blame", "--porcelain", "-w"]
        for start, count in spans:
            args += ["-L", f"{start},+{count}"]
        try:
            blamed += parse_blame_porcelain(git(repo, *args, f"{fix_sha}^", "--", file))
        except RuntimeError:
            continue
    picked = pick_introducing(blamed)
    if not picked:
        skipped["blame found nothing"] += 1
        return None
    introducing, file, lines = picked
    parents = git(repo, "rev-list", "--parents", "-n", "1", introducing).split()
    if len(parents) != 2:
        skipped["introduced by a root or merge commit"] += 1
        return None
    return Case(fix_sha, subject, introducing, file, lines)


# --- analyzer -------------------------------------------------------------------------------


def _local_checkout(cache_repo: Path):
    """Stands in for app.git_ops.checkout: a worktree of the local clone instead of a fetch."""

    @asynccontextmanager
    async def checkout(_repo: str, _token: str, _base: str, head: str) -> AsyncIterator[Path]:
        tmp = Path(tempfile.mkdtemp(prefix="faultline-eval-"))
        work = tmp / "repo"
        git(cache_repo, "worktree", "add", "--quiet", "--detach", str(work), head)
        try:
            yield work
        finally:
            git(cache_repo, "worktree", "remove", "--force", str(work))
            shutil.rmtree(tmp, ignore_errors=True)

    return checkout


async def analyze_case(case: Case, repo_full_name: str, cache_repo: Path, window: int) -> None:
    from app import pipeline
    from app.config import get_settings
    from app.models import AnalyzeRequest

    pipeline.checkout = _local_checkout(cache_repo)  # type: ignore[assignment]
    settings = get_settings()
    req = AnalyzeRequest(
        repo_full_name=repo_full_name,
        token="eval-no-token",  # noqa: S106 - placeholder, never sent: the checkout is local
        base_sha=git(cache_repo, "rev-parse", f"{case.introducing_sha}^").strip(),
        head_sha=case.introducing_sha,
    )
    started = time.perf_counter()
    try:
        res = await pipeline.analyze(req, settings)
    except Exception as err:  # noqa: BLE001 - one failing case must not stop the run
        case.error = f"{type(err).__name__}: {err}"[:200]
        return
    case.duration_ms = round((time.perf_counter() - started) * 1000)
    findings = [f.model_dump() for f in res.findings]
    case.findings = len(findings)
    case.tools = {t.name: t.status for t in res.tools}
    case.hits = [
        {k: h[k] for k in ("source", "rule_id", "severity", "title", "line_start", "line_end")}
        for h in overlapping(findings, case.file, case.bug_lines, window)
    ]


async def run(args: argparse.Namespace) -> int:
    os.environ.setdefault("INTERNAL_TOKEN", "e" * 32)  # required by Settings, unused here
    from app.config import get_settings

    settings = get_settings()
    mode = "static + LLM" if settings.llm_enabled else "static tools only"
    cache_repo = clone(args.repo, Path(args.cache))
    commits = fix_commits(cache_repo, args.scan)
    skipped: Counter = Counter()
    cases: list[Case] = []
    for sha, subject in commits:
        if len(cases) >= args.max_fixes:
            break
        case = find_case(cache_repo, sha, subject, skipped)
        if case is None:
            continue
        if any(c.introducing_sha == case.introducing_sha for c in cases):
            skipped["same introducing commit"] += 1
            continue
        await analyze_case(case, args.repo, cache_repo, args.window)
        mark = "error" if case.error else ("FLAGGED" if case.flagged else "missed")
        print(
            f"[{len(cases) + 1}/{args.max_fixes}] {sha[:7]} <- {case.introducing_sha[:7]} "
            f"{case.file}: {mark} ({case.findings} findings, {case.duration_ms / 1000:.1f} s)",
            flush=True,
        )
        cases.append(case)

    summary = summarize(cases, skipped)
    meta = {
        "repo": args.repo,
        "mode": mode,
        "window": args.window,
        "fix_commits_scanned": args.scan,
        "fix_commits_matched": len(commits),
        "finished_at": datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC"),
    }
    write_results(Path(args.out), args.repo, meta, summary, cases)
    print(json.dumps(summary, indent=2))
    return 0


def write_results(out: Path, repo: str, meta: dict, summary: dict, cases: list[Case]) -> None:
    out.mkdir(parents=True, exist_ok=True)
    stem = repo.replace("/", "__")
    (out / f"{stem}.json").write_text(
        json.dumps(
            {
                "meta": meta,
                "summary": summary,
                "cases": [{**asdict(c), "flagged": c.flagged} for c in cases],
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    (out / f"{stem}.md").write_text(render_markdown(repo, summary, cases, meta), encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    here = Path(__file__).resolve().parent
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--repo", required=True, help="public GitHub repo, owner/name")
    p.add_argument("--max-fixes", type=int, default=20, help="fix commits to evaluate")
    p.add_argument("--scan", type=int, default=2000, help="recent commits to scan for fixes")
    p.add_argument("--window", type=int, default=0, help="line tolerance for an overlap")
    p.add_argument("--cache", default=str(here / ".cache"), help="where repos are cloned")
    p.add_argument("--out", default=str(here / "results"))
    return asyncio.run(run(p.parse_args(argv)))


if __name__ == "__main__":
    sys.exit(main())
