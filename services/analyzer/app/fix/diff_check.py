"""Strict validation of an LLM-proposed unified diff. LLM output is untrusted (CLAUDE.md rule 4).

Accepted: one modified text file, the exact file the issue is in, well-formed hunks whose
line counts match their headers, a bounded size. Rejected: anything that creates, deletes,
renames or chmods a file, binary patches, other paths, and malformed hunks. Whether the
patch actually applies is checked separately with `git apply --check`.
"""

import re

MAX_DIFF_BYTES = 30_000
MAX_CHANGED_LINES = 200

_HUNK = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$")
_FENCE = re.compile(r"^\s*```[\w-]*\s*\n(.*?)\n\s*```\s*$", re.S)
_FORBIDDEN = (
    "new file mode",
    "deleted file mode",
    "old mode",
    "new mode",
    "rename from",
    "rename to",
    "copy from",
    "copy to",
    "similarity index",
    "dissimilarity index",
    "binary files",
    "git binary patch",
)


class InvalidDiff(ValueError):
    """The diff is not an acceptable fix. The message is safe to return."""


def normalize(text: str) -> str:
    """Drop a Markdown fence the model may wrap the diff in; LF line endings; final newline."""
    text = text.replace("\r\n", "\n").strip("\n")
    fenced = _FENCE.match(text)
    if fenced:
        text = fenced.group(1)
    return text + "\n"


def validate_diff(raw: str, path: str) -> str:
    """Return the normalized diff if it only modifies `path`; raise InvalidDiff otherwise."""
    if not raw or not raw.strip():
        raise InvalidDiff("empty diff")
    diff = normalize(raw)
    if len(diff.encode("utf-8")) > MAX_DIFF_BYTES:
        raise InvalidDiff("diff too large")
    lines = diff.split("\n")[:-1]

    i = 0
    if lines and lines[0].startswith("diff --git "):
        if lines[0] != f"diff --git a/{path} b/{path}":
            raise InvalidDiff("diff touches another file")
        i = 1
    if i < len(lines) and lines[i].startswith("index "):
        i += 1
    if i + 1 >= len(lines) or lines[i] != f"--- a/{path}" or lines[i + 1] != f"+++ b/{path}":
        raise InvalidDiff(f"diff must modify exactly {path}")
    header_end = i + 2
    for line in lines[:header_end]:
        if line.lower().startswith(_FORBIDDEN):
            raise InvalidDiff("diff may only modify file contents")

    hunks = 0
    changed = 0
    j = header_end
    while j < len(lines):
        m = _HUNK.match(lines[j])
        if not m:
            low = lines[j].lower()
            if lines[j].startswith(("diff --git", "--- ", "+++ ")) or low.startswith(_FORBIDDEN):
                raise InvalidDiff("diff touches more than one file")
            raise InvalidDiff(f"malformed hunk at diff line {j + 1}")
        old_len = int(m.group(2)) if m.group(2) is not None else 1
        new_len = int(m.group(4)) if m.group(4) is not None else 1
        hunks += 1
        j += 1
        old_seen = new_seen = 0
        while j < len(lines) and (old_seen < old_len or new_seen < new_len):
            line = lines[j]
            kind = line[:1]
            if kind == " ":
                old_seen += 1
                new_seen += 1
            elif kind == "-":
                old_seen += 1
                changed += 1
            elif kind == "+":
                new_seen += 1
                changed += 1
            elif line.startswith("\\"):
                pass  # "\ No newline at end of file"
            elif line == "":
                old_seen += 1  # some models drop the space of an empty context line
                new_seen += 1
            else:
                raise InvalidDiff(f"malformed hunk at diff line {j + 1}")
            j += 1
        if (old_seen, new_seen) != (old_len, new_len):
            raise InvalidDiff("hunk line counts do not match the header")
        while j < len(lines) and lines[j].startswith("\\"):
            j += 1
    if not hunks or not changed:
        raise InvalidDiff("diff changes nothing")
    if changed > MAX_CHANGED_LINES:
        raise InvalidDiff("diff changes too many lines for a minimal fix")
    return diff
