from functools import lru_cache
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """All analyzer configuration. Loaded from env vars only; secrets are SecretStr."""

    model_config = SettingsConfigDict(extra="ignore", case_sensitive=False)

    node_env: Literal["development", "test", "production"] = "development"
    log_level: Literal["debug", "info", "warning", "error"] = "info"
    internal_token: SecretStr = Field(min_length=32)
    gemini_api_key: SecretStr | None = None
    llm_model: str | None = None
    embedding_model: str | None = None
    mongodb_uri: SecretStr | None = None

    @property
    def is_production(self) -> bool:
        return self.node_env == "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
