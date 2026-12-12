"""Semgrep (Faultline's bundled ruleset by default, see rules/faultline.yml) on changed files."""

import json
import tempfile
from pathlib import Path
from typing import Any

from app.findings import make_finding, relative_path
from app.git_ops import ChangedFile
from app.models import Finding
from app.subprocess_utils import run_command, safe_env
from app.tools import ToolError

NAME = "semgrep"
SEVERITY = {"ERROR": "high", "WARNING": "medium", "INFO": "low"}
CONFIDENCE = {"HIGH": 0.9, "MEDIUM": 0.7, "LOW": 0.5}


def _is_secret_rule(check_id: str, metadata: dict[str, Any]) -> bool:
    return ".secrets." in f".{check_id}." or metadata.get("category") == "secret"


def _title(check_id: str) -> str:
    words = check_id.rsplit(".", 1)[-1].replace("_", "-").split("-")
    text = " ".join(w for w in words if w)
    return text[:1].upper() + text[1:] if text else "Semgrep finding"


def normalize(report: dict[str, Any], root: str) -> list[Finding]:
    """Map semgrep JSON to findings. `extra.lines` (source code) is never copied."""
    findings: list[Finding] = []
    for r in (report or {}).get("results") or []:
        file = relative_path(str(r.get("path", "")), root)
        start = (r.get("start") or {}).get("line")
        if not file or not isinstance(start, int):
            continue
        check_id = str(r.get("check_id") or "semgrep")
        extra = r.get("extra") or {}
        metadata = extra.get("metadata") or {}
        if _is_secret_rule(check_id, metadata):
            severity, category = "critical", "secret"
        else:
            severity = SEVERITY.get(str(extra.get("severity", "")).upper(), "medium")
            category = "security" if metadata.get("category") == "security" else "bug"
        confidence = CONFIDENCE.get(str(metadata.get("confidence", "")).upper(), 0.8)
        fix = extra.get("fix")
        findings.append(
            make_finding(
                source="semgrep",
                rule_id=check_id,
                file=file,
                line_start=start,
                line_end=(r.get("end") or {}).get("line"),
                severity=severity,
                category=category,
                title=_title(check_id),
                explanation=str(extra.get("message") or ""),
                suggestion=f"Suggested replacement: {fix}" if isinstance(fix, str) else None,
                confidence=confidence,
            )
        )
    return findings


async def run(
    root: Path, files: list[ChangedFile], timeout_sec: float, configs: list[str]
) -> list[Finding]:
    if not files or not configs:
        return []
    config_args = [arg for c in configs for arg in ("--config", c)]
    with tempfile.TemporaryDirectory(prefix="faultline-semgrep-") as home:
        res = await run_command(
            [
                "semgrep",
                "scan",
                *config_args,
                "--json",
                "--metrics=off",
                "--disable-version-check",
                "--quiet",
                "--no-git-ignore",
                "--timeout",
                str(max(5, int(timeout_sec // 3))),
                "--max-target-bytes",
                "1000000",
                "--",
                *(f.path for f in files),
            ],
            cwd=str(root),
            env=safe_env({"SEMGREP_SEND_METRICS": "off"}, home=home),
            timeout_sec=timeout_sec,
        )
    try:
        report = json.loads(res.stdout or b"{}")
    except json.JSONDecodeError as err:
        raise ToolError(f"semgrep exited with code {res.returncode} without JSON output") from err
    if res.returncode > 1 and not report.get("results"):
        raise ToolError(f"semgrep exited with code {res.returncode}")
    return normalize(report, str(root))
