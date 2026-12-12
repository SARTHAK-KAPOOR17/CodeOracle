"""PR analysis: checkout -> diff -> static tools + git history (parallel) -> related code ->
LLM review -> risk score."""

import asyncio
import time
from collections.abc import Awaitable, Callable
from pathlib import Path

import structlog

from app.config import Settings
from app.findings import dedupe, on_changed_lines
from app.git_ops import ChangedFile, GitError, changed_files, checkout, select_analyzable
from app.llm.client import GeminiClient, LlmClient
from app.llm.review import RelatedFn, review
from app.metrics import RAG_CONTEXT_ITEMS, RISK_SCORE, STAGE_DURATION, STAGE_TOTAL
from app.models import AnalyzeRequest, AnalyzeResponse, Finding, LlmTokens, ToolRun
from app.rag.chunker import Chunk
from app.rag.context import (
    RelatedCode,
    build_context,
    changed_functions,
    render_related,
    trim_to_budget,
)
from app.rag.embed import Embedder, EmbeddingError
from app.rag.services import build_rag
from app.rag.store import ChunkStore
from app.risk.history import MAX_HISTORY_FILES, FileHistory, collect_history
from app.risk.score import ChangedPath, compute_risk, history_paths
from app.subprocess_utils import CommandTimeout
from app.tools import ToolError, eslint, gitleaks, semgrep

log = structlog.get_logger()

ToolFn = Callable[[Path, list[ChangedFile]], Awaitable[list[Finding]]]


def _record(stage: str, status: str, started: float) -> int:
    elapsed = time.perf_counter() - started
    STAGE_DURATION.labels(stage=stage).observe(elapsed)
    STAGE_TOTAL.labels(stage=stage, status=status).inc()
    duration_ms = round(elapsed * 1000)
    log.info("stage finished", stage=stage, status=status, duration_ms=duration_ms)
    return duration_ms


async def run_tool(
    name: str, fn: ToolFn, root: Path, files: list[ChangedFile]
) -> tuple[ToolRun, list[Finding]]:
    """Run one tool; failures are reported in ToolRun instead of failing the analysis."""
    started = time.perf_counter()
    try:
        findings = await fn(root, files)
    except CommandTimeout as err:
        ms = _record(name, "timeout", started)
        return ToolRun(name=name, status="timeout", duration_ms=ms, error=str(err)), []
    except (ToolError, OSError) as err:
        ms = _record(name, "failed", started)
        return ToolRun(name=name, status="failed", duration_ms=ms, error=str(err)[:300]), []
    ms = _record(name, "success", started)
    return ToolRun(name=name, status="ok", duration_ms=ms, findings=len(findings)), findings


def build_tools(settings: Settings) -> dict[str, ToolFn]:
    timeout = settings.tool_timeout_sec
    configs = settings.semgrep_config_list
    return {
        "gitleaks": lambda root, files: gitleaks.run(root, files, timeout),
        "eslint": lambda root, files: eslint.run(root, files, timeout),
        "semgrep": lambda root, files: semgrep.run(root, files, timeout, configs),
    }


def build_llm(settings: Settings) -> LlmClient | None:
    if not settings.llm_enabled:
        return None
    return GeminiClient(
        api_key=settings.gemini_api_key.get_secret_value(),  # type: ignore[union-attr]
        model=settings.llm_model or "",
        timeout_sec=settings.llm_timeout_sec,
    )


def _skipped(name: str, reason: str) -> ToolRun:
    return ToolRun(name=name, status="skipped", duration_ms=0, error=reason)  # type: ignore[arg-type]


HistoryFn = Callable[[Path, str, str, list[str]], Awaitable[dict[str, FileHistory]]]


async def run_history(
    collect: HistoryFn, repo: Path, token: str, base_sha: str, paths: list[str]
) -> tuple[str | None, dict[str, FileHistory] | None]:
    """Git history for the risk score. Returns (error, history); history is None on failure."""
    try:
        return None, await collect(repo, token, base_sha, paths)
    except (GitError, OSError, ValueError) as err:
        log.warning("git history unavailable", error=str(err)[:300])
        return f"git history unavailable: {str(err)[:200]}", None


async def run_rag(
    rag: tuple[Embedder, ChunkStore] | None,
    req: AnalyzeRequest,
    changed: list[Chunk],
    settings: Settings,
) -> tuple[ToolRun, RelatedFn | None]:
    """Retrieve related code for the changed functions. Never fails the analysis."""
    if rag is None:
        return _skipped("rag", "not configured"), None
    if req.repo_id is None:
        return _skipped("rag", "no repo_id"), None
    if not changed:
        return _skipped("rag", "no changed JS/TS functions"), None
    embedder, store = rag
    started = time.perf_counter()
    try:
        related: RelatedCode = await build_context(
            repo_id=req.repo_id,
            changed=changed,
            embedder=embedder,
            store=store,
            budget_tokens=settings.context_token_budget,
        )
    except EmbeddingError as err:
        ms = _record("rag", "failed", started)
        return ToolRun(name="rag", status="failed", duration_ms=ms, error=str(err)), None
    except Exception as err:  # Mongo/Atlas errors: review without context rather than fail
        log.warning("related code lookup failed", error_type=type(err).__name__)
        ms = _record("rag", "failed", started)
        error = f"related code lookup failed ({type(err).__name__})"
        return ToolRun(name="rag", status="failed", duration_ms=ms, error=error), None
    ms = _record("rag", "success", started)
    RAG_CONTEXT_ITEMS.observe(related.items)
    log.info("related code", functions=related.queries, items=related.items)

    def for_batch(paths: list[str]) -> str:
        items = [i for p in paths for i in related.by_file.get(p, [])]
        return render_related(trim_to_budget(items, settings.context_token_budget))

    note = None if related.items else "no related code found (repository not indexed yet?)"
    return ToolRun(name="rag", status="ok", duration_ms=ms, error=note), for_batch


