import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import pipeline, routes
from app.config import Settings
from app.git_ops import ChangedFile
from app.llm.client import LlmResult
from app.llm.review import REDACTED
from app.main import create_app
from app.models import AnalyzeRequest, IndexRequest
from app.rag import indexer
from app.rag.indexer import IndexingError, index_repo, redact_lines, select_files
from tests.rag_fakes import FakeEmbedder, FakeStore, stored

TOKEN = "t" * 32
GH_TOKEN = "ghs_SuperSecretInstallationToken123"
HEADERS = {"X-Internal-Token": TOKEN}
REPO_ID = "c" * 24
SHA = "d" * 40
FIXTURES = Path(__file__).parent / "fixtures" / "rag"
FAKE_SECRET = "FAKE-TEST-VALUE-not-a-real-key-0002"


@pytest.fixture
def checkout_dir(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    files = {
        "src/orders.js": (FIXTURES / "orders.js").read_bytes(),
        "src/config.js": f'export const db = "postgres";\nconst key = "{FAKE_SECRET}";\n'.encode(),
        "src/users.ts": (FIXTURES / "users.ts").read_bytes(),
        "node_modules/lib/index.js": b"function vendored() {}\n",
        "public/app.min.js": b"function a(){}\n",
        "dist/bundle.js": b"function built() {}\n",
        "src/huge.js": b"// x\n" * 60_000,  # > 200 KB
        "src/generated.js": b"var a=1;" * 500,  # minified-looking
        "README.md": b"# readme\n",
    }
    for path, data in files.items():
        full = tmp_path / path
        full.parent.mkdir(parents=True, exist_ok=True)
        full.write_bytes(data)

    @asynccontextmanager
    async def fake_checkout(repo, token, sha):
        assert (repo, token, sha) == ("alice/api", GH_TOKEN, SHA)
        yield tmp_path

    async def fake_tracked(root, token):
        return sorted(files)

    monkeypatch.setattr(indexer, "checkout_commit", fake_checkout)
    monkeypatch.setattr(indexer, "tracked_files", fake_tracked)
    return tmp_path


def _req() -> IndexRequest:
    return IndexRequest(repo_id=REPO_ID, repo_full_name="alice/api", token=GH_TOKEN, sha=SHA)


async def _scan_flags_config(root: Path, files: list[str]) -> dict[str, set[int]]:
    assert "src/config.js" in files
    return {"src/config.js": {2}}


def test_index_selects_redacts_chunks_embeds_and_stores(checkout_dir: Path) -> None:
    embedder, store = FakeEmbedder(), FakeStore()
    settings = Settings()
    res = asyncio.run(
        index_repo(_req(), settings, embedder=embedder, store=store, scan=_scan_flags_config)
    )
    assert res.status == "indexed"
    assert res.files == 3  # orders.js, config.js, users.ts
    assert res.skipped_files == 2  # huge.js (size), generated.js (minified)
    assert res.truncated is False

    repo_id, sha, chunks, vectors = store.replaced
    assert (repo_id, sha) == (REPO_ID, SHA)
    assert len(chunks) == len(vectors) == res.chunks
    assert {c.file for c in chunks} == {"src/orders.js", "src/config.js", "src/users.ts"}
    everything = "\n".join(c.content for c in chunks)
    assert FAKE_SECRET not in everything
    assert f"// {REDACTED}" in everything
    texts, task = embedder.calls[0]
    assert task == "RETRIEVAL_DOCUMENT"
    assert FAKE_SECRET not in "".join(texts)
    assert texts[0].startswith("src/")


def test_index_fails_closed_when_the_secret_scan_fails(checkout_dir: Path) -> None:
    async def broken_scan(root, files):
        raise OSError("gitleaks not installed")

    embedder, store = FakeEmbedder(), FakeStore()
    with pytest.raises(IndexingError, match="nothing was indexed"):
        asyncio.run(
            index_repo(_req(), Settings(), embedder=embedder, store=store, scan=broken_scan)
        )
    assert embedder.calls == []
    assert store.replaced is None


def test_index_caps_chunks(checkout_dir: Path) -> None:
    store = FakeStore()
    settings = Settings(index_max_chunks=2)
    res = asyncio.run(
        index_repo(_req(), settings, embedder=FakeEmbedder(), store=store, scan=_scan_flags_config)
    )
    assert res.chunks == 2
    assert res.truncated is True


def test_index_caps_total_bytes_in_memory(
    checkout_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(indexer, "MAX_TOTAL_BYTES", 1200)
    res = asyncio.run(
        index_repo(
            _req(), Settings(), embedder=FakeEmbedder(), store=FakeStore(), scan=_scan_flags_config
        )
    )
    assert res.truncated is True
    assert res.files < 3


def test_select_files_caps_count(checkout_dir: Path) -> None:
    selected, _ = select_files(checkout_dir, ["src/orders.js", "src/users.ts", "src/x.js"], 1)
    assert selected == ["src/orders.js"]


def test_redact_lines_keeps_indentation_and_line_count() -> None:
    out = redact_lines(b"a\n    secret\nc", {2, 99})
    assert out == f"a\n    // {REDACTED}\nc".encode()


def test_index_route_skips_when_rag_is_not_configured() -> None:
    client = TestClient(create_app())
    body = {"repo_id": REPO_ID, "repo_full_name": "alice/api", "token": GH_TOKEN, "sha": SHA}
    assert client.post("/v1/index", json=body).status_code == 401
    res = client.post("/v1/index", json=body, headers=HEADERS)
    assert res.status_code == 200
    assert res.json()["status"] == "skipped"


def test_index_route_returns_503_without_leaking_the_token(
    monkeypatch: pytest.MonkeyPatch, checkout_dir: Path
) -> None:
    async def broken_scan(root, files):
        raise OSError(f"boom {GH_TOKEN}")

    monkeypatch.setattr(routes, "build_rag", lambda settings: (FakeEmbedder(), FakeStore()))
    monkeypatch.setattr(routes, "make_gitleaks_scan", lambda timeout: broken_scan)
    client = TestClient(create_app())
    body = {"repo_id": REPO_ID, "repo_full_name": "alice/api", "token": GH_TOKEN, "sha": SHA}
    res = client.post("/v1/index", json=body, headers=HEADERS)
    assert res.status_code == 503
    assert GH_TOKEN not in res.text


def test_index_route_rejects_bad_ids_without_echoing_input() -> None:
    client = TestClient(create_app())
    body = {"repo_id": "nope", "repo_full_name": "alice/api", "token": GH_TOKEN, "sha": SHA}
    res = client.post("/v1/index", json=body, headers=HEADERS)
    assert res.status_code == 422
    assert GH_TOKEN not in res.text


# ---------- analysis with related code ----------


class CapturingLlm:
    def __init__(self) -> None:
        self.prompts: list[str] = []

    async def generate_json(self, *, system, prompt, schema):
        self.prompts.append(prompt)
        return LlmResult('{"findings": []}', input_tokens=10, output_tokens=2)


@pytest.fixture
def pr_checkout(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    (tmp_path / "src").mkdir()
    (tmp_path / "src" / "orders.js").write_bytes((FIXTURES / "orders.js").read_bytes())

    @asynccontextmanager
    async def fake_checkout(repo, token, base, head):
        yield tmp_path

    async def fake_changed(repo, token, base, head):
        return [ChangedFile("src/orders.js", [(9, 10)])]

    monkeypatch.setattr(pipeline, "checkout", fake_checkout)
    monkeypatch.setattr(pipeline, "changed_files", fake_changed)
    return tmp_path


def _analyze(llm, rag, repo_id: str | None = REPO_ID):
    req = AnalyzeRequest(
        repo_full_name="alice/api",
        token=GH_TOKEN,
        base_sha="b" * 40,
        head_sha="a" * 40,
        repo_id=repo_id,
    )
    return asyncio.run(pipeline.analyze(req, Settings(), tools={}, llm=llm, rag=rag))


def test_related_callers_reach_the_review_prompt(pr_checkout: Path) -> None:
    caller = stored("src/cart.js", "renderCart", "const total = orderTotal(cart);", line=12)
    store = FakeStore(chunks=[caller])
    llm = CapturingLlm()
    res = _analyze(llm, (FakeEmbedder(), store))
    status = {t.name: t.status for t in res.tools}
    # The fake checkout is not a git repository: history fails, the score is still returned.
    assert status == {"rag": "ok", "llm": "ok", "risk": "failed"}
    assert res.risk is not None and res.risk.history == "unavailable"
    [prompt] = llm.prompts
    related = prompt.split("## Related code")[1].split("## Diff")[0]
    assert "src/cart.js — renderCart" in related
    assert "uses `orderTotal`" in related
    assert "12 | const total = orderTotal(cart);" in related


def test_rag_is_skipped_without_repo_id_or_llm(pr_checkout: Path) -> None:
    store = FakeStore()
    llm = CapturingLlm()
    res = _analyze(llm, (FakeEmbedder(), store), repo_id=None)
    assert {t.name: t.error for t in res.tools}["rag"] == "no repo_id"
    assert "(none)" in llm.prompts[0].split("## Related code")[1].split("## Diff")[0]

    res = _analyze(None, (FakeEmbedder(), store))
    assert {t.name: t.status for t in res.tools}["rag"] == "skipped"
    assert store.searches == 0


def test_retrieval_errors_do_not_fail_the_analysis(pr_checkout: Path) -> None:
    class BrokenStore(FakeStore):
        async def vector_search(self, repo_id, vector, k=8):
            raise ConnectionError("atlas down")

    llm = CapturingLlm()
    res = _analyze(llm, (FakeEmbedder(), BrokenStore()))
    rag = next(t for t in res.tools if t.name == "rag")
    assert (rag.status, rag.error) == ("failed", "related code lookup failed (ConnectionError)")
    assert len(llm.prompts) == 1  # the review still ran, without context
