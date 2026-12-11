import asyncio
from pathlib import Path

from app.git_ops import ChangedFile
from app.rag.chunker import Chunk
from app.rag.context import (
    ContextItem,
    build_context,
    changed_functions,
    is_searchable_name,
    render_related,
    trim_to_budget,
)
from app.rag.store import identifier_regex
from tests.rag_fakes import FakeEmbedder, FakeStore, stored

REPO = "a" * 24
FIXTURES = Path(__file__).parent / "fixtures" / "rag"


def _item(symbol: str, size: int, rank: float, file: str = "x.js") -> ContextItem:
    return ContextItem(file, symbol, "function", 1, 1, "x" * size, "uses `f`", "a.js", rank)


def test_trim_keeps_most_important_first_and_respects_budget() -> None:
    items = [_item("c", 400, 2), _item("a", 400, 0), _item("b", 4000, 1), _item("d", 400, 3)]
    kept = trim_to_budget(items, budget_tokens=350)
    # b does not fit, so the smaller, less important ones fill the budget instead.
    assert [i.symbol for i in kept] == ["a", "c", "d"]
    assert sum(len(i.render()) // 4 + 1 for i in kept) <= 350


def test_trim_dedupes_the_same_chunk_from_two_queries() -> None:
    kept = trim_to_budget([_item("a", 10, 0), _item("a", 10, 5), _item("b", 10, 1)], 1000)
    assert [i.symbol for i in kept] == ["a", "b"]


def test_trim_with_zero_budget_keeps_nothing() -> None:
    assert trim_to_budget([_item("a", 10, 0)], 0) == []
    assert render_related([]) == "(none)"


def test_changed_functions_are_those_overlapping_added_lines(tmp_path: Path) -> None:
    (tmp_path / "src").mkdir()
    (tmp_path / "src" / "orders.js").write_bytes((FIXTURES / "orders.js").read_bytes())
    files = [ChangedFile("src/orders.js", [(10, 10), (25, 25)]), ChangedFile("README.md", [(1, 1)])]
    symbols = [c.symbol for c in changed_functions(files, tmp_path)]
    # Methods before their class skeleton; module chunk never queried.
    assert symbols == ["orderTotal", "OrderService.checkout", "OrderService"]


def test_build_context_puts_callers_first_and_excludes_the_function_itself() -> None:
    changed = [Chunk("src/orders.js", "orderTotal", "function", 5, 11, "function orderTotal(o) {}")]
    store = FakeStore(
        chunks=[
            stored("src/orders.js", "orderTotal", "export function orderTotal(order) {}"),
            stored("src/cart.js", "cartView", "const t = orderTotal(cart);", line=40),
            stored("src/x.js", "orderTotals", "orderTotals()"),  # not the same identifier
        ],
        similar=[
            stored("src/orders.js", "orderTotal", "old copy", score=0.99),
            stored("src/invoice.js", "invoiceTotal", "function invoiceTotal() {}", score=0.8),
        ],
    )
    embedder = FakeEmbedder()
    related = asyncio.run(
        build_context(
            repo_id=REPO, changed=changed, embedder=embedder, store=store, budget_tokens=1000
        )
    )
    items = related.by_file["src/orders.js"]
    ordered = [(i.file, i.reason) for i in trim_to_budget(items, 1000)]
    assert ordered == [
        ("src/cart.js", "uses `orderTotal`"),
        ("src/invoice.js", "similar to `orderTotal`"),
    ]
    assert embedder.calls[0][1] == "RETRIEVAL_QUERY"
    rendered = render_related(trim_to_budget(items, 1000))
    assert "### src/cart.js — cartView (function, lines 40-40) · uses `orderTotal`" in rendered
    assert "40 | const t = orderTotal(cart);" in rendered


def test_generic_names_are_not_searched_for_callers() -> None:
    changed = [Chunk("a.js", "Store.get", "method", 1, 2, "get() {}")]
    store = FakeStore(chunks=[stored("b.js", "use", "store.get()")])
    related = asyncio.run(
        build_context(
            repo_id=REPO,
            changed=changed,
            embedder=FakeEmbedder(),
            store=store,
            budget_tokens=1000,
        )
    )
    assert related.by_file == {}
    assert not is_searchable_name("id")
    assert is_searchable_name("orderTotal")


def test_identifier_regex_matches_whole_identifiers_only() -> None:
    import re

    pattern = identifier_regex("$load")
    assert pattern is not None
    assert re.search(pattern, "x = $load(1)")
    assert not re.search(pattern, "x = $loader(1)")
    assert identifier_regex("a.b") is None
    assert identifier_regex("x); db.drop(") is None
