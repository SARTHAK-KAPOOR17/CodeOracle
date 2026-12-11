import pytest
from fastapi import APIRouter, Depends, FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings
from app.security import require_internal_token

TOKEN = "t" * 32


@pytest.fixture
def client() -> TestClient:
    app = FastAPI()
    router = APIRouter(prefix="/v1", dependencies=[Depends(require_internal_token)])

    @router.get("/ping")
    async def ping() -> dict[str, str]:
        return {"pong": "ok"}

    app.include_router(router)
    return TestClient(app)


def test_missing_token_is_rejected(client: TestClient) -> None:
    assert client.get("/v1/ping").status_code == 401


def test_wrong_token_is_rejected(client: TestClient) -> None:
    assert client.get("/v1/ping", headers={"X-Internal-Token": "x" * 32}).status_code == 401


def test_valid_token_is_accepted(client: TestClient) -> None:
    res = client.get("/v1/ping", headers={"X-Internal-Token": TOKEN})
    assert res.status_code == 200


def test_weak_token_fails_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("INTERNAL_TOKEN", "change-me")
    with pytest.raises(ValidationError):
        Settings()  # type: ignore[call-arg]
