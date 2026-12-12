"""License check for the analyzer's runtime Python dependencies (not dev tools).

python scripts/licenses.py           write THIRD_PARTY_PYTHON.md (merged into the notices)
python scripts/licenses.py --check   fail on a disallowed or unknown license
"""

from __future__ import annotations

import importlib.metadata as md
import re
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DISALLOWED = re.compile(r"\b(AGPL|GPL-?[23]|GPLv[23]|SSPL|BUSL|Commons Clause)\b", re.IGNORECASE)
# LGPL is fine for libraries used unmodified; "GNU General Public" in classifiers is not.
GPL_CLASSIFIER = re.compile(r"GNU (Affero )?General Public License", re.IGNORECASE)


def _name(req: str) -> str:
    return re.split(r"[ <>=!~;\[]", req, maxsplit=1)[0].lower().replace("_", "-")


def runtime_packages() -> dict[str, md.Distribution]:
    project = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]
    todo = [_name(r) for r in project["dependencies"]]
    found: dict[str, md.Distribution] = {}
    while todo:
        name = todo.pop()
        if name in found:
            continue
        try:
            dist = md.distribution(name)
        except md.PackageNotFoundError:
            continue
        found[name] = dist
        for req in dist.requires or []:
            if "extra ==" not in req:
                todo.append(_name(req))
    return found


def license_of(dist: md.Distribution) -> str:
    meta = dist.metadata
    expr = meta.get("License-Expression")
    if expr:
        return expr
    classifiers = [
        c.split("::")[-1].strip()
        for c in meta.get_all("Classifier") or []
        if c.startswith("License")
    ]
    if classifiers:
        return " / ".join(classifiers)
    text = (meta.get("License") or "").strip()
    return text if 0 < len(text) <= 60 else "unknown"


def main() -> int:
    rows = sorted(
        (dist.metadata["Name"], dist.version, license_of(dist))
        for dist in runtime_packages().values()
    )
    bad = [
        r
        for r in rows
        if r[2] == "unknown"
        or (DISALLOWED.search(r[2]) and "LGPL" not in r[2].upper())
        or (GPL_CLASSIFIER.search(r[2]) and "Lesser" not in r[2])
    ]
    if "--check" in sys.argv:
        if bad:
            print("License check failed:")
            for name, version, lic in bad:
                print(f"  {name} {version}: {lic}")
            return 1
        print(f"License check passed: {len(rows)} runtime Python packages.")
        return 0
    lines = [
        "## Python packages (analyzer runtime)",
        "",
        "| Package | Version | License |",
        "|---|---|---|",
        *(f"| {n} | {v} | {lic} |" for n, v, lic in rows),
    ]
    (ROOT / "THIRD_PARTY_PYTHON.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"Wrote THIRD_PARTY_PYTHON.md ({len(rows)} packages).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
