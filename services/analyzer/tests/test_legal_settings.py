"""Legal defaults: bundled Semgrep rules, and no LLM unless the Gemini key is on the paid tier."""

import shutil
import subprocess

import pytest
import yaml

from app.config import BUNDLED_SEMGREP_RULES, Settings

KEY = "k" * 20


def test_semgrep_defaults_to_bundled_rules() -> None:
    settings = Settings()
    assert settings.semgrep_config_list == [str(BUNDLED_SEMGREP_RULES)]
    assert BUNDLED_SEMGREP_RULES.is_file()


def test_registry_packs_only_when_configured() -> None:
    settings = Settings(semgrep_configs="faultline,p/javascript")
    assert settings.semgrep_config_list == [str(BUNDLED_SEMGREP_RULES), "p/javascript"]


def test_bundled_rules_are_well_formed() -> None:
    rules = yaml.safe_load(BUNDLED_SEMGREP_RULES.read_text(encoding="utf-8"))["rules"]
    ids = [r["id"] for r in rules]
    assert len(ids) == len(set(ids)) >= 10
    for rule in rules:
        assert rule["id"].startswith("faultline.")
        assert rule["severity"] in {"ERROR", "WARNING", "INFO"}
        assert rule["message"]


@pytest.mark.skipif(shutil.which("semgrep") is None, reason="semgrep not installed")
def test_semgrep_accepts_bundled_rules() -> None:
    res = subprocess.run(  # noqa: S603
        ["semgrep", "--validate", "--metrics=off", "--config", str(BUNDLED_SEMGREP_RULES)],  # noqa: S607
        capture_output=True,
        check=False,
        timeout=120,
    )
    assert res.returncode == 0, res.stderr.decode()[-2000:]


def test_llm_off_without_paid_tier() -> None:
    settings = Settings(gemini_api_key=KEY, llm_model="m", embedding_model="e", mongodb_uri="x")
    assert settings.llm_enabled is False
    assert settings.rag_enabled is False


def test_llm_on_with_paid_tier() -> None:
    settings = Settings(
        gemini_api_key=KEY,
        llm_model="m",
        embedding_model="e",
        mongodb_uri="x",
        gemini_paid_tier=True,
    )
    assert settings.llm_enabled is True
    assert settings.rag_enabled is True
