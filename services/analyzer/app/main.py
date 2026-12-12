from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from prometheus_fastapi_instrumentator import Instrumentator

from app.config import get_settings
from app.logging import configure_logging
from app.routes import v1


async def _validation_error(_req: Request, exc: RequestValidationError) -> JSONResponse:
    # FastAPI echoes invalid input by default; requests carry a GitHub token, so only
    # field locations and messages are returned.
    errors = [{"loc": e.get("loc"), "msg": e.get("msg")} for e in exc.errors()]
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, content={"detail": errors}
    )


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
    app.add_exception_handler(RequestValidationError, _validation_error)

    @app.get("/health", tags=["ops"])
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(v1)
    # /metrics for Prometheus (the analyzer is reachable only on the internal network) plus
    # request duration per route template, e.g. faultline_analyzer_http_request_duration_seconds.
    Instrumentator(
        should_group_status_codes=True,
        excluded_handlers=["/metrics", "/health"],
    ).instrument(app, metric_namespace="faultline", metric_subsystem="analyzer").expose(
        app, include_in_schema=False
    )
    return app


app = create_app()
