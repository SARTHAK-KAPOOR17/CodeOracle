import os

import pytest

os.environ.setdefault("INTERNAL_TOKEN", "t" * 32)
os.environ.setdefault("NODE_ENV", "test")
# Tests never reach Gemini, even on a machine whose shell has a real key.
for _var in ("GEMINI_API_KEY", "LLM_MODEL", "EMBEDDING_MODEL", "MONGODB_URI", "GEMINI_PAID_TIER"):
    os.environ.pop(_var, None)


@pytest.fixture(autouse=True)
def _clear_settings_cache():
    from app.config import get_settings

    get_settings.cache_clear()
    yield
    get_settings.cache_clear()
