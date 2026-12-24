#!/usr/bin/env python3
"""Bundle the Windows pet, both articulated rigs and their fallback sprites."""

from __future__ import annotations

import json
import os
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
PET_DIR = ROOT / "desktop_pet"
MASCOT = ROOT / "frontend" / "public" / "mascot"
PACKAGE = "su-xiaowu-desktop-pet"
OUT_ZIP = Path(os.environ.get("DESKTOP_PET_ZIP", MASCOT.parent / "downloads" / f"{PACKAGE}.zip"))


def main() -> int:
    assets = []
    for form in ("chibi", "full"):
        rig = MASCOT / "rig" / form / "rig.json"
        parts = json.loads(rig.read_text(encoding="utf-8"))["parts"]
        assets.extend((MASCOT / f"su-xiaowu-{form}.webp", rig))
        assets.extend(rig.with_name(f"{name}.webp") for name in parts)
    pet_files = [
        PET_DIR / fname
        for fname in (
            "su_xiaowu_desktop_pet.pyw",
            "启动苏小吴桌宠.bat",
            "一键开机永久常驻.bat",
            "README_桌宠使用说明.txt",
        )
    ]
    for asset in (*pet_files, *assets):
        if not asset.is_file():
            raise FileNotFoundError(asset)

    OUT_ZIP.parent.mkdir(parents=True, exist_ok=True)
    tmp_zip = OUT_ZIP.with_suffix(".zip.tmp")
    with ZipFile(tmp_zip, "w", compression=ZIP_DEFLATED) as zf:
        for src in pet_files:
            zf.write(src, arcname=f"{PACKAGE}/{src.name}")
        for asset in assets:
            zf.write(asset, arcname=f"{PACKAGE}/{asset.relative_to(MASCOT).as_posix()}")
    os.replace(tmp_zip, OUT_ZIP)
    print(f"Packaged {OUT_ZIP} ({OUT_ZIP.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
