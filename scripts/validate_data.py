#!/usr/bin/env python3
"""
v7.0 Data validation gate for 东吴学途参谋 (SooPath Advisor).
Validates:
- Valid JSON syntax across data/{majors,labs,competitions,pathways,policies}
- Mandatory provenance fields (source_url, collected_at, confidence_status)
- Valid course prerequisite IDs inside majors/*.json
- Zero personal mobile phone numbers (1[3-9]xxxxxxxxx)
- Zero commercial salary terms or figures across all data files
- Complete competition timelines, policy decoder tabs, and interactive modules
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

from backend.app.experience_validation import complete_experiences
from backend.app.catalog_privacy import catalog_privacy_issues, is_student_catalog
from backend.app.llm.guardrail import OFFICIAL_AID_FILES, Guardrail, PHONE, SALARY_REDACTION

VALID_CONFIDENCE = {"已核实", "待核实", "未检索到"}
POLICY_DECODER_TABS = {
    "domestic_kaoyan", "postgrad_recommendation", "study_abroad", "public_exams", "xuandiao", "grassroots",
    "military_service", "party_youth_league", "student_work_and_volunteer_strategy", "financial_aid",
    "scholarships", "entrepreneurship", "all_advancement",
}
EXPERIENCE_MODULES = {
    "life_simulator": dict, "persona_quiz": dict, "crossroads_debates": list,
    "college_directory_and_campuses": list, "lab_outreach_coach": dict, "achievement_badges": list,
}
HARD_TECH_TRACKS = {
    "算法与程序设计", "硬件电路与智能车", "机器人与智能制造", "芯片与网络安全",
    "科研双创与数理建模", "医学人文艺体与专业技能",
}
REQUIRED_T0 = {
    "comp_siemens", "comp_nuedc", "comp_nuedc_even_ti", "comp_smartcar", "comp_robocup", "comp_matibei",
    "comp_baidu_star", "comp_smartcar_outdoor", "comp_robocon", "comp_embedded", "comp_cic", "comp_ciscn",
    "comp_gcxl", "comp_ccf_csp", "comp_sw_cup",
}
OUTLET_SHARDS = {
    "outlets_stem_med.json", "outlets_eng_med_specialized.json",
    "outlets_biz_law_arts.json", "outlets_edu_lang_social_arts.json",
}
OUTLET_TEXT_FIELDS = (
    "degree_preference", "degree_note", "cross_major_difficulty", "cross_major_bridge",
    "suzhou_ecosystem_fit", "suzhou_cluster_note",
)
OUTLET_LIST_FIELDS = (
    "daily_workflow", "resume_star_examples", "career_ladder", "reality_check_pitfalls", "portfolio_checklist",
)
CATALOG_MODULES = {
    "通识教育必修", "通识教育选修（含文化与艺术≥2学分）", "新生研讨课与导论",
    "学科基础与专业核心", "专业方向选修", "集中实践与双创（含劳育与毕业论文/设计）",
}


def scan_text_compliance(path: Path, data: Any, errors: List[str]) -> None:
    rel = path.relative_to(ROOT)
    if is_student_catalog(path):
        errors.extend(f"[{category}] {rel}.{location}: {message}"
                      for location, category, message in catalog_privacy_issues(data))
        return
    guardrail = Guardrail()
    official_aid = path.parent == DATA_DIR / "policies" and path.name in OFFICIAL_AID_FILES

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
                                              preserve_scholarship=official_aid)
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


def nonempty_text(value) -> bool:
    return isinstance(value, str) and bool(value.strip())


def has_rows(rows, minimum: int) -> bool:
    return isinstance(rows, list) and len(rows) >= minimum and all(isinstance(row, dict) and row for row in rows)


def validate_competitions(rows: Any, errors: List[str]) -> None:
    if not isinstance(rows, list) or len(rows) != 175:
        errors.append("[COMPETITIONS] 竞赛库必须包含 175 条赛事")
        return
    top_tier = {row["comp_id"] for row in rows
                if isinstance(row, dict) and row.get("tier") == "T0" and nonempty_text(row.get("comp_id"))}
    if len(top_tier) < 26 or not REQUIRED_T0 <= top_tier:
        errors.append(f"[COMPETITIONS] T0 赛事 {len(top_tier)}/26，缺少 {sorted(REQUIRED_T0 - top_tier)}")
    for index, row in enumerate(rows):
        label = f"core_competitions.json[{index}]"
        if not isinstance(row, dict):
            errors.append(f"[COMPETITIONS] {label}: 无效赛事条目")
            continue
        track = row.get("hard_tech_track")
        if not nonempty_text(track) or track not in HARD_TECH_TRACKS or not nonempty_text(row.get("tier_reason")):
            errors.append(f"[COMPETITIONS] {label}: 缺少有效的硬核赛道或定级依据")
        for window in ("registration_window", "school_selection_window", "preliminary_window", "final_window", "frequency"):
            if not isinstance(row.get(window), str) or not row[window].strip():
                errors.append(f"[COMPETITIONS] {label}: 缺少 {window}")
        timeline = row.get("timeline_months")
        if (not isinstance(timeline, dict) or not {"reg", "prep", "prelim", "final"} <= timeline.keys()
                or any(not isinstance(months, list) or not months
                       or any(type(month) is not int or not 1 <= month <= 12 for month in months)
                       for months in timeline.values())):
            errors.append(f"[COMPETITIONS] {label}: timeline_months 必须为各阶段列出 1–12 的月份")


def validate_outlet_rows(rows: Any, label: str, errors: List[str]) -> list[str]:
    if not has_rows(rows, 1):
        errors.append(f"[OUTLETS] {label}: 缺少有效岗位条目")
        return []
    ids = []
    for row in rows:
        if nonempty_text(row.get("outlet_id")):
            ids.append(row["outlet_id"])
        item = f"{label}/{row.get('outlet_id')}"
        for field in ("outlet_id", *OUTLET_TEXT_FIELDS):
            if not nonempty_text(row.get(field)):
                errors.append(f"[OUTLETS] {item}: 缺少 {field}")
        for field in OUTLET_LIST_FIELDS:
            values = row.get(field)
            if not isinstance(values, list) or not values or not all(map(nonempty_text, values)):
                errors.append(f"[OUTLETS] {item}: 缺少有效 {field}")
        rounds = row.get("interview_rounds")
        if not has_rows(rounds, 3) or len(rounds) != 3 or any(
            not all(nonempty_text(stage.get(field)) for field in ("round", "focus"))
            or not has_rows(stage.get("sample_questions"), 2)
            or any(not all(nonempty_text(question.get(field)) for field in ("q", "tip"))
                   for question in stage["sample_questions"])
            for stage in rounds
        ):
            errors.append(f"[OUTLETS] {item}: 必须包含 3 轮结构化面试，每轮至少 2 道题及答题思路")
    return ids


def validate_policy_decoders(data: Any, errors: List[str]) -> None:
    guides = data.get("guides") if isinstance(data, dict) else None
    if not isinstance(guides, dict) or guides.keys() != POLICY_DECODER_TABS:
        errors.append("[POLICIES] policy_decoder_guides.json 必须包含全部 13 个政策标签")
        return
    for tab, guide in guides.items():
        if (not isinstance(guide, dict) or guide.get("tab_id") != tab or not guide.get("headline")
                or not isinstance(guide.get("plain_tldr"), dict) or not guide["plain_tldr"]
                or any(not isinstance(guide.get(field), list) or not guide[field]
                       for field in ("by_persona", "journey_steps", "top_five_pitfalls", "jargon_buster"))):
            errors.append(f"[POLICIES] {tab}: 缺少政策解读层")


def main() -> int:
    errors: List[str] = []
    stats: List[Tuple[str, int]] = []
    catalog_dags = set()
    detail_dags = set()
    deep_outlet_ids = []

    json_files = sorted(DATA_DIR.rglob("*.json"))
    if not json_files:
        print("[FAIL] E:\\dongwu_xuetu\\data 下未找到任何 JSON 文件。")
        return 1
    for name in ("competitions/core_competitions.json", "policies/military_service_suda.json",
                 "policies/policy_decoder_guides.json", "interactive/v6_experiences.json",
                 *[f"pathways/{name}" for name in sorted(OUTLET_SHARDS)]):
        if DATA_DIR / name not in json_files:
            errors.append(f"[SCHEMA] 缺少 v7.0 数据文件 {name}")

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
            if jf.name == "core_competitions.json":
                validate_competitions(parsed.get("competitions") if isinstance(parsed, dict) else None, errors)
        elif top == "pathways":
            count = validate_list_or_wrapped(jf, parsed, "outlets", errors)
            if jf.name in OUTLET_SHARDS:
                rows = parsed.get("outlets") if isinstance(parsed, dict) else parsed
                deep_outlet_ids.extend(validate_outlet_rows(rows, jf.name, errors))
        elif top == "directions":
            count = validate_list_or_wrapped(jf, parsed, "directions", errors)
        elif top == "policies":
            count = validate_list_or_wrapped(jf, parsed, "scholarships", errors)
            if jf.name == "policy_decoder_guides.json":
                validate_policy_decoders(parsed, errors)
        elif top == "interactive" and jf.name == "v6_experiences.json":
            count = len(EXPERIENCE_MODULES) if complete_experiences(parsed) else 0
            if not count:
                errors.append("[EXPERIENCES] v6_experiences.json 缺少完整的 v7.0 互动模块")
            if isinstance(parsed, dict):
                check_provenance(parsed, jf.name, errors)
        else:
            count = 1
        stats.append((str(rel), count))

    if len(detail_dags - {None}) != 28 or detail_dags != catalog_dags:
        errors.append("[DAG] 目录标记必须与 28 个详细培养方案逐一对应")
    if len(deep_outlet_ids) != 260 or len(set(deep_outlet_ids)) != 260:
        errors.append("[OUTLETS] 四个岗位库分片必须合计包含 260 条唯一岗位")
    print("=== 东吴学途参谋 v7.0 数据合规与结构校验报告 ===")
    for name, count in stats:
        print(f"  - {name}: {count} 条")

    if errors:
        print(f"\n[FAIL] 发现 {len(errors)} 个问题：")
        for err in errors[:50]:
            print(f"  * {err}")
        if len(errors) > 50:
            print(f"  ... 另有 {len(errors) - 50} 个问题")
        return 1

    print(f"\n[PASS] 共校验 {len(json_files)} 个 JSON 文件，0 个错误。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
