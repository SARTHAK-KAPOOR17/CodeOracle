"""POST /v1/index: shallow checkout, pick JS/TS files, redact secrets, chunk, embed, store."""

import time
from collections.abc import Awaitable, Callable
from pathlib import Path

import structlog

from app.config import Settings
from app.git_ops import ChangedFile, checkout_commit, tracked_files
from app.llm.review import REDACTED
from app.metrics import INDEXED_CHUNKS, STAGE_DURATION, STAGE_TOTAL
from app.models import IndexRequest, IndexResponse
from app.rag.chunker import (
    MAX_INDEX_FILE_BYTES,
    Chunk,
    chunk_source,
    is_indexable_path,
    looks_minified,
)
from app.rag.embed import Embedder
from app.rag.store import ChunkStore
from app.tools import gitleaks

log = structlog.get_logger()

# Source bytes held in memory per indexing run (3,000 files x 200 KB would be ~600 MB).
MAX_TOTAL_BYTES = 50 * 1024 * 1024

# Returns {file: {line numbers that look like secrets}}. Must raise if it could not scan.
SecretScan = Callable[[Path, list[str]], Awaitable[dict[str, set[int]]]]


class IndexingError(Exception):
    """Indexing could not run safely (e.g. the secret scan failed). Message is safe to return."""


def make_gitleaks_scan(timeout_sec: float) -> SecretScan:
    async def scan(root: Path, files: list[str]) -> dict[str, set[int]]:
        findings = await gitleaks.run(root, [ChangedFile(p) for p in files], timeout_sec)
        flagged: dict[str, set[int]] = {}
        for f in findings:
            flagged.setdefault(f.file, set()).update(range(f.line_start, f.line_end + 1))
        return flagged

    return scan


def select_files(root: Path, paths: list[str], max_files: int) -> tuple[list[str], int]:
    """Indexable, regular, in-checkout files under the size cap. Returns (selected, skipped)."""
    selected: list[str] = []
    skipped = 0
    resolved_root = root.resolve()
    for path in sorted(paths):
        if not is_indexable_path(path):
            continue
        full = root / path
        try:
            st = full.lstat()
        except OSError:
            continue
        if (
            full.is_symlink()
            or not full.is_file()
            or st.st_size > MAX_INDEX_FILE_BYTES
            or not full.resolve().is_relative_to(resolved_root)
        ):
            skipped += 1
            continue
        if len(selected) >= max_files:
            skipped += 1
            continue
        selected.append(path)
    return selected, skipped


def redact_lines(source: bytes, lines: set[int]) -> bytes:
    """Replace flagged (1-based) lines, keeping indentation and line numbers stable."""
    if not lines:
        return source
    out = source.split(b"\n")
    for n in lines:
        if 1 <= n <= len(out):
            indent = out[n - 1][: len(out[n - 1]) - len(out[n - 1].lstrip())]
            out[n - 1] = indent + f"// {REDACTED}".encode()
    return b"\n".join(out)


def embedding_text(chunk: Chunk) -> str:
    return f"{chunk.file} · {chunk.symbol} ({chunk.kind})\n{chunk.content}"


async def index_repo(
    req: IndexRequest,
    settings: Settings,
    *,
    embedder: Embedder,
    store: ChunkStore,
    scan: SecretScan,
) -> IndexResponse:
    t0 = time.perf_counter()
    token = req.token.get_secret_value()
    status = "failure"
    try:
        async with checkout_commit(req.repo_full_name, token, req.sha) as root:
            paths = await tracked_files(root, token)
            selected, skipped = select_files(root, paths, settings.index_max_files)
            truncated = skipped > 0 and len(selected) >= settings.index_max_files
            sources: dict[str, bytes] = {}
            total_bytes = 0
            for path in selected:
                full = root / path
                if total_bytes + full.stat().st_size > MAX_TOTAL_BYTES:
                    skipped += 1
                    truncated = True
                    continue
                data = full.read_bytes()
                if looks_minified(data):
                    skipped += 1
                    continue
                sources[path] = data
                total_bytes += len(data)

            # Fail closed: code is only sent to the embedding API after a successful scan.
            try:
                flagged = await scan(root, list(sources))
            except Exception as err:
                raise IndexingError("secret scan failed; nothing was indexed") from err

        chunks: list[Chunk] = []
        for path, data in sources.items():
            chunks.extend(chunk_source(path, redact_lines(data, flagged.get(path, set()))))
        if len(chunks) > settings.index_max_chunks:
            chunks = chunks[: settings.index_max_chunks]
            truncated = True

        vectors = await embedder.embed([embedding_text(c) for c in chunks], "RETRIEVAL_DOCUMENT")
        written = await store.replace_repo(req.repo_id, req.sha, chunks, vectors)
        INDEXED_CHUNKS.inc(written)
        status = "success"
    finally:
        elapsed = time.perf_counter() - t0
        STAGE_DURATION.labels(stage="index").observe(elapsed)
        STAGE_TOTAL.labels(stage="index", status=status).inc()

    duration_ms = round(elapsed * 1000)
    log.info(
        "repository indexed",
        files=len(sources),
        skipped_files=skipped,
        chunks=written,
        redacted_files=len(flagged),
        truncated=truncated,
        duration_ms=duration_ms,
    )
    return IndexResponse(
        status="indexed",
        chunks=written,
        files=len(sources),
        skipped_files=skipped,
        truncated=truncated,
        duration_ms=duration_ms,
    )
