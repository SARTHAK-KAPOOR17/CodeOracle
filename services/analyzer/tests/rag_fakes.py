"""In-memory stand-ins for the embedder and the Atlas chunk store (tests run offline)."""

import re

from app.rag.chunker import Chunk
from app.rag.store import StoredChunk, identifier_regex


class FakeEmbedder:
    def __init__(self, dims: int = 4) -> None:
        self.dims = dims
        self.calls: list[tuple[list[str], str]] = []

    async def embed(self, texts: list[str], task_type: str) -> list[list[float]]:
        self.calls.append((list(texts), task_type))
        return [[float(len(t) % 7), 1.0, 0.0, 0.5][: self.dims] for t in texts]


def stored(file: str, symbol: str, content: str, line: int = 1, score=None, kind="function"):
    n = content.count("\n")
    return StoredChunk(file, symbol, kind, line, line + n, content, score)


class FakeStore:
    def __init__(self, chunks: list[StoredChunk] | None = None, similar=None) -> None:
        self.chunks = chunks or []
        self.similar = similar or []
        self.replaced: tuple[str, str, list[Chunk], list[list[float]]] | None = None
        self.searches = 0

    async def replace_repo(self, repo_id, sha, chunks, vectors) -> int:
        self.replaced = (repo_id, sha, chunks, vectors)
        return len(chunks)

    async def vector_search(self, repo_id, vector, k=8):
        self.searches += 1
        return self.similar[:k]

    async def find_containing(self, repo_id, name, limit):
        pattern = identifier_regex(name)
        if pattern is None:
            return []
        return [c for c in self.chunks if re.search(pattern, c.content)][:limit]
