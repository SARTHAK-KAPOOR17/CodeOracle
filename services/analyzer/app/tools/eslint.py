"""ESLint with the bundled config (recommended rules) on changed JavaScript files.

The repository's own eslint.config.js is deliberately NOT used: ESLint 9 configs are
JavaScript, so loading one would execute PR-controlled code inside the analyzer
(see docs/DECISIONS.md D11).
"""

import json
import os
import tempfile
from pathlib import Path
from typing import Any

from app.findings import make_finding, relative_path
from app.git_ops import ChangedFile
from app.models import Finding
from app.subprocess_utils import run_command, safe_env
from app.tools import ToolError

NAME = "eslint"
ESLINT_HOME = os.environ.get("FAULTLINE_ESLINT_HOME", "/opt/eslint")
EXTENSIONS = (".js", ".jsx", ".mjs", ".cjs")

# Recommended rules whose violations are almost always real bugs, not style.
BUG_RULES = frozenset(
    {
        "no-undef",
        "no-unreachable",
        "no-dupe-keys",
        "no-dupe-args",
        "no-dupe-else-if",
        "no-duplicate-case",
        "no-func-assign",
        "no-import-assign",
        "no-const-assign",
        "no-cond-assign",
        "no-self-assign",
        "no-unsafe-finally",
        "no-unsafe-negation",
        "no-unsafe-optional-chaining",
        "no-constant-binary-expression",
        "use-isnan",
        "valid-typeof",
        "getter-return",
        "no-setter-return",
        "constructor-super",
        "no-this-before-super",
        "no-class-assign",
        "no-compare-neg-zero",
    }
)


def normalize(results: list[dict[str, Any]], root: str) -> list[Finding]:
    findings: list[Finding] = []
    for result in results or []:
        file = relative_path(str(result.get("filePath", "")), root)
        if not file:
            continue
        for msg in result.get("messages") or []:
            line = msg.get("line")
            if not isinstance(line, int):
                continue
            rule = msg.get("ruleId")
            text = str(msg.get("message") or "ESLint error")
            if msg.get("fatal") or rule is None:
                severity, category, title = "high", "bug", f"Syntax error: {text}"
            elif rule in BUG_RULES:
                severity, category, title = "high", "bug", text
            elif msg.get("severity") == 2:
                severity, category, title = "medium", "lint", text
            else:
                severity, category, title = "low", "lint", text
            findings.append(
                make_finding(
                    source="eslint",
                    rule_id=rule,
                    file=file,
                    line_start=line,
                    line_end=msg.get("endLine") if isinstance(msg.get("endLine"), int) else line,
                    severity=severity,
                    category=category,
                    title=title,
                    explanation=f"ESLint rule `{rule}`." if rule else "The file does not parse.",
                    confidence=1.0,
                )
            )
    return findings


async def run(root: Path, files: list[ChangedFile], timeout_sec: float) -> list[Finding]:
    targets = [f.path for f in files if f.path.endswith(EXTENSIONS)]
    if not targets:
        return []
    with tempfile.TemporaryDirectory(prefix="faultline-eslint-") as home:
        res = await run_command(
            [
                "node",
                f"{ESLINT_HOME}/node_modules/eslint/bin/eslint.js",
                "--config",
                f"{ESLINT_HOME}/eslint.config.mjs",
                "--format",
                "json",
                "--no-warn-ignored",
                "--no-error-on-unmatched-pattern",
                "--",
                *targets,
            ],
            cwd=str(root),
            env=safe_env(home=home),
            timeout_sec=timeout_sec,
        )
    if res.returncode not in (0, 1):
        raise ToolError(f"eslint exited with code {res.returncode}")
    try:
        results = json.loads(res.stdout or b"[]")
    except json.JSONDecodeError as err:
        raise ToolError("eslint output is not valid JSON") from err
    return normalize(results, str(root))
