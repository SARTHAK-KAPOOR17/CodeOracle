"""POST /v1/fix: propose a minimal, validated diff for up to 3 high/critical issues.

checkout head (depth 1) -> per issue: read the file safely, redact lines Gitleaks flags,
ask the LLM for a unified diff, validate it strictly (diff_check), and confirm it applies
with `git apply --check`. Nothing proposed here is ever executed: the worker applies and
tests the diff inside the Docker sandbox (CLAUDE.md rule 4).
"""

import contextlib
import os
import tempfile
import time
from pathlib import Path

import structlog
from pydantic import BaseModel, Field, ValidationError

from app.fix.diff_check import InvalidDiff, validate_diff
from app.git_ops import SKIP_PARTS, checkout_commit, is_safe_relative_path
from app.llm.client import LlmClient, LlmError
from app.llm.review import REDACTED, load_prompt
from app.metrics import FIXES_GENERATED, STAGE_DURATION, STAGE_TOTAL
from app.models import FixIssue, FixRequest, FixResponse, FixResult, LlmTokens
from app.rag.indexer import SecretScan
from app.subprocess_utils import CommandTimeout, run_command, safe_env

log = structlog.get_logger()

MAX_FIX_FILE_BYTES = 100_000
APPLY_TIMEOUT_SEC = 20.0


class FixOut(BaseModel):
    """What the model must return (JSON schema enforced by the client, then validated)."""

    diff: str = Field(default="", max_length=60_000)
    explanation: str = Field(default="", max_length=1_000)


class FileRejected(Exception):
    """The issue's file cannot be fixed automatically. Message is safe to return."""


def read_source(root: Path, path: str) -> str:
    """The file at `path` inside the checkout, as text. Refuses anything unsafe or unusual."""
    parts = Path(path).parts
    if not is_safe_relative_path(path) or SKIP_PARTS & set(parts):
        raise FileRejected("file path not allowed")
    full = root / path
    try:
        st = full.lstat()
    except OSError as err:
        raise FileRejected("file not found in the head commit") from err
    if full.is_symlink() or not full.is_file():
        raise FileRejected("not a regular file")
    if not full.resolve().is_relative_to(root.resolve()):
        raise FileRejected("file path not allowed")
    if st.st_size > MAX_FIX_FILE_BYTES:
        raise FileRejected("file too large for an automatic fix")
    data = full.read_bytes()
    if b"\0" in data:
        raise FileRejected("not a text file")
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError as err:
        raise FileRejected("not a UTF-8 text file") from err


def render_numbered(source: str, redact: set[int]) -> str:
    lines = source.split("\n")
    width = len(str(len(lines)))
    return "\n".join(
        f"{n:>{width}}| {REDACTED if n in redact else text}" for n, text in enumerate(lines, 1)
    )


def build_prompt(issue: FixIssue, source: str, redact: set[int]) -> str:
    parts = [
        "## Issue",
        f"{issue.severity} {issue.category}: {issue.title}",
        f"Location: {issue.file} lines {issue.line_start}-{issue.line_end}",
    ]
    if issue.explanation:
        parts.append(f"Explanation: {issue.explanation}")
    if issue.suggestion:
        parts.append(f"Suggested direction: {issue.suggestion}")
    parts += ["", f"## File: {issue.file} (line numbers are not part of the file)"]
    parts.append(render_numbered(source, redact))
    return "\n".join(parts)


