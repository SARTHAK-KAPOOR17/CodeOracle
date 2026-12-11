"""LLM review: prompt from PR + diff hunks + static findings; validated, filtered findings out."""

import asyncio
import json
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from string import Template
from typing import Literal

import structlog
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.findings import SEVERITY_RANK, make_finding
from app.git_ops import ChangedFile
from app.llm.client import LlmClient, LlmError
from app.models import Finding

log = structlog.get_logger()

PROMPTS = Path(__file__).with_name("prompts")
MIN_CONFIDENCE = 0.6
MAX_LINE_CHARS = 400
MAX_PR_BODY_CHARS = 4000
MAX_STATIC_IN_PROMPT = 50
CONCURRENCY = 3
REDACTED = "[redacted: possible secret]"


def load_prompt(name: str) -> str:
    return (PROMPTS / f"{name}.md").read_text("utf-8")


def estimate_tokens(text: str) -> int:
    """Cheap, offline estimate (~4 chars per token); used only for budgeting."""
    return len(text) // 4 + 1


# ---------- schemas ----------

LlmCategory = Literal["bug", "security", "performance", "error-handling", "logic"]
LlmSeverity = Literal["critical", "high", "medium", "low"]


class LlmFindingOut(BaseModel):
    """Schema sent to Gemini (no numeric constraints: not all are supported in JSON mode)."""

    file: str
    line_start: int
    line_end: int
    severity: LlmSeverity
    category: LlmCategory
    title: str
    explanation: str
    suggestion: str
    confidence: float


class LlmReviewOut(BaseModel):
    findings: list[LlmFindingOut]


class LlmFinding(BaseModel):
    """Strict validation of one item from the model's output."""

    model_config = ConfigDict(extra="ignore")

    file: str = Field(min_length=1, max_length=1024)
    line_start: int = Field(ge=1)
    line_end: int = Field(ge=1)
    severity: LlmSeverity
    category: LlmCategory
    title: str = Field(min_length=3, max_length=300)
    explanation: str = Field(default="", max_length=4000)
    suggestion: str = Field(default="", max_length=4000)
    confidence: float = Field(ge=0.0, le=1.0)


# ---------- prompt building ----------


def render_file(f: ChangedFile, redact: set[int]) -> str:
    """Hunks with head line numbers. Lines flagged as secrets are redacted before leaving us."""
    out = [f"### {f.path}"]
    for hunk in f.hunks:
        out.append(hunk.header)
        for line in hunk.lines:
            text = (
                line.text if len(line.text) <= MAX_LINE_CHARS else line.text[:MAX_LINE_CHARS] + "…"
            )
            if line.new_no is not None and line.new_no in redact:
                text = REDACTED
            number = f"{line.new_no:>5}" if line.new_no is not None else " " * 5
            out.append(f"{number} {line.kind} {text}")
    return "\n".join(out)


def secret_lines(static: list[Finding]) -> dict[str, set[int]]:
    lines: dict[str, set[int]] = {}
    for f in static:
        if f.category == "secret":
            lines.setdefault(f.file, set()).update(range(f.line_start, f.line_end + 1))
    return lines


def format_static(static: list[Finding]) -> str:
    if not static:
        return "None."
    ordered = sorted(static, key=lambda f: (SEVERITY_RANK[f.severity], f.file, f.line_start))
    rows = [
        f"- {f.file}:{f.line_start} [{f.severity}/{f.source}] {f.title}"
        for f in ordered[:MAX_STATIC_IN_PROMPT]
    ]
    if len(static) > MAX_STATIC_IN_PROMPT:
        rows.append(f"- … and {len(static) - MAX_STATIC_IN_PROMPT} more")
    return "\n".join(rows)


@dataclass
class Batch:
    files: list[ChangedFile] = field(default_factory=list)
    rendered: list[str] = field(default_factory=list)
    tokens: int = 0


def plan_batches(
    files: list[ChangedFile],
    static: list[Finding],
    *,
    max_total_tokens: int,
    batch_tokens: int,
) -> tuple[list[Batch], list[str]]:
    """Split the diff per file into batches of <= batch_tokens, <= max_total_tokens overall.

    Files with static findings and bigger changes go first so the budget is spent where risk
    is highest. Returns (batches, skipped file paths).
    """
    redact = secret_lines(static)
    flagged = {f.file for f in static}
    ordered = sorted(files, key=lambda f: (f.path not in flagged, -f.lines_added, f.path))

    batches: list[Batch] = []
    skipped: list[str] = []
    total = 0
    current = Batch()
    for f in ordered:
        text = render_file(f, redact.get(f.path, set()))
        tokens = estimate_tokens(text)
        if tokens > batch_tokens:  # one huge file: keep its first part only
            text = text[: batch_tokens * 4] + "\n… (truncated)"
            tokens = batch_tokens
        if total + tokens > max_total_tokens:
            skipped.append(f.path)
            continue
        if current.files and current.tokens + tokens > batch_tokens:
            batches.append(current)
            current = Batch()
        current.files.append(f)
        current.rendered.append(text)
        current.tokens += tokens
        total += tokens
    if current.files:
        batches.append(current)
    return batches, skipped


