from collections import Counter

from historical_eval import (
    BlamedLine,
    Case,
    is_fix_message,
    is_source_file,
    overlapping,
    parse_blame_porcelain,
    pick_introducing,
    removed_line_ranges,
    render_markdown,
    summarize,
)

A = "a" * 40
B = "b" * 40


def test_fix_messages_exclude_docs_tests_and_chores() -> None:
    assert is_fix_message("fix: handle empty body in json parser")
    assert is_fix_message("Fixed crash when header is missing")
    assert not is_fix_message("fix typo in README")
    assert not is_fix_message("fix tests on node 22")
    assert not is_fix_message("chore: bump deps")
    assert not is_fix_message("add router.param")


def test_source_files_exclude_tests_examples_and_minified() -> None:
    assert is_source_file("lib/router/index.js")
    assert is_source_file("src/app.tsx")
    assert not is_source_file("test/app.router.js")
    assert not is_source_file("lib/app.test.js")
    assert not is_source_file("examples/auth/index.js")
    assert not is_source_file("dist/app.min.js")
    assert not is_source_file("README.md")


def test_removed_line_ranges_reads_old_side_of_u0_diff() -> None:
    diff = """diff --git a/lib/a.js b/lib/a.js
--- a/lib/a.js
+++ b/lib/a.js
@@ -10,2 +10,2 @@ function x() {
-  if (a <= n) {
+  if (a < n) {
@@ -20,0 +21,3 @@
+  added only
@@ -30 +33 @@
-old
+new
diff --git a/new.js b/new.js
--- /dev/null
+++ b/new.js
@@ -0,0 +1,2 @@
+x
"""
    assert removed_line_ranges(diff) == {"lib/a.js": [(10, 2), (30, 1)]}


def test_blame_porcelain_and_introducing_commit() -> None:
    porcelain = f"""{A} 5 10 2
author x
filename lib/old-name.js
\tline one
{A} 6 11
\tline two
{B} 40 12 1
author y
filename lib/a.js
\tline three
"""
    blamed = parse_blame_porcelain(porcelain)
    assert blamed == [
        BlamedLine(A, 5, "lib/old-name.js"),
        BlamedLine(A, 6, "lib/old-name.js"),
        BlamedLine(B, 40, "lib/a.js"),
    ]
    # Most lines come from A; line numbers and file name are as they were in commit A.
    assert pick_introducing(blamed) == (A, "lib/old-name.js", [5, 6])
    assert pick_introducing([BlamedLine("0" * 40, 1, "x.js")]) is None


def test_overlap_uses_file_and_line_range_with_window() -> None:
    findings = [
        {"file": "lib/a.js", "line_start": 3, "line_end": 4},
        {"file": "lib/a.js", "line_start": 9, "line_end": 9},
        {"file": "lib/b.js", "line_start": 5, "line_end": 5},
    ]
    assert overlapping(findings, "lib/a.js", [4, 5]) == [findings[0]]
    assert overlapping(findings, "lib/a.js", [7], window=2) == [findings[1]]
    assert overlapping(findings, "lib/c.js", [5]) == []


def test_summary_and_markdown() -> None:
    hit = {
        "source": "semgrep",
        "rule_id": "js.no-eval",
        "severity": "high",
        "title": "eval",
        "line_start": 4,
        "line_end": 4,
    }
    cases = [
        Case(
            A,
            "fix: eval of user input",
            B,
            "lib/a.js",
            [4],
            findings=4,
            hits=[hit],
            duration_ms=2000,
        ),
        Case(B, "fix: off by one | loop", A, "lib/b.js", [9], findings=1, duration_ms=4000),
        Case(B, "fix: broken", A, "lib/c.js", [1], error="GitError: boom"),
    ]
    s = summarize(cases, Counter({"no source lines changed": 3}))
    assert s["commits_evaluated"] == 2
    assert s["bugs_flagged"] == 1
    assert s["flag_rate"] == 0.5
    assert s["precision_proxy"] == 0.2
    assert s["avg_analysis_ms"] == 3000
    assert s["hits_by_source"] == {"semgrep": 1}
    assert s["errors"] == 1

    md = render_markdown(
        "acme/lib",
        s,
        cases,
        {
            "finished_at": "2026-12-12 10:00 UTC",
            "mode": "static tools only",
            "fix_commits_scanned": 500,
        },
    )
    assert "| 2 | 1 | 50% | 20% (1/5) | 3.0 s |" in md
    assert "✅ js.no-eval" in md
    assert "off by one \\| loop" in md  # table-safe
    assert "no source lines changed: 3" in md
