"""Enforce human-readable source sizes and the concise README in local checks and CI."""
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
CODE = {".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".css", ".scss", ".html", ".yaml", ".yml", ".sh", ".ps1"}


def source_files():
    if (ROOT / ".git").exists():
        return subprocess.check_output(["git", "ls-files", "--cached", "--others", "--exclude-standard"],
                                       cwd=ROOT, text=True).splitlines()
    # An extracted source archive has no Git metadata. Skip generated directories
    # at the root, keeping application modules such as src/data in scope.
    ignored = {"node_modules", ".venv", "data", ".deploy", "dist", "test-results", "playwright-report"}
    return (str(path.relative_to(ROOT)) for item in ROOT.iterdir() if item.name not in ignored
            for path in (item.rglob("*") if item.is_dir() else [item]))


def main():
    sizes = []
    for name in source_files():
        path = ROOT / name
        if path.suffix in CODE and path.is_file():
            sizes.append((len(path.read_text(encoding="utf-8").splitlines()), name))
    failures = [f"{name}: {count} lines (maximum 1,000)" for count, name in sizes if count > 1000]
    words = len(re.findall(r"\S+", (ROOT / "README.md").read_text(encoding="utf-8")))
    if words > 500:
        failures.append(f"README.md: {words} words (maximum 500)")
    if failures:
        raise SystemExit("\n".join(failures))
    largest = max(sizes, default=(0, "none"))
    print(f"Quality limits pass: README {words} words; largest code file {largest[1]} ({largest[0]} lines).")


if __name__ == "__main__":
    main()
