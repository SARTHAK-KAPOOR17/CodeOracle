"""Prometheus metrics (exposed on /metrics on Day 9)."""

from prometheus_client import Counter, Histogram

STAGE_DURATION = Histogram(
    "faultline_stage_duration_seconds",
    "Duration of an analyzer pipeline stage",
    ["stage"],
    buckets=(0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 30, 60, 120),
)
STAGE_TOTAL = Counter(
    "faultline_stage_total", "Analyzer pipeline stage outcomes", ["stage", "status"]
)

LLM_TOKENS = Counter("faultline_llm_tokens_total", "LLM tokens used", ["direction", "model"])
LLM_ERRORS = Counter("faultline_llm_errors_total", "LLM call failures", ["reason"])
