"""Data schema, zero-salary, PII, and provenance validator for E:/dongwu_xuetu/data."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import List

DATA_ROOT = Path(__file__).resolve().parent.parent / "data"

PHONE_RE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
SALARY_KEYWORDS = ("月薪", "年薪", "薪酬", "薪资", "k/月", "万/年", "待遇区间", "底薪")
VALID_CONFIDENCE = {"已核实", "待核实", "未检索到"}


def check_forbidden_text(payload_str: str, context: str, errors: List[str]) -> None:
    if PHONE_RE.search(payload_str):
        errors.append(f"[{context}] 检测到疑似个人手机号，违反隐私红线！")
    for kw in SALARY_KEYWORDS:
        if kw in payload_str:
            errors.append(f"[{context}] 检测到薪资敏感词 '{kw}'，违反零薪资红线！")


def validate_majors(errors: List[str]) -> int:
    majors_dir = DATA_ROOT / "majors"
    if not majors_dir.exists():
        errors.append("缺少 data/majors 目录")
        return 0
    count = 0
    for f in sorted(majors_dir.glob("*.json")):
        raw = f.read_text(encoding="utf-8")
        check_forbidden_text(raw, f.name, errors)
        obj = json.loads(raw)
        for req in ("major_id", "major_name", "college_name", "source_url", "collected_at", "confidence_status", "courses", "module_requirements"):
            if req not in obj or not obj[req]:
                errors.append(f"[{f.name}] 缺少必填字段: {req}")
        if obj.get("confidence_status") not in VALID_CONFIDENCE:
            errors.append(f"[{f.name}] confidence_status 非法: {obj.get('confidence_status')}")
        course_ids = {c["course_id"] for c in obj.get("courses", [])}
        for c in obj.get("courses", []):
            for pre in c.get("prerequisites", []):
                if pre not in course_ids:
                    errors.append(f"[{f.name}] 课程 {c['course_id']} 引用不存在先修课 {pre}")
        count += 1
    return count


def validate_labs(errors: List[str]) -> int:
    labs_dir = DATA_ROOT / "labs"
    if not labs_dir.exists():
        errors.append("缺少 data/labs 目录")
        return 0
    total = 0
    for f in sorted(labs_dir.glob("*.json")):
        raw = f.read_text(encoding="utf-8")
        check_forbidden_text(raw, f.name, errors)
        items = json.loads(raw)
        if not isinstance(items, list):
            errors.append(f"[{f.name}] 应为课题组数组")
            continue
        for idx, item in enumerate(items):
            ctx = f"{f.name}#{idx}:{item.get('lab_id', '?')}"
            for req in ("lab_id", "lab_name", "college_name", "majors", "advisor_name", "public_work_email", "source_url", "collected_at", "confidence_status"):
                if req not in item or not item[req]:
                    errors.append(f"[{ctx}] 缺少必填字段: {req}")
            if item.get("confidence_status") not in VALID_CONFIDENCE:
                errors.append(f"[{ctx}] confidence_status 非法: {item.get('confidence_status')}")
            email = item.get("public_work_email", "")
            if email != "未检索到公开信息" and "@" not in email:
                errors.append(f"[{ctx}] public_work_email 格式异常: {email}")
            total += 1
    return total


def validate_competitions(errors: List[str]) -> int:
    comp_dir = DATA_ROOT / "competitions"
    if not comp_dir.exists():
        errors.append("缺少 data/competitions 目录")
        return 0
    core_file = comp_dir / "core_competitions.json"
    if not core_file.exists():
        errors.append("缺少 data/competitions/core_competitions.json")
        return 0
    raw = core_file.read_text(encoding="utf-8")
    check_forbidden_text(raw, core_file.name, errors)
    items = json.loads(raw)
    for idx, item in enumerate(items):
        ctx = f"core_competitions#{idx}:{item.get('comp_id', '?')}"
        for req in ("comp_id", "name", "organizer", "suda_notice_url", "suda_qq_group", "source_url", "collected_at", "confidence_status"):
            if req not in item or not item[req]:
                errors.append(f"[{ctx}] 缺少必填字段: {req}")
        if item.get("confidence_status") not in VALID_CONFIDENCE:
            errors.append(f"[{ctx}] confidence_status 非法")
    return len(items)


def validate_outlets(errors: List[str]) -> int:
    p_file = DATA_ROOT / "pathways" / "outlets.json"
    if not p_file.exists():
        errors.append("缺少 data/pathways/outlets.json")
        return 0
    raw = p_file.read_text(encoding="utf-8")
    check_forbidden_text(raw, p_file.name, errors)
    items = json.loads(raw)
    return len(items)


def main() -> int:
    errors: List[str] = []
    m_cnt = validate_majors(errors)
    l_cnt = validate_labs(errors)
    c_cnt = validate_competitions(errors)
    o_cnt = validate_outlets(errors)

    print(f"Data Summary -> majors={m_cnt}, labs={l_cnt}, core_competitions={c_cnt}, outlets={o_cnt}")
    if errors:
        print("VALIDATION FAILED:")
        for err in errors:
            print("  -", err)
        return 1
    print("VALIDATION PASSED: 0 errors, 0 salary leaks, 0 personal phone leaks.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
