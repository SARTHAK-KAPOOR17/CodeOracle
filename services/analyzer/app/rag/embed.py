"""Gemini embeddings: batches of 100, timeout, retries on 429/5xx with backoff."""

import asyncio
import random
from typing import Literal, Protocol

import structlog
from google import genai
from google.genai import errors, types

from app.llm.client import RETRYABLE_CODES
from app.metrics import EMBEDDING_ERRORS, EMBEDDINGS

log = structlog.get_logger()

BATCH_SIZE = 100
MAX_INPUT_CHARS = 6000  # embedding models cap input (~2K tokens); chunks are already capped
TaskType = Literal["RETRIEVAL_DOCUMENT", "RETRIEVAL_QUERY"]


class EmbeddingError(Exception):
    """Embedding failed after retries. The message is safe to return (no code, no key)."""


class Embedder(Protocol):
    async def embed(self, texts: list[str], task_type: TaskType) -> list[list[float]]: ...


class GeminiEmbedder:
    def __init__(
        self,
        *,
        api_key: str,
        model: str,
        dimensions: int,
        timeout_sec: float = 60.0,
        max_retries: int = 3,
        base_delay_sec: float = 1.0,
        client: genai.Client | None = None,
    ) -> None:
        self.model = model
        self.dimensions = dimensions
        self.timeout_sec = timeout_sec
        self.max_retries = max_retries
        self.base_delay_sec = base_delay_sec
        self._client = client or genai.Client(
            api_key=api_key, http_options=types.HttpOptions(timeout=int(timeout_sec * 1000))
        )

    async def _batch(self, texts: list[str], task_type: TaskType) -> list[list[float]]:
        attempt = 0
        while True:
            attempt += 1
            try:
                response = await asyncio.wait_for(
                    self._client.aio.models.embed_content(
                        model=self.model,
                        contents=[t[:MAX_INPUT_CHARS] for t in texts],
                        config=types.EmbedContentConfig(
                            task_type=task_type, output_dimensionality=self.dimensions
                        ),
                    ),
                    timeout=self.timeout_sec,
                )
            except (TimeoutError, errors.APIError) as err:
                code = getattr(err, "code", None)
                reason = "timeout" if isinstance(err, TimeoutError) else f"http_{code}"
                EMBEDDING_ERRORS.labels(reason=reason).inc()
                retryable = isinstance(err, TimeoutError) or code in RETRYABLE_CODES
                if not retryable or attempt > self.max_retries:
                    raise EmbeddingError(f"embedding request failed ({reason})") from err
                delay = self.base_delay_sec * 2 ** (attempt - 1) * (1 + random.random() / 2)  # noqa: S311
                log.warning(
                    "embedding retry", reason=reason, attempt=attempt, delay_sec=round(delay, 2)
                )
                await asyncio.sleep(delay)
                continue
            vectors = [list(e.values or []) for e in (response.embeddings or [])]
            if len(vectors) != len(texts) or any(len(v) != self.dimensions for v in vectors):
                EMBEDDING_ERRORS.labels(reason="bad_response").inc()
                raise EmbeddingError("embedding response has the wrong shape")
            EMBEDDINGS.labels(task=task_type).inc(len(vectors))
            return vectors

    async def embed(self, texts: list[str], task_type: TaskType) -> list[list[float]]:
        """Embed in sequential batches of BATCH_SIZE (keeps us under per-minute quotas)."""
        out: list[list[float]] = []
        for i in range(0, len(texts), BATCH_SIZE):
            out.extend(await self._batch(texts[i : i + BATCH_SIZE], task_type))
        return out
