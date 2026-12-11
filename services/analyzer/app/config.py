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
    # Static analysis (Day 3)
    tool_timeout_sec: float = Field(default=60.0, ge=5, le=600)
    max_changed_files: int = Field(default=300, ge=1, le=5000)
    semgrep_configs: str = "p/javascript,p/secrets"

    @property
    def semgrep_config_list(self) -> list[str]:
        return [c.strip() for c in self.semgrep_configs.split(",") if c.strip()]

    @property
    def is_production(self) -> bool:
        return self.node_env == "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
