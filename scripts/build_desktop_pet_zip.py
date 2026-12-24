#!/usr/bin/env python3
"""Packages E:/dongwu_xuetu/desktop_pet/ + su-xiaowu-chibi.webp into a downloadable ZIP."""

from __future__ import annotations

from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
PET_DIR = ROOT / "desktop_pet"
SPRITE_CHIBI = ROOT / "frontend" / "public" / "mascot" / "su-xiaowu-chibi.webp"
SPRITE_FULL = ROOT / "frontend" / "public" / "mascot" / "su-xiaowu-full.webp"
OUT_ZIP = ROOT / "frontend" / "public" / "downloads" / "su-xiaowu-desktop-pet.zip"


def main() -> int:
    OUT_ZIP.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(OUT_ZIP, "w", compression=ZIP_DEFLATED) as zf:
        for fname in (
            "su_xiaowu_desktop_pet.pyw",
            "启动苏小吴桌宠.bat",
            "一键开机永久常驻.bat",
            "README_桌宠使用说明.txt",
        ):
            src = PET_DIR / fname
            zf.write(src, arcname=f"su-xiaowu-desktop-pet/{fname}")
        zf.write(SPRITE_CHIBI, arcname="su-xiaowu-desktop-pet/su-xiaowu-chibi.webp")
        if SPRITE_FULL.exists():
            zf.write(SPRITE_FULL, arcname="su-xiaowu-desktop-pet/su-xiaowu-full.webp")
    print(f"Packaged {OUT_ZIP} ({OUT_ZIP.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
