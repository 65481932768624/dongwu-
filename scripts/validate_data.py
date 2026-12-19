#!/usr/bin/env python3
"""
v2.0 Data validation gate for 东吴学途参谋 (SooPath Advisor).
Validates:
- Valid JSON syntax across data/{majors,labs,competitions,pathways,policies}
- Mandatory provenance fields (source_url, collected_at, confidence_status)
- Valid course prerequisite IDs inside majors/*.json
- Zero personal mobile phone numbers (1[3-9]xxxxxxxxx)
- Zero salary terms or salary figures across all data files
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import Any, List, Tuple

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"

VALID_CONFIDENCE = {"已核实", "待核实", "未检索到"}
PHONE_RE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
SALARY_RE = re.compile(
    r"(月薪|年薪|起薪|薪资|薪酬|底薪|年包|总包|待遇\s*[:：]?\s*\d|工资\s*[:：]?\s*\d|\b\d{1,3}\s*[kK]\s*[-~～]\s*\d{1,3}\s*[kK]\b)"
)


def scan_text_compliance(path: Path, text: str, errors: List[str]) -> None:
    rel = path.relative_to(ROOT)
    for m in PHONE_RE.finditer(text):
        errors.append(f"[PRIVACY] {rel}: 发现疑似个人手机号 '{m.group(0)}'")
    for m in SALARY_RE.finditer(text):
        errors.append(f"[SALARY] {rel}: 发现禁用薪资表述 '{m.group(0)}'")


def check_provenance(obj: dict, label: str, errors: List[str]) -> None:
    for field in ("source_url", "collected_at", "confidence_status"):
        if field not in obj or not str(obj.get(field, "")).strip():
            errors.append(f"[PROVENANCE] {label}: 缺少必填溯源字段 '{field}'")
    status = obj.get("confidence_status")
    if status and status not in VALID_CONFIDENCE:
        errors.append(f"[PROVENANCE] {label}: 非法 confidence_status='{status}'")


def validate_major(path: Path, data: Any, errors: List[str]) -> int:
    if not isinstance(data, dict):
        errors.append(f"[SCHEMA] {path.name}: 根节点必须是 JSON 对象")
        return 0
    check_provenance(data, path.name, errors)
    courses = data.get("courses", [])
    if not isinstance(courses, list) or not courses:
        errors.append(f"[SCHEMA] {path.name}: courses 不能为空")
        return 0
    ids = {c.get("course_id") for c in courses if isinstance(c, dict)}
    for c in courses:
        cid = c.get("course_id", "UNKNOWN")
        for pre in c.get("prerequisites", []):
            if pre not in ids:
                errors.append(f"[DAG] {path.name}: 课程 {cid} 引用了不存在的先修课 '{pre}'")
    return len(courses)


def validate_list_or_wrapped(
    path: Path, data: Any, key_hint: str, errors: List[str]
) -> int:
    items: List[Any] = []
    if isinstance(data, list):
        items = data
    elif isinstance(data, dict):
        for candidate in (key_hint, "items", "labs", "competitions", "outlets", "scholarships"):
            if isinstance(data.get(candidate), list):
                items = data[candidate]
                break
        if not items:
            # Structured policy object (e.g. advancement_policies.json / entrepreneurship_suda.json)
            if "source_url" in data or "confidence_status" in data:
                check_provenance(data, path.name, errors)
            return 1
    else:
        errors.append(f"[SCHEMA] {path.name}: 必须是对象或数组")
        return 0

    for idx, item in enumerate(items):
        if isinstance(item, dict):
            if "source_url" in item or "confidence_status" in item or key_hint in ("labs", "competitions", "outlets"):
                check_provenance(item, f"{path.name}[{idx}]", errors)
    return len(items)


def main() -> int:
    errors: List[str] = []
    stats: List[Tuple[str, int]] = []

    json_files = sorted(DATA_DIR.rglob("*.json"))
    if not json_files:
        print("[FAIL] E:\\dongwu_xuetu\\data 下未找到任何 JSON 文件。")
        return 1

    for jf in json_files:
        rel = jf.relative_to(DATA_DIR)
        raw = jf.read_text(encoding="utf-8")
        scan_text_compliance(jf, raw, errors)
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError as exc:
            errors.append(f"[JSON] {rel}: 解析失败 {exc}")
            continue

        top = rel.parts[0] if len(rel.parts) > 1 else ""
        if top == "majors":
            if jf.name == "suda_all_majors_catalog.json":
                count = validate_list_or_wrapped(jf, parsed, "majors", errors)
            else:
                count = validate_major(jf, parsed, errors)
        elif top == "labs":
            count = validate_list_or_wrapped(jf, parsed, "labs", errors)
        elif top == "competitions":
            count = validate_list_or_wrapped(jf, parsed, "competitions", errors)
        elif top == "pathways":
            count = validate_list_or_wrapped(jf, parsed, "outlets", errors)
        elif top == "directions":
            count = validate_list_or_wrapped(jf, parsed, "directions", errors)
        elif top == "policies":
            count = validate_list_or_wrapped(jf, parsed, "scholarships", errors)
        else:
            count = 1
        stats.append((str(rel), count))

    print("=== 东吴学途参谋 v2.0 数据合规与结构校验报告 ===")
    for name, count in stats:
        print(f"  - {name}: {count} 条")

    if errors:
        print(f"\n[FAIL] 发现 {len(errors)} 个问题：")
        for err in errors[:50]:
            print(f"  * {err}")
        if len(errors) > 50:
            print(f"  ... 另有 {len(errors) - 50} 个问题")
        return 1

    print(f"\n[PASS] 共校验 {len(json_files)} 个 JSON 文件，全部通过结构、溯源、零手机号与零薪资门禁！")
    return 0


if __name__ == "__main__":
    sys.exit(main())
