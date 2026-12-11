import os

import pytest

os.environ.setdefault("INTERNAL_TOKEN", "t" * 32)
os.environ.setdefault("NODE_ENV", "test")


@pytest.fixture(autouse=True)
def _clear_settings_cache():
    from app.config import get_settings

    get_settings.cache_clear()
    yield
    get_settings.cache_clear()
