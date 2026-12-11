"""PR analysis pipeline: checkout -> diff -> static tools (parallel) -> changed-line findings."""

import asyncio
import time
from collections.abc import Awaitable, Callable
from pathlib import Path

import structlog

from app.config import Settings
from app.findings import dedupe, on_changed_lines
from app.git_ops import ChangedFile, changed_files, checkout, select_analyzable
from app.metrics import STAGE_DURATION, STAGE_TOTAL
from app.models import AnalyzeRequest, AnalyzeResponse, Finding, ToolRun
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


async def analyze(
    req: AnalyzeRequest, settings: Settings, tools: dict[str, ToolFn] | None = None
) -> AnalyzeResponse:
    tools = tools if tools is not None else build_tools(settings)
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

        results = await asyncio.gather(
            *(run_tool(name, fn, repo, targets) for name, fn in tools.items())
        )

    findings = dedupe(on_changed_lines((f for _, fs in results for f in fs), targets))
    return AnalyzeResponse(
        findings=findings,
        files_changed=len(files),
        duration_ms=round((time.perf_counter() - t0) * 1000),
        tools=[run for run, _ in results],
    )
