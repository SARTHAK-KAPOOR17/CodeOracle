import asyncio
import sys
from contextlib import asynccontextmanager
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import pipeline
from app.findings import make_finding
from app.git_ops import ChangedFile, GitError, auth_env, redact
from app.main import create_app
from app.risk.history import FileHistory
from app.subprocess_utils import CommandTimeout, run_command
from app.tools import ToolError

TOKEN = "t" * 32
GH_TOKEN = "ghs_SuperSecretInstallationToken123"
BODY = {
    "repo_full_name": "alice/api",
    "token": GH_TOKEN,
    "base_sha": "b" * 40,
    "head_sha": "a" * 40,
    "pr_title": "Add payments",
}
HEADERS = {"X-Internal-Token": TOKEN}


@pytest.fixture
def fake_repo(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    (tmp_path / "src").mkdir()
    (tmp_path / "src" / "user.js").write_text("x\n" * 20)

    @asynccontextmanager
    async def fake_checkout(repo, token, base, head):
        assert token == GH_TOKEN
        yield tmp_path

    async def fake_changed(repo, token, base, head):
        return [ChangedFile("src/user.js", [(4, 5)])]

    monkeypatch.setattr(pipeline, "checkout", fake_checkout)
    monkeypatch.setattr(pipeline, "changed_files", fake_changed)

    async def fake_history(repo, token, base, paths):
        return {p: FileHistory(bugfix_commits=4, churn=100) for p in paths}

    monkeypatch.setattr(pipeline, "collect_history", fake_history)
    return tmp_path


def _finding(line: int, severity: str = "high"):
    return make_finding(
        source="eslint",
        rule_id="no-undef",
        file="src/user.js",
        line_start=line,
        line_end=line,
        severity=severity,
        category="bug",
        title=f"issue {line}",
        confidence=1.0,
    )


def _use_tools(monkeypatch: pytest.MonkeyPatch, tools: dict) -> None:
    monkeypatch.setattr(pipeline, "build_tools", lambda settings: tools)


def test_requires_internal_token() -> None:
    client = TestClient(create_app())
    assert client.post("/v1/analyze", json=BODY).status_code == 401


def test_validation_errors_never_echo_the_token() -> None:
    client = TestClient(create_app())
    res = client.post("/v1/analyze", json={**BODY, "head_sha": "not-a-sha"}, headers=HEADERS)
    assert res.status_code == 422
    assert GH_TOKEN not in res.text
    assert "not-a-sha" not in res.text
    res = client.post("/v1/analyze", json={**BODY, "repo_full_name": "../x"}, headers=HEADERS)
    assert res.status_code == 422


def test_analyze_returns_changed_line_findings_and_tool_status(
    monkeypatch: pytest.MonkeyPatch, fake_repo: Path
) -> None:
    async def eslint_ok(root, files):
        assert [f.path for f in files] == ["src/user.js"]
        return [_finding(4), _finding(9)]  # line 9 is not in the diff

    async def gitleaks_fail(root, files):
        raise ToolError("gitleaks exited with code 2")

    async def semgrep_timeout(root, files):
        raise CommandTimeout("semgrep", 60)

    _use_tools(
        monkeypatch,
        {"eslint": eslint_ok, "gitleaks": gitleaks_fail, "semgrep": semgrep_timeout},
    )
    client = TestClient(create_app())
    res = client.post("/v1/analyze", json=BODY, headers=HEADERS)
    assert res.status_code == 200
    data = res.json()
    assert [f["line_start"] for f in data["findings"]] == [4]
    # hotspot 4/10*30 = 12, churn 100/500*20 = 4, no test changed = 20, one high = 4, size 0
    risk = data["risk"]
    assert risk["score"] == 40
    assert risk["level"] == "medium"
    assert {f["name"]: f["points"] for f in risk["factors"]} == {
        "hotspot": 12.0,
        "churn": 4.0,
        "test_gap": 20.0,
        "static_severity": 4.0,
        "size": 0.0,
    }
    assert risk["reasons"][0] == "1 source file changed with no test changes"
    assert "`src/user.js` had 4 bug-fix commits in the last year" in risk["reasons"]
    assert risk["history"] == "ok"
    assert data["files_changed"] == 1
    status = {t["name"]: t["status"] for t in data["tools"]}
    assert status == {
        "eslint": "ok",
        "gitleaks": "failed",
        "semgrep": "timeout",
        "rag": "skipped",
        "llm": "skipped",
        "risk": "ok",
    }
    assert GH_TOKEN not in res.text


def test_checkout_failure_is_502_without_token(monkeypatch: pytest.MonkeyPatch) -> None:
    @asynccontextmanager
    async def broken_checkout(repo, token, base, head):
        raise GitError(redact(f"git fetch failed: bad credentials {token}", token))
        yield  # pragma: no cover

    monkeypatch.setattr(pipeline, "checkout", broken_checkout)
    client = TestClient(create_app())
    res = client.post("/v1/analyze", json=BODY, headers=HEADERS)
    assert res.status_code == 502
    assert GH_TOKEN not in res.text


def test_git_auth_env_keeps_token_out_of_argv_and_config() -> None:
    env = auth_env(GH_TOKEN)
    assert env["GIT_TERMINAL_PROMPT"] == "0"
    assert env["GIT_CONFIG_KEY_0"] == "http.https://github.com/.extraheader"
    assert GH_TOKEN not in env["GIT_CONFIG_VALUE_0"]  # base64 inside the header only
    assert "INTERNAL_TOKEN" not in env
    assert redact(f"x {GH_TOKEN} y", GH_TOKEN) == "x *** y"
    assert GH_TOKEN not in redact(env["GIT_CONFIG_VALUE_0"], GH_TOKEN)


def test_run_command_kills_on_timeout() -> None:
    argv = [sys.executable, "-c", "import time; time.sleep(10)"]
    with pytest.raises(CommandTimeout):
        asyncio.run(run_command(argv, timeout_sec=0.5))


def test_run_command_does_not_leak_secrets_into_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("INTERNAL_TOKEN", "should-not-leak-0123456789abcdef")
    argv = [sys.executable, "-c", "import os; print(os.environ.get('INTERNAL_TOKEN', 'absent'))"]
    res = asyncio.run(run_command(argv))
    assert res.stdout.decode().strip() == "absent"


def test_llm_findings_are_merged_and_tokens_reported(
    monkeypatch: pytest.MonkeyPatch, fake_repo: Path
) -> None:
    from app.llm.client import LlmResult

    class FakeLlm:
        async def generate_json(self, *, system, prompt, schema):
            body = {
                "findings": [
                    {
                        "file": "src/user.js",
                        "line_start": 5,
                        "line_end": 5,
                        "severity": "high",
                        "category": "logic",
                        "title": "Wrong comparison",
                        "explanation": "x",
                        "suggestion": "y",
                        "confidence": 0.9,
                    }
                ]
            }
            import json as _json

            return LlmResult(_json.dumps(body), input_tokens=321, output_tokens=12)

    async def eslint_ok(root, files):
        return [_finding(4)]

    _use_tools(monkeypatch, {"eslint": eslint_ok})
    monkeypatch.setattr(pipeline, "build_llm", lambda settings: FakeLlm())
    client = TestClient(create_app())
    data = client.post("/v1/analyze", json=BODY, headers=HEADERS).json()
    assert sorted((f["source"], f["line_start"]) for f in data["findings"]) == [
        ("eslint", 4),
        ("llm", 5),
    ]
    assert data["llm_tokens"] == {"input": 321, "output": 12}
    assert {t["name"]: t["status"] for t in data["tools"]}["llm"] == "ok"
