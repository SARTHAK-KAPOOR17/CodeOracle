"""Related code for a review: similar chunks (vector search) + callers of each changed function."""

import asyncio
from dataclasses import dataclass, field
from pathlib import Path

import structlog

from app.git_ops import ChangedFile
from app.llm.review import estimate_tokens
from app.rag.chunker import MODULE_SYMBOL, Chunk, chunk_source, grammar_for
from app.rag.embed import Embedder
from app.rag.store import TOP_K, ChunkStore, StoredChunk

log = structlog.get_logger()

MAX_CHANGED_FUNCTIONS = 20
CALLERS_PER_SYMBOL = 5
MIN_SYMBOL_LENGTH = 3
# Too generic to find real callers by name.
COMMON_NAMES = frozenset(
    {"constructor", "render", "init", "main", "index", "handler", "default", "toString",
     "get", "set", "run", "start", "stop", "update", "create", "delete", "remove", "map",
     "then", "catch", "push", "call", "apply", "bind", "test", "setup"}
)  # fmt: skip


@dataclass(frozen=True)
class ContextItem:
    file: str
    symbol: str
    kind: str
    line_start: int
    line_end: int
    content: str
    reason: str  # "calls `x`" or "similar to `x`"
    for_file: str  # the changed file this context was retrieved for
    rank: float  # lower is more important

    @property
    def key(self) -> tuple[str, str, int]:
        return (self.file, self.symbol, self.line_start)

    def render(self) -> str:
        lines = self.content.split("\n")
        width = len(str(self.line_start + len(lines)))
        body = "\n".join(
            f"{str(self.line_start + i).rjust(width)} | {line}" for i, line in enumerate(lines)
        )
        header = (
            f"### {self.file} — {self.symbol} ({self.kind}, lines "
            f"{self.line_start}-{self.line_end}) · {self.reason}"
        )
        return f"{header}\n{body}"


@dataclass
class RelatedCode:
    by_file: dict[str, list[ContextItem]] = field(default_factory=dict)
    queries: int = 0

    @property
    def items(self) -> int:
        return len({i.key for items in self.by_file.values() for i in items})


def changed_functions(files: list[ChangedFile], root: Path) -> list[Chunk]:
    """Function/method/class chunks of the head version that overlap added lines."""
    out: list[Chunk] = []
    for f in files:
        if grammar_for(f.path) is None:
            continue
        try:
            source = (root / f.path).read_bytes()
        except OSError:
            continue
        for chunk in chunk_source(f.path, source):
            if chunk.kind == "module" or " (part " in chunk.symbol:
                continue
            if f.touches(chunk.line_start, chunk.line_end):
                out.append(chunk)
    # Methods are more specific than their class skeleton; prefer them when capping.
    out.sort(key=lambda c: c.kind == "class")
    return out[:MAX_CHANGED_FUNCTIONS]


def short_name(symbol: str) -> str:
    return symbol.rsplit(".", 1)[-1]


def is_searchable_name(name: str) -> bool:
    return len(name) >= MIN_SYMBOL_LENGTH and name not in COMMON_NAMES and name != MODULE_SYMBOL


def _same(stored: StoredChunk, chunk: Chunk) -> bool:
    """The index's (older) copy of the changed function itself."""
    return stored.file == chunk.file and stored.symbol.split(" (part ")[0] == chunk.symbol


def trim_to_budget(items: list[ContextItem], budget_tokens: int) -> list[ContextItem]:
    """Dedupe, keep the most important first, skip items that no longer fit."""
    kept: list[ContextItem] = []
    seen: set[tuple[str, str, int]] = set()
    used = 0
    for item in sorted(items, key=lambda i: i.rank):
        if item.key in seen:
            continue
        cost = estimate_tokens(item.render())
        if used + cost > budget_tokens:
            continue
        seen.add(item.key)
        kept.append(item)
        used += cost
    return kept


def _item(stored: StoredChunk, reason: str, for_file: str, rank: float) -> ContextItem:
    return ContextItem(
        file=stored.file,
        symbol=stored.symbol,
        kind=stored.kind,
        line_start=stored.line_start,
        line_end=stored.line_end,
        content=stored.content,
        reason=reason,
        for_file=for_file,
        rank=rank,
    )


async def build_context(
    *,
    repo_id: str,
    changed: list[Chunk],
    embedder: Embedder,
    store: ChunkStore,
    budget_tokens: int,
) -> RelatedCode:
    """For each changed function: (a) similar chunks, (b) chunks that mention its name."""
    related = RelatedCode()
    if not changed or budget_tokens <= 0:
        return related

    vectors = await embedder.embed(
        [f"{c.file} · {c.symbol} ({c.kind})\n{c.content}" for c in changed], "RETRIEVAL_QUERY"
    )
    related.queries = len(changed)

    async def callers(c: Chunk) -> list[StoredChunk]:
        name = short_name(c.symbol)
        if not is_searchable_name(name):
            return []
        return await store.find_containing(repo_id, name, CALLERS_PER_SYMBOL + 1)

    similar_hits, caller_hits = await asyncio.gather(
        asyncio.gather(*(store.vector_search(repo_id, v, TOP_K) for v in vectors)),
        asyncio.gather(*(callers(c) for c in changed)),
    )

    candidates: dict[str, list[ContextItem]] = {}
    for c, hits in zip(changed, caller_hits, strict=True):
        name = short_name(c.symbol)
        found = [h for h in hits if not _same(h, c)][:CALLERS_PER_SYMBOL]
        for i, h in enumerate(found):
            # Callers first: they show the contract the change has to keep.
            candidates.setdefault(c.file, []).append(_item(h, f"uses `{name}`", c.file, i))
    for c, hits in zip(changed, similar_hits, strict=True):
        for i, h in enumerate(h for h in hits if not _same(h, c)):
            score = h.score if h.score is not None else 0.0
            candidates.setdefault(c.file, []).append(
                _item(h, f"similar to `{c.symbol}`", c.file, 100 + i - score)
            )

    related.by_file = {f: items for f, items in candidates.items() if items}
    return related


def render_related(items: list[ContextItem]) -> str:
    return "\n\n".join(i.render() for i in items) if items else "(none)"
