"""Gitleaks: hardcoded secrets in changed files. Every hit is critical."""

import json
import shutil
import tempfile
from pathlib import Path
from typing import Any

from app.findings import make_finding, relative_path
from app.git_ops import ChangedFile
from app.models import Finding
from app.subprocess_utils import run_command, safe_env
from app.tools import ToolError

NAME = "gitleaks"
CONFIG = Path(__file__).with_name("gitleaks.toml")
EXPLANATION = (
    "A credential matching gitleaks rule `{rule}` is added in this pull request. Anyone with "
    "read access to the repository or its history can use it."
)
SUGGESTION = (
    "Revoke and rotate the credential now, remove it from the code and load it from an "
    "environment variable or a secret manager instead."
)


def normalize(report: list[dict[str, Any]], root: str) -> list[Finding]:
    """Map gitleaks JSON to findings. `Match`/`Secret` are never read, so secrets never leak."""
    findings: list[Finding] = []
    for leak in report or []:
        file = relative_path(str(leak.get("File", "")), root)
        line = leak.get("StartLine")
        if not file or not isinstance(line, int):
            continue
        rule = str(leak.get("RuleID") or "secret")
        description = str(leak.get("Description") or rule)
        findings.append(
            make_finding(
                source="gitleaks",
                rule_id=rule,
                file=file,
                line_start=line,
                line_end=leak.get("EndLine") if isinstance(leak.get("EndLine"), int) else line,
                severity="critical",
                category="secret",
                title=f"Hardcoded secret: {description}",
                explanation=EXPLANATION.format(rule=rule),
                suggestion=SUGGESTION,
                confidence=0.9,
            )
        )
    return findings


async def run(root: Path, files: list[ChangedFile], timeout_sec: float) -> list[Finding]:
    """Copy only the changed files into a staging dir and scan it (changed files only)."""
    if not files:
        return []
    staging = Path(tempfile.mkdtemp(prefix="faultline-gitleaks-"))
    try:
        scan_root = staging / "src"
        for f in files:
            dest = scan_root / f.path
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(root / f.path, dest, follow_symlinks=False)
        report_path = staging / "report.json"
        res = await run_command(
            [
                "gitleaks",
                "dir",
                str(scan_root),
                "--config",
                str(CONFIG),
                "--report-format",
                "json",
                "--report-path",
                str(report_path),
                "--redact",
                "--no-banner",
                "--exit-code",
                "0",
                "--log-level",
                "error",
                "--max-target-megabytes",
                "1",
            ],
            env=safe_env(home=str(staging)),
            timeout_sec=timeout_sec,
        )
        if res.returncode != 0 or not report_path.exists():
            raise ToolError(f"gitleaks exited with code {res.returncode}")
        try:
            report = json.loads(report_path.read_text("utf-8") or "[]")
        except json.JSONDecodeError as err:
            raise ToolError("gitleaks report is not valid JSON") from err
        return normalize(report, str(scan_root))
    finally:
        shutil.rmtree(staging, ignore_errors=True)
