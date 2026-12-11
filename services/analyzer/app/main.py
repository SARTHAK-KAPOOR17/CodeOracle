from fastapi import APIRouter, Depends, FastAPI

from app.config import get_settings
from app.logging import configure_logging
from app.security import require_internal_token

# Every /v1 route requires X-Internal-Token. Routes are added from Day 3 onwards.
v1 = APIRouter(prefix="/v1", dependencies=[Depends(require_internal_token)])


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level)
    docs = None if settings.is_production else "/docs"
    app = FastAPI(
        title="Faultline Analyzer",
        version="0.1.0",
        docs_url=docs,
        redoc_url=None,
        openapi_url=None if settings.is_production else "/openapi.json",
    )

    @app.get("/health", tags=["ops"])
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(v1)
    return app


app = create_app()
