"""Split JavaScript/TypeScript files into functions, methods, classes and a module chunk."""

from dataclasses import dataclass
from functools import cache
from pathlib import PurePosixPath
from typing import Literal

import tree_sitter_javascript as ts_javascript
import tree_sitter_typescript as ts_typescript
from tree_sitter import Language, Node, Parser

from app.git_ops import SKIP_PARTS, is_safe_relative_path

ChunkKind = Literal["function", "method", "class", "module"]

MAX_INDEX_FILE_BYTES = 200 * 1024
MAX_CHUNK_TOKENS = 1500
CHARS_PER_TOKEN = 4  # same cheap estimate as the LLM budget
MAX_CHUNK_CHARS = MAX_CHUNK_TOKENS * CHARS_PER_TOKEN
MINIFIED_AVG_LINE = 300  # longer average lines than this look generated/minified
MODULE_SYMBOL = "<module>"

_GRAMMARS = {
    ".js": "javascript",
    ".jsx": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".ts": "typescript",
    ".mts": "typescript",
    ".cts": "typescript",
    ".tsx": "tsx",
}
_FUNCTION_NODES = {"function_declaration", "generator_function_declaration"}
_CLASS_NODES = {"class_declaration", "abstract_class_declaration"}
_FUNCTION_VALUES = {"arrow_function", "function_expression", "function", "generator_function"}
_CLASS_VALUES = {"class"}
_METHOD_NODES = {"method_definition", "abstract_method_signature"}


@dataclass(frozen=True)
class Chunk:
    file: str
    symbol: str
    kind: ChunkKind
    line_start: int
    line_end: int
    content: str


@cache
def _parser(grammar: str) -> Parser:
    lang = {
        "javascript": ts_javascript.language,
        "typescript": ts_typescript.language_typescript,
        "tsx": ts_typescript.language_tsx,
    }[grammar]()
    return Parser(Language(lang))


def grammar_for(path: str) -> str | None:
    return _GRAMMARS.get(PurePosixPath(path).suffix.lower())


def is_indexable_path(path: str) -> bool:
    """JS/TS source outside vendored/build dirs, not minified, not a declaration file."""
    p = PurePosixPath(path)
    if not is_safe_relative_path(path) or SKIP_PARTS & set(p.parts):
        return False
    name = p.name.lower()
    if ".min." in name or name.endswith(".d.ts") or name.endswith(".bundle.js"):
        return False
    return grammar_for(path) is not None


def looks_minified(source: bytes) -> bool:
    lines = source.count(b"\n") + 1
    return len(source) / lines > MINIFIED_AVG_LINE


# ---------- tree walking ----------


def _text(source: bytes, node: Node) -> str:
    return source[node.start_byte : node.end_byte].decode("utf-8", errors="replace")


def _name(node: Node, source: bytes) -> str | None:
    name = node.child_by_field_name("name")
    return _text(source, name) if name is not None else None


def _with_leading_comment(node: Node) -> Node:
    """Include a doc comment that ends on the line right above the node."""
    prev = node.prev_named_sibling
    if (
        prev is not None
        and prev.type == "comment"
        and prev.end_point.row + 1 >= node.start_point.row
    ):
        return prev
    return node


@dataclass
class _Found:
    node: Node  # the declaration (whole statement for `const f = () => {}`)
    start: Node  # where the chunk starts (doc comment or the node itself)
    symbol: str
    kind: ChunkKind
    class_body: Node | None = None


def _declarations(node: Node, source: bytes) -> list[_Found]:
    """Top-level functions and classes, looking through `export` wrappers."""
    found: list[_Found] = []
    for child in node.named_children:
        target = child
        if child.type == "export_statement":
            decl = child.child_by_field_name("declaration") or child.child_by_field_name("value")
            if decl is None:
                continue
            target = decl
        if target.type in _FUNCTION_NODES:
            found.append(
                _Found(
                    child,
                    _with_leading_comment(child),
                    _name(target, source) or "default",
                    "function",
                )
            )
        elif target.type in _CLASS_NODES or target.type == "class":
            found.append(
                _Found(
                    child,
                    _with_leading_comment(child),
                    _name(target, source) or "default",
                    "class",
                    target.child_by_field_name("body"),
                )
            )
        elif target.type in {"lexical_declaration", "variable_declaration"}:
            for decl in target.named_children:
                if decl.type != "variable_declarator":
                    continue
                value = decl.child_by_field_name("value")
                name = _name(decl, source)
                if value is None or name is None:
                    continue
                if value.type in _FUNCTION_VALUES:
                    found.append(_Found(child, _with_leading_comment(child), name, "function"))
                elif value.type in _CLASS_VALUES:
                    body = value.child_by_field_name("body")
                    found.append(_Found(child, _with_leading_comment(child), name, "class", body))
    return found


