import asyncio
from types import SimpleNamespace

import pytest
from bson import ObjectId
from google.genai import errors

from app.rag.chunker import Chunk
from app.rag.embed import EmbeddingError, GeminiEmbedder
from app.rag.store import VECTOR_INDEX, MongoChunkStore, vector_pipeline


class FakeModels:
    def __init__(self, fail_first: int = 0, code: int = 429, dims: int = 3) -> None:
        self.fail_first = fail_first
        self.code = code
        self.dims = dims
        self.batches: list[int] = []

    async def embed_content(self, *, model, contents, config):
        if self.fail_first:
            self.fail_first -= 1
            raise errors.APIError(self.code, {"error": {"message": "x"}})
        self.batches.append(len(contents))
        self.requested_dims = config.output_dimensionality
        values = [SimpleNamespace(values=[0.1] * self.dims) for _ in contents]
        return SimpleNamespace(embeddings=values)


def _embedder(models: FakeModels) -> GeminiEmbedder:
    client = SimpleNamespace(aio=SimpleNamespace(models=models))
    return GeminiEmbedder(
        api_key="k", model="m", dimensions=models.dims, base_delay_sec=0, client=client
    )


def test_embeds_in_batches_of_100() -> None:
    models = FakeModels()
    vectors = asyncio.run(_embedder(models).embed(["t"] * 250, "RETRIEVAL_DOCUMENT"))
    assert models.batches == [100, 100, 50]
    assert len(vectors) == 250


def test_retries_rate_limits_then_succeeds() -> None:
    models = FakeModels(fail_first=2, code=429)
    assert len(asyncio.run(_embedder(models).embed(["a"], "RETRIEVAL_QUERY"))) == 1


def test_gives_up_after_retries_and_on_client_errors() -> None:
    with pytest.raises(EmbeddingError, match="http_429"):
        asyncio.run(_embedder(FakeModels(fail_first=10)).embed(["a"], "RETRIEVAL_QUERY"))
    models = FakeModels(fail_first=1, code=400)
    with pytest.raises(EmbeddingError, match="http_400"):
        asyncio.run(_embedder(models).embed(["a"], "RETRIEVAL_QUERY"))


def test_requests_configured_dimensions_and_rejects_wrong_sizes() -> None:
    models = FakeModels(dims=3)
    asyncio.run(_embedder(models).embed(["a"], "RETRIEVAL_QUERY"))
    assert models.requested_dims == 3
    client = SimpleNamespace(aio=SimpleNamespace(models=FakeModels(dims=3)))
    wrong = GeminiEmbedder(api_key="k", model="m", dimensions=5, base_delay_sec=0, client=client)
    with pytest.raises(EmbeddingError, match="wrong shape"):
        asyncio.run(wrong.embed(["a"], "RETRIEVAL_QUERY"))


def test_vector_pipeline_filters_by_repo_and_hides_embeddings() -> None:
    repo = "a" * 24
    stage, project = vector_pipeline(repo, [0.1, 0.2], 8)
    search = stage["$vectorSearch"]
    assert search["index"] == VECTOR_INDEX
    assert search["limit"] == 8
    assert search["filter"] == {"repoId": ObjectId(repo)}
    assert "embedding" not in project["$project"]
    assert project["$project"]["score"] == {"$meta": "vectorSearchScore"}


class FakeCollection:
    def __init__(self, fail_insert: bool = False) -> None:
        self.ops: list[tuple] = []
        self.fail_insert = fail_insert

    async def create_index(self, keys):
        self.ops.append(("index", keys))

    async def delete_many(self, query):
        self.ops.append(("delete", query))

    async def insert_many(self, docs, ordered):
        if self.fail_insert:
            raise RuntimeError("write failed")
        self.ops.append(("insert", len(docs)))


def test_replace_writes_new_snapshot_before_dropping_the_old_one() -> None:
    col = FakeCollection()
    repo = "b" * 24
    chunks = [Chunk("a.js", "f", "function", 1, 2, "x")] * 3
    n = asyncio.run(MongoChunkStore(col).replace_repo(repo, "s" * 40, chunks, [[0.1]] * 3))
    assert n == 3
    oid = ObjectId(repo)
    assert [op[0] for op in col.ops] == ["index", "delete", "insert", "delete"]
    assert col.ops[-1] == ("delete", {"repoId": oid, "sha": {"$ne": "s" * 40}})


def test_failed_write_removes_the_partial_snapshot_and_keeps_the_old_one() -> None:
    col = FakeCollection(fail_insert=True)
    repo = "b" * 24
    with pytest.raises(RuntimeError):
        asyncio.run(
            MongoChunkStore(col).replace_repo(
                repo, "s" * 40, [Chunk("a.js", "f", "function", 1, 1, "x")], [[0.1]]
            )
        )
    deletes = [op[1] for op in col.ops if op[0] == "delete"]
    assert deletes == [{"repoId": ObjectId(repo), "sha": "s" * 40}] * 2
