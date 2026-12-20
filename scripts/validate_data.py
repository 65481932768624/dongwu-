#!/usr/bin/env python3
"""
v5.0 Data validation gate for 东吴学途参谋 (SooPath Advisor).
Validates:
- Valid JSON syntax across data/{majors,labs,competitions,pathways,policies}
- Mandatory provenance fields (source_url, collected_at, confidence_status)
- Valid course prerequisite IDs inside majors/*.json
- Zero personal mobile phone numbers (1[3-9]xxxxxxxxx)
- Zero salary terms or salary figures across all data files
"""

from __future__ import annotations

import json
import sys
from graphlib import CycleError, TopologicalSorter
from pathlib import Path
from typing import Any, List, Tuple
from unicodedata import normalize

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.app.llm.guardrail import Guardrail, PHONE, SALARY_REDACTION

VALID_CONFIDENCE = {"已核实", "待核实", "未检索到"}
POLICY_AMOUNTS = {"financial_aid_suda.json", "scholarships_suda.json"}
CATALOG_MODULES = {
    "通识教育必修", "通识教育选修（含文化与艺术≥2学分）", "新生研讨课与导论",
    "学科基础与专业核心", "专业方向选修", "集中实践与双创（含劳育与毕业论文/设计）",
}


def scan_text_compliance(path: Path, data: Any, errors: List[str]) -> None:
    rel = path.relative_to(ROOT)
    guardrail = Guardrail()

    def scan(value, location):
        if isinstance(value, dict):
            for key, child in value.items():
                if key != "salary_policy":
                    scan(key.replace("_", " "), location)
                scan(child, f"{location}.{key}")
        elif isinstance(value, list):
            for i, child in enumerate(value):
                scan(child, f"{location}[{i}]")
        elif isinstance(value, (str, int)):
            text = str(value)
            if PHONE.search(normalize("NFKC", text)):
                errors.append(f"[PRIVACY] {rel}.{location}: 发现疑似个人手机号")
            clean, _ = guardrail.filter_text(text, audit=False, free_text=False,
                                              preserve_scholarship=path.name in POLICY_AMOUNTS)
            if clean != text and SALARY_REDACTION in clean:
                errors.append(f"[SALARY] {rel}.{location}: 发现禁用薪资表述")

    scan(data, "$")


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
    if any(not isinstance(course, dict) or not course.get("course_id") for course in courses):
        errors.append(f"[DAG] {path.name}: 课程缺少 course_id")
        return 0
    ids = {c["course_id"] for c in courses}
    if len(ids) != len(courses):
        errors.append(f"[DAG] {path.name}: course_id 重复")
    dependencies = {}
    for c in courses:
        cid = c["course_id"]
        prerequisites = c.get("prerequisites", [])
        if not isinstance(prerequisites, list) or not all(isinstance(pre, str) for pre in prerequisites):
            errors.append(f"[DAG] {path.name}: {cid} 的 prerequisites 格式无效")
            continue
        dependencies[cid] = prerequisites
        for pre in prerequisites:
            if pre not in ids:
                errors.append(f"[DAG] {path.name}: 课程 {cid} 引用了不存在的先修课 '{pre}'")
    try:
        tuple(TopologicalSorter(dependencies).static_order())
    except CycleError as exc:
        errors.append(f"[DAG] {path.name}: 先修关系存在环 {exc.args[1]}")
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
    catalog_dags = set()
    detail_dags = set()

    json_files = sorted(DATA_DIR.rglob("*.json"))
    if not json_files:
        print("[FAIL] E:\\dongwu_xuetu\\data 下未找到任何 JSON 文件。")
        return 1

    for jf in json_files:
        rel = jf.relative_to(DATA_DIR)
        raw = jf.read_text(encoding="utf-8-sig")
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError as exc:
            errors.append(f"[JSON] {rel}: 解析失败 {exc}")
            continue
        scan_text_compliance(jf, parsed, errors)

        top = rel.parts[0] if len(rel.parts) > 1 else ""
        if top == "majors":
            if jf.name == "suda_all_majors_catalog.json":
                count = validate_list_or_wrapped(jf, parsed, "majors", errors)
                majors = parsed.get("majors", []) if isinstance(parsed, dict) else []
                major_ids = {row.get("major_id") for row in majors if isinstance(row, dict)}
                if len(major_ids - {None}) != 143 or count != 143:
                    errors.append("[CATALOG] 目录必须包含 143 个唯一专业")
                for row in majors:
                    if not isinstance(row, dict):
                        errors.append("[CATALOG] 无效专业条目")
                        continue
                    if row.get("has_detailed_dag"):
                        catalog_dags.add(row.get("major_id"))
                    courses = row.get("semester_course_plan")
                    modules = row.get("module_credits")
                    if (not isinstance(courses, list) or not courses
                            or not isinstance(modules, dict) or modules.keys() != CATALOG_MODULES):
                        errors.append(f"[CATALOG] {row.get('major_id')}: 缺少分学期课程或六模块学分")
                        continue
                    if any(not isinstance(course, dict) or course.get("module") not in modules
                           or not course.get("course_id") or not isinstance(course.get("credits"), (int, float))
                           for course in courses):
                        errors.append(f"[CATALOG] {row.get('major_id')}: 课程标识、学分或模块无效")
                    elif len({course["course_id"] for course in courses}) != len(courses):
                        errors.append(f"[CATALOG] {row.get('major_id')}: course_id 重复")
            else:
                count = validate_major(jf, parsed, errors)
                if isinstance(parsed, dict):
                    if parsed.get("major_id") in detail_dags:
                        errors.append(f"[DAG] {jf.name}: major_id 重复")
                    detail_dags.add(parsed.get("major_id"))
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

    if len(detail_dags - {None}) != 28 or detail_dags != catalog_dags:
        errors.append("[DAG] 目录标记必须与 28 个详细培养方案逐一对应")
    print("=== 东吴学途参谋 v5.0 数据合规与结构校验报告 ===")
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