# Given the file paths of a batch, returns rendered related code for the prompt (Day 6 RAG).
RelatedFn = Callable[[list[str]], str]


def build_prompt(
    batch: Batch,
    static: list[Finding],
    pr_title: str | None,
    pr_body: str | None,
    related: RelatedFn | None = None,
) -> str:
    paths = {f.path for f in batch.files}
    body = (pr_body or "").strip()[:MAX_PR_BODY_CHARS] or "(none)"
    return Template(load_prompt("review")).safe_substitute(
        pr_title=(pr_title or "(none)").strip()[:300],
        pr_body=body,
        static_findings=format_static([f for f in static if f.file in paths]),
        diff="\n\n".join(batch.rendered),
        related_code=related([f.path for f in batch.files]) if related else "(none)",
    )


# ---------- output validation ----------


def parse_findings(text: str, files: list[ChangedFile]) -> tuple[list[Finding], int]:
    """Validate model output. Returns (findings, dropped count). Malformed JSON -> LlmError."""
    try:
        raw = LlmReviewOut.model_validate_json(text) if text else None
    except ValidationError:
        raw = None
    items: list[object]
    if raw is not None:
        items = [i.model_dump() for i in raw.findings]
    else:
        # The whole document did not match: salvage valid items one by one if it is JSON at all.
        try:
            doc = json.loads(text)
        except (json.JSONDecodeError, TypeError) as err:
            raise LlmError("LLM returned malformed JSON") from err
        found = doc.get("findings") if isinstance(doc, dict) else None
        if not isinstance(found, list):
            raise LlmError("LLM response has no findings list")
        items = found

    by_path = {f.path: f for f in files}
    findings: list[Finding] = []
    dropped = 0
    for item in items:
        try:
            item_ok = LlmFinding.model_validate(item)
        except ValidationError:
            dropped += 1
            continue
        changed = by_path.get(item_ok.file)
        start, end = sorted((item_ok.line_start, item_ok.line_end))
        if (
            item_ok.confidence < MIN_CONFIDENCE
            or changed is None
            or not changed.touches(start, end)
        ):
            dropped += 1
            continue
        findings.append(
            make_finding(
                source="llm",
                rule_id=None,
                file=item_ok.file,
                line_start=start,
                line_end=end,
                severity=item_ok.severity,
                category=item_ok.category,
                title=item_ok.title,
                explanation=item_ok.explanation,
                suggestion=item_ok.suggestion or None,
                confidence=item_ok.confidence,
            )
        )
    return findings, dropped


def drop_static_duplicates(llm: list[Finding], static: list[Finding]) -> list[Finding]:
    """Drop LLM findings that repeat a static one: same fingerprint, or same file + category
    on overlapping lines."""
    fingerprints = {f.fingerprint for f in static}
    kept = []
    for f in llm:
        dup = f.fingerprint in fingerprints or any(
            s.file == f.file
            and s.category == f.category
            and f.line_start <= s.line_end
            and f.line_end >= s.line_start
            for s in static
        )
        if not dup:
            kept.append(f)
    return kept


@dataclass
class ReviewResult:
    findings: list[Finding]
    input_tokens: int = 0
    output_tokens: int = 0
    batches: int = 0
    failed_batches: int = 0
    dropped: int = 0
    skipped_files: list[str] = field(default_factory=list)


async def review(
    client: LlmClient,
    files: list[ChangedFile],
    static: list[Finding],
    *,
    pr_title: str | None,
    pr_body: str | None,
    max_total_tokens: int,
    batch_tokens: int,
    related: RelatedFn | None = None,
) -> ReviewResult:
    """Review the diff in batches. A failed batch is counted in the result, never raised."""
    batches, skipped = plan_batches(
        files, static, max_total_tokens=max_total_tokens, batch_tokens=batch_tokens
    )
    result = ReviewResult(findings=[], batches=len(batches), skipped_files=skipped)
    if not batches:
        return result

    system = load_prompt("system")
    semaphore = asyncio.Semaphore(CONCURRENCY)

    async def run(batch: Batch) -> None:
        async with semaphore:
            prompt = build_prompt(batch, static, pr_title, pr_body, related)
            try:
                out = await client.generate_json(system=system, prompt=prompt, schema=LlmReviewOut)
            except LlmError as err:
                log.warning("llm batch failed", error=str(err), files=len(batch.files))
                result.failed_batches += 1
                return
            result.input_tokens += out.input_tokens
            result.output_tokens += out.output_tokens
            try:
                found, dropped = parse_findings(out.text, batch.files)
            except LlmError as err:
                log.warning("llm output rejected", error=str(err))
                result.failed_batches += 1
                return
            result.findings.extend(found)
            result.dropped += dropped

    await asyncio.gather(*(run(b) for b in batches))
    result.findings = drop_static_duplicates(result.findings, static)
    return result
