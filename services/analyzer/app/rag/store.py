"""CodeChunk storage in MongoDB Atlas, with $vectorSearch retrieval (pymongo async client)."""

import re
from dataclasses import dataclass
from typing import Any, Protocol

from bson import ObjectId
from pymongo import ASCENDING, AsyncMongoClient

from app.rag.chunker import Chunk

COLLECTION = "codechunks"  # Mongoose's collection name for the CodeChunk model
VECTOR_INDEX = "codechunk_embedding"  # see docs/atlas-vector-index.json
TOP_K = 8
INSERT_BATCH = 500
_IDENTIFIER = re.compile(r"^[A-Za-z_$][\w$]*$")
_PROJECTION = {
    "_id": 0,
    "file": 1,
    "symbol": 1,
    "kind": 1,
    "lineStart": 1,
    "lineEnd": 1,
    "content": 1,
}


@dataclass(frozen=True)
class StoredChunk:
    file: str
    symbol: str
    kind: str
    line_start: int
    line_end: int
    content: str
    score: float | None = None

    @classmethod
    def from_doc(cls, doc: dict[str, Any]) -> "StoredChunk":
        return cls(
            file=doc["file"],
            symbol=doc["symbol"],
            kind=doc["kind"],
            line_start=doc["lineStart"],
            line_end=doc["lineEnd"],
            content=doc["content"],
            score=doc.get("score"),
        )


class ChunkStore(Protocol):
    async def replace_repo(
        self, repo_id: str, sha: str, chunks: list[Chunk], vectors: list[list[float]]
    ) -> int: ...

    async def vector_search(
        self, repo_id: str, vector: list[float], k: int = TOP_K
    ) -> list[StoredChunk]: ...

    async def find_containing(self, repo_id: str, name: str, limit: int) -> list[StoredChunk]: ...


def identifier_regex(name: str) -> str | None:
    """Whole-identifier match for `name` (JS identifiers may contain `$`). None if not one."""
    if not _IDENTIFIER.match(name):
        return None
    return rf"(?<![\w$]){re.escape(name)}(?![\w$])"


def vector_pipeline(repo_id: str, vector: list[float], k: int) -> list[dict[str, Any]]:
    return [
        {
            "$vectorSearch": {
                "index": VECTOR_INDEX,
                "path": "embedding",
                "queryVector": vector,
                "numCandidates": max(k * 20, 100),
                "limit": k,
                "filter": {"repoId": ObjectId(repo_id)},
            }
        },
        {"$project": {**_PROJECTION, "score": {"$meta": "vectorSearchScore"}}},
    ]


class MongoChunkStore:
    def __init__(self, collection: Any) -> None:
        self._col = collection
        self._indexed = False

    @classmethod
    def from_uri(cls, uri: str) -> "MongoChunkStore":
        client: AsyncMongoClient[dict[str, Any]] = AsyncMongoClient(
            uri, serverSelectionTimeoutMS=15_000, appname="faultline-analyzer"
        )
        # Same database as the API/worker (Mongoose uses the URI's database, else "test").
        db = client.get_default_database(default="test")
        return cls(db[COLLECTION])

    async def _ensure_indexes(self) -> None:
        if not self._indexed:
            await self._col.create_index([("repoId", ASCENDING), ("sha", ASCENDING)])
            self._indexed = True

    async def replace_repo(
        self, repo_id: str, sha: str, chunks: list[Chunk], vectors: list[list[float]]
    ) -> int:
        """Write the new snapshot, then drop older ones, so search never sees an empty index."""
        await self._ensure_indexes()
        oid = ObjectId(repo_id)
        await self._col.delete_many({"repoId": oid, "sha": sha})  # leftovers of a failed run
        docs = [
            {
                "repoId": oid,
                "sha": sha,
                "file": c.file,
                "symbol": c.symbol,
                "kind": c.kind,
                "lineStart": c.line_start,
                "lineEnd": c.line_end,
                "content": c.content,
                "embedding": v,
            }
            for c, v in zip(chunks, vectors, strict=True)
        ]
        try:
            for i in range(0, len(docs), INSERT_BATCH):
                await self._col.insert_many(docs[i : i + INSERT_BATCH], ordered=False)
        except Exception:
            await self._col.delete_many({"repoId": oid, "sha": sha})
            raise
        await self._col.delete_many({"repoId": oid, "sha": {"$ne": sha}})
        return len(docs)

    async def vector_search(
        self, repo_id: str, vector: list[float], k: int = TOP_K
    ) -> list[StoredChunk]:
        cursor = await self._col.aggregate(vector_pipeline(repo_id, vector, k))
        return [StoredChunk.from_doc(d) async for d in cursor]

    async def find_containing(self, repo_id: str, name: str, limit: int) -> list[StoredChunk]:
        pattern = identifier_regex(name)
        if pattern is None:
            return []
        cursor = self._col.find(
            {"repoId": ObjectId(repo_id), "content": {"$regex": pattern}}, _PROJECTION
        ).limit(limit)
        return [StoredChunk.from_doc(d) async for d in cursor]
