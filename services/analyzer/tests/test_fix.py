"""Auto-fix proposals (Day 8): strict diff validation and the /v1/fix flow, offline."""

import asyncio
import os
import shutil
from contextlib import asynccontextmanager
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.fix import generate
from app.fix.diff_check import MAX_CHANGED_LINES, InvalidDiff, validate_diff
from app.fix.generate import FixOut, generate_fixes
from app.llm.client import LlmError, LlmResult
from app.main import create_app
from app.models import FixRequest

TOKEN = "t" * 32
GH_TOKEN = "ghs_SuperSecretInstallationToken123"
ISSUE_ID = "a" * 24
needs_git = pytest.mark.skipif(shutil.which("git") is None, reason="git not installed")

SOURCE = """export function total(items) {
  let sum = 0;
  for (let i = 0; i <= items.length; i++) {
    sum += items[i].price;
  }
  return sum;
}
"""
GOOD = """--- a/src/cart.js
+++ b/src/cart.js
@@ -1,6 +1,6 @@
 export function total(items) {
   let sum = 0;
-  for (let i = 0; i <= items.length; i++) {
+  for (let i = 0; i < items.length; i++) {
     sum += items[i].price;
   }
   return sum;
"""


def issue(**over) -> dict:
    return {
        "id": ISSUE_ID,
        "file": "src/cart.js",
        "line_start": 3,
        "line_end": 3,
        "severity": "high",
        "category": "bug",
        "title": "Off-by-one reads past the array",
        "explanation": "i <= length reads items[length]",
        **over,
    }


# ---------- validate_diff ----------


def test_accepts_a_minimal_single_file_diff() -> None:
    assert validate_diff(GOOD, "src/cart.js") == GOOD


def test_accepts_fenced_crlf_and_git_headers() -> None:
    raw = "```diff\r\ndiff --git a/src/cart.js b/src/cart.js\r\nindex 1a2b3c4..5d6e7f8 100644\r\n"
    raw += GOOD.replace("\n", "\r\n") + "```"
    assert validate_diff(raw, "src/cart.js").endswith("return sum;\n")


@pytest.mark.parametrize(
    ("diff", "message"),
    [
        ("", "empty diff"),
        (GOOD.replace("a/src/cart.js", "a/src/other.js"), "must modify exactly src/cart.js"),
        (GOOD.replace("b/src/cart.js", "b/../etc/passwd"), "must modify exactly"),
        ("diff --git a/x.js b/x.js\n" + GOOD, "touches another file"),
        ("new file mode 100644\n" + GOOD, "must modify exactly"),
        (
            "diff --git a/src/cart.js b/src/cart.js\nold mode 100644\nnew mode 100755\n" + GOOD,
            "must modify exactly",
        ),
        (GOOD + "--- a/src/b.js\n+++ b/src/b.js\n@@ -1 +1 @@\n-a\n+b\n", "more than one file"),
        (GOOD + "rename from src/cart.js\n", "more than one file"),
        (GOOD.replace("@@ -1,6 +1,6 @@", "@@ -1,9 +1,6 @@"), "line counts"),
        (GOOD.replace("@@ -1,6 +1,6 @@", "@@ bogus @@"), "malformed hunk"),
        (GOOD.replace("     sum +=", "*    sum +="), "malformed hunk"),
        ("--- a/src/cart.js\n+++ b/src/cart.js\n", "changes nothing"),
    ],
)
def test_rejects_unsafe_or_malformed_diffs(diff: str, message: str) -> None:
    with pytest.raises(InvalidDiff, match=message):
        validate_diff(diff, "src/cart.js")


def test_rejects_huge_rewrites() -> None:
    n = MAX_CHANGED_LINES + 1
    body = "".join(f"+line {i}\n" for i in range(n))
    diff = f"--- a/src/cart.js\n+++ b/src/cart.js\n@@ -0,0 +1,{n} @@\n{body}"
    with pytest.raises(InvalidDiff, match="too many lines"):
        validate_diff(diff, "src/cart.js")


# ---------- generate_fixes against a real local checkout ----------


