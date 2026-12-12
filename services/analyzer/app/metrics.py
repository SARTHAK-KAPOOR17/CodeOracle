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
# Every LLM call attempt (retries included): the denominator of the LLM error-rate alert.
LLM_REQUESTS = Counter("faultline_llm_requests_total", "LLM call attempts", ["model", "status"])

EMBEDDINGS = Counter("faultline_embeddings_total", "Texts embedded", ["task"])
EMBEDDING_ERRORS = Counter(
    "faultline_embedding_errors_total", "Embedding call failures", ["reason"]
)
RAG_CONTEXT_ITEMS = Histogram(
    "faultline_rag_context_items",
    "Related-code chunks added to a review prompt",
    buckets=(0, 1, 2, 4, 8, 16, 32, 64),
)
INDEXED_CHUNKS = Counter("faultline_indexed_chunks_total", "Code chunks written to the index")

RISK_SCORE = Histogram(
    "faultline_risk_score",
    "Bug Risk Score (0-100) of analyzed PRs",
    buckets=(10, 20, 30, 40, 50, 60, 70, 80, 90, 100),
)
FIXES_GENERATED = Counter(
    "faultline_fixes_generated_total",
    "Auto-fix proposals by outcome (ok, invalid, skipped, failed)",
    ["result"],
)
