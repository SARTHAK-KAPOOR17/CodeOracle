from pathlib import Path

from app.rag.chunker import (
    MAX_CHUNK_CHARS,
    MODULE_SYMBOL,
    chunk_source,
    is_indexable_path,
    looks_minified,
)

FIXTURES = Path(__file__).parent / "fixtures" / "rag"


def _by_symbol(path: str) -> dict:
    source = (FIXTURES / Path(path).name).read_bytes()
    return {c.symbol: c for c in chunk_source(path, source)}


def test_javascript_functions_methods_classes_and_module() -> None:
    chunks = _by_symbol("src/orders.js")
    summary = {s: (c.kind, c.line_start, c.line_end) for s, c in chunks.items()}
    assert summary == {
        "orderTotal": ("function", 5, 11),  # includes the JSDoc above it
        "loadOrder": ("function", 13, 16),
        "OrderService.constructor": ("method", 19, 21),
        "OrderService.checkout": ("method", 23, 27),
        "OrderService.fromEnv": ("method", 29, 31),
        "OrderService": ("class", 18, 32),
        MODULE_SYMBOL: ("module", 1, 34),
    }
    assert chunks["orderTotal"].content.startswith("/**")
    assert chunks["OrderService.checkout"].content.startswith("// Charge the customer")
    assert all(c.file == "src/orders.js" for c in chunks.values())


def test_class_chunk_elides_method_bodies() -> None:
    cls = _by_symbol("src/orders.js")["OrderService"].content
    assert "async checkout(id) { ... }" in cls
    assert "loadOrder(id)" not in cls  # body lives in the method chunk


def test_module_chunk_keeps_top_level_code_only() -> None:
    module = _by_symbol("src/orders.js")[MODULE_SYMBOL].content
    assert 'import { db } from "./db.js";' in module
    assert "const TAX_RATE = 0.2;" in module
    assert "module.exports = { orderTotal };" in module
    assert "subtotal" not in module
    assert "\n\n\n" not in module  # removed declarations leave no runs of blank lines


def test_typescript_symbols_and_line_ranges() -> None:
    chunks = _by_symbol("src/users.ts")
    summary = {s: (c.kind, c.line_start, c.line_end) for s, c in chunks.items()}
    assert summary == {
        "findUser": ("function", 10, 12),
        "Repository.count": ("method", 17, 19),
        "Repository": ("class", 14, 20),
        "normalizeEmail": ("function", 22, 23),
        "ids": ("function", 25, 27),
        MODULE_SYMBOL: ("module", 1, 8),
    }
    # Interfaces and type aliases stay in the module chunk.
    assert "export interface User" in chunks[MODULE_SYMBOL].content


def test_tsx_and_jsx_are_parsed() -> None:
    src = b"export function Button({ label }) {\n  return <button>{label}</button>;\n}\n"
    for path in ("ui/Button.jsx", "ui/Button.tsx"):
        [chunk] = chunk_source(path, src)
        assert (chunk.symbol, chunk.kind, chunk.line_start, chunk.line_end) == (
            "Button",
            "function",
            1,
            3,
        )


def test_large_function_is_split_into_line_aligned_parts() -> None:
    body = "".join(f"  const v{i} = compute({i}, 'some padding text here');\n" for i in range(400))
    src = f"function big() {{\n{body}}}\n".encode()
    parts = chunk_source("big.js", src)
    assert len(parts) > 1
    assert all(len(p.content) <= MAX_CHUNK_CHARS for p in parts)
    assert parts[0].symbol == f"big (part 1/{len(parts)})"
    assert parts[0].line_start == 1
    assert parts[-1].line_end == 402
    for prev, nxt in zip(parts, parts[1:], strict=False):
        assert nxt.line_start == prev.line_end + 1


def test_unknown_extensions_and_empty_files_yield_nothing() -> None:
    assert chunk_source("README.md", b"# hi") == []
    assert chunk_source("empty.js", b"  \n") == []


def test_indexable_paths() -> None:
    assert is_indexable_path("src/app.ts")
    assert is_indexable_path("lib/a.cjs")
    for path in (
        "node_modules/x/index.js",
        "dist/app.js",
        "build/out.js",
        "vendor/jquery.js",
        "static/app.min.js",
        "types/global.d.ts",
        "../escape.js",
        "/abs.js",
        "src/style.css",
    ):
        assert not is_indexable_path(path), path


def test_minified_detection() -> None:
    assert looks_minified(b"var a=1;" * 200)
    assert not looks_minified(b"const a = 1;\nconst b = 2;\n")
