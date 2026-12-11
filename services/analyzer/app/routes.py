from typing import Annotated

import structlog
from fastapi import APIRouter, Depends, HTTPException, status

from app.config import Settings, get_settings
from app.git_ops import GitError
from app.models import AnalyzeRequest, AnalyzeResponse
from app.pipeline import analyze
from app.security import require_internal_token

log = structlog.get_logger()

# Every /v1 route requires X-Internal-Token.
v1 = APIRouter(prefix="/v1", dependencies=[Depends(require_internal_token)])


@v1.post("/analyze", response_model=AnalyzeResponse)
async def analyze_pr(
    req: AnalyzeRequest, settings: Annotated[Settings, Depends(get_settings)]
) -> AnalyzeResponse:
    structlog.contextvars.bind_contextvars(repo=req.repo_full_name, head_sha=req.head_sha[:12])
    try:
        result = await analyze(req, settings)
    except GitError as err:
        log.warning("checkout failed", error=str(err))
        # 502: an upstream (GitHub) problem; the worker retries with backoff.
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, detail=str(err)) from err
    finally:
        structlog.contextvars.unbind_contextvars("repo", "head_sha")
    log.info(
        "analysis finished",
        findings=len(result.findings),
        files_changed=result.files_changed,
        duration_ms=result.duration_ms,
    )
    return result