@pytest.fixture
def repo(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    root = tmp_path / "repo"
    (root / "src").mkdir(parents=True)
    (root / "src" / "cart.js").write_text(SOURCE, newline="\n")
    (root / "src" / "big.js").write_text("x\n" * 60_000)
    (root / "src" / "secret.js").write_text('const k = "AKIAIOSFODNN7EXAMPLE";\nlet a = 1;\n')

    @asynccontextmanager
    async def fake_checkout(repo_full_name, token, sha):
        assert token == GH_TOKEN
        yield root

    monkeypatch.setattr(generate, "checkout_commit", fake_checkout)
    return root


class FakeLlm:
    def __init__(self, *responses) -> None:
        self.responses = list(responses)
        self.prompts: list[str] = []

    async def generate_json(self, *, system, prompt, schema):
        assert schema is FixOut
        self.prompts.append(prompt)
        r = self.responses.pop(0)
        if isinstance(r, Exception):
            raise r
        text = r if isinstance(r, str) else FixOut(**r).model_dump_json()
        return LlmResult(text=text, input_tokens=100, output_tokens=20)


async def no_secrets(root, files):
    return {}


def run(llm, issues=None, scan=no_secrets):
    req = FixRequest(
        repo_full_name="alice/shop",
        token=GH_TOKEN,
        head_sha="c" * 40,
        issues=issues or [issue()],
    )
    return asyncio.run(generate_fixes(req, llm, scan))


@needs_git
def test_valid_diff_that_applies_is_ok(repo: Path) -> None:
    llm = FakeLlm({"diff": GOOD, "explanation": "Use < instead of <=."})
    res = run(llm)
    [fix] = res.fixes
    assert (fix.status, fix.diff, fix.explanation) == ("ok", GOOD, "Use < instead of <=.")
    assert res.llm_tokens.input == 100
    assert "3| " in llm.prompts[0] and "Off-by-one" in llm.prompts[0]
    assert (repo / "src" / "cart.js").read_text() == SOURCE  # only checked, never applied


@needs_git
def test_diff_with_wrong_context_is_invalid(repo: Path) -> None:
    stale = GOOD.replace("  let sum = 0;", "  let sum = 1;")
    [fix] = run(FakeLlm({"diff": stale, "explanation": ""})).fixes
    assert fix.status == "invalid"
    assert fix.error.startswith("patch does not apply")


@needs_git
def test_model_output_problems(repo: Path) -> None:
    llm = FakeLlm(
        "not json",
        {"diff": "", "explanation": "Not a real bug."},
        {"diff": GOOD.replace("src/cart.js", "src/other.js"), "explanation": ""},
        LlmError("LLM request failed (http_429)"),
    )
    results = [run(llm).fixes[0] for _ in range(4)]
    assert [(r.status, r.error) for r in results] == [
        ("invalid", "model response did not match the schema"),
        ("skipped", "no safe fix proposed"),
        ("invalid", "diff must modify exactly src/cart.js"),
        ("failed", "LLM request failed (http_429)"),
    ]
    assert results[1].explanation == "Not a real bug."


@needs_git
def test_unsafe_files_are_never_sent(repo: Path) -> None:
    outside = repo.parent / "outside.js"
    outside.write_text("x")
    link = repo / "src" / "link.js"
    try:
        os.symlink(outside, link)
        links = True
    except OSError:  # Windows without symlink rights
        links = False
    issues = [issue(file="src/big.js"), issue(id="b" * 24, file="src/missing.js")]
    if links:
        issues.append(issue(id="c" * 24, file="src/link.js"))
    llm = FakeLlm()
    res = run(llm, issues)
    assert [f.error for f in res.fixes][:2] == [
        "file too large for an automatic fix",
        "file not found in the head commit",
    ]
    if links:
        assert res.fixes[2].error == "not a regular file"
    assert llm.prompts == []


@needs_git
def test_secrets_are_redacted_and_scan_failure_fails_closed(repo: Path) -> None:
    async def flags_line_1(root, files):
        return {"src/secret.js": {1}}

    llm = FakeLlm({"diff": "", "explanation": "nothing"})
    run(llm, [issue(file="src/secret.js", line_start=2, line_end=2)], scan=flags_line_1)
    assert "AKIAIOSFODNN7EXAMPLE" not in llm.prompts[0]
    assert "[redacted: possible secret]" in llm.prompts[0]

    async def broken_scan(root, files):
        raise RuntimeError("gitleaks crashed")

    llm = FakeLlm()
    res = run(llm, scan=broken_scan)
    assert [(f.status, f.error) for f in res.fixes] == [("skipped", "secret scan failed")]
    assert llm.prompts == []


def test_no_llm_means_skipped_without_checkout(monkeypatch: pytest.MonkeyPatch) -> None:
    def explode(*a, **k):
        raise AssertionError("must not clone")

    monkeypatch.setattr(generate, "checkout_commit", explode)
    [fix] = run(None).fixes
    assert (fix.status, fix.error) == ("skipped", "LLM not configured")


# ---------- route ----------


def test_route_requires_token_and_rejects_secrets_without_echo() -> None:
    client = TestClient(create_app())
    body = {"repo_full_name": "alice/shop", "token": GH_TOKEN, "head_sha": "c" * 40}
    assert client.post("/v1/fix", json={**body, "issues": [issue()]}).status_code == 401
    headers = {"X-Internal-Token": TOKEN}
    res = client.post(
        "/v1/fix", json={**body, "issues": [issue(category="secret")]}, headers=headers
    )
    assert res.status_code == 422
    assert GH_TOKEN not in res.text
    too_many = [issue(id=c * 24) for c in "abcd"]
    assert (
        client.post("/v1/fix", json={**body, "issues": too_many}, headers=headers).status_code
        == 422
    )
    medium = [issue(severity="medium")]
    assert (
        client.post("/v1/fix", json={**body, "issues": medium}, headers=headers).status_code == 422
    )
