from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

BUNDLED_SEMGREP_RULES = Path(__file__).parent / "tools" / "rules" / "faultline.yml"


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
    # "faultline" = the bundled ruleset (app/tools/rules/faultline.yml). Semgrep Registry packs
    # such as p/javascript are licensed for internal use only, not for a hosted service: only
    # add them with a commercial license from Semgrep (docs/LEGAL.md).
    semgrep_configs: str = "faultline"
    # LLM review (Day 4). Disabled when GEMINI_API_KEY or LLM_MODEL is unset, and unless
    # GEMINI_PAID_TIER=true: on the unpaid Gemini API tier Google may use submitted code to
    # improve its products, which the Privacy Policy rules out (docs/LEGAL.md).
    gemini_paid_tier: bool = False
    llm_timeout_sec: float = Field(default=60.0, ge=5, le=600)
    max_diff_tokens: int = Field(default=60_000, ge=1_000, le=1_000_000)
    llm_batch_tokens: int = Field(default=20_000, ge=1_000, le=500_000)
    # RAG (Day 6). Enabled when GEMINI_API_KEY, EMBEDDING_MODEL and MONGODB_URI are set.
    embedding_dimensions: int = Field(default=768, ge=128, le=4096)
    context_token_budget: int = Field(default=6_000, ge=0, le=100_000)
    index_max_files: int = Field(default=3_000, ge=1, le=50_000)
    index_max_chunks: int = Field(default=10_000, ge=1, le=200_000)

    @property
    def llm_enabled(self) -> bool:
        return bool(
            self.gemini_api_key
            and self.gemini_api_key.get_secret_value()
            and self.llm_model
            and self.gemini_paid_tier
        )

    @property
    def rag_enabled(self) -> bool:
        return bool(
            self.gemini_api_key
            and self.gemini_api_key.get_secret_value()
            and self.embedding_model
            and self.gemini_paid_tier
            and self.mongodb_uri
            and self.mongodb_uri.get_secret_value()
        )

    @property
    def semgrep_config_list(self) -> list[str]:
        configs = [c.strip() for c in self.semgrep_configs.split(",") if c.strip()]
        return [str(BUNDLED_SEMGREP_RULES) if c == "faultline" else c for c in configs]

    @property
    def is_production(self) -> bool:
        return self.node_env == "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