async def apply_check(root: Path, diff: str) -> str | None:
    """None if `git apply --check` accepts the diff in the checkout, else a short reason."""
    fd, patch = tempfile.mkstemp(prefix="faultline-fix-", suffix=".patch")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(diff)
        res = await run_command(
            ["git", "apply", "--check", patch],
            cwd=str(root),
            env=safe_env({"GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull}),
            timeout_sec=APPLY_TIMEOUT_SEC,
        )
    except CommandTimeout:
        return "git apply --check timed out"
    finally:
        with contextlib.suppress(FileNotFoundError):
            os.unlink(patch)
    if res.returncode != 0:
        detail = res.stderr.decode("utf-8", "replace").strip().splitlines()
        return f"patch does not apply: {detail[0][:200] if detail else 'unknown error'}"
    return None


async def file_mode(root: Path, path: str) -> str:
    """ "100755" for an executable tracked file, else "100644"."""
    try:
        res = await run_command(
            ["git", "ls-files", "--stage", "--", path],
            cwd=str(root),
            env=safe_env({"GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull}),
            timeout_sec=APPLY_TIMEOUT_SEC,
        )
    except CommandTimeout:
        return "100644"
    return "100755" if res.returncode == 0 and res.stdout.startswith(b"100755") else "100644"


def _result(issue: FixIssue, status: str, **fields: str | None) -> FixResult:
    FIXES_GENERATED.labels(result=status).inc()
    return FixResult(issue_id=issue.id, status=status, **fields)  # type: ignore[arg-type]


async def fix_one(
    issue: FixIssue, root: Path, llm: LlmClient, redact: set[int], tokens: LlmTokens
) -> FixResult:
    try:
        source = read_source(root, issue.file)
    except FileRejected as err:
        return _result(issue, "skipped", error=str(err))
    if issue.line_end < issue.line_start or issue.line_start > source.count("\n") + 1:
        return _result(issue, "skipped", error="issue lines are outside the file")

    try:
        out = await llm.generate_json(
            system=load_prompt("fix"),
            prompt=build_prompt(issue, source, redact),
            schema=FixOut,
        )
    except LlmError as err:
        return _result(issue, "failed", error=str(err))
    tokens.input += out.input_tokens
    tokens.output += out.output_tokens

    try:
        proposal = FixOut.model_validate_json(out.text)
    except ValidationError:
        return _result(issue, "invalid", error="model response did not match the schema")
    explanation = proposal.explanation.strip() or None
    if not proposal.diff.strip():
        return _result(issue, "skipped", explanation=explanation, error="no safe fix proposed")
    try:
        diff = validate_diff(proposal.diff, issue.file)
    except InvalidDiff as err:
        return _result(issue, "invalid", explanation=explanation, error=str(err))
    if REDACTED in diff:
        return _result(issue, "invalid", error="diff touches a redacted (secret) line")
    problem = await apply_check(root, diff)
    if problem:
        return _result(issue, "invalid", explanation=explanation, error=problem)
    return _result(
        issue, "ok", diff=diff, explanation=explanation, mode=await file_mode(root, issue.file)
    )


async def generate_fixes(req: FixRequest, llm: LlmClient | None, scan: SecretScan) -> FixResponse:
    t0 = time.perf_counter()
    tokens = LlmTokens()
    if llm is None:
        results = [_result(i, "skipped", error="LLM not configured") for i in req.issues]
        return FixResponse(fixes=results, duration_ms=round((time.perf_counter() - t0) * 1000))

    token = req.token.get_secret_value()
    status = "success"
    try:
        async with checkout_commit(req.repo_full_name, token, req.head_sha) as root:
            files = sorted({i.file for i in req.issues if is_safe_relative_path(i.file)})
            try:
                flagged = await scan(root, files)
            except Exception as err:  # noqa: BLE001 - fail closed: never send unscanned code
                log.warning("secret scan failed; no code sent to the LLM", error=str(err)[:200])
                status = "failed"
                results = [_result(i, "skipped", error="secret scan failed") for i in req.issues]
            else:
                results = [
                    await fix_one(i, root, llm, flagged.get(i.file, set()), tokens)
                    for i in req.issues
                ]
    finally:
        elapsed = time.perf_counter() - t0
        STAGE_DURATION.labels(stage="fix").observe(elapsed)
        STAGE_TOTAL.labels(stage="fix", status=status).inc()
    log.info("fixes generated", results=[r.status for r in results], tokens=tokens.model_dump())
    return FixResponse(fixes=results, llm_tokens=tokens, duration_ms=round(elapsed * 1000))
