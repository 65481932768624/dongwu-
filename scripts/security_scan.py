"""Security and competition compliance scanner for E:/dongwu_xuetu."""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

SECRET_PATTERNS = [
    (re.compile(r"sk-[A-Za-z0-9]{20,}"), "疑似 OpenAI/DeepSeek/Qwen 明文 API Key"),
    (re.compile(r"AIza[0-9A-Za-z\-_]{30,}"), "疑似 Google API Key"),
    (re.compile(r"AKIA[0-9A-Z]{16}"), "疑似云厂商 AccessKey"),
]

PHONE_RE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
SKIP_DIRS = {".git", "node_modules", ".next", "__pycache__", ".venv", "venv"}


def scan() -> int:
    findings = []
    for path in ROOT.rglob("*"):
        if not path.is_file():
            continue
        if any(part in SKIP_DIRS for part in path.parts):
            continue
        if path.suffix.lower() in {".png", ".jpg", ".jpeg", ".gif", ".ico", ".woff", ".woff2", ".pdf", ".pyc"}:
            continue
        try:
            content = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        rel = path.relative_to(ROOT)
        for pattern, label in SECRET_PATTERNS:
            if pattern.search(content):
                findings.append(f"[{rel}] {label}")
        if path.suffix.lower() == ".json" and "data" in path.parts:
            if PHONE_RE.search(content):
                findings.append(f"[{rel}] 数据文件中出现疑似个人手机号")

    if findings:
        print("SECURITY SCAN FAILED:")
        for f in findings:
            print("  -", f)
        return 1
    print("SECURITY SCAN PASSED: 0 leaked secrets, 0 personal phones in data.")
    return 0


if __name__ == "__main__":
    sys.exit(scan())
