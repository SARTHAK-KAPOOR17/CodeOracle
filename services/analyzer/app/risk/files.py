"""Classify changed paths as source code, tests or neither (docs, config, lockfiles)."""

from pathlib import PurePosixPath

CODE_EXTS = frozenset(
    {
        ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".vue", ".svelte",
        ".py", ".go", ".java", ".kt", ".rb", ".php", ".cs", ".rs", ".swift", ".scala",
        ".c", ".cc", ".cpp", ".h", ".hpp",
    }
)  # fmt: skip
TEST_DIRS = frozenset({"__tests__", "test", "tests", "spec", "__mocks__"})
TEST_MARKERS = (".test", ".spec")
# Generated files that would otherwise dominate the change size.
LOCKFILES = frozenset(
    {
        "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "npm-shrinkwrap.json",
        "poetry.lock", "uv.lock", "Pipfile.lock", "Cargo.lock", "go.sum",
        "composer.lock", "Gemfile.lock",
    }
)  # fmt: skip


def is_code(path: str) -> bool:
    return PurePosixPath(path).suffix.lower() in CODE_EXTS


def is_test(path: str) -> bool:
    """*.test.*, *.spec.*, test_*.py, *_test.*, or anything under a test directory."""
    p = PurePosixPath(path)
    if not is_code(path):
        return False
    if TEST_DIRS & {part.lower() for part in p.parts[:-1]}:
        return True
    stem = p.stem.lower()
    return stem.endswith(TEST_MARKERS) or stem.startswith("test_") or stem.endswith("_test")


def is_source(path: str) -> bool:
    return is_code(path) and not is_test(path)


def is_lockfile(path: str) -> bool:
    return PurePosixPath(path).name in LOCKFILES


def subject(path: str) -> str:
    """What a file is about, for matching tests to sources: src/orders.js and
    test/orders.test.js are both "orders"."""
    stem = PurePosixPath(path).stem.lower()
    for marker in TEST_MARKERS:
        stem = stem.removesuffix(marker)
    return stem.removeprefix("test_").removesuffix("_test")
