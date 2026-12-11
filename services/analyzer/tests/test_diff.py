from pathlib import Path

from app.git_ops import ChangedFile, parse_unified_diff, select_analyzable

FIXTURES = Path(__file__).parent / "fixtures"


def _files() -> dict[str, ChangedFile]:
    diff = (FIXTURES / "multi_hunk.diff").read_text("utf-8")
    return {f.path: f for f in parse_unified_diff(diff)}


def test_modified_file_has_added_ranges_per_hunk() -> None:
    user = _files()["src/user.js"]
    # pure deletion hunk (+22,0) adds no range
    assert user.added == [(4, 5), (12, 12)]
    assert user.lines_added == 3
    assert user.lines_deleted == 4


def test_new_file_covers_all_lines() -> None:
    assert _files()["src/new.js"].added == [(1, 3)]


def test_deleted_and_binary_files_are_dropped() -> None:
    files = _files()
    assert "src/gone.js" not in files
    assert "assets/logo.png" not in files


def test_quoted_unicode_path_is_decoded() -> None:
    files = _files()
    assert 'docs/späce "q".md' in files
    assert files['docs/späce "q".md'].added == [(1, 1)]


def test_touches_uses_inclusive_overlap() -> None:
    user = _files()["src/user.js"]
    assert user.touches(5, 5)
    assert user.touches(1, 4)
    assert not user.touches(6, 11)
    assert not user.touches(13, 40)


def test_empty_diff() -> None:
    assert parse_unified_diff("") == []


def test_select_analyzable_skips_unsafe_and_vendored(tmp_path: Path) -> None:
    (tmp_path / "src").mkdir()
    (tmp_path / "src" / "ok.js").write_text("x")
    (tmp_path / "node_modules" / "lib").mkdir(parents=True)
    (tmp_path / "node_modules" / "lib" / "a.js").write_text("x")
    (tmp_path / "big.js").write_bytes(b"x" * (1024 * 1024 + 1))
    candidates = [
        ChangedFile("src/ok.js", [(1, 1)]),
        ChangedFile("node_modules/lib/a.js", [(1, 1)]),
        ChangedFile("../etc/passwd", [(1, 1)]),
        ChangedFile("/etc/passwd", [(1, 1)]),
        ChangedFile("big.js", [(1, 1)]),
        ChangedFile("missing.js", [(1, 1)]),
    ]
    assert [f.path for f in select_analyzable(candidates, tmp_path, 10)] == ["src/ok.js"]


def test_select_analyzable_skips_symlinks(tmp_path: Path) -> None:
    outside = tmp_path / "outside.txt"
    outside.write_text("secret")
    root = tmp_path / "repo"
    root.mkdir()
    try:
        (root / "link.js").symlink_to(outside)
    except OSError:  # symlinks need privileges on Windows
        return
    assert select_analyzable([ChangedFile("link.js", [(1, 1)])], root, 10) == []