async def run_llm(
    client: LlmClient | None,
    req: AnalyzeRequest,
    files: list[ChangedFile],
    static: list[Finding],
    settings: Settings,
    related: RelatedFn | None = None,
) -> tuple[ToolRun, list[Finding], LlmTokens]:
    if client is None:
        return (
            ToolRun(name="llm", status="skipped", duration_ms=0, error="not configured"),
            [],
            (LlmTokens()),
        )
    started = time.perf_counter()
    result = await review(
        client,
        files,
        static,
        pr_title=req.pr_title,
        pr_body=req.pr_body,
        max_total_tokens=settings.max_diff_tokens,
        batch_tokens=settings.llm_batch_tokens,
        related=related,
    )
    tokens = LlmTokens(input=result.input_tokens, output=result.output_tokens)
    notes = []
    if result.failed_batches:
        notes.append(f"{result.failed_batches}/{result.batches} batch(es) failed")
    if result.skipped_files:
        notes.append(f"{len(result.skipped_files)} file(s) over the token budget were not reviewed")
    failed = result.batches > 0 and result.failed_batches == result.batches
    ms = _record("llm", "failed" if failed else "success", started)
    log.info(
        "llm review",
        findings=len(result.findings),
        dropped=result.dropped,
        batches=result.batches,
        input_tokens=tokens.input,
        output_tokens=tokens.output,
    )
    run = ToolRun(
        name="llm",
        status="failed" if failed else "ok",
        duration_ms=ms,
        findings=len(result.findings),
        error="; ".join(notes) or None,
    )
    return run, result.findings, tokens


async def analyze(
    req: AnalyzeRequest,
    settings: Settings,
    tools: dict[str, ToolFn] | None = None,
    llm: LlmClient | None = None,
    rag: tuple[Embedder, ChunkStore] | None = None,
    history: HistoryFn | None = None,
) -> AnalyzeResponse:
    tools = tools if tools is not None else build_tools(settings)
    llm = llm if llm is not None else build_llm(settings)
    rag = rag if rag is not None else build_rag(settings)
    history = history if history is not None else collect_history
    token = req.token.get_secret_value()
    t0 = time.perf_counter()

    started = time.perf_counter()
    async with checkout(req.repo_full_name, token, req.base_sha, req.head_sha) as repo:
        _record("clone", "success", started)

        started = time.perf_counter()
        files = await changed_files(repo, token, req.base_sha, req.head_sha)
        targets = select_analyzable(files, repo, settings.max_changed_files)
        _record("diff", "success", started)
        log.info("diff computed", files_changed=len(files), files_analyzed=len(targets))

        changed_paths = [ChangedPath(f.path, f.lines_added, f.lines_deleted) for f in files]
        risk_started = time.perf_counter()
        (history_error, file_history), *results = await asyncio.gather(
            run_history(
                history,
                repo,
                token,
                req.base_sha,
                history_paths(changed_paths, MAX_HISTORY_FILES),
            ),
            *(run_tool(name, fn, repo, targets) for name, fn in tools.items()),
        )
        # Related code only helps the LLM review; parse the head versions while checked out.
        changed = changed_functions(targets, repo) if llm is not None and rag is not None else []

    static = dedupe(on_changed_lines((f for _, fs in results for f in fs), targets))
    if llm is None:
        rag_run, related = _skipped("rag", "LLM review not configured"), None
    else:
        rag_run, related = await run_rag(rag, req, changed, settings)
    llm_run, llm_findings, tokens = await run_llm(llm, req, targets, static, settings, related)
    findings = dedupe([*static, *llm_findings])

    # Scored on every changed file (not only the analyzable ones): a big or untested change
    # is risky whatever language it is in.
    risk = compute_risk(changed_paths, findings, file_history)
    RISK_SCORE.observe(risk.score)
    ms = _record("risk", "failed" if history_error else "success", risk_started)
    risk_run = ToolRun(
        name="risk", status="failed" if history_error else "ok", duration_ms=ms, error=history_error
    )
    log.info("risk scored", score=risk.score, level=risk.level, history=risk.history)

    return AnalyzeResponse(
        findings=findings,
        risk=risk,
        files_changed=len(files),
        llm_tokens=tokens,
        duration_ms=round((time.perf_counter() - t0) * 1000),
        tools=[*(run for run, _ in results), rag_run, llm_run, risk_run],
    )
