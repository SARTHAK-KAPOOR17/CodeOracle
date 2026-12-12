"""Request/response models for the analyzer API (ARCHITECTURE.md section 7)."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, SecretStr, StringConstraints

Sha = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{40}$")]
ObjectIdStr = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{24}$")]
RepoFullName = Annotated[
    str, StringConstraints(pattern=r"^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$", max_length=140)
]

# GitHub installation tokens. They are no longer 40 characters: current ones are ~380, and
# GitHub reserves the right to make them longer, so allow generous headroom.
GitHubToken = Annotated[SecretStr, Field(min_length=1, max_length=4096)]

Severity = Literal["critical", "high", "medium", "low"]
Category = Literal["bug", "security", "performance", "error-handling", "logic", "secret", "lint"]
Source = Literal["gitleaks", "eslint", "semgrep", "llm"]


class Finding(BaseModel):
    """One normalized issue from any source. Line numbers refer to the head commit."""

    model_config = ConfigDict(extra="forbid")

    source: Source
    rule_id: str | None = Field(default=None, max_length=200)
    file: str = Field(min_length=1, max_length=1024)
    line_start: int = Field(ge=1)
    line_end: int = Field(ge=1)
    severity: Severity
    category: Category
    title: str = Field(min_length=1, max_length=300)
    explanation: str = Field(default="", max_length=4000)
    suggestion: str | None = Field(default=None, max_length=4000)
    confidence: float = Field(ge=0.0, le=1.0)
    fingerprint: str = Field(pattern=r"^[0-9a-f]{40}$")


class AnalyzeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    repo_full_name: RepoFullName
    token: GitHubToken
    base_sha: Sha
    head_sha: Sha
    pr_title: str | None = Field(default=None, max_length=1024)
    pr_body: str | None = Field(default=None, max_length=65_536)
    # Faultline repo id: enables related-code retrieval from the index (Day 6). Optional.
    repo_id: ObjectIdStr | None = None


class LlmTokens(BaseModel):
    input: int = 0
    output: int = 0


class ToolRun(BaseModel):
    """Outcome of one tool or the LLM review. A failed one does not fail the whole analysis."""

    name: Literal["gitleaks", "eslint", "semgrep", "rag", "llm", "risk"]
    status: Literal["ok", "failed", "timeout", "skipped"]
    duration_ms: int
    findings: int = 0
    error: str | None = None


class IndexRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    repo_id: ObjectIdStr
    repo_full_name: RepoFullName
    token: GitHubToken
    sha: Sha


class IndexResponse(BaseModel):
    status: Literal["indexed", "skipped"]
    chunks: int = 0
    files: int = 0
    skipped_files: int = 0
    truncated: bool = False  # hit INDEX_MAX_FILES / INDEX_MAX_CHUNKS
    duration_ms: int
    reason: str | None = None


RiskFactorName = Literal["hotspot", "churn", "test_gap", "static_severity", "size"]


class RiskFactor(BaseModel):
    name: RiskFactorName
    weight: int  # maximum points this factor can add
    signal: float = Field(ge=0, le=1)  # normalized 0-1
    points: float = Field(ge=0)  # weight * signal, rounded to 0.1


class Risk(BaseModel):
    score: int = Field(ge=0, le=100)  # round(sum of weight * signal)
    level: Literal["low", "medium", "high"]  # < 40, 40-69, >= 70
    factors: list[RiskFactor]
    reasons: list[str] = Field(max_length=3)  # the biggest contributors, human-readable
    # "unavailable": git history could not be read, so hotspot and churn count as 0.
    history: Literal["ok", "unavailable", "not_needed"]


class AnalyzeResponse(BaseModel):
    findings: list[Finding]
    risk: Risk | None = None
    files_changed: int
    llm_tokens: LlmTokens = LlmTokens()
    duration_ms: int
    tools: list[ToolRun] = []


# ---------- auto-fix (Day 8) ----------

FixSeverity = Literal["critical", "high"]
# Leaked secrets are not auto-fixed: the real fix is rotating the key, not editing code.
FixCategory = Literal["bug", "security", "performance", "error-handling", "logic", "lint"]


class FixIssue(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: ObjectIdStr
    file: str = Field(min_length=1, max_length=1024, pattern=r"^[^\x00-\x1f\\]+$")
    line_start: int = Field(ge=1)
    line_end: int = Field(ge=1)
    severity: FixSeverity
    category: FixCategory
    title: str = Field(min_length=1, max_length=300)
    explanation: str = Field(default="", max_length=4000)
    suggestion: str | None = Field(default=None, max_length=4000)


class FixRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    repo_full_name: RepoFullName
    token: GitHubToken
    head_sha: Sha
    issues: list[FixIssue] = Field(min_length=1, max_length=3)


class FixResult(BaseModel):
    issue_id: ObjectIdStr
    # ok: validated diff that applies cleanly · invalid: the model's diff was rejected
    # skipped: not attempted (file unsafe or too large, LLM off) · failed: the LLM call failed
    status: Literal["ok", "invalid", "skipped", "failed"]
    diff: str | None = None
    explanation: str | None = None
    error: str | None = None
    mode: Literal["100644", "100755"] = "100644"  # git file mode, kept in the fix commit


class FixResponse(BaseModel):
    fixes: list[FixResult]
    llm_tokens: LlmTokens = LlmTokens()
    duration_ms: int
