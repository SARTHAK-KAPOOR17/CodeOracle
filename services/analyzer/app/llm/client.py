"""Gemini client: JSON mode with a response schema, timeout, retries on 429/5xx, token counts."""

import asyncio
import random
from dataclasses import dataclass
from typing import Protocol

import structlog
from google import genai
from google.genai import errors, types
from pydantic import BaseModel

from app.metrics import LLM_ERRORS, LLM_REQUESTS, LLM_TOKENS

log = structlog.get_logger()

RETRYABLE_CODES = frozenset({408, 429, 500, 502, 503, 504})


class LlmError(Exception):
    """The LLM call failed after retries. Message is safe to return (no prompt, no key)."""


@dataclass(frozen=True)
class LlmResult:
    text: str
    input_tokens: int
    output_tokens: int


class LlmClient(Protocol):
    async def generate_json(
        self, *, system: str, prompt: str, schema: type[BaseModel]
    ) -> LlmResult: ...


class GeminiClient:
    def __init__(
        self,
        *,
        api_key: str,
        model: str,
        timeout_sec: float = 60.0,
        max_retries: int = 3,
        base_delay_sec: float = 1.0,
        client: genai.Client | None = None,
    ) -> None:
        self.model = model
        self.timeout_sec = timeout_sec
        self.max_retries = max_retries
        self.base_delay_sec = base_delay_sec
        self._client = client or genai.Client(
            api_key=api_key, http_options=types.HttpOptions(timeout=int(timeout_sec * 1000))
        )

    async def _call(self, system: str, prompt: str, schema: type[BaseModel]) -> LlmResult:
        response = await asyncio.wait_for(
            self._client.aio.models.generate_content(
                model=self.model,
                contents=prompt,
                config=types.GenerateContentConfig(
                    system_instruction=system,
                    response_mime_type="application/json",
                    response_schema=schema,
                    temperature=0.1,
                ),
            ),
            timeout=self.timeout_sec,
        )
        usage = response.usage_metadata
        return LlmResult(
            text=response.text or "",
            input_tokens=(usage.prompt_token_count or 0) if usage else 0,
            output_tokens=(usage.candidates_token_count or 0) if usage else 0,
        )

    async def generate_json(
        self, *, system: str, prompt: str, schema: type[BaseModel]
    ) -> LlmResult:
        """Call the model; retry 429/5xx/timeouts with exponential backoff + jitter."""
        attempt = 0
        while True:
            attempt += 1
            try:
                result = await self._call(system, prompt, schema)
            except (TimeoutError, errors.APIError) as err:
                code = getattr(err, "code", None)
                reason = "timeout" if isinstance(err, TimeoutError) else f"http_{code}"
                LLM_ERRORS.labels(reason=reason).inc()
                LLM_REQUESTS.labels(model=self.model, status="error").inc()
                retryable = isinstance(err, TimeoutError) or code in RETRYABLE_CODES
                if not retryable or attempt > self.max_retries:
                    raise LlmError(f"LLM request failed ({reason})") from err
                delay = self.base_delay_sec * 2 ** (attempt - 1) * (1 + random.random() / 2)  # noqa: S311
                log.warning("llm retry", reason=reason, attempt=attempt, delay_sec=round(delay, 2))
                await asyncio.sleep(delay)
                continue
            LLM_REQUESTS.labels(model=self.model, status="ok").inc()
            LLM_TOKENS.labels(direction="input", model=self.model).inc(result.input_tokens)
            LLM_TOKENS.labels(direction="output", model=self.model).inc(result.output_tokens)
            return result