def _methods(class_body: Node, source: bytes) -> list[tuple[Node, str]]:
    out = []
    for member in class_body.named_children:
        if member.type in _METHOD_NODES:
            name = _name(member, source)
            if name:
                out.append((member, name))
    return out


# ---------- chunk construction ----------


def _split(chunk: Chunk) -> list[Chunk]:
    """Split a chunk over MAX_CHUNK_CHARS into line-aligned parts."""
    if len(chunk.content) <= MAX_CHUNK_CHARS:
        return [chunk]
    parts: list[tuple[int, list[str]]] = []
    current: list[str] = []
    size = 0
    first = chunk.line_start
    for offset, line in enumerate(chunk.content.split("\n")):
        line = line[:MAX_CHUNK_CHARS]
        if current and size + len(line) + 1 > MAX_CHUNK_CHARS:
            parts.append((first, current))
            current, size, first = [], 0, chunk.line_start + offset
        current.append(line)
        size += len(line) + 1
    if current:
        parts.append((first, current))
    total = len(parts)
    return [
        Chunk(
            file=chunk.file,
            symbol=f"{chunk.symbol} (part {i}/{total})",
            kind=chunk.kind,
            line_start=start,
            line_end=start + len(lines) - 1,
            content="\n".join(lines),
        )
        for i, (start, lines) in enumerate(parts, 1)
    ]


def _class_skeleton(source: bytes, start: Node, node: Node, bodies: list[Node]) -> str:
    """Class text with method bodies elided; the methods are their own chunks."""
    out = bytearray()
    pos = start.start_byte
    for body in sorted(bodies, key=lambda b: b.start_byte):
        out += source[pos : body.start_byte] + b"{ ... }"
        pos = body.end_byte
    out += source[pos : node.end_byte]
    return out.decode("utf-8", errors="replace")


def chunk_source(path: str, source: bytes) -> list[Chunk]:
    """Chunks for one file. Pure: no I/O. Unknown extensions yield no chunks."""
    grammar = grammar_for(path)
    if grammar is None or not source.strip():
        return []
    tree = _parser(grammar).parse(source)
    root = tree.root_node
    chunks: list[Chunk] = []
    covered: list[tuple[int, int]] = []  # top-level rows taken by functions/classes

    for found in _declarations(root, source):
        start_row, end_row = found.start.start_point.row, found.node.end_point.row
        covered.append((start_row, end_row))
        if found.kind == "function":
            content = source[found.start.start_byte : found.node.end_byte].decode(
                "utf-8", errors="replace"
            )
            chunks.append(
                Chunk(path, found.symbol, "function", start_row + 1, end_row + 1, content)
            )
            continue

        methods = _methods(found.class_body, source) if found.class_body is not None else []
        bodies = []
        for method, name in methods:
            body = method.child_by_field_name("body")
            if body is not None:
                bodies.append(body)
            m_start = _with_leading_comment(method)
            chunks.append(
                Chunk(
                    path,
                    f"{found.symbol}.{name}",
                    "method",
                    m_start.start_point.row + 1,
                    method.end_point.row + 1,
                    source[m_start.start_byte : method.end_byte].decode("utf-8", errors="replace"),
                )
            )
        skeleton = _class_skeleton(source, found.start, found.node, bodies)
        chunks.append(Chunk(path, found.symbol, "class", start_row + 1, end_row + 1, skeleton))

    # Module chunk: everything at top level that is not a function/class (imports, constants…).
    total_rows = root.end_point.row
    taken = set()
    for lo, hi in covered:
        taken.update(range(lo, hi + 1))
    rest = [i for i in range(total_rows + 1) if i not in taken]
    all_lines = source.decode("utf-8", errors="replace").split("\n")
    module_lines = [all_lines[i] for i in rest if i < len(all_lines)]
    if "".join(module_lines).strip():
        first = next(i for i in rest if i < len(all_lines) and all_lines[i].strip())
        last = max(i for i in rest if i < len(all_lines) and all_lines[i].strip())
        kept: list[str] = []
        for i in rest:
            if first <= i <= last and (all_lines[i].strip() or (kept and kept[-1].strip())):
                kept.append(all_lines[i])  # keep code, collapse runs of blank lines
        body = "\n".join(kept)
        chunks.append(Chunk(path, MODULE_SYMBOL, "module", first + 1, last + 1, body))

    return [part for c in chunks for part in _split(c)]
