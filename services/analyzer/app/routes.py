from typing import Annotated

import structlog
from fastapi import APIRouter, Depends, HTTPException, status

from app.config import Settings, get_settings
from app.git_ops import GitError
from app.models import AnalyzeRequest, AnalyzeResponse, IndexRequest, IndexResponse
from app.pipeline import analyze
from app.rag.embed import EmbeddingError
from app.rag.indexer import IndexingError, index_repo, make_gitleaks_scan
from app.rag.services import build_rag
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


@v1.post("/index", response_model=IndexResponse)
async def index_repository(
    req: IndexRequest, settings: Annotated[Settings, Depends(get_settings)]
) -> IndexResponse:
    """Chunk, embed and store the repository at `sha` (replaces the previous snapshot)."""
    rag = build_rag(settings)
    if rag is None:
        # Not an error: indexing is optional. The worker leaves Repo.indexedSha unset.
        return IndexResponse(status="skipped", duration_ms=0, reason="RAG not configured")
    embedder, store = rag
    structlog.contextvars.bind_contextvars(repo=req.repo_full_name, sha=req.sha[:12])
    try:
        return await index_repo(
            req,
            settings,
            embedder=embedder,
            store=store,
            scan=make_gitleaks_scan(settings.tool_timeout_sec),
        )
    except GitError as err:
        log.warning("index checkout failed", error=str(err))
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, detail=str(err)) from err
    except (IndexingError, EmbeddingError) as err:
        log.warning("indexing failed", error=str(err))
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(err)) from err
    finally:
        structlog.contextvars.unbind_contextvars("repo", "sha")
