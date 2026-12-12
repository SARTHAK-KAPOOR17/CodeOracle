"""Process-wide RAG clients, built once from settings (one Mongo connection pool per process)."""

from functools import cache

from app.config import Settings
from app.rag.embed import Embedder, GeminiEmbedder
from app.rag.store import ChunkStore, MongoChunkStore


@cache
def _clients(api_key: str, model: str, dimensions: int, uri: str) -> tuple[Embedder, ChunkStore]:
    embedder = GeminiEmbedder(api_key=api_key, model=model, dimensions=dimensions)
    return embedder, MongoChunkStore.from_uri(uri)


def build_rag(settings: Settings) -> tuple[Embedder, ChunkStore] | None:
    """Embedder + store, or None when EMBEDDING_MODEL / GEMINI_API_KEY / MONGODB_URI is unset."""
    if not settings.rag_enabled:
        return None
    return _clients(
        settings.gemini_api_key.get_secret_value(),  # type: ignore[union-attr]
        settings.embedding_model or "",
        settings.embedding_dimensions,
        settings.mongodb_uri.get_secret_value(),  # type: ignore[union-attr]
    )
