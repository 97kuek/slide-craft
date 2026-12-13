#!/usr/bin/env python3
"""Claude Code の PostToolUse フック。スライドHTMLが書き換わったら build.py check を走らせる。

指摘があれば exit 2 で Claude に返し、直させる。スライドでないファイルや、指摘がないときは何も出さない。
"""
import json
import re
import shlex
import subprocess
import sys
import time
from pathlib import Path

BUILD = Path(__file__).resolve().parent / "build.py"
RECENT = 120  # 秒。Bash の実行中に書き換わったとみなす範囲


def is_slide(p: Path) -> bool:
    try:
        return p.suffix == ".html" and p.is_file() and 'class="slide' in p.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return False


def targets(data: dict) -> list[Path]:
    ti = data.get("tool_input") or {}
    if data.get("tool_name") == "Bash":
        cmd = ti.get("command", "")
        # 読むだけのコマンド（dump、check 自身、grep など）では走らせない
        if not re.search(r"(>|\bwrite\(|\.write_text|\bsed -i|\bmv\b|\bcp\b|\bperl -pi)", cmd):
            return []
        try:
            words = shlex.split(cmd, posix=True)
        except ValueError:
            words = re.findall(r"[^\s'\"]+\.html", cmd)
        found = {w for w in words if w.endswith(".html")}
        found |= set(re.findall(r"(/[^\s'\"]+\.html)", cmd))
        paths = [Path(w).expanduser() for w in found]
    else:
        f = ti.get("file_path") or (data.get("tool_response") or {}).get("filePath")
        paths = [Path(f)] if f else []
    cwd = Path(data.get("cwd") or ".")
    out = []
    for p in paths:
        p = p if p.is_absolute() else cwd / p
        # Bash では名前が出てくるだけのファイルを除き、いま書き換わったものだけを見る
        if data.get("tool_name") == "Bash" and (not p.exists() or time.time() - p.stat().st_mtime > RECENT):
            continue
        if is_slide(p) and p not in out:
            out.append(p)
    return out


def main():
    try:
        data = json.load(sys.stdin)
    except json.JSONDecodeError:
        return 0
    issues = []
    for p in targets(data):
        r = subprocess.run([sys.executable, str(BUILD), "check", str(p)], capture_output=True, text=True, timeout=170)
        if r.returncode != 0:
            issues.append(f"{p.name}\n{(r.stdout + r.stderr).strip()}")
    if issues:
        print("build.py check の指摘があります。直してください。\n\n" + "\n\n".join(issues), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
